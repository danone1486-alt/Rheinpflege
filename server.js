require('dotenv').config();

const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const { Pool } = require('pg');
const flash = require('connect-flash');
const multer = require('multer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const { supabase, supabaseAuth } = require('./lib/supabase');
const mailer = require('./lib/mailer');
const n8n = require('./lib/n8n');

const app = express();
const PORT = process.env.PORT || 3201;
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

// In Produktion MUSS ein Secret gesetzt sein – sonst Start verweigern.
const SECRET = process.env.SESSION_SECRET;
if (!SECRET) {
  if (IS_PROD) {
    console.error('FATAL: SESSION_SECRET fehlt. Bitte in .env setzen.');
    process.exit(1);
  }
}
const sessionSecret = SECRET || crypto.randomBytes(32).toString('hex');

// ============================================================
// Datenbank: Supabase (Postgres) über lib/supabase.js
// Schema & Migrationen: db/ (siehe AGENTS.md — DB-Richtlinie)
// Sessions: PostgreSQL via connect-pg-simple (persistent, Vercel-kompatibel)
// ============================================================
if (!process.env.SUPABASE_DB_URL) {
  console.error('FATAL: SUPABASE_DB_URL fehlt in .env (Sessions & Migrationen).');
  console.error('       Supabase Dashboard -> Connect -> Session pooler -> URI (inkl. DB-Passwort).');
  process.exit(1);
}
// Supabase-Pooler verlangt immer TLS
const pgPool = new Pool({
  connectionString: process.env.SUPABASE_DB_URL,
  ssl: { rejectUnauthorized: false },
  max: process.env.VERCEL ? 1 : 10, // Serverless: 1 Verbindung pro Instanz
});

// Supabase-Ergebnis auspacken oder Fehler werfen (Express 5 fängt async-Fehler)
function must({ data, error }) {
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data;
}

// Admin-Konto (Supabase Auth + Profil) anlegen bzw. Passwort aus .env synchronisieren
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@cleanteam.local';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

async function findAuthUserByEmail(email) {
  const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (error) throw new Error(`Supabase Auth: ${error.message}`);
  return data.users.find(u => (u.email || '').toLowerCase() === email.toLowerCase()) || null;
}

async function ensureAdmin() {
  const profile = must(await supabase.from('users')
    .select('id,auth_id').eq('role', 'admin').eq('email', ADMIN_EMAIL).maybeSingle());

  if (profile?.auth_id) {
    if (ADMIN_PASSWORD) {
      const { error } = await supabase.auth.admin.updateUserById(profile.auth_id, { password: ADMIN_PASSWORD });
      if (error) throw new Error(`Supabase Auth: ${error.message}`);
    }
    return;
  }

  // Auth-Konto anlegen oder vorhandenes übernehmen
  const pw = ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  let authId;
  const { data: created, error: createError } = await supabase.auth.admin.createUser({
    email: ADMIN_EMAIL, password: pw, email_confirm: true,
  });
  if (!createError) {
    authId = created.user.id;
    if (!ADMIN_PASSWORD) {
      console.log(`\n>>> Admin-Konto angelegt: ${ADMIN_EMAIL} / ${pw}`);
      console.log('>>> Bitte ADMIN_PASSWORD in .env setzen und Passwort ändern!\n');
    }
  } else {
    const existing = await findAuthUserByEmail(ADMIN_EMAIL);
    if (!existing) throw new Error(`Supabase Auth: ${createError.message}`);
    authId = existing.id;
    if (ADMIN_PASSWORD) {
      const { error } = await supabase.auth.admin.updateUserById(authId, { password: ADMIN_PASSWORD });
      if (error) throw new Error(`Supabase Auth: ${error.message}`);
    }
  }

  if (profile) {
    must(await supabase.from('users').update({ auth_id: authId }).eq('id', profile.id));
  } else {
    must(await supabase.from('users').insert({
      name: 'Administrator', email: ADMIN_EMAIL, role: 'admin', status: 'approved', auth_id: authId,
    }));
  }
}

// ============================================================
// Uploads – NICHT öffentlich, Auslieferung nur über Auth-Routen
// ============================================================
// Vercel: Dateisystem ist read-only, nur /tmp beschreibbar (Dateien dort NICHT
// persistent — dauerhafte Lösung: Supabase Storage, siehe AGENTS.md/offene Punkte)
const uploadRoot = process.env.VERCEL
  ? path.join('/tmp', 'uploads')
  : path.join(__dirname, 'uploads');
fs.mkdirSync(path.join(uploadRoot, 'photos'), { recursive: true });
fs.mkdirSync(path.join(uploadRoot, 'cvs'), { recursive: true });

const ALLOWED = {
  photo: { mimes: ['image/jpeg', 'image/png', 'image/webp'], dir: 'photos' },
  cv:    { mimes: ['application/pdf'], dir: 'cvs' },
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const spec = ALLOWED[file.fieldname];
      cb(spec ? null : new Error('Unbekanntes Feld'), spec && path.join(uploadRoot, spec.dir));
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 8);
      cb(null, `${file.fieldname}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 2 },
  fileFilter: (req, file, cb) => {
    const spec = ALLOWED[file.fieldname];
    if (!spec || !spec.mimes.includes(file.mimetype)) {
      return cb(new Error('Dateityp nicht erlaubt (Foto: JPG/PNG/WebP, Lebenslauf: PDF).'));
    }
    cb(null, true);
  },
});

// ============================================================
// Middleware
// ============================================================
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", 'https://fonts.googleapis.com'],
      styleSrcAttr: ["'unsafe-inline'"],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'"],
    },
  },
}));

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(session({
  store: new PgSession({ pool: pgPool, tableName: 'session' }),
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  name: 'ct.sid',
  cookie: {
    maxAge: 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD,
  },
}));
app.use(flash());
app.use(express.static(path.join(__dirname, 'public'), { maxAge: IS_PROD ? '7d' : 0 }));

// Gemeinsame Template-Variablen
app.use((req, res, next) => {
  res.locals.currentUser = req.session.userId
    ? { id: req.session.userId, name: req.session.name, role: req.session.role }
    : null;
  res.locals.error = req.flash('error');
  res.locals.success = req.flash('success');
  res.locals.path = req.path;
  next();
});

// Admin-Bootstrap genau einmal pro Instanz (Serverless: beim ersten Request)
let bootstrapPromise = null;
function bootstrap() {
  if (!bootstrapPromise) {
    bootstrapPromise = ensureAdmin().catch(err => { bootstrapPromise = null; throw err; });
  }
  return bootstrapPromise;
}
app.use((req, res, next) => { bootstrap().then(() => next(), next); });

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });

function requireAuth(req, res, next) {
  if (req.session.userId) return next();
  req.flash('error', 'Bitte melde dich zuerst an.');
  res.redirect('/login');
}
function requireAdmin(req, res, next) {
  if (req.session.userId && req.session.role === 'admin') return next();
  res.status(403);
  req.flash('error', 'Keine Berechtigung.');
  res.redirect('/');
}

// ============================================================
// Öffentliche Seiten
// ============================================================
// Hilfebedarf-Kategorien (Kunden-Funnel) — eine Quelle für Formular & Validierung
const NEED_OPTIONS = ['Haushalt', 'Einkauf', 'Begleitung', 'Gesellschaft', 'Reinigung'];

const slugify = s => String(s).toLowerCase().trim()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

async function activeCities() {
  return must(await supabase.from('cities').select('id,name,slug,is_university_city')
    .eq('active', true).order('name'));
}

app.get('/', async (req, res) => {
  const [jobsRes, studentsRes, citiesRes] = await Promise.all([
    supabase.from('jobs').select('id', { count: 'exact', head: true }).eq('active', true),
    supabase.from('users').select('id', { count: 'exact', head: true }).eq('role', 'student').eq('status', 'approved'),
    supabase.from('cities').select('name').eq('active', true).order('name'),
  ]);
  const jobCount = jobsRes.count ?? 0;
  const studentCount = studentsRes.count ?? 0;
  const marqueeCities = (citiesRes.data || []).map(c => c.name);
  res.render('home', {
    title: 'CleanTeam – Sorgfalt, vermittelt.',
    jobCount, studentCount, cityCount: marqueeCities.length, marqueeCities,
  });
});

// ===== Kunden-Funnel: Budget-Rechner + Anfrage (kein Login nötig) =====
app.get('/hilfe', async (req, res) => {
  const cities = await activeCities();
  res.render('hilfe', { title: 'Alltagshilfe – CleanTeam', cities, needOptions: NEED_OPTIONS });
});

app.post('/hilfe', apiLimiter, async (req, res) => {
  const name = String(req.body.name || '').trim();
  const phone = String(req.body.phone || '').trim();
  const email = String(req.body.email || '').trim();
  const city = String(req.body.city || '').trim();
  const message = String(req.body.message || '').trim().slice(0, 2000);
  const careLevelRaw = parseInt(req.body.care_level, 10);
  const careLevel = careLevelRaw >= 1 && careLevelRaw <= 5 ? careLevelRaw : null;
  const needsRaw = Array.isArray(req.body.needs) ? req.body.needs : [req.body.needs].filter(Boolean);
  const needs = needsRaw.filter(n => NEED_OPTIONS.includes(n));

  if (name.length < 2 || phone.length < 5 || !city) {
    req.flash('error', 'Bitte Name, Telefonnummer und Stadt angeben.');
    return res.redirect('/hilfe#anfrage');
  }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    req.flash('error', 'Bitte eine gültige E-Mail-Adresse angeben (oder das Feld leer lassen).');
    return res.redirect('/hilfe#anfrage');
  }

  const lead = must(await supabase.from('leads').insert({
    name, phone, email: email || null, city, needs, care_level: careLevel, message,
  }).select('id,name,phone,email,city,needs,care_level,created_at').single());

  mailer.newLeadAdminNotice(ADMIN_EMAIL, lead);
  if (lead.email) mailer.leadReceived(lead);
  n8n.notify('lead.created', lead);

  req.flash('success', 'Anfrage erhalten! Wir rufen Sie innerhalb von 24 Stunden an.');
  res.redirect('/hilfe');
});

// ===== Städte-Seiten =====
app.get('/staedte', async (req, res) => {
  const cities = await activeCities();
  const [jobsRes, studentsRes] = await Promise.all([
    supabase.from('jobs').select('city').eq('active', true),
    supabase.from('users').select('city').eq('role', 'student').eq('status', 'approved'),
  ]);
  const jobsByCity = {}, studentsByCity = {};
  for (const j of jobsRes.data || []) jobsByCity[j.city] = (jobsByCity[j.city] || 0) + 1;
  for (const s of studentsRes.data || []) if (s.city) studentsByCity[s.city] = (studentsByCity[s.city] || 0) + 1;
  res.render('staedte', { title: 'Unsere Städte – CleanTeam', cities, jobsByCity, studentsByCity });
});

app.get('/staedte/:slug', async (req, res) => {
  const city = must(await supabase.from('cities').select('*')
    .eq('slug', req.params.slug).eq('active', true).maybeSingle());
  if (!city) return res.status(404).render('404', { title: 'Seite nicht gefunden – CleanTeam' });
  const [jobsRes, studentsRes] = await Promise.all([
    supabase.from('jobs').select('id', { count: 'exact', head: true }).eq('active', true).eq('city', city.name),
    supabase.from('users').select('id', { count: 'exact', head: true })
      .eq('role', 'student').eq('status', 'approved').eq('city', city.name),
  ]);
  res.render('stadt', {
    title: `Alltagshilfe & Reinigung in ${city.name} – CleanTeam`,
    city, jobCount: jobsRes.count ?? 0, studentCount: studentsRes.count ?? 0,
  });
});

app.get('/so-funktionierts', (req, res) => {
  res.render('so-funktionierts', { title: 'So funktioniert’s – CleanTeam' });
});

app.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect(req.session.role === 'admin' ? '/admin' : '/jobs');
  res.render('login', { title: 'Anmelden – CleanTeam' });
});

app.post('/login', authLimiter, async (req, res) => {
  const email = String(req.body.email || '').trim();
  const password = String(req.body.password || '');
  // Passwort-Prüfung über den separaten Auth-Client (siehe lib/supabase.js);
  // generische Fehlermeldung (kein User-Enumeration)
  const { data: auth, error: authError } = await supabaseAuth.auth.signInWithPassword({ email, password });
  const user = auth?.user
    ? must(await supabase.from('users').select('*').eq('auth_id', auth.user.id).maybeSingle())
    : null;
  if (authError || !user) {
    req.flash('error', 'E-Mail oder Passwort ist falsch.');
    return res.redirect('/login');
  }
  if (user.status === 'pending') {
    req.flash('error', 'Dein Profil wird noch geprüft. Du erhältst eine Rückmeldung innerhalb von 24 Stunden.');
    return res.redirect('/login');
  }
  if (user.status === 'rejected') {
    req.flash('error', 'Deine Registrierung wurde leider nicht angenommen.');
    return res.redirect('/login');
  }
  req.session.regenerate(err => {
    if (err) return res.redirect('/login');
    req.session.userId = user.id;
    req.session.name = user.name;
    req.session.role = user.role;
    res.redirect(user.role === 'admin' ? '/admin' : '/jobs');
  });
});

app.get('/register', (req, res) => {
  if (req.session.userId) return res.redirect('/jobs');
  res.render('register', { title: 'Bewerben – CleanTeam' });
});

app.post('/register', authLimiter, (req, res) => {
  upload.fields([{ name: 'photo', maxCount: 1 }, { name: 'cv', maxCount: 1 }])(req, res, async err => {
    if (err) {
      req.flash('error', err.message || 'Upload fehlgeschlagen.');
      return res.redirect('/register');
    }
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim();
    const phone = String(req.body.phone || '').trim();
    const city = String(req.body.city || '').trim();
    const password = String(req.body.password || '');
    const confirm = String(req.body.confirmPassword || '');

    const cleanup = () => {
      for (const f of Object.values(req.files || {}).flat()) fs.unlink(f.path, () => {});
    };

    if (!name || name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      cleanup();
      req.flash('error', 'Bitte Name und eine gültige E-Mail-Adresse angeben.');
      return res.redirect('/register');
    }
    if (password.length < 8) {
      cleanup();
      req.flash('error', 'Das Passwort muss mindestens 8 Zeichen lang sein.');
      return res.redirect('/register');
    }
    if (password !== confirm) {
      cleanup();
      req.flash('error', 'Die Passwörter stimmen nicht überein.');
      return res.redirect('/register');
    }
    try {
      // 1) Auth-Konto bei Supabase (verwaltet das Passwort)
      const { data: created, error: authError } = await supabase.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { name },
      });
      if (authError) {
        cleanup();
        req.flash('error', authError.code === 'email_exists' || /already/i.test(authError.message)
          ? 'Diese E-Mail-Adresse ist bereits registriert.'
          : 'Registrierung fehlgeschlagen. Bitte versuche es erneut.');
        return res.redirect('/register');
      }
      // 2) Profil anlegen — schlägt es fehl, Auth-Konto wieder entfernen
      const photo = req.files?.photo?.[0]?.filename || null;
      const cv = req.files?.cv?.[0]?.filename || null;
      const { error } = await supabase.from('users').insert({
        name, email, phone, city, photo_path: photo, cv_path: cv, auth_id: created.user.id,
      });
      if (error) {
        await supabase.auth.admin.deleteUser(created.user.id).catch(() => {});
        cleanup();
        req.flash('error', error.code === '23505'
          ? 'Diese E-Mail-Adresse ist bereits registriert.'
          : 'Registrierung fehlgeschlagen. Bitte versuche es erneut.');
        return res.redirect('/register');
      }
      mailer.registrationReceived({ name, email });
      mailer.newRegistrationAdminNotice(ADMIN_EMAIL, { name, email, city });
      n8n.notify('student.registered', { name, email, city });
      req.flash('success', 'Bewerbung eingegangen! Wir prüfen dein Profil innerhalb von 24 Stunden.');
      res.redirect('/login');
    } catch (e) {
      cleanup();
      console.error(e);
      req.flash('error', 'Registrierung fehlgeschlagen. Bitte versuche es erneut.');
      res.redirect('/register');
    }
  });
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// ============================================================
// Passwort vergessen / zurücksetzen
// Eigener Token-Flow (Versand über Brevo), Passwort setzt Supabase Auth
// ============================================================
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');

async function findValidResetUser(token) {
  const user = must(await supabase.from('users')
    .select('id,auth_id,reset_token_expires')
    .eq('reset_token_hash', sha256(token)).maybeSingle());
  if (!user || !user.auth_id) return null;
  if (!user.reset_token_expires || new Date(user.reset_token_expires) < new Date()) return null;
  return user;
}

app.get('/forgot', (req, res) => {
  if (req.session.userId) return res.redirect('/jobs');
  res.render('forgot', { title: 'Passwort vergessen – CleanTeam' });
});

app.post('/forgot', authLimiter, async (req, res) => {
  const email = String(req.body.email || '').trim();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    const user = must(await supabase.from('users')
      .select('id,name,email,auth_id').eq('email', email).maybeSingle());
    if (user?.auth_id) {
      const token = crypto.randomBytes(32).toString('base64url');
      must(await supabase.from('users').update({
        reset_token_hash: sha256(token),
        reset_token_expires: new Date(Date.now() + 60 * 60 * 1000).toISOString(), // 1 Stunde
      }).eq('id', user.id));
      mailer.passwordReset(user, `${BASE_URL}/reset/${token}`);
    }
  }
  // Immer gleiche Antwort (kein User-Enumeration)
  req.flash('success', 'Falls ein Konto mit dieser E-Mail existiert, haben wir dir einen Link zum Zurücksetzen geschickt.');
  res.redirect('/login');
});

app.get('/reset/:token', async (req, res) => {
  const user = await findValidResetUser(req.params.token);
  if (!user) {
    req.flash('error', 'Der Link ist ungültig oder abgelaufen. Bitte fordere einen neuen an.');
    return res.redirect('/forgot');
  }
  res.render('reset', { title: 'Neues Passwort – CleanTeam', token: req.params.token });
});

app.post('/reset/:token', authLimiter, async (req, res) => {
  const user = await findValidResetUser(req.params.token);
  if (!user) {
    req.flash('error', 'Der Link ist ungültig oder abgelaufen. Bitte fordere einen neuen an.');
    return res.redirect('/forgot');
  }
  const password = String(req.body.password || '');
  const confirm = String(req.body.confirmPassword || '');
  if (password.length < 8) {
    req.flash('error', 'Das Passwort muss mindestens 8 Zeichen lang sein.');
    return res.redirect(`/reset/${req.params.token}`);
  }
  if (password !== confirm) {
    req.flash('error', 'Die Passwörter stimmen nicht überein.');
    return res.redirect(`/reset/${req.params.token}`);
  }
  const { error } = await supabase.auth.admin.updateUserById(user.auth_id, { password });
  if (error) {
    req.flash('error', 'Passwort konnte nicht geändert werden. Bitte versuche es erneut.');
    return res.redirect(`/reset/${req.params.token}`);
  }
  must(await supabase.from('users').update({
    reset_token_hash: null, reset_token_expires: null,
  }).eq('id', user.id));
  req.flash('success', 'Passwort geändert — du kannst dich jetzt anmelden.');
  res.redirect('/login');
});

// ============================================================
// Studenten-Bereich  (Adresse bleibt verborgen – nur Stadt!)
// ============================================================
app.get('/jobs', requireAuth, async (req, res) => {
  const cityFilter = String(req.query.city || '').trim();
  let jobs = must(await supabase.from('jobs_overview')
    .select('id,title,description,category,city,hourly_pay,schedule,max_students,requirements,created_at,assigned_count')
    .eq('active', true).order('created_at', { ascending: false }));

  const cities = [...new Set(jobs.map(j => j.city))].sort();
  if (cityFilter) jobs = jobs.filter(j => j.city === cityFilter);

  const mine = must(await supabase.from('applications')
    .select('job_id,status').eq('student_id', req.session.userId));
  const myMap = Object.fromEntries(mine.map(a => [a.job_id, a.status]));

  res.render('jobs', { title: 'Einsätze – CleanTeam', jobs, cities, cityFilter, myMap });
});

app.post('/jobs/:id/interest', requireAuth, async (req, res) => {
  const job = must(await supabase.from('jobs')
    .select('id,max_students').eq('id', req.params.id).eq('active', true).maybeSingle());
  if (!job) { req.flash('error', 'Einsatz nicht gefunden.'); return res.redirect('/jobs'); }
  const { error } = await supabase.from('applications')
    .insert({ job_id: job.id, student_id: req.session.userId });
  if (error) {
    req.flash('error', 'Du hast dein Interesse für diesen Einsatz bereits aktiviert.');
  } else {
    req.flash('success', 'Interesse aktiviert – wir melden uns, sobald du eingeteilt wirst.');
  }
  res.redirect('/jobs');
});

app.post('/jobs/:id/withdraw', requireAuth, async (req, res) => {
  const deleted = must(await supabase.from('applications').delete()
    .eq('job_id', req.params.id).eq('student_id', req.session.userId)
    .eq('status', 'interested').select('id'));
  const changed = deleted.length > 0;
  req.flash(changed ? 'success' : 'error',
    changed ? 'Interesse zurückgezogen.' : 'Bereits eingeteilte Einsätze kannst du nur über uns absagen.');
  res.redirect('/jobs');
});

app.get('/profile', requireAuth, async (req, res) => {
  const user = must(await supabase.from('users')
    .select('id,name,email,phone,city,status,photo_path,cv_path,created_at')
    .eq('id', req.session.userId).single());
  // Volle Adresse NUR für zugewiesene Einsätze
  const assignedRows = must(await supabase.from('applications')
    .select('assigned_at, jobs!inner(*)')
    .eq('student_id', req.session.userId).eq('status', 'assigned').eq('jobs.active', true)
    .order('assigned_at', { ascending: false }));
  const assigned = assignedRows.map(r => ({ ...r.jobs, assigned_at: r.assigned_at }));

  const interestedRows = must(await supabase.from('applications')
    .select('created_at, jobs!inner(id,title,city,hourly_pay,schedule,category)')
    .eq('student_id', req.session.userId).eq('status', 'interested').eq('jobs.active', true)
    .order('created_at', { ascending: false }));
  const interested = interestedRows.map(r => r.jobs);

  res.render('profile', { title: 'Mein Bereich – CleanTeam', user, assigned, interested });
});

// ============================================================
// Geschützte Datei-Auslieferung (Fotos & Lebensläufe)
// ============================================================
function serveUserFile(kind) {
  return async (req, res) => {
    const targetId = parseInt(req.params.userId, 10);
    const isSelf = req.session.userId === targetId;
    const isAdmin = req.session.role === 'admin';
    if (!isSelf && !isAdmin) return res.status(403).end();
    const col = kind === 'photo' ? 'photo_path' : 'cv_path';
    const user = must(await supabase.from('users').select(col).eq('id', targetId).maybeSingle());
    if (!user || !user[col]) return res.status(404).end();
    const dir = kind === 'photo' ? 'photos' : 'cvs';
    const filePath = path.join(uploadRoot, dir, path.basename(user[col]));
    if (!fs.existsSync(filePath)) return res.status(404).end();
    res.sendFile(filePath);
  };
}
app.get('/files/photo/:userId', requireAuth, serveUserFile('photo'));
app.get('/files/cv/:userId', requireAuth, serveUserFile('cv'));

// ============================================================
// Admin
// ============================================================
app.get('/admin', requireAdmin, async (req, res) => {
  const [pendingRes, studentsRes, jobsRes, assignRes, leadsRes, customersRes, citiesRes] = await Promise.all([
    supabase.from('users').select('*')
      .eq('status', 'pending').eq('role', 'student').order('created_at'),
    supabase.from('users').select('id,name,email,phone,city,status,photo_path,cv_path,created_at')
      .eq('role', 'student').neq('status', 'pending').order('created_at', { ascending: false }),
    supabase.from('jobs_overview').select('*').order('created_at', { ascending: false }),
    supabase.from('applications').select('id', { count: 'exact', head: true }).eq('status', 'assigned'),
    supabase.from('leads').select('*').order('created_at', { ascending: false }),
    supabase.from('customers').select('*').order('created_at', { ascending: false }),
    supabase.from('cities').select('*').order('name'),
  ]);
  const pending = must(pendingRes);
  const students = must(studentsRes);
  const jobs = must(jobsRes);
  const leads = must(leadsRes);
  const customers = must(customersRes);
  const cities = must(citiesRes);
  const stats = {
    activeJobs: jobs.filter(j => j.active).length,
    pendingCount: pending.length,
    approvedStudents: students.filter(s => s.status === 'approved').length,
    assignments: assignRes.count ?? 0,
    newLeads: leads.filter(l => l.status === 'new').length,
    activeCustomers: customers.filter(c => c.active).length,
  };
  res.render('admin', {
    title: 'Dashboard – CleanTeam',
    pending, students, jobs, leads, customers, cities, stats, needOptions: NEED_OPTIONS,
  });
});

// ===== Leads (Kunden-Anfragen) =====
app.post('/admin/leads/:id/status', requireAdmin, async (req, res) => {
  const status = String(req.body.status || '');
  if (!['contacted', 'lost'].includes(status)) {
    req.flash('error', 'Ungültiger Status.');
    return res.redirect('/admin#leads');
  }
  const updated = must(await supabase.from('leads').update({ status })
    .eq('id', req.params.id).select('id,name,status'));
  if (updated.length) n8n.notify('lead.status_changed', updated[0]);
  req.flash('success', status === 'contacted' ? 'Lead als kontaktiert markiert.' : 'Lead als verloren markiert.');
  res.redirect('/admin#leads');
});

// Lead gewonnen → Kunde anlegen (übernimmt alle Angaben aus der Anfrage)
app.post('/admin/leads/:id/convert', requireAdmin, async (req, res) => {
  const lead = must(await supabase.from('leads').select('*').eq('id', req.params.id).maybeSingle());
  if (!lead) { req.flash('error', 'Anfrage nicht gefunden.'); return res.redirect('/admin#leads'); }
  const customer = must(await supabase.from('customers').insert({
    name: lead.name, phone: lead.phone, email: lead.email, city: lead.city,
    care_level: lead.care_level, needs: lead.needs,
    budget_monthly: lead.care_level ? 131.00 : null, // Entlastungsbetrag § 45b SGB XI
    notes: lead.message, lead_id: lead.id,
  }).select('*').single());
  must(await supabase.from('leads').update({ status: 'won' }).eq('id', lead.id));
  n8n.notify('customer.created', { id: customer.id, name: customer.name, city: customer.city });
  req.flash('success', `Kunde „${customer.name}" angelegt.`);
  res.redirect('/admin#customers');
});

// ===== Kunden =====
app.post('/admin/customers', requireAdmin, async (req, res) => {
  const name = String(req.body.name || '').trim();
  const city = String(req.body.city || '').trim();
  if (!name || !city) {
    req.flash('error', 'Name und Stadt sind Pflichtfelder.');
    return res.redirect('/admin#customers');
  }
  const careLevelRaw = parseInt(req.body.care_level, 10);
  const needsRaw = Array.isArray(req.body.needs) ? req.body.needs : [req.body.needs].filter(Boolean);
  const customer = must(await supabase.from('customers').insert({
    name,
    city,
    phone: String(req.body.phone || '').trim(),
    email: String(req.body.email || '').trim() || null,
    address: String(req.body.address || '').trim(),
    kind: req.body.kind === 'einrichtung' ? 'einrichtung' : 'privat',
    care_level: careLevelRaw >= 1 && careLevelRaw <= 5 ? careLevelRaw : null,
    budget_monthly: parseFloat(req.body.budget_monthly) || null,
    needs: needsRaw.filter(n => NEED_OPTIONS.includes(n)),
    notes: String(req.body.notes || '').trim(),
  }).select('id,name,city').single());
  n8n.notify('customer.created', customer);
  req.flash('success', 'Kunde angelegt.');
  res.redirect('/admin#customers');
});

app.post('/admin/customers/:id/toggle', requireAdmin, async (req, res) => {
  const customer = must(await supabase.from('customers').select('id,active').eq('id', req.params.id).maybeSingle());
  if (customer) must(await supabase.from('customers').update({ active: !customer.active }).eq('id', customer.id));
  res.redirect('/admin#customers');
});

// ===== Städte =====
app.post('/admin/cities', requireAdmin, async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (name.length < 2) {
    req.flash('error', 'Bitte einen Stadtnamen angeben.');
    return res.redirect('/admin#cities');
  }
  const { error } = await supabase.from('cities').insert({
    name, slug: slugify(name), is_university_city: req.body.is_university_city === 'on',
  });
  req.flash(error ? 'error' : 'success',
    error ? 'Stadt existiert bereits.' : 'Stadt angelegt.');
  res.redirect('/admin#cities');
});

app.post('/admin/cities/:id/toggle', requireAdmin, async (req, res) => {
  const city = must(await supabase.from('cities').select('id,active').eq('id', req.params.id).maybeSingle());
  if (city) must(await supabase.from('cities').update({ active: !city.active }).eq('id', city.id));
  res.redirect('/admin#cities');
});

// Matching-Board (Drag & Drop)
app.get('/admin/board', requireAdmin, (req, res) => {
  res.render('board', { title: 'Vermittlung – CleanTeam' });
});

app.get('/api/admin/board', requireAdmin, async (req, res) => {
  const jobs = must(await supabase.from('jobs')
    .select('id,title,city,address,hourly_pay,schedule,category,max_students,active')
    .eq('active', true).order('city').order('title'));
  const apps = must(await supabase.from('applications')
    .select('id,job_id,student_id,status,users!inner(name,city,photo_path,status)')
    .eq('users.status', 'approved'));
  res.json({
    jobs,
    applications: apps.map(a => ({
      id: a.id, jobId: a.job_id, studentId: a.student_id, status: a.status,
      name: a.users.name, studentCity: a.users.city, hasPhoto: !!a.users.photo_path,
    })),
  });
});

app.post('/api/admin/assign', requireAdmin, apiLimiter, async (req, res) => {
  const { jobId, studentId } = req.body;
  const job = must(await supabase.from('jobs')
    .select('id,title,address,schedule,hourly_pay,max_students')
    .eq('id', jobId).eq('active', true).maybeSingle());
  if (!job) return res.status(404).json({ error: 'Einsatz nicht gefunden.' });

  const { count: assignedCount } = await supabase.from('applications')
    .select('id', { count: 'exact', head: true }).eq('job_id', job.id).eq('status', 'assigned');
  if ((assignedCount ?? 0) >= job.max_students) {
    return res.status(409).json({ error: `Team ist voll (max. ${job.max_students}).` });
  }

  const updated = must(await supabase.from('applications')
    .update({ status: 'assigned', assigned_at: new Date().toISOString() })
    .eq('job_id', jobId).eq('student_id', studentId).eq('status', 'interested')
    .select('id'));
  if (!updated.length) return res.status(404).json({ error: 'Keine offene Interessensmeldung gefunden.' });

  const student = must(await supabase.from('users')
    .select('name,email').eq('id', studentId).maybeSingle());
  if (student) {
    mailer.assigned(student, job);
    n8n.notify('student.assigned', { student: student.name, job: job.title });
  }

  res.json({ ok: true });
});

app.post('/api/admin/unassign', requireAdmin, apiLimiter, async (req, res) => {
  const { jobId, studentId } = req.body;
  const updated = must(await supabase.from('applications')
    .update({ status: 'interested', assigned_at: null })
    .eq('job_id', jobId).eq('student_id', studentId).eq('status', 'assigned')
    .select('id'));
  if (!updated.length) return res.status(404).json({ error: 'Zuweisung nicht gefunden.' });
  res.json({ ok: true });
});

// Standort-Suche (Geocoding-Proxy, nur Admin) – OpenStreetMap Nominatim
app.get('/api/admin/geocode', requireAdmin, apiLimiter, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 3) return res.json([]);
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', q);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('countrycodes', 'de');
    url.searchParams.set('limit', '6');
    const r = await fetch(url, { headers: { 'User-Agent': 'CleanTeam-Platform/1.0 (Standortsuche Admin)' } });
    if (!r.ok) return res.json([]);
    const data = await r.json();
    res.json(data.map(d => ({
      label: d.display_name,
      lat: parseFloat(d.lat),
      lng: parseFloat(d.lon),
      city: d.address?.city || d.address?.town || d.address?.village || d.address?.municipality || '',
      road: [d.address?.road, d.address?.house_number].filter(Boolean).join(' '),
      postcode: d.address?.postcode || '',
    })));
  } catch {
    res.json([]);
  }
});

app.post('/admin/jobs', requireAdmin, async (req, res) => {
  const { title, description, category, city, address, lat, lng, hourly_pay, schedule, max_students, requirements } = req.body;
  if (!title || !city) {
    req.flash('error', 'Titel und Stadt sind Pflichtfelder.');
    return res.redirect('/admin');
  }
  must(await supabase.from('jobs').insert({
    title: String(title).trim(),
    description: String(description || '').trim(),
    category: String(category || 'Unterhaltsreinigung'),
    city: String(city).trim(),
    address: String(address || '').trim(),
    lat: parseFloat(lat) || null,
    lng: parseFloat(lng) || null,
    hourly_pay: Math.min(Math.max(parseFloat(hourly_pay) || 15, 12.82), 60),
    schedule: String(schedule || '').trim(),
    max_students: Math.min(Math.max(parseInt(max_students, 10) || 3, 1), 20),
    requirements: String(requirements || '').trim(),
  }));
  req.flash('success', 'Einsatz erstellt.');
  res.redirect('/admin');
});

app.post('/admin/jobs/:id/toggle', requireAdmin, async (req, res) => {
  const job = must(await supabase.from('jobs').select('id,active').eq('id', req.params.id).maybeSingle());
  if (job) must(await supabase.from('jobs').update({ active: !job.active }).eq('id', job.id));
  res.redirect('/admin');
});

app.post('/admin/jobs/:id/delete', requireAdmin, async (req, res) => {
  must(await supabase.from('jobs').delete().eq('id', req.params.id));
  req.flash('success', 'Einsatz gelöscht.');
  res.redirect('/admin');
});

app.post('/admin/students/:id/approve', requireAdmin, async (req, res) => {
  const updated = must(await supabase.from('users').update({ status: 'approved' })
    .eq('id', req.params.id).eq('role', 'student').select('name,email'));
  if (updated.length) {
    mailer.profileApproved(updated[0], `${BASE_URL}/login`);
    n8n.notify('student.approved', { name: updated[0].name, email: updated[0].email });
  }
  req.flash('success', 'Profil freigeschaltet.');
  res.redirect('/admin');
});

app.post('/admin/students/:id/reject', requireAdmin, async (req, res) => {
  const updated = must(await supabase.from('users').update({ status: 'rejected' })
    .eq('id', req.params.id).eq('role', 'student').select('name,email'));
  if (updated.length) mailer.profileRejected(updated[0]);
  req.flash('success', 'Profil abgelehnt.');
  res.redirect('/admin');
});

// ============================================================
// Sonstiges
// ============================================================
app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use((req, res) => res.status(404).render('404', { title: 'Seite nicht gefunden – CleanTeam' }));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).render('404', { title: 'Fehler – CleanTeam' });
});

if (process.env.VERCEL) {
  // Serverless: Vercel ruft die App pro Request auf — KEIN listen()
  module.exports = app;
} else {
  bootstrap()
    .then(() => {
      const server = app.listen(PORT, () => {
        console.log(`\nCleanTeam läuft: http://localhost:${PORT}  (${NODE_ENV}, DB: Supabase, Sessions: PostgreSQL)\n`);
      });
      for (const sig of ['SIGINT', 'SIGTERM']) {
        process.on(sig, () => {
          server.close(() => { pgPool.end(); process.exit(0); });
        });
      }
    })
    .catch(err => {
      console.error('FATAL: Supabase nicht erreichbar oder Schema fehlt.');
      console.error('       Bitte Migration ausführen (npm run migrate oder SQL-Editor, siehe db/README.md).');
      console.error(`       Details: ${err.message}`);
      process.exit(1);
    });
}

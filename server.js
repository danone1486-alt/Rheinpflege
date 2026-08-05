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
const storage = require('./lib/storage');

const app = express();
const PORT = process.env.PORT || 3201;
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
// Servicerufnummer für Header & Startseite (leer = Telefon-Buttons werden ausgeblendet)
const CONTACT_PHONE = process.env.CONTACT_PHONE || '';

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
// Neue Uploads: Supabase Storage über lib/storage.js (Bilder werden dort
// auf Qualität 80 komprimiert — verbindliche Regel, siehe AGENTS.md).
// uploadRoot bleibt nur für Alt-Dateien aus der Zeit vor Supabase Storage.
// ============================================================
const uploadRoot = process.env.VERCEL
  ? path.join('/tmp', 'uploads')
  : path.join(__dirname, 'uploads');

const ALLOWED = {
  photo: { mimes: ['image/jpeg', 'image/png', 'image/webp'] },
  cv:    { mimes: ['application/pdf'] },
};

// Dateien im Speicher entgegennehmen — Komprimierung & Ablage macht lib/storage.js
const upload = multer({
  storage: multer.memoryStorage(),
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
      // Karten-Kacheln (Leaflet): helle CARTO-Basemap + OSM-Fallback
      imgSrc: ["'self'", 'data:', 'https://*.basemaps.cartocdn.com', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org'],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'"],
    },
  },
}));

// Leaflet-Assets lokal ausliefern (kein CDN)
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist'), { maxAge: IS_PROD ? '30d' : 0 }));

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

// Dynamische Seiten nie cachen (Flash-Meldungen, Formulare, Login-Zustand) —
// statische Assets sind oben schon bedient und cachen normal
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Session VOR jedem Redirect sichern. Der Postgres-Store schreibt asynchron —
// sonst kann der Browser die Folgeseite anfordern, bevor die Flash-Meldung
// gespeichert ist, und die Bestätigung geht verloren.
app.use((req, res, next) => {
  const redirect = res.redirect.bind(res);
  res.redirect = (...args) => {
    if (req.session) req.session.save(() => redirect(...args));
    else redirect(...args);
  };
  next();
});

// Datums-Helfer für Templates (deutsch, Zeitzone Berlin — Server kann UTC laufen)
const fmtDate = iso => new Date(iso).toLocaleDateString('de-DE',
  { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
const fmtDateTime = iso => new Date(iso).toLocaleString('de-DE',
  { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }) + ' Uhr';

// Gemeinsame Template-Variablen
app.use((req, res, next) => {
  res.locals.currentUser = req.session.userId
    ? { id: req.session.userId, name: req.session.name, role: req.session.role }
    : null;
  res.locals.error = req.flash('error');
  res.locals.success = req.flash('success');
  res.locals.path = req.path;
  res.locals.canonicalUrl = BASE_URL.replace(/\/$/, '') + (req.path === '/' ? '' : req.path);
  res.locals.contactPhone = CONTACT_PHONE;
  res.locals.germanLevels = GERMAN_LEVELS;
  res.locals.fmtDate = fmtDate;
  res.locals.fmtDateTime = fmtDateTime;
  next();
});

// CSRF-Schutz: Token pro Session; alle schreibenden Requests müssen ihn mitschicken
// (Formulare: hidden input _csrf; Board-API: Header x-csrf-token aus <meta name="csrf">).
// Multipart-Formulare (/register) werden nach dem Multer-Parsing in der Route geprüft.
app.use((req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  res.locals.csrf = req.session.csrf;
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (req.is('multipart/form-data')) return next();
  const token = req.body?._csrf || req.get('x-csrf-token');
  if (token !== req.session.csrf) {
    if (req.get('content-type')?.includes('application/json')) {
      return res.status(403).json({ error: 'Sitzung abgelaufen — bitte Seite neu laden.' });
    }
    res.status(403);
    req.flash('error', 'Die Sitzung ist abgelaufen. Bitte versuche es erneut.');
    return res.redirect(req.get('referer') || '/');
  }
  next();
});

// Bootstrap genau einmal pro Instanz (Serverless: beim ersten Request):
// Admin-Konto synchronisieren + Storage-Bucket sicherstellen
let bootstrapPromise = null;
function bootstrap() {
  if (!bootstrapPromise) {
    bootstrapPromise = Promise.all([ensureAdmin(), storage.ensureBucket()])
      .catch(err => { bootstrapPromise = null; throw err; });
  }
  return bootstrapPromise;
}
app.use((req, res, next) => { bootstrap().then(() => next(), next); });

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });

// Numerische Routen-Parameter absichern: /jobs/abc → saubere 404 statt DB-Fehler (500)
for (const param of ['id', 'userId']) {
  app.param(param, (req, res, next, value) => {
    if (!/^\d+$/.test(value)) {
      return res.status(404).render('404', { title: 'Seite nicht gefunden – CleanTeam' });
    }
    next();
  });
}

// Sprachniveau Deutsch (GER) — Reihenfolge = Anzeigereihenfolge im Formular
const GERMAN_LEVELS = {
  C2: 'Muttersprache', C1: 'Fortgeschrittene Stufe', B2: 'Obere Mittelstufe',
  B1: 'Mittelstufe', A2: 'Untere Mittelstufe', A1: 'Grundkenntnisse',
};

// Telefonnummern: nur Ziffern/übliche Formatzeichen, mindestens 6 Ziffern
function validPhone(value) {
  const digits = (value.match(/\d/g) || []).length;
  return digits >= 6 && /^[+0-9][\d\s()/.\-]*$/.test(value);
}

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

// Jobangebote nur für freigeschaltete Angestellte (pending sieht erst das Profil)
async function requireApproved(req, res, next) {
  if (req.session.role === 'admin') return next();
  const u = must(await supabase.from('users').select('status')
    .eq('id', req.session.userId).maybeSingle());
  if (u?.status === 'approved') return next();
  req.flash('error', 'Jobangebote siehst du, sobald dein Profil freigeschaltet ist.');
  res.redirect('/profile');
}

// ============================================================
// Öffentliche Seiten
// ============================================================
// Hilfebedarf-Kategorien (Kunden-Funnel) — eine Quelle für Formular & Validierung
const NEED_OPTIONS = ['Haushalt', 'Einkauf', 'Begleitung', 'Gesellschaft', 'Reinigung'];

// Beschluss Gründungsgespräch: einheitlicher Standard-Stundenlohn, individuell anpassbar
const STANDARD_WAGE = 16.00;

// Tätigkeiten je Auftrag (Mehrfachauswahl) — der Kunde definiert, Angestellte
// nehmen den Auftrag als Ganzes an oder nicht
const JOB_TASKS = ['Reinigung', 'Küche & Haushalt', 'Wäsche & Bügeln', 'Fenster putzen',
  'Einkaufen', 'Besorgungen', 'Begleitung', 'Gesellschaft'];

// Termin-Helfer: nächstes Vorkommen eines Wochentermins + relative Beschriftung
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WEEKDAY_IDX = { So: 0, Mo: 1, Di: 2, Mi: 3, Do: 4, Fr: 5, Sa: 6 };
function nextOccurrence(weekday, startTime) {
  if (!WEEKDAY_IDX.hasOwnProperty(weekday)) return null;
  const now = new Date();
  const d = new Date(now);
  const [h, m] = String(startTime || '09:00').split(':').map(Number);
  d.setHours(h || 9, m || 0, 0, 0);
  let diff = (WEEKDAY_IDX[weekday] - d.getDay() + 7) % 7;
  if (diff === 0 && d <= now) diff = 7;
  d.setDate(d.getDate() + diff);
  return d;
}
function relLabel(date) {
  const hrs = Math.round((date - new Date()) / 3600000);
  if (hrs < 1) return 'gleich';
  if (hrs < 24) return `in ${hrs} Std.`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'morgen' : `in ${days} Tagen`;
}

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
    supabase.from('cities').select('id,name,slug').eq('active', true).order('name'),
  ]);
  const cities = citiesRes.data || [];
  res.render('home', {
    title: 'CleanTeam – Alltagshilfe mit Herz',
    jobCount: jobsRes.count ?? 0,
    studentCount: studentsRes.count ?? 0,
    cityCount: cities.length,
    marqueeCities: cities.map(c => c.name),
    cities,
    needOptions: NEED_OPTIONS,
  });
});

// ===== Kunden-Funnel: Budget-Rechner + Anfrage (kein Login nötig) =====
app.get('/hilfe', async (req, res) => {
  const cities = await activeCities();
  res.render('hilfe', { title: 'Alltagshilfe – CleanTeam', cities, needOptions: NEED_OPTIONS });
});

app.post('/hilfe', apiLimiter, async (req, res) => {
  // Formulare liefern entweder ein Namensfeld oder Vor-/Nachname getrennt
  const name = String(req.body.name
    || [req.body.first_name, req.body.last_name].filter(Boolean).join(' ')
    || '').trim();
  const phone = String(req.body.phone || '').trim();
  const email = String(req.body.email || '').trim();
  const city = String(req.body.city || '').trim();
  const message = String(req.body.message || '').trim().slice(0, 2000);
  const careLevelRaw = parseInt(req.body.care_level, 10);
  const careLevel = careLevelRaw >= 1 && careLevelRaw <= 5 ? careLevelRaw : null;
  const needsRaw = Array.isArray(req.body.needs) ? req.body.needs : [req.body.needs].filter(Boolean);
  const needs = needsRaw.filter(n => NEED_OPTIONS.includes(n));

  if (name.length < 2 || !phone || !city) {
    req.flash('error', 'Bitte Name, Telefonnummer und Stadt angeben.');
    return res.redirect('/hilfe#anfrage');
  }
  if (!validPhone(phone)) {
    req.flash('error', 'Bitte eine gültige Telefonnummer angeben — wir rufen Sie darüber zurück.');
    return res.redirect('/hilfe#anfrage');
  }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    req.flash('error', 'Bitte eine gültige E-Mail-Adresse angeben (oder das Feld leer lassen).');
    return res.redirect('/hilfe#anfrage');
  }
  if (req.body.privacy !== 'on') {
    req.flash('error', 'Bitte bestätigen Sie die Datenschutzhinweise.');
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

// ===== Rechtliches & SEO =====
app.get('/impressum', (req, res) => {
  res.render('impressum', { title: 'Impressum – CleanTeam' });
});

app.get('/datenschutz', (req, res) => {
  res.render('datenschutz', { title: 'Datenschutzerklärung – CleanTeam' });
});

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send([
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    'Disallow: /files/',
    'Disallow: /profile',
    'Disallow: /jobs',
    '',
    `Sitemap: ${BASE_URL.replace(/\/$/, '')}/sitemap.xml`,
    '',
  ].join('\n'));
});

app.get('/sitemap.xml', async (req, res) => {
  const cities = await activeCities();
  const staticPaths = ['/', '/hilfe', '/staedte', '/so-funktionierts', '/register', '/impressum', '/datenschutz'];
  const urls = [...staticPaths, ...cities.map(c => `/staedte/${c.slug}`)]
    .map(p => `  <url><loc>${BASE_URL.replace(/\/$/, '')}${p === '/' ? '' : p}</loc></url>`)
    .join('\n');
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
});

app.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect(req.session.role === 'admin' ? '/admin' : '/jobs');
  res.render('login', { title: 'Anmelden – CleanTeam', formEmail: req.flash('form_email')[0] || '' });
});

app.post('/login', authLimiter, async (req, res) => {
  const email = String(req.body.email || '').trim();
  const password = String(req.body.password || '');
  // Bei Fehlern bleibt die E-Mail vorbefüllt (ein Tippversuch weniger)
  const failWith = msg => {
    req.flash('error', msg);
    req.flash('form_email', email);
    res.redirect('/login');
  };
  // Passwort-Prüfung über den separaten Auth-Client (siehe lib/supabase.js);
  // generische Fehlermeldung (kein User-Enumeration)
  const { data: auth, error: authError } = await supabaseAuth.auth.signInWithPassword({ email, password });
  if (authError || !auth?.user) return failWith('E-Mail oder Passwort ist falsch.');

  let user = must(await supabase.from('users').select('*').eq('auth_id', auth.user.id).maybeSingle());
  if (!user) {
    // Auth-Konto existiert (z. B. manuell im Supabase-Dashboard angelegt), aber
    // ohne Profil — Profil automatisch nachziehen statt „Passwort falsch"
    user = must(await supabase.from('users').insert({
      name: auth.user.user_metadata?.name || email.split('@')[0],
      email,
      auth_id: auth.user.id,
    }).select('*').single());
  }
  if (user.status === 'rejected') {
    return failWith('Deine Registrierung wurde leider nicht angenommen.');
  }
  if (user.status === 'blocked') {
    return failWith('Dein Konto ist derzeit gesperrt. Bitte melde dich bei uns, wenn du Fragen hast.');
  }
  // 'pending' darf sich anmelden — sieht den Prüfstatus als Erstes im Profil
  req.session.regenerate(err => {
    if (err) return res.redirect('/login');
    req.session.userId = user.id;
    req.session.name = user.name;
    req.session.role = user.role;
    // Session VOR dem Redirect speichern — sonst kann der Browser die Folgeseite
    // anfordern, bevor die neue Session in Postgres liegt (Race → „Bitte anmelden")
    req.session.save(() => res.redirect(user.role === 'admin' ? '/admin' : '/profile'));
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

    // CSRF: Multipart wird erst hier geparst, daher Prüfung in der Route
    if (req.body._csrf !== req.session.csrf) {
      req.flash('error', 'Die Sitzung ist abgelaufen. Bitte versuche es erneut.');
      return res.redirect('/register');
    }
    if (!name || name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      req.flash('error', 'Bitte Name und eine gültige E-Mail-Adresse angeben.');
      return res.redirect('/register');
    }
    // Telefon ist Pflicht — wir rufen jede:n Bewerber:in vor der Freischaltung an
    if (!phone || !validPhone(phone)) {
      req.flash('error', 'Bitte eine gültige Telefonnummer angeben — wir melden uns vor der Freischaltung telefonisch.');
      return res.redirect('/register');
    }
    if (req.body.tasks_ok !== 'on') {
      req.flash('error', 'Bitte bestätige, dass du mit den möglichen Tätigkeiten einverstanden bist.');
      return res.redirect('/register');
    }
    if (password.length < 8) {
      req.flash('error', 'Das Passwort muss mindestens 8 Zeichen lang sein.');
      return res.redirect('/register');
    }
    if (password !== confirm) {
      req.flash('error', 'Die Passwörter stimmen nicht überein.');
      return res.redirect('/register');
    }
    if (!GERMAN_LEVELS[req.body.german_level]) {
      req.flash('error', 'Bitte gib an, wie gut du Deutsch sprichst.');
      return res.redirect('/register');
    }
    if (!req.files?.photo?.[0] || !req.files?.cv?.[0]) {
      req.flash('error', 'Bitte Profilfoto und Lebenslauf hochladen — beides brauchen wir für die Prüfung.');
      return res.redirect('/register');
    }
    if (req.body.privacy !== 'on') {
      req.flash('error', 'Bitte bestätige die Datenschutzhinweise.');
      return res.redirect('/register');
    }
    try {
      // 1) Auth-Konto bei Supabase (verwaltet das Passwort)
      const { data: created, error: authError } = await supabase.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { name },
      });
      if (authError) {
        req.flash('error', authError.code === 'email_exists' || /already/i.test(authError.message)
          ? 'Diese E-Mail-Adresse ist bereits registriert.'
          : 'Registrierung fehlgeschlagen. Bitte versuche es erneut.');
        return res.redirect('/register');
      }
      // 2) Dateien nach Supabase Storage (Foto wird dabei auf Qualität 80 komprimiert)
      let photo = null, cv = null;
      try {
        if (req.files?.photo?.[0]) photo = await storage.uploadPhoto(req.files.photo[0].buffer);
        if (req.files?.cv?.[0]) cv = await storage.uploadCv(req.files.cv[0].buffer);
      } catch (uploadError) {
        console.error(uploadError);
        await supabase.auth.admin.deleteUser(created.user.id).catch(() => {});
        storage.removeInBackground([photo, cv]);
        req.flash('error', 'Upload fehlgeschlagen. Bitte versuche es erneut.');
        return res.redirect('/register');
      }
      // 3) Profil anlegen — schlägt es fehl, Auth-Konto & Dateien wieder entfernen
      const weeklyHoursRaw = parseFloat(req.body.weekly_hours);
      const { error } = await supabase.from('users').insert({
        name, email, phone, city, photo_path: photo, cv_path: cv, auth_id: created.user.id,
        weekly_hours: weeklyHoursRaw >= 0.5 && weeklyHoursRaw <= 40 ? weeklyHoursRaw : null,
        german_level: req.body.german_level,
        allergies: String(req.body.allergies || '').trim().slice(0, 200),
        hourly_wage: STANDARD_WAGE,
      });
      if (error) {
        await supabase.auth.admin.deleteUser(created.user.id).catch(() => {});
        storage.removeInBackground([photo, cv]);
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
  res.render('forgot', { title: 'Passwort vergessen – CleanTeam', sent: false, email: '' });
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
  // Immer gleiche Antwort (kein User-Enumeration) — als unübersehbare Bestätigungsseite
  res.render('forgot', { title: 'Passwort vergessen – CleanTeam', sent: true, email });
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
app.get('/jobs', requireAuth, requireApproved, async (req, res) => {
  const cityFilter = String(req.query.city || '').trim();
  const jobs = must(await supabase.from('jobs_overview')
    .select('id,title,description,category,city,lat,lng,hourly_pay,schedule,max_students,requirements,visit_interval,hours_per_week,created_at,assigned_count')
    .eq('active', true).order('created_at', { ascending: false }));

  const cities = [...new Set(jobs.map(j => j.city))].sort();

  // Karten-Pins: Stadtzentren aus der cities-Tabelle + Anzahl aktiver Jobs je Stadt
  const cityRows = must(await supabase.from('cities').select('name,lat,lng')
    .not('lat', 'is', null));
  const countByCity = {};
  for (const j of jobs) countByCity[j.city] = (countByCity[j.city] || 0) + 1;
  const pins = cityRows
    .filter(c => countByCity[c.name])
    .map(c => ({ city: c.name, count: countByCity[c.name], lat: c.lat, lng: c.lng }));

  const mine = must(await supabase.from('applications')
    .select('job_id,status').eq('student_id', req.session.userId));
  const myMap = Object.fromEntries(mine.map(a => [a.job_id, a.status]));

  res.render('jobs', { title: 'Jobangebote – CleanTeam', jobs, cities, cityFilter, myMap, pins });
});

app.post('/jobs/:id/interest', requireAuth, requireApproved, async (req, res) => {
  const job = must(await supabase.from('jobs')
    .select('id,max_students').eq('id', req.params.id).eq('active', true).maybeSingle());
  if (!job) { req.flash('error', 'Jobangebot nicht gefunden.'); return res.redirect('/jobs'); }
  const { error } = await supabase.from('applications')
    .insert({ job_id: job.id, student_id: req.session.userId });
  if (error) {
    req.flash('error', 'Du hast dein Interesse für dieses Jobangebot bereits aktiviert.');
  } else {
    req.flash('success', 'Interesse aktiviert – wir melden uns, sobald du eingeteilt wirst.');
  }
  res.redirect('/jobs');
});

app.post('/jobs/:id/withdraw', requireAuth, requireApproved, async (req, res) => {
  const deleted = must(await supabase.from('applications').delete()
    .eq('job_id', req.params.id).eq('student_id', req.session.userId)
    .eq('status', 'interested').select('id'));
  const changed = deleted.length > 0;
  req.flash(changed ? 'success' : 'error',
    changed ? 'Interesse zurückgezogen.' : 'Bereits eingeteilte Aufträge kannst du nur über uns absagen.');
  res.redirect('/jobs');
});

// Auszahlung: gesammelt zum 15. des Folgemonats des Einsatzdatums
function payoutDateFor(workDate) {
  const d = new Date(workDate);
  return new Date(d.getFullYear(), d.getMonth() + 1, 15);
}

app.get('/profile', requireAuth, async (req, res) => {
  const user = must(await supabase.from('users')
    .select('id,name,email,phone,city,status,photo_path,cv_path,weekly_hours,availability,work_days,german_level,hourly_wage,allergies,paused,created_at')
    .eq('id', req.session.userId).single());
  const wage = Number(user.hourly_wage) || STANDARD_WAGE;

  // Volle Adresse NUR für zugewiesene Aufträge
  const assignedRows = must(await supabase.from('applications')
    .select('assigned_at, jobs!inner(*)')
    .eq('student_id', req.session.userId).eq('status', 'assigned').eq('jobs.active', true)
    .order('assigned_at', { ascending: false }));
  const assigned = assignedRows.map(r => ({ ...r.jobs, assigned_at: r.assigned_at }));

  // Timeline: kommende Termine (Aufträge mit festem Wochentermin), nächste zuerst
  const upcoming = assigned
    .filter(j => j.weekday)
    .map(j => {
      const when = nextOccurrence(j.weekday, j.start_time);
      return when ? { job: j, when, label: relLabel(when) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.when - b.when);

  const interestedRows = must(await supabase.from('applications')
    .select('created_at, jobs!inner(id,title,city,schedule,category,tasks)')
    .eq('student_id', req.session.userId).eq('status', 'interested').eq('jobs.active', true)
    .order('created_at', { ascending: false }));
  const interested = interestedRows.map(r => r.jobs);

  // Nachweise: Verdienst nach PERSONENLOHN (Beschluss: Standardlohn je Angestellte:r)
  const entryRows = must(await supabase.from('time_entries')
    .select('id,work_date,hours,note,status, jobs!inner(id,title,city)')
    .eq('student_id', req.session.userId)
    .order('work_date', { ascending: false }).limit(50));
  const timeEntries = entryRows.map(t => ({
    ...t,
    amount: Number(t.hours) * wage,
    payoutDate: payoutDateFor(t.work_date),
  }));

  const now = new Date();
  const thisMonth = timeEntries.filter(t => {
    const d = new Date(t.work_date);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  });
  const earnings = {
    monthHours: thisMonth.reduce((s, t) => s + Number(t.hours), 0),
    monthAmount: thisMonth.reduce((s, t) => s + t.amount, 0),
    nextPayout: timeEntries.length ? payoutDateFor(timeEntries[0].work_date) : null,
  };

  // Offene Vertretungen, die diese Person übernehmen könnte (nicht die eigenen)
  const openSubs = user.status === 'approved' && !user.paused
    ? must(await supabase.from('substitution_requests')
        .select('id,work_date,note, jobs!inner(id,title,city,weekday,start_time,tasks,hours_per_week)')
        .eq('status', 'open').neq('student_id', user.id)
        .order('work_date').limit(10))
        .filter(s => s.jobs.city === user.city || interested.some(j => j.id === s.jobs.id))
    : [];

  // Eigene Stundenzettel
  const timesheets = must(await supabase.from('timesheets')
    .select('id,month,status,created_at')
    .eq('student_id', user.id).order('month', { ascending: false }).limit(12));

  res.render('profile', {
    title: 'Profil – CleanTeam',
    user, wage, assigned, upcoming, interested, timeEntries, earnings, openSubs, timesheets,
  });
});

// Termin ablehnen → Vertretung gesucht
app.post('/profile/decline', requireAuth, async (req, res) => {
  const jobId = parseInt(req.body.job_id, 10);
  const workDate = String(req.body.work_date || '');
  const assignedApp = Number.isInteger(jobId) ? must(await supabase.from('applications')
    .select('id').eq('job_id', jobId).eq('student_id', req.session.userId)
    .eq('status', 'assigned').maybeSingle()) : null;
  if (!assignedApp || Number.isNaN(new Date(workDate).getTime())) {
    req.flash('error', 'Termin nicht gefunden.');
    return res.redirect('/profile');
  }
  const { error } = await supabase.from('substitution_requests').insert({
    job_id: jobId, student_id: req.session.userId, work_date: workDate,
    note: String(req.body.note || '').trim().slice(0, 300),
  });
  if (error) {
    req.flash('error', 'Für diesen Termin läuft bereits eine Vertretungssuche.');
    return res.redirect('/profile');
  }
  mailer.substitutionNeededAdminNotice(ADMIN_EMAIL, { studentName: req.session.name, jobId, workDate });
  n8n.notify('substitution.needed', { jobId, studentId: req.session.userId, workDate });
  req.flash('success', 'Alles klar — wir suchen eine Vertretung für diesen Termin. Danke für die frühe Info!');
  res.redirect('/profile');
});

// Vertretung übernehmen (wer zuerst zusagt, bekommt den Termin)
app.post('/profile/substitute/:id', requireAuth, async (req, res) => {
  const me = must(await supabase.from('users').select('id,name,status,paused')
    .eq('id', req.session.userId).maybeSingle());
  if (me?.status !== 'approved' || me.paused) {
    req.flash('error', 'Vertretungen kannst du nur übernehmen, wenn du freigeschaltet und nicht pausiert bist.');
    return res.redirect('/profile');
  }
  // Atomar: nur die/der Erste bekommt den Zuschlag
  const claimed = must(await supabase.from('substitution_requests')
    .update({ status: 'filled', filled_by: me.id })
    .eq('id', req.params.id).eq('status', 'open').neq('student_id', me.id)
    .select('id,job_id,work_date, jobs!inner(title,address,schedule,hourly_pay)'));
  if (!claimed.length) {
    req.flash('error', 'Diese Vertretung ist leider schon vergeben.');
    return res.redirect('/profile');
  }
  const sub = claimed[0];
  // Zuweisung zum Auftrag sicherstellen (Adresse wird dadurch sichtbar)
  const existing = must(await supabase.from('applications').select('id,status')
    .eq('job_id', sub.job_id).eq('student_id', me.id).maybeSingle());
  if (existing) {
    must(await supabase.from('applications').update({ status: 'assigned', assigned_at: new Date().toISOString() })
      .eq('id', existing.id));
  } else {
    must(await supabase.from('applications').insert({
      job_id: sub.job_id, student_id: me.id, status: 'assigned', assigned_at: new Date().toISOString(),
    }));
  }
  mailer.substitutionFilledAdminNotice(ADMIN_EMAIL, { name: me.name, jobTitle: sub.jobs.title, workDate: sub.work_date });
  n8n.notify('substitution.filled', { subId: sub.id, jobId: sub.job_id, studentId: me.id });
  req.flash('success', `Stark — du übernimmst den Termin am ${fmtDate(sub.work_date)}. Alle Details stehen jetzt in deinen Aufträgen.`);
  res.redirect('/profile');
});

// Monats-Stundenzettel hochladen (Foto, vom Kunden unterschrieben)
const sheetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      return cb(new Error('Bitte ein Foto (JPG/PNG/WebP) hochladen.'));
    }
    cb(null, true);
  },
});

app.post('/profile/timesheet', requireAuth, (req, res) => {
  sheetUpload.single('sheet')(req, res, async err => {
    if (err) { req.flash('error', err.message); return res.redirect('/profile'); }
    if (req.body._csrf !== req.session.csrf) {
      req.flash('error', 'Die Sitzung ist abgelaufen. Bitte versuche es erneut.');
      return res.redirect('/profile');
    }
    const month = String(req.body.month || '');
    if (!/^\d{4}-\d{2}$/.test(month) || !req.file) {
      req.flash('error', 'Bitte Monat wählen und ein Foto des unterschriebenen Stundenzettels anhängen.');
      return res.redirect('/profile');
    }
    const filePath = await storage.uploadTimesheet(req.file.buffer);
    const { error } = await supabase.from('timesheets').upsert(
      { student_id: req.session.userId, month, file_path: filePath, status: 'submitted' },
      { onConflict: 'student_id,month' });
    if (error) {
      storage.removeInBackground([filePath]);
      req.flash('error', 'Stundenzettel konnte nicht gespeichert werden. Bitte erneut versuchen.');
      return res.redirect('/profile');
    }
    n8n.notify('timesheet.submitted', { studentId: req.session.userId, month });
    req.flash('success', `Stundenzettel für ${month} hochgeladen — wir prüfen ihn und geben ihn zur Abrechnung frei.`);
    res.redirect('/profile');
  });
});

// Verfügbarkeit selbst pflegen: Arbeitstage + Zeitkontingent (0,5-h-Takt)
const WORK_DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

app.post('/profile/availability', requireAuth, async (req, res) => {
  const hours = parseFloat(String(req.body.weekly_hours || '').replace(',', '.'));
  if (!(hours >= 0.5 && hours <= 40) || Math.round(hours * 2) !== hours * 2) {
    req.flash('error', 'Bitte das Zeitkontingent in halben Stunden angeben (0,5 bis 40).');
    return res.redirect('/profile');
  }
  const daysRaw = Array.isArray(req.body.work_days) ? req.body.work_days : [req.body.work_days].filter(Boolean);
  const workDays = WORK_DAYS.filter(d => daysRaw.includes(d));
  if (!workDays.length) {
    req.flash('error', 'Bitte mindestens einen Arbeitstag auswählen.');
    return res.redirect('/profile');
  }
  must(await supabase.from('users').update({
    weekly_hours: hours,
    work_days: workDays,
    availability: String(req.body.availability || '').trim().slice(0, 300),
  }).eq('id', req.session.userId).eq('role', 'student'));
  n8n.notify('student.availability_updated', { studentId: req.session.userId, weeklyHours: hours, workDays });
  req.flash('success', 'Verfügbarkeit gespeichert — danke!');
  res.redirect('/profile');
});

// Selbst-Pause (Urlaub/Auszeit): pausierte Angestellte erscheinen nicht im Vermittlungs-Pool
app.post('/profile/pause', requireAuth, async (req, res) => {
  const user = must(await supabase.from('users').select('id,paused')
    .eq('id', req.session.userId).eq('role', 'student').maybeSingle());
  if (user) {
    must(await supabase.from('users').update({ paused: !user.paused }).eq('id', user.id));
    req.flash('success', user.paused
      ? 'Willkommen zurück! Du bist wieder für Einsätze verfügbar.'
      : 'Du bist jetzt pausiert und wirst nicht mehr eingeteilt, bis du zurück bist.');
  }
  res.redirect('/profile');
});

// Einsatz-Nachweis erfassen (nur für zugewiesene Einsätze) — Grundlage der Abrechnung
app.post('/profile/time', requireAuth, async (req, res) => {
  const jobId = parseInt(req.body.job_id, 10);
  const hours = parseFloat(String(req.body.hours || '').replace(',', '.'));
  const workDate = String(req.body.work_date || '');
  const note = String(req.body.note || '').trim().slice(0, 300);

  const assigned = Number.isInteger(jobId) ? must(await supabase.from('applications')
    .select('id').eq('job_id', jobId).eq('student_id', req.session.userId)
    .eq('status', 'assigned').maybeSingle()) : null;
  if (!assigned) {
    req.flash('error', 'Nachweise kannst du nur für Einsätze erfassen, denen du zugeteilt bist.');
    return res.redirect('/profile');
  }
  if (!(hours > 0 && hours <= 12)) {
    req.flash('error', 'Bitte gib die Stunden an (0,25 bis 12).');
    return res.redirect('/profile');
  }
  const d = new Date(workDate);
  const now = new Date();
  if (Number.isNaN(d.getTime()) || d > now || (now - d) > 60 * 24 * 60 * 60 * 1000) {
    req.flash('error', 'Bitte ein gültiges Datum wählen (nicht in der Zukunft, max. 60 Tage her).');
    return res.redirect('/profile');
  }
  must(await supabase.from('time_entries').insert({
    job_id: jobId, student_id: req.session.userId, work_date: workDate, hours, note,
  }));
  n8n.notify('time_entry.created', { jobId, studentId: req.session.userId, workDate, hours });
  req.flash('success', 'Einsatz erfasst — danke! Er erscheint jetzt in der Abrechnung.');
  res.redirect('/profile');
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

    // Neue Dateien liegen in Supabase Storage (Pfad enthält "/")
    if (user[col].includes('/')) {
      const file = await storage.download(user[col]);
      if (!file) return res.status(404).end();
      res.type(file.contentType);
      return res.send(file.buffer);
    }

    // Alt-Dateien aus der Zeit vor Supabase Storage: lokale Ablage
    const dir = kind === 'photo' ? 'photos' : 'cvs';
    const filePath = path.join(uploadRoot, dir, path.basename(user[col]));
    if (!fs.existsSync(filePath)) return res.status(404).end();
    res.sendFile(filePath);
  };
}
app.get('/files/photo/:userId', requireAuth, serveUserFile('photo'));
app.get('/files/cv/:userId', requireAuth, serveUserFile('cv'));

// Stundenzettel-Foto (Eigentümer:in oder Admin)
app.get('/files/timesheet/:id', requireAuth, async (req, res) => {
  const sheet = must(await supabase.from('timesheets').select('student_id,file_path')
    .eq('id', req.params.id).maybeSingle());
  if (!sheet) return res.status(404).end();
  if (sheet.student_id !== req.session.userId && req.session.role !== 'admin') {
    return res.status(403).end();
  }
  const file = await storage.download(sheet.file_path);
  if (!file) return res.status(404).end();
  res.type(file.contentType);
  res.send(file.buffer);
});

// ============================================================
// Admin
// ============================================================
app.get('/admin', requireAdmin, async (req, res) => {
  const [pendingRes, studentsRes, jobsRes, assignRes, leadsRes, customersRes, citiesRes, entriesRes, subsRes, sheetsRes] = await Promise.all([
    supabase.from('users').select('*')
      .eq('status', 'pending').eq('role', 'student').order('created_at'),
    supabase.from('users').select('id,name,email,phone,city,status,photo_path,cv_path,weekly_hours,availability,work_days,german_level,hourly_wage,allergies,paused,created_at')
      .eq('role', 'student').neq('status', 'pending').order('created_at', { ascending: false }),
    supabase.from('jobs_overview').select('*').order('created_at', { ascending: false }),
    supabase.from('applications').select('job_id,student_id').eq('status', 'assigned'),
    supabase.from('leads').select('*').order('created_at', { ascending: false }),
    supabase.from('customers').select('*').order('created_at', { ascending: false }),
    supabase.from('cities').select('*').order('name'),
    supabase.from('time_entries')
      .select('id,work_date,hours,note,status,created_at, jobs!inner(id,title,city,customer_id), users!inner(id,name,hourly_wage)')
      .order('work_date', { ascending: false }).limit(300),
    supabase.from('substitution_requests')
      .select('id,work_date,note,status,created_at,filled_by, jobs!inner(id,title,city,weekday,start_time), users!substitution_requests_student_id_fkey(id,name)')
      .order('created_at', { ascending: false }).limit(100),
    supabase.from('timesheets')
      .select('id,month,status,created_at, users!inner(id,name)')
      .order('created_at', { ascending: false }).limit(100),
  ]);
  const pending = must(pendingRes);
  const students = must(studentsRes);
  const jobs = must(jobsRes);
  const leads = must(leadsRes);
  const customers = must(customersRes);
  const cities = must(citiesRes);
  const timeEntries = must(entriesRes);
  const subs = must(subsRes);
  const timesheets = must(sheetsRes);

  // Ressourcen-Planung: verplante Stunden je Angestellte:r (Summe hours_per_week
  // der zugewiesenen Aufträge) → Rest-Kontingent
  const assignments = must(assignRes);
  const plannedByStudent = {};
  for (const a of assignments) {
    const job = jobs.find(j => j.id === a.job_id);
    plannedByStudent[a.student_id] = (plannedByStudent[a.student_id] || 0) + Number(job?.hours_per_week || 0);
  }
  // Absagen / übernommene Vertretungen je Person (interne Bewertung)
  const declineCount = {}, coverCount = {};
  for (const s of subs) {
    declineCount[s.users.id] = (declineCount[s.users.id] || 0) + 1;
    if (s.filled_by) coverCount[s.filled_by] = (coverCount[s.filled_by] || 0) + 1;
  }

  const stats = {
    activeJobs: jobs.filter(j => j.active).length,
    pendingCount: pending.length,
    approvedStudents: students.filter(s => s.status === 'approved').length,
    assignments: assignments.length,
    newLeads: leads.filter(l => l.status === 'new').length,
    activeCustomers: customers.filter(c => c.active).length,
    openHours: timeEntries.filter(t => t.status === 'open').reduce((s, t) => s + Number(t.hours), 0),
    openSubs: subs.filter(s => s.status === 'open').length,
  };
  res.render('admin', {
    title: 'Dashboard – CleanTeam',
    pending, students, jobs, leads, customers, cities, timeEntries, subs, timesheets,
    plannedByStudent, declineCount, coverCount,
    stats, needOptions: NEED_OPTIONS, jobTasks: JOB_TASKS, weekdays: WEEKDAYS, standardWage: STANDARD_WAGE,
  });
});

// ===== Stundenlohn je Angestellte:r anpassen (Bonus-Regel) =====
app.post('/admin/students/:id/wage', requireAdmin, async (req, res) => {
  const wage = parseFloat(String(req.body.hourly_wage || '').replace(',', '.'));
  if (!(wage >= 12.82 && wage <= 60)) {
    req.flash('error', 'Bitte einen Stundenlohn zwischen 12,82 € (Mindestlohn) und 60 € angeben.');
    return res.redirect('/admin#students');
  }
  const updated = must(await supabase.from('users').update({ hourly_wage: wage })
    .eq('id', req.params.id).eq('role', 'student').select('name'));
  req.flash(updated.length ? 'success' : 'error',
    updated.length ? `Stundenlohn von ${updated[0].name} auf ${wage.toFixed(2).replace('.', ',')} € gesetzt.` : 'Person nicht gefunden.');
  res.redirect('/admin#students');
});

// ===== Vertretungen verwalten =====
app.post('/admin/subs/:id/broadcast', requireAdmin, async (req, res) => {
  const sub = must(await supabase.from('substitution_requests')
    .select('id,work_date,status, jobs!inner(id,title,city,weekday,start_time,hours_per_week)')
    .eq('id', req.params.id).maybeSingle());
  if (!sub || sub.status !== 'open') {
    req.flash('error', 'Vertretungsanfrage nicht gefunden oder schon vergeben.');
    return res.redirect('/admin#subs');
  }
  // Kandidat:innen: freigeschaltet, nicht pausiert, gleiche Stadt — max. 10
  const candidates = must(await supabase.from('users')
    .select('id,name,email').eq('role', 'student').eq('status', 'approved')
    .eq('paused', false).eq('city', sub.jobs.city).limit(10));
  for (const c of candidates) {
    mailer.substitutionOffer(c, sub.jobs, sub.work_date, `${BASE_URL}/profile`);
  }
  n8n.notify('substitution.broadcast', { subId: sub.id, candidates: candidates.length });
  req.flash('success', `Vertretungsanfrage an ${candidates.length} ${candidates.length === 1 ? 'Person' : 'Personen'} in ${sub.jobs.city} gesendet — wer zuerst zusagt, übernimmt.`);
  res.redirect('/admin#subs');
});

app.post('/admin/subs/:id/cancel', requireAdmin, async (req, res) => {
  must(await supabase.from('substitution_requests').update({ status: 'cancelled' })
    .eq('id', req.params.id).eq('status', 'open'));
  req.flash('success', 'Vertretungssuche geschlossen.');
  res.redirect('/admin#subs');
});

// ===== Stundenzettel prüfen =====
app.post('/admin/timesheets/:id/status', requireAdmin, async (req, res) => {
  const status = String(req.body.status || '');
  if (!['approved', 'rejected'].includes(status)) {
    req.flash('error', 'Ungültiger Status.');
    return res.redirect('/admin#billing');
  }
  const updated = must(await supabase.from('timesheets').update({ status })
    .eq('id', req.params.id).select('month, users!inner(name)'));
  if (updated.length) {
    n8n.notify('timesheet.' + status, { id: req.params.id, month: updated[0].month });
    req.flash('success', `Stundenzettel ${updated[0].month} von ${updated[0].users.name} ${status === 'approved' ? 'freigegeben' : 'zurückgewiesen'}.`);
  }
  res.redirect('/admin#billing');
});

// ===== Angestellte sperren / entsperren =====
app.post('/admin/students/:id/block', requireAdmin, async (req, res) => {
  const updated = must(await supabase.from('users').update({ status: 'blocked' })
    .eq('id', req.params.id).eq('role', 'student').eq('status', 'approved').select('name'));
  req.flash(updated.length ? 'success' : 'error',
    updated.length ? `${updated[0].name} wurde gesperrt.` : 'Konto nicht gefunden.');
  res.redirect('/admin#students');
});

app.post('/admin/students/:id/unblock', requireAdmin, async (req, res) => {
  const updated = must(await supabase.from('users').update({ status: 'approved' })
    .eq('id', req.params.id).eq('role', 'student').eq('status', 'blocked').select('name'));
  req.flash(updated.length ? 'success' : 'error',
    updated.length ? `${updated[0].name} ist wieder freigeschaltet.` : 'Konto nicht gefunden.');
  res.redirect('/admin#students');
});

// ===== Abrechnung: offene Nachweise als abgerechnet markieren =====
app.post('/admin/billing/settle', requireAdmin, async (req, res) => {
  const ids = String(req.body.ids || '').split(',').map(s => parseInt(s, 10))
    .filter(n => Number.isInteger(n) && n > 0);
  if (!ids.length) {
    req.flash('error', 'Keine Einträge ausgewählt.');
    return res.redirect('/admin#billing');
  }
  const updated = must(await supabase.from('time_entries').update({ status: 'billed' })
    .in('id', ids).eq('status', 'open').select('id'));
  n8n.notify('billing.settled', { count: updated.length });
  req.flash('success', `${updated.length} ${updated.length === 1 ? 'Nachweis' : 'Nachweise'} als abgerechnet markiert.`);
  res.redirect('/admin#billing');
});

// ===== Leads (Kunden-Anfragen) =====
app.post('/admin/leads/:id/status', requireAdmin, async (req, res) => {
  const status = String(req.body.status || '');
  const labels = { new: 'Anfrage auf „Neu" zurückgesetzt.', contacted: 'Anfrage als kontaktiert markiert.', lost: 'Anfrage als verloren markiert.' };
  if (!labels[status]) {
    req.flash('error', 'Ungültiger Status.');
    return res.redirect('/admin#leads');
  }
  const updated = must(await supabase.from('leads').update({ status })
    .eq('id', req.params.id).select('id,name,status'));
  if (updated.length) n8n.notify('lead.status_changed', updated[0]);
  req.flash('success', labels[status]);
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
    budget_monthly: parseFloat(String(req.body.budget_monthly || '').replace(',', '.')) || null,
    extra_budget: parseFloat(String(req.body.extra_budget || '').replace(',', '.')) || null,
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
  // Stadtzentrum für die Karte geocodieren (best effort — ohne Treffer bleibt es leer)
  let lat = null, lng = null;
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', name);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('countrycodes', 'de');
    url.searchParams.set('limit', '1');
    const r = await fetch(url, { headers: { 'User-Agent': 'CleanTeam-Platform/1.0 (Stadt-Geocoding)' } });
    if (r.ok) {
      const [hit] = await r.json();
      if (hit) { lat = parseFloat(hit.lat); lng = parseFloat(hit.lon); }
    }
  } catch { /* Karte kommt ohne diesen Pin aus */ }
  const { error } = await supabase.from('cities').insert({
    name, slug: slugify(name), is_university_city: req.body.is_university_city === 'on', lat, lng,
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
    .select('id,title,city,address,lat,lng,hourly_pay,schedule,category,tasks,max_students,active,visit_interval,hours_per_week,weekday,start_time')
    .eq('active', true).order('city').order('title'));
  // Nur freigeschaltete, nicht pausierte Angestellte in den Pool
  const apps = must(await supabase.from('applications')
    .select('id,job_id,student_id,status,users!inner(name,city,photo_path,status,paused,weekly_hours,availability,work_days,german_level,allergies)')
    .eq('users.status', 'approved').eq('users.paused', false));
  const cityRows = must(await supabase.from('cities').select('name,lat,lng').not('lat', 'is', null));

  // Ressourcen: verplante Stunden je Person über ALLE zugewiesenen Aufträge
  const allAssigned = must(await supabase.from('applications')
    .select('student_id, jobs!inner(hours_per_week)').eq('status', 'assigned'));
  const planned = {};
  for (const a of allAssigned) {
    planned[a.student_id] = (planned[a.student_id] || 0) + Number(a.jobs.hours_per_week || 0);
  }

  res.json({
    cities: cityRows,
    jobs,
    applications: apps.map(a => ({
      id: a.id, jobId: a.job_id, studentId: a.student_id, status: a.status,
      name: a.users.name, studentCity: a.users.city, hasPhoto: !!a.users.photo_path,
      weeklyHours: a.users.weekly_hours, availability: a.users.availability,
      workDays: a.users.work_days || [],
      germanLevel: a.users.german_level,
      allergies: a.users.allergies,
      plannedHours: planned[a.student_id] || 0,
    })),
  });
});

app.post('/api/admin/assign', requireAdmin, apiLimiter, async (req, res) => {
  const { jobId, studentId } = req.body;
  const job = must(await supabase.from('jobs')
    .select('id,title,address,schedule,hourly_pay,max_students')
    .eq('id', jobId).eq('active', true).maybeSingle());
  if (!job) return res.status(404).json({ error: 'Auftrag nicht gefunden.' });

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
    return res.redirect('/admin#newjob');
  }
  // Stadt muss in der Städte-Verwaltung existieren — sonst entstehen Einsätze
  // in Städten, die es laut Website gar nicht gibt (Stadtseiten, Hilfe-Formular)
  const knownCity = must(await supabase.from('cities').select('id')
    .eq('name', String(city).trim()).maybeSingle());
  if (!knownCity) {
    req.flash('error', `„${String(city).trim()}" ist noch nicht in der Städte-Verwaltung angelegt. Bitte zuerst im Tab „Städte" anlegen.`);
    return res.redirect('/admin#newjob');
  }
  // Optionale Kundenzuordnung („Neuer Einsatz gehört zum Kunden")
  const customerIdRaw = parseInt(req.body.customer_id, 10);
  let customerId = null;
  if (Number.isInteger(customerIdRaw) && customerIdRaw > 0) {
    const customer = must(await supabase.from('customers').select('id')
      .eq('id', customerIdRaw).maybeSingle());
    customerId = customer?.id ?? null;
  }
  const INTERVALS = ['wöchentlich', '2x pro Woche', '3x pro Woche', 'alle 2 Wochen', 'monatlich'];
  const hoursPerWeek = parseFloat(String(req.body.hours_per_week || '').replace(',', '.'));
  // Tätigkeiten: Mehrfachauswahl, vom Kunden definiert
  const tasksRaw = Array.isArray(req.body.tasks) ? req.body.tasks : [req.body.tasks].filter(Boolean);
  const tasks = tasksRaw.filter(t => JOB_TASKS.includes(t));
  const startTime = /^\d{2}:\d{2}$/.test(String(req.body.start_time || '')) ? req.body.start_time : null;
  must(await supabase.from('jobs').insert({
    title: String(title).trim(),
    description: String(description || '').trim(),
    category: tasks[0] || 'Reinigung',
    tasks,
    city: String(city).trim(),
    address: String(address || '').trim(),
    lat: parseFloat(lat) || null,
    lng: parseFloat(lng) || null,
    hourly_pay: STANDARD_WAGE, // Beschluss: einheitlicher Standardlohn, kein Lohn je Auftrag
    schedule: String(schedule || '').trim(),
    max_students: Math.min(Math.max(parseInt(max_students, 10) || 3, 1), 20),
    requirements: String(requirements || '').trim(),
    customer_id: customerId,
    visit_interval: INTERVALS.includes(req.body.visit_interval) ? req.body.visit_interval : 'wöchentlich',
    hours_per_week: hoursPerWeek > 0 && hoursPerWeek <= 40 ? hoursPerWeek : null,
    weekday: WEEKDAYS.includes(req.body.weekday) ? req.body.weekday : null,
    start_time: startTime,
  }));
  req.flash('success', 'Auftrag erstellt.');
  res.redirect('/admin#jobs');
});

app.post('/admin/jobs/:id/toggle', requireAdmin, async (req, res) => {
  const job = must(await supabase.from('jobs').select('id,active').eq('id', req.params.id).maybeSingle());
  if (job) must(await supabase.from('jobs').update({ active: !job.active }).eq('id', job.id));
  res.redirect('/admin');
});

app.post('/admin/jobs/:id/delete', requireAdmin, async (req, res) => {
  must(await supabase.from('jobs').delete().eq('id', req.params.id));
  req.flash('success', 'Auftrag gelöscht.');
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

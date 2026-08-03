require('dotenv').config();

const express = require('express');
const session = require('express-session');
const SqliteStore = require('better-sqlite3-session-store')(session);
const bcrypt = require('bcryptjs');
const flash = require('connect-flash');
const multer = require('multer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3201;
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';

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
// Datenbank
// ============================================================
const dbPath = path.join(__dirname, 'data', 'cleaning.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL COLLATE NOCASE,
    phone TEXT,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','admin')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    city TEXT,
    photo_path TEXT,
    cv_path TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Unterhaltsreinigung',
    city TEXT NOT NULL,               -- öffentlich sichtbar (nur Stadt!)
    address TEXT NOT NULL DEFAULT '', -- vertraulich, erst nach Zuweisung sichtbar
    lat REAL, lng REAL,
    hourly_pay REAL NOT NULL DEFAULT 15.0,
    schedule TEXT NOT NULL DEFAULT '',
    max_students INTEGER NOT NULL DEFAULT 3,
    requirements TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'interested' CHECK (status IN ('interested','assigned')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    assigned_at TEXT,
    UNIQUE (job_id, student_id)
  );

  CREATE INDEX IF NOT EXISTS idx_applications_job ON applications(job_id);
  CREATE INDEX IF NOT EXISTS idx_applications_student ON applications(student_id);
`);

// Admin-Konto anlegen bzw. Passwort aus .env synchronisieren
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@cleanteam.local';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
{
  const existing = db.prepare("SELECT id FROM users WHERE role='admin' AND email=?").get(ADMIN_EMAIL);
  if (!existing) {
    const pw = ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    db.prepare("INSERT INTO users (name,email,password,role,status) VALUES ('Administrator',?,?,'admin','approved')")
      .run(ADMIN_EMAIL, bcrypt.hashSync(pw, 12));
    if (!ADMIN_PASSWORD) {
      console.log(`\n>>> Admin-Konto angelegt: ${ADMIN_EMAIL} / ${pw}`);
      console.log('>>> Bitte ADMIN_PASSWORD in .env setzen und Passwort ändern!\n');
    }
  } else if (ADMIN_PASSWORD) {
    db.prepare('UPDATE users SET password=? WHERE id=?').run(bcrypt.hashSync(ADMIN_PASSWORD, 12), existing.id);
  }
}

// ============================================================
// Uploads – NICHT öffentlich, Auslieferung nur über Auth-Routen
// ============================================================
const uploadRoot = path.join(__dirname, 'uploads');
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
  store: new SqliteStore({ client: db, expired: { clear: true, intervalMs: 15 * 60 * 1000 } }),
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
app.get('/', (req, res) => {
  const jobCount = db.prepare('SELECT COUNT(*) c FROM jobs WHERE active=1').get().c;
  const studentCount = db.prepare("SELECT COUNT(*) c FROM users WHERE role='student' AND status='approved'").get().c;
  const cityCount = db.prepare('SELECT COUNT(DISTINCT city) c FROM jobs WHERE active=1').get().c;
  res.render('home', { title: 'CleanTeam – Sorgfalt, vermittelt.', jobCount, studentCount, cityCount });
});

app.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect(req.session.role === 'admin' ? '/admin' : '/jobs');
  res.render('login', { title: 'Anmelden – CleanTeam' });
});

app.post('/login', authLimiter, (req, res) => {
  const email = String(req.body.email || '').trim();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  // Immer vergleichen (Timing), generische Fehlermeldung (kein User-Enumeration)
  const ok = user && bcrypt.compareSync(password, user.password);
  if (!ok) {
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
      const hashed = await bcrypt.hash(password, 12);
      const photo = req.files?.photo?.[0]?.filename || null;
      const cv = req.files?.cv?.[0]?.filename || null;
      db.prepare('INSERT INTO users (name,email,phone,city,password,photo_path,cv_path) VALUES (?,?,?,?,?,?,?)')
        .run(name, email, phone, city, hashed, photo, cv);
      req.flash('success', 'Bewerbung eingegangen! Wir prüfen dein Profil innerhalb von 24 Stunden.');
      res.redirect('/login');
    } catch (e) {
      cleanup();
      req.flash('error', /unique/i.test(e.message)
        ? 'Diese E-Mail-Adresse ist bereits registriert.'
        : 'Registrierung fehlgeschlagen. Bitte versuche es erneut.');
      res.redirect('/register');
    }
  });
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// ============================================================
// Studenten-Bereich  (Adresse bleibt verborgen – nur Stadt!)
// ============================================================
app.get('/jobs', requireAuth, (req, res) => {
  const cityFilter = String(req.query.city || '').trim();
  let jobs = db.prepare(`
    SELECT j.id, j.title, j.description, j.category, j.city, j.hourly_pay, j.schedule,
           j.max_students, j.requirements, j.created_at,
           (SELECT COUNT(*) FROM applications a WHERE a.job_id=j.id AND a.status='assigned') AS assigned_count
    FROM jobs j WHERE j.active=1 ORDER BY j.created_at DESC`).all();

  const cities = [...new Set(jobs.map(j => j.city))].sort();
  if (cityFilter) jobs = jobs.filter(j => j.city === cityFilter);

  const mine = db.prepare('SELECT job_id, status FROM applications WHERE student_id=?').all(req.session.userId);
  const myMap = Object.fromEntries(mine.map(a => [a.job_id, a.status]));

  res.render('jobs', { title: 'Einsätze – CleanTeam', jobs, cities, cityFilter, myMap });
});

app.post('/jobs/:id/interest', requireAuth, (req, res) => {
  const job = db.prepare('SELECT id, max_students FROM jobs WHERE id=? AND active=1').get(req.params.id);
  if (!job) { req.flash('error', 'Einsatz nicht gefunden.'); return res.redirect('/jobs'); }
  try {
    db.prepare("INSERT INTO applications (job_id, student_id) VALUES (?,?)").run(job.id, req.session.userId);
    req.flash('success', 'Interesse aktiviert – wir melden uns, sobald du eingeteilt wirst.');
  } catch {
    req.flash('error', 'Du hast dein Interesse für diesen Einsatz bereits aktiviert.');
  }
  res.redirect('/jobs');
});

app.post('/jobs/:id/withdraw', requireAuth, (req, res) => {
  const info = db.prepare("DELETE FROM applications WHERE job_id=? AND student_id=? AND status='interested'")
    .run(req.params.id, req.session.userId);
  req.flash(info.changes ? 'success' : 'error',
    info.changes ? 'Interesse zurückgezogen.' : 'Bereits eingeteilte Einsätze kannst du nur über uns absagen.');
  res.redirect('/jobs');
});

app.get('/profile', requireAuth, (req, res) => {
  const user = db.prepare('SELECT id,name,email,phone,city,status,photo_path,cv_path,created_at FROM users WHERE id=?')
    .get(req.session.userId);
  // Volle Adresse NUR für zugewiesene Einsätze
  const assigned = db.prepare(`
    SELECT j.*, a.assigned_at FROM jobs j
    JOIN applications a ON a.job_id=j.id
    WHERE a.student_id=? AND a.status='assigned' AND j.active=1
    ORDER BY a.assigned_at DESC`).all(req.session.userId);
  const interested = db.prepare(`
    SELECT j.id, j.title, j.city, j.hourly_pay, j.schedule, j.category
    FROM jobs j JOIN applications a ON a.job_id=j.id
    WHERE a.student_id=? AND a.status='interested' AND j.active=1
    ORDER BY a.created_at DESC`).all(req.session.userId);
  res.render('profile', { title: 'Mein Bereich – CleanTeam', user, assigned, interested });
});

// ============================================================
// Geschützte Datei-Auslieferung (Fotos & Lebensläufe)
// ============================================================
function serveUserFile(kind) {
  return (req, res) => {
    const targetId = parseInt(req.params.userId, 10);
    const isSelf = req.session.userId === targetId;
    const isAdmin = req.session.role === 'admin';
    if (!isSelf && !isAdmin) return res.status(403).end();
    const user = db.prepare(`SELECT ${kind === 'photo' ? 'photo_path' : 'cv_path'} AS f FROM users WHERE id=?`).get(targetId);
    if (!user || !user.f) return res.status(404).end();
    const dir = kind === 'photo' ? 'photos' : 'cvs';
    const filePath = path.join(uploadRoot, dir, path.basename(user.f));
    if (!fs.existsSync(filePath)) return res.status(404).end();
    res.sendFile(filePath);
  };
}
app.get('/files/photo/:userId', requireAuth, serveUserFile('photo'));
app.get('/files/cv/:userId', requireAuth, serveUserFile('cv'));

// ============================================================
// Admin
// ============================================================
app.get('/admin', requireAdmin, (req, res) => {
  const pending = db.prepare("SELECT * FROM users WHERE status='pending' AND role='student' ORDER BY created_at").all();
  const students = db.prepare("SELECT id,name,email,phone,city,status,photo_path,cv_path,created_at FROM users WHERE role='student' AND status!='pending' ORDER BY created_at DESC").all();
  const jobs = db.prepare(`
    SELECT j.*,
      (SELECT COUNT(*) FROM applications a WHERE a.job_id=j.id AND a.status='interested') AS interested_count,
      (SELECT COUNT(*) FROM applications a WHERE a.job_id=j.id AND a.status='assigned') AS assigned_count
    FROM jobs j ORDER BY j.created_at DESC`).all();
  const stats = {
    activeJobs: jobs.filter(j => j.active).length,
    pendingCount: pending.length,
    approvedStudents: students.filter(s => s.status === 'approved').length,
    assignments: db.prepare("SELECT COUNT(*) c FROM applications WHERE status='assigned'").get().c,
  };
  res.render('admin', { title: 'Dashboard – CleanTeam', pending, students, jobs, stats });
});

// Matching-Board (Drag & Drop)
app.get('/admin/board', requireAdmin, (req, res) => {
  res.render('board', { title: 'Vermittlung – CleanTeam' });
});

app.get('/api/admin/board', requireAdmin, (req, res) => {
  const jobs = db.prepare('SELECT id,title,city,address,hourly_pay,schedule,category,max_students,active FROM jobs WHERE active=1 ORDER BY city,title').all();
  const apps = db.prepare(`
    SELECT a.id, a.job_id, a.student_id, a.status, u.name, u.city AS student_city, u.photo_path
    FROM applications a JOIN users u ON u.id=a.student_id
    WHERE u.status='approved'`).all();
  res.json({
    jobs,
    applications: apps.map(a => ({
      id: a.id, jobId: a.job_id, studentId: a.student_id, status: a.status,
      name: a.name, studentCity: a.student_city, hasPhoto: !!a.photo_path,
    })),
  });
});

app.post('/api/admin/assign', requireAdmin, apiLimiter, (req, res) => {
  const { jobId, studentId } = req.body;
  const job = db.prepare('SELECT id, max_students FROM jobs WHERE id=? AND active=1').get(jobId);
  if (!job) return res.status(404).json({ error: 'Einsatz nicht gefunden.' });
  const assignedCount = db.prepare("SELECT COUNT(*) c FROM applications WHERE job_id=? AND status='assigned'").get(job.id).c;
  if (assignedCount >= job.max_students) {
    return res.status(409).json({ error: `Team ist voll (max. ${job.max_students}).` });
  }
  const info = db.prepare(`
    UPDATE applications SET status='assigned', assigned_at=datetime('now')
    WHERE job_id=? AND student_id=? AND status='interested'`).run(jobId, studentId);
  if (!info.changes) return res.status(404).json({ error: 'Keine offene Interessensmeldung gefunden.' });
  res.json({ ok: true });
});

app.post('/api/admin/unassign', requireAdmin, apiLimiter, (req, res) => {
  const { jobId, studentId } = req.body;
  const info = db.prepare(`
    UPDATE applications SET status='interested', assigned_at=NULL
    WHERE job_id=? AND student_id=? AND status='assigned'`).run(jobId, studentId);
  if (!info.changes) return res.status(404).json({ error: 'Zuweisung nicht gefunden.' });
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

app.post('/admin/jobs', requireAdmin, (req, res) => {
  const { title, description, category, city, address, lat, lng, hourly_pay, schedule, max_students, requirements } = req.body;
  if (!title || !city) {
    req.flash('error', 'Titel und Stadt sind Pflichtfelder.');
    return res.redirect('/admin');
  }
  db.prepare(`INSERT INTO jobs (title,description,category,city,address,lat,lng,hourly_pay,schedule,max_students,requirements)
              VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(
      String(title).trim(), String(description || '').trim(), String(category || 'Unterhaltsreinigung'),
      String(city).trim(), String(address || '').trim(),
      parseFloat(lat) || null, parseFloat(lng) || null,
      Math.min(Math.max(parseFloat(hourly_pay) || 15, 12.82), 60),
      String(schedule || '').trim(),
      Math.min(Math.max(parseInt(max_students, 10) || 3, 1), 20),
      String(requirements || '').trim()
    );
  req.flash('success', 'Einsatz erstellt.');
  res.redirect('/admin');
});

app.post('/admin/jobs/:id/toggle', requireAdmin, (req, res) => {
  db.prepare('UPDATE jobs SET active = 1 - active WHERE id=?').run(req.params.id);
  res.redirect('/admin');
});

app.post('/admin/jobs/:id/delete', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM jobs WHERE id=?').run(req.params.id);
  req.flash('success', 'Einsatz gelöscht.');
  res.redirect('/admin');
});

app.post('/admin/students/:id/approve', requireAdmin, (req, res) => {
  db.prepare("UPDATE users SET status='approved' WHERE id=? AND role='student'").run(req.params.id);
  req.flash('success', 'Profil freigeschaltet.');
  res.redirect('/admin');
});

app.post('/admin/students/:id/reject', requireAdmin, (req, res) => {
  db.prepare("UPDATE users SET status='rejected' WHERE id=? AND role='student'").run(req.params.id);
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

const server = app.listen(PORT, () => {
  console.log(`\nCleanTeam läuft: http://localhost:${PORT}  (${NODE_ENV})\n`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => { db.close(); process.exit(0); });
  });
}

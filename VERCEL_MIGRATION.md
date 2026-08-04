# Vercel Migration Guide – CleanTeam

Diese Dokumentation beschreibt die Änderungen, die für die Vercel-Deployment durchgeführt wurden.

## Problem: Native Dependencies & Ephemeres Dateisystem

Deine ursprüngliche Express-App war nicht mit Vercel kompatibel:
- **`better-sqlite3`**: Natives C++-Addon, das Compile-Fehler in Vercel verursacht
- **`better-sqlite3-session-store`**: Speichert Sessions in `data/sessions.db` (ephemer auf Vercel)
- **Lokales Dateisystem**: Uploads in `/uploads/` gehen bei jedem Kaltstart verloren
- **Fehlende `vercel.json`**: Vercel wusste nicht, wie die Express-App geroutet werden soll

## Lösung: PostgreSQL Sessions + `vercel.json`

### 1. **Dependencies aktualisiert**
```bash
# Entfernt:
better-sqlite3
better-sqlite3-session-store

# Hinzugefügt:
connect-pg-simple          # Session-Store für PostgreSQL
```

### 2. **Session-Storage: SQLite → PostgreSQL**

**Vorher (nicht auf Vercel):**
```javascript
const SqliteStore = require('better-sqlite3-session-store')(session);
const sessionsDb = new Database('data/sessions.db');
```

**Nachher (Vercel-kompatibel):**
```javascript
const PgSession = require('connect-pg-simple').default;
const pgPool = new Pool({ connectionString: process.env.SUPABASE_DB_URL });

app.use(session({
  store: new PgSession({ pool: pgPool, tableName: 'session' }),
  // ...
}));
```

**Vorteil:** Sessions sind persistent in Supabase PostgreSQL, nicht im ephemeren Dateisystem.

### 3. **`vercel.json` erstellt**

Diese Datei teilt Vercel mit, wie es die Express-App ausführen und routen soll:
```json
{
  "buildCommand": "npm run build",
  "devCommand": "npm run dev",
  "outputDirectory": ".",
  "routes": [
    {
      "src": "/.*",
      "dest": "/server.js"
    }
  ]
}
```

### 4. **Environment Variables für Vercel**

Du musst folgende Variablen in Vercel setzen (Settings → Environment Variables):

| Variable | Wert | Hinweise |
|----------|------|---------|
| `SESSION_SECRET` | Zufälliger 32-Byte-String | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `SUPABASE_SECRET_KEY` | Aus Supabase Dashboard | Settings → API Keys → Secret key |
| `SUPABASE_URL` | Aus Supabase Dashboard | Settings → API Keys → Project URL |
| `SUPABASE_DB_URL` | Aus Supabase Dashboard | Connect → Session pooler → URI (mit DB-Passwort!) |
| `SUPABASE_PUBLISHABLE_KEY` | Aus Supabase Dashboard | Settings → API Keys → Publishable key |
| `ADMIN_EMAIL` | z. B. `admin@cleanteam.local` | Admin-Account |
| `ADMIN_PASSWORD` | Starkes Passwort | Admin-Account |
| `BASE_URL` | Deine Vercel-URL | z. B. `https://myapp-123.vercel.app` |
| `TRUST_PROXY` | `1` | Für X-Forwarded-* Header in Vercel |
| `NODE_ENV` | `production` | Produktions-Modus |

### 5. **Session-Tabelle**

`connect-pg-simple` erstellt die Session-Tabelle automatisch beim ersten Start:
```sql
CREATE TABLE "session" (
  "sid" varchar NOT NULL,
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL,
  PRIMARY KEY ("sid")
);
```

Falls du sie manuell erstellen möchtest, führe folgendes SQL in Supabase aus (SQL-Editor):
```sql
\i db/001_create_sessions_table.sql
```

## Deployment auf Vercel

### 1. **Vercel CLI installieren** (optional, aber empfohlen)
```bash
npm install -g vercel
vercel login
```

### 2. **Lokal testen** (mit `.env.local`)
```bash
# Stelle sicher, dass .env.local alle erforderlichen Variablen hat:
SESSION_SECRET=... (32 Bytes hex)
SUPABASE_DB_URL=...
SUPABASE_SECRET_KEY=...
etc.

npm run dev
```

### 3. **Mit Vercel CLI deployen**
```bash
vercel
# oder für Production:
vercel --prod
```

### 4. **Mit GitHub + Vercel Dashboard**
- Verbinde das Repository mit Vercel (Dashboard → Add New → Project)
- Vercel erkennt automatisch die `vercel.json`
- Setze Environment Variables in Settings → Environment Variables
- Jeder Push zu `main` deployt automatisch (mit Preview für andere Branches)

## Troubleshooting

### ❌ "SESSION_SECRET nicht gesetzt"
```
Error: SESSION_SECRET environment variable is required in production
```
**Lösung:** Setze `SESSION_SECRET` in Vercel Settings.

### ❌ "Cannot connect to Supabase"
```
Error: connect ENOTFOUND db.supabase.co
```
**Lösung:** 
1. Prüfe `SUPABASE_DB_URL` – muss vollständige PostgreSQL-URI sein
2. Nutze **Session pooler** (nicht Direct connection) wegen Lambda-Timeouts
3. Verifica dass die Supabase-URL korrekt ist

### ❌ "Sessions werden nicht gespeichert"
```
Error: table "session" does not exist
```
**Lösung:** 
1. Führe folgendes in Supabase SQL-Editor aus:
```sql
CREATE TABLE IF NOT EXISTS "session" (
  "sid" varchar NOT NULL,
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL,
  PRIMARY KEY ("sid")
);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
```

### ❌ "Dateien-Uploads funktionieren nicht"
```
Error: ENOENT: no such file or directory, open '/uploads/...'
```
**Lösung (Zukunft):** Nutze Vercel Blob (siehe Punkt unten).

## Nächste Schritte (Optional)

### 🔄 Datei-Uploads auf Vercel Blob migrieren
Wenn du Datei-Uploads brauchst, nutze Vercel Blob statt lokales Dateisystem:
```javascript
import { put, get } from '@vercel/blob';

// Statt fs.writeFileSync()
await put(`uploads/${filename}`, fileBuffer, { access: 'private' });
```

### 📊 Monitoring & Logs
- **Vercel Deployments:** https://vercel.com/danone1486-alt/rheinpflege
- **Live Logs:** `vercel logs <URL>` (mit CLI)
- **Supabase Logs:** Supabase Dashboard → Database → Logs

### ✅ Pre-Flight Checklist vor Production Deploy
- [ ] Alle Environment Variables gesetzt (siehe Tabelle oben)
- [ ] `SUPABASE_DB_URL` nutzt Session pooler, nicht Direct connection
- [ ] `SESSION_SECRET` ist ein zufälliger 32-Byte-String
- [ ] Session-Tabelle existiert in Supabase
- [ ] `BASE_URL` auf deine Production-URL gesetzt
- [ ] Lokal mit `npm run dev` getestet
- [ ] GitHub Branch mit Vercel verbunden

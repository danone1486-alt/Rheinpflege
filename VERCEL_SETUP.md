# 🚀 Vercel Setup – CleanTeam

Dies ist die **Schritt-für-Schritt-Anleitung** zum Deployen auf Vercel.

## Phase 1: Vorbereitung (5 Min)

### 1.1 Supabase Zugangsdaten sammeln
Gehe zu https://app.supabase.com → Dein Projekt:

1. **Settings → API Keys** kopieren:
   - ✅ `SUPABASE_URL` (Project URL)
   - ✅ `SUPABASE_PUBLISHABLE_KEY` (Anon key / sb_anon...)
   - ✅ `SUPABASE_SECRET_KEY` (Service role key / sb_... — **GEHEIM!**)

2. **Connect → Session pooler** öffnen:
   - ✅ `SUPABASE_DB_URL` kopieren (Connection string mit Passwort!)
   - **WICHTIG:** Nutze **Session pooler**, nicht Direct connection (wegen Vercel Timeout)

### 1.2 Secrets generieren
Terminal öffnen:
```bash
# SESSION_SECRET generieren (32 Bytes Hex)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# Output: z. B. a7f3e9...

# BASE_URL später setzen (nach Vercel Deployment)
```

## Phase 2: Vercel Projekt verbinden (5 Min)

### 2.1 Mit GitHub verbinden (empfohlen)
1. Gehe zu https://vercel.com/dashboard
2. Klick: **Add New → Project**
3. **Import Git Repository** → `danone1486-alt/Rheinpflege`
4. Klick: **Import**

### 2.2 Oder mit Vercel CLI (Alternative)
```bash
npm install -g vercel
vercel login
vercel link                    # Wähle: Existing project
vercel env add SESSION_SECRET  # (siehe Phase 3)
```

## Phase 3: Environment Variables in Vercel setzen (10 Min)

Gehe zu https://vercel.com/danone1486-alt/rheinpflege/settings/environment-variables

Setze folgende Variablen (Production + Preview):

| Variable | Wert | Beispiel |
|----------|------|---------|
| `SESSION_SECRET` | Aus Phase 1.2 | `a7f3e9d2f8a1c4b5...` (32 Bytes Hex) |
| `SUPABASE_URL` | Aus Phase 1.1 | `https://uxrfieqeppvxugsivkyq.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Aus Phase 1.1 | `eyJhbGc...` (sb_anon_...) |
| `SUPABASE_SECRET_KEY` | Aus Phase 1.1 | `eyJhbGc...` (sb_..., **GEHEIM!**) |
| `SUPABASE_DB_URL` | Aus Phase 1.1 | `postgres://postgres.xxx:pwd@xxx.pooler.supabase.com/postgres` |
| `ADMIN_EMAIL` | Deine Admin-Email | `admin@cleanteam.local` |
| `ADMIN_PASSWORD` | Starkes Passwort | `MyS3cur3P@ssw0rd!` |
| `TRUST_PROXY` | `1` | `1` |
| `NODE_ENV` | `production` | `production` |

**Nach Deploy setzen:**
- `BASE_URL` = Deine Vercel-URL (z. B. `https://rheinpflege-123.vercel.app`)

## Phase 4: Session-Tabelle in Supabase (2 Min)

Gehe zu https://app.supabase.com → Dein Projekt → **SQL Editor**

Klick: **New Query** und füge ein:
```sql
CREATE TABLE IF NOT EXISTS "session" (
  "sid" varchar NOT NULL COLLATE "default",
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL,
  PRIMARY KEY ("sid")
) WITH (OIDS=FALSE);

CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
```

Klick: **Run** ✅

## Phase 5: Deployment (5 Min)

### 5.1 Mit GitHub automatisch
- Vercel überwacht deinen Branch `main`
- Jeder Push triggert ein neues Deployment
- Sieh Progress unter https://vercel.com/danone1486-alt/rheinpflege/deployments

### 5.2 Mit Vercel CLI manuell
```bash
cd /vercel/share/v0-project
vercel --prod
```

## Phase 6: Verifizierung (5 Min)

Nach erfolgreichem Deployment:

### 6.1 URL testen
1. Gehe zu https://rheinpflege-[HASH].vercel.app (aus Vercel Dashboard)
2. Solltest du auf die Login-Seite umgeleitet werden ✅

### 6.2 Mit Admin-Account anmelden
- Email: `admin@cleanteam.local` (oder was du in Env-Var gesetzt hast)
- Password: `MyS3cur3P@ssw0rd!` (oder was du gesetzt hast)
- Klick: **Login**

### 6.3 Logs prüfen
```bash
vercel logs https://rheinpflege-[HASH].vercel.app --tail
```

Solltest du das sehen (zu Beginn):
```
⌛ Initalisiere CleanTeam...
✅ CleanTeam läuft: https://rheinpflege-[HASH].vercel.app
```

## ⚠️ Troubleshooting

### ❌ Build Fehler: `better-sqlite3 not found`
**Problem:** Old `node_modules` Cache  
**Lösung:**
1. Gehe zu Vercel Settings → Git
2. Klick: **Clear Build Cache**
3. Redeploye mit: `vercel --prod`

### ❌ Login funktioniert nicht
**Problem:** SESSION_SECRET oder DB-URL falsch  
**Lösung:**
1. Prüfe `SUPABASE_DB_URL` — **Session pooler** auswählen, nicht Direct!
2. Prüfe `SESSION_SECRET` — 32 Bytes Hex?
3. Versuche Vercel Logs: `vercel logs ... --tail`

### ❌ "table session does not exist"
**Problem:** Session-Tabelle nicht erstellt  
**Lösung:** Führe SQL-Query aus Phase 4 aus

### ❌ "Cannot reach Supabase"
**Problem:** SUPABASE_URL falsch oder Firewall  
**Lösung:**
1. Prüfe SUPABASE_URL in Supabase Dashboard
2. Stelle sicher, dass Supabase-Projekt nicht paused ist

## 📊 Nach dem Deployment

### Logs live verfolgen
```bash
vercel logs https://rheinpflege-[HASH].vercel.app --tail
```

### Performance checken
- Vercel Analytics: https://vercel.com/danone1486-alt/rheinpflege/analytics
- Supabase DB Logs: Supabase Dashboard → Database → Logs

### Weitere Deployments
- **Production:** Merge zu `main` → Automatisch deployed
- **Preview:** Erstelle PR → Automatisch Preview-URL

## ✅ Checkliste für Production

- [ ] Alle Env-Vars gesetzt (siehe Phase 3)
- [ ] Session-Tabelle in Supabase erstellt (Phase 4)
- [ ] Test-Deployment erfolgreich
- [ ] Admin-Login funktioniert
- [ ] BASE_URL auf Production-Domain gesetzt
- [ ] Supabase-Projekt **nicht paused**
- [ ] Regelmäßig Logs prüfen

---

**Fragen?** Siehe `VERCEL_MIGRATION.md` für technische Details oder kontaktiere den Support.

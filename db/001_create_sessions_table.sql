-- Session-Tabelle für connect-pg-simple
-- Diese wird automatisch von connect-pg-simple erstellt, wenn sie fehlt,
-- aber wir definieren sie hier explizit für Migrationen und Verständnis.

CREATE TABLE IF NOT EXISTS "session" (
  "sid" varchar NOT NULL COLLATE "default",
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL,
  PRIMARY KEY ("sid")
) WITH (OIDS=FALSE);

CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");

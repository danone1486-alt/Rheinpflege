// Migrations-Runner: führt db/migrations/*.sql der Reihe nach gegen Supabase aus.
// Benötigt SUPABASE_DB_URL in .env (Dashboard -> Connect -> Session pooler URI).
// Bereits ausgeführte Migrationen werden in public.schema_migrations vermerkt.
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function main() {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) {
    console.error('FEHLER: SUPABASE_DB_URL fehlt in .env');
    console.error('Supabase Dashboard -> Connect -> Session pooler -> URI kopieren (inkl. DB-Passwort).');
    process.exit(1);
  }

  const dir = path.join(__dirname, '..', 'db', 'migrations');
  const files = fs.readdirSync(dir).filter(f => /^\d+_.+\.sql$/.test(f)).sort();
  if (!files.length) return console.log('Keine Migrationen gefunden.');

  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(`create table if not exists public.schema_migrations (
      name text primary key, applied_at timestamptz not null default now())`);
    const done = new Set((await client.query('select name from public.schema_migrations')).rows.map(r => r.name));

    for (const file of files) {
      if (done.has(file)) { console.log(`- ${file} (bereits ausgeführt)`); continue; }
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      console.log(`> ${file} wird ausgeführt ...`);
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into public.schema_migrations (name) values ($1)', [file]);
        await client.query('commit');
        console.log(`  OK`);
      } catch (e) {
        await client.query('rollback');
        throw new Error(`${file} fehlgeschlagen: ${e.message}`);
      }
    }
    console.log('Fertig.');
  } finally {
    await client.end();
  }
}

main().catch(e => { console.error(e.message); process.exit(1); });

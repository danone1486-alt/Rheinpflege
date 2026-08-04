// Serverseitige Supabase-Clients.
// WICHTIG: signInWithPassword NIEMALS auf dem DB-Client aufrufen — der Client
// übernimmt sonst in-memory die User-Session und alle folgenden Queries laufen
// mit dem User-Token statt dem Secret Key (RLS blockt dann alles).
const { createClient } = require('@supabase/supabase-js');

const url = process.env.SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
if (!url || !secretKey) {
  console.error('FATAL: SUPABASE_URL / SUPABASE_SECRET_KEY fehlen in .env');
  process.exit(1);
}

// DB- und Admin-API-Client (Secret Key, umgeht RLS — niemals an den Client geben)
const supabase = createClient(url, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Reiner Auth-Client, ausschließlich zur Passwort-Prüfung (signInWithPassword).
// Nutzt den Publishable Key, fällt ohne ihn auf den Secret Key zurück.
const supabaseAuth = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY || secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

module.exports = { supabase, supabaseAuth };

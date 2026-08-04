// Serverseitiger Supabase-Client (Secret Key — umgeht RLS, niemals an den Client geben)
const { createClient } = require('@supabase/supabase-js');

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error('FATAL: SUPABASE_URL / SUPABASE_SECRET_KEY fehlen in .env');
  process.exit(1);
}

module.exports = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

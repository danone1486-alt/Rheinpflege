// Datei-Uploads → Supabase Storage (Bucket "uploads", privat).
// Regel (AGENTS.md): Bilder werden VOR dem Upload immer auf Qualität 80
// komprimiert (sharp → WebP, max. 1200 px Kantenlänge). Gilt für alle
// bestehenden und künftigen Upload-Features.

const crypto = require('crypto');
const sharp = require('sharp');
const { supabase } = require('./supabase');

const BUCKET = 'uploads';
const IMAGE_QUALITY = 80;   // verbindlich, siehe AGENTS.md
const IMAGE_MAX_PX = 1200;  // längste Kante

// Bucket idempotent anlegen (beim Bootstrap, wie ensureAdmin)
async function ensureBucket() {
  const { error } = await supabase.storage.createBucket(BUCKET, { public: false });
  if (error && !/already exists|duplicate/i.test(error.message)) {
    throw new Error(`Supabase Storage: ${error.message}`);
  }
}

async function compressImage(buffer) {
  return sharp(buffer)
    .rotate() // EXIF-Orientierung übernehmen
    .resize({ width: IMAGE_MAX_PX, height: IMAGE_MAX_PX, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: IMAGE_QUALITY })
    .toBuffer();
}

function randomName(prefix, ext) {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
}

async function uploadTo(path, buffer, contentType) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, buffer, { contentType });
  if (error) throw new Error(`Supabase Storage: ${error.message}`);
  return path;
}

// Foto: komprimieren (Q80, WebP) und hochladen → gibt den Storage-Pfad zurück
async function uploadPhoto(buffer) {
  const compressed = await compressImage(buffer);
  return uploadTo(`photos/${randomName('photo', 'webp')}`, compressed, 'image/webp');
}

// Lebenslauf (PDF): unverändert hochladen
async function uploadCv(buffer) {
  return uploadTo(`cvs/${randomName('cv', 'pdf')}`, buffer, 'application/pdf');
}

// Monats-Stundenzettel (Foto): komprimieren (Q80) und hochladen
async function uploadTimesheet(buffer) {
  const compressed = await compressImage(buffer);
  return uploadTo(`timesheets/${randomName('sheet', 'webp')}`, compressed, 'image/webp');
}

// Datei für die Auth-Routen laden
async function download(path) {
  const { data, error } = await supabase.storage.from(BUCKET).download(path);
  if (error || !data) return null;
  const contentType = path.endsWith('.pdf') ? 'application/pdf'
    : path.endsWith('.webp') ? 'image/webp'
    : 'application/octet-stream';
  return { buffer: Buffer.from(await data.arrayBuffer()), contentType };
}

// Aufräumen (fire-and-forget, z. B. wenn das Anlegen des Profils fehlschlägt)
function removeInBackground(paths) {
  const list = paths.filter(Boolean);
  if (!list.length) return;
  supabase.storage.from(BUCKET).remove(list)
    .catch(err => console.error('[storage] Löschen fehlgeschlagen:', err.message));
}

module.exports = { ensureBucket, uploadPhoto, uploadCv, uploadTimesheet, download, removeInBackground };

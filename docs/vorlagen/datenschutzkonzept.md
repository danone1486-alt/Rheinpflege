# Datenschutzkonzept — [Firmenname] GbR

**Verantwortlich:** [Name], [Anschrift], [E-Mail]

## Systeme & Auftragsverarbeiter
Eigene Plattform; Hosting Vercel, Datenbank/Dateispeicher Supabase (EU),
E-Mail-Versand Brevo. Auftragsverarbeitungsverträge nach Art. 28 DSGVO liegen vor.

## Verarbeitete Daten
- Kund:innen: Kontaktdaten, Adresse, Pflegegrad, Bedarf, Einsatzdokumentation.
- Helfer:innen: Bewerbungsdaten (Lebenslauf, Foto), Verfügbarkeit, Lohn, Nachweise.

## Technische & organisatorische Maßnahmen
- Zugriff nur über persönliche Konten; Admin-Bereich getrennt; Sperr-Funktion.
- Transportverschlüsselung (TLS); Datenbankzugriff nur serverseitig, Row Level
  Security aktiv; CSRF-Schutz auf allen schreibenden Anfragen.
- Kundenadressen erst nach verbindlicher Einteilung sichtbar.
- Dateien in privatem Storage, Auslieferung nur authentifiziert; Bilder komprimiert.
- Backups durch Supabase; Löschung auf Wunsch bzw. nach Ablauf gesetzlicher Fristen.

## Betroffenenrechte
Auskunft, Berichtigung, Löschung, Einschränkung, Übertragbarkeit, Widerspruch —
Kontakt über [E-Mail]. Einwilligungen werden in allen Formularen eingeholt.

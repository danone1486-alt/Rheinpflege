# SPEC — Rheinpflege / CleanTeam: Ausbau zur Alltagshilfe-Plattform

Stand: 2026-08-04

**Leitsatz:** Design und Grundfunktionen der bestehenden Seite bleiben.
Das Produkt bleibt im Kern „Personen vermitteln und zuweisen" — so einfach wie jetzt.
Was dazukommt: ein Kunden-Funnel mit Budget-Rechner, Kriterien-Matching,
digitaler Leistungsnachweis mit Unterschrift, automatisierte Abrechnung —
und n8n als Automatisierungs-Schicht.

---

## 1. Geschäftsmodell

Zwei Kundengruppen, eine Helferbasis:

- **Einrichtungen** (Pflege-/Seniorenheime): Reinigungseinsätze — das bestehende Geschäft.
- **Privatkunden mit Pflegegrad** (neu): Alltagshilfe (Haushalt, Einkauf, Begleitung,
  Gesellschaft). Wer einen Pflegegrad hat, hat Anspruch auf den
  **Entlastungsbetrag (§ 45b SGB XI): 131 €/Monat** — die Hilfe kostet den Kunden
  damit in der Regel nichts.
- **Helfer:** Studierende auf Minijob-Basis (vorhanden).

Kernrechnung: 131 €/Monat ÷ Stundensatz (z. B. 32,90 €) ≈ **4 h Hilfe/Monat**
ohne Eigenanteil. Der Student erhält 14–17 €/h → gesunde Rohmarge.
Diese Rechnung bildet der **Budget-Rechner** auf der Website ab (Stundensatz konfigurierbar).

Abrechnung: Phase 1 Rechnung an Kunde/Einrichtung · Phase 3 direkte Abrechnung
mit der Pflegekasse (Kostenerstattung/Abtretung).

Wichtiges Produktprinzip: **Der Kunde braucht keine App und keinen Login.**
Erstkontakt telefonisch, Unterschrift auf dem Handy des Helfers.

## 2. Was bleibt (unverändert)

- **Stack:** Express 5 + EJS + Supabase + Brevo + Vercel (AGENTS.md gilt weiter).
- **Design-System:** `public/css/style.css` (Apple-Ästhetik, Glas-Nav, Tokens) —
  alle neuen Seiten nutzen ausschließlich diese Tokens/Komponenten.
- **Bestehende Funktionen:** Login/Registrierung (Supabase Auth), Studenten-Freigabe
  (pending/approved), Jobs mit Interesse/Rückzug, Admin-Board mit Zuweisen/Entziehen,
  Datei-Uploads (Foto/CV), Passwort-Reset via Brevo.
- **Konvention:** Öffentlich nur Stadt sichtbar, Adresse erst nach Zuweisung.

## 3. Rollen

1. **Kunde** (neu als Datensatz, NICHT als Login): Privatperson mit Pflegegrad oder
   Einrichtung. Kommt per Telefon/Lead-Formular rein, wird vom Admin angelegt.
2. **Student/Helfer** (vorhanden): registriert sich, wird geprüft, meldet Interesse,
   wird zugewiesen, dokumentiert Einsätze künftig digital.
3. **Admin/Vermittler** (vorhanden): legt Kunden & Jobs an, matcht, weist zu,
   rechnet ab.

## 4. Öffentliche Website (Ausbau)

Zwei getrennte Funnels — Kunden und Helfer — mit klaren Einstiegen:

- **`/` Landing:** Zwei Hero-CTAs — „Hilfe anfragen" (Kunde) / „Job finden" (Student).
  Trust-Elemente: Städte, Anzahl Helfer, Ablauf in 3 Schritten.
- **`/hilfe` Kunden-Funnel:**
  - **Budget-Rechner** (Herzstück, Lead-Magnet): Eingabe Pflegegrad + Bedarf →
    Ausgabe „Ihnen stehen X h/Monat zu, in der Regel ohne Eigenanteil".
    Rein clientseitig (`public/js/rechner.js`), am Ende Lead-Formular.
  - **Lead-Formular:** Name, Telefon, PLZ/Stadt, Hilfebedarf (Checkboxen:
    Haushalt, Einkauf, Begleitung, Gesellschaft), Pflegegrad (optional).
    → Tabelle `leads` + n8n-Webhook (siehe §9).
- **`/staedte` + `/staedte/:slug`:** SEO-Seiten pro Stadt (aus Tabelle `cities`),
  zeigen aktive Städte + lokale Helferzahl.
- **`/jobs` (vorhanden):** bleibt, mit Stadt-Filter.
- **`/so-funktionierts`:** Ablauf für beide Seiten, FAQ (Pflegegrad, Entlastungsbetrag,
  Minijob).

## 5. Matching & Zuweisung (Kern-Feature)

Ziel: hohe Trefferquote durch Eigenschaften-Abgleich (z. B. Haustier ↔ Allergie),
passender Helfer innerhalb von 7 Tagen. Bewusst einfach gehalten:

- **Neue Job-/Kundenfelder:** benötigte Leistungen (Tags), Haustiere,
  Sprache, Wunschzeiten.
- **Neue Studentenfelder:** Verfügbarkeiten (Wochentage/Zeitfenster), Leistungs-Tags,
  Ausschlüsse (z. B. Tierhaarallergie), Umkreis (PLZ + km).
- **Match-Score im Admin-Board:** Beim Öffnen eines Jobs sortierte Kandidatenliste:
  `Score = Nähe (lat/lng vorhanden) + Tag-Überschneidung + Verfügbarkeit − Ausschlüsse`.
  Kein ML, eine SQL-/JS-Funktion. Admin bleibt der Entscheider — **Zuweisen bleibt
  ein Klick wie heute.**
- **Benachrichtigung:** Zuweisung → Brevo-Mail an Student mit Adresse + Kundenkontakt,
  Student ruft Kunden an (Erstkontakt immer telefonisch).

## 6. Einsätze & digitaler Leistungsnachweis

Der größte Effizienz-Hebel Richtung Profitabilität:

- **`/einsatz` (mobile Web-View für Studenten, keine native App nötig):**
  Student sieht seine zugewiesenen Kunden, startet Einsatz (Check-in),
  beendet ihn (Check-out), Kunde **unterschreibt auf dem Handy des Studenten**
  (Canvas-Signatur, als PNG in Supabase Storage).
- Ergebnis: Datensatz in `visits` (Dauer, Leistungen, Signatur) =
  **digitaler Leistungsnachweis**.
- Monatsende: Leistungsnachweise je Kunde → PDF → Rechnung (Phase 1 manuell
  per Knopfdruck, Phase 3 automatisch via n8n).

## 7. Datenmodell-Erweiterungen

Jede Phase als eigene Migration in `db/migrations/` (Richtlinie in `db/README.md`).
Geplante neue Tabellen (Kurzform):

```
cities        (id, name, slug, active, is_university_city)
leads         (id, name, phone, email, city, needs text[], care_level, source, status, created_at)
customers     (id, name, phone, address, city, lat/lng, care_level, budget_monthly,
               needs text[], pets, language, notes, active)
jobs          → + customer_id FK, needs text[], pets, language, time_windows jsonb
users         → + availability jsonb, skills text[], exclusions text[], radius_km, plz
visits        (id, job_id, student_id, customer_id, started_at, ended_at,
               services text[], signature_path, note, status)
invoices      (id, customer_id, period, total_hours, amount, pdf_path, status)
```

Uploads (Signaturen, Rechnungen) → **Supabase Storage** (löst auch das offene
`uploads/`-Problem auf Vercel).

## 8. Admin-Ausbau

- **Board (vorhanden)** bleibt die Zentrale; ergänzt um:
  - Tab **Leads** (neu → kontaktiert → Kunde angelegt / verloren)
  - Kandidatenliste mit Match-Score (§5)
  - Tab **Abrechnung**: Monatsübersicht Stunden je Kunde, „PDF erzeugen"-Knopf
- **Kunden-Verwaltung:** CRUD, Job(s) direkt aus Kunde anlegen.
- **Städte-Verwaltung:** aktive Städte pflegen (steuert Stadt-Seiten & Marquee).

## 9. n8n-Automatisierung

n8n läuft separat (Cloud oder eigener Server). Anbindung über zwei Muster:
**(a)** Server → n8n-Webhook (`lib/n8n.js`, fire-and-forget wie `lib/mailer.js` —
Fehler dürfen nie einen Request abbrechen), **(b)** n8n → Server über wenige
API-Endpunkte mit Token (`N8N_API_TOKEN` in `.env`).

Konkrete Workflows, nach Wert sortiert:

1. **Lead-Funnel:** Webhook bei neuem Lead → Slack/Telegram-Ping an Admin →
   nach 24 h ohne Statuswechsel Erinnerung → nach 3 Tagen Follow-up-Mail (Brevo)
   an den Lead.
2. **Studenten-Onboarding:** Registrierung → Willkommensmail → Erinnerung, wenn
   Foto/CV nach 48 h fehlen → Ping an Admin, wenn Profil vollständig (Freigabe fällig).
3. **Matching-Nudge:** Job 7 Tage ohne Zuweisung → Report an Admin mit Top-3-Kandidaten
   (n8n fragt Score-Endpunkt ab).
4. **Einsatz-Erinnerung:** Cron morgens → Studenten mit heutigen Einsätzen erinnern;
   Check-out ohne Signatur → Nachfass-Mail.
5. **Monats-Abrechnung:** 1. des Monats → alle `visits` des Vormonats je Kunde
   aggregieren → PDF-Leistungsnachweis + Rechnung erzeugen → Admin zur Freigabe →
   Versand. (Phase 3)
6. **KPI-Digest:** Wöchentlich an Admin: neue Leads, neue Bewerber, offene Jobs,
   Stunden je Stadt — die Steuerungs-Sicht für Marketing-Budget je Stadt.

## 9a. Beschlüsse aus dem Gründungsgespräch (04.08.2026)

**Terminologie:** Admin-seitig heißen Einsätze ab jetzt **„Aufträge"** (ein Kunde → mehrere
Aufträge, z. B. Auftrag Reinigung + Auftrag Einkaufshilfe). Helfer-seitig bleibt „Jobangebote".

**Lohn:** Einheitlicher **Standard-Stundenlohn 16,00 €** für alle Angestellten. Kein
Lohn pro Auftrag. Individuell nachträglich anpassbar (Bonus, z. B. +1 € für bewährte
Kräfte). Verdienst-/Abrechnungsberechnung läuft über den Personenlohn. *(Migration 011 ✓)*

**Tätigkeiten:** Der Kunde definiert die Tätigkeiten je Auftrag (Mehrfachauswahl).
Angestellte dürfen sich Tätigkeiten **nicht** aussuchen — Auftrag annehmen oder nicht.
Die Bewerbung weist ausdrücklich darauf hin, was alles anfallen kann (Einverständnis).

**Bewerbung:** Telefonnummer wird **Pflichtfeld**. Allergie-Abfrage kommt dazu
*(Migration 011 ✓)*. Arbeitstage-Abfrage bleibt draußen (wird im Profil gepflegt).

**Kundenanlage:** Budget mit **131 € vorbefüllt** (änderbar). Zusätzlich optionales
**Privat-Budget** über den Entlastungsbetrag hinaus (den Kunden in Rechnung stellbar).
Kriterien wie Haustiere/Besonderheiten in den Notizen.

**Ressourcen-Planung:** Zuweisungen verbrauchen das Wochenkontingent. Wer 3 Std./Woche
anbietet und mit 2 Std. verplant ist, erscheint mit **1 Std. Rest-Puffer** weiter im
Pool und kann weiteren Aufträgen zugewiesen werden.

**Vertretungs-Flow (nächste Ausbaustufe):** Angestellte sehen kommende Termine als
Timeline („in 2 Tagen …") und können einen Termin **ablehnen** → Reiter „Vertretung
gesucht" → Anfrage per Mail an passende Interessenten, wer zuerst zusagt, übernimmt.
Kurzfristig (< 1 Tag): Blast an bis zu 10 Personen, Reaktionsfenster. Fehlzeiten werden
gezählt (zu viele → Sperrung), Vertretungen zählen positiv (interne Bewertung).
Voraussetzung: Aufträge bekommen feste Termine (Wochentag + Uhrzeit).

**Stundenzettel:** Kunde unterschreibt (Pflicht). Monats-Stundenzettel wird als Foto
hochgeladen, Admin prüft (später KI-Prüfung) und reicht bei der Kasse ein.

**Automatisierung (n8n, später):** Minijob-Anmeldung bei Freischaltung automatisch
anstoßen (Schnittstelle Minijob-Zentrale prüfen), Auto-Matching nach Ressourcen,
KI-Prüfung der Stundenzettel.

**Business-Checkliste (kein Code):** GbR gründen (Verbandsgemeinde) → USt-ID (keine
Kleinunternehmerregelung) → Betriebshaftpflicht → Minijobber anmelden → **Anerkennung
als Anbieter zur Unterstützung im Alltag (ADD Rheinland-Pfalz)** → Unterlagen:
Unternehmens-/Qualitäts-/Datenschutzkonzept, Beschwerdemanagement, Arbeitsvertrag,
Dienstleistungsvertrag, Einsatzprotokoll, Rechnungsvorlage (Dokumentvorlagen kann
die KI erstellen).

## 10. Roadmap

- **Phase 1 — Kunden-Funnel:** `cities`, `leads`, `customers`;
  Landing-Umbau (2 CTAs), Budget-Rechner, Lead-Formular, Stadt-Seiten;
  Admin-Tabs Leads/Kunden/Städte; n8n-Events. **← umgesetzt**
- **Phase 2 — Matching:** neue Profil-/Jobfelder, Match-Score im Board,
  n8n-Workflow 3.
- **Phase 3 — Einsätze & Abrechnung:** `visits`, mobile Einsatz-View
  mit Signatur, Supabase Storage, `invoices` + PDF, n8n-Workflows 4+5+6.
- **Phase 4 — Skalierung:** Pflegekassen-Direktabrechnung, Stadt-Expansion
  (Kriterium: Hochschulstandort = genug Helfer), Marketing-Steuerung je Stadt
  anhand KPI-Digest.

## 11. KPIs

- Zeit von Lead → zugewiesenem Helfer (Ziel: ≤ 7 Tage)
- Matching-Quote (Zuweisungen ohne Kundenabbruch)
- Bewerbungen/Monat und Zeit bis Freigabe
- Stunden & Umsatz je Stadt und Monat
- Anteil digital unterschriebener Leistungsnachweise (Ziel: 100 %)

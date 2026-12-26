---
name: fluvo-compliance
description: Compliance-Bauvorgaben von flovu als Checkliste für die Umsetzung — kein Audio, KI-Offenlegung, Datensparsamkeit, zwei Datenklassen mit Löschkonzept, Betroffenenrechte per Rufnummer, Logging ohne Personendaten, Website-Pflichten. Laden bei Arbeit an Personendaten, Logging, Voice, modules/privacy oder der Website.
---

# Compliance als Bauvorgabe

Entwurfsstand, keine Rechtsberatung. Quelle: `docs/briefing.md` §6. Diese Vorgaben gelten ab der ersten Zeile Code, nicht erst vor dem Pilot.

## Logging ohne Personendaten

Personenbezogen sind hier vor allem: Rufnummer, Name, Adresse samt Etage und Fahrerhinweis, E-Mail, IP-Adresse, Standort; Anzeigenamen des Personals (ADR 0052, nur für den Inhaber); Freitext wie Bestell- und Positionsnotizen (können Gesundheitsdaten nach Art. 9 tragen); der Angebots-Entwurf `draft` (ADR 0070); Transkript und Auswertung eines Anrufs beim Anbieter; Argumente der KI; dazu Zugänge: Tokens, PIN, Passwörter, Cookies.

- Geloggt werden IDs (`tenantId`, `orderId`, `callId`), nie die Daten selbst.

**Was der API-Logger absichert** (`apps/api/src/logger.ts`, `apps/api/src/log-sanitize.ts`) — eine Sicherung, kein Ersatz für Sorgfalt:

- **Hauptsicherung:** `hooks.logMethod` läuft bei jedem Aufruf jedes Loggers, auch bei den internen von Fastify und `request.log`. Er macht aus Logobjekt, Meldung und Formatparametern mit `sanitizeLogValue` eine reine Datenkopie: nur eigene Schlüssel, kein Getter, kein `toJSON`, Zyklen als `[circular]`. Der Logaufruf wirft nie. Bindungen von Kind-Loggern laufen an diesem Hook vorbei, deshalb umhüllt `hardenLogger` die Methoden `child` und `setBindings`. pino-`redact` mit denselben Feldern ist nur Rückfallebene. `hooks.streamWrite` ist die harte Zeilengrenze: Eine zu lange fertige Zeile wird durch eine kurze Ersatzzeile ersetzt.
- **Feldliste `REDACTED_FIELDS`:** Sie wirkt in jeder Tiefe, auch in Listen. Groß-/Kleinschreibung und Trennzeichen zählen beim Vergleich nicht (`contactPhone` = `contact_phone`). Dazu kommt eine Endungsliste `REDACTED_ENDINGS`, die bewusst breit ist: Jeder Name, vor dem der Hook warnt, gilt auch mit Präfix (`customer_street`, `quote_postal_code`, `owner_pin_hash`, `tool_args`, `event_payload`, `response_body`, `request_headers`), dazu `…phone`, `…address`, `…note`, `…token`, `…url`, `…hint`, `…message`. Personennamen auf `_name` werden geschwärzt, wenn davor steht, wessen Name es ist: `…_by_name`, `contact_name`, `customer_name`, `display_name`, `user_name`, `first_name`, `last_name`, `full_name`, `staff_name`, `driver_name`, `actor_name`, `owner_name`, `employee_name` (auch mit Präfix wie `order_contact_name`). Folge der Breite: Auch harmlose Felder mit gelisteter Endung wie `webhook_url` oder `retry_hint` erscheinen als `[redacted]`. Keine Endungen sind `name`, `number`, `id`, `ip` und `floor` — `item_name`, `error_name`, `order_number`, `tenant_id` bleiben lesbar; `ip` und `floor` schwärzt der Logger nur als genauen Namen. Dazu die Mehrzahl auf `s`/`es` und das Präfix `scrubbed_`. Unter einem geschwärzten Namen steht `[redacted]`; nur ein Wahrheitswert bleibt stehen (`has_phone: true`).
- **Grenzen** für Tiefe, Breite, Text und Zeile, dazu ein Budget je Aufruf; darüber steht `[truncated]`. Die Werte sind Konstanten im Code (heute: Tiefe 5, 50 Einträge, 500 Zeichen, Zeile 16 KB). Fremde Klassen (URL, Map, Socket …) erscheinen nur als `[Typname]`, Binärdaten wie Buffer als `[binary n]`.
- **Fehler** erscheinen in jeder Tiefe nur mit Typ, `code`, `cause_type` und `cause_code` (Codes nur als kurze Kennung mit höchstens fünf Ziffern, auch über Trennzeichen hinweg; `030-23125-123` wird `[redacted]`) sowie Programmstellen des Stacks. Die Meldung des Fehlers fehlt immer. Fehlt der Meldungstext neben `err` oder wiederholt er die Meldung eines Fehlers aus dem Aufruf, steht dort ein fester Text statt `err.message`.

**Pflichtregeln beim Schreiben** — die Bereinigung erkennt nur Feldnamen, keinen Freitext:

- Jedes neue Personenfeld kommt in `REDACTED_FIELDS` und `REDACTED_ENDINGS` **und** in die Namensliste des Hooks (`PII_NAMES` in `.claude/hooks/lib/pii-names.mjs`). Der Hook warnt schon beim Schreiben; allgemeine Namen wie `name`, `url`, `message` stehen nur in der Feldliste. Ein Test prüft, dass der Logger jeden Namen des Hooks genau und mit Präfix schwärzt.
- Zähler heißen `*_count` (`phone_count`, `note_count`): Unter einem gelisteten Namen oder einer gelisteten Endung wird auch eine Zahl geschwärzt.
- Meldungstexte sind feste Texte: kein `${…}`, kein `%s`/`%o`/`%j` mit Werten, nie `err.message`. Werte gehören als Felder ins Logobjekt, Fehler als `{ err }`.
- Keine Allzweck-Schlüssel (`value`, `text`, `input`) für Personendaten.
- Keine Objekte loggen, deren Schlüssel Personendaten sind (etwa Rufnummern als Schlüssel), denn Schlüssel werden nicht geschwärzt.
- `name` wird immer geschwärzt; technische Namen heißen `error_name` bzw. `function_name`.
- Rohe Webhook-Bodys, ganze Request-Bodies und Payloads werden nie geloggt.
- **Geltungsbereich:** Die Bereinigung gibt es nur in `apps/api`. `apps/backup`, der Wächter, die Browser-Konsole von `web-staff` und `tools/onboard-sheet` sind nicht abgedeckt; dort gilt allein die Sorgfalt.

**Meldeweg statt Sentry (ADR 0060):** Fehler gehen an den Meldepunkt in `apps/api` (`ErrorReporter`) und tragen dort nur die Felder einer festen Liste, etwa Fehlerart, Fehlertyp, Code, Routen-Muster, Fassung und IDs. Meldungstext, Stack und freie Zeichenketten vom Gerät sind ausgeschlossen. Die Nachricht an den Wächter trägt keine IDs.

- URLs: keine Rufnummer, keine Adresse, kein Name in Pfad oder Query. Suche per Rufnummer läuft als POST — Regeln in ADR 0038 (vorgeschlagen): Begriff nur im Zod-strict-Body, keine Werte in Fehlerantworten und Logs, Antwort nur IDs (+ `truncated`), immer in `withTenant` mit fachlicher Vorauswahl (Geschäftstag), gedrosselt; Suche über alle Zeiträume braucht einen eigenen ADR. Auch eine Bestellnummer aus Ziffern geht als Rufnummern-Suffix an den Server. Die App hält den Begriff nur im Zustand der Ansicht (nicht in Adresse, `history.state`, Speicher, Konsole). Gebaut: `POST /api/orders/search`.
- **Verlauf einer Bestellung: Akteur nur als Art** — Annahme nur Art (`voice | staff | device | system`), nie Mitarbeiter-ID oder Name, kein Payload außer festen Codes (`GET /api/orders/:id/history`); Inhaber nach ADR 0052 bei den vier Protokoll-Ereignissen (Storno, geändert, ohne Übergabe beendet, Preis von Hand) mit Namen, sonst Rolle/Art (`GET /api/owner-log/orders/:id`). Auch die Art kann im kleinen Betrieb Beschäftigte erkennbar machen → Q10 (Anwalt, ggf. Rollenbindung).
- Fehlermeldungen an Clients nennen keine Daten anderer Personen.

## Drei Datenklassen (ADR 0016)

| Klasse | Inhalt | Regel |
|---|---|---|
| (a) löschbar | `customers` (mit einer Adresse), `order_customer_details` (Name, Rufnummer, Adresse, Notiz), `callback_tickets` (Rückruf-Zettel, ADR 0074), `known_delivery_places` | Löschung auf Anfrage und nach Frist |
| (b) GoBD, 10 Jahre | `orders`, `order_items`, `order_events`, Zahlungen, Fiskaldaten, Kassensturz | Beleg bleibt; Personenbezug steht nicht hier, nur der Verweis |
| (c) betrieblich | Speisekarte, Zonen, Öffnungszeiten, Geräte — Stammdaten **ohne** Personenbezug und **ohne** Buchungscharakter | keine Löschfrist der Kundenlöschung; betriebliche Aufbewahrung |

**Beschäftigtendaten sind keine (c):** `users`, `staff_shifts` (und der Beschäftigtenbezug in `cash_settlements` über `user_id`) sind Beschäftigtendaten mit **eigener** Aufbewahrung (§ 26 BDSG, Frist → Anwalt A5) — **nicht** der Kundenlöschung unterworfen. `users` wird deaktiviert (`active=false`), nicht kundengelöscht.

Folge für den Entwurf: Tabellen der Klasse (b) enthalten keine Personendaten, nur den Verweis `customer_id`. Die Personendaten einer Bestellung liegen getrennt in `order_customer_details` (a); Löschung = **ganze Zeile löschen** (nicht in-place pseudonymisieren), der Beleg (b) bleibt. `customer_id`-FK auf `ON DELETE SET NULL`. Event-Payloads von Anfang an ohne Personendaten bauen — sie lassen sich später nicht ändern.

**Löschjobs laufen tabellen-/regelscharf**, je Tenant, protokolliert — als **tägliche Durchsicht im Serverprozess** (kein pg-boss, kein Redis; ADR 0066), nie „alle (a)" (sonst würde ein Job `users` fälschlich kundenlöschen). Konkrete Fristen: [OFFEN] (Q10, Anwalt A1–A6).

**Löschkonzept — was eine Löschung erreicht (ADR 0066):** Jede harte Löschung läuft über `eraseCustomerData` (von Hand) bzw. den Frist-Job und schreibt im selben Schritt einen personenfreien Eintrag in `deletion_log`. Der Sicherungs-Container schiebt jeden Eintrag binnen einer Minute verschlüsselt zu OVH; nach einem Rückspielen holt `register-apply` alle Löschungen vor dem Start nach (`replayErasures`). **Fehlerprotokolle auf dem Server werden nicht je Person gelöscht, sondern verfallen nach ihrer Frist** (journald, 14 Tage; ADR 0060 Abschnitt 7) — sie tragen nur Kennungen, und die Löschung trennt die Kennung von der Person. Sicherungen verfallen mit ihrer Aufbewahrung.

## Betroffenenrechte

Modul `privacy`, im Admin-Bereich des Restaurants: Auskunft, Export (maschinenlesbar) und Löschung **per Rufnummer**. Jede neue Tabelle mit Personenbezug muss dort aufgenommen werden — sonst ist die Auskunft unvollständig. Dafür gibt es einen Test, der jede Spalte der Restaurant-Tabellen gegen eine feste Einordnung prüft (`packages/core/test/personal-data-columns.db.test.ts`). **Bewusste Ausnahme:** kurzlebige Kopien mit eigenem Aufräumen nach ADR 0070 Weg a (heute `order_quotes`, höchstens 10 Minuten) gehören nicht in den Löschweg, müssen aber in ADR 0066 Abschnitt 8 und im Datenwörterbuch benannt sein. **Zweite Ausnahme:** Die Rechnungsdaten der Kunden (`operator_billing_details`) gehören nicht hierher, denn dieser Weg gehört dem Restaurant für seine Gäste; ihre Löschung und Auskunft sind offen (Q112, Q114).

- **Rufnummer als Schlüssel ist ein bereinigter Ziffern-Suchschlüssel `phone_key`** (`customers.phone_key`, `order_customer_details.contact_phone_key`, `callback_tickets.callback_phone_key`; nur Ziffern, Inlandsform je Restaurant, `phoneKeyOf`) — sonst matchen „030…"/„+49 30…" nicht und die Betroffenenrechte greifen nicht (Q70/ADR 0066). Echtes E.164 bleibt zurückgestellt.
- Die Abdeckung reicht **nicht** nur über `customers`: `order_customer_details` kann **ohne** `customers`-Zeile existieren (Kunde sagte „Nein") — Auskunft/Löschung greifen direkt über `contact_phone_key`. `known_delivery_places` hat **keinen** Rufnummern-Bezug (Namens-/Freitextsuche nötig, noch nicht gebaut → Q95). Beide gehören ausdrücklich in die Vollständigkeitsprüfung.

flovu ist Auftragsverarbeiter, das Restaurant ist verantwortlich. Jeder neue externe Dienst ist ein Unterauftragsverarbeiter → in `docs/open-questions.md` vermerken, EU-Region bevorzugen.

## Voice

- Kein Audio speichern, Aufzeichnung beim Anbieter aus (§ 201 StGB).
- KI stellt sich als KI vor, technisch erzwungen (AI Act Art. 50).
- Kein dauerhaftes Volltranskript; nur strukturierter Bestelltext.
- **Die KI erfragt keine Gesundheitsdaten (Art. 9)** aktiv (z. B. Allergien). Nennt ein Anrufer sie von sich aus, sind sie reine Weitergabe an die Küche (Notizfeld) — nie in Events/Logs/Voice-Kette (A4).
- **Einwilligungs-Nachweis append-only:** Die Einwilligung „Adresse merken?" wird als `order_events`-Ereignis festgehalten — **auch bei „Nein"** (`consent.recorded`) und beim **Widerruf** (`consent.revoked`, Folge: Kundeneintrag löschen). Inhalt: Fragetext-Version, Antwort Ja/Nein, Bezug (order/call), `occurred_at`, `actor` — **ohne Name/Rufnummer/Audio**. `customers.consent` bleibt nur der Ist-Zustand.
- Stammkunden nur per Rufnummer, keine Stimm-Biometrie.
- In die KI-Kette nur Bestellinhalt und pseudonymisierte Kennung.

## Website

- WCAG 2.1 AA: Kontrast, Tastaturbedienung, sichtbarer Fokus, Labels, Alternativtexte, keine reine Farbcodierung. Automatisch prüfen (axe) **und** einmal von Hand mit Tastatur und Screenreader.
- Allergene und Zusatzstoffe je Artikel (LMIV), vor dem Kauf sichtbar.
- Impressum, Datenschutzerklärung, Widerrufs-/AGB-Hinweise je Tenant aus der Konfiguration.
- Button-Lösung: Bestellknopf eindeutig beschriftet („zahlungspflichtig bestellen"), Gesamtsumme und Positionen direkt davor.
- Cookies: nur technisch notwendige, dann kein Banner nötig. Keine Tracker, keine extern geladenen Schriften.

## Nicht im MVP

Fahrer-GPS und Live-Tracking (Beschäftigtendatenschutz) — nicht bauen, auch nicht „vorbereitend" Standortdaten erfassen.

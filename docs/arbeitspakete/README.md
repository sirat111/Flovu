# Arbeitspakete

Gepflegt von **Jarvis**. Ein Arbeitspaket (AP) ist eine abgegrenzte Aufgabe mit klarem Ergebnis, die in ein bis wenigen Sitzungen fertig wird. Vorlage: [_vorlage.md](_vorlage.md).

Ablauf: `vorgeschlagen` → Sirat gibt frei → `freigegeben` → `in Arbeit` → `fertig (geprüft)` (oder `blockiert` / `verworfen`). Code entsteht nur, wenn Sirat es für das jeweilige Paket ausdrücklich ansagt.

**Arbeitsweise (ADR 0018):** Diese Übersicht ist das **Backlog**, sortiert nach **Rang** (Nutzen · Risiko · Notwendigkeit). Gearbeitet wird von oben. **Höchstens 2 APs `in Arbeit`** — ein Bau-Platz (Code), ein Klär-Platz (Konzept, Risikotest, Entscheidung). Große Vorhaben sind **Epics** und werden in kleine, vorführbare Scheiben zerlegt (Rang 4.1, 4.2 … gehören zum Epic mit Rang 4).

**Archiviert 2026-10-16:** AP-012, AP-028, AP-031 und AP-036 (Design und Oberflächen) liegen unter [docs/archiv/design-2026-10/arbeitspakete/](../archiv/design-2026-10/arbeitspakete/) — Neuanfang von null, ADR [0031](../decisions/0031-design-archiviert-neuanfang.md).

Als Board ansehen: `node tools/cockpit/server.mjs` → http://localhost:4777

## Übersicht

In Arbeit: **0 von höchstens 2** (Stand 2026-10-19) — Bau- und Klär-Platz frei; AP-041 (Anmelden) am 2026-10-18 und AP-042 (Ändern/Stornieren) am 2026-10-19 abgenommen. AP-015 und AP-038 sind Epics und belegen keinen WIP-Platz.

| Rang | AP | Titel | Status | Roadmap | Code? | Warum dieser Rang | Zuletzt |
|---|---|---|---|---|---|---|---|
| 1 | [AP-001](AP-001-rufumleitung-test.md) | Risikotest Rufumleitung am Pilot-Anschluss | freigegeben | R1 | nein | Risiko: kann die Telefonie-Anbindung kippen; Termin 2026-09-25 durchgeführt — Anrufernummer kommt an (Angabe Sirat 2026-10-12), offen bleiben Klingeldauer/„besetzt"/Anschlussart → AP-001 Stufe 2 (Q1) | 2026-10-12 |
| 2 | [AP-060](AP-060-annahme-app.md) | Annahme als echte App (apps/web-staff) gegen das echte Backend | in Arbeit (Epic, belegt keinen WIP-Platz) | 3 | ja — von Sirat angesagt am 2026-10-19 (je Scheibe nach Planfreigabe) | Notwendigkeit: erste echte Oberfläche am echten Backend, Voraussetzung für die Pilot-Vorführung; **Epic**, Scheiben AP-040 und AP-061 … AP-071 (AP-060 … AP-079 reserviert) | 2026-10-19 |
| 2.3 | [AP-062](AP-062-betriebsschale-testdaten.md) | Betriebsschale: Server, HTTPS fürs Tablet, Testdaten, Ende-zu-Ende-Tests | vorgeschlagen | 3 | ja — von Sirat angesagt am 2026-10-19 (Epic AP-060) | Risiko: ohne HTTPS kein Cookie und kein Service Worker am Tablet | 2026-10-19 |
| 3 | [AP-025](AP-025-whatsapp-klaerung.md) | WhatsApp als Bestellkanal: Abgleich Vault-Konzept ↔ Kern, Entscheidungsvorlage | freigegeben (pausiert) | — | nein | Risiko: Business Brain führt WhatsApp im MVP, Repo kennt es nicht; kippt Modulzuschnitt, Unterauftragsverarbeiter und kritischen Pfad (Meta-Verifizierung) | 2026-10-12 |
| 4 | [AP-015](AP-015-kern-durchstich.md) | Kern-Durchstich: Bestellung anlegen, Zustandsmaschine, Event-Log, Mandantentrennung | in Arbeit (Epic, belegt keinen WIP-Platz) | 1 | ja | Nutzen: erstes fachliches Software-Inkrement; **Epic**, gebaut wird in den Scheiben AP-017 … AP-027 | 2026-10-14 |
| 4.2 | [AP-018](AP-018-speisekarte-und-preisrechnung.md) | Scheibe 2: Speisekarte und Preisrechnung | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-06 | Nutzen: Preise rechnet nur Code (Regel 5) | 2026-10-06 |
| 4.3 | [AP-019](AP-019-createorder-abholung.md) | Scheibe 3: createOrder — Abholbestellung als dünnster Durchstich | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-06 | Nutzen: erste echte Bestellung im Kern (Regel 3, ein Eingang) | 2026-10-06 |
| 4.4 | [AP-020](AP-020-lieferung-zonen-oeffnungszeiten.md) | Scheibe 4: Lieferung mit Zone, Mindestbestellwert und Öffnungszeit | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-06 | Nutzen: Lieferbestellung, der Hauptfall des Piloten | 2026-10-06 |
| 4.5 | [AP-021](AP-021-varianten-extras-aufpreise.md) | Scheibe 5: Größen, Extras und Aufpreise je Größe | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-07 | Nutzen: echte Speisekarte des Piloten abbildbar (Runden 54–55) | 2026-10-07 |
| 4.6 | [AP-022](AP-022-zustandsmaschine-endzustaende.md) | Scheibe 6: Zustandsmaschine und Endzustände | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-08 | Notwendigkeit: Regel 4, Schwund und Storno getrennt auswertbar | 2026-10-08 |
| 4.7 | [AP-023](AP-023-bestellung-aendern.md) | Scheibe 7: Bestellung ändern — Positionen, Bestellart, Fassungen | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-08 | Notwendigkeit: Änderungen sind Alltag (FA-11); Modell steht seit Runde 57, Bau nach den Scheiben 1–6 | 2026-10-08 |
| 4.8 | [AP-024](AP-024-tagesabschluss-tresen.md) | Scheibe 8: Abschluss je Mitarbeiter und Tagesabschluss | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-08 | Notwendigkeit: Tresen-Geld und Tagesabschluss sind im Piloten Alltag; AP-022 liest `business_day_closings` nur | 2026-10-12 |
| 4.13 | [AP-032](AP-032-artikelnummer-positionsnotiz.md) | Speisekarte und Bestellposition: Artikelnummer, Suche und Notiz je Position | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-16 | Notwendigkeit: Telefonkunden bestellen nach Nummer und mit Sonderwünschen; Entscheidung Sirat in AP-031 | 2026-10-16 |
| 4.14 | [AP-033](AP-033-strassenvorschlaege-osm-test.md) | Straßenvorschläge aus OpenStreetMap: Machbarkeitstest | fertig (geprüft) | 2 | nein | Risiko: trägt „Straßen je PLZ aus OSM" ohne externen Dienst und ohne Aufwand je Restaurant? Vor dem Adressfeld klären (Q6) | 2026-10-15 |
| 4.15 | [AP-034](AP-034-strassenliste-bauen.md) | Straßenliste: Tabelle, Import aus OpenStreetMap, Suchabfrage | fertig (geprüft) | 2 | ja — von Sirat angesagt am 2026-10-15 | Nutzen: Straßenvorschläge ohne Aufwand je Restaurant und ohne Kundendaten nach außen (AP-033) | 2026-10-16 |
| 4.16 | [AP-035](AP-035-strassenliste-aktualisierung.md) | Straßenliste aktuell halten: Quartals-Aktualisierung aus OpenStreetMap | vorgeschlagen | 2 | ja — Ansage steht aus | Notwendigkeit: ohne Aktualisierung veraltet die Liste; dringend erst beim ersten Quartalslauf oder zweiten Liefergebiet (Befunde aus AP-034) | 2026-10-15 |
| 4.17 | [AP-037](AP-037-design-system-fokus.md) | Design-System „Fokus“ festschreiben | fertig (geprüft) | K10 | nein | Notwendigkeit: Grundlage, auf der alle weiteren Oberflächen gebaut werden (ADR 0032) | 2026-10-18 |
| 4.18 | [AP-038](AP-038-prototyp-oberflaechen.md) | Prototyp aller Oberflächen (K10) | in Arbeit (Epic, belegt keinen WIP-Platz) | K10 | nein | Notwendigkeit: alle Oberflächen fertig gestalten, dann implementieren (Sirat) | 2026-10-18 |
| 4.19 | [AP-039](AP-039-prototyp-bestellung-von-hand.md) | Prototyp: Annahme · Bestellung von Hand | fertig (geprüft) | K10 | nein | Notwendigkeit: zweite Seite der Annahme (FA-05) | 2026-10-18 |
| 4.21 | [AP-041](AP-041-prototyp-anmelden.md) | Prototyp: Annahme · Anmelden | fertig (geprüft) | K10 | nein | Notwendigkeit: dritte Seite der Annahme (FA-19, ohne Schicht nach ADR 0033) | 2026-10-18 |
| 4.22 | [AP-042](AP-042-prototyp-aendern-stornieren.md) | Prototyp: Annahme · Bestellung ändern oder stornieren | fertig (geprüft) | K10 | nein | Notwendigkeit: vierte Seite der Annahme (FA-11) | 2026-10-18 |
| 5 | [AP-002](AP-002-drucker-test.md) | Druck auf dem Annahme-Gerät: Entscheidungsvorlage und Gerätetest | freigegeben | R2 | nein | Risiko: Der Pilot hat **keinen Star-Netzwerkdrucker**, sondern ein Android-Handgerät mit eingebautem 58-mm-Drucker — kippt den [STACK]-Druckweg CloudPRNT | 2026-10-06 |
| 7 | [AP-016](AP-016-cockpit-durchlaufzeit.md) | Cockpit: Durchlaufzeit und WIP-Limit anzeigen | vorgeschlagen | — | ja — Ansage steht aus (Cockpit) | Nutzen: Fluss sichtbar machen (Kanban KP3); klein, aber nicht dringlich | 2026-10-06 |
| 8 | [AP-006](AP-006-gespraechsdesign.md) | Konzept K4: Gesprächsdesign der KI | vorgeschlagen | K4 | nein | Notwendigkeit: K4 entsteht mit der Voice-Scheibe (ADR 0014 Stufe 2) | 2026-09-18 |
| 9 | [AP-004](AP-004-prozessmodell.md) | Konzept K2: Prozessmodell Gesamtprozess und KI-Gespräch | vorgeschlagen | K2 | nein | dünn: wächst mit dem Code (ADR 0014) | 2026-09-18 |
| 9 | [AP-008](AP-008-vertraege.md) | Konzept K6: Kern-Befehle, Ereignis-Katalog, API und Webhooks | vorgeschlagen | K6 | nein | dünn: wächst mit dem Code; Verträge entstehen als Zod-Schemas in den Scheiben | 2026-09-18 |
| 9 | [AP-009](AP-009-technische-anwendungsfaelle.md) | Konzept K7: Technische Anwendungsfälle | vorgeschlagen | K7 | nein | dünn: wächst mit dem Code (ADR 0014) | 2026-09-18 |
| 9 | [AP-010](AP-010-nfa.md) | Konzept K8: Nicht-funktionale Anforderungen mit Zahlen | vorgeschlagen | K8 | nein | dünn: wächst mit dem Code (ADR 0014) | 2026-09-18 |
| 9 | [AP-011](AP-011-kontext-ausfaelle-rollen.md) | Konzept K9: Kontext und Datenfluss, Ausfall-Tabelle, Rollen und Rechte | vorgeschlagen | K9 | nein | dünn: wächst mit dem Code (ADR 0014) | 2026-09-18 |
| 9 | [AP-013](AP-013-pilot-erfolgskriterien.md) | Konzept K11: Pilot-Erfolgskriterien und MVP-Schnitt | vorgeschlagen | K11 | nein | dünn: vor der ersten Vorführung beim Piloten nachschärfen | 2026-09-18 |

## Fertig

| Rang | AP | Titel | Status | Roadmap | Code? | Warum dieser Rang | Zuletzt |
|---|---|---|---|---|---|---|---|
| 2 | [AP-005](AP-005-zustandsmodell.md) | Konzept K3: Zustandsmodell der Bestellung | fertig (geprüft) | K3 | nein | Notwendigkeit: Abnahme K3 blockiert den ersten Kern-Code (AP-015) | 2026-10-06 |
| 2.1 | [AP-040](AP-040-kassieren-stilllegen.md) | Kassieren stilllegen (ADR 0033) | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-19 (Epic AP-060) | Notwendigkeit: erste Scheibe von AP-060; vier Kassier-Routen stillgelegt, Tagesabschluss geldfrei; Vorführung bestätigt, Commit `6cadb9f` | 2026-10-19 |
| 2.2 | [AP-061](AP-061-web-staff-geruest.md) | App-Gerüst, Werkzeuge, Design-System eingebunden | fertig (geprüft) | 3 | ja — von Sirat angesagt am 2026-10-19 (Epic AP-060) | Notwendigkeit: Fundament jeder Oberfläche; leere Hülle mit Leerzustand und Navigationsleiste, ADR 0034, Commit `c07f520` | 2026-10-19 |
| 3 | [AP-007](AP-007-datenmodell.md) | Konzept K5: Datenmodell und Datenwörterbuch | fertig (geprüft) | K5 | nein | Notwendigkeit: Abnahme K5-Ausschnitt blockiert den ersten Kern-Code (AP-015) | 2026-10-06 |
| 4.1 | [AP-017](AP-017-kern-tenant-waende-eventlog.md) | Scheibe 1: Mandanten-Wände und unveränderliches Event-Log | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-06 | Notwendigkeit: Fundament jeder weiteren Scheibe (RLS, `withTenant`, GoBD-Kette) | 2026-10-06 |
| 4.10 | [AP-027](AP-027-inhaber-zugang-einladung.md) | Scheibe 10: Inhaber-Zugang per E-Mail-Link, Mitarbeiter- und Geräteverwaltung | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-13 | Notwendigkeit: löst das Betreiber-Bootstrap-Provisorium ab (ADR 0025 P9); ohne Inhaber-Zugang keine reguläre Geräte-/Mitarbeiterverwaltung | 2026-10-14 |
| 4.11 | [AP-029](AP-029-codebase-aufraeumen.md) | Codebase und Doku aufräumen nach dem Audit | fertig (geprüft) | 1 | ja — Stufe B/C angesagt am 2026-10-14 (Stufe A ohne Code) | Notwendigkeit: Ticket-Prosa, Kopien und widersprüchliche Doku verteuern jede weitere Scheibe | 2026-10-15 |
| 4.12 | [AP-030](AP-030-createorder-wiederholung.md) | createOrder: verspätete Wiederholung liefert die bestehende Bestellung statt HTTP 500 | fertig (geprüft) | 1 | ja — angesagt 2026-10-15 | Risiko: Telefon-KI wiederholt nach Störungen; Fund aus AP-029 | 2026-10-15 |
| 4.9 | [AP-026](AP-026-http-grenze-anmeldung-rollen.md) | Scheibe 9: HTTP-Grenze mit Anmeldung und Rollenbindung | fertig (geprüft) | 1 | ja — von Sirat angesagt am 2026-10-13 | Notwendigkeit: erster Eingang in den Kern; schließt den offenen Sicherheitsbefund Q40 (role/actor aus Sitzung, nie aus dem Client) und Q11 | 2026-10-13 |
| 6 | [AP-003](AP-003-fachliche-anwendungsfaelle.md) | Konzept K1: Fachliche Anwendungsfälle für den Piloten | fertig (geprüft) | K1 | nein | Notwendigkeit: restliche K1-Durchstich-Fälle, sobald eine Scheibe sie braucht | 2026-10-06 |
| — | [AP-014](AP-014-monorepo-geruest.md) | Monorepo-Gerüst und lokale Entwicklungsumgebung | fertig (geprüft) | 1 | ja — Ansage von Sirat am 2026-09-23 (Gerüst, kein Fachcode) | (fertig) | 2026-09-23 |

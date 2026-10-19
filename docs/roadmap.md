# Roadmap

Stand: 2026-10-18 · Quelle: [briefing.md](briefing.md) §7 · Gepflegt vom Agenten `doc-updater`.

Ziel ist ein dünner Durchstich für den Piloten: **Anruf → Bestellung → gedruckter Bon.** Status und Ergebnis je Arbeitspaket (Migrationen, Testzahlen, Prüfrunden) stehen in der jeweiligen AP-Datei und als eine Zeile in der [AP-Übersicht](arbeitspakete/README.md); diese Roadmap zeigt nur die großen Stufen, einen Satz je Schritt und den Link.

**Arbeitsweise seit 2026-10-06 ([ADR 0018](decisions/0018-agiles-arbeiten-kanban-review.md)):** Kanban, höchstens 2 APs in Arbeit, Bauschritte als kleine vorführbare Scheiben (AP-015 ist das Epic für Stufe 1). **Vorgehen seit 2026-09-23 ([ADR 0014](decisions/0014-vorgehen-durchstich-spur.md)):** Konzept und Code als **eine Durchstich-Spur** statt K1–K11 vorab; Kern-Qualität (Zustandsmaschine, RLS, Event-Log) von Anfang an voll; Code je Stufe nur auf Sirats Ansage.

**Qualitätswerkzeuge seit 2026-10-14 ([ADR 0028](decisions/0028-qualitaetswerkzeuge-lint-check-ci.md)):** Lint (typescript-eslint, gezielte Regelliste), `pnpm check` (typecheck → lint → depcruise → format → unit → db) als Gate vor Commit und GitHub-CI gegen PostGIS bei Push auf `main` und bei Pull Requests.

Status-Werte: `offen` · `als Nächstes` · `in Arbeit` · `fertig (geprüft)` · `blockiert`

## Vor dem ersten Code: zwei Risikotests

Beide können die Architektur kippen und laufen parallel zur Durchstich-Spur. Details in den AP-Dateien und in [open-questions.md](open-questions.md).

| # | Test | Status | Kurzstand |
|---|---|---|---|
| R1 | Rufumleitung am Pilot-Anschluss ([AP-001](arbeitspakete/AP-001-rufumleitung-test.md)) | freigegeben | Anrufernummer kommt an (Angabe Sirat 2026-10-12); offen: Klingeldauer, „besetzt", Anschlussart → AP-001 Stufe 2 (Q1) |
| R2 | Lokaler Bon-Druck ([AP-002](arbeitspakete/AP-002-drucker-test.md)) | freigegeben | Pilot druckt über ein Android-Handgerät mit eingebautem 58-mm-Drucker, nicht über Star/CloudPRNT (Q8) |

## Durchstich-Spur: Stufen (ADR 0014)

| Stufe | Schritt | Status |
|---|---|---|
| 0 | Fundament (Konzept): Architekturbild, K5-Ausschnitt, K3 | fertig — K0/K3/K5 abgenommen, siehe [konzept/README.md](konzept/README.md) |
| 1 | Kern als Code mit Tests (Zustandsmaschine, Preise, `createOrder`, Mandantentrennung, Event-Log) | in Arbeit — Scheiben AP-017…AP-027, siehe Tabelle unten |
| 2 | Voice-Adapter gegen die Sandbox; K4 entsteht im Bau | offen — hängt an R1 |
| 3 | Annahme minimal + Bon-Druck | offen — hängt an R2 |
| 4 | Zehn Testanrufe, danach Konzept nachziehen | offen |

**K2, K8, K9, K10, K11 bleiben „dünn" und wachsen mit dem Code.** Abnahmen gibt es in dieser Stufe nur für die K1-Durchstich-Fälle, K3 und den K5-Ausschnitt. Zurückgestellt (nicht in der Spur): Fahrer-Teil (ADR 0008, nach dem Piloten als eigene App), FA-24, Großbestellung, weitere Sprachen, Onboarding, Betreiber-Monitoring.

### Stufe 1 — Scheiben des Epics AP-015

Ein Satz je Scheibe; Ergebnis, Migrationen, Tests und Prüfrunden stehen in der AP-Datei.

| Scheibe | Inhalt | Status |
|---|---|---|
| [AP-017](arbeitspakete/AP-017-kern-tenant-waende-eventlog.md) | Mandanten-Wände (RLS), `withTenant`, append-only Event-Log | fertig (geprüft) 2026-10-06 |
| [AP-018](arbeitspakete/AP-018-speisekarte-und-preisrechnung.md) | Speisekarte, reine Preis-/Steuerrechnung, Karten-Befehle | fertig (geprüft) 2026-10-06 |
| [AP-019](arbeitspakete/AP-019-createorder-abholung.md) | `createOrder` für Abholung/Mitnehmen | fertig (geprüft) 2026-10-06 |
| [AP-020](arbeitspakete/AP-020-lieferung-zonen-oeffnungszeiten.md) | Lieferung: Zonen, Mindestbestellwert, Öffnungszeiten | fertig (geprüft) 2026-10-07 |
| [AP-021](arbeitspakete/AP-021-varianten-extras-aufpreise.md) | Größen, Extras, Aufpreise je Variante | fertig (geprüft) 2026-10-07 |
| [AP-022](arbeitspakete/AP-022-zustandsmaschine-endzustaende.md) | Zustandsmaschine und Endzustände | fertig (geprüft) 2026-10-08 |
| [AP-023](arbeitspakete/AP-023-bestellung-aendern.md) | Bestellung ändern (Fassungen) | fertig (geprüft) 2026-10-08 |
| [AP-024](arbeitspakete/AP-024-tagesabschluss-tresen.md) | Abschluss je Mitarbeiter und Tagesabschluss | fertig (geprüft) 2026-10-12 — **Kassier-/Abschluss-Teil ruht ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md), 2026-10-18): fluvo kassiert nicht; Tagesabschluss bleibt als Tor ohne Geld, Stilllegung in AP-040** |
| [AP-040](arbeitspakete/AP-040-kassieren-stilllegen.md) | Kassieren stilllegen (Routen `/orders/:id/collect`, `/shifts`, `/shifts/:id/settle`, `/settlements/:id/confirm`; `closeBusinessDay` auf das Tor reduzieren) — ADR 0033 | fertig (geprüft) 2026-10-19 — Commit 6cadb9f, Teil von AP-060 |
| [AP-026](arbeitspakete/AP-026-http-grenze-anmeldung-rollen.md) | HTTP-Grenze mit Anmeldung und Rollenbindung | fertig (geprüft) 2026-10-13 |
| [AP-027](arbeitspakete/AP-027-inhaber-zugang-einladung.md) | Inhaber-Zugang per E-Mail-Link, Geräte-/Personenverwaltung | fertig (geprüft) 2026-10-14 |
| [AP-030](arbeitspakete/AP-030-createorder-wiederholung.md) | createOrder: verspätete Wiederholung liefert die bestehende Bestellung statt HTTP 500 | fertig (geprüft) 2026-10-15 |
| [AP-032](arbeitspakete/AP-032-artikelnummer-positionsnotiz.md) | Speisekarte und Bestellposition: Artikelnummer, Artikelsuche, Notiz je Position | fertig (geprüft) 2026-10-16 |

AP-027 und der Querschnitt [AP-029](arbeitspakete/AP-029-codebase-aufraeumen.md) (Codebase und Doku aufräumen, fertig (geprüft) 2026-10-15) sind über Pull Request #1 auf `main` (Merge-Commit `5e895c5`, 2026-10-15; CI grün). [AP-030](arbeitspakete/AP-030-createorder-wiederholung.md) ist fertig (geprüft) am 2026-10-15 und über Pull Request #2 auf `main` (Merge-Commit `e15579e`). Die nächste Scheibe ist noch nicht festgelegt (Kandidaten: [AP-035](arbeitspakete/AP-035-strassenliste-aktualisierung.md) Quartals-Aktualisierung der Straßenliste (aus AP-034), Fahrer, WhatsApp-Klär-AP, Inhaber-E-Mail-Login, Rate-Limit/Fehler-Sichtbarkeit vor Deployment — siehe AP-026).

**Vorbereitung Schritt 2 (manuelle Annahme), Straßenvorschläge (Q6):** [AP-033](arbeitspakete/AP-033-strassenvorschlaege-osm-test.md) (Machbarkeitstest Straßen aus OpenStreetMap) fertig (geprüft) 2026-10-15; [AP-034](arbeitspakete/AP-034-strassenliste-bauen.md) (Tabelle `streets`, wiederholbarer Import aus OpenStreetMap, Suche `findStreetSuggestions`; Ausnahme von Regel 6 per [ADR 0029](decisions/0029-strassenliste-ohne-tenant-id.md)) fertig (geprüft) 2026-10-16, Vorführung bestätigt. AP-031 (archiviert), AP-033 und AP-034 sind inzwischen über Pull Request #4 auf `main` (Merge-Commit `a233e10`); [AP-032](arbeitspakete/AP-032-artikelnummer-positionsnotiz.md) ist fertig (geprüft) 2026-10-16 und folgt per PR. Offene Reste aus AP-034: Quartals-Aktualisierung → [AP-035](arbeitspakete/AP-035-strassenliste-aktualisierung.md); ODbL-Weitergabepflicht → Q57 (vor der Website-Scheibe klären).

### Stufe 3 — Annahme als echte App (Epic AP-060, ohne Bon-Druck)

Seit 2026-10-19 auf Sirats Ansage: `apps/web-staff` als React-+-Vite-PWA gegen das echte Backend, Vorlage ist der Prototyp aus [AP-038](arbeitspakete/AP-038-prototyp-oberflaechen.md). Der Bon-Druck bleibt bei R2 ([AP-002](arbeitspakete/AP-002-drucker-test.md)) und folgt als eigene Scheibe. Schnitt, Lückenliste und Reihenfolge stehen in [AP-060](arbeitspakete/AP-060-annahme-app.md).

| Scheibe | Inhalt | Status |
|---|---|---|
| [AP-040](arbeitspakete/AP-040-kassieren-stilllegen.md) | Kassieren stilllegen (ADR 0033) — erste Scheibe | fertig (geprüft) 2026-10-19 — Commit 6cadb9f, Teil von AP-060 |
| [AP-061](arbeitspakete/AP-061-web-staff-geruest.md) | App-Gerüst, Werkzeuge, Design-System eingebunden | fertig (geprüft) 2026-10-19 — Commit c07f520 |
| [AP-062](arbeitspakete/AP-062-betriebsschale-testdaten.md) | Betriebsschale: Server, HTTPS fürs Tablet, Testdaten, Ende-zu-Ende-Tests | vorgeschlagen |
| AP-063 … AP-071 | Anmelden, Übersicht, Live-Meldung, Quittieren, Bestellung von Hand, Ändern und Stornieren (je Leseweg und Oberfläche) | geplant, siehe AP-060 |

### Konzept-Fortschritt (K1–K11)

Landkarte und Status je Artefakt in [konzept/README.md](konzept/README.md), je Artefakt ein AP (AP-003…AP-013).

| # | Schritt | Status |
|---|---|---|
| K1 | Fachliche Anwendungsfälle ([AP-003](arbeitspakete/AP-003-fachliche-anwendungsfaelle.md)) | fertig (geprüft) — Durchstich-Fälle abgenommen; FA-02/03/04 warten auf AP-001, FA-24 zurückgestellt |
| K10 | Oberflächen | Design-System „Fokus“ gewählt 2026-10-18 ([ADR 0032](decisions/0032-design-system-fokus.md), [AP-037](arbeitspakete/AP-037-design-system-fokus.md)): Claude-Design-System „fluvo Fokus“ (Bausteine, Referenz-Screen Annahme), Tokens hell/dunkel im Repo; früheres Design archiviert (ADR 0031). Prototyp aller Oberflächen als Epic [AP-038](arbeitspakete/AP-038-prototyp-oberflaechen.md) in Arbeit (Seite „Übersicht“ fertig als Referenz); Seite „Bestellung von Hand“ [AP-039](arbeitspakete/AP-039-prototyp-bestellung-von-hand.md) inhaltlich fertig (a11y-Befunde behoben, Eingabe-Bausteine ins Design-System übernommen, ADR-0032-Nachtrag 2026-10-18), **am 2026-10-18 abgenommen (fertig, geprüft)** |

## Bauschritte (Briefing §7, großes Bild)

| # | Schritt | Status |
|---|---|---|
| 0 | Agentic Operating System | fertig (geprüft) 2026-09-18 |
| 0b | Monorepo-Gerüst ([AP-014](arbeitspakete/AP-014-monorepo-geruest.md)) | fertig (geprüft) 2026-09-23 |
| 1 | Kern: Tenant, Speisekarte, Bestellung, Zustandsmaschine, Event-Log, RLS | in Arbeit — Scheiben siehe oben |
| 2 | Manuelle Annahme + Bon-Druck (inkl. Offline-Test) | offen — hängt an R2 |
| 3 | Anrufmanager KI (Retell) | offen — hängt an R1 |
| 4 | Fahrer-PWA (QR, Geliefert/Zahlart, Kassensturz) | offen — nach dem ersten Piloten als eigene App (ADR 0008) |
| 5 | Küchendisplay | offen |
| 6 | Website mit Online-Zahlung und Kundendomains | offen |
| 7 | Abrechnung der fluvo-Kunden (Stripe Meters), Speisekarten-Digitalisierung | offen |

**Abweichung von Briefing §7 (ADR 0008, 2026-09-21):** Der Fahrer-Teil (Schritt 4) kommt nach dem ersten Piloten als eigene App. Der erste Pilot läuft **Anruf → Bestellung → Bon** (plus Tresen: Abholung und Mitnehmen — **fluvo kassiert aber nicht mehr**, ADR 0033 (2026-10-18); bezahlt wird an der Kasse des Restaurants, die Übergabe ist nur ein Statuswechsel `handed_over`); „Hier essen" ist gestrichen und läuft über die bestehende Kasse des Piloten (ADR 0010). Bei Lieferung druckt fluvo zwei Bon-Exemplare, das Tür-Bargeld läuft wie heute auf Papier. Berührt [FEST 17] (Fahrer-App im App-Store, → Q19).

## Vor dem Pilot (nicht technisch)

AVV, Verarbeitungsverzeichnis und DSFA; Prüfung durch Anwalt und Steuerberaterin.

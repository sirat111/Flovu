# Übergabe 2026-10-06 (3) · AP-019 fertig und gepusht, AP-020 gebaut und geprüft — wartet auf Sirats Vorführung

Sitzung: Jarvis mit Sirat · Zweig `feat/ap-020-delivery-zones` (**uncommittet**) · `main` = `f1a455c` auf GitHub · Vorgänger: [2026-10-06-ap018-speisekarte-preise.md](2026-10-06-ap018-speisekarte-preise.md)

## Erledigt

**Geprüft (von Jarvis selbst nachgeprüft: Befehle ausgeführt)**

- **AP-018 abgeschlossen:** Vorführung von Sirat bestätigt, zwei Abweichungen akzeptiert; Code (`ce4620f`) und Doku (`dff3acd`) committet, Fast-Forward nach `main`, gepusht.
- **AP-019 (createOrder, Abholung/Mitnehmen) komplett durch alle sechs Phasen** in einer Sitzung:
  - Plan (`planner` + `architect`), von Sirat freigegeben mit Entscheidungen: Idempotenz „erster gewinnt"; Obergrenzen 99 Stück / 50 Positionen / 1 000 € Einzelpreis / 10 000 € Summe (schließt Q35/Q36); Bestellnummer fortlaufend je Tenant.
  - Tests zuerst (94 neue, rot nachgeprüft), Bau, **zwei Prüfrunden mit 9 Prüfläufen**: 1 Blocker (fehlende Zwei-Tenant-Tests für zwei Tabellen — behoben, Tests zuerst), 0 Code-Fehler, 0 Datenlecks. Nachbesserungen: Längen-/Zeichensatz-Grenzen (Schlüssel personenfrei), DB-CHECKs ≥ 0, `options_snapshot` Pflicht, Typ-Dublette in Tests entfernt.
  - Phase 5: 175 unit + 156 db grün, Abdeckung 89 %/83 %, `create-order.ts` 92 %, `pnpm audit` 0, `security-reviewer` 0 Blocker.
  - Vorführung `pnpm demo:ap019` von Sirat bestätigt → `fertig (geprüft)`; Code (`8d714c6`) und Doku (`f1a455c`) committet, Fast-Forward nach `main`, gepusht.
- **AP-020 (Lieferung mit Zone, Mindestbestellwert, Öffnungszeit) Phasen 1–5:**
  - Plan (`planner` + `architect`), von Sirat freigegeben mit Entscheidungen: PLZ zunächst Deutschland (Format nicht fest verdrahtet); Zonen-Matchregel **„genauere gewinnt"**.
  - Tests zuerst (~98 neue, rot nachgeprüft), Bau, **zwei Prüfrunden mit 9 Prüfläufen**: 0 Blocker, 0 Code-Fehler, kein Datenleck. Nachbesserungen aus Runde 1: Unique-Index auf Zonen-Sätzen **normalisiert** (Kleinschreibung, ohne Leerzeichen), NFC-Normalisierung beim Ortsteil, `ClosureSchema` als diskriminierte Union + DB-CHECK (Sonderzeit braucht Zeiten, Ruhetag keine), Hilfstypen aus Schemas abgeleitet, eine Uhrzeit-Regel, `closures` nur im Datumsbereich gelesen, Test-PLZ `10115` (echt) → `99901`. Drei Testdefekte von Jarvis behoben (Datumsvergleich pg-`date`, Typ-Dublette, Mehrdeutigkeits-Seed auf Unicode-Lücke umgestellt).
  - Festgelegt (im Konzept offen): `opening_hours.weekday` 0 = Sonntag … 6 = Samstag.
  - Phase 5: **238 unit + 206 db grün**, typecheck 0, Prettier, depcruise (158 Module), `drizzle-kit check` fine, Abdeckung 89 %/82 %, `zone-assignment`/`opening-hours-rule` 100 % Zeilen, `pnpm audit` 0, `security-reviewer` Runde 2: 0 Blocker.
  - `pnpm demo:ap020` läuft (Lieferung in Zone 15,90 € + 2,50 € = 18,40 €, außerhalb, unter Mindestwert, geschlossen).

**Ungeprüft**

- Doku-Nachzug AP-020 (`doc-updater`: Roadmap, offene Fragen, K5/FA-17/FA-18-Fußnoten, Skill, entwicklung.md) und `docs/code-uebersicht.md` (`code-erklaerer`) nur per Agentenbericht.
- `.env.example` (Agenten dürfen ihn nicht lesen) — Sirat prüft vor dem nächsten Push.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Idempotenz „erster gewinnt"; Obergrenzen 99/50/1 000 €/10 000 €; Bestellnummer fortlaufend je Tenant | Sirat, Plan AP-019 | — (schließt Q35/Q36) |
| `order_counters` als Zählertabelle; Idempotenz über Unique auf `orders` + SAVEPOINT; Fehler-Taxonomie `name_required`, archiviert → `not_found`; nur Unique-Key-/NOT-NULL-Spalten jetzt | architect AP-019 | — (K5-Fußnote) |
| PLZ zunächst Deutschland, Format nicht fest verdrahtet; Zonen-Matchregel „genauere gewinnt" | Sirat, Plan AP-020 | — |
| `isOpenAt` `[open, close)`, Fenster über Mitternacht am Beginntag, datierte `closures` haben Vorrang; `delivery_unavailable` für unvollständige Zone; Grants nur SELECT auf Klasse-c-Stammdaten; `CreateOrderInput` als diskriminierte Union; Gebühr ohne Steueraufteilung bis S1 | architect AP-020 | — (K5/FA-17/FA-18-Fußnoten) |
| `weekday` 0 = Sonntag (JS-Konvention) | Jarvis (Konzept sagte nur 0–6) | — (K5-Fußnote) |
| Unique-Index normalisiert; Kern bleibt letzte Instanz bei NFC/ß/İ | Prüfrunde AP-020 | — |

Kein neuer ADR heute (architect: alles STACK-Mechanik innerhalb abgenommener Konzepte).

## Geänderte Dateien (die wichtigsten, uncommittet auf `feat/ap-020-delivery-zones`)

- **Code:** `packages/schemas/src/{delivery-zone,opening-hours,delivery-address,create-order,order,index}.ts`; `packages/core/src/{create-order,zone-assignment,opening-hours-rule,time-of-day,order-pricing,business-date,index}.ts`; `packages/db/src/schema/{delivery-zones,delivery-zone-areas,opening-hours,closures,orders,order-customer-details,index}.ts`; `packages/db/migrations/0003_classy_argent.sql` + `meta/`; `packages/db/demo/ap020.ts`; `package.json`
- **Tests:** `packages/core/test/create-order-delivery*.db.test.ts`, `zone-assignment.test.ts`, `opening-hours-rule.test.ts`, `create-order-pickup.db.test.ts` (Typ-Import); `packages/db/test/delivery-*.db.test.ts`, `helpers/seed-delivery.ts`, `global-setup.db.ts`; `packages/schemas/test/{delivery-zone,opening-hours,delivery-address,create-order}.test.ts`
- **Doku:** `docs/arbeitspakete/AP-020-…` (Plan, Zyklus, Befunde), `docs/arbeitspakete/README.md`, Roadmap/offene Fragen/K5/FA-17/FA-18/Skill/entwicklung.md (doc-updater), `docs/code-uebersicht.md` (code-erklaerer), diese Notiz, `_journal.md`

## Offen / blockiert

- **AP-020 Phase 6 wartet auf Sirat:** Vorführung `pnpm demo:ap020` bestätigen; die sechs benannten Abweichungen (AP-020, Zyklus-Zeile 5) zur Kenntnis nehmen — insbesondere: Steuersatz der Liefergebühr offen (S1); Fehlpflege (keine Öffnungszeiten, Zone ohne Gebühr) zeigt sich bis zum Pflegebefehl nur als Ablehnung beim Kunden. Danach AP-020 auf `fertig (geprüft)`, Ergebnis-Abschnitt, Commit/Push auf Ansage.
- **Unterbrochene Frage von Sirat (Sitzungsende):** Fällt fluvo in der Pilot-Form (KI nimmt Bestellung an, druckt Bon, Barzahlung an der Haustür, **keine Zahlungserfassung im System**, Fahrerabrechnung außerhalb) unter die **TSE-Pflicht nach § 146a AO** — und ändert sich das, wenn die Fahrerabrechnung später im System stattfindet? → Beim nächsten Start aufnehmen: Vorbereitung durch `architect` + Skill `fluvo-fiscal` aus Briefing/Business Brain (DSGVO-&-Regulierung-Recherche, Q2/Q3), Antwort gehört letztlich der **Steuerberaterin (S1)**. Berührt AP-022/024 und das Datenmodell (`collected_*`, `ended_unpaid`).
- Für Anwalt: Zonenbezug im 10-Jahres-Beleg als Personenbezug? (neue Qn, doc-updater). Für Steuerberaterin: Liefergebühr-Steuersatz; Lückenlosigkeit `order_number` in DSFinV-K (Q2).
- Folgeaufgaben: Pflegebefehl Zonen/Öffnungszeiten mit Validierung; Q22-Ausnahmepfad (FA-05-Scheibe); FK `order_events → orders` (Q42, mit AP-022/023); Tenant-Zeitzone/Cutoff-Validierung (Q43).

## Nächster Schritt

1. Sirat führt `pnpm demo:ap020` aus und bestätigt. Jarvis: AP-020 auf `fertig (geprüft)` setzen (Status, Phase `—`, `Fertig am`, Zyklus-Zeile 6, Abnahmekriterien abhaken, Ergebnis-Abschnitt wie AP-019), `README.md` nachziehen; auf Ansage: Commit `feat(core): add delivery orders with zones, minimum order and opening hours (AP-020)` + `docs(os): close AP-020 …`, Fast-Forward nach `main`, Push (vorher Grep auf Pilotname/Geheimnisse).
2. TSE-Frage (§ 146a AO) vorbereiten: `architect` mit Skill `fluvo-fiscal`, Quellen Briefing §6, Business Brain `wiki/syntheses/DSGVO & Regulierung Deutschland — Tiefenrecherche.md`, `outputs/fluvo/recht/`; Ergebnis als Entscheidungsvorlage mit Fragen an S1 in `docs/open-questions.md` (Q2/Q3 ergänzen oder neue Qn).
3. Nächste Scheibe **AP-021** (Varianten/Extras/Aufpreise) mit `/plan`; Code nur auf Ansage.

## Retrospektive (ADR 0018)

- **Gut:** Zwei komplette Scheiben (AP-019 fertig, AP-020 bis Phase 5) in einer Sitzung; die sieben parallelen Prüfer ohne Vorwissen fanden jeweils echte Lücken (Zwei-Tenant-Tests, normalisierter Index), kein einziger Code-Fehler blieb unentdeckt; „Tests zuerst, rot nachgeprüft" hielt. WIP-Limit eingehalten (nie mehr als 1 AP `in Arbeit`); kein Konzeptstück offen, Zeitbox nicht berührt.
- **Gebremst:** Drei Testdefekte kamen vom `tdd-guide` (pg-`date` als JS-Date verglichen, Typ-Dubletten) und kosteten eine Schleife; Jarvis verlor Zeit mit Shell-Heredocs (zwei Fehlläufe) — Skripte gehören in den Scratchpad.
- **Ändern:** `tdd-guide`-Auftrag standardmäßig um zwei Sätze ergänzen: „`date`/`time`-Spalten immer als `::text` selektieren" und „Ergebnistypen aus dem Paket importieren, sobald sie existieren; vorher lokal nur, wenn nötig". Kein ADR nötig — Auftragsmuster, nicht Ablauf.

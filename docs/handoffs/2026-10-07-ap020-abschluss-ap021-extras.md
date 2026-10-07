# Übergabe 2026-10-07 · AP-020 abgeschlossen und gepusht, AP-021 (Extras/Aufpreise) komplett durch alle sechs Phasen

Sitzung: Jarvis mit Sirat · Zweige `feat/ap-020-delivery-zones` (gemergt) und `feat/ap-021-options-surcharges` · Vorgänger: [2026-10-06-ap019-ap020-createorder-lieferung.md](2026-10-06-ap019-ap020-createorder-lieferung.md)

## Erledigt

**Geprüft (von Jarvis selbst nachgeprüft: Befehle ausgeführt)**

- **AP-020 abgeschlossen:** Docker Desktop war aus — Postgres gestartet; Vorführung `pnpm demo:ap020` gelaufen und von Sirat bestätigt (18,40 € in Zone; außerhalb; unter Mindestwert; geschlossen). Vor dem Commit: typecheck 0, 238 unit + 206 db, depcruise, Prettier, `pnpm audit` 0, keine Geheimnisse. Commits `30617b7` (Doku) und `47c794b` (Code) — Reihenfolge verdreht, weil ein Tippfehler (`pnpm -s`) die erste Befehlskette abbrach; Historie nicht umgeschrieben. Fast-Forward nach `main`, gepusht.
- **AP-021 (Größen, Extras, Aufpreise je Größe) komplett** in einer Sitzung:
  - Plan (`planner` + `architect`): kein [FEST]/[STACK]-Konflikt, kein ADR; Befund: `menu_item_variants` ohne `unique (tenant_id, item_id, id)` (AP-018-Lücke) → in 0004 nachgezogen. Von Sirat freigegeben mit: fehlender Aufpreissatz → **ablehnen** (`price_missing`); Duplikat in `option_ids` → ablehnen; **max 10** Extras je Position; Aufpreis erbt Steuersatz des Artikels (Bauannahme); Scope ohne Abwahl/Gruppen/Mengen/Pflegebefehle.
  - Tests zuerst (`tdd-guide`): 12 Dateien, 22 rot nachgeprüft (Tabellen fehlen, `option_ids` abgelehnt, `price_missing` unbekannt, Aufpreise nicht gerechnet). Bau durch denselben Agenten (B1–B5).
  - **Prüfrunde 1** (7 Reviewer ohne Vorwissen): 0 Blocker, alle „eincheckbar". Drei Sollte → zurück nach 2/3: (1) Snapshot-Sortierung per `localeCompare` umgebungsabhängig (GoBD!) → Test rot-vor-grün, `compareOptions` locale-unabhängig (sort_order, Name per UTF-16-Code-Unit, id); (2) Tests „ohne Tenant-Kontext" für beide neuen Tabellen; (3) Steuerberaterin-Frage Aufpreis-Steuersatz als S1-Ergänzung in Q2. Hinweise erledigt: `sort_order` Pflicht im Schema, Invarianten-Kommentar an der Trefferzahl-Prüfung, Beleg-Test „`not_found` gewinnt vor `price_missing`". **Prüfrunde 2** (`code-reviewer`, `silent-failure-hunter` frisch): 0 Blocker; `order by` in der Options-Abfrage als doppelter Boden von Jarvis ergänzt.
  - Phase 5: typecheck 0, Prettier, depcruise (173 Module), `drizzle-kit check` fine, **253 unit + 247 db** grün, Abdeckung (db) 88 %/80 %, `create-order.ts` 91 %, `pnpm audit --prod` 0, `security-reviewer` auf dem Endstand grün.
  - Vorführung `pnpm demo:ap021` von Sirat bestätigt → `fertig (geprüft)`. Code-Commit `39cf786` auf `feat/ap-021-options-surcharges`.

**Ungeprüft**

- Doku-Nachzug AP-021 (`doc-updater`: README, Roadmap, K5-Fußnoten, Datenwörterbuch, FA-01-T22, Skill, entwicklung.md) und `docs/code-uebersicht.md` (`code-erklaerer`) nur per Agentenbericht; Jarvis hat den Diff vor dem Doku-Commit überflogen, nicht Zeile für Zeile gelesen.
- `.env.example` (Agenten dürfen ihn nicht lesen) — unverändert laut `git status`; Sirat prüft bei Gelegenheit.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Fehlender Aufpreissatz → `price_missing`; Duplikat → `invalid_input`; max 10 Extras je Position; Aufpreis erbt Steuersatz der Position; Scope ohne Abwahl/Gruppen/Mengen/Pflege | Sirat, Plan AP-021 | — (K5/FA-01-Fußnoten) |
| Dreispaltige FKs `(tenant_id, item_id, option_id\|variant_id)`, `item_id` in der Preiszeile mitgeführt; `unique (tenant_id, item_id, id)` auf `menu_options` und `menu_item_variants`; Laufzeitrolle nur SELECT | architect AP-021 | — |
| `options_snapshot` deterministisch, locale-unabhängig sortiert; `id`/`sort_order` nicht im Snapshot | Prüfrunde 1 (silent-failure-hunter) | — |
| `not_found` vor `price_missing` (kein Existenzhinweis) | tdd-guide/Jarvis, durch Test belegt | — |

Kein neuer ADR (architect: alles innerhalb des abgenommenen K5-Ausschnitts, Runden 54/55).

## Geänderte Dateien (die wichtigsten)

- Code (`39cf786`): `packages/db/migrations/0004_worried_the_call.sql`, `packages/db/src/schema/menu-options.ts`, `menu-option-variant-prices.ts`, `menu-item-variants.ts`; `packages/schemas/src/menu.ts`, `create-order.ts`; `packages/core/src/order-pricing.ts`, `create-order.ts`; `packages/db/demo/ap021.ts`; 12 neue Testdateien.
- Doku: `docs/arbeitspakete/AP-020-*.md`, `AP-021-*.md`, `README.md`, `docs/roadmap.md`, `docs/open-questions.md` (Q2 S1-Ergänzung AP-021), K5/Datenwörterbuch/FA-01-Fußnoten, Skill `fluvo-core-domain`, `docs/code-uebersicht.md`.

## Offen / nächste Schritte

1. **AP-001 Rufumleitungstest** — seit 21.09. freigegeben, Ergebnis vom Pilot-Termin fehlt weiterhin; Rang 1 im Backlog. Sirat hat heute entschieden: AP-001 und AP-002 bleiben vorerst wie sie sind.
2. **Kein Stand für den Piloten** ohne Oberfläche (Sirat 2026-10-07) — die ADR-0018-Regel „nach 2–3 Scheiben zeigen" greift erst, wenn etwas Sichtbares existiert.
3. Nächste Scheibe laut Backlog: **AP-022** (Zustandsmaschine und Endzustände, Rang 4.6) — `/plan`, Code nur auf Ansage.
4. Für die Steuerberaterin (S1, Q2): Steuersatz der Liefergebühr (AP-020) und des Extra-Aufpreises (AP-021).

## Retrospektive (ADR 0018)

- **Gut:** AP-021 in einer Sitzung durch alle sechs Phasen, ohne Code-Fehler in zwei Prüfrunden; `tdd-guide` als durchgehender Agent für Phase 2 **und** 3 sparte die Übergabe des Testwissens; der `silent-failure-hunter` fand den einzigen echten Befund (Locale-abhängige Sortierung eines GoBD-Datensatzes) — ein Grund, ihn auch bei reiner Kernlogik einzusetzen.
- **Gebremst:** Zwei Jarvis-Fehlläufe in der Shell (`pnpm -s` existiert nicht; `drizzle-kit check` braucht `.env` im Paketordner) — der erste kostete die saubere Commit-Reihenfolge bei AP-020.
- **Ändern:** Vor Commit-Ketten keinen Prettier-Lauf mehr in dieselbe `&&`-Kette hängen; Prüfungen erst getrennt, Commit danach. `drizzle-kit check` immer aus `packages/db` mit geladener `.env`.

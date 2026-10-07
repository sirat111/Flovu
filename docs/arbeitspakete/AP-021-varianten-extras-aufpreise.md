# AP-021 · Scheibe 5: Größen, Extras und Aufpreise je Größe

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-07
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-07 („weiter mit AP-021")
- **Phase:** abgeschlossen
- **Rang:** 4.5 — Nutzen: echte Speisekarte des Piloten abbildbar (Runden 54–55)
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-07 · **Fertig am:** 2026-10-07

## Ziel

> Als Anrufer will ich Größen wählen und bepreiste Extras hinzufügen, deren Aufpreis je Größe der Server rechnet und einfriert, damit die Rechnung stimmt und nachrechenbar bleibt.

Größe: 3 Tage. Abhängig von: AP-018, AP-019 (sinnvoll nach AP-020).

**Vorführung:** Ein Testlauf zeigt „kleine Pizza mit extra Zwiebeln" mit dem Aufpreis der kleinen Größe und die nachrechenbare Positionssumme; ein Getränk ohne Größe bekommt automatisch die Standardvariante.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db`, `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [x] Migration für `menu_options` (ohne Preis) und `menu_option_variant_prices` (`surcharge_cents` je Extra und Größe, beide auf denselben Artikel) — RLS + `GRANT` in derselben Migration
- [x] Regel im Kern: jeder Artikel hat mindestens eine Variante, fehlt die Größe, entsteht die Standardvariante; kein Grundpreis am Artikel
- [x] `createOrder` friert Variante und Aufpreise ein (`options_snapshot` mit festem Zod-Schema)
- [x] Preisrechnung um Aufpreise erweitert, weiter reine Funktion; Zwei-Tenant-Test

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: FA-01-T22, Aufpreis je Größe, Standardvarianten-Regel (Runde 55), Nachrechenbarkeit der Position, Zwei-Tenant-Test |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Plan (Phase 1, `planner` + `architect`, 2026-10-07)

**Umfang:** Zwei neue Klasse-c-Tabellen `menu_options` (ohne Preis; id, tenant_id, item_id, name, sort_order, archived_at) und `menu_option_variant_prices` (`surcharge_cents` je (Option × Variante), zusätzlich `item_id` mitgeführt) — RLS + FORCE + Policy + `GRANT SELECT` für `fluvo_app` in derselben Migration `0004`. `createOrder` bekommt je Position `option_ids`; der Kern löst je gewähltes Extra den Aufpreis **der gewählten Variante** auf, friert ihn in `options_snapshot` (`{ name, surcharge_cents }`, Schema seit AP-019 unverändert) ein und rechnet `line_total = (unit_price + Σ surcharge) × quantity`, Steuer auf den Zeilenbetrag, Obergrenze 1 000 € gegen den **effektiven** Einzelpreis. Bestand muss nicht migriert werden (`options_snapshot` war bisher immer `[]`). **Nicht:** Pflegebefehle für Optionen/Aufpreise (nur SELECT, Seed über Eigentümer-Rolle), Mengen je Extra, Pflicht-/Auswahlgruppen, kostenlose Abwahl „ohne X" (ist Notiz/Modifikator, keine bepreiste Option), eigener Steuersatz je Extra (erbt den der Position), Optionen im Karten-Leseweg (Q37), Oberflächen/Voice/Druck/TSE.

**Architekt (keine [FEST]/[STACK]-Berührung, kein ADR):** Mandanten- **und** Artikelbindung auf DB-Ebene über dreispaltige FKs `(tenant_id, item_id, option_id) → menu_options(tenant_id, item_id, id)` und `(tenant_id, item_id, variant_id) → menu_item_variants(tenant_id, item_id, id)`; dafür additiv `unique (tenant_id, item_id, id)` auf `menu_options` und `menu_item_variants` (letztere Tabelle trägt heute keinen solchen Unique — Lücke aus AP-018). `unique (tenant_id, option_id, variant_id)` („ein Satz je Paar", Runde 54), `CHECK surcharge_cents >= 0`. Fremde/unbekannte/archivierte/artikelfremde Option → `not_found` (RLS: fremd = unbekannt). Snapshot-Objekt bleibt additiv erweiterbar (später `quantity`, `kind`), `surcharge_cents` als aufgelöster Pro-Einheit-Wert.

| Schritt | Ziel | Dateien |
|---|---|---|
| B1 | Zod-Schemas `MenuOptionSchema`, `MenuOptionVariantPriceSchema`, `option_ids` in `CreateOrderItemSchema` (Obergrenze, keine Duplikate), ggf. neuer Fehlerwert | `packages/schemas/src/menu.ts`, `create-order.ts`, `index.ts` |
| B2 | Migration `0004` + Drizzle-Schema, Seeds `seedOption`/`seedOptionVariantPrice` | `packages/db/src/schema/menu-options.ts`, `menu-option-variant-prices.ts`, `menu-item-variants.ts` (Unique), `migrations/0004_*.sql`, `test/helpers/seed-menu.ts` |
| B3 | Reine Preislogik: `OrderLineInput.options`, Summe je Zeile, Steuer, Obergrenze effektiv | `packages/core/src/order-pricing.ts` |
| B4 | `createOrder`: Optionen laden (gebunden an Artikel **und** gewählte Variante), auflösen, deterministisch sortiert einfrieren; Ereignis bleibt schlank | `packages/core/src/create-order.ts` |
| B5 | Demo `pnpm demo:ap021`, alle Checks grün | `packages/db/demo/ap021.ts`, `package.json` |

**Tests zuerst (Phase 2):** `create-order-options-input.test.ts` (Schema), `order-pricing-options.test.ts` (rein: Summe mit Extras, Steuer, variantenloser Artikel, Obergrenze, Reihenfolge), db: `menu-option-migration-ledger`, `menu-option-rls-grants` (SELECT ja, Schreiben nein), `menu-option-checks` (surcharge < 0, Unique-Paar, dreispaltige FKs), `menu-option-tenant-isolation`, `create-order-options` (**FA-01-T22**), `create-order-options-standard-variant`, `create-order-options-rejections`, `create-order-options-price-frozen`, `create-order-options-tenant-isolation` (Fremd-Option → `not_found`), `create-order-options-event` (personenfrei, Extras nur in `order_items`).

**Risiken:** fehlender Unique auf `menu_item_variants` (in 0004 nachziehen); Option und Variante aus verschiedenen Artikeln (durch dreispaltige FKs auf DB-Ebene ausgeschlossen, im Kern zusätzlich gebunden); Umgehung der Preis-Obergrenze über Extras (effektiver Einzelpreis prüfen); stille 0 € bei fehlendem Preissatz (→ ablehnen, Frage 1).

**Wächter Phase 4:** `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `silent-failure-hunter`, `compliance-guard`, `security-reviewer`.

**Fragen an Sirat (vor Freigabe):** (1) fehlender Aufpreissatz für die gewählte Größe → ablehnen (`price_missing`) oder 0 €? (2) dieselbe Option zweimal an einer Position → ablehnen? (3) Obergrenze `option_ids` je Position? (4) Aufpreis erbt den Steuersatz des Artikels — bestätigen? (5) Scope ohne Abwahl/Gruppen/Mengen/Pflege — bestätigen?

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-07), **Sirat hat freigegeben** am 2026-10-07 mit den Empfehlungen: fehlender Aufpreissatz → Ablehnung `price_missing`; dieselbe Option doppelt → Ablehnung; höchstens **10** Extras je Position; Aufpreis erbt den Steuersatz des Artikels; Scope ohne Abwahl/Gruppen/Mengen/Pflegebefehle
- [x] 2 · Testen zuerst — `tdd-guide` 2026-10-07: 12 Testdateien (2 unit, 10 db), 22 Einzeltests rot, Seeds `seedOption`/`seedOptionVariantPrice`; von Jarvis nachgeprüft: unit 9 rot / 243 grün, db 13 rot / 206 grün, typecheck 0, depcruise grün (170 Module). Rot aus dem richtigen Grund: Tabellen fehlen (42P01), `option_ids` vom Schema abgelehnt, `price_missing` unbekannt, Aufpreise nicht eingerechnet
- [x] 3 · Bauen — von Jarvis nachgeprüft 2026-10-07: typecheck 0, unit 252/252, db 242/242, depcruise grün (173 Module), Prettier grün, `drizzle-kit check` fine, `pnpm demo:ap021` läuft (8,95 € mit Aufpreis der kleinen Größe; Cola Standardvariante 7,00 €; `price_missing` schreibt nichts). Festgelegt beim Bauen: `option_ids` readonly; Duplikate → `invalid_input`; Snapshot sortiert (sort_order, name); eine Abfrage je Position (LEFT JOIN Option × Preissatz); Unique auf `menu_item_variants` vor dem FK; NOT VALID an FKs auf FORCE-RLS-Tabellen (Muster 0003); Indizes `(tenant_id, item_id)`
- [x] 4 · Prüfen — **Runde 1** (2026-10-07): `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `silent-failure-hunter`, `compliance-guard`, `security-reviewer` ohne Vorwissen. **0 Blocker**, alle „eincheckbar"; 7 Angriffswege auf die Mandantentrennung dicht; Beträge nur vom Server; Obergrenze nicht über Extras umgehbar; Ereignis personenfrei. Drei Sollte: (1) Snapshot-Sortierung per `localeCompare` umgebungsabhängig (GoBD) → zurück nach Phase 2/3: Test rot-vor-grün, `compareOptions` locale-unabhängig (sort_order, Name per Code-Unit, id); (2) Tests „ohne Tenant-Kontext" für beide neuen Tabellen ergänzt (4 Beleg-Tests); (3) Steuerberaterin-Frage zum Aufpreis-Steuersatz als S1-Ergänzung in Q2 eingetragen. Hinweise erledigt: `sort_order` Pflicht im Schema, Invarianten-Kommentar an der Trefferzahl-Prüfung, Beleg-Test „`not_found` gewinnt vor `price_missing`". **Runde 2** (`code-reviewer`, `silent-failure-hunter` frisch): 0 Blocker, 0 Sollte beim Code-Review; ein Sollte (`order by` in der Options-Abfrage als doppelter Boden) von Jarvis umgesetzt, Kommentar „Code-Point" → „Code-Unit". Nachgeprüft: unit 253/253, db 247/247. Phase 4 abgeschlossen 2026-10-07
- [x] 5 · Verifizieren — 2026-10-07: typecheck 0, Prettier grün, depcruise grün (173 Module), `drizzle-kit check` fine, kein Lint-Skript (Abweichung AP-017 fortbestehend); unit 253/253, db 247/247; Abdeckung (db-Lauf) 88 % Zeilen / 80 % Zweige gesamt, `create-order.ts` 91 %, `order-pricing.ts` 92 % Funktionen; Pflichtbereiche gedeckt: Preise (order-pricing-options, FA-01-T22), `createOrder` (6 db-Dateien), Mandantentrennung (Zwei-Tenant Lesen+Schreiben je neuer Tabelle, Fremd-Option, ohne Tenant-Kontext), Event-Log (Payload personenfrei); `pnpm audit --prod` 0; `security-reviewer` auf dem Endstand: 0 Blocker, 0 Sollte, grün; keine Geheimnisse, keine `.env` im Diff
- [x] 6 · Vorführen und Sichern — **Sirat hat die Vorführung bestätigt am 2026-10-07** (`pnpm demo:ap021`: kleine Pizza + extra Zwiebeln 8,95 € mit Aufpreis der kleinen Größe; Cola Standardvariante 2× = 7,00 €; `price_missing` schreibt nichts; genau 2 Bestellungen). Doku und Skill nachgezogen (`doc-updater`, `code-erklaerer`), Übergabe geschrieben

## Braucht von Sirat

- ~~Code-Ansage~~ — 2026-10-07
- ~~Abnahme von K3 und K5-Ausschnitt~~ — 2026-10-06
- ~~Freigabe des Plans~~ — 2026-10-07

## Ergebnis

**Fertig (geprüft) am 2026-10-07.** Extras („extra Zwiebeln") sind bepreiste Optionen je Artikel; der Aufpreis hängt an der Kombination Extra × Größe (`menu_option_variant_prices`, Migration `0004`, RLS, Laufzeitrolle nur SELECT; Unique-Nachzug auf `menu_item_variants`). `createOrder` nimmt je Position `option_ids` (max 10, keine Duplikate), löst den Aufpreis der gewählten bzw. Standardvariante im Kern auf und friert ihn im Beleg ein: `line_total = (Einzelpreis + Σ Aufpreise) × Menge`, USt auf den Zeilenbetrag mit dem Satz des Artikels, Obergrenze gegen den effektiven Einzelpreis. `options_snapshot` ist 10 Jahre ohne Join lesbar und deterministisch sortiert (locale-unabhängig). Neue Ablehnung `price_missing` (kein Aufpreis für die gewählte Größe → ablehnen, nie still 0 €); unbekannt/fremd/artikelfremd/archiviert → `not_found`.

Geprüft: 2 Prüfrunden (7 + 2 Reviewer), 0 Blocker; 253 unit + 247 db Tests; Vorführung von Sirat bestätigt.

**Offene Reste:** Steuersatz des Aufpreises (Steuerberaterin, S1-Ergänzung in Q2); Pflegebefehle für Extras folgen mit der Oberfläche; Mengen je Extra, Auswahlgruppen und kostenlose Abwahl („ohne X") bewusst nicht modelliert; Optionen im Karten-Leseweg (Q37). Nächste Scheibe laut Backlog.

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

**Vorführung:** `pnpm demo:ap021` zeigt „kleine Pizza mit extra Zwiebeln" mit dem Aufpreis der kleinen Größe und die nachrechenbare Positionssumme; ein Getränk ohne Größe bekommt automatisch die Standardvariante.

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
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: FA-01-T22, Aufpreis je Größe, Standardvarianten-Regel, Nachrechenbarkeit der Position, Zwei-Tenant-Test |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `silent-failure-hunter`, `compliance-guard`, `security-reviewer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Plan (`planner` + `architect`, 2026-10-07)

**Umfang:** Zwei neue Klasse-c-Tabellen `menu_options` (ohne Preis; id, tenant_id, item_id, name, sort_order, archived_at) und `menu_option_variant_prices` (`surcharge_cents` je (Option × Variante), zusätzlich `item_id`) — RLS + FORCE + Policy + `GRANT SELECT` in Migration `0004`. `createOrder` bekommt je Position `option_ids`; der Kern löst je Extra den Aufpreis **der gewählten Variante** auf, friert ihn in `options_snapshot` (`{ name, surcharge_cents }`, Schema seit AP-019 unverändert) ein und rechnet `line_total = (unit_price + Σ surcharge) × quantity`, Steuer auf den Zeilenbetrag, Obergrenze 1 000 € gegen den **effektiven** Einzelpreis. Bestand muss nicht migriert werden (`options_snapshot` war bisher immer `[]`). **Nicht:** Pflegebefehle für Optionen/Aufpreise (nur SELECT, Seed über Eigentümer-Rolle), Mengen je Extra, Pflicht-/Auswahlgruppen, kostenlose Abwahl „ohne X" (ist Notiz/Modifikator), eigener Steuersatz je Extra (erbt den der Position), Optionen im Karten-Leseweg (Q37), Oberflächen/Voice/Druck/TSE.

**Architekt (keine [FEST]/[STACK]-Berührung, kein ADR):** Mandanten- **und** Artikelbindung auf DB-Ebene über dreispaltige FKs `(tenant_id, item_id, option_id) → menu_options` und `(tenant_id, item_id, variant_id) → menu_item_variants`; dafür additiv `unique (tenant_id, item_id, id)` auf `menu_options` und `menu_item_variants` (letztere trug bisher keinen — Lücke aus AP-018). `unique (tenant_id, option_id, variant_id)` („ein Satz je Paar"), `CHECK surcharge_cents >= 0`. Fremde/unbekannte/archivierte/artikelfremde Option → `not_found`. Snapshot-Objekt additiv erweiterbar (später `quantity`, `kind`), `surcharge_cents` als aufgelöster Pro-Einheit-Wert.

**Bauschritte:** B1 Schemas (`MenuOptionSchema`, `MenuOptionVariantPriceSchema`, `option_ids` in `CreateOrderItemSchema` mit Obergrenze/keine Duplikate) · B2 Migration `0004` + Drizzle-Schema, Seeds `seedOption`/`seedOptionVariantPrice`, Unique-Nachzug auf `menu_item_variants` · B3 reine Preislogik in `order-pricing.ts` (Summe je Zeile, Steuer, Obergrenze effektiv) · B4 `createOrder` lädt Optionen (gebunden an Artikel **und** gewählte Variante), löst auf, friert deterministisch sortiert ein · B5 Demo `pnpm demo:ap021`.

**Tests zuerst:** `create-order-options-input` (Schema), `order-pricing-options` (rein: Summe mit Extras, Steuer, variantenloser Artikel, Obergrenze, Reihenfolge), db: `menu-option-migration-ledger`, `menu-option-rls-grants` (SELECT ja, Schreiben nein), `menu-option-checks` (surcharge < 0, Unique-Paar, dreispaltige FKs), `menu-option-tenant-isolation`, `create-order-options` (**FA-01-T22**), `-standard-variant`, `-rejections`, `-price-frozen`, `-tenant-isolation` (Fremd-Option → `not_found`), `-event` (personenfrei, Extras nur in `order_items`).

**Risiken:** fehlender Unique auf `menu_item_variants` (in 0004 nachziehen); Option und Variante aus verschiedenen Artikeln (durch dreispaltige FKs ausgeschlossen); Umgehung der Preis-Obergrenze über Extras (effektiven Einzelpreis prüfen); stille 0 € bei fehlendem Preissatz (→ ablehnen).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-07), **Sirat hat freigegeben** am 2026-10-07 mit den Empfehlungen: fehlender Aufpreissatz → Ablehnung `price_missing`; dieselbe Option doppelt → Ablehnung; höchstens **10** Extras je Position; Aufpreis erbt den Steuersatz des Artikels; Scope ohne Abwahl/Gruppen/Mengen/Pflegebefehle
- [x] 2 · Testen zuerst — `tdd-guide` 2026-10-07: Tests waren rot aus dem richtigen Grund (Jarvis nachgeprüft): Tabellen fehlen (42P01), `option_ids` vom Schema abgelehnt, `price_missing` unbekannt, Aufpreise nicht eingerechnet
- [x] 3 · Bauen — Tests grün, depcruise grün, `drizzle-kit check` fine, `pnpm demo:ap021` läuft. Festgelegt beim Bauen: `option_ids` readonly; Duplikate → `invalid_input`; Snapshot sortiert (sort_order, name); eine Abfrage je Position (LEFT JOIN Option × Preissatz); Unique auf `menu_item_variants` vor dem FK; NOT VALID an FKs auf FORCE-RLS-Tabellen (Muster 0003); Indizes `(tenant_id, item_id)`
- [x] 4 · Prüfen — Runden ohne Vorwissen, Blocker: keine; 7 Angriffswege auf die Mandantentrennung dicht; Beträge nur vom Server; Obergrenze nicht über Extras umgehbar; Ereignis personenfrei. Drei Sollte (R1 → zurück nach 2/3): (1) Snapshot-Sortierung per `localeCompare` umgebungsabhängig (GoBD) → `compareOptions` locale-unabhängig (sort_order, Name per Code-Unit, id); (2) Tests „ohne Tenant-Kontext" für beide neuen Tabellen; (3) Steuerberaterin-Frage zum Aufpreis-Steuersatz als S1-Ergänzung in Q2. Erledigt: `sort_order` Pflicht im Schema, Beleg-Test „`not_found` gewinnt vor `price_missing`", `order by` als doppelter Boden
- [x] 5 · Verifizieren — 2026-10-07: typecheck 0, Prettier, depcruise grün, `drizzle-kit check` fine, kein Lint-Skript (Abweichung AP-017); **unit 253/253, db 247/247**; Abdeckung (db-Lauf) 88 % Zeilen / 80 % Zweige, `create-order.ts` 91 %, `order-pricing.ts` 92 % Funktionen; Pflichtbereiche gedeckt: Preise (order-pricing-options, FA-01-T22), `createOrder`, Mandantentrennung (Zwei-Tenant Lesen+Schreiben je neuer Tabelle, Fremd-Option, ohne Tenant-Kontext), Event-Log (Payload personenfrei); `pnpm audit --prod` 0; `security-reviewer` 0 Blocker / 0 Sollte, keine Geheimnisse
- [x] 6 · Vorführen und Sichern — **Sirat hat die Vorführung bestätigt am 2026-10-07** (`pnpm demo:ap021`: kleine Pizza + extra Zwiebeln 8,95 €; Cola Standardvariante 2× = 7,00 €; `price_missing` schreibt nichts; genau 2 Bestellungen). Doku und Skill nachgezogen (`doc-updater`, `code-erklaerer`), Übergabe geschrieben

## Braucht von Sirat

- ~~Code-Ansage~~ — 2026-10-07
- ~~Abnahme von K3 und K5-Ausschnitt~~ — 2026-10-06
- ~~Freigabe des Plans~~ — 2026-10-07

## Ergebnis

**Entstanden:** Extras („extra Zwiebeln") sind bepreiste Optionen je Artikel; der Aufpreis hängt an der Kombination Extra × Größe (`menu_option_variant_prices`, Migration `0004`, RLS, Laufzeitrolle nur SELECT; Unique-Nachzug auf `menu_item_variants`). `createOrder` nimmt je Position `option_ids` (max 10, keine Duplikate), löst den Aufpreis der gewählten bzw. Standardvariante im Kern auf und friert ihn im Beleg ein: `line_total = (Einzelpreis + Σ Aufpreise) × Menge`, USt auf den Zeilenbetrag mit dem Satz des Artikels, Obergrenze gegen den effektiven Einzelpreis. `options_snapshot` ist 10 Jahre ohne Join lesbar und deterministisch sortiert (locale-unabhängig). Neue Ablehnung `price_missing` (kein Aufpreis für die gewählte Größe → ablehnen, nie still 0 €); unbekannt/fremd/artikelfremd/archiviert → `not_found`.

**Offene Reste:** Steuersatz des Aufpreises (Steuerberaterin, S1-Ergänzung in Q2); Pflegebefehle für Extras folgen mit der Oberfläche; Mengen je Extra, Auswahlgruppen und kostenlose Abwahl („ohne X") bewusst nicht modelliert; Optionen im Karten-Leseweg (Q37).

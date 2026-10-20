# AP-018 · Scheibe 2: Speisekarte und Preisrechnung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-06
- **Phase:** —
- **Rang:** 4.2 — Nutzen: Preise rechnet nur Code (Regel 5)
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-06 · **Fertig am:** 2026-10-06

## Ziel

> Als Anrufer will ich den exakten, vom System gerechneten Preis genannt bekommen, damit nie ein Mensch oder die KI rechnet und jeder Cent nachvollziehbar ist.

Größe: 3 Tage. Abhängig von: AP-017.

**Vorführung:** `pnpm demo:ap018` rechnet eine Testkarte „2× Pizza klein" Zeile für Zeile in Cent und Euro mit Steuer, zeigt Archivieren/Wiederherstellen, Ablehnung der Annahme beim Wiederherstellen, und dass A die Karte von B nicht sieht.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db`, `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [x] Migration für `menus`, `menu_categories`, `menu_items` (ohne Preisfeld), `menu_item_variants` (`price_cents`) — je `tenant_id`, zusammengesetzte Fremdschlüssel, RLS + `GRANT` in derselben Migration
- [x] Preisrechnung als reine Funktion in `core`: Cent-Ganzzahlen, Preis aus der Variante, `line_total = unit_price × quantity`, Warenwert = Summe der Positionen
- [x] Steuer je Position als brutto + enthaltene USt (`tax_cents`, Bauannahme bis S1); Umstellung auf netto bliebe eine neue Migration ohne Neuberechnung
- [x] Zwei-Tenant-Test je neue Tabelle und Abfrage

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: Preisanteile aus FA-01-T1/T9 und FA-05-T1, Rundung und Steuer je Position, Zwei-Tenant-Test Speisekarte |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Schritte

**Entscheidungen Sirat (2026-10-06):** Steuersätze im Piloten `standard` (19 %) und `reduced` (7 %); Allergene als feste Liste der 14 LMIV-Allergene (kein Freitext); Karten-Änderungen werden ab dieser Scheibe protokolliert; ADR 0020 (core → db, nie umgekehrt).

**Technische Entscheidungen `architect` (2026-10-06):**
1. **core → db** (ADR 0020): Rechenkerne (Preis/Steuer, Standardvariante-Invariante, Rechte-Guard) bleiben DB-frei; orchestrierende Kern-Befehle bekommen `tx`, Uhr und ID-Erzeuger hereingereicht, `withTenant` ruft der Aufrufer. depcruise: `core-allowed-deps`, `db-allowed-deps`, `no-circular` + Gegenprobe-Fixture `db → core`.
2. **Rolle getrennt vom Audit-Akteur:** `ActorSchema` bleibt reine ID; neue gemeinsame `UserRoleSchema = owner | annahme`; reine Prüfung `assertMenuEditRole(role, action)` → typisiertes `forbidden`. **Keine Authentifizierung** — Herkunft der Rolle klären K9/FA-19/FA-20.
3. **Ereignisse** in `order_events` ohne `order_id`/`seq`: `menu_item.created`, `.archived`, `.restored`, `.price_changed` (Payload `variant_id`, von/nach), `.allergens_changed`, `.tax_rate_changed`, `.availability_changed`.
4. **Rundung:** `line_total = unit_price_cents × quantity` exakt; enthaltene Steuer je Position kaufmännisch half-up in Basispunkten (1900/700): `tax_cents = floor((2·line_total·bp + (10000+bp)) / (2·(10000+bp)))`; Gesamtsteuer = Summe der Zeilen. S1-Vorbehalt bleibt.
5. **Rechte Karten-Tabellen:** `fluvo_app` SELECT, INSERT, UPDATE, kein DELETE; RLS ENABLE+FORCE, Policy ohne `missing_ok`, zusammengesetzte FKs, alles in Migration `0001` (`0000` unverändert).
6. **`menus`:** `unique (tenant_id)`; Anlage nur per Seed/Demo (Onboarding FA-20 später).
7. **Migrations-Ledger:** drizzle-kit `migrate` mit `__drizzle_migrations` als einziger Mechanismus; Test-Setup nutzt denselben Runner.

**Umfang:** `menus`, `menu_categories`, `menu_items` (ohne Preis; Steuersatz, Allergene, verfügbar, `archived_at`), `menu_item_variants` (`price_cents`, Standardvariante). Kern: `priceLine`/`priceGoods`/`includedTax`, `createMenuItem`/`updateMenuItem`/`archiveMenuItem`/`restoreMenuItem`/`setMenuItemAvailability`, Karten-Leseabfrage ohne Archiviertes. **Nicht hier:** Extras/Aufpreise (AP-021), Bestellungen/Liefergebühr (AP-019/020).

**Checkliste aus AP-017:** eine Definition je Datenform, `.strict()` und diskriminierte Unions an Grenzen, volle Validierung, erwartbare Fehler typisiert, Zwei-Tenant-Tests Lesen **und** Schreiben je Tabelle, Uhr hereingereicht, keine Personendaten, Demo mit `assertLocalTestDatabase`.

**Tests zuerst:** Preis/Steuer (Halb-Cent-Grenzfälle, „je Zeile ≠ je Summe"), Standardvariante, ohne Preis → `price_missing`, Rechte-Guard, Migration/RLS/Grants, Zwei-Tenant Lesen+Schreiben je Tabelle und je Befehl, `unique (tenant_id)`, Archivieren erhält Varianten, Leseabfrage filtert Archiviertes, Wiederherstellen nur Inhaber, Ereignisse mit `seq` null; depcruise-Gegenprobe `db → core` und Ledger-Test.

**Bauschritte:** B1 Schemas · B2 DB-Schema + Migration `0001` + Ledger · B3 reine Kern-Logik · B4 Kern-Befehle · B5 depcruise-Regeln, Demo `pnpm demo:ap018`, Test-Setup.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-06), **Sirat hat freigegeben** am 2026-10-06 (inkl. ADR 0020)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (Jarvis nachgeprüft): Exporte fehlen, `menus` fehlt, Ledger fehlt
- [x] 3 · Bauen — Tests grün, depcruise mit neuen Regeln (core/db/no-circular). Abweichungen: `tenant_id → tenants`-FKs in `0001` als `NOT VALID` (Validierungsscan scheitert an FORCE-RLS auf `tenants`; zusammengesetzte FKs voll gültig); depcruise `db-allowed-deps` nimmt `packages/db/demo/` aus; `@fluvo/db` re-exportiert `sql`; Ledger über drizzle `migrate`
- [x] 4 · Prüfen — mehrere Runden ohne Vorwissen, Blocker: keine; Mandantentrennung ohne Befund (7 Angriffswege). Behobene Blocker zurück nach 2/3: (R1) Befehle meldeten bei unbekannter/fremder ID Erfolg und schrieben ein Ereignis (kein Datenleck — RLS hält) → Zod am Befehlseingang, fremde Kategorie → `not_found`; (R2) gleichzeitige Aufrufe schrieben doppelte Ereignisse → `select … for update` + bedingte UPDATEs + Nebenläufigkeitstests, `lock_timeout` 5 s / `statement_timeout` 15 s, leerer Update → `invalid_input`. Allergene als Menge, Eingabe-Exklusivität, deterministische Sortierung, Indizes. Nicht übernommen: `description` außerhalb Umfang (steht in K5/FA-12)
- [x] 5 · Verifizieren — 2026-10-06: typecheck, Prettier, depcruise grün; **226 Tests (125 unit, 101 db)**, Abdeckung 96 % Zeilen / 84 % Zweige; Pflichtbereiche Preise/Summen, Mandantentrennung (Lesen+Schreiben je Tabelle und je Befehl), Event-Log, Idempotenz/Nebenläufigkeit getestet; `pnpm audit` 0; `security-reviewer` 0 Blocker (Sollte „`role`/`actor` nie aus Client-Eingaben" umgesetzt). Abweichungen benannt und von Sirat akzeptiert (siehe Ergebnis)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo:ap018`) bestätigt am 2026-10-06 und die Abweichungen mit der Commit-Ansage akzeptiert; Doku und Skills nachgezogen (`doc-updater`, `code-erklaerer`), Übergabe 2026-10-06

## Braucht von Sirat

- Code-Ansage; S1 (Steuerberaterin) muss vor dem ersten echten Einsatz vorliegen (angefragt 2026-10-06)
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

**Entstanden:**
- Tabellen `menus`, `menu_categories`, `menu_items`, `menu_item_variants` (Migration `0001`), je mit `tenant_id`, RLS erzwungen, `fluvo_app` nur `SELECT`/`INSERT`/`UPDATE` — kein Löschen, Archivieren statt Löschen.
- Reine Preisrechnung in `packages/core`: Positionen, Warenwert und enthaltene USt (19 %/7 %) je Zeile in Cent, half-up in Basispunkten, ohne DB, ohne KI (Regel 5).
- Kern-Befehle `createMenuItem`, `updateMenuItem`, `archiveMenuItem`, `restoreMenuItem`, `setMenuItemAvailability` mit hereingereichtem `tx`/`now`/`newId`, Zod am Eingang, Rechteprüfung über hereingereichte Rolle, Zeilensperre gegen Doppelklicks, jede Änderung als Ereignis (`seq` null).
- Schemas: `Cents`, `TaxRate`, 14 LMIV-Allergene, `UserRole`, Karten- und Befehlsschemas — eine Definition je Datenform.

**Entscheidungen:** ADR 0020 (core darf db nutzen, nie umgekehrt); Steuersätze fest 19/7 %; Allergene feste Liste; Kartenänderungen ab sofort protokolliert.

**Akzeptierte Abweichungen:** keine Obergrenze für Menge/Preis in der Karte (kommt in AP-019 an der Bestellgrenze); Preis über int4-Grenze wirft statt `invalid_input`; aus AP-017 fortbestehend: kein Lint, keine TLS lokal, Coverage-Skript.

**Offene Reste:** S1 (Steuerberaterin) vor erstem echten Einsatz; `.env.example` von Sirat vor dem nächsten Push gegenlesen. Nächste Scheibe: AP-019 (Bestellung / `createOrder`).

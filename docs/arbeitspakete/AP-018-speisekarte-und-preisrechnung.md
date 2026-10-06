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

**Vorführung:** Ein Demo-Skript rechnet für eine kleine Testkarte „2× Pizza klein" und druckt Positionen, Warenwert und enthaltene Steuer Zeile für Zeile in Cent.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db`, `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [ ] Migration für `menus`, `menu_categories`, `menu_items` (ohne Preisfeld), `menu_item_variants` (`price_cents`) — je `tenant_id`, zusammengesetzte Fremdschlüssel, RLS + `GRANT` in derselben Migration
- [ ] Preisrechnung als reine Funktion in `core`: Cent-Ganzzahlen, Preis aus der Variante, `line_total = unit_price × quantity`, Warenwert = Summe der Positionen
- [ ] Steuer je Position als brutto + enthaltene USt (`tax_cents`, Bauannahme bis S1); Umstellung auf netto bliebe eine neue Migration ohne Neuberechnung
- [ ] Zwei-Tenant-Test je neue Tabelle und Abfrage

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: Preisanteile aus FA-01-T1/T9 und FA-05-T1, Rundung und Steuer je Position, Zwei-Tenant-Test Speisekarte |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Schritte

Plan des `planner` vom 2026-10-06, von Sirat freigegeben am 2026-10-06, mit den Entscheidungen des `architect` (ADR 0020 von Sirat entschieden).

**Entscheidungen Sirat (2026-10-06):** Steuersätze im Piloten `standard` (19 %) und `reduced` (7 %); Allergene als feste Liste der 14 LMIV-Allergene (kein Freitext); Karten-Änderungen werden ab dieser Scheibe protokolliert; ADR 0020 (core → db, nie umgekehrt).

**Technische Entscheidungen `architect` (2026-10-06):**

1. **core → db** (ADR 0020): Rechenkerne (Preis/Steuer, Standardvariante-Invariante, Rechte-Guard) bleiben DB-frei; orchestrierende Kern-Befehle bekommen `tx`, Uhr und ID-Erzeuger hereingereicht, `withTenant` ruft der Aufrufer. depcruise: `core-allowed-deps` (core → schemas, db), `db-allowed-deps` (db → schemas), `no-circular`; Gegenprobe-Fixture `db → core`.
2. **Rolle getrennt vom Audit-Akteur:** `ActorSchema` bleibt reine ID; neue gemeinsame `UserRoleSchema = owner | annahme` in `packages/schemas`; reine Prüfung `assertMenuEditRole(role, action)` → typisiertes `forbidden`. **Keine Authentifizierung** — Herkunft der Rolle klären K9/FA-19/FA-20 (Kommentar + offene Frage).
3. **Ereignisse** in `order_events` ohne `order_id`/`seq`: `menu_item.created`, `.archived`, `.restored`, `.price_changed` (Payload mit `variant_id`, von/nach), `.allergens_changed`, `.tax_rate_changed`, `.availability_changed`.
4. **Rundung:** `line_total = unit_price_cents × quantity` exakt; enthaltene Steuer je Position, kaufmännisch half-up, reine Ganzzahl-Arithmetik, Satz in Basispunkten (1900/700): `tax_cents = floor((2·line_total·bp + (10000+bp)) / (2·(10000+bp)))`; Gesamtsteuer = Summe der Zeilen. S1-Vorbehalt bleibt.
5. **Rechte Karten-Tabellen:** `fluvo_app` SELECT, INSERT, UPDATE, kein DELETE; RLS ENABLE+FORCE, Policy ohne `missing_ok`, zusammengesetzte FKs, alles in der neuen Migration `0001` (`0000` unverändert).
6. **`menus`:** `unique (tenant_id)`; Anlage nur per Seed/Demo (Onboarding FA-20 später).
7. **Migrations-Ledger:** drizzle-kit `migrate` mit `__drizzle_migrations` als einziger Mechanismus; Test-Setup nutzt denselben Runner und baut deterministisch neu auf.

**Umfang:** `menus`, `menu_categories`, `menu_items` (ohne Preis; Steuersatz, Allergene, verfügbar, `archived_at`), `menu_item_variants` (`price_cents`, Standardvariante). Kern: `priceLine`/`priceGoods`/`includedTax`, `createMenuItem`/`updateMenuItem`/`archiveMenuItem`/`restoreMenuItem`/`setMenuItemAvailability`, Karten-Leseabfrage ohne Archiviertes. **Nicht hier:** Extras/Aufpreise (AP-021), Bestellungen/Liefergebühr (AP-019/020).

**Checkliste aus AP-017 (von Anfang an):** eine Definition je Datenform, `.strict()` und diskriminierte Unions an Grenzen, volle Validierung, erwartbare Fehler typisiert, Zwei-Tenant-Tests Lesen **und** Schreiben je Tabelle, Uhr hereingereicht, keine Personendaten, Demo mit `assertLocalTestDatabase`.

**Tests zuerst (Phase 2):** 28 Tests laut Plan (Preis/Steuer inkl. Halb-Cent-Grenzfälle und „je Zeile ≠ je Summe", Standardvariante, ohne Preis → `price_missing`, Rechte-Guard, Migration/RLS/Grants, Zwei-Tenant Lesen+Schreiben je Tabelle, `unique (tenant_id)`, Archivieren erhält Varianten, Leseabfrage filtert Archiviertes, Wiederherstellen nur Inhaber, „momentan aus" ohne Auto-Reset, Ereignisse mit `seq` null), dazu depcruise-Gegenprobe `db → core` und Ledger-Test.

**Bauschritte (Phase 3):** B1 Schemas · B2 DB-Schema + Migration `0001` + Ledger · B3 reine Kern-Logik · B4 Kern-Befehle · B5 depcruise-Regeln, Demo `pnpm demo:ap018`, Test-Setup.

**Phase 4:** `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `compliance-guard` (Protokollpflicht Allergen/Steuer), `silent-failure-hunter`.

**Vorführung:** `pnpm demo:ap018` — Testkarte, Rechnung „2× Pizza klein" Zeile für Zeile in Cent und Euro mit Steuer, Archivieren/Wiederherstellen, Ablehnung der Annahme beim Wiederherstellen, A sieht B's Karte nicht.
## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-06), **Sirat hat freigegeben** am 2026-10-06 (inkl. ADR 0020)
- [x] 2 · Testen zuerst — 16 Testdateien, 89 Einzeltests; rot nachgeprüft (Jarvis 2026-10-06): unit 57 rot (Exporte fehlen), db 9 rot + 21 übersprungen („relation menus does not exist", Ledger fehlt), typecheck nur TS2305 (fehlende Exporte); alte 48 unit + 44 db grün
- [x] 3 · Bauen — von Jarvis nachgeprüft 2026-10-06: format, typecheck, unit 107/107, db 74/74, depcruise (neue Regeln core/db/no-circular), audit 0; `demo:ap017` und `demo:ap018` laufen. Abweichungen: `tenant_id → tenants`-FKs in `0001` als `NOT VALID` (Validierungsscan scheitert an FORCE-RLS auf `tenants`; zusammengesetzte FKs voll gültig); depcruise `db-allowed-deps` nimmt `packages/db/demo/` aus; `@fluvo/db` re-exportiert `sql`; Ledger über drizzle `migrate`
- [x] 4 · Prüfen — Runde 1 (2026-10-06): `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `compliance-guard`, `silent-failure-hunter` ohne Vorwissen. **1 Blocker:** Befehle melden bei unbekannter/fremder ID Erfolg und schreiben ein Ereignis (kein Datenleck — RLS hält). Weitere Pflicht: Idempotenz im Zielzustand, Zwei-Tenant-Tests über Befehle, fehlendes `updateMenuItem` (im Plan), Zod am Befehlseingang, Allergene ohne Dubletten, Menge als positive Ganzzahl, Indizes. → zurück nach Phase 2/3. **Runde 2** (vier frische Prüfer): Mandantentrennung ohne Befund (7 Angriffswege); **1 Blocker:** gleichzeitige Aufrufe schreiben doppelte/falsche Ereignisse (Lesen ohne Sperre) → `select … for update` + bedingte UPDATEs + Nebenläufigkeitstests; dazu `createMenuItem` mit fremder Kategorie → `not_found`, Allergene als Menge vergleichen, Eingabe-Exklusivität, doppelte Varianten-IDs, deterministische Sortierung → zurück nach Phase 2/3. **Runde 3** (zwei frische Prüfer: Nebenläufigkeit, Gesamtstand): 0 Blocker, „eincheckbar"; Nachbesserung: unmögliche Zweige werfen laut, `lock_timeout` 5 s / `statement_timeout` 15 s, leerer Update → `invalid_input`, Allergen-Nebenläufigkeitstest. **Runde 4** (Kurzprüfung): 0 Blocker, 0 Sollte; Hinweis „Timeout 0 = unbegrenzt" von Jarvis behoben (`.positive()`). Phase 4 abgeschlossen 2026-10-06. Nicht übernommen: „Feld `description` außerhalb Umfang" (steht in K5/FA-12) und „`NOT VALID`-Begründung ungenau" (in Runde 1 empirisch bestätigt)
- [x] 5 · Verifizieren — 2026-10-06: typecheck, Prettier, depcruise grün; 226/226 Tests (125 unit, 101 db); Abdeckung über alle Tests 96 % Zeilen / 84 % Zweige; Pflichtbereiche Preise/Summen, Mandantentrennung (Lesen+Schreiben je Tabelle und je Befehl), Event-Log, Idempotenz/Nebenläufigkeit getestet; `pnpm audit` 0; `security-reviewer` 0 Blocker — Sollte (Warnkommentar: `role`/`actor` nie aus Client-Eingaben) umgesetzt. **Benannte Abweichungen zur Akzeptanz:** keine Obergrenze für Menge/Preis (Überlauf erst bei unrealistischen Werten; Obergrenze mit AP-019 an der Bestellgrenze); Preis über int4 wirft statt `invalid_input`; Abweichungen aus AP-017 (kein Lint, keine TLS, Coverage-Skript) bestehen fort
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo:ap018`) bestätigt am 2026-10-06 und mit der Commit-Ansage die beiden Abweichungen aus Phase 5 akzeptiert; Doku und Skills nachgezogen (`doc-updater`, `code-erklaerer`), Übergabe 2026-10-06 (2); vor dem Commit erneut geprüft: typecheck, depcruise, 125 unit + 101 db grün, kein Pilotname, keine Geheimnisse

## Braucht von Sirat

- Code-Ansage; S1 (Steuerberaterin) muss vor dem ersten echten Einsatz vorliegen (angefragt 2026-10-06)
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

**Geliefert (geprüft):**
- Speisekarte als Daten: Tabellen `menus`, `menu_categories`, `menu_items`, `menu_item_variants` (Migration `0001`), jede mit `tenant_id`, RLS erzwungen, Rechte für `fluvo_app` nur `SELECT`/`INSERT`/`UPDATE` — kein Löschen, Archivieren statt Löschen.
- Reine Preisrechnung in `packages/core`: Positionen, Warenwert und enthaltene USt (19 %/7 %) je Zeile in Cent, half-up in Basispunkten, ohne Datenbank, ohne KI (Regel 5).
- Kern-Befehle `createMenuItem`, `updateMenuItem`, `archiveMenuItem`, `restoreMenuItem`, `setMenuItemAvailability` mit hereingereichtem `tx`/`now`/`newId`, Zod-Prüfung am Eingang, Rechteprüfung über hereingereichte Rolle, Zeilensperre gegen Doppelklicks, jede Änderung als Ereignis protokolliert (`seq` null, da keine Bestellung).
- Schemas: `Cents`, `TaxRate`, 14 LMIV-Allergene, `UserRole`, Karten- und Befehlsschemas — eine Definition je Datenform.
- 226 Tests (125 unit, 101 db), 96 % Zeilen / 84 % Zweige; Zwei-Tenant-Tests je Tabelle und je Befehl; Nebenläufigkeits- und Sperr-Timeout-Tests.
- Vorführung `pnpm demo:ap018` von Sirat bestätigt (2026-10-06).

**Entscheidungen:** ADR 0020 (core darf db nutzen, nie umgekehrt). Steuersätze fest 19/7 %, Allergene feste Liste, Kartenänderungen ab sofort protokolliert.

**Akzeptierte Abweichungen:** keine Obergrenze für Menge/Preis in der Karte (kommt in AP-019 an der Bestellgrenze); Preis über int4-Grenze wirft statt `invalid_input`; aus AP-017 fortbestehend: kein Lint, keine TLS lokal, Coverage-Skript.

**Offene Reste:** S1 (Steuerberaterin) vor erstem echten Einsatz; `.env.example` von Sirat vor dem nächsten Push gegenlesen (Agenten dürfen die Datei nicht lesen). Nächste Scheibe: AP-019 (Bestellung / `createOrder`).

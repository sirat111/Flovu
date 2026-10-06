# AP-017 · Scheibe 1: Mandanten-Wände und unveränderliches Event-Log

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-06
- **Phase:** Sichern
- **Rang:** 4.1 — Notwendigkeit: Fundament jeder weiteren Scheibe (RLS, `withTenant`, GoBD-Kette)
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-06 · **Fertig am:** 2026-10-06

## Ziel

> Als Betreiber von fluvo will ich, dass zwei Restaurants in einer Datenbank sich nie gegenseitig sehen und das Ereignisprotokoll nie verändert werden kann, damit Mandantentrennung und GoBD-Beweiskette ab der ersten Zeile Code halten.

Größe: 3–4 Tage. Abhängig von: keine (baut auf AP-014).

**Vorführung:** `pnpm test:db` und ein Demo-Skript zeigen auf der Konsole: Restaurant A und B je mit einem Ereignis; A sieht 0 Zeilen von B; ein Versuch, ein Ereignis zu ändern oder zu löschen, scheitert; die laufende Nummer `seq` ist lückenlos.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db` — noch kein Fachcode in `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [x] `withTenant(tenantId, fn)` ist der einzige DB-Zugang (kein roher Pool-Export aus `packages/db`) und setzt `SET LOCAL app.tenant_id` je Transaktion
- [x] Tabellen `tenants`, `order_events` (`seq`, `idempotency_key`, `actor` als reine ID, `payload`), `event_dispatch` — je `tenant_id`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, Policy über `current_setting('app.tenant_id')` ohne `missing_ok`, `GRANT` in derselben Migration
- [x] `fluvo_app` hat auf `order_events` nur `INSERT`/`SELECT`; `UPDATE`/`DELETE` scheitert (Test war rot); Dispatch-Zustand liegt in `event_dispatch`
- [x] Zwei-Tenant-Test je Tabelle gegen echte PostgreSQL als `fluvo_app`; `seq` je Bestellung lückenlos
- [x] Vorgaben aus AP-014 erledigt: esbuild-Dev-Lücke behoben, drizzle-kit bekommt Umgebungsvariablen, Abdeckungswerkzeug nach Sirats Freigabe

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: Zwei-Tenant-Isolation je Tabelle (Muster FA-01-T20 / FA-05-T14), Append-only-Test, `seq`-Lückenlosigkeit, kein Zugriff ohne gesetzten Tenant |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Schritte

Plan des `planner` vom 2026-10-06, von Sirat freigegeben am 2026-10-06. Korrektur Jarvis: `fluvo_app` bekommt auf `tenants` **nur SELECT** (Restaurants legt nach FA-20 nur der Betreiber an); Test-Seeds laufen als `fluvo_migrator`. Technische Detailfragen (Mechanismus `seq`, RLS auf `tenants`, Umfang `OrderEventType`, Form der Einstellungen) entscheidet `architect` vor Phase 2.

**Technische Entscheidungen `architect` (2026-10-06, kein ADR nötig):**
1. `seq` = `max(seq)+1` je `(tenant_id, order_id)` in der Transaktion, partieller `unique (tenant_id, order_id, seq) where order_id is not null`, SAVEPOINT-Retry bei `unique_violation` (max. ~5, danach laut scheitern); `bigint`; kein `BIGSERIAL`; ohne `order_id` → `seq = null`.
2. RLS `tenants`: `id = current_setting('app.tenant_id')::uuid`, ENABLE+FORCE, ohne `missing_ok`; `fluvo_app` nur SELECT. Anlage (Seed als `fluvo_migrator`, später Betreiber-Pfad) setzt `app.tenant_id` auf die neue id — nie `BYPASSRLS`. UPDATE für `fluvo_app` erst mit Inhaber-Einstellungen (AP-018+), dann mit Protokollereignis.
3. `OrderEventType`: nur benötigte, entschiedene Namen (`order.created`, ggf. `consent.recorded`), wächst je Scheibe; Spalte `type text` ohne Werte-CHECK (optional Form-CHECK), Zod-Union ist der Grenzschutz.
4. Einstellungen (ADR 0019) als diskrete, typisierte Spalten mit Default/CHECK, kein `settings jsonb` — gilt für AP-018/019/020.
5. Hinweis AP-019: `orders.acknowledged` als Union `pending | acknowledged | printed_unacknowledged` (Merkmal, kein Zustand) — K5-Änderung dort mit Sirats Ja.

**Umfang:** `tenants` (nur `id`, `name`, `timezone`, `created_at` — Einstellungen kommen je Scheibe), `order_events` (`order_id` nullable ohne FK bis AP-019, `seq` je Bestellung, `idempotency_key`, `actor` als ID), `event_dispatch`. Kein Fachcode in `core`.

**Tests zuerst (Phase 2), 15 Stück:** Schemas (`tenant`, `order-event`, `actor`, `event-dispatch`); DB als `fluvo_app`: Zwei-Tenant-Isolation je Tabelle, Append-only (UPDATE/DELETE → 42501), kein Zugriff ohne Tenant, `seq` lückenlos (auch nebenläufig), Idempotenz-Unique, `event_dispatch` darf UPDATE, Grants exakt, RLS ENABLE+FORCE, `withTenant` einziger Export + dependency-cruiser-Regel gegen `pg` außerhalb `packages/db`.

**Bauschritte (Phase 3):**

1. B1 Schemas in `packages/schemas`
2. B2 Drizzle-Schema + Migration `0000` mit RLS, Policies, Grants von Hand in derselben Datei
3. B3 Pool (nicht exportiert), `withTenant`, Event-Writer mit `seq`
4. B4 dependency-cruiser-Regel `no-direct-pg` + Gegenprobe-Fixture
5. B5 Test-Gerüst: Migrationen als `fluvo_migrator` vor `test:db`

**AP-014-Reste (von Sirat freigegeben 2026-10-06):** `@vitest/coverage-v8` einführen; esbuild-Lücke per pnpm `overrides` schließen (gegen `db:generate` prüfen); drizzle-kit-Umgebung über Skripte mit `--env-file`, `docs/entwicklung.md` ergänzen.

**Auflage für AP-019:** FK `(tenant_id, order_id) → orders` per neuer Migration nachziehen.

**Vorführung:** `pnpm demo:ap017` + `pnpm test:db`.
## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, 2026-10-06), **Sirat hat freigegeben** am 2026-10-06
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (von Jarvis nachgeprüft 2026-10-06): `pnpm test` 19 rot (Schemas/Exporte fehlen), `pnpm test:db` 6 rot + 11 übersprungen („relation tenants does not exist"), Typecheck nur wegen fehlender Exporte rot; bestehende 12 DB- und 9 Unit-Tests grün
- [x] 3 · Bauen — Tests grün (von Jarvis nachgeprüft 2026-10-06): format, typecheck, unit 28/28, db 30/30, depcruise, audit 0; Demo läuft. Abweichungen: Advisory-Lock je Bestellung für `seq` (Retry allein konvergierte bei 10 parallelen Inserts nicht — architect-Alternative C); Test „ohne Tenant" in zwei präzise Fälle geteilt (42704 frische Verbindung / 22P02 benutzte Verbindung, beide ohne Zeilen) — Anforderungsklärung Jarvis; Overrides esbuild + source-map-js (Sirat freigegeben)
- [x] 4 · Prüfen — Runde 1 (2026-10-06) durch `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer`, ohne Vorwissen: **0 Blocker**; Sollte-Befunde → zurück nach Phase 2/3: (1) eine Definition + volle Zod-Prüfung in `appendOrderEvent` (leerer `idempotency_key`), (2) Schutz gegen Nicht-Lokal-DB in Test-Setup und Demo, (3) DB-CHECK `seq` ↔ `order_id`, (4) Zwei-Tenant-Schreibtests + Pool-Größe-1-Test, (5) `no-direct-pg` um `pg-pool` u. a. erweitert. Danach erneute Prüfung ohne Vorwissen. **Runde 2** (2026-10-06, vier frische Prüfer: Code, Datenbank, Mandanten, Typen): **0 Blocker**, Mandantentrennung ohne Befund (acht Angriffswege dicht). Restpunkte → zurück nach Phase 2/3: (1) Idempotenz — doppelter Schlüssel liefert das vorhandene Ereignis als typisiertes Ergebnis statt Fehl-Retry (K3/FA-06: wirkungslos, kein Fehler), (2) kein stiller Rückfall auf Test-DB/leeres Passwort außerhalb von Tests, (3) `TenantSchema`/`EventDispatchSchema` `.strict()`, Dispatch als diskriminierte Union. **Runde 3** (zwei frische Prüfer, Code + Datenbank): 0 Blocker; Nachbesserung: Wiederverwendung eines Schlüssels mit anderem `type`/`order_id` scheitert laut (Entscheidung Jarvis, security.md). **Runde 4** (Kurzprüfung der letzten Änderung): 0 Blocker, 0 Sollte — Phase 4 abgeschlossen 2026-10-06. Bewusst später: Payload je Ereignistyp (K6/AP-019), Migrations-Ledger, Werte-CHECK `type`/`status` (architect 3), Rollenname in GRANTs, K5-Doku `seq` nullable
- [x] 5 · Verifizieren — `/verify` 2026-10-06: typecheck, Prettier, depcruise grün; 92/92 Tests (48 unit, 44 db); Abdeckung über alle Tests 91 % Zeilen / 75 % Zweige; Pflichtbereiche Mandantentrennung, Idempotenz, Event-Log getestet; `pnpm audit` 0; `security-reviewer` 0 Blocker. **Von Sirat akzeptierte Abweichungen (2026-10-06):** kein Lint (seit AP-014); keine TLS zur DB (vor erstem Betrieb Pflicht); Lösch-Schutz erlaubt lokale DB `fluvo` (Folge: eigene `fluvo_test`); `pnpm test:coverage` misst nur Unit (Folge); `.env.example` von Sirat zu prüfen
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo:ap017`) bestätigt am 2026-10-06; `doc-updater` (Roadmap, entwicklung.md, Skills, K5, offene Fragen) und `code-erklaerer` (Code-Übersicht) beauftragt; Übergabe-Notiz 2026-10-06

## Braucht von Sirat

- ~~Code-Ansage~~ erteilt 2026-10-06; ~~`@vitest/coverage-v8`~~, esbuild-`overrides`, `tenants`-Schnitt freigegeben 2026-10-06
- ~~Abnahme K3 (AP-005) und K5-Ausschnitt (AP-007)~~ erfolgt 2026-10-06

## Ergebnis

**Fertig (geprüft) am 2026-10-06.** Durchlaufzeit: 1 Tag (in Arbeit seit 2026-10-06).

- **Entstanden:** Zod-Schemas `tenant`, `actor`, `order-event`, `event-dispatch` (`packages/schemas/src`); Drizzle-Schema + Migration `0000` mit RLS ENABLE+FORCE, Policies ohne `missing_ok`, exakten Rechten und CHECK `seq` ↔ `order_id` (`packages/db`); `withTenant` (einziger Zugang, UUID-Prüfung) und `appendOrderEvent` (volle Zod-Prüfung, lückenlose `seq` per Advisory-Lock, Idempotenz „wirkungslos", Schlüssel-Missbrauch scheitert laut); Pool mit strenger Umgebungsprüfung; depcruise-Regel `no-direct-pg`; Demo `pnpm demo:ap017`; Test-Schutz `assertLocalTestDatabase`; AP-014-Reste (Abdeckungswerkzeug, esbuild/source-map-js-Overrides, drizzle-kit-Skripte).
- **Geprüft:** 92 Tests grün (48 unit, 44 db), Abdeckung über alle Tests 91 % Zeilen; vier Prüfrunden ohne Vorwissen (insgesamt 12 Prüfläufe: Code, Datenbank, Mandanten, Compliance, Typen), am Ende 0 Blocker / 0 Sollte; Phase 5 mit `security-reviewer` 0 Blocker; von Jarvis jede Phase selbst nachgeprüft.
- **Akzeptierte Abweichungen (Sirat):** siehe Phase 5.
- **Folgen / offene Reste:** FK `order_events.order_id → orders` in AP-019; `orders.acknowledged` als Union in AP-019 (K5-Änderung mit Sirats Ja); Payload je Ereignistyp (AP-019/K6); TLS vor erstem Betrieb; Test-DB `fluvo_test`; `test:coverage` über beide Projekte; Index `event_dispatch(status)` mit dem Verteiler (K6); Migrations-Ledger mit der zweiten Migration.

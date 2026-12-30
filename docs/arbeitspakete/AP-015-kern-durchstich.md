# AP-015 · Kern-Durchstich: Bestellung anlegen, Zustandsmaschine, Event-Log, Mandantentrennung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-09-23 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Vorschlag Jarvis (Durchstich-Spur, ADR 0014, Stufe 1)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — je Scheibe von Sirat angesagt
- **Phase:** —
- **Rang:** 4 — Nutzen: erstes fachliches Software-Inkrement; **Epic**, gebaut in 14 Scheiben
- **Epic:** —
- **In Arbeit seit:** 2026-10-06 · **Fertig am:** 2026-12-30

> **Epic seit 2026-10-06 (ADR 0018).** Dieses AP wird nicht als Ganzes gebaut, sondern in Scheiben mit je eigenem Arbeitszyklus und Vorführung — alle APs mit „Epic: AP-015"; Status und Reihenfolge stehen nur in der [AP-Übersicht](README.md). Die Abnahmekriterien unten bleiben die Gesamtsicht.
>
> **Veraltet gegenüber K3/K5 (Runden 52–55) — maßgeblich sind die Scheiben:** Q26 ist entschieden (Varianten mit `price_cents`, `menu_option_variant_prices` mit Aufpreis je Größe — jetzt bauen, nicht offenhalten); es fehlen `menu_item_variants`, `menu_option_variant_prices` und `variant_name_snapshot`; kein Grundpreis am Artikel, jeder Artikel hat mindestens eine Variante; Zustandsmaschine: `delivered` endet ohne „Abgerechnet", `ended_unpaid` ist ein eigener Endzustand mit eigenem Ereignis, `handed_over` ist ein Ende. Tresen-Kassieren und Tagesabschluss bleiben zurückgestellt; die Übergangs-Mechanik dafür entsteht in AP-022.

## Ziel

Der Kern existiert als Code und ist getestet: `createOrder` nimmt eine kanalneutrale Bestellung (Lieferung/Abholung/Mitnehmen, Vorbestellung, Notiz, Optionen mit Aufpreis) entgegen, prüft gegen Speisekarte, Zone und Öffnungszeit, rechnet die Summe deterministisch in Cent, schreibt die Bestellung im Zustand `received` und ein unveränderliches `order.created`-Ereignis — alles innerhalb eines Tenant-Kontexts mit Row-Level-Security. Die Zustandsmaschine aus K3 (ADR 0015) ist als Übergangstabelle im Code, die Zod-Schemas sind die maßgebliche Form der K5-Tabellen des Ausschnitts. Danach kann das Voice-Modul (Stufe 2) `createOrder` real aufrufen.

## Einordnung

- **Berührt:** [FEST 1] Monolith · [FEST 2] Zustandsmaschine (ADR 0015) · [FEST 3] ein Eingang `createOrder` · [FEST 4] Mandantentrennung doppelt · [FEST 6/7] Event-Log append-only · [FEST 8] Preise deterministisch · [STACK] Drizzle/Zod/Vitest · [OFFEN] Q26 Options-/Varianten-Modell (so bauen, dass Aufpreis je Größe später kommt: `options_snapshot` mit `surcharge_cents`), Q3/Q2 (Storno-Fiskalik — nicht in diesem Paket), Q13 geschlossen durch ADR 0015
- **Business Brain:** keine Geschäftsannahme; Grundlage ist `@Technische Architektur` (bereits im Briefing)
- **Nicht Teil dieses Pakets:** Voice-Adapter, Function Calls, Bon-Druck, PWA, Kundenstamm/Einwilligung (kommt mit FA-02 nach AP-001), Tresen-Kassieren/Abschluss, Onboarding, Betreiber-Monitoring, TSE, Zahlung

## Abnahmekriterien

Tests zuerst (Pflichtbereiche laut `.claude/rules/testing.md`): Zustandsmaschine, Preise/Summen, `createOrder`, Mandantentrennung, Idempotenz, Event-Log.

- [x] Zod-Schemas in `packages/schemas` für den K5-Ausschnitt: `tenants` (mit `timezone`), `menus`/`menu_categories`/`menu_items`/`menu_options`, `delivery_zones`, `opening_hours`/`closures`, `orders`, `order_items` (eingefrorene Texte/Preise, `tax_cents`, `options_snapshot` mit festem Schema), `order_customer_details` (getrennt, Klasse a), `order_events` (`seq`, `idempotency_key`), Status als Literal-Union nach ADR 0015 — keine Doppel-Typen
- [x] Drizzle-Schema + erste Migration in `packages/db` für genau diese Tabellen: jede mit `tenant_id`, RLS-Policy in derselben Migration, zusammengesetzte FKs `(tenant_id, id)`, `unique (tenant_id, order_number)`, partieller Unique auf `idempotency_key`, Rolle `fluvo_app` nur INSERT/SELECT auf `order_events`
- [x] `withTenant(tenantId, fn)` setzt den Tenant per `SET LOCAL` in jeder Transaktion; **Zwei-Tenant-Test** für jede Tabelle des Ausschnitts (A sieht B nicht — gegen echte PostgreSQL als `fluvo_app`)
- [x] `createOrder(input, ctx)` in `packages/core`: kanalneutral; erwartbare Fehler als typisiertes Ergebnis (Artikel nicht verfügbar, außerhalb Liefergebiet, außerhalb Öffnungszeit, unter Mindestbestellwert nach Warenwert); Uhr und Zufall hereingereicht
- [x] Preisrechnung als reine Funktion: Cent-Ganzzahlen, Optionen-Aufpreis, Liefergebühr der Zone, Mindestbestellwert gegen Warenwert ohne Liefergebühr (FA-01 9a), Steuerbetrag je Position, eine Rundungsstelle; Tests mit den Testszenarien aus FA-01 (T1, T9, T10, T13, T14, T16) und FA-05
- [x] Zustandsmaschine als Übergangstabelle nach ADR 0015: erlaubte Übergänge grün, jeder Rückwärts-Übergang rot; Storno-Recht am Merkmal „bezahlt"; Merkmale (quittiert, Vorbestellung, Test) sind keine Zustände
- [x] Idempotenz: zweiter `createOrder` mit demselben `idempotency_key` erzeugt keine zweite Bestellung (FA-01 13a / T‑Szenarien)
- [x] `order_events`: `UPDATE`/`DELETE` als `fluvo_app` schlägt fehl (Test); `seq` lückenlos je Bestellung; Payload ohne Personendaten (Test mit Notiz und Name im Input: beides fehlt im Event)
- [x] Kein Modul-Import in `core`; `pnpm typecheck`, `pnpm test`, `pnpm depcruise` grün
- [x] Skills `fluvo-core-domain` und `fluvo-multi-tenant` an den gebauten Stand angepasst (Phase 6)

## Vorgaben aus AP-014

Beim Bau von AP-014 (2026-09-23) entstandene, an dieses Paket weitergereichte Auflagen. Als Checkliste beim Planen und Prüfen abzuhaken:

- [x] Je Tabelle in **derselben Migration**: `ENABLE` + `FORCE ROW LEVEL SECURITY`, Policy mit `current_setting('app.tenant_id')` **ohne** `missing_ok`, expliziter `GRANT` nur der nötigen Rechte an `fluvo_app` (keine DEFAULT PRIVILEGES); `order_events` nur `SELECT` und `INSERT`.
- [x] `withTenant` als **einziger** DB-Zugang; kein roher Pool-Export aus `packages/db`. Spätere Ausnahmen: ADR 0062, 0069 und 0076.
- [x] Zwei-Tenant-Test Pflicht je Tabelle und je Abfrage; die CI/Prüfkette muss `pnpm test:db` **wirklich aufrufen** (nicht stillschweigend überspringen).
- [x] Fastify-Logger erst mit Redaktion ohne Personendaten aktivieren.
- [x] Abdeckungswerkzeug `@vitest/coverage-v8` einführen (aus AP-014 verschoben) — **nach Rückfrage bei Sirat** (neue Abhängigkeit).
- [x] esbuild-Dev-Lücke (≤0.24.2, moderate, via drizzle-kit) beheben — per pnpm-`overrides` oder drizzle-kit-Update.
- [x] drizzle-kit lädt `.env` **nicht** selbst; die Variablen müssen in der Umgebung liegen (siehe `docs/entwicklung.md`, Abschnitt 4).
- Optional, nicht gemacht: `REVOKE CONNECT` für `PUBLIC` auf den DBs `postgres` und `template_postgis`.
- Optional, nicht gemacht: Migrator-Test um `rolcreatedb` ergänzen; Positivtest „`fluvo_app` darf `spatial_ref_sys` lesen".
- Hinweis: `spatial_ref_sys` gehört `postgres`; eigene SRIDs einzutragen bräuchte den Superuser.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | planner | Zerlegung in PR-Größe: Schemas → DB/RLS → Preisrechnung → Zustandsmaschine → `createOrder` |
| 2 | architect (kurz) | Abgleich Schemas ↔ K5/ADR 0015/0016 vor dem ersten Test |
| 3 | tdd-guide + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst, rot aus dem richtigen Grund |
| 4 | Umsetzung (Jarvis steuert) | nur so viel Code, dass die Tests grün werden |
| 5 | code-reviewer + database-reviewer + tenant-isolation-guard | Prüfen ohne Vorwissen |
| 6 | security-reviewer, compliance-guard | Verifizieren: Rollen, keine Personendaten in Events/Logs |
| 7 | doc-updater | Skills, Roadmap, K5/K6 („Schema ist maßgeblich") |

## Schritte

Reihenfolge: Schemas (1 PR) → DB-Schema, Migration, Rollen, RLS, `withTenant`, Zwei-Tenant-Tests (1–2 PRs) → Preisrechnung (1 PR) → Zustandsmaschine (1 PR) → `createOrder` + Event-Log + Idempotenz (1–2 PRs).

## Arbeitszyklus

Lief je Scheibe im Scheiben-Paket.

## Braucht von Sirat

- Brutto-Preise mit `tax_cents` je Position bestätigen lassen (K5 [VORSCHLAG], Steuerberaterin S1). Gebaut ist es so; sagt sie Netto, wird es eine eigene Migration.

## Ergebnis

Alle 14 Scheiben sind `fertig (geprüft)` und einzeln von Sirat bestätigt (2026-10-06 bis 2026-10-19): AP-017 bis AP-024, AP-026, AP-027, AP-029, AP-030, AP-032 und AP-040. Die Kriterien oben sind am 2026-12-30 gegen Code und Tests gehalten; die volle Kette auf GitHub ist auf `42d0c365` grün.

Reste: die zwei optionalen Punkte aus AP-014 und die Bestätigung der Steuerberaterin (S1). In AP-027 sind sieben Kriterien nie einzeln abgehakt worden, obwohl das Paket abgenommen ist.

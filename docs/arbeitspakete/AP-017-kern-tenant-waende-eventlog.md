# AP-017 · Scheibe 1: Mandanten-Wände und unveränderliches Event-Log

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.1 — Notwendigkeit: Fundament jeder weiteren Scheibe (RLS, `withTenant`, GoBD-Kette)
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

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

- [ ] `withTenant(tenantId, fn)` ist der einzige DB-Zugang (kein roher Pool-Export aus `packages/db`) und setzt `SET LOCAL app.tenant_id` je Transaktion
- [ ] Tabellen `tenants`, `order_events` (`seq`, `idempotency_key`, `actor` als reine ID, `payload`), `event_dispatch` — je `tenant_id`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, Policy über `current_setting('app.tenant_id')` ohne `missing_ok`, `GRANT` in derselben Migration
- [ ] `fluvo_app` hat auf `order_events` nur `INSERT`/`SELECT`; `UPDATE`/`DELETE` scheitert (Test war rot); Dispatch-Zustand liegt in `event_dispatch`
- [ ] Zwei-Tenant-Test je Tabelle gegen echte PostgreSQL als `fluvo_app`; `seq` je Bestellung lückenlos
- [ ] Vorgaben aus AP-014 erledigt: esbuild-Dev-Lücke behoben, drizzle-kit bekommt Umgebungsvariablen, Abdeckungswerkzeug nach Sirats Freigabe

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: Zwei-Tenant-Isolation je Tabelle (Muster FA-01-T20 / FA-05-T14), Append-only-Test, `seq`-Lückenlosigkeit, kein Zugriff ohne gesetzten Tenant |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage; Freigabe der neuen Abhängigkeit `@vitest/coverage-v8` (Abdeckung messen) (angefragt 2026-10-06)
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

—

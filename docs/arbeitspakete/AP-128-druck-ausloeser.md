# AP-128 · Druckaufträge beim Anlegen von Hand (Druck-Modul S4)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** —
- **Rang:** 2.935 — Notwendigkeit: verbindet Bestellung und Drucker
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** 2026-11-19

## Ziel

> Als Annahme will ich bei einer von Hand angelegten Bestellung genau die vorgesehenen Exemplare in der Warteschlange.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [x] Handler auf `order.created` mit Quittierung: Lieferung zwei Aufträge, sonst einer; doppelte Zustellung ohne zweiten Auftrag; KI-Bestellung ohne Quittierung ohne Auftrag — `printing-order-created.db.test.ts`
- [x] Zwei-Tenant-Test, `pnpm demo` zeigt die Aufträge — `printing-order-created-tenant-isolation.db.test.ts`, `demo-dispatch.ts`
- [x] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker — siehe Phase 4 und 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | code-reviewer, tenant-isolation-guard, silent-failure-hunter, compliance-guard | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan `planner` 2026-11-12, Code freigegeben von Sirat ohne Ansage je Paket
- [x] 2 · Testen zuerst — 14 Tests (Einheit und Datenbank, zwei Tenants), zuerst rot (PR #138)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; gemergt mit PR #138
- [x] 4 · Prüfen — `tenant-isolation-guard` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` grün lokal und in der CI, `pnpm demo` Abschnitt 29 (PR #138)
- [x] 6 · Vorführen und Sichern — Vorführung mit dem echten Bon am Drucker von Sirat bestätigt (2026-11-19); gemergt #138

## Braucht von Sirat

—

## Ergebnis

—

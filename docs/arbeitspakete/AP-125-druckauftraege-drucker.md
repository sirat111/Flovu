# AP-125 · Druckaufträge und Drucker als Gerät (Druck-Modul S2)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** —
- **Rang:** 2.932 — Notwendigkeit: ohne Warteschlange und Drucker kein Bon
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** 2026-11-19

## Ziel

> Als Inhaber will ich einen Drucker meinem Restaurant zuordnen, damit Druckaufträge ein Ziel haben.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [x] Tabelle `print_jobs` ohne Personendaten, Eindeutigkeit nach ADR 0056 Punkt 6 (Idempotenz-Schlüssel, höchstens ein offener Auftrag je Exemplar) — `print-jobs.db.test.ts`
- [x] Drucker anlegen: Token einmal sichtbar, nur als Hash; eigener Lookup, der nur Drucker findet; Drucker-Token kann sich nicht anmelden — `register-printer.db.test.ts`, `resolve-printer-by-credentials.db.test.ts`
- [x] Zwei-Tenant-Tests, RLS und Grants — `print-jobs-tenant-isolation.db.test.ts`, `grants-matrix.db.test.ts`
- [x] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker — siehe Phase 4 und 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | database-reviewer, type-design-analyzer, tenant-isolation-guard, security-reviewer | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan `planner` 2026-11-12, Code freigegeben von Sirat ohne Ansage je Paket
- [x] 2 · Testen zuerst — Tests mit PR #134 geschrieben; „rot zuerst“ ist im PR nicht belegt
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; gemergt mit PR #134
- [x] 4 · Prüfen — `database-reviewer`, `security-reviewer` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` grün lokal und in der CI (PR #134)
- [x] 6 · Vorführen und Sichern — Vorführung mit dem echten Bon am Drucker von Sirat bestätigt (2026-11-19); gemergt #134

## Braucht von Sirat

—

## Ergebnis

—

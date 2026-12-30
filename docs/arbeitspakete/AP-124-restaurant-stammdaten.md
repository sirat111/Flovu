# AP-124 · Restaurant-Adresse und -Telefon als Stammdaten (Druck-Modul E10)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** —
- **Rang:** 2.931 — Notwendigkeit: Fuß des Bons (R4, E10); klein, vor dem Bon-Layout
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** 2026-11-19

## Ziel

> Als Inhaber will ich Adresse und Telefon meines Restaurants hinterlegen, damit sie unten auf jedem Bon stehen.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [x] Spalten für Adresse und Telefon an `tenants` (neue Migration), Zod-Schema, Lese- und Schreibweg im Inhaber-Profil — Migration 0036, `tenant-contact.ts`, `owner-tenant-profile.ts`
- [x] Zwei-Tenant-Test der Route; Pflichtfelder geprüft — `owner-tenant-profile-routes.db.test.ts`
- [x] Bon-Layout kann die Daten lesen — `receipt-layout.test.ts`
- [x] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker — siehe Phase 4 und 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | database-reviewer, type-design-analyzer, tenant-isolation-guard | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan `planner` 2026-11-12, Code freigegeben von Sirat ohne Ansage je Paket
- [x] 2 · Testen zuerst — Tests mit PR #133 geschrieben; „rot zuerst“ ist im PR nicht belegt
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; gemergt mit PR #133
- [x] 4 · Prüfen — `database-reviewer`, `tenant-isolation-guard` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` grün lokal und in der CI (PR #133)
- [x] 6 · Vorführen und Sichern — Vorführung mit dem echten Bon am Drucker von Sirat bestätigt (2026-11-19); gemergt #133

## Braucht von Sirat

—

## Ergebnis

—

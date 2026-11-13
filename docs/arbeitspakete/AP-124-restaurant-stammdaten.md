# AP-124 · Restaurant-Adresse und -Telefon als Stammdaten (Druck-Modul E10)

- **Status:** in Arbeit
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-11-12
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** Testen zuerst
- **Rang:** 2.931 — Notwendigkeit: Fuß des Bons (R4, E10); klein, vor dem Bon-Layout
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** —

## Ziel

> Als Inhaber will ich Adresse und Telefon meines Restaurants hinterlegen, damit sie unten auf jedem Bon stehen.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [ ] Spalten für Adresse und Telefon an `tenants` (neue Migration), Zod-Schema, Lese- und Schreibweg im Inhaber-Profil
- [ ] Zwei-Tenant-Test der Route; Pflichtfelder geprüft
- [ ] Bon-Layout kann die Daten lesen
- [ ] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | database-reviewer, type-design-analyzer, tenant-isolation-guard | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan `planner` 2026-11-12, Code freigegeben von Sirat ohne Ansage je Paket
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Vorführung gesammelt mit dem ersten echten Bon (AP-129)

## Braucht von Sirat

—

## Ergebnis

—

# AP-128 · Druckaufträge beim Anlegen von Hand (Druck-Modul S4)

- **Status:** freigegeben
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-11-12
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** Planen
- **Rang:** 2.935 — Notwendigkeit: verbindet Bestellung und Drucker
- **Epic:** AP-087
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme will ich bei einer von Hand angelegten Bestellung genau die vorgesehenen Exemplare in der Warteschlange.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [ ] Handler auf `order.created` mit Quittierung: Lieferung zwei Aufträge, sonst einer; doppelte Zustellung ohne zweiten Auftrag; KI-Bestellung ohne Quittierung ohne Auftrag
- [ ] Zwei-Tenant-Test, `pnpm demo` zeigt die Aufträge
- [ ] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | code-reviewer, tenant-isolation-guard, silent-failure-hunter, compliance-guard | Prüfung ohne Vorwissen |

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

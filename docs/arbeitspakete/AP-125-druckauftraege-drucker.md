# AP-125 · Druckaufträge und Drucker als Gerät (Druck-Modul S2)

- **Status:** freigegeben
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-11-12
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** Planen
- **Rang:** 2.932 — Notwendigkeit: ohne Warteschlange und Drucker kein Bon
- **Epic:** AP-087
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich einen Drucker meinem Restaurant zuordnen, damit Druckaufträge ein Ziel haben.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [ ] Tabelle `print_jobs` ohne Personendaten, Eindeutigkeit nach ADR 0056 Punkt 6 (Idempotenz-Schlüssel, höchstens ein offener Auftrag je Exemplar)
- [ ] Drucker anlegen: Token einmal sichtbar, nur als Hash; eigener Lookup, der nur Drucker findet; Drucker-Token kann sich nicht anmelden
- [ ] Zwei-Tenant-Tests, RLS und Grants
- [ ] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | database-reviewer, type-design-analyzer, tenant-isolation-guard, security-reviewer | Prüfung ohne Vorwissen |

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

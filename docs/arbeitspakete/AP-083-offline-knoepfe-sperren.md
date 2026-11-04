# AP-083 · Übersicht: Knöpfe bei Internetausfall sperren

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-03
- **Herkunft:** Systematischer Abgleich mit dem Prototyp (2026-11-03), Vorschlag Jarvis
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060, Bau nach Planfreigabe)
- **Phase:** —
- **Rang:** 2.891 — Risiko: mitten im Ausfall kommt eine verwirrende Meldung statt einer klaren Anweisung
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich bei Internetausfall sofort sehen, dass Statuswechsel gerade nicht gehen und was ich stattdessen tue, damit ich nicht rätsle, ob eine Änderung angekommen ist.

Im Prototyp sind „Geliefert“, „Quittieren“ und „Stornieren“ offline gesperrt, mit dem Grund „Offline: auf dem Bon abhaken und nach der Rückkehr hier nachtragen“. In der App geht laut Quelltext die Rückfrage auf, danach kommt „Keine Verbindung. Unklar, ob die Änderung angekommen ist“; am Gerät bestätigen.

**Vorführung:** Flugmodus an: Knöpfe gesperrt mit Grund. Flugmodus aus: wieder bedienbar.

## Einordnung

- **Berührt:** [STACK] ADR 0013, ADR 0045 · Fundstellen: Prototyp `shared/data.js`, App `orders/OrdersView.tsx`, `orders/OrderColumns.tsx`, `orders/OrderDetailSheet.tsx`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Offline-Warteschlange (ADR 0013)

## Abnahmekriterien

- [ ] Offline und gestört sind Statuswechsel, Quittieren und Stornieren in Liste, Jetzt-Leiste und Blatt gesperrt, der Grund steht da und wird angesagt.
- [ ] Nach der Rückkehr sind sie wieder bedienbar; eine schon offene Rückfrage geht nicht ins Leere.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility` | Bausteine, Barrierefreiheit |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-11-03: Ansage.

## Ergebnis

—

# AP-083 · Übersicht: Knöpfe bei Internetausfall sperren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Systematischer Abgleich mit dem Prototyp (2026-11-03), Vorschlag Jarvis
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-03: nach E-f ohne weitere Freigabe bauen, committen, PR
- **Phase:** 6 abgeschlossen · PR #62 in `main`
- **Rang:** 2.891 — Risiko: mitten im Ausfall kommt eine verwirrende Meldung statt einer klaren Anweisung
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-03 · **Fertig am:** 2026-11-04

## Ziel

> Als Annahme-Kraft will ich bei Internetausfall sofort sehen, dass Statuswechsel gerade nicht gehen und was ich stattdessen tue, damit ich nicht rätsle, ob eine Änderung angekommen ist.

Im Prototyp sind „Geliefert“, „Quittieren“ und „Stornieren“ offline gesperrt, mit dem Grund „Offline: auf dem Bon abhaken und nach der Rückkehr hier nachtragen“. In der App geht laut Quelltext die Rückfrage auf, danach kommt „Keine Verbindung. Unklar, ob die Änderung angekommen ist“; am Gerät bestätigen.

**Vorführung:** Flugmodus an: Knöpfe gesperrt mit Grund. Flugmodus aus: wieder bedienbar.

## Einordnung

- **Berührt:** [STACK] ADR 0013, ADR 0045 · Fundstellen: Prototyp `shared/data.js`, App `orders/OrdersView.tsx`, `orders/OrderColumns.tsx`, `orders/OrderDetailSheet.tsx`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Offline-Warteschlange (ADR 0013)

## Abnahmekriterien

- [x] Offline und gestört sind Statuswechsel, Quittieren und Stornieren in Liste, Jetzt-Leiste und Blatt gesperrt, der Grund steht da und wird angesagt. — `OrdersView.outage.test.tsx` (offline und gestört), `e2e/offline-knoepfe.spec.ts`
- [x] Nach der Rückkehr sind sie wieder bedienbar; eine schon offene Rückfrage geht nicht ins Leere. — `e2e/offline-knoepfe.spec.ts`
- [x] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt. — Fotovergleich der Übersicht, Übergabe 2026-11-04; anderer Wortlaut in Phase 3 benannt
- [x] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt. — siehe Phase 5 und 6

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

- [x] 1 · Planen — Verhalten von Jarvis festgelegt; Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen
- [x] 2 · Testen zuerst — Unit 44 von 97 rot (`aria-disabled` und Grund fehlen), e2e 12 von 13 rot; Nacharbeit 50 Unit und 11 e2e rot
- [x] 3 · Bauen — Tests grün. Sperre aus dem Verbindungszustand; Wortlaut „auf Papier festhalten“ statt „auf dem Bon abhaken“, weil noch kein Bon gedruckt wird; eigener Text bei gestörtem Server (ADR 0045)
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter` ohne Vorwissen, Blocker: keine. Muss behoben: Sperr-Toast verschwindet bei der Rückkehr; Sperr-Grund wird im offenen Blatt angesagt (`BlockedSaidRegion`). Sollte übernommen: kein Toast bei offenem Blatt, kurze Beschreibung je Knopf, „Erneut versuchen“ offline ausgeblendet, „Bitte warten“ bei „Abbrechen“
- [x] 5 · Verifizieren — `pnpm check` grün (4216 Unit/Web, 1423 DB), `pnpm test:e2e` grün, `pnpm audit --prod` ohne Funde, `security-reviewer` ohne Blocker und Muss; Abdeckung nur Unit-Projekt, kein Maß für diese Scheibe; keine Pflicht-Testbereiche berührt
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am 2026-11-04 am Tablet gemacht und ist einverstanden

## Braucht von Sirat

Ansage liegt vor (2026-11-03). Vorführung gesammelt mit den anderen Abgleich-Paketen.

## Ergebnis

Stand 2026-11-03: gebaut und verifiziert; vorgeführt am 2026-11-04.

**Offen, Folgepunkte:**

- Blatt auf „Heute“ zeigt offline weiter „Erneut versuchen“; es kennt die Verbindung nicht (bei AP-082 mitnehmen).
- ADR 0013 nennt „laufende Bestellungen bleiben abrufbar“; ein noch nicht geladenes Detailblatt zeigt offline nur „Keine Verbindung.“ Das war schon so. Frage für den Gerätedurchgang.
- `checking` sperrt nicht: Im WLAN ohne Internet geht der erste Tipp noch hinaus und bekommt die bestehende Meldung.
- Am Gerät: Lesen zwei Ansagen nacheinander, Lesbarkeit gesperrter Knöpfe im Sonnenlicht, Überdeckung durch den Toast in der Liste.

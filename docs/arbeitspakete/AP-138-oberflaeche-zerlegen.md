# AP-138 · Große Oberflächen-Dateien zerlegen

- **Status:** freigegeben (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Entscheidung 2026-11-13 zum Qualitätsaudit AP-130, Workstream WS-11, Befunde I1-01 und I2-01)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans), Entscheidung am 2026-11-13
- **Phase:** Planen
- **Rang:** 3.7 — Notwendigkeit: wenige Komponenten mit über 1000 Zeilen sind die meistgeänderten Dateien; jede Änderung dort ist teuer
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Gründer will ich, dass die größten Oberflächen-Dateien in überschaubare Teile zerlegt sind, damit Änderungen an Bestellaufnahme, Anmeldung und Inhaber-Bereich schneller und sicherer werden.

**Vorführung:** Je Scheibe: Die Seite verhält sich wie vorher (alle vorhandenen Tests unverändert grün), die Größenwerte in `tools/lint-limits/frozen-limits.mjs` sinken.

## Einordnung

- **Berührt:** Design-System „Fokus“ (ADR 0032) unberührt · Größenbremse aus AP-131
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Verhaltensänderungen, neue gemeinsame Bausteine der Oberfläche (WS-12)

## Abnahmekriterien

- [ ] Scheiben vom `planner` geschnitten: `NewOrderPage.tsx`, `App.tsx`, `OwnerShell.tsx`, `AmendPage.tsx`
- [ ] Keine Funktion in `apps/web-staff/src` über 800 Zeilen; `DraftPage` unter 600
- [ ] Kein Test wurde geändert, um grün zu bleiben
- [ ] Eingefrorene Größenwerte nach jeder Scheibe nach unten angepasst

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Scheiben schneiden |
| 2 | Umsetzer-Agent je Scheibe | verhaltensgleich herauslösen |
| 3 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |

## Schritte

1. Scheiben planen.
2. Je Scheibe: herauslösen, prüfen, verifizieren, vorführen.

## Arbeitszyklus

- [x] 1 · Planen — Entscheidung Sirat 2026-11-13; Wellen ohne Einzelfreigabe angesagt am 2026-11-12
- [ ] 2 · Testen zuerst —
- [ ] 3 · Bauen —
- [ ] 4 · Prüfen —
- [ ] 5 · Verifizieren —
- [ ] 6 · Vorführen und Sichern —

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

—

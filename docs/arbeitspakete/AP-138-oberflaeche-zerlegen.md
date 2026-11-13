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

- [x] Scheiben vom `planner` geschnitten: `NewOrderPage.tsx`, `App.tsx`, `OwnerShell.tsx`, `AmendPage.tsx`
- [ ] Keine Funktion in `apps/web-staff/src` über 800 Zeilen; `DraftPage` unter 600
- [ ] Kein Test wurde geändert, um grün zu bleiben
- [ ] Eingefrorene Größenwerte nach jeder Scheibe nach unten angepasst

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Scheiben schneiden |
| 2 | Umsetzer-Agent je Scheibe | verhaltensgleich herauslösen |
| 3 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |

## Scheiben

Geschnitten vom `planner` am 2026-11-13. Vier Spuren mit getrennten Dateien dürfen nebeneinander laufen; innerhalb einer Spur strikt nacheinander, weil jede Scheibe dieselbe große Datei bearbeitet. Die Zielwerte sind grobe Erwartungen; verbindlich ist, dass die Werte in `tools/lint-limits/frozen-limits.mjs` nach jeder Scheibe sinken und kein neuer Eintrag über den allgemeinen Grenzen liegt.

| Scheibe | Spur | Inhalt | Zielwert der Datei (Zeilen / Komplexität) | Status |
|---|---|---|---|---|
| S1 | App | Anmelde-Übergänge aus dem `reducer` in `signin-reducer.ts` | `App.tsx` Komplexität 97 → 80 (die Funktion selbst 97 → 57) | gemergt, Vorführung offen ([AP-139](AP-139-app-anmelde-reducer.md)) |
| S2 | Inhaber | `sendPlan` aus `OwnerShell.tsx` in einen eigenen Hook | 1395 → etwa 1200 / 94 → etwa 75 | in Arbeit ([AP-140](AP-140-inhaber-plan-senden.md)) |
| S3 | Inhaber | Kategorie- und Größen-Befehle herauslösen | → etwa 1030 / etwa 60 | offen |
| S4 | Inhaber | Laden von Karte und Pflegedaten herauslösen | → unter 800 / etwa 45 | offen |
| S5 | Neue Bestellung | Fokus-Steuerung der `DraftPage` in einen Hook | 1545 → etwa 1400 / 177 → etwa 155 | offen |
| S6 | Neue Bestellung | Ansagen für Vorleser herauslösen | → etwa 1260 / etwa 130 | offen |
| S7 | Neue Bestellung | Suche und Artikelbereich als eigener Teil | → etwa 1100 / etwa 100 | offen |
| S8 | Neue Bestellung | Anlegen, Senden und Sperrgründe herauslösen | → unter 600 / etwa 50 | offen |
| S9 | Ändern | `AmendEditor` entlasten; vorher Tests für das heutige Verhalten der Seite ergänzen | 963 → unter 800 / 94 → etwa 60 | in Arbeit ([AP-142](AP-142-aendern-entlasten.md)) |
| S10 | App | Bildschirme aus `renderScreen` als eigene Komponenten | 1198 → unter 800 / etwa 45 | in Arbeit ([AP-141](AP-141-app-bildschirme.md)) |

**Abbruch je Scheibe:** Ein vorher grüner Test lässt sich nur durch Ändern des Tests grün machen; der Zielwert sinkt nicht; die Scheibe wächst über etwa 300 geänderte Zeilen; die Prüfung findet eine echte Änderung an Verhalten, Fokus oder Ansage. Dann zurückrollen und die Naht neu wählen.

**Nicht Teil:** `Shell.tsx` und `OrdersView.tsx` (unter 800 Zeilen; die hohe Komplexität von `OrdersView` wäre ein eigenes Paket), gemeinsame Bausteine für „Neue Bestellung“ und „Ändern“.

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

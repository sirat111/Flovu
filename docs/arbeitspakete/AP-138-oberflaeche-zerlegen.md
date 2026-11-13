# AP-138 · Große Oberflächen-Dateien zerlegen

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Entscheidung 2026-11-13 zum Qualitätsaudit AP-130, Workstream WS-11, Befunde I1-01 und I2-01)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans), Entscheidung am 2026-11-13
- **Phase:** Sichern
- **Rang:** 3.7 — Notwendigkeit: wenige Komponenten mit über 1000 Zeilen sind die meistgeänderten Dateien; jede Änderung dort ist teuer
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Gründer will ich, dass die größten Oberflächen-Dateien in überschaubare Teile zerlegt sind, damit Änderungen an Bestellaufnahme, Anmeldung und Inhaber-Bereich schneller und sicherer werden.

**Vorführung:** Je Scheibe: Die Seite verhält sich wie vorher (alle vorhandenen Tests unverändert grün), die Größenwerte in `tools/lint-limits/frozen-limits.mjs` sinken.

## Einordnung

- **Berührt:** Design-System „Fokus“ (ADR 0032) unberührt · Größenbremse aus AP-131
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Verhaltensänderungen, neue gemeinsame Bausteine der Oberfläche (WS-12)

## Abnahmekriterien

- [x] Scheiben vom `planner` geschnitten: `NewOrderPage.tsx`, `App.tsx`, `OwnerShell.tsx`, `AmendPage.tsx`
- [ ] Keine Funktion in `apps/web-staff/src` über 800 Zeilen; `DraftPage` unter 600 — für die vier Dateien des Epics erreicht; `owner/ChoicesSection.tsx` liegt mit 903 Zeilen noch darüber und war nicht geschnitten
- [x] Kein Test wurde geändert, um grün zu bleiben
- [x] Eingefrorene Größenwerte nach jeder Scheibe nach unten angepasst

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Scheiben schneiden |
| 2 | Umsetzer-Agent je Scheibe | verhaltensgleich herauslösen |
| 3 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |

## Scheiben

Geschnitten vom `planner` am 2026-11-13. Vier Spuren mit getrennten Dateien dürfen nebeneinander laufen; innerhalb einer Spur strikt nacheinander, weil jede Scheibe dieselbe große Datei bearbeitet. Die Zielwerte sind grobe Erwartungen; verbindlich ist, dass die Werte in `tools/lint-limits/frozen-limits.mjs` nach jeder Scheibe sinken und kein neuer Eintrag über den allgemeinen Grenzen liegt.

| Scheibe | Spur | Inhalt | Wert der Datei (Zeilen der längsten Funktion / Komplexität, erreicht) | Status |
|---|---|---|---|---|
| S1 | App | Anmelde-Übergänge aus dem `reducer` in `signin-reducer.ts` | `App.tsx` Komplexität 97 → 80 (die Funktion selbst 97 → 57) | gemergt, Vorführung offen ([AP-139](AP-139-app-anmelde-reducer.md)) |
| S2 | Inhaber | `sendPlan` aus `OwnerShell.tsx` in einen eigenen Hook | 1395 → 1193 / 94 bleibt | gemergt, Vorführung offen ([AP-140](AP-140-inhaber-plan-senden.md)) |
| S3 | Inhaber | Kategorie- und Größen-Befehle herauslösen | 1193 → 1025 / 94 → 87 | gemergt, Vorführung offen ([AP-143](AP-143-inhaber-pflege-befehle.md)) |
| S4 | Inhaber | Laden von Karte und Pflegedaten herauslösen | 1025 → 796 / 87 → 64 | gemergt, Vorführung offen ([AP-145](AP-145-inhaber-laden.md)) |
| S5 | Neue Bestellung | Fokus-Steuerung der `DraftPage` in einen Hook | 1545 → 1412 / 177 → 176 | gemergt, Vorführung offen ([AP-144](AP-144-neue-bestellung-fokus.md)) |
| S6 | Neue Bestellung | Ansagen für Vorleser und geschlossene Darstellungs-Abschnitte herauslösen, Reste aus S5 | 1412 → 1155 / 176 → 124 | gemergt, Vorführung offen ([AP-146](AP-146-neue-bestellung-ansagen.md)) |
| S7 | Neue Bestellung | Suche und Artikelbereich als eigener Teil | 1155 → 955 / 124 → 116 | gemergt, Vorführung offen ([AP-147](AP-147-neue-bestellung-artikel.md)) |
| S8 | Neue Bestellung | Anlegen, Senden und Sperrgründe herauslösen | 955 → 595 / 116 → 51 | gemergt, Vorführung offen ([AP-148](AP-148-neue-bestellung-anlegen.md)) |
| S9 | Ändern | `AmendEditor` entlasten; vorher Tests für das heutige Verhalten der Seite ergänzen | 963 → 717 / 94 → 66 | gemergt, Vorführung offen ([AP-142](AP-142-aendern-entlasten.md)) |
| S10 | App | Bildschirme aus `renderScreen` als eigene Komponenten | 1198 → 791 / 80 bleibt | gemergt, Vorführung offen ([AP-141](AP-141-app-bildschirme.md)) |

**Stand 2026-11-13:** Alle zehn Scheiben gemergt. Längste Funktion je Datei (Komplexität): `App.tsx` 791 (80), `AmendPage.tsx` 717 (66), `OwnerShell.tsx` 796 (64), `NewOrderPage.tsx` 595 (51); alle Zeilenziele der vier Dateien erreicht. Offen: Vorführung mit Sirat für alle Scheiben; ob die Komplexität der App-Hülle (80) eine Folgescheibe bekommt; `owner/ChoicesSection.tsx` (903 Zeilen) liegt außerhalb des Schnitts noch über 800.

**Abbruch je Scheibe:** Ein vorher grüner Test lässt sich nur durch Ändern des Tests grün machen; der Zielwert sinkt nicht; die Scheibe wächst über etwa 300 geänderte Zeilen; die Prüfung findet eine echte Änderung an Verhalten, Fokus oder Ansage. Dann zurückrollen und die Naht neu wählen.

**Nicht Teil:** `Shell.tsx` und `OrdersView.tsx` (unter 800 Zeilen; die hohe Komplexität von `OrdersView` wäre ein eigenes Paket), gemeinsame Bausteine für „Neue Bestellung“ und „Ändern“.

## Schritte

1. Scheiben planen.
2. Je Scheibe: herauslösen, prüfen, verifizieren, vorführen.

## Arbeitszyklus

- [x] 1 · Planen — Entscheidung Sirat 2026-11-13; Wellen ohne Einzelfreigabe angesagt am 2026-11-12
- [x] 2 · Testen zuerst — je Scheibe neue Tests für das heutige Verhalten (AP-139 … AP-148)
- [x] 3 · Bauen — alle zehn Scheiben herausgelöst, bestehende Tests unverändert grün
- [x] 4 · Prüfen — je Scheibe unabhängige Prüfung ohne Vorwissen, keine Verhaltensänderung
- [x] 5 · Verifizieren — je Scheibe `pnpm check` in der CI des Pull Requests grün
- [ ] 6 · Vorführen und Sichern — alle Scheiben gemergt, Vorführung mit Sirat steht aus

## Braucht von Sirat

- Vorführung bestätigen (alle Scheiben).
- Entscheiden, ob die Komplexität der App-Hülle (80) und `owner/ChoicesSection.tsx` (903 Zeilen) eigene Folgescheiben bekommen.

## Ergebnis

Stand 2026-11-13, alle Scheiben gemergt, Vorführung steht aus; Werte und Offenes im Stand unter „Scheiben“.

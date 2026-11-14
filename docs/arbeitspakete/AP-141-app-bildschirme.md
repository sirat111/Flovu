# AP-141 · App-Hülle: Bildschirme als eigene Komponenten

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.73 — Notwendigkeit: bringt die längste Funktion der App-Hülle unter 800 Zeilen
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Gründer will ich, dass die Bildschirme der App-Hülle (Laden, Fehler, Anmelden) eigene Komponenten sind, damit die Hülle nur noch auswählt und verdrahtet.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** sichtbare Texte, Verhalten, gemeinsame Bausteine mit anderen Seiten

## Abnahmekriterien

- [x] Die Bildschirm-Zweige aus `renderScreen` in `apps/web-staff/src/App.tsx` sind eigene Komponenten (unter `apps/web-staff/src/screens/`)
- [x] Die längste Funktion in `App.tsx` liegt unter 800 Zeilen (1198 → 791)
- [x] Kein bestehender Test wurde geändert
- [x] Prüfkette grün (CI des Pull Requests)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent | heutiges Verhalten mit Tests festhalten, dann herauslösen |
| 2 | `code-reviewer`, `react-reviewer` | Prüfung ohne Vorwissen |
| 3 | Jarvis | Prüfkette, Pull Request |

## Schritte

1. Vorhandene Tests grün laufen lassen; wo Verhalten ungetestet ist, zuerst einen Test dafür.
2. Herauslösen, Größenwerte neu messen.
3. Prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Scheibenplan im Epic AP-138; Sirat: „jetzt als Epic“ (2026-11-13)
- [x] 2 · Testen zuerst — 14 neue Tests zu Fokuszielen und erhaltenen Feldern, zuerst am alten Code grün
- [x] 3 · Bauen — Bildschirme nach `apps/web-staff/src/screens/`; bestehende Tests unverändert grün
- [x] 4 · Prüfen — zwei unabhängige Prüfungen (React, Barrierefreiheit): keine bleibende Verhaltensänderung, keine Blocker
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** Bildschirm-Komponenten unter `apps/web-staff/src/screens/`.
- **Größe:** längste Funktion von `App.tsx` 1198 → 791 Zeilen; die Komplexität bleibt bei 80, das geschätzte Ziel „etwa 45“ wurde nicht erreicht.
- **Offen:** Komplexität der App-Hülle; ein Weg wäre, den Fokus-Schlüssel als reine Funktion herauszulösen (mögliche Folgescheibe).

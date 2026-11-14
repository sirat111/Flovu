# AP-145 · Inhaber-Bereich: Laden und Liste der Karte herauslösen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S4)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.77 — Notwendigkeit: bringt die längste Funktion des Inhaber-Bereichs unter 800 Zeilen
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Gründer will ich, dass Laden und Darstellung der Karte im Inhaber-Bereich in eigenen, einzeln prüfbaren Teilen liegen, damit die Seite nur noch verdrahtet und Änderungen an der Kartenpflege klein bleiben.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** sichtbare Texte, Verhalten, gemeinsame Bausteine mit anderen Seiten

## Abnahmekriterien

- [x] Laden von Karte und Pflegedaten liegt außerhalb von `apps/web-staff/src/owner/OwnerShell.tsx`; Kopf, Suche, Artikelzeilen und Blatt-Kette sind zustandslose Komponenten
- [x] Die längste Funktion in `OwnerShell.tsx` liegt unter 800 Zeilen (1025 → 796, Komplexität 87 → 64)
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
- [x] 2 · Testen zuerst — 18 neue Tests für Laden und Liste
- [x] 3 · Bauen — herausgelöst nach `use-owner-load.ts` (zwei Hooks), `MenuHead.tsx`, `MenuSearchPanel.tsx`, `MenuLanes.tsx`, `ItemSheets.tsx`; bestehende Tests unverändert grün
- [x] 4 · Prüfen — unabhängige Prüfung ohne Vorwissen: keine Verhaltensänderung; ein Cast im Test behoben; 31 Ende-zu-Ende-Tests des Inhaber-Bereichs grün
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** unter `apps/web-staff/src/owner/` der Lade-Teil `use-owner-load.ts` (zwei Hooks) und die zustandslosen Komponenten `MenuHead.tsx` (Titel, Kopfknöpfe), `MenuSearchPanel.tsx` (Suche, Filter), `MenuLanes.tsx` (Artikelzeilen), `ItemSheets.tsx` (Blatt-Kette); 18 neue Tests.
- **Größe:** längste Funktion von `OwnerShell.tsx` 1025 → 796 Zeilen, Komplexität 87 → 64.
- **Offen:** drei vermeidbare Ausnahmen von der Lint-Regel für Effekt-Abhängigkeiten; einige neue Listentests prüfen Klassen und Struktur und können nach dem Epic gelockert werden.

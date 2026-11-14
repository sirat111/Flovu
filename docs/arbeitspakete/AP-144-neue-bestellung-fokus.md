# AP-144 · Neue Bestellung: Fokus-Steuerung herauslösen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S5)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.76 — Notwendigkeit: erster Schnitt in der größten Datei der Oberfläche
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Annahme-Kraft will ich, dass die Fokus-Steuerung der Seite „Neue Bestellung“ in eigenen, einzeln prüfbaren Teilen liegt, damit Änderungen an der Tastaturführung nicht mehr die ganze Seite berühren.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Ansagen für Vorleser (Scheibe S6), sichtbare Texte, Verhalten

## Abnahmekriterien

- [x] Die Fokus-Steuerung liegt außerhalb von `apps/web-staff/src/new-order/NewOrderPage.tsx`
- [x] Die Größenwerte von `NewOrderPage.tsx` sind gesunken (längste Funktion 1545 → 1412, Komplexität 177 → 176)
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
- [x] 2 · Testen zuerst — 9 neue Tests für die Fokus-Wege
- [x] 3 · Bauen — herausgelöst nach `use-draft-focus.ts` (fünf kleine Hooks) und `rejection-paths.ts`; bestehende Tests unverändert grün
- [x] 4 · Prüfen — unabhängige Prüfung ohne Vorwissen: keine Verhaltensänderung; 143 Ende-zu-Ende-Tests der Seite grün
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** `apps/web-staff/src/new-order/use-draft-focus.ts` (fünf kleine Hooks), `rejection-paths.ts`, 9 neue Tests.
- **Größe:** längste Funktion von `NewOrderPage.tsx` 1545 → 1412 Zeilen, Komplexität 177 → 176; das geschätzte Ziel „etwa 155“ wurde nicht erreicht, weil die Verzweigungen im Rumpf der Seite liegen.
- **Offen, beauftragt in [AP-146](AP-146-neue-bestellung-ansagen.md):** vermeidbare Ausnahmen von der Lint-Regel für Effekt-Abhängigkeiten; Tests für seltene Fokus-Rückfälle.

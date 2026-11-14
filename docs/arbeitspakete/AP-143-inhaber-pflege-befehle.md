# AP-143 · Inhaber-Bereich: Pflege-Befehle für Kategorien und Größen herauslösen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S3)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.75 — Notwendigkeit: zweiter Schnitt in der längsten Datei des Inhaber-Bereichs
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Gründer will ich, dass die Pflege-Befehle für Kategorien und Größen im Inhaber-Bereich in einem eigenen, einzeln prüfbaren Teil liegen, damit Änderungen an der Kartenpflege nicht mehr die ganze Seite berühren.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Laden von Karte und Pflegedaten (Scheibe S4), sichtbare Texte, Verhalten

## Abnahmekriterien

- [x] Die acht Pflege-Befehle für Kategorien und Größen liegen außerhalb von `apps/web-staff/src/owner/OwnerShell.tsx`
- [x] Neue Tests halten das heutige Verhalten fest und waren am alten Code grün (23 Tests)
- [x] Die Größenwerte von `OwnerShell.tsx` sind gesunken (längste Funktion 1193 → 1025, Komplexität 94 → 87)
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
- [x] 2 · Testen zuerst — 23 neue Tests, am alten Code grün
- [x] 3 · Bauen — herausgelöst nach `use-maintenance-commands.ts` und `MenuStateNotes.tsx`; bestehende Tests unverändert grün
- [x] 4 · Prüfen — unabhängige Prüfung ohne Vorwissen: kein Befund zum Verhalten
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** `apps/web-staff/src/owner/use-maintenance-commands.ts` (acht Pflege-Befehle für Kategorien und Größen), `MenuStateNotes.tsx` (Hinweise zum Ladezustand der Karte), 23 neue Tests.
- **Größe:** längste Funktion von `OwnerShell.tsx` 1193 → 1025 Zeilen, Komplexität 94 → 87.
- **Folge:** Scheibe S4 ([AP-145](AP-145-inhaber-laden.md)).

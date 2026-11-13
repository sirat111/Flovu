# AP-142 · Seite „Ändern“ entlasten

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S9)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.74 — Risiko: die Seite hat kaum eigene Tests; vor dem Schnitt wird ihr heutiges Verhalten festgehalten
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Annahme-Kraft will ich, dass die Seite „Bestellung ändern“ in kleinere Teile zerlegt ist, damit Änderungen dort so sicher sind wie bei der Neuaufnahme.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** sichtbare Texte, Verhalten, gemeinsame Bausteine mit anderen Seiten

## Abnahmekriterien

- [x] Neue Tests halten das heutige Verhalten der Seite fest (Speichern, Suchen, Fokus) und waren am alten Code grün — 55 neue Tests, zuerst am alten Code grün
- [x] Die längste Funktion in `apps/web-staff/src/amend/AmendPage.tsx` liegt unter 800 Zeilen (963 → 717)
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
- [x] 2 · Testen zuerst — 55 neue Tests (`AmendPage.search`, `.submit`, `.ticket-head`), zuerst am alten Code grün
- [x] 3 · Bauen — herausgelöst in drei Hooks und zwei Komponenten; bestehende Tests unverändert grün
- [x] 4 · Prüfen — unabhängige Prüfung ohne Vorwissen: keine Verhaltensänderung, keine Blocker
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** unter `apps/web-staff/src/amend/` die Hooks `use-amend-submit.ts`, `use-amend-search-said.ts`, `use-amend-focus.ts` und die Komponenten `AmendItemsPanel.tsx`, `AmendTicketHead.tsx`.
- **Größe:** längste Funktion von `AmendPage.tsx` 963 → 717 Zeilen, Komplexität 94 → 66.

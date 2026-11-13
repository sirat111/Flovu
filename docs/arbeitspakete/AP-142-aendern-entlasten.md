# AP-142 · Seite „Ändern“ entlasten

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S9)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Bauen
- **Rang:** 3.74 — Risiko: die Seite hat kaum eigene Tests; vor dem Schnitt wird ihr heutiges Verhalten festgehalten
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich, dass die Seite „Bestellung ändern“ in kleinere Teile zerlegt ist, damit Änderungen dort so sicher sind wie bei der Neuaufnahme.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** sichtbare Texte, Verhalten, gemeinsame Bausteine mit anderen Seiten

## Abnahmekriterien

- [ ] Neue Tests halten das heutige Verhalten der Seite fest (Speichern, Suchen, Fokus) und waren am alten Code grün
- [ ] Die längste Funktion in `apps/web-staff/src/amend/AmendPage.tsx` liegt unter 800 Zeilen
- [ ] Kein bestehender Test wurde geändert
- [ ] Prüfkette grün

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
- [ ] 2 · Testen zuerst —
- [ ] 3 · Bauen —
- [ ] 4 · Prüfen —
- [ ] 5 · Verifizieren —
- [ ] 6 · Vorführen und Sichern —

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

—

# AP-140 · Inhaber-Bereich: Speichern eines Artikelplans herauslösen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S2)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Bauen
- **Rang:** 3.72 — Notwendigkeit: größter Einzelhebel in der längsten Datei des Inhaber-Bereichs
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Gründer will ich, dass das Speichern eines Artikelplans im Inhaber-Bereich in einem eigenen, einzeln prüfbaren Teil liegt, damit Änderungen an der Kartenpflege nicht mehr die ganze Seite berühren.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** sichtbare Texte, Verhalten, gemeinsame Bausteine mit anderen Seiten

## Abnahmekriterien

- [ ] `sendPlan` samt `savePlan` und `confirmLegal` liegen außerhalb von `apps/web-staff/src/owner/OwnerShell.tsx`
- [ ] Die Größenwerte von `OwnerShell.tsx` sind gesunken (längste Funktion von 1395 auf etwa 1200 Zeilen)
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

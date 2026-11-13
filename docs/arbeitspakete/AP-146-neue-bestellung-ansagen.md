# AP-146 · Neue Bestellung: Ansagen und Darstellungs-Abschnitte herauslösen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S6)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Bauen
- **Rang:** 3.78 — Notwendigkeit: zweiter Schnitt in der größten Datei der Oberfläche, dazu die Reste aus S5
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich, dass die Ansagen für Vorleser und die in sich geschlossenen Darstellungs-Abschnitte der Seite „Neue Bestellung“ eigene Teile sind, damit Änderungen an Ansage oder Darstellung nicht mehr die ganze Seite berühren.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Suche und Artikelbereich (Scheibe S7), Anlegen, Senden und Sperrgründe (Scheibe S8), sichtbare Texte, Verhalten

## Abnahmekriterien

- [ ] Die Ansagen für Vorleser liegen außerhalb von `apps/web-staff/src/new-order/NewOrderPage.tsx`
- [ ] In sich geschlossene Darstellungs-Abschnitte der Seite sind eigene Komponenten
- [ ] Die längste Funktion in `NewOrderPage.tsx` ist um mindestens 250 Zeilen kürzer (von 1412)
- [ ] Die vermeidbaren Ausnahmen von der Lint-Regel für Effekt-Abhängigkeiten aus AP-144 sind entfernt
- [ ] Tests für die seltenen Fokus-Rückfälle aus AP-144 liegen vor
- [ ] Kein bestehender Test wurde geändert
- [ ] Prüfkette grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent | heutiges Verhalten mit Tests festhalten, dann herauslösen |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen, Ansagen unverändert |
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

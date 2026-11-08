# AP-095 · Zeichenregel für alle übrigen Freitexte

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-08 · **Zuletzt geändert:** 2026-11-08
- **Herkunft:** Vorschlag Jarvis (Prüfung AP-090 Schritt 1, 2026-11-08)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 3.54 — Risiko: ein Nullbyte endet in einem Serverfehler, ein Bidi-Zeichen verfälscht Anzeige und Bon
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass jeder Text, den ich eintippe, entweder sauber gespeichert oder verständlich abgelehnt wird, damit kein unsichtbares Zeichen einen Serverfehler oder einen falschen Bon auslöst.

Kunden- und Bestellnotizen haben seit AP-090 eine gemeinsame Zeichenregel. Die übrigen Freitexte prüfen noch uneinheitlich: gar nicht, nur auf Nullbyte oder ohne `trim()`.

## Einordnung

- **Berührt:** [FEST] Regel 8 (Härtung, keine Änderung) · [OFFEN] nichts
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** die Felder aus AP-090 (Kontakt, Bestell-, Positions- und End-Grund-Notiz)

## Abnahmekriterien

Je Feld: Steuer- und unsichtbare Zeichen ergeben 400 mit `invalid_format`, nicht 500; Rand-Leerraum wird abgeschnitten; die Oberfläche meldet es verständlich.

- [ ] Zonen-Name (`packages/schemas/src/delivery-zone.ts`)
- [ ] Gericht- und Variantenname (`menu-commands.ts`)
- [ ] Zutatenname (`menu-ingredient-commands.ts`, heute nur Nullbyte)
- [ ] Anzeigename der Einladung (`create-invitation.ts`)
- [ ] Kommentar und Abweichungsgrund der Abrechnung (`settle-shift.ts`, `confirm-settlement.ts`)
- [ ] Die Zeichenregeln liegen in einem eigenen Modul statt in `street.ts`
- [ ] Adressfelder auf der Anlage-Seite zeigen bei zu langer Eingabe die Längenmeldung statt „unsichtbares Zeichen“ (heute pauschal)
- [ ] Ein unzulässiges Zeichen in einer Positionsnotiz meldet die Anlage-Seite heute mit „Position N … Menge prüfen“: stattdessen auf die Notiz der Position hinweisen (`rejectionReason` in `NewOrderPage.tsx`, `formatPaths` liegt schon vor)
- [ ] Notiz bei `ended_unpaid`: Route-Test mit Nullbyte → 400 (bisher nur Schema-Test)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst je Feld |
| 2 | `code-reviewer` + `type-design-analyzer` + `security-reviewer` | Prüfung |
| 3 | `react-reviewer` | Meldungen in den Inhaber-Seiten |

## Braucht von Sirat

Code-Ansage.

## Ergebnis

Wird beim Abschluss ausgefüllt.

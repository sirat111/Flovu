# AP-171 · Bon-Logo mit Schriftzug „flovu“

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.9396715 — Risiko: der Bon geht an Fahrer und Gäste; hängt an einer Abnahme am Drucker
- **Epic:** AP-166
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Gast will ich auf dem Bon „flovu“ lesen, damit der Name auf Papier derselbe ist wie auf dem Tablet.

Das Logo auf dem Bon ist ein festes 1-Bit-Bild (Welle + Schriftzug, 320 × 55 Punkte) in `packages/modules/printing/src/logo.ts`. Ein neues Bild muss laut Datei erst am Drucker abgenommen werden; der Test `packages/modules/printing/test/starprnt.test.ts` hält die Prüfsumme des abgenommenen Bildes fest.

**Vorführung:** Ein Test-Bon mit neuem Logo kommt aus dem Star-Drucker; Sirat nimmt Schärfe und Abstand ab.

## Einordnung

- **Berührt:** Skill `fluvo-printing` · ADR 0032 (Wortmarke) · AP-160 (Druck nachschärfen, „Luft unter dem Logo“) — nicht parallel bauen
- **Business Brain:** keine
- **Nicht Teil dieses Pakets:** Texte in der App (AP-167); Layout des Bons.

## Abnahmekriterien

- [ ] Neues Bild in derselben Größe, aus der Wortmarke des Design-Systems erzeugt; Weg der Erzeugung im Plan beschrieben (wiederholbar).
- [ ] Am Star-Drucker gedruckt und von Sirat abgenommen (Datum im AP); erst danach neue Prüfsumme im Test.
- [ ] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-printing` + `tdd-guide` | Prüfsumme und Bildmaße zuerst |
| 2 | `code-reviewer` | Prüfen |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Positive Anwaltsprüfung (Epic AP-166); Zeit am Drucker für die Abnahme.

## Ergebnis

Wird beim Abschluss ausgefüllt.

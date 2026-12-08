# AP-171 · Bon-Logo mit Schriftzug „flovu“

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-12-08
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — Sirat 2026-12-08
- **Phase:** Vorführen und Sichern
- **Rang:** 2.9396715 — Risiko: der Bon geht an Fahrer und Gäste; hängt an einer Abnahme am Drucker
- **Epic:** AP-166
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** 2026-12-08

## Ziel

> Als Gast will ich auf dem Bon „flovu“ lesen, damit der Name auf Papier derselbe ist wie auf dem Tablet.

Das Logo auf dem Bon ist ein festes 1-Bit-Bild (Welle + Schriftzug, 320 × 55 Punkte) in `packages/modules/printing/src/logo.ts`. Ein neues Bild muss laut Datei erst am Drucker abgenommen werden; der Test `packages/modules/printing/test/starprnt.test.ts` hält die Prüfsumme des abgenommenen Bildes fest.

**Vorführung:** Ein Test-Bon mit neuem Logo kommt aus dem Star-Drucker; Sirat nimmt Schärfe und Abstand ab.

## Einordnung

- **Berührt:** Skill `fluvo-printing` · ADR 0032 (Wortmarke) · Druck-Epic [AP-087](AP-087-druck-modul.md) — nicht parallel am Logo oder an `starprnt.ts` bauen (Stand 2026-12-08: kein offener PR dort)
- **Business Brain:** keine
- **Nicht Teil dieses Pakets:** Texte in der App (AP-167); Layout des Bons.

## Abnahmekriterien

- [x] Neues Bild in derselben Größe (320 × 55 Punkte); die Buchstaben stammen Punkt für Punkt aus dem am Drucker bestätigten Bild, die Welle ist unverändert; das Bild entsteht im Code aus Quellbild und Anordnung (wiederholbar, kein zweites Bild von Hand). — geprüft durch `logo.test.ts`
- [x] Am Star-Drucker gedruckt und von Sirat abgenommen (Datum im AP); erst danach neue Prüfsumme im Test. — Sirat 2026-12-08 („Logo passt“), Prüfsumme danach eingetragen
- [x] `pnpm check` grün. — `pnpm check:throwaway` 2026-12-08; ein Zeitlimit unter Last in `print-watch-pass.db.test.ts` (nicht berührt) einzeln und in der Wiederholung der DB-Stufe grün

## Plan (von Sirat freigegeben 2026-12-08)

**Befund.** Für das bestätigte Bild gibt es kein Erzeugungs-Skript im Repo, nur die fertigen Bilddaten. Die Wortmarke darin besteht aus den Buchstaben f, l, u, v, o in Nunito fett — genau die Buchstaben von „flovu“, nur in anderer Reihenfolge.

**Weg (Vorschlag A).** Die Buchstaben werden aus dem bestätigten Bild ausgeschnitten und in der Reihenfolge f-l-o-v-u neu gesetzt. Strichstärke und Schärfe sind damit schon am Drucker erprobt, es braucht keine neue Abhängigkeit. Die Welle und der Abstand zur Welle bleiben. Abstände nach Buchstabenpaar (in Druckpunkten): f-l 5 (wie bisher), l-o 6, o-v 3, v-u 5; Ende bei Punkt 315 statt 317. Eine Vorschau als Zeichenbild hat Jarvis gerechnet; sie liest sich sauber als „flovu“.

**Verworfen (B):** die Wortmarke mit der Schrift Nunito neu rendern (Browser oder Bildbibliothek). Das ergäbe neue, am Drucker unerprobte Kanten, und eine Bildbibliothek wäre eine neue Abhängigkeit.

1. **Testen zuerst (rot):** In `packages/modules/printing/test/` prüfen neue Tests: Größe 320 × 55, Welle punktgleich mit dem Quellbild, jeder Buchstabe punktgleich mit seinem Ausschnitt, Reihenfolge f-l-o-v-u mit den Abständen oben, nichts außerhalb der Buchstaben gesetzt. Der Titel des Prüfsummen-Tests nennt „flovu“.
2. **Bauen:** `logo.ts` behält das bestätigte Bild als Quelle und setzt das Logo beim Laden aus Ausschnitten und Anordnung zusammen; die Größenprüfung beim Laden bleibt. Der Prüfsummen-Test bleibt rot, bis Sirat am Drucker abgenommen hat — das ist der richtige Grund.
3. **Probedruck:** Ein kleiner Befehl `pnpm demo:bon-probe` stellt im eigenen Netz einen Druckauftrag bereit: Logo und ein paar erfundene Zeilen, erzeugt mit demselben `encodeStarPrnt` wie im Betrieb. Sirat stellt die CloudPRNT-Adresse des Druckers kurz auf seinen Rechner, druckt, stellt zurück. Keine Datenbank, keine `.env`, keine Schlüssel.
4. **Abnahme am Drucker durch Sirat** (Schärfe, Abstände, Luft unter dem Logo). Erst dann neue Prüfsumme mit Datum in AP und Test-Kommentar. Gefällt ein Abstand nicht: Anordnung ändern, neu drucken.
5. **Prüfen und Verifizieren:** `code-reviewer` ohne Vorwissen; `pnpm check:throwaway`; Pull Request gegen `main`, gemergt wird von Sirat. Danach liefert Sirat selbst auf app.flovu.de aus.
6. **Doku:** `bon-muster.md` Punkt 1 „flovu-Logo“; das Vorlagenbild `bon-vorlage.png` bleibt (Konzept-Bild, kein Druck).

Berührte Dateien: `packages/modules/printing/src/logo.ts`, `packages/modules/printing/test/starprnt.test.ts`, ein neuer Test für das Logo, `apps/api/demo/` (Probedruck), `package.json` (ein Skript), dieses AP, `bon-muster.md`. Neue Abhängigkeiten: keine.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-printing` + `tdd-guide` | Logo-Tests zuerst |
| 2 | `code-reviewer` | Prüfen ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-08 (Weg A)
- [x] 2 · Testen zuerst — `logo.test.ts` (16 Tests) durch `tdd-guide`, 15 rot: Quellbild fehlt, Schriftzug noch „fluvo“
- [x] 3 · Bauen — Logo aus Quellbild zusammengesetzt, `pnpm demo:bon-probe` gebaut; Probe-Bon von Sirat am Drucker abgenommen 2026-12-08, danach neue Prüfsumme; 306 Druck-Tests grün
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen: keine Blocker; behoben: Probedruck endet bei belegtem Port, Steuerzeichen gefiltert, Hinweis zum Druckerschlüssel, Prüfung der Anordnung beim Laden (4 Tests, erst rot); Nachprüfung ohne Befund
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (Typen, Lint, Spuren, Doku, Modulgrenzen, Format, 14200 Unit- und 5513 DB-Tests); keine neue Abhängigkeit, keine Geheimnisse im Diff
- [x] 6 · Vorführen und Sichern — Sirat hat den Probe-Bon am Drucker bestätigt am 2026-12-08; Doku in `entwicklung.md` und `bon-muster.md` nachgezogen

## Braucht von Sirat

- Code-Ansage; Zeit am Drucker für die Abnahme.

## Ergebnis

Der Bon zeigt „flovu“: Das am Drucker bestätigte Bild bleibt als Quelle, Welle und Buchstaben werden daraus punktgleich übernommen und als f-l-o-v-u neu gesetzt (Abstände 5/6/3/5 Punkte); die Anordnung wird beim Laden geprüft. Neu ist `pnpm demo:bon-probe` für einen Probe-Bon am echten Drucker ohne Datenbank und Schlüssel. Sirat hat den Probe-Bon am 2026-12-08 abgenommen.

Offen:
- Merge durch Sirat, danach Auslieferung auf app.flovu.de durch Sirat; erst dann druckt der Pilot-Drucker das neue Logo.
- Der Drucker kann beim Probedruck seinen Schlüssel unverschlüsselt an den Rechner schicken (Hinweis in `entwicklung.md`); im Zweifel widerrufen und neu anmelden.
- Das Konzeptbild `bon-vorlage.png` zeigt noch das alte Logo (nur Konzept, kein Druck).

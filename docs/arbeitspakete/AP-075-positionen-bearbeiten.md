# AP-075 · Positionsblatt wie im Prototyp: Größe, Stückzahl, Extras, „ohne“, Preis

- **Status:** freigegeben (gebaut und verifiziert; Vorführung gesammelt nach der Kette)
- **Angelegt:** 2026-10-28 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (aus AP-070 Teil C herausgelöst, 2026-10-28)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen, committen, PR
- **Phase:** Sichern
- **Rang:** 2.894 — Nutzen: Sirat hat es am 2026-11-03 beim Prototyp-Vergleich gefordert: Korrekturen am Zettel ohne Löschen und Neuaufnehmen, Preise stimmen sofort
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-03 · **Fertig am:** —

## Ziel

> Als Aushilfe am Tresen will ich eine aufgenommene Position nachträglich ändern (Größe wechseln, einzelne Stücke unterschiedlich belegen), damit ich mich beim Telefonat nicht durch Löschen und Neuaufnehmen verhaspele.

Erweitert das Positionsblatt aus AP-070 Teil C. Beträge bleiben ausschließlich vom Server (Vorschau). **Auftrag Sirat 2026-11-03:** Im Blatt wie im Prototyp die Pizza ändern und die Stückzahl wählen, Extras und „ohne“ als Auswahlliste, Preis wird mitgerechnet. Die Auswahlliste für Extras gibt es schon; es fehlen Größe, Stückzahl, „ohne“ und die Preiszeile im Blatt.

**Vorführung:** „23 groß, 2 Stück“ aufnehmen, ein Stück auf „klein“ ändern und beim anderen ein Extra ergänzen, die Summe kommt vom Server.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Beträge vom Server), Regel 9 (eine Speisekarte) · [STACK] ADR 0032, 0042, 0044 · ADR 0019 (Einstellung je Restaurant, nur vom Inhaber) · Q62 (Preisregel entschieden, gebaut noch nicht)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Ändern einer schon angelegten Bestellung ([AP-071](AP-071-bestellung-aendern.md)); die Pflege-Seite des Inhabers ([AP-094](AP-094-inhaber-zutaten-ausgleich.md))

## Abnahmekriterien

- [x] Größe einer Position lässt sich im Positionsblatt ändern; Extras, die es in der neuen Größe nicht gibt, werden sichtbar entfernt.
- [x] Eine Position mit mehreren Stücken lässt sich in einzelne Stücke aufteilen, und jedes Stück bekommt eigene Extras und eine eigene Notiz.
- [x] Das Blatt zeigt den Preis der Position vom Server (Prototyp `render.js`, Blatt „Extras und Notiz“).
- [x] „Ohne“-Zutaten als Auswahlliste, gezeigt als „− Champignons, + Zwiebeln“; Zutatenliste und Ausgleich je Gericht und Zutat kommen vom Inhaber (Sirat 2026-11-05) und liegen auf dem Server; Weglassen allein macht nicht billiger (Q62); Tests zuerst.
- [x] Summen nur vom Server; nach jeder Änderung eine neue Vorschau, alte Summe sofort weg.
- [ ] Prototyp-Abgleich (ADR 0044) erfüllt, axe hell und dunkel und Tastatur erfüllt; Vorleser von Hand offen.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün (beides erfüllt); Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility` | Bausteine, Barrierefreiheit |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Plan von `planner` (2026-11-03), keine Änderung an Server, Schema oder Migration nötig:

1. **Teil 1:** Preiszeile und Größe im Blatt (PR #65).
2. **Teil 2:** Stücke: Aufteilen beim Öffnen, „Alle“, „Noch ein Stück“, Stück entfernen, Zusammenlegen beim Schließen.
3. **„Ohne“:** eigene Runde ab Planen, mit `architect`. Baustein zwischen Extras und Notiz. Solange die Inhaber-Oberfläche fehlt, stehen Zutaten und Regel in den Testdaten.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner`; Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen
- [x] 2 · Testen zuerst — Teil 2: 91 von 101 neuen Unit- und Seiten-Tests und alle 23 e2e rot; Nacharbeit: 22 Schema/Preis, 8 DB, 35 Blatt und Reducer rot. Sofort grüne Schutztests per Mutation belegt
- [x] 3 · Bauen — Tests grün. Der Entwurf bleibt gebündelt, die Stücke leben beim Blatt; der Server liefert Stückpreis und Summe je Gericht
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, `type-design-analyzer` ohne Vorwissen, Blocker: keine. Muss behoben: Beträge nicht im Client rechnen; „Alle“ alles oder nichts; Warnung bei „Alle“ hörbar; toter Code entfernt. Code-Prüfung nach der Nacharbeit erneut
- [x] 5 · Verifizieren — `pnpm check` grün (4557 Unit/Web, 1444 DB), `pnpm test:e2e` 489 grün, `pnpm audit --prod` ohne Funde, `security-reviewer` ohne Blocker und Muss; Pflichtbereich Preise und `createOrder` mit Tests, Zwei-Tenant-Fall für die neuen Felder; Abdeckung 55 % nur Unit-Projekt, kein Maß. Erster Lauf rot durch `App.overview`: Test prüfte zu früh, im eigenen Commit behoben. „Ohne“: `pnpm check` grün (5654 Unit/Web, 2000 DB), `pnpm test:e2e` 552 grün, `pnpm audit --prod` ohne Funde, `security-reviewer` ohne Blocker und Muss; Prüfung ohne Vorwissen durch `code-reviewer` (zweimal), `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect`, `type-design-analyzer`, Blocker: keine. Behoben: Vorgabewerte in Lese-Formen, Belege rechnen sich nach, Bedienhinweis und Fokus
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

**Preisregel „ohne“ (Q62): entschieden von Sirat am 2026-11-04, Variante A.** Reines Weglassen macht nicht billiger; eine weggelassene Zutat gleicht hinzugefügte Extras aus, höchstens bis zu deren Wert. Der Server braucht dafür eine Zutatenliste je Gericht und die Ausgleichsregel in der Preisrechnung. Form mit `architect`.

**Sirat 2026-11-05:** Zutatenliste und Ausgleich legt der Inhaber im Inhaberbereich fest, **je Gericht und je Zutat**. Beispiel Pizza: Fällt eine Zutat weg und kommt eine andere dazu, gibt es keinen Preisaufschlag. Bei einer anderen Zutat oder einem anderen Gericht kann er es anders festlegen.

Vorschlag für die Form (Plan mit `architect`): je Gericht und Zutat ein Ausgleichswert in Cent, auch 0. Ist nichts festgelegt, gleicht die Zutat nichts aus. Weglassen allein macht weiter nicht billiger (Variante A). Die Pflege-Seite ist [AP-094](AP-094-inhaber-zutaten-ausgleich.md).

## Ergebnis

**„Ohne“, Stand 2026-11-05: gebaut und verifiziert** (ADR 0049, Migration 0019). Bis die Pflege-Seite ([AP-094](AP-094-inhaber-zutaten-ausgleich.md)) steht, kommen Zutaten und Ausgleich aus den Testdaten.

**Bei der Vorführung bestätigen:** Die Auswahlliste nennt „Ausgleich bis 0,50 €“, das ist der Kartenwert; der zahlbare Betrag kommt vom Server. Ein neues Stück startet ohne Weglassungen, beim Größenwechsel bleiben sie.

**Offen:** Ein Beleg, der nicht aufgeht, sperrt die Detailanzeige dieser Bestellung mit einem Fehler (gewollt, trifft reguläre Daten nicht). Der Verlauf nennt bei einer Änderung die Weglassungen der ganzen Fassung, nicht nur die dieses Schritts. Gleichnamige Zutaten eines Gerichts verhindert erst AP-094. Die Migration prüft den neuen CHECK mit einem Scan unter Sperre, das fällt erst bei großen Tabellen ins Gewicht.

**Teil 1, Stand 2026-11-03: gebaut und verifiziert, nicht vorgeführt.** Tests zuerst: 12 Reducer-Tests, 35 Blatt- und Seiten-Tests und 22 e2e rot wegen fehlendem Verhalten. Prüfung ohne Vorwissen (`code-reviewer`, `react-reviewer`, `a11y-architect`): keine Blocker; Muss behoben: Die Preiszeile lag bei wenig Höhe hinter den festen Knöpfen. Verifiziert: `pnpm check` grün (4412 Unit/Web, 1436 DB), `pnpm test:e2e` 464 grün, `pnpm audit --prod` ohne Funde, `security-reviewer` ohne Blocker und Muss.

**Teil 2 (Stücke), Stand 2026-11-03: gebaut und verifiziert, nicht vorgeführt, PR #66.**

**Für die Vorführung:**

- **Frage an Sirat:** Öffnet man eine Position, zieht das Blatt wie im Prototyp alle Positionen desselben Gerichts als Stücke zusammen. So gebaut; bestätigen oder ändern.
- Weicht vom Prototyp ab: Getrennte gleiche Positionen rücken erst bei einer echten Änderung zusammen, Öffnen und Schließen ohne Änderung schickt keine Anfrage.
- „Alle“ ändert alles oder nichts: `Stück <n> hat schon <max> Extras. Nichts geändert.`
- Bei gesetztem Gesamtpreis von Hand zeigt das Blatt den Kartenpreis des Gerichts, nicht den zahlbaren Betrag.
- Die Preiszeile steht fest über „Fertig“, auch offline und im Modus „Tastatur offen“. Abweichung vom Prototyp, dort scrollt sie mit. Grund: Der Satz „Keinen Betrag nennen“ darf nicht verdeckt sein.
- Bei einem Artikel „momentan aus“ sind die Größen-Knöpfe gesperrt und nennen den Grund. Auslegung von Jarvis, leicht zu entfernen.
- Extras ohne Aufpreis in der neuen Größe fallen sofort weg, mit dem Satz „Größe klein. Entfernt: …“.
- Die Ansage nennt anders als im Prototyp keinen Betrag.

**Offen:**

- Am Gerät: Vorleser, Tastatur am Pilot-Tablet, Kontrastmodus der Größen-Knöpfe.
- Nach einer gescheiterten Vorschau hat das Blatt keinen Knopf zum Neuberechnen; „Summe erneut berechnen“ steht im Zettel.
- Offline berührt der feste Bereich bei 1280 × 400 den Zähler der Notiz um 1,5 px, bis man ans Ende rollt.
- `App.offline.test.tsx` „fragt nach der Rückkehr genau eine neue Vorschau“ war unter Last wieder einmal rot; Ursache nicht belegt.
- Lädt die Karte neu und fehlt die Größe des gezeigten Stücks, schließt das Blatt mit „Die Position steht nicht mehr auf dem Zettel.“, obwohl andere Stücke da sind.
- Der Stück-Knopf heißt für Vorleser „Stück n: …“, sichtbar steht nur die Zahl; Label-in-Name am Gerät prüfen.
- Die Reihenfolge der Karte wechselt je Seed (Sortierung fällt auf zufällige IDs zurück); nur Testdaten, Ursache nicht bis zum Ende geprüft.
- `verdict.order.lines` trägt zur Laufzeit weiter `piece_total_cents`, nur im Typ ausgeblendet; geschrieben wird es nicht (Test).

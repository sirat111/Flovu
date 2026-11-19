# AP-182 · Angebote S4: Kombi im Kern

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-19 · **Zuletzt geändert:** 2026-11-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-18 („mach die anderen Scheiben auch“), Start am 2026-11-19 („ja fang damit an“)
- **Phase:** —
- **Rang:** 2.939915 — Nutzen: Kombis wie „2 Pizzen, Salat, Cola“ rechnet der Server richtig statt „Gesamtpreis von Hand“
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-19 · **Fertig am:** 2026-11-19

## Ziel

> Als Annahme will ich eine Kombi für passende Positionen wählen, damit der Gast den Kombipreis zahlt, ohne dass ich den Gesamtpreis von Hand setze.

Der Kern kennt Kombi-Angebote: Bestandteile, Gesamtpreis, inklusive Beläge. Die Rechnung schlägt passende Kombis vor; gewählt wird ausdrücklich über `createOrder` und `amendOrder`. Pflege im Inhaber-Bereich (S5) und Oberfläche der Annahme (S6) folgen.

**Vorführung:** `pnpm demo:angebote:throwaway` zeigt: Kombi anlegen über die Kern-Befehle, Vorschlag in der Vorschau, Bestellung mit gewählter Kombi, 5. Belag und Extra obendrauf, „Ohne“-Ausgleich, Ändern als Ganzes, zweites Restaurant ohne Kombi.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang), Regel 5 (Preise sind Code), Regel 7 (eingefrorene Zeilen) · ADR 0065 Punkte 6–7 · ADR 0022 (Übernahme beim Ändern) · ADR 0049 („Ohne“-Ausgleich) · [OFFEN] Q91 Teil 2 (Aufteilung des Kombipreises, Steuerberaterin), Q92 (Preisangabe, Anwalt)
- **Business Brain:** kein Bezug geprüft (Angebote stehen nicht im Briefing).
- **Nicht Teil dieses Pakets:** Inhaber-Oberfläche (S5), Annahme-Oberfläche (S6), Kombi über die KI. Die Anzeige der Kombi im Annahme-Detail, in der Notbetrieb-Ansicht und im Text des Inhaber-Protokolls folgt mit der Annahme- und Inhaber-Oberfläche (S5/S6); Lesewege und Bon tragen sie schon.

## Festgelegt von Sirat (2026-11-19)

- Der Grundaufbau aus ADR 0065 Punkte 6–7 gilt: Jedes Gericht bleibt eine eigene Zeile mit eigenem Steuersatz, die Zeilen sind als Gruppe verbunden. Der Kombipreis wird im Verhältnis der Kartenpreise verteilt. Die Verteilung bleibt austauschbar, unter Vorbehalt der Steuerberaterin (Q91 Teil 2).
- Ein Belag über die inklusive Zahl hinaus kostet den normalen Aufpreis laut Karte.
- Andere Extras auf einem Bestandteil kommen normal obendrauf.
- Der „Ohne“-Ausgleich (ADR 0049) wirkt in der Kombi wie sonst: nur gegen Extras, nie unter den Kombipreis.
- Die inklusive Belag-Zahl gilt je Stück eines Bestandteils (je Pizza), nicht für die ganze Kombi.
- Nimmt der Gast mehr Beläge als inklusive, sind die **billigsten** gratis; die übrigen kosten den Kartenaufpreis. Bei Gleichstand feste Ordnung.
- Eine Kombi ersetzt den Tagespreis: Gebundene Zeilen rechnen mit dem Kartenpreis. Vorgeschlagen wird eine Kombi nur, wenn sie billiger ist als ohne.
- Wählen darf vorerst nur das Personal (Annahme, Inhaber); KI und Website erst mit der Voice-Scheibe.
- Wählt das Personal ausdrücklich eine Kombi, gilt sie auch dann, wenn der Gast damit mehr zahlt als ohne (etwa wegen eines Tagespreises). Abgelehnt wird nur ein Kombipreis, der nicht unter der Summe der Kartenpreise liegt. Vorgeschlagen wird weiter nur, was spart.
- Eine Position mit Menge über 1 (z. B. „4 Margherita“) darf Stücke an mehrere Kombi-Vorschläge abgeben; der Vorschlag sagt, dass sie vor der Wahl aufgeteilt werden muss.
- Passen Positionen auf mehrere Teile einer Kombi mit unterschiedlichen inklusiven Belägen, ordnet der Server so zu, dass der Gast am wenigsten zahlt.

## Bauannahmen (aus früheren Entscheidungen abgeleitet)

- Inklusive Beläge legt der Inhaber über den Namen des Extras fest, für alle Gerichte des Bestandteils (Groß-/Kleinschreibung egal).
- Dieselbe Kombi darf mehrmals in einer Bestellung stehen, auf getrennten Positionen; jeder Bestandteil ist eine Zeile mit Menge 1.
- Mindestbestellwert prüft den Warenwert nach Kombipreis (wie F7).
- Aufpreise der Pflichtauswahl (ADR 0055) kommen obendrauf wie Extras.
- Ein Kombipreis über der Summe der Kartenpreise wird angenommen, wirkt aber nicht (wie beim Tagespreis).

## Abnahmekriterien

- [x] Kombi-Angebote mit Bestandteilen und Gesamtpreis lassen sich über Kern-Befehle anlegen und ändern; falsche Eingaben werden mit Grund abgelehnt
- [x] Die Vorschau schlägt passende Kombis vor (deterministisch, kein LLM); ohne ausdrückliche Wahl ändert sich kein Preis
- [x] Gewählt wird nur mit Angebots-ID und Zuordnung der Positionen, nie mit einem Betrag; der Server prüft Bestandteile, Geltung und Bestellart
- [x] Die Summe der verteilten Zeilenpreise ist exakt der Kombipreis; Extras, Mehr-Beläge und Ausgleich kommen je Bestandteil dazu
- [x] Die Gruppe ist eingefroren (Name, Angebots-ID, Kombipreis, Summe der Kartenpreise); beim Ändern nur als Ganzes übernehmbar oder auflösbar
- [x] Vorschau, `createOrder` und `amendOrder` rechnen identisch
- [x] Zwei-Tenant-Test je neuer Tabelle, Abfrage und Befehl
- [x] `pnpm check` grün; Vorführ-Skript ergänzt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zerlegung in Schritte von PR-Größe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst, Umsetzung — Preise und `createOrder` sind Pflichtbereiche |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` | Prüfen — Schema, Rechnung, Mandantentrennung, Zod-Typen |
| 4 | `doc-updater` | ADR 0065 Punkte 6–7 annehmen, Epic nachziehen |

## Schritte

Plan vom `planner` (2026-11-19), je Schritt ein PR. Vorher: Nachtrag zu ADR 0065 (Datenmodell der Gruppe).

1. Datenbank Stammdaten (Migration 0045): Art `combo`, Bestandteile, Auswahl je Bestandteil, inklusive Beläge.
2. Datenbank Beleg (Migration 0046): Gruppe je Fassung, `order_items.combo_group_no`, Prüfregel für Kombi-Zeilen.
3. Rechenregel Verteilung und Beläge (rein, eine austauschbare Verteilfunktion).
4. Rechenregel Zuordnung und Vorschlag (rein).
5. Befehle Kombi anlegen und ändern.
6. Vorschlag in der Vorschau.
7. Wahl in `createOrder` und Vorschau, Einfrieren der Gruppe.
8. `amendOrder`: Gruppe nur als Ganzes übernehmen oder auflösen.
9. Lesewege und Protokoll (Detail, Druck-Daten, Notbetrieb, Inhaber-Liste).
10. Vorführ-Skript.

Schritte 3–4 laufen parallel zu 1–2.

Mitzunehmen aus der Prüfung von Schritt 3:

- Schritt 1: Namensvergleich der inklusiven Beläge (trim, NFC, klein) muss der Eindeutigkeit in der Datenbank entsprechen.
- Schritt 7: Kennzeichen „inklusive“ über `OptionSnapshot` in `packages/schemas` einfrieren; Gleichstand beim Rundungsrest über Positionen festlegen (Schlüssel mit fester Breite); Summe der Kartenpreise an der Eingabegrenze begrenzen; Test, dass Gratis- und bezahlte Beläge in Belegordnung zurückkommen.
- `compareText` in eine kleine gemeinsame Datei verschieben.

Mitzunehmen aus der Prüfung von Schritt 1:

- Schritt 5: `updateOffer` lehnt Kombis ab (Filter auf `daily_price`, mit Test); bewusst entscheiden, ob An-/Ausschalten und Archivieren für Kombis gelten. Umsortieren der Bestandteile heißt archivieren und neu anlegen. Belag-Namen mit `normalizeToppingName` speichern, Längengrenze an der Eingabe.
- Kern: `normalizedName` in `combo-pricing.ts` durch `normalizeToppingName` aus `@fluvo/schemas` ersetzen.
- Betrieb: Nach einem Wechsel des Datenbank-Images `ALTER COLLATION "und-x-icu" REFRESH VERSION` in die Upgrade-Anleitung.

Mitzunehmen aus der Prüfung von Schritt 7 und 8:

- Schritt 9: Kombi-Angaben (Zahl der Gruppen, Angebots-IDs) in `order.created`/`order.amended`; Gruppe in Detail, Bon, Küchenzettel und Notbetrieb anzeigen (inklusive Beläge mit Kennzeichen); Invariante auch in `readOrderDetail`.
- Annahme-Oberfläche: Bei abgelehnter neuer Wahl zeigt die Ändern-Vorschau nur die Ablehnung, nicht die übernommenen Gruppen; bei Teilübernahme 409 statt Rechnung mit Hinweis — beim Entwurf der Oberfläche entscheiden.
- Bestand: Positions-Ablehnung gegen Liefergebiet melden `amendOrder` und Vorschau in unterschiedlicher Reihenfolge (vor diesem Paket schon so).

Mitzunehmen aus der Prüfung von Schritt 5:

- Inhaber-Pflege: warnen, wenn weniger Belag-Namen als inklusive Zahl hinterlegt sind oder Namen bei Zahl 0 stehen; `components_changed` im Protokoll anzeigen; Kombis in der Inhaber-Liste lesen.
- Routen: `ComboRejectionResponseSchema` in `packages/schemas`; Kombi-Fehlercodes ausdrücklich listen statt vom Tagespreis abzuleiten.
- Tests: Nebenläufigkeits-Helfer soll einen frühen Fehler des zweiten Befehls sofort zeigen; „gleiche Belag-Namen anders geschrieben = Wiederholung“ auch beim Ändern.

Mitzunehmen aus der Prüfung von Schritt 2:

- Schritt 7: Gruppen vor den Zeilen schreiben (FK nicht aufschiebbar); `frozenOfferOf` nach `combo_group_no` unterscheiden; Summe der Anteile = Kombipreis und Summe der Kartenpreise = `list_price_sum_cents` per DB-Test nach `createOrder`/`amendOrder` und als Invariante beim Lesen der Fassung (nur im Kern gesichert, kein Trigger).
- Schritt 8: Bei Übernahme die Gruppe mitkopieren.
- Optional: `tools/restore-check/sql/seed.sql` um eine Bestellung mit Kombi-Gruppe ergänzen.

Mitzunehmen aus der Prüfung von Schritt 4:

- Schritt 6: Vorschläge nur für Personal rechnen (wählen darf vorerst nur das Personal), nicht für öffentliche Kanäle. Laufzeit begrenzen: im Extremfall (20 Kombis à 20 Stücke, 50 Positionen × Menge 99) dauert der Vorschlag rund 5 s — Zahl der Kombis bzw. Plätze deckeln oder Zeitbudget, mit Test.
- Schritt 1/5: `MAX_COMBO_PIECES` (20) als gemeinsame Grenze für Schema und Befehle; `ComboPart` aus dem Zod-Schema ableiten.

Mitzunehmen aus der Prüfung von Schritt 9:

- Annahme-Oberfläche: Eine zwischengespeicherte alte App lehnt die neuen Pflichtfelder (`combo_groups` im Detail, Notbetrieb-Stand Version 4, `combos` im Protokoll) bis zum Neuladen ab.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner`, offene Geschäftsregeln von Sirat am 2026-11-19 beantwortet; Sirat am 2026-11-18: Scheiben ohne Planfreigabe bauen
- [x] 2 · Testen zuerst — je Schritt durch `tdd-guide`, neue Tests zuerst rot aus fachlichem Grund
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — je Schritt `code-reviewer`, `tenant-isolation-guard`, dazu `type-design-analyzer`, `database-reviewer`, `compliance-guard` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` je PR grün (lokal und CI), keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo:angebote:throwaway`, Abschnitte 41–47) bestätigt am 2026-11-19

## Braucht von Sirat

- Vor echtem Kombi-Betrieb: Q91 (Verteilung des Kombipreises, Steuerberaterin) und Q92 (Preisangabe, Anwalt).

## Ergebnis

Gemergt als #224, #226, #228, #230, #233, #234, #235, #236 (Migrationen 0045, 0046). Kern, Datenbank, Vorschlag, Wahl, Ändern, Detail, Bon, Notbetrieb-Stand und Ereignisse kennen Kombis; Sirat hat die Vorführung am 2026-11-19 bestätigt. Offen: Oberflächen für Inhaber (S5) und Annahme (S6), siehe „Mitzunehmen“.

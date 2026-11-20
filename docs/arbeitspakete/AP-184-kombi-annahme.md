# AP-184 · Angebote S6: Kombi in der Annahme vorschlagen und wählen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-19 · **Zuletzt geändert:** 2026-11-20
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-18 („mach die anderen Scheiben auch“), Start am 2026-11-19 („weiter mit S5 und S6“)
- **Phase:** —
- **Rang:** 2.939917 — Nutzen: die Annahme nimmt Kombis am Telefon ohne Gesamtpreis von Hand an; hängt an AP-182
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-19 · **Fertig am:** 2026-11-20

## Ziel

> Als Annahme will ich auf dem Bestellzettel den Kombi-Vorschlag sehen und eine Kombi mit einem Tippen wählen, damit der Gast den Kombipreis zahlt.

Die Vorschau liefert Vorschläge und gewählte Gruppen schon (AP-182); hier entsteht die Oberfläche beim Anlegen und Ändern, dazu die Anzeige der Kombi in Detail und Notbetrieb-Ansicht.

**Vorführung:** Sirat nimmt am Tablet zwei Pizzen, Salat und Cola auf, sieht den Vorschlag mit Ersparnis, wählt ihn, sieht Bestellzettel, Detail und Bon mit der Kombi, ändert die Bestellung (Kombi bleibt, Teilübernahme mit Hinweis, Auflösen).

## Einordnung

- **Berührt:** ADR 0065 (Nachtrag 2026-11-19), ADR 0040 (Vorschau = Speichern), ADR 0022 (Ändern), ADR 0032, ADR 0013/0051, WCAG 2.2 AA
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Kombi über die KI am Telefon (Voice-Scheibe)

## Festgelegt von Sirat (2026-11-20)

- Der Vorschlag ist eine ruhige Hinweiszeile über der Summe („Kombi … passt · spart … · Wählen“), kein Ton, keine Unterbrechung; mehrere Vorschläge aufklappbar, der größte oben.
- „Wählen“ teilt eine Position mit Menge über 1 automatisch auf („2 von 4 Margherita in der Kombi“).
- Berührt die Annahme beim Ändern eine Position einer Kombi, löst sich die Kombi sichtbar auf („Kombi aufgelöst, Preise nach Karte“); gilt sie noch, erscheint sie wieder als Vorschlag.

## Abnahmekriterien

- [x] Bestellzettel zeigt Vorschläge mit Ersparnis; Wahl mit einem Tippen, wieder lösen möglich; „muss aufgeteilt werden“ führt sichtbar zum Aufteilen der Position
- [x] Gewählte Kombi auf dem Bestellzettel als Gruppe mit Kombipreis, Anteilen und „inkl.“-Belägen; alle Beträge vom Server
- [x] Ändern: Kombi bleibt als Ganzes, Teilübernahme mit verständlichem Hinweis statt Fehler, Auflösen möglich
- [x] Detail (Annahme, Inhaber, Heute) und Notbetrieb-Ansicht zeigen die Gruppe und „inkl.“
- [x] Ablehnungen des Servers (combo_*) mit verständlichem Text an der Stelle
- [x] Prototyp-Abgleich des ganzen Bildschirms; axe ohne Befund; Ende-zu-Ende-Test grün
- [x] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zerlegung |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility`, `fluvo-offline-pwa` | Entwurf im Prototyp, dann Oberfläche |
| 3 | `tdd-guide` | Oberfläche testgetrieben |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfen |
| 5 | `e2e-runner` | Ende-zu-Ende-Test |

## Schritte

Plan vom `planner` (2026-11-20), je Schritt ein PR:

1. Entwurf im Prototyp `annahme-bestellung/`: Vorschlag, Wählen und Lösen, Aufteilen, Gruppe auf dem Zettel, Hinweise beim Ändern, Detail, Notbetrieb.
2. Anzeige der gespeicherten Kombi in Detail und Notbetrieb-Ansicht.
3. Wahl im Bestell-Entwurf (rein): Wahl hängt an Zeilen, Positionen erst beim Senden; gebundene Stücke nicht zusammenlegen; automatisches Aufteilen.
4. Bestellzettel: Vorschläge, Wählen, Lösen, Gruppe, Texte je Ablehnung.
5. Ändern: unberührte Gruppe geht als Ganzes mit; berührte Position löst die Kombi sichtbar auf; nie eine Teilübernahme senden.
6. Ende-zu-Ende-Test mit axe und Prototyp-Abgleich.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner`, Bedienfragen von Sirat am 2026-11-20 beantwortet; Sirat am 2026-11-18: Scheiben ohne Planfreigabe bauen
- [x] 2 · Testen zuerst — je Schritt neue Tests zuerst rot aus fachlichem Grund
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — je PR die Prüfer aus „Team“ (ohne Vorwissen), Funde behoben, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` je PR grün (lokal und CI), Ende-zu-Ende-Tests mit axe hell/dunkel grün, keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-20 (lokal im Browser)

## Braucht von Sirat

- Q92 (Anwalt): ausdrücklich gewählte Kombi, die teurer ist als mit Tagespreis — zulässig?

## Ergebnis

Gemergt als #242, #246, #247, #251, #253, Ende-zu-Ende-Test #254. Sirat hat am 2026-11-20 am Bestellzettel Vorschlag, Wählen, Lösen, Aufteilen, Detail und Ändern (Kombi bleibt, Auflösen beim Anfassen) bestätigt. Abgesprochene Abweichungen: kein eigener Kombi-Merker am Handy; keine Beschreibungszeile und Tagesliste der Kombi; auf dem kleinen Tablet scrollt der Hinweis „aufgelöst“ mit der Liste weg (wird vorgelesen). Q92 (teurer gewählte Kombi) bleibt beim Anwalt offen.

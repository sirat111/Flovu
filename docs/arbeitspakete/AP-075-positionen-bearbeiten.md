# AP-075 · Positionsblatt wie im Prototyp: Größe, Stückzahl, Extras, „ohne“, Preis

- **Status:** in Arbeit
- **Angelegt:** 2026-10-28 · **Zuletzt geändert:** 2026-11-03
- **Herkunft:** Auftrag Sirat (aus AP-070 Teil C herausgelöst, 2026-10-28)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen, committen, PR
- **Phase:** Planen
- **Rang:** 2.894 — Nutzen: Sirat hat es am 2026-11-03 beim Prototyp-Vergleich gefordert: Korrekturen am Zettel ohne Löschen und Neuaufnehmen, Preise stimmen sofort
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-03 · **Fertig am:** —

## Ziel

> Als Aushilfe am Tresen will ich eine aufgenommene Position nachträglich ändern (Größe wechseln, einzelne Stücke unterschiedlich belegen), damit ich mich beim Telefonat nicht durch Löschen und Neuaufnehmen verhaspele.

Erweitert das Positionsblatt aus AP-070 Teil C. Beträge bleiben ausschließlich vom Server (Vorschau). **Auftrag Sirat 2026-11-03:** Im Blatt wie im Prototyp die Pizza ändern und die Stückzahl wählen, Extras und „ohne“ als Auswahlliste, Preis wird mitgerechnet. Die Auswahlliste für Extras gibt es schon; es fehlen Größe, Stückzahl, „ohne“ und die Preiszeile im Blatt.

**Vorführung:** „23 groß, 2 Stück“ aufnehmen, ein Stück auf „klein“ ändern und beim anderen ein Extra ergänzen, die Summe kommt vom Server.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Beträge vom Server), Regel 9 (eine Speisekarte) · [STACK] ADR 0032, 0042, 0044 · [OFFEN] Q62 („Ohne“-Zutaten, Backend fehlt)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Ändern einer schon angelegten Bestellung (AP-071); „Ohne“-Zutaten, solange Q62 nicht entschieden ist (bleibt offen, Kriterium unten nicht abgehakt)

## Abnahmekriterien

- [ ] Größe einer Position lässt sich im Positionsblatt ändern; Extras, die es in der neuen Größe nicht gibt, werden sichtbar entfernt.
- [ ] Eine Position mit mehreren Stücken lässt sich in einzelne Stücke aufteilen, und jedes Stück bekommt eigene Extras und eine eigene Notiz.
- [ ] Das Blatt zeigt den Preis der Position vom Server (Prototyp `render.js`, Blatt „Extras und Notiz“).
- [ ] „Ohne“-Zutaten als Auswahlliste, gezeigt als „− Champignons, + Zwiebeln“; Preisregel nach Q62, Zutatenliste je Gericht auf dem Server, Tests zuerst.
- [ ] Summen nur vom Server; nach jeder Änderung eine neue Vorschau, alte Summe sofort weg.
- [ ] Prototyp-Abgleich (ADR 0044), WCAG 2.2 AA (axe hell/dunkel, Tastatur, Vorleser von Hand).
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility` | Bausteine, Barrierefreiheit |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-11-03: **Preisregel „ohne“ (Q62):** Gilt, dass reines Weglassen nicht billiger macht und eine weggelassene Zutat nur hinzugefügte Extras ausgleicht, höchstens bis zu deren Wert? Der Server braucht dafür eine Zutatenliste je Gericht.

## Ergebnis

—

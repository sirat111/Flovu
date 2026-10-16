# Übergabe 2026-10-16 (2) · AP-032 Artikelnummer, Artikelsuche, Positionsnotiz fertig

Sitzung: Jarvis mit Sirat (16.10., Nachmittag) · Zweig `feat/ap-032-artikelnummer-notiz` von `main` `a233e10` (Merge PR #4) · Vorgänger: [2026-10-16-ap034-strassenliste.md](2026-10-16-ap034-strassenliste.md)

## Erledigt

**Geprüft (Jarvis selbst: Befehle ausgeführt, Dateien gelesen)**

- **PR #4 gemergt** (Sirat), `main` nachgezogen, Zweig `feat/ap-034-strassenliste` lokal und auf GitHub gelöscht (vorher geprüft: vollständig in `main`).
- **AP-032 fertig (geprüft)**, alle sechs Phasen:
  - Phase 2: Tests zuerst — 12 Unit- und 20 DB-Fälle rot aus dem richtigen Grund, bestehende grün.
  - Phase 3: Migrationen 0012 (`menu_items.item_number`, eindeutig je Restaurant ohne Groß/klein) und 0013 (`order_item_notes`, Klasse a, nur anfügen, FK auf die Position), `normalizeSearchText`, `findMenuItemSuggestions`, Notizen in `createOrder`/`amendOrder`.
  - Phase 4: sechs Prüfer ohne Vorwissen, **Blocker keine**. SOLLTE behoben (Notiz getrimmt, Test zuerst rot), Nachbesserung erneut geprüft.
  - Phase 5: `pnpm check` grün (unit 620, db 885), `pnpm audit --prod` 0, `pnpm demo` Exit 0, Vorführ-Abschnitt 18 geprüft.
  - Phase 6: Vorführung von Sirat bestätigt.
- **Doku:** AP-032-Ergebnis, Übersicht, Roadmap, Skill `fluvo-core-domain`, Q2 (Kassier-Frage) und Q10 (Positionsnotizen) ergänzt — Berichte gelesen.

**Ungeprüft**

- `docs/code-uebersicht.md` von `code-erklaerer` nachgezogen — Bericht gelesen, Inhalt nicht Zeile für Zeile.
- CI auf GitHub für den PR dieser Sitzung steht noch aus.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Artikelnummer als Text, eindeutig je Restaurant; „23A" = „23a" (E1) | Sirat 15./16.10. | AP-032 |
| Eine Suche über Nummer **und** Name; Namen am Wortanfang (E2) | Sirat 16.10. | AP-032 |
| Positionsnotiz löschbar in eigener Tabelle, nicht im Event-Log; je Fassung nur anfügen (E3) | Sirat 16.10. | ADR 0016 (Datenklasse a) |
| Suche filtert im Code statt mit gespeicherten Suchspalten (eine Normalisierung) | Jarvis 16.10., im Plan freigegeben | — |
| Kassieren bei Abholung/Mitnehmen in fluvo oder nur in der bestehenden Kasse? | **offen**, Sirat mit Steuerberaterin vor Pilotstart | Q2 |

## Geänderte Dateien (die wichtigsten)

- `packages/db/migrations/0012_menu_item_number.sql`, `0013_order_item_notes.sql`, `packages/db/src/schema/menu-items.ts`, `order-item-notes.ts`
- `packages/schemas/src/search-normalize.ts`, `menu.ts`, `menu-commands.ts`, `create-order.ts`, `street.ts`
- `packages/core/src/menu-item-suggestions.ts`, `order-item-notes.ts`, `menu-item-commands.ts`, `create-order.ts`, `amend-order.ts`
- Tests: 11 neue Testdateien unter `packages/{schemas,core,db}/test/`, `grants-matrix`, Seed-Helfer
- `apps/api/demo/demo.ts` (Abschnitt 18)
- `docs/arbeitspakete/AP-032-…`, `README.md`, `docs/roadmap.md`, `docs/open-questions.md`, `docs/code-uebersicht.md`, `.claude/skills/fluvo-core-domain/SKILL.md`

## Offen / blockiert

- **Q2 Kassier-Frage** — Steuerberaterin, vor Pilotstart. Wichtig: fluvo braucht dafür eine eigene Steuerberaterin.
- **Q10 Positionsnotizen** — Privacy-Scheibe muss `order_item_notes` aufnehmen (über alle Fassungen löschen); Rechtsfrage zu Notizen ohne Kontaktdaten → Anwalt.
- **Briefing-Widerspruch:** Briefing nennt „10 Jahre / zwei Datenklassen", Business Brain und ADR 0016 sagen 8 bzw. 10 Jahre und drei Klassen — Briefing-Korrektur nur auf Sirats Ansage, zusammen mit Q10.
- **Hinweise für die Annahme-Oberfläche:** bei einer Änderung bestehende Notizen mitschicken; nicht verfügbare Artikel in Vorschlägen kennzeichnen; HTTP-Route für die Suche anlegen.
- **AP-036** (Design-Systeme im Vergleich) läuft in einer anderen Sitzung im selben Ordner — deren Dateien sind nicht Teil dieses Commits.

## Nächster Schritt

1. PR dieser Sitzung (Zweig `feat/ap-032-artikelnummer-notiz`) — CI abwarten, Sirat merged, dann `main` nachziehen und Zweig löschen.
2. **Pilot-Feedback (ADR 0018):** Seit dem letzten Zeigen sind AP-027, AP-030, AP-034 und AP-032 fertig — Jarvis schlägt Sirat einen Termin vor, an dem er dem Piloten `pnpm demo` (Abschnitte 17–18) zeigt.
3. Danach nächste Bau-Scheibe aus `docs/arbeitspakete/README.md` (oben nach Rang) — naheliegend: Annahme-Oberfläche mit Adressfeld und Artikelsuche, sobald AP-036 die Design-Grundlage geklärt hat.

## Retrospektive

- **Gut:** Die Rückfragen vor dem Bau haben sich gelohnt — „Nummer und Name", die Notiz außerhalb des Event-Logs und „Salami findet Pizza Salami" haben Fehler verhindert, bevor sie Code wurden.
- **Gebremst:** Zwei Sitzungen im selben Ordner (AP-036 parallel), und ein Prüfer ließ `pnpm demo` gleichzeitig mit `pnpm check` laufen → falsche rote Tests, weil beide dieselbe Test-Datenbank nutzen.
- **Ändern:** Prüfer-Aufträgen den Satz „`pnpm demo` nicht parallel zu Tests laufen lassen" mitgeben; parallele Sitzungen besser in eigenen Arbeitskopien (Worktrees) starten. Klein, kein ADR nötig. WIP-Limit eingehalten (2 von 2: AP-032 Bau, AP-036 Klär); keine Konzept-Zeitbox überschritten.

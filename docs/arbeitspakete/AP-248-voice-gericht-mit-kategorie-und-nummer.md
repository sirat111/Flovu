# AP-248 · Anrufmanager KI: Gerichte mit Kategorie und Nummer finden

- **Status:** in Arbeit
- **Angelegt:** 2026-12-22 · **Zuletzt geändert:** 2026-12-22
- **Herkunft:** Fund aus einem Testgespräch von Sirat (2026-12-22)
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-22
- **Phase:** Vorführen und Sichern
- **Rang:** 2.995963 — Notwendigkeit: auf einer echten Karte findet die KI sonst kaum ein Gericht; Pflicht vor den weiteren Testgesprächen
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-22 · **Fertig am:** —

## Ziel

> Als Anrufer will ich ein Gericht so nennen, wie ich es gewohnt bin („Pizza Vesuvio“, „die Neunundzwanzig“, „Vesuvio“), damit die KI es findet.

Echte Karten führen „Vesuvio“ in der Kategorie „Pizza“. `check_menu_item` vergleicht heute nur mit dem Namen des Gerichts und findet „Pizza Vesuvio“ nicht. Die erfundene Testkarte trägt „Pizza“ im Namen, deshalb fiel es bisher nicht auf.

**Vorführung:** `pnpm demo:voice` stellt das Testgespräch mit einer erfundenen Karte nach; danach ein echtes Testgespräch mit dem Test-Restaurant.

## Einordnung

- **Berührt:** [FEST] Regeln 5, 9 · `packages/core/src/check-menu-item.ts`, `packages/schemas/src/order-checks.ts`, Sätze und Vorlage in `packages/modules/voice/src/` (Vorlage v9, Nachtrag ADR 0068)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Suche am Tablet (sucht beim Tippen am Wortanfang, bleibt gleich), Pizza mit Wunschbelag (V13), Auswahl der Hörhilfe-Namen (Q5), ähnlich klingende Namen

## Abnahmekriterien

- [x] Kategorie davor oder dahinter („Pizza Vesuvio“, „Vesuvio Pizza“, „Vesuviopizza“) findet das Gericht dieser Kategorie, auch wenn die Kategorie „Pizzen“ heißt
- [x] Der genaue Name hat Vorrang: „Pizza Rustica“ nimmt „Rustica“ aus der Kategorie Pizza, nicht „Pizza Rustica Spezial“
- [x] Nummern: „29“, „Nummer 29“, „Neunundzwanzig“, „Pizza Nummer neunundzwanzig“, „23a“; eine „2“ trifft nie still die „29“
- [x] Gleicher Name in zwei Kategorien: Die KI fragt mit der Kategorie nach, statt an einen Menschen zu übergeben; Bestätigung und Zusammenfassung nennen das Gericht mit der Kategorie
- [x] Nur die Sorte („Pizza“) bei mehr als fünf Gerichten: offene Frage statt fünf zufälliger Namen
- [ ] Die KI prüft jeden neu genannten Namen neu und sagt nie von sich aus, dass es ein Gericht nicht gibt (Anweisung steht in Vorlage v9; ob die KI ihr folgt, zeigt erst das echte Testgespräch)
- [x] Alle Suchen, die bisher das richtige Gericht fanden, finden es weiter oder fragen nach, wenn mehreres passt; Vorrang Gericht vor Kombi bleibt
- [x] Gegenrechnung mit einer echten Karte außerhalb des Repos: jedes Gericht wird mit Kategorie davor gefunden, keines verwechselt
- [x] Zwei-Tenant-Test und `pnpm check` grün (`pnpm check:throwaway`)
- [ ] Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide`, `fluvo-voice` | Tests zuerst |
| 2 | `voice-integrator` | Anweisungen an die KI, Vorlage v9 |
| 3 | `code-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

1. Reine Suche `spoken-item.ts` über die schon gelesene Karte: ganzer Name oder ganze Nummer → Kategorie plus ganzer Name → nur die Sorte → Wortanfang im Namen zusammen mit Kategorie plus Wortanfang. Passt mehreres, fragt die KI nach.
2. Zahlwörter aus `spoken-size.ts` gemeinsam nutzen, keine zweite Liste.
3. Neue Antwort `kind_only` (`ask_which_item`) mit eigenem Satz; gleichnamige Gerichte mit Kategorie im Namen anbieten.
4. Vorlage v9: neu genannte Namen neu prüfen, Sorte beim nächsten Aufruf mitgeben.
5. Vorführung, Gegenrechnung, Prüfung.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-22
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 114 Unit- und 37 Datenbank-Tests
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` (ohne Vorwissen), Blocker: einer gefunden und behoben, nachgeprüft
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-22; `security-reviewer` und `compliance-guard` ohne Blocker; Gesamt-Abdeckung nicht gemessen (braucht eine Datenbank mit Umgebungsdatei), neue Suche einzeln gemessen
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Ansage zum Commit und Pull Request, Mergen, danach Auslieferung und Veröffentlichen der Vorlage.

## Ergebnis

Gebaut, noch nicht vorgeführt. Funde der Prüfung, alle behoben:

- „Pizza Schinken“ nahm still ein Pizzabrötchen, wenn es keine solche Pizza gab.
- Nach der Wahl zwischen gleichnamigen Gerichten hörte der Gast nur den Namen ohne Kategorie.
- „Vier“ traf Nummer 4 statt nach „Vier Jahreszeiten“ zu fragen.

**Offen:** Der Bon nennt bei gleichnamigen Gerichten nur Nummer und Namen, keine Kategorie; das galt schon vorher für alle Kanäle. Für wiederholte Rückfragen gibt es keine eigene Obergrenze, nur die Drossel je Anruf.

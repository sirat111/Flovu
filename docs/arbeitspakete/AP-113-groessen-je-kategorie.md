# AP-113 · Größen je Kategorie

- **Status:** in Arbeit
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Vorführen und Sichern (113a und 113b)
- **Rang:** 2.25 — Notwendigkeit: Familien- und Party-Pizza lassen sich heute nicht nachträglich anlegen
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-10 · **Fertig am:** —

## Ziel

> Als Inhaber will ich die Größen einer Kategorie einmal festlegen (z. B. Klein, Groß, Familie, Party) und je Artikel nur noch die Preise eintragen, damit eine neue Größe für alle Pizzen gilt.

Sirats Entscheidung 2026-11-10: Größen je Kategorie. Heute hat jeder Artikel eigene Größen (`menu_item_variants`), angelegt nur beim Neuanlegen; nachträglich hinzufügen geht nicht.

**Vorführung:** Der Kategorie Pizza die Größe „Party“ hinzufügen, bei zwei Pizzen den Preis eintragen; die Annahme bietet sie sofort an, Extras rechnen mit dem Preis je Größe; eine alte Bestellung zeigt unverändert ihre Größe.

## Einordnung

- **Berührt:** Regel 5 und Tests zuerst (Preise/Summen im Kern) · Regel 9 (Speisekarte als Prompt-Cache der späteren KI) · `menu_item_variants`, `menu_option_variant_prices` (AP-107) · AP-112 · Prototyp `inhaber-speisekarte`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Pflicht-Auswahl am Artikel (AP-114)

## Abnahmekriterien

- [x] 1 · `architect` und `database-reviewer` haben das Modell entschieden; neue Migration, keine geänderte
- [x] 2 · Größen je Kategorie pflegbar, Preis je Artikel und Größe; ein Artikel darf eine Größe auslassen
- [x] 3 · Extras-Preise je Größe (AP-107) passen zu den Kategorie-Größen
- [x] 4 · Bestehende Bestellungen behalten ihre Größe (Test)
- [x] 5 · Tests zuerst für Preise und Summen; Zwei-Tenant-Test für jede neue Route und Abfrage — erste Runde Kern vor den Tests geschrieben, ersatzweise per Mutation belegt; Nacharbeit streng Tests zuerst
- [ ] 6 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt (Größen je Kategorie fehlen im Prototyp: Prototyp-Seite zuerst ergänzen oder Abweichung benennen)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect`, `database-reviewer` | Datenmodell, Übergang der heutigen Größen |
| 2 | `planner` | Schritte |
| 3 | `tdd-guide` | Tests zuerst (Preise), Zwei-Tenant-Tests |
| 4 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 5 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `database-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 6 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

Vom `planner` nach der Entscheidung von `architect` und `database-reviewer` und Sirats Freigabe.

## Arbeitszyklus

- [x] 1 · Planen — ADR 0054, Kette freigegeben von Sirat am 2026-11-10; Schnitt 113a (Modell und Pflege) / 113b (Umhängen, Einheitspreis umwandeln)
- [x] 2 · Testen zuerst — Routen, Kern-Schutzregeln, Oberfläche rot; siehe Kriterium 5
- [x] 3 · Bauen — 113a grün, Migration 0031; 113b grün, Migration 0034
- [x] 4 · Prüfen — `code-reviewer` (zweimal), `react-reviewer` (zweimal), `database-reviewer`, `tenant-isolation-guard` ohne Vorwissen; drei Blocker behoben (Antwortschema, Tipp auf „Größen“, Preise bei später Lesung), danach keine. 113b: `planner`, `architect` (Nachtrag ADR 0054), `code-reviewer`, `database-reviewer` (zweimal), `react-reviewer` (zweimal); Blocker behoben (Umbenennen hinter Umhängen, getippte Preise beim Kategoriewechsel), danach keine
- [x] 5 · Verifizieren — `pnpm check` grün, E2E 610/610, `drizzle-kit check` ohne Befund, Nebenläufigkeit mit zwei Verbindungen getestet; 113b: `pnpm check` grün, E2E Umhängen, Wahlgruppen, Zutaten grün, Gegenproben je Behebung rot gesehen
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- ~~Größe auslassen~~ Beantwortet 2026-11-10: neue Größe ohne Preis = nicht bestellbar (ausgeblendet). Einheitspreis in Kategorie mit Größen erlaubt; Verschieben mit Größenpreisen in 113a gesperrt, Umhängen in 113b; Entfernen, das ein Gericht auf der Karte ohne Preis ließe, blockiert.
- Beantwortet 2026-11-11: Umhängen, Größe ohne Gegenstück → Preis fällt nach Rückfrage weg, Gericht auf der Karte ohne Preis → abgelehnt; Zielkategorie ohne Größen → abgelehnt. Bei der Vorführung bestätigen: gilt auch für abgenommene Gerichte.

## Ergebnis

113a: Größen je Kategorie (`menu_category_sizes`), Preis je Gericht × Größe, Pflege im Kategorien- und Gericht-Blatt, Migration 0031, ADR 0054. Offen: 113b (Gericht mit Größenpreisen umhängen, Einheitspreis in Größe umwandeln, zurückgeholtes Gericht ohne Preis bepreisen); Bildschirm-Abgleich bei der Vorführung.

113b: Umhängen mit Rückfrage (gleichnamige Größen wandern, Rest nur bestätigt), Einheitspreis einer Größe zuweisen, abgenommenes Gericht über „Preis eintragen“ bepreisen und zurückholen; Eindeutigkeit nur unter aktiven Preisen, Lesewege prüfen Größe gehört zur Kategorie; Migration 0034, Nachtrag ADR 0054 (vorgeschlagen bis zur Vorführung). Kategoriewechsel ist gesperrt, solange Preise ungespeichert geändert sind. Ungeprüft: echtes Tablet, Bildschirmleser.

—

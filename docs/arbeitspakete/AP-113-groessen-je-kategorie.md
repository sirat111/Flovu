# AP-113 · Größen je Kategorie

- **Status:** freigegeben
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Planen
- **Rang:** 2.25 — Notwendigkeit: Familien- und Party-Pizza lassen sich heute nicht nachträglich anlegen
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich die Größen einer Kategorie einmal festlegen (z. B. Klein, Groß, Familie, Party) und je Artikel nur noch die Preise eintragen, damit eine neue Größe für alle Pizzen gilt.

Sirats Entscheidung 2026-11-10: Größen je Kategorie. Heute hat jeder Artikel eigene Größen (`menu_item_variants`), angelegt nur beim Neuanlegen; nachträglich hinzufügen geht nicht.

**Vorführung:** Der Kategorie Pizza die Größe „Party“ hinzufügen, bei zwei Pizzen den Preis eintragen; die Annahme bietet sie sofort an, Extras rechnen mit dem Preis je Größe; eine alte Bestellung zeigt unverändert ihre Größe.

## Einordnung

- **Berührt:** Regel 5 und Tests zuerst (Preise/Summen im Kern) · Regel 9 (Speisekarte als Prompt-Cache der späteren KI) · `menu_item_variants`, `menu_option_variant_prices` (AP-107) · AP-112 · Prototyp `inhaber-speisekarte`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Pflicht-Auswahl am Artikel (AP-114)

## Abnahmekriterien

- [ ] 1 · `architect` und `database-reviewer` haben das Modell entschieden; neue Migration, keine geänderte
- [ ] 2 · Größen je Kategorie pflegbar, Preis je Artikel und Größe; ein Artikel darf eine Größe auslassen
- [ ] 3 · Extras-Preise je Größe (AP-107) passen zu den Kategorie-Größen
- [ ] 4 · Bestehende Bestellungen behalten ihre Größe (Test)
- [ ] 5 · Tests zuerst für Preise und Summen; Zwei-Tenant-Test für jede neue Route und Abfrage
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

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- **Größe auslassen** (angefragt 2026-11-10): Ein Artikel darf eine Größe der Kategorie auslassen. Wie zeigt die Annahme das — Größe ausblenden oder sichtbar als „nicht für diesen Artikel“? Und bekommt eine neue Größe bei bestehenden Artikeln zunächst keinen Preis (= ausgelassen)?

## Ergebnis

—

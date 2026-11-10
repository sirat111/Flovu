# AP-112 · Kategorien pflegen

- **Status:** freigegeben
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Planen
- **Rang:** 2.24 — Notwendigkeit: ohne neue Kategorie (z. B. Dessert) ist die Karte nicht vollständig pflegbar
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich Kategorien anlegen, umbenennen, sortieren und leere Kategorien entfernen, damit meine Karte z. B. auch „Dessert“ hat.

Heute gibt es keinen Befehl dafür; Kategorien kommen nur aus den Testdaten (`menu_categories`).

**Vorführung:** Kategorie „Dessert“ anlegen, umbenennen, nach oben sortieren; eine Kategorie mit Artikeln lässt sich nicht entfernen, eine leere schon; jede Änderung steht im Protokoll.

## Einordnung

- **Berührt:** Regel 9 (eine Speisekarte) · AP-101, AP-105 · Prototyp `inhaber-speisekarte`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Größen je Kategorie (AP-113)

## Abnahmekriterien

- [ ] 1 · Pflegebefehl im Kern (anlegen, umbenennen, sortieren, entfernen) mit Ereignis fürs Protokoll
- [ ] 2 · Kategorie mit Artikeln kann nicht gelöscht werden (typisiertes Ergebnis, sichtbarer Hinweis)
- [ ] 3 · Routen nur für den Inhaber; Zwei-Tenant-Test für jede neue Route und Abfrage
- [ ] 4 · Prototyp `inhaber-speisekarte` zuerst ergänzt; ganzer Bildschirm dagegen abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `database-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

Vom `planner` nach der Freigabe.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

—

## Ergebnis

—

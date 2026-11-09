# AP-101 · Speisekarte: Liste, momentan aus, Preise, neu, archivieren

- **Status:** freigegeben
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** —
- **Rang:** 2.13 — Notwendigkeit: heute ist nur die Zutatenpflege gebaut; Karte selbst pflegen (FA-12)
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich meine Karte durchsuchen, Gerichte ausschalten, Preise je Größe ändern, neue Gerichte anlegen und alte von der Karte nehmen, damit die Annahme immer die richtige Karte hat.

**Vorführung:** Ein Gericht auf „momentan aus“, einen Preis ändern, ein Gericht neu anlegen (ohne Preis abgelehnt), eins von der Karte nehmen und wiederherstellen; die Annahme sieht es sofort.

## Einordnung

- **Berührt:** FA-12 · Regel 9 (eine Speisekarte) · Kern `createMenuItem`, `updateMenuItem`, `setMenuItemAvailability`, `archiveMenuItem`, `restoreMenuItem` (ohne Route) · Prototyp `inhaber-speisekarte`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Name, Nummer, Kategorie, Extras, Allergene, Steuersatz (AP-102)

## Abnahmekriterien

- [ ] 1 · Routen für die vorhandenen Kern-Befehle mit der Rollenregel des Kerns, Zwei-Tenant-Tests
- [ ] 2 · Lese-Route einschließlich archivierter Gerichte
- [ ] 3 · Seite: Suche, Kategorien, „momentan aus“, Preis je Größe, neues Gericht, von der Karte nehmen und wiederherstellen; die Zutatenpflege aus AP-094 bleibt erreichbar
- [ ] 4 · Jede Änderung steht im Event-Log mit Person
- [ ] 5 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Bauen |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Plan durch `planner`
2. Tests zuerst
3. Bauen, Prüfen ohne Vorwissen, `/verify`, PR gegen `main`

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

—

## Ergebnis

—

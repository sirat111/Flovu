# AP-102 · Speisekarte: Name, Nummer, Kategorie, Extras, Allergene, Steuersatz

- **Status:** freigegeben
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** —
- **Rang:** 2.14 — Notwendigkeit: Speisekarte fertig (Sirat); Allergene und Steuersatz nur mit Warnung
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich auch Name, Nummer, Kategorie, Extras je Größe, Allergene und Steuersatz eines Gerichts pflegen, damit die Karte vollständig ist.

**Vorführung:** Ein Gericht umbenennen und in eine andere Kategorie schieben, ein Extra mit Preis je Größe anlegen, Allergene und Steuersatz mit Warnung ändern.

## Einordnung

- **Berührt:** FA-12 · [OFFEN] Q17 (Haftung; die Annahme zeigt weiter keine Allergene) · Prototyp `inhaber-speisekarte`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Allergene in der Annahme anzeigen (Q17)

## Abnahmekriterien

- [ ] 1 · Kern-Befehle für Name, Nummer, Kategorie und Extras je Größe, mit Tests und Event
- [ ] 2 · Allergene und Steuersatz nur vom Inhaber und nur nach bestätigter Warnung, im Event-Log
- [ ] 3 · Seite zeigt und pflegt alles; Hinweis „Ohne Allergen-Angabe“ in der Liste
- [ ] 4 · Zwei-Tenant-Tests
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

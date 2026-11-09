# AP-105 · Inhaber: Protokoll

- **Status:** freigegeben
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** —
- **Rang:** 2.17 — Nutzen: der Inhaber sieht, was die Annahme geändert hat; Allergene und Steuersatz brauchen die Spur (Q17)
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich sehen, wer wann was an Karte, Zeiten, Zonen und Personen geändert hat, damit ich Änderungen nachvollziehen kann.

**Vorführung:** Nach einer Änderung an der Speisekarte steht sie im Protokoll und auf der Übersicht, filterbar nach Bereich.

## Einordnung

- **Berührt:** Regel 7 (Event-Log nur lesen) · Prototyp `inhaber-protokoll`, Abschnitt in `inhaber-uebersicht`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Verlauf einzelner Bestellungen (steht an der Bestellung)

## Abnahmekriterien

- [ ] 1 · Lese-Route über die Pflege-Ereignisse, nur Inhaber, Zwei-Tenant-Test, ohne Personendaten von Kunden
- [ ] 2 · Seite nach Tag und Bereich, nur lesen; die Übersicht zeigt die letzten Änderungen der Annahme
- [ ] 3 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `a11y-architect` | Prüfung ohne Vorwissen |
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

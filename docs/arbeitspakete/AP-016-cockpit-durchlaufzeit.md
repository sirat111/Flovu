# AP-016 · Cockpit: Durchlaufzeit und WIP-Limit anzeigen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Auftrag Sirat (ADR 0018, Punkt 7)
- **Roadmap-Schritt:** — (Betriebssystem, kein Produkt)
- **Entsteht Code?** ja — Ansage steht aus (nur `tools/cockpit`, kein Produktionscode)
- **Phase:** —
- **Rang:** 7 — Nutzen: Fluss sichtbar machen (Kanban KP3); klein, aber nicht dringlich
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Gründer will ich im Cockpit sehen, wie lange jedes Arbeitspaket von „in Arbeit" bis „fertig" gebraucht hat und ob mehr als zwei gleichzeitig laufen, damit ich Stau und zu große Pakete früh erkenne.

Das Board zeigt je AP die Durchlaufzeit in Tagen (aus `In Arbeit seit` und `Fertig am` bzw. heute) und warnt sichtbar, wenn mehr als 2 APs `in Arbeit` sind (WIP-Limit, ADR 0018).

**Vorführung:** Sirat öffnet http://localhost:4777 und sieht an jeder AP-Karte die Tage sowie bei Überschreitung den Hinweis zum WIP-Limit.

## Einordnung

- **Berührt:** nichts aus [FEST]/[STACK]/[OFFEN] — nur das lokale Werkzeug `tools/cockpit` (liest Dateien, schreibt nichts)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Burndown-Chart, Stunden-Schätzungen (bewusst nicht übernommen, ADR 0018)

## Abnahmekriterien

- [ ] `tools/cockpit/server.mjs` liest `In Arbeit seit` und `Fertig am` aus den AP-Kopfzeilen; fehlt ein Wert (`—`), bleibt die Karte ohne Zahl statt eines Fehlers
- [ ] Jede AP-Karte zeigt die Durchlaufzeit in Tagen (laufend bei `in Arbeit`, abgeschlossen bei `fertig (geprüft)`)
- [ ] Bei mehr als 2 APs `in Arbeit` zeigt das Board einen gut sichtbaren Hinweis (nicht nur Farbe)
- [ ] Rang wird auf der Karte angezeigt; das Backlog ist nach Rang sortiert
- [ ] Bestehende Ansichten (Board, Live, Team, Betrieb) funktionieren unverändert — im Browser geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | jarvis | kleine Änderung an `tools/cockpit`, im Browser prüfen |
| 2 | `code-reviewer` | Gegenlesen ohne Vorwissen |
| 3 | `a11y-architect` | Hinweis nicht nur über Farbe |

## Schritte

1. Kopfzeilen-Parser im Server um die drei Felder erweitern.
2. Karte und Board-Kopf in `index.html` ergänzen.
3. Im Browser prüfen, Vorführung mit Sirat.

## Braucht von Sirat

- Ansage, dass gebaut werden darf (2026-10-06 angefragt).

## Ergebnis

—

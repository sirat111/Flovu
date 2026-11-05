# AP-067 · Live-Meldung neuer und geänderter Bestellungen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (Scheibe 7 aus Epic AP-060, Datei angelegt 2026-11-05)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060)
- **Phase:** —
- **Rang:** 6.1 — Notwendigkeit: erst mit dem KI-Modul wichtig (Sirat 2026-11-05), vorher nicht beachten
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich eine neue KI-Bestellung ohne Neuladen und mit Ton sehen, damit keine Bestellung unbemerkt liegen bleibt.

Bisher gibt es keinen Live-Kanal: Die App lädt beim Öffnen und bei eigenen Aktionen. Solange nur von Hand bestellt wird, fällt das kaum auf. Mit dem KI-Modul kommen Bestellungen von außen, und dann wird es Pflicht.

**Vorführung:** Eine KI-Bestellung kommt über das Vorführ-Kommando herein und erscheint oben in der Jetzt-Leiste, mit Ton; ein zweites Tablet zieht mit.

## Einordnung

- **Berührt:** [FEST] Regel 6, 8 · [STACK] WebSocket (Briefing §4) · L38, L39, N4-01 aus AP-060
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Zwangsdruck nach 2 Minuten (Druck-Modul AP-087)

## Abnahmekriterien

- [ ] Neue und geänderte Bestellungen erscheinen ohne Neuladen; nach Verbindungsverlust holt die App den Stand nach.
- [ ] Live-Meldungen tragen keine Personendaten; Zwei-Tenant-Test für den Kanal.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `/council`, `architect` | WebSocket oder SSE, Weg der Ereignisse, ADR |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

Folgt, wenn das KI-Modul ansteht.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Nichts, bis das KI-Modul ansteht. Dann: neue Abhängigkeit `@fastify/websocket` freigeben.

## Ergebnis

—

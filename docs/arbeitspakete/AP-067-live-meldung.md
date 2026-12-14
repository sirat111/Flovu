# AP-067 · Live-Meldung: Bestellungen und Rückruf-Zettel

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Auftrag Sirat (Scheibe 7 aus Epic AP-060, Datei angelegt 2026-11-05)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060)
- **Phase:** —
- **Rang:** 2.99596 — Notwendigkeit: Pflicht vor echten Anrufen, nach dem Notdruck (Sirat 2026-12-14)
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich eine neue KI-Bestellung ohne Neuladen und mit Ton sehen, damit keine Bestellung unbemerkt liegen bleibt.

**Entschieden (Sirat 2026-12-14, „Ja, so planen“):** eigenes Paket nach dem Notdruck ([AP-229](AP-229-notdruck.md)). Der Kanal meldet auch Rückruf-Zettel, denn beim Durchstellen soll der Zettel vor dem Klingeln am Tablet liegen (Studio E6). Der Ton läuft, bis jemand quittiert oder der Notdruck kommt (ADR 0010).

Bisher gibt es keinen Live-Kanal: Die App lädt beim Öffnen und bei eigenen Aktionen. Solange nur von Hand bestellt wird, fällt das kaum auf. Mit dem KI-Modul kommen Bestellungen von außen, und dann wird es Pflicht.

**Vorführung:** Eine KI-Bestellung kommt über das Vorführ-Kommando herein und erscheint oben in der Jetzt-Leiste, mit Ton; ein zweites Tablet zieht mit.

## Einordnung

- **Berührt:** [FEST] Regel 6, 8 · [STACK] WebSocket (Briefing §4) · L38, L39, N4-01 aus AP-060
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Notdruck nach 2 Minuten (AP-229); Anzeige der Rückruf-Zettel (AP-221 V5.5c)

## Abnahmekriterien

- [ ] Neue und geänderte Bestellungen erscheinen ohne Neuladen; nach Verbindungsverlust holt die App den Stand nach.
- [ ] Ein neuer Rückruf-Zettel erscheint ebenso; das Signal trägt nur „neu laden“ und hängt nicht allein am Event-Log (ADR 0074).
- [ ] Am echten Tablet geprüft: Ton bei gesperrtem Bildschirm, nach Neustart der App und nach längerer Ruhe.
- [ ] Live-Meldungen tragen keine Personendaten; Zwei-Tenant-Test für den Kanal.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `/council`, `architect` | WebSocket oder SSE, Weg der Ereignisse, ADR |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

Folgt vom `planner` nach AP-229.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Planfreigabe und Code-Ansage nach AP-229; dann, falls der Plan beim WebSocket bleibt, die neue Abhängigkeit `@fastify/websocket` freigeben.

## Ergebnis

—

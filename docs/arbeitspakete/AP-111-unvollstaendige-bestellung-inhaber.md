# AP-111 · Unvollständige Bestellung nur beim Inhaber

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Sichern
- **Rang:** 2.23 — Risiko: heute ein Hinweis, mit dem niemand etwas anfangen kann
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-10 · **Fertig am:** 2026-11-11

## Ziel

> Als Aushilfe will ich keinen Hinweis sehen, mit dem ich nichts tun kann; als Inhaber will ich eine unvollständig gespeicherte Bestellung öffnen und beenden können, damit nichts liegen bleibt.

Sirats Entscheidung 2026-11-10: Nur der Inhaber kümmert sich. Die Annahme zeigt den Hinweis „Bitte ansehen: Bestellung N … unvollständig gespeichert“ nicht mehr; der Inhaber sieht ihn in Übersicht und Tagesabschluss, öffnet die Bestellung (was lesbar ist) und beendet sie. Im echten Betrieb tritt das nur bei beschädigten Daten auf; die Testdaten enthalten absichtlich einen solchen Fall.

**Vorführung:** Mit den Testdaten: Die Annahme zeigt keinen Hinweis; der Inhaber sieht die Bestellung in Übersicht und Tagesabschluss, öffnet und beendet sie.

## Einordnung

- **Berührt:** ADR 0041 (Fehlpflege beim Lesen einzeln aussortieren, wird ergänzt) · `apps/web-staff/src/orders/OverviewNotes.tsx`, `OrdersView.tsx`, `today/DayNotes.tsx` · Regel 4 (Server entscheidet den Übergang) · Prototyp `inhaber-uebersicht`, `inhaber-tagesabschluss`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Reparatur beschädigter Daten

## Abnahmekriterien

- [x] 1 · Annahme zeigt nur noch „Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.“ ohne Daten (Übersicht, Heute, Suche, Ausfall-Stand; Sirat 2026-11-10, ersetzt „gar kein Hinweis“)
- [x] 2 · Inhaber sieht jede unvollständige Bestellung sicher in Übersicht und Tagesabschluss; keine geht lautlos verloren (Test)
- [ ] 3 · Inhaber öffnet das Lesbare und beendet die Bestellung über einen protokollierten Übergang — Beenden ja (Tagesabschluss); Öffnen fehlt: das Detail solcher Bestellungen antwortet mit einem Fehler, die Hinweise führen nur zum Tagesabschluss; vorgesehen war es (Sirat 2026-11-10); nachbauen oder streichen entscheidet Sirat
- [x] 4 · ADR 0041 durch `architect` ergänzt
- [x] 5 · Zwei-Tenant-Test für jede neue Route und Abfrage
- [x] 6 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; bei der Vorführung 2026-11-11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Ergänzung ADR 0041, Weg zum Beenden |
| 2 | `planner` | Schritte |
| 3 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 4 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 5 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `database-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 6 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

Vom `planner` nach der Entscheidung des `architect` und Sirats Freigabe.

## Arbeitszyklus

- [x] 1 · Planen — Kette freigegeben von Sirat am 2026-11-10
- [x] 2 · Testen zuerst — API, Kern, Oberfläche Inhaber und Annahme rot; einige Absicherungstests erst nach dem Code (im Bericht benannt)
- [x] 3 · Bauen — Tests grün; keine Migration
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `silent-failure-hunter` (zweimal) ohne Vorwissen; Blocker: keine; Lücken (Suche, Vortag, abgeschlossener Tag, gekürzt, Teilausfall) geschlossen
- [x] 5 · Verifizieren — `pnpm check` grün, E2E grün (heute.spec nachgelaufen 45/45)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

—

## Ergebnis

Inhaber sieht unvollständige Bestellungen mit Nummer in Übersicht und Tagesabschluss und beendet sie dort; Annahme zeigt nur „Inhaber verständigen“. Bekannte Restrisiken: Vorbestellung für einen späteren Tag erst an diesem Tag beendbar; ein kaputter Wert im Antwortschema kippt die Seite; „Öffnen“ fehlt (Kriterium 3 offen). Befund der Vorführung: Hinweis soll sich erledigen lassen, [AP-115](AP-115-hinweis-unvollstaendig-erledigen.md).

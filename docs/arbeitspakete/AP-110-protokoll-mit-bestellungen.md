# AP-110 · Protokoll mit Bestellungen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.22 — Nutzen: Inhaber sieht, was die Annahme an Bestellungen getan hat, und kann nachsehen warum
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-10 · **Fertig am:** —

## Ziel

> Als Inhaber will ich im Protokoll auch sehen, was die Annahme an Bestellungen geändert hat (stornieren, ändern, „nicht abgeholt“ usw.), und die Bestellung antippen können, damit ich sehe, was und warum storniert oder geändert wurde.

Heute zeigt das Protokoll (`packages/core/src/owner-log.ts`) nur Ereignisse ohne Bestellbezug. Neu kommen protokollwürdige Bestell-Ereignisse dazu, mit eigenem Bereich „Bestellungen“; Antippen öffnet die Bestellung im Inhaberbereich nur zum Lesen.

**Vorführung:** Am Tablet als Aushilfe eine Bestellung stornieren; am Handy steht sie im Protokoll, Antippen zeigt Bestellung und Grund.

## Einordnung

- **Berührt:** Regel 7 (Event-Log nur lesen) · Regel 8 (keine Personendaten in Logs) · AP-105 · Verlaufs-Leseweg der Annahme · Prototyp `inhaber-protokoll`, Abschnitt „Was die Annahme geändert hat“ in `inhaber-uebersicht`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Bestellungen im Inhaberbereich ändern oder stornieren

## Abnahmekriterien

- [x] 1 · Protokoll zeigt mindestens Storno (mit Grund und Person), Bestellung geändert, nicht abgeholt; Filter-Bereich „Bestellungen“
- [x] 2 · Antippen öffnet die Bestellung nur zum Lesen: Positionen, Summe, Verlauf mit Grund und Person
- [x] 3 · Verlaufs-Leseweg der Annahme wiederverwendet, nicht kopiert
- [x] 4 · Abschnitt „Was die Annahme geändert hat“ auf der Übersicht zeigt diese Einträge
- [x] 5 · Keine Personendaten von Kunden in Logs; `compliance-guard` ohne Befund
- [x] 6 · Zwei-Tenant-Test für jede neue Route und Abfrage
- [ ] 7 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt (Bestell-Ansicht im Inhaberbereich: Prototyp-Seite zuerst ergänzen oder Abweichung benennen)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

Vom `planner` nach der Freigabe.

## Arbeitszyklus

- [x] 1 · Planen — Kette freigegeben von Sirat am 2026-11-10
- [x] 2 · Testen zuerst — Schema, Kern, Route, Oberfläche rot wegen fehlender Lesewege und Bereiche
- [x] 3 · Bauen — Tests grün, Migration 0029 (Teilindex)
- [x] 4 · Prüfen — `code-reviewer` (zweimal), `react-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` (zweimal) ohne Vorwissen; Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` grün, E2E 607/607, `drizzle-kit check` ohne Befund
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- ~~Welche Bestell-Ereignisse sind protokollwürdig?~~ Beantwortet 2026-11-10: zusätzlich „Preis von Hand gesetzt“, nicht quittiert/übergeben. Namen nur bei diesen vier Ereignissen (ADR 0052 Nachtrag).

## Ergebnis

Protokoll-Bereich „Bestellungen“, Lese-Ansicht `/inhaber/protokoll/bestellung/:id`, Migration 0029. Offen: Bildschirm-Abgleich hell/dunkel (Kriterium 7) bei der Vorführung; Anwaltsfragen Q10 (b)–(d).

—

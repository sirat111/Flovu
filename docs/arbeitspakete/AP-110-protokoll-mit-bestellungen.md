# AP-110 · Protokoll mit Bestellungen

- **Status:** freigegeben
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Planen
- **Rang:** 2.22 — Nutzen: Inhaber sieht, was die Annahme an Bestellungen getan hat, und kann nachsehen warum
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich im Protokoll auch sehen, was die Annahme an Bestellungen geändert hat (stornieren, ändern, „nicht abgeholt“ usw.), und die Bestellung antippen können, damit ich sehe, was und warum storniert oder geändert wurde.

Heute zeigt das Protokoll (`packages/core/src/owner-log.ts`) nur Ereignisse ohne Bestellbezug. Neu kommen protokollwürdige Bestell-Ereignisse dazu, mit eigenem Bereich „Bestellungen“; Antippen öffnet die Bestellung im Inhaberbereich nur zum Lesen.

**Vorführung:** Am Tablet als Aushilfe eine Bestellung stornieren; am Handy steht sie im Protokoll, Antippen zeigt Bestellung und Grund.

## Einordnung

- **Berührt:** Regel 7 (Event-Log nur lesen) · Regel 8 (keine Personendaten in Logs) · AP-105 · Verlaufs-Leseweg der Annahme · Prototyp `inhaber-protokoll`, Abschnitt „Was die Annahme geändert hat“ in `inhaber-uebersicht`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Bestellungen im Inhaberbereich ändern oder stornieren

## Abnahmekriterien

- [ ] 1 · Protokoll zeigt mindestens Storno (mit Grund und Person), Bestellung geändert, nicht abgeholt; Filter-Bereich „Bestellungen“
- [ ] 2 · Antippen öffnet die Bestellung nur zum Lesen: Positionen, Summe, Verlauf mit Grund und Person
- [ ] 3 · Verlaufs-Leseweg der Annahme wiederverwendet, nicht kopiert
- [ ] 4 · Abschnitt „Was die Annahme geändert hat“ auf der Übersicht zeigt diese Einträge
- [ ] 5 · Keine Personendaten von Kunden in Logs; `compliance-guard` ohne Befund
- [ ] 6 · Zwei-Tenant-Test für jede neue Route und Abfrage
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

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- **Welche Bestell-Ereignisse sind protokollwürdig?** (angefragt 2026-11-10): Gesetzt sind Storno, Bestellung geändert, nicht abgeholt. Gehören weitere dazu, z. B. quittiert oder übergeben?

## Ergebnis

—

# AP-108 · Summe laut Bons bei den Zahlen des Tages

- **Status:** in Arbeit
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.20 — Nutzen: Inhaber sieht die Tagessumme auf einen Blick; kleinstes Paket
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-10 · **Fertig am:** —

## Ziel

> Als Inhaber will ich bei den Zahlen des Tages sehen, wie viel insgesamt bestellt wurde, damit ich den Tag einschätzen kann.

Übersicht und Tagesabschluss zeigen eine Zeile „Summe laut Bons, geliefert oder abgeholt“ mit dem Hinweis „Nicht das Geld in der Kasse.“ Reine Anzeige: fluvo kassiert weiter nicht.

**Vorführung:** Die Zahl in Übersicht und Tagesabschluss stimmt mit der Summe der gelieferten und abgeholten Bestellungen des Tages überein.

## Einordnung

- **Berührt:** ADR 0033 (fluvo kassiert nicht, bleibt) · [OFFEN] Q2 (Steuerberaterin) · Prototyp `inhaber-uebersicht`, `inhaber-tagesabschluss`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Kassensturz, Abrechnung, Zahlarten

## Abnahmekriterien

- [x] 1 · Betrag vom Server berechnet (Cents); stornierte und „nicht abgeholt“ zählen nicht; jede Bestellung nur an ihrem Geschäftstag (Sirat 2026-11-10)
- [x] 2 · Zeile und Hinweis in Übersicht und Tagesabschluss wie im Prototyp
- [x] 3 · `compliance-guard` bestätigt: reine Anzeige, kein Kassieren, ADR 0033 unberührt
- [x] 4 · Zwei-Tenant-Test für jede neue Route und Abfrage
- [x] 5 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichung: Kacheln „Storniert/Nicht abgeholt“ statt „Über die KI/Von Hand“ (schon vorher, offen bei Sirat)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst (Summen), Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

Vom `planner` nach der Freigabe.

## Arbeitszyklus

- [x] 1 · Planen — Kette freigegeben von Sirat am 2026-11-10
- [x] 2 · Testen zuerst — Schema, Kern, API, Oberfläche rot wegen fehlendem Feld; zwei Absicherungstests (Vorbestellung, Reklamation Folgetag) waren sofort grün
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer` (zweimal), `react-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` ohne Vorwissen, Blocker: keine; Doppelzählung über Tagesgrenze behoben
- [x] 5 · Verifizieren — `pnpm check` grün, `security-reviewer` ohne Befund, `pnpm audit --prod` sauber, Summe im Browser nachgerechnet
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

—

## Ergebnis

Tagessumme `completed_total_cents` in den Antworten von Übersicht und Tagesabschluss, nur Anzeige; `COMPLETED_STATES` in `packages/schemas`. Q2 um die Anzeige ergänzt. Offen: Testbestellungen zählen mit (wie die Anzahlen, Q44).

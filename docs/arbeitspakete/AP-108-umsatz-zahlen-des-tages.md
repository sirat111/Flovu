# AP-108 · Umsatz bei den Zahlen des Tages

- **Status:** freigegeben
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Planen
- **Rang:** 2.20 — Nutzen: Inhaber sieht den Tagesumsatz auf einen Blick; kleinstes Paket
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich bei den Zahlen des Tages sehen, wie viel insgesamt bestellt wurde, damit ich den Tag einschätzen kann.

Übersicht und Tagesabschluss zeigen eine Zeile „Summe laut Bons, geliefert oder abgeholt“ mit dem Hinweis „Nicht das Geld in der Kasse.“ Reine Anzeige: fluvo kassiert weiter nicht.

**Vorführung:** Die Zahl in Übersicht und Tagesabschluss stimmt mit der Summe der gelieferten und abgeholten Bestellungen des Tages überein.

## Einordnung

- **Berührt:** ADR 0033 (fluvo kassiert nicht, bleibt) · [OFFEN] Q2 (Steuerberaterin) · Prototyp `inhaber-uebersicht`, `inhaber-tagesabschluss`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Kassensturz, Abrechnung, Zahlarten

## Abnahmekriterien

- [ ] 1 · Betrag vom Server berechnet (Cents); stornierte und „nicht abgeholt“ zählen nicht
- [ ] 2 · Zeile und Hinweis in Übersicht und Tagesabschluss wie im Prototyp
- [ ] 3 · `compliance-guard` bestätigt: reine Anzeige, kein Kassieren, ADR 0033 unberührt
- [ ] 4 · Zwei-Tenant-Test für jede neue Route und Abfrage
- [ ] 5 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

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

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

—

## Ergebnis

—

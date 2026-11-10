# AP-109 · Lieferzone als benannter Ortsteil

- **Status:** freigegeben
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Planen
- **Rang:** 2.21 — Notwendigkeit: so arbeitet das Restaurant; die Annahme wählt die Zone beim Namen
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich Lieferzonen als benannte Ortsteile mit PLZ anlegen (z. B. „Musterstadt/Nord“, „Musterstadt/Süd“), damit die Annahme beim Bestellen die Zone beim Namen auswählt.

Sirats Entscheidung 2026-11-10: Eine Zone = ein Ortsteil mit genau einer PLZ, eigenem Namen, eigener Lieferzeit, Liefergebühr und Mindestbestellwert (die drei Felder bleiben wie heute). Zwei Zonen dürfen dieselbe PLZ haben; der Name unterscheidet sie. Heute hat eine Zone mehrere Orte (Pflege aus AP-103).

**Vorführung:** Zwei Zonen mit derselben PLZ anlegen; in der Annahme (Bestellung von Hand, Schritt Adresse) die Zone beim Namen wählen, Gebühr und Mindestwert stimmen; ein bekannter Straßenvorschlag führt weiter auf die richtige Zone.

## Einordnung

- **Berührt:** [OFFEN] Q47 (Pflegeregeln) · ADR 0041 (Lesewege) · AP-103 · `apps/web-staff/src/new-order/DeliveryFields.tsx` · Bestellung ändern (`amend`) · Prototyp `inhaber-lieferzonen`, `annahme-bestellung`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** bekannte Lieferorte (FA-24)

## Abnahmekriterien

- [ ] 1 · `architect` hat entschieden, wie es abgebildet wird (Datenmodell per neuer Migration oder Zone mit genau einem Ort erzwingen)
- [ ] 2 · Pflege: Zone mit Name, genau einer PLZ, Lieferzeit, Gebühr, Mindestwert; gleiche PLZ in zwei Zonen erlaubt, gleicher Name abgelehnt
- [ ] 3 · Annahme und Bestellung ändern zeigen die Liste der Zonennamen statt „PLZ Ortsteil“; bestehende Straßenvorschläge führen weiter auf die Zone
- [ ] 4 · Zwei-Tenant-Test für jede neue Route und Abfrage
- [ ] 5 · Prototyp `inhaber-lieferzonen` und `annahme-bestellung` vorher angepasst; ganzer Bildschirm dagegen abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Abbildung im Datenmodell, Folgen für ADR 0041 und Q47 |
| 2 | `planner` | Schritte |
| 3 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 4 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 5 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `database-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 6 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

Vom `planner` nach der Entscheidung des `architect` und Sirats Freigabe.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- **Zeitraster** (angefragt 2026-11-10): Der Block „Zeitraster“ aus dem Prototyp `inhaber-lieferzonen` (Lieferung 15 Min bis 2 Std, Abholung 10 Min bis 1 Std) fehlt in der App — behalten oder streichen?

## Ergebnis

—

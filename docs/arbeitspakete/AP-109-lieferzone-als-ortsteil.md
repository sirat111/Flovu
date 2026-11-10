# AP-109 · Lieferzone als benannter Ortsteil

- **Status:** in Arbeit
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.21 — Notwendigkeit: so arbeitet das Restaurant; die Annahme wählt die Zone beim Namen
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-10 · **Fertig am:** —

## Ziel

> Als Inhaber will ich Lieferzonen als benannte Ortsteile mit PLZ anlegen (z. B. „Musterstadt/Nord“, „Musterstadt/Süd“), damit die Annahme beim Bestellen die Zone beim Namen auswählt.

Sirats Entscheidung 2026-11-10: Eine Zone = ein Ortsteil mit genau einer PLZ, eigenem Namen, eigener Lieferzeit, Liefergebühr und Mindestbestellwert (die drei Felder bleiben wie heute). Zwei Zonen dürfen dieselbe PLZ haben; der Name unterscheidet sie. Heute hat eine Zone mehrere Orte (Pflege aus AP-103).

**Vorführung:** Zwei Zonen mit derselben PLZ anlegen; in der Annahme (Bestellung von Hand, Schritt Adresse) die Zone beim Namen wählen, Gebühr und Mindestwert stimmen; ein bekannter Straßenvorschlag führt weiter auf die richtige Zone.

## Einordnung

- **Berührt:** ADR 0053 · [OFFEN] Q47 (Pflegeregeln) · ADR 0041 (Lesewege) · AP-103 · `apps/web-staff/src/new-order/DeliveryFields.tsx` · Bestellung ändern (`amend`) · Prototyp `inhaber-lieferzonen`, `annahme-bestellung`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** bekannte Lieferorte (FA-24)

## Abnahmekriterien

- [x] 1 · `architect` hat entschieden, wie es abgebildet wird (Datenmodell per neuer Migration oder Zone mit genau einem Ort erzwingen)
- [x] 2 · Pflege: Zone mit Name, genau einer PLZ, Lieferzeit, Gebühr, Mindestwert; gleiche PLZ in zwei Zonen erlaubt, gleicher Name abgelehnt
- [x] 3 · Annahme und Bestellung ändern zeigen die Liste der Zonennamen statt „PLZ Ortsteil“; bestehende Straßenvorschläge führen weiter auf die Zone
- [x] 4 · Zwei-Tenant-Test für jede neue Route und Abfrage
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

Abbildung nach ADR 0053. Zwei Scheiben in diesem AP, nacheinander:

- **109a · Modell und Pflege:** Prototyp `inhaber-lieferzonen` zuerst anpassen (ohne Zeitraster). Neue Migration (`postal_code`, Unique-Index auf den Namen, Übernahme, `delivery_zone_areas` stillgelegt). Kern-Befehle: Zone mit PLZ, Name eindeutig, PLZ änderbar; Ort-Befehle und ihre Routen fallen weg. Lesewege auf Zonen; Ortsliste vorerst in heutiger Form mit Zonen-ID und Zonennamen. Seed mit zwei Zonen gleicher PLZ. Zwei-Tenant-Tests.
- **109b · Annahme und Ändern:** Prototyp `annahme-bestellung` zuerst anpassen. Antwortform mit `zone_id`/`name`; Hinweise bei mehrdeutiger PLZ; Grenzfall beim Ändern alter Bestellungen mit geteilter PLZ (Annahme wählt neu). E2E und Bildschirm-Abgleich.

## Arbeitszyklus

- [x] 1 · Planen — ADR 0053, Kette freigegeben von Sirat am 2026-11-10
- [x] 2 · Testen zuerst — 109a: Zuordnung, Schemas, Befehle, Seite, Migrationstest rot aus richtigem Grund
- [x] 3 · Bauen — 109a grün (Migration 0028, Pflege, Lesewege, Seed)
- [x] 4 · Prüfen — 109a: `code-reviewer`, `database-reviewer` (zweimal), `tenant-isolation-guard`, `react-reviewer`; Blocker: keine; Übernahme nur ohne Ortsteil, Abbruch bei doppelten Namen
- [x] 5 · Verifizieren — 109a: `pnpm check` grün, Seite im Browser gegen Prototyp (Aufbau, Texte, PLZ-Hinweis); E2E bis auf fremden Zutaten-Test grün
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- ~~**Zeitraster** (angefragt 2026-11-10): Der Block „Zeitraster“ aus dem Prototyp `inhaber-lieferzonen` fehlt in der App — behalten oder streichen?~~ Beantwortet 2026-11-10: streichen.
- ~~**Ganze PLZ:** Gilt eine Zone für die ganze PLZ, wenn sie die einzige Zone dieser PLZ ist?~~ Beantwortet 2026-11-10: ja.

## Ergebnis

109a (Modell und Pflege) gemergt: Migration 0028, ADR 0053, Journal-Test gegen still übersprungene Migrationen. 109b (Annahme und Ändern auf Zonennamen; beim Ändern gilt die gespeicherte Zone, Speichern gesperrt bis eine nicht mehr angebotene Zone neu gewählt ist). Offen: Bildvergleich hell/dunkel bei der Vorführung; E2E für „Zone neu wählen“ fehlt (Einheits- und Komponententests decken es).

—

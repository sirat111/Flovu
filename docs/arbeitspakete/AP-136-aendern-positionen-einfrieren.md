# AP-136 · Bestellung ändern: unveränderte Positionen bleiben eingefroren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Entscheidung 2026-11-13 zum Qualitätsaudit AP-130, Workstream WS-03, Befund E1-01)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans), Entscheidung am 2026-11-13
- **Phase:** Sichern
- **Rang:** 3.66 — Risiko: ein „aus“ geschaltetes Gericht blockiert heute jede Änderung, und unveränderte Positionen bekommen neue Preise
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Annahme-Kraft will ich eine offene Bestellung ändern können, ohne dass unveränderte Positionen neu bepreist oder wegen „momentan aus“ abgelehnt werden, damit der dem Kunden genannte Betrag stimmt und ich am Telefon nicht festhänge.

**Vorführung:** Bestellung anlegen, ein Gericht auf „momentan aus“ setzen und einen Preis ändern, dann eine Position ergänzen: Die alten Positionen behalten Preis und Stand, die Änderung geht durch.

## Einordnung

- **Berührt:** [FEST] Regel 4 und 5 (Server rechnet), Regel 7 (Ereignis-Log nur anfügen) · ADR 0022 (Bestellung ändern, Fassungen), Nachtrag nötig · FA-11, FA-12 (Einfrier-Zusage T4, T16)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Geschwindigkeit des Bestellwegs (WS-14), Zerlegen von `AmendPage.tsx` (AP-138)

## Abnahmekriterien

- [x] Eine offene Bestellung mit einem inzwischen „aus“ geschalteten Gericht lässt sich um eine Position ergänzen
- [x] Eine unveränderte Position behält nach einer Preisänderung ihren Preis und ihren eingefrorenen Stand
- [x] Neue und geänderte Positionen werden weiter gegen die aktuelle Karte aufgelöst
- [x] Nachtrag in ADR 0022 hält die Regel fest
- [x] Zwei-Tenant-Test; `pnpm check` am 2026-11-13: alles grün bis auf einen Datenbank-Test des Ereignis-Verteilers, der unter der Last dreier paralleler Pakete in die Zeitgrenze lief und einzeln wiederholt grün ist

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Regel „unverändert“ festlegen, Nachtrag ADR 0022 |
| 2 | Umsetzer-Agent im TDD-Ablauf, Skill `fluvo-core-domain` | Tests zuerst, dann Code |
| 3 | `code-reviewer`, `type-design-analyzer`, `react-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |

## Schritte

1. Entwurf: Woran erkennt der Server eine unveränderte Position?
2. Tests zuerst (Gericht nachträglich „aus“, Preis nachträglich geändert).
3. Bauen, prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Entscheidung Sirat 2026-11-13; Wellen ohne Einzelfreigabe angesagt am 2026-11-12
- [x] 2 · Testen zuerst — Entwurf durch `architect` ([entwurf-AP-136-aendern-positionen-einfrieren.md](entwurf-AP-136-aendern-positionen-einfrieren.md)); neue Tests in Schemas, Kern, Route und Tablet zuerst rot (Verweis unbekannt, alter Preis nicht gehalten, Änderung bei „aus“ abgelehnt)
- [x] 3 · Bauen — alle neuen Tests grün; fünf Tablet-Tests an die geänderte Anforderung angepasst (Verweis statt voller Position); `pnpm demo` zeigt den Fall im neuen Abschnitt 30
- [x] 4 · Prüfen — `code-reviewer`, `type-design-analyzer`, `react-reviewer`, `tenant-isolation-guard` ohne Vorwissen, Blocker: keine; drei Hinweise nachgezogen (Doppel-Verweis in der Vorschau, zwei Testnamen, erschöpfende Fallunterscheidung)
- [x] 5 · Verifizieren — `pnpm check` (siehe Abnahmekriterien); Ende-zu-Ende-Test „Bestellung ändern“ 23 von 23 grün; keine neue Abhängigkeit, keine Migration
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.
- Entscheidung: Darf die Menge eines Gerichts erhöht werden, das inzwischen „momentan aus“ ist? Vorläufig abgelehnt gebaut, an einer Stelle umstellbar (angefragt 2026-11-13).

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** Verweis-Form im Vertrag (`packages/schemas/src/amend-order.ts`, Vorschau-Kontext in `http/order-preview.ts`), Kern `amend-lines.ts`, `preview-amendment.ts`, `carried-quantity-rule.ts`, Route `apps/api/src/routes/order-preview.ts`, Tablet `amend-carry.ts` und `use-amend-preview.ts`, Demo-Abschnitt 30, Nachtrag in ADR 0022.
- **Geprüft:** Tests zuerst rot, dann grün; vier Prüfer ohne Blocker; Zwei-Tenant-Tests für Speichern und Vorschau.
- **Geänderte Anforderung in Tests:** fünf Stellen in `amend-ticket.test.ts`, `amend-ticket.removals.test.ts`, `amend-ticket.choices.test.ts` und `OrdersView.amend.test.tsx` erwarten jetzt den Verweis statt der vollen Position; zwei Testnamen angepasst.
- **Nicht gebaut:** Positionen, deren Gericht nicht mehr auf der Karte steht, sperren am Tablet weiter das Speichern. Aufheben verlangt, dass die Vorschau solche Positionen mitrechnet; eigenes Paket.
- **Nicht geprüft:** am Gerät; die Seite „Ändern“ hat keinen eigenen Komponententest für den neuen Vorschau-Weg (belegt am Hook und am Zettel).
- **Bekannt, unverändert:** Bei Lieferungen rechnet die Vorschau beim Ändern die heutige Liefergebühr, gespeichert bleibt die ursprüngliche.
- **Folge:** FA-11 und FA-12 um je einen Satz ergänzen; Scheibe S9 des Epics AP-138 kann nach dem Merge beginnen.

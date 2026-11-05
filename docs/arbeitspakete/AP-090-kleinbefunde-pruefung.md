# AP-090 · Kleinbefunde aus der Prüfung von AP-078

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Vorschlag Jarvis (Prüfung AP-078, 2026-11-04; alle schon vorher vorhanden)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** —
- **Rang:** 3.53 — Risiko: einzeln klein, zwei davon treffen den Betrieb (Punkte 1 und 2)
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme will ich keine Serverfehler und toten Bildschirme bei Randfällen, damit ich mich auf das Tablet verlassen kann.

## Einordnung

- **Berührt:** [FEST] Regeln 6 und 8 (Punkte 3, 5) · [OFFEN] Q63 (Punkt 1)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Einzeln nachgeprüft sind bisher nur Punkt 5 (`logger.ts` ohne `redact`) und Punkt 12. Vor dem Bau jeden Punkt am Code bestätigen, Überholtes streichen.

## Abnahmekriterien

Je Punkt behoben oder mit Grund gestrichen:

- [ ] 1 · Offenes Tablet mit altem Stand zeigt nach einem Update nur Fehler, bis es neu lädt (vor dem Live-Gang klären, Q63)
- [ ] 2 · Notizen und Kontaktfelder: Nullbyte endet in einem 500er; Notizen ohne Zeilenumbruch-Sperre
- [ ] 3 · Joins in `order-reads.ts` nicht zusätzlich an `tenant_id` gebunden (RLS hält heute dicht)
- [ ] 4 · Offen- und Erledigt-Liste prüfen nicht je Zeile; eine formwidrige Zeile kippt die Liste (Muster: `day-orders.ts`)
- [ ] 5 · Logger ohne zweite Schwärzung (`redact`), obwohl `fluvo-compliance` sie verlangt: nachziehen oder Skill per ADR ändern
- [ ] 6 · Personendaten-Hook erkennt `delivery_street` und `postal_code` nicht
- [ ] 7 · Wiederverwendeter Schlüssel ergibt 500 statt eines typisierten Codes (auch `completeDeliveryAddress`)
- [ ] 8 · UUID in Großbuchstaben: 500 statt `changed: false` in `amend-order.ts` und `append-order-event.ts`
- [ ] 9 · `completeDeliveryAddress` liest `role` nicht: Rollenrecht vor dem Fahrer-Bau klären
- [ ] 10 · Muster in `idempotency-key.ts` lässt ganze Wörter zu
- [ ] 11 · `CancelSheet`: kein `keepFocusInside`, und die Zurück-Taste schließt nur das Detailblatt
- [ ] 12 · `e2e/lieferung.spec.ts:1055`: `console.log` als Diagnose-Rest
- [ ] 13 · Wackel-Tests unter Last: prüfen, ob durch PR #72 erledigt. Dazu `e2e/heute.spec.ts:917`: Escape vor dem Laden der Tagesliste führt den Fokus auf die Überschrift (4 von 15 Läufen rot)
- [ ] 14 · Bestell-Notiz (`change-order-note.ts`, `create-order.ts`) lässt Steuer- und Unsichtbar-Zeichen außer Nullbyte durch; die App-Meldung behauptet Ablehnung. Regel wie bei Adressfeldern
- [ ] 15 · `POST /orders/:id/amend` und `/note` ohne Drossel, anders als `search` und `preview`
- [ ] 16 · `amend`-Route prüft die Pfad-ID nicht: 400 statt 404 wie die Nachbarrouten; Lade-Abfrage in `amend-order.ts` ohne zusätzlichen `tenant_id`-Filter

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Punkte bestätigen und bündeln |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer` + `tenant-isolation-guard` + `react-reviewer` | Prüfung |

## Braucht von Sirat

Code-Ansage.

## Ergebnis

Wird beim Abschluss ausgefüllt.

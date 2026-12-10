---
name: fluvo-core-domain
description: Invarianten und Muster des flovu-Kerns (packages/core) — Bestellung als Zustandsmaschine, createOrder als einziger Eingang, Events und Outbox über appendOrderEvent, Aufbau eines Kern-Befehls, Idempotenz, Geld in Cent — plus Wegweiser zu Dateien und Referenzen. Laden bei jeder Arbeit in packages/core oder wenn ein Modul mit Bestellungen, Status oder Events umgeht.
---

# flovu-Kern

Der Kern ist das Einzige, was Bestellungen anlegt, ändert und ihren Status setzt. Module sind Sichten darauf. Einzelthemen stehen in `referenz/` und werden nur bei Bedarf gelesen. Pfade ohne Paket meinen `packages/core/src/`.

## Invarianten und Muster

1. **Zustandsmaschine an einer Stelle.** Übergangstabelle und `canTransition` (`allowed | already_in_target | invalid`) stehen in `order-transitions.ts`, kein DB-Trigger; Statuswerte und die Mengen `OPEN_STATES`, `TERMINAL_STATES`, `COMPLETED_STATES` in `packages/schemas/src/order-status.ts`. „Offen“ und „beendet“ immer über diese Mengen, nie `status === 'received'` verdrahten: spätere Zwischenzustände werden eingeschoben (ADR 0015). Clients senden Absichten, die KI löst nie einen Übergang aus. Beispiel: `advance-order.ts`, Schreibweg `writeTransition` in `order-state-write.ts`.
2. **Merkmal statt Zustand.** Was neben dem Status gilt (quittiert, Gesamtpreis von Hand, Zahlung erfasst), ist eine eigene Spalte oder Tatsache mit eigenem Ereignis, kein neuer Status. Beispiel: `acknowledge-order.ts`.
3. **Ein Eingang.** Jeder Kanal ruft `createOrder` (`create-order.ts`). `channel` wird nur gespeichert, die Logik verzweigt nie danach, nur an `order_type` und Tenant-Einstellungen. Ausnahmen nur für Menschen hängen an der Art des Akteurs (`actorKindOf`), nie am Kanal.
4. **Eine Rechnung.** Vorschau, Anlegen und abgelegtes Angebot rechnen über `quoteOrderGoods` und `createOrderVerdict` (`order-quote.ts`), gebündelt in `priceOrderDraft` (`create-order.ts`). Keine zweite Preislogik (ADR 0040, 0070).
5. **Events nur über `appendOrderEvent`** (`packages/db/src/append-order-event.ts`), in derselben Transaktion wie die Zustandsänderung. Der Schreiber vergibt `seq` je Bestellung und legt die Outbox-Zeile in `event_dispatch` an; `order_events` bleibt reines INSERT/SELECT. Ein Ereignis entsteht nur bei tatsächlicher Änderung. Arten stehen in `OrderEventTypeSchema` (`packages/schemas/src/order-event.ts`). Payload personenfrei: nur IDs, Codes, Beträge, Zeiten, Flags.
6. **Aufbau eines Kern-Befehls:** `befehl(tx, input, deps: Clock & IdSource)`. `tx`, Uhr und ID-Erzeuger kommen herein (`deps.ts`); `withTenant` ruft der Aufrufer (`apps/api`, Jobs, Skripte), nicht der Befehl (ADR 0020); Ausnahmen sind Anmeldung und Einladung, die den Tenant erst aus einem Token ermitteln, und die Durchläufe je Tenant (`dispatch-pass.ts`). SQL im Kern filtert zusätzlich mit `TENANT` aus `sql-helpers.ts`. Ablauf: Eingabe per `safeParse` prüfen → Zeile mit `select … for update` sperren → unter der Sperre entscheiden → bedingtes `UPDATE` → Ereignis. Öffentlich wird ein Befehl erst über `index.ts`.
7. **Ergebnis-Typen statt Werfen.** Erwartbares kommt als `{ ok: false, error: '<code>' }` zurück, Erfolg als `{ ok: true, … }`, bei Wiederholung mit `changed: false`. Die Ergebnis-Union steht beim Eingabe-Schema in `packages/schemas`. Fremd, unbekannt und ungültig ergeben dasselbe `not_found` (RLS). Geworfen wird nur bei verletzter Invariante: `assertAffected` (0 Zeilen trotz Sperre) und `assertRecorded` (Änderung ohne neues Ereignis) in `sql-helpers.ts`.
8. **Idempotenz hat drei Formen.** Anlegen: `orders.idempotency_key`, „erster gewinnt“, die Wiederholung liefert die bestehende Bestellung mit heutigem Status. Übergang und Merkmal: Ziel schon erreicht → `changed: false` ohne Ereignis. Schlüssel am Ereignis: vor dem Schreiben `keyUseOf` (`sql-helpers.ts`); gehört er einer anderen Aktion → `idempotency_key_reused`, gleiche Aktion mit anderem Inhalt → `replay_mismatch` (`change-order-note.ts`).
9. **Geld in ganzen Cent**, Typ `Cents`. Preis und Steuer nur in `price.ts`, Zeilen und Summen nur in `order-pricing.ts`. Positionen werden eingefroren, Bestellungen hängen nie an der heutigen Karte. `total_cents` ist überall der zahlbare Betrag; die berechnete Summe liefert nur `computedTotalOf` (ADR 0048).
10. **Personendaten nur in Klasse-a-Tabellen** (`order_customer_details`, `order_item_notes`), nie im Ereignis; dort höchstens ein Flag oder eine Anzahl (ADR 0016). Die Rufnummer verlässt den Kern auf keinem Listen- oder Suchweg (ADR 0038).
11. **Rolle ≠ Akteur.** Der Rechte-Guard bekommt die Rolle (`menu-edit-role.ts`, `cancel-right.ts`), das Ereignis den Akteur als ID (`packages/schemas/src/actor.ts`). Beides setzt der Server aus der Sitzung, nie der Client. Tatsachen wie „Zahlung erfasst“ leitet der Befehl selbst ab (`collection-fact.ts`), nie aus der Eingabe.
12. **Rechte und Regeln als reine Funktionen** ohne DB und Uhr: `cancel-right.ts`, `amend-right.ts`, `end-reason-rule.ts`, `zone-assignment.ts`.
13. **Lesewege schreiben nie** und kippen nicht wegen einer kaputten Zeile: Zeile bauen, per `safeParse` gegen das Lese-Schema prüfen, sonst einzeln und personenfrei aussortieren (ADR 0041). Beispiel: `day-orders.ts`, `order-list-rows.ts`.
14. **Sperr-Reihenfolge einhalten** (Bestellzeile, Tagesabschluss-Lock, Lock des Ereignis-Schreibers): siehe Kopfkommentar von `business-day-gate.ts`.
15. **Module** hängen nur über Ereignisse am Kern: Anmeldung in `event-registry.ts`, Zustellung mindestens einmal durch `dispatch-pass.ts` (ADR 0056). `hasEntitlement` (`entitlement.ts`) ist heute eine Naht, die immer `true` liefert.

Tests liegen in `packages/core/test/`; Datenbank-Tests enden auf `.db.test.ts`.

## Wegweiser: Thema → Code

| Thema | Dateien in `packages/core/src` |
|---|---|
| Anlegen, Vorschau, abgelegtes Angebot | `create-order.ts`, `order-quote.ts`, `preview-order.ts`, `order-lines.ts`, `order-revision-write.ts`, `saved-quotes.ts` |
| Preis, Steuer, Obergrenzen | `price.ts`, `order-pricing.ts`; Konstanten `MAX_*` in `packages/schemas/src/create-order.ts` |
| Übergänge, Storno, Gründe | `order-transitions.ts`, `advance-order.ts`, `cancel-order.ts`, `end-reason-rule.ts` |
| Ändern, Fassungen, Notiz, Adresse nachtragen | `amend-order.ts`, `amend-lines.ts`, `preview-amendment.ts`, `change-order-note.ts`, `complete-delivery-address.ts` |
| Quittieren, Nachdruck | `acknowledge-order.ts`, `record-reprint-decision.ts`, `request-reprint.ts` |
| Wunschzeit, Geschäftstag | `order-time.ts`, `reschedule-order.ts`, `business-date.ts` |
| Liefergebiet | `zone-assignment.ts`, `delivery-terms.ts`, `delivery-zone-*.ts` |
| Öffnungszeiten | `opening-hours-rule.ts`, `opening-state.ts`, `opening-hours-commands.ts` |
| Speisekarte pflegen und lesen | `menu-*-commands.ts`, `menu-edit-role.ts`, `variants.ts`, `ordering-menu.ts`, `menu-item-suggestions.ts` |
| Angebote, Kombis | `offer-*.ts`, `update-offer.ts`, `combo-*.ts`, `update-combo-offer.ts` |
| Tagesabschluss, Kassierung | `close-business-day.ts`, `business-day-gate.ts`, `record-collection.ts`, `settle-shift.ts` |
| Lesewege | `order-reads.ts`, `day-orders.ts`, `order-list-rows.ts`, `order-history.ts`, `owner-log.ts` |
| Outbox, Module, Takte | `dispatch-pass.ts`, `event-registry.ts`, `timer-pass.ts` |
| Import (Karte, Zonen, Zeiten) | `plan-*-import.ts`, `import-menu.ts`, `import-delivery-setup.ts` |
| Kundeneintrag, Löschung | `remember-customer.ts`, `erase-customer-data.ts`, `retention-*.ts` |

## Wegweiser: Thema → Referenz im Skill

| Wenn die Aufgabe … berührt | Lies |
|---|---|
| Event-Log, `seq`, Schlüssel am Ereignis, Outbox, neue Ereignisart | [referenz/ereignisse.md](referenz/ereignisse.md) |
| Zustände, Storno-Recht, Gründe, Merkmale, Tagesabschluss-Sperre | [referenz/zustaende.md](referenz/zustaende.md) |
| `createOrder`, Vorschau, Urteil, Preisformeln, Extras, „Ohne“, Gesamtpreis von Hand, Zone, Öffnungszeit | [referenz/anlegen-und-rechnung.md](referenz/anlegen-und-rechnung.md) |
| `amendOrder`, Fassungen, Notiz, Nachdruck-Entscheidung | [referenz/aendern.md](referenz/aendern.md) |
| Listen, Detail, Verlauf, Suche | [referenz/lesewege.md](referenz/lesewege.md) |

Zu Speisekarte, Angeboten, Kombis und Import gibt es keine Referenzdatei: maßgeblich sind die Kopfkommentare der Dateien oben und die ADRs.

## ADRs (Inhalt dort, nicht hier)

`docs/decisions/`: 0015 Zustandskette · 0016 Datenklassen · 0020 core → db · 0021/0022 Kopf, Fassungen, Spalten-Grant · 0023/0033 Zahlung, Tagesabschluss · 0038 Suche · 0040 eine Rechnung · 0041 Lesewege · 0048 Gesamtpreis von Hand · 0049 „Ohne“ · 0053 Lieferzone · 0054/0055 Größen, Pflichtauswahl · 0056 Ereignis-Weg · 0057 Import · 0065/0070 Angebote · 0066 Kundeneintrag.

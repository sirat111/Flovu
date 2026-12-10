# Referenz: Event-Log und Outbox

Nur lesen, wenn die Aufgabe das Log, Schlüssel am Ereignis, eine neue Ereignisart oder den Verteiler berührt. Maßgeblich bleibt der Code: `packages/db/src/append-order-event.ts`, `packages/schemas/src/order-event.ts`, `packages/core/src/dispatch-pass.ts`, ADR 0056.

## `appendOrderEvent(tx, input)`

- Die ganze Eingabe wird mit `OrderEventInputSchema.parse` (`.strict()`) geprüft, bevor etwas geschrieben wird; eine ungültige Eingabe wirft und hinterlässt keine Zeile. Felder in snake_case wie Schema und Spalten.
- Ergebnis ist eine Union mit drei Fällen: `recorded`, `already_recorded`, `idempotency_key_reused`. Der Schreiber wirft bei einem fremden Schlüssel **nicht**, er meldet ihn; der Befehl entscheidet.
- **`seq` je Bestellung lückenlos:** Advisory-Lock je (Tenant, Bestellung), dann `max(seq) + 1`. Reines „max+1 mit Retry“ ohne Lock konvergierte unter Last nicht. Der partielle Unique-Index mit begrenztem Retry im Savepoint ist nur die zweite Sicherung. Kein `BIGSERIAL`: eine globale Folge verriete das Volumen anderer Tenants.
- **Ohne `order_id`** bleibt `seq` null (CHECK `(order_id is null) = (seq is null)`), kein Lock.
- Reihenfolge bestimmt immer `seq`, nie `occurred_at` allein.
- Die Bestell-ID wird klein geschrieben verglichen (`canonicalOrderId`), sonst wäre eine Wiederholung mit großgeschriebener UUID ein anderes Ereignis.
- Die Spalte `type` ist `text` ohne Werte-CHECK; der Grenzschutz ist die Zod-Union.
- Jedes neu aufgezeichnete Ereignis bekommt im selben Savepoint seine Zeile in `event_dispatch`; eine Wiederholung nicht.

## Schlüssel am Ereignis

- Gleicher `idempotency_key` **und** gleiche Art **und** gleiche Bestellung = Wiederholung → `already_recorded`, keine neue `seq`. Weicht Art oder Bestellung ab → `idempotency_key_reused`. Die Payload wird dabei nicht verglichen.
- Ein Befehl, der vor dem Ereignis schon schreibt (Status, Fassung, Kundendaten), prüft den Schlüssel deshalb **vorher** mit `keyUseOf` (`sql-helpers.ts`): `other` → typisiert `idempotency_key_reused`, nichts geschrieben; `same` → Wiederholung.
- Trifft `already_recorded` oder `idempotency_key_reused` trotzdem erst nach einer Änderung ein, lief derselbe Schlüssel gleichzeitig in zwei Anfragen. `assertRecorded` wirft dann `ConcurrentKeyUseError`; nur der Wurf rollt das Geschriebene zurück, die HTTP-Schicht erkennt daran einen wiederholbaren Konflikt.
- Ein Befehl, der nur das Ereignis schreibt, darf das Ergebnis des Schreibers direkt auswerten (Beispiel `record-reprint-decision.ts`). Soll eine Wiederholung mit anderem Inhalt auffallen, vergleicht der Befehl selbst gegen das Gespeicherte und meldet `replay_mismatch`.

## Ereignisarten und Payload

- Die Union `OrderEventTypeSchema` trägt auch Arten ohne Bestellbezug (Karte, Zonen, Öffnungszeiten, Anmeldung, Geräte, Tenant). Nur `order.*`, `consent.recorded` und `customer_data.erased` haben `order_id` und `seq`.
- Namen sind bedeutungsstabil: `order.delivered` heißt „Lieferung abgeschlossen“, auch wenn später Zustände davor eingeschoben werden. Das Log protokolliert Tatsachen, nicht den Graphen.
- Payload personenfrei: IDs, Rollen, Beträge, Zeiten, feste Codes, Flags, Anzahlen. Nie Name, Adresse, Freitext, PIN oder Token. Auch Namen von Stammdaten (Gericht, Zutat, Angebot, Feiertag) stehen nicht im Payload; ein Leser liest sie live über die ID (ADR 0052). So bleibt das Protokoll unveränderlich und der Name pflegbar.
- Jedes Übergangs-Ereignis trägt `from` und `to`, dazu höchstens `reason_code`. Freitext zum Grund liegt getrennt in `order_customer_details.end_reason_note`.
- Die enge Payload-Form prüft der schreibende Befehl (Beispiele `ManualTotalSchema`, `MinimumOrderWaiverSchema`). Leser nutzen `safeParse` mit Vorgabewerten: ältere Ereignisse ohne ein später ergänztes Feld gelten als „nicht gesetzt“, eine Abweichung wird gemeldet statt den Lauf abzubrechen.
- Akteur: `user:<uuid>`, `device:<uuid>`, `voice` oder `system` (`packages/schemas/src/actor.ts`), nie ein Name.
- Jede neue `order.*`-Art muss für den Verlauf entschieden werden: Positivliste `OrderHistoryEventTypeSchema` oder `HISTORY_EXCLUDED_EVENT_TYPES` in `packages/schemas/src/http/history-reads.ts`; ein Test erzwingt das.
- Pflege-Befehle der Karte tragen ihre Idempotenz meist im Zustand (`changed`); wo ein Schlüssel mitläuft, wird die frühere Anlage aus dem Protokoll gelesen (Beispiel `earlierCreation` in `menu-item-commands.ts`).

## Outbox und Verteiler (ADR 0056)

- Der Zustell-Zustand steht in `event_dispatch` (`pending | dispatched | failed`, dazu Versuchszähler und Fehlercode, nie eine Meldung), getrennt von `order_events`, weil dort kein `UPDATE` erlaubt ist.
- `dispatch-pass.ts`: je Tenant mit offener Arbeit eine `withTenant`-Transaktion, ein begrenzter Stapel fälliger Zeilen (`SKIP LOCKED`), je Bestellung nach `seq` aufsteigend an die Handler. Jedes Ereignis läuft in einem eigenen Savepoint: wirft ein Handler, verschwinden nur dessen Wirkungen. Die Fehlerbuchführung läuft in einer zweiten kurzen Transaktion (`dispatch-bookkeeping.ts`).
- Handler bekommen die Transaktion des Tenants herein, setzen nie selbst Tenant-Kontext und müssen idempotent sein (Zustellung mindestens einmal). Ein Modul ruft nie ein anderes Modul.
- Zeitgetriebene Arbeit eines Moduls ist ein Takt (`ModuleTimer` in `event-registry.ts`, Lauf in `timer-pass.ts`), kein Ereignis.

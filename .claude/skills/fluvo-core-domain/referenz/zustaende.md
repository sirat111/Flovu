# Referenz: Zustände, Storno, Gründe, Merkmale

Nur lesen bei Arbeit an Übergängen, Storno, Endgründen, Merkmalen oder der Tagesabschluss-Sperre. Maßgeblich: `order-transitions.ts`, `advance-order.ts`, `cancel-order.ts`, `cancel-right.ts`, `end-reason-rule.ts`, `acknowledge-order.ts` in `packages/core/src`, ADR 0015 und 0023.

## Kette im Piloten

```
received → delivered | handed_over | ended_unpaid | cancelled
delivered, handed_over → cancelled
```

- `received` ist der einzige offene Zustand. Küchen- und Fahrer-Zustände werden später zwischen `received` und die Enden eingeschoben, ohne Daten-Rückbau; deshalb hängt nichts an Einzelwerten, sondern an `OPEN_STATES` / `TERMINAL_STATES`.
- `delivered` ist terminal, ein „Abgerechnet“ gibt es im Piloten nicht.
- `ended_unpaid` ist ein eigener Endzustand mit eigenem Ereignis, kein Storno mit Grund: wirtschaftlich verschieden (Schwund gegen Annullierung). Von dort und von `cancelled` geht nichts weiter.
- `COMPLETED_STATES` (`delivered`, `handed_over`) sind die Enden mit Übergabe; ausdrücklich aufgezählt, damit ein neues Ende nicht stillschweigend als Übergabe zählt.
- Die Statusspalte ist `text` mit CHECK, kein Postgres-`ENUM`; erweitert wird per Migration.

## Zwei Befehle statt eines generischen

- `advanceOrder` führt aus `received` in `delivered`, `handed_over` oder `ended_unpaid`; `cancelOrder` ist der eigene Storno-Pfad. Der Client nennt nie frei einen Zielzustand.
- Ablauf in beiden: Schema → Zeile sperren → `canTransition` (`already_in_target` → `changed: false`, `invalid` → `invalid_transition` mit `from`/`to`) → Recht und Grund → Schlüssel mit `keyUseOf` → `writeTransition`.
- `writeTransition` (`order-state-write.ts`): bedingtes `UPDATE … WHERE status = from`, optional Freitext per Upsert in `order_customer_details.end_reason_note`, genau ein Ereignis mit `{ from, to, reason_code? }`.
- Die Grund-Pflicht bei `ended_unpaid` steht bewusst nicht im Schema, sondern in `checkEndReason`, damit ein fehlender Grund `reason_required` ergibt und nicht `invalid_input`.

## Storno-Recht (`mayCancel`)

- Das Recht hängt am Merkmal „Zahlung erfasst“, nicht allein am Zustand. Aus `received`: Annahme nur ohne erfasste Zahlung, Inhaber immer. Aus `delivered` / `handed_over`: nur Inhaber. Aus `ended_unpaid` / `cancelled`: `invalid` (der Übergang selbst ist ungültig, nicht verboten).
- „Zahlung erfasst“ leitet `cancelOrder` unter der Zeilensperre selbst aus `order_collections` ab (`cashCollectionExists`). Das strikte Eingabe-Schema lehnt ein vom Client gemeldetes `payment_recorded` ab.
- Storno aus einem Ende mit Übergabe geht nur bis zum Tagesabschluss des Geschäftstags der Bestellung, danach `day_closed`.

## Gründe (`end-reason-rule.ts`, `packages/schemas/src/order-end-reason.ts`)

- Der Grund ist ein Code aus einer Literal-Union, getrennt für `ended_unpaid` und `cancelled`. Im Ereignis steht nur der Code.
- Freitext ist nur bei `sonstiges` erlaubt; zu einem anderen Code wird er abgelehnt (`invalid_reason`), nicht still verworfen. Er ist Klasse a und steht nie im Ereignis.
- `reklamation` ist dem Inhaber vorbehalten und nur aus einem Ende mit Übergabe gültig.
- Die Verweisform `tenant_end_reason:<uuid>` ist Vorsorge auf der Ereignis-Seite; die Befehle nehmen sie noch nicht an.

## Merkmale am Beispiel `acknowledged`

- Unabhängige Ja/Nein-Merkmale statt einer mehrwertigen Union: „unquittiert gedruckt“ ist ein eigenes Merkmal, kein dritter Wert, abgeleitet aus dem Ereignis `order.printed_unacknowledged` (`record-unacknowledged-print.ts`); sonst ließe sich eine spätere Quittierung nicht mehr darstellen.
- Reihenfolge unter der Sperre: `not_found` → Schlüssel → **Merkmal schon gesetzt → `changed: false`** → erst dann die Offen-Prüfung (`not_open`). Umgekehrt würde ein Doppeltipp auf eine inzwischen beendete Bestellung zum Fehler.
- Kein Zeitstempel am Kopf: der Zeitpunkt steht in `order_events.occurred_at`.
- Der Befehl liest `channel` nie. Dass eine Hand-Bestellung schon quittiert ist, entscheidet die Eingangsschicht und übergibt `acknowledged: true` an `createOrder`; das Feld kommt nie aus dem HTTP-Body und nie aus den Function-Call-Argumenten der KI.

## Tagesabschluss und Sperren (ADR 0023, 0033)

- `closeBusinessDay` darf nur der Inhaber, nicht für einen künftigen Tag, und nur wenn keine fällige Bestellung mehr offen ist; sonst kommen die offenen Bestellungen als IDs zurück. Das System beendet nie selbst eine Bestellung.
- Ein abgeschlossener Geschäftstag nimmt keine neue Bestellung an: `createOrder` prüft das in `isBusinessDayClosedForNewOrders` → `day_closed`.
- Alle drei Wege teilen einen Advisory-Lock auf (Tenant, Geschäftstag) (`closing-lock.ts`): der Abschluss exklusiv, die Anlage geteilt, der Endzustands-Storno exklusiv. Reihenfolge, deadlockfrei: Abschluss erst Lock, dann offene Zeilen; Storno erst seine Endzustands-Zeile, dann Lock; Anlage nimmt den Lock, bevor sie irgendeine Zeile sperrt oder schreibt. Eine Gesprächssperre (`saved-quotes.ts`) kommt immer vor diesem Lock.
- `business_date` wird als Text gelesen und in SQL als `date` verglichen: ein pg-`date` verrutscht als JS-`Date` um einen Tag.

## Veränderlicher Kopf (ADR 0021, 0022)

`orders` ist der veränderliche Kopf; die Laufzeitrolle darf nur eine freigegebene Spaltenliste ändern, Belegspalten bleiben unveränderlich. Eine neue änderbare Spalte braucht deshalb eine Migration mit eigenem Spalten-Grant.

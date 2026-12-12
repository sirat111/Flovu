# Referenz: Anlegen, Vorschau, Rechnung

Nur lesen bei Arbeit an `createOrder`, Vorschau, Urteil, Preisen, Extras, „Ohne“, Gesamtpreis von Hand, Zone oder Öffnungszeit. Maßgeblich: `create-order.ts`, `order-quote.ts`, `order-lines.ts`, `order-pricing.ts`, `price.ts` in `packages/core/src`, `packages/schemas/src/create-order.ts`, ADR 0040, 0048, 0049, 0053, 0065, 0070.

## Ablauf von `createOrder`

1. Eingabe mit `CreateOrderInputSchema` prüfen → sonst `invalid_input`, nichts geschrieben.
2. Wiederholung: gibt es zu `idempotency_key` schon eine Bestellung, kommt sie mit ihrem **heutigen** Status zurück, auch nach Folgestatus oder Storno und auch wenn sich die Karte geändert hat.
3. `priceOrderDraft`: Zeit-Raster → Tagesabschluss-Tor (`day_closed`) → Rechnung (`quoteOrderGoods`) → Urteil (`createOrderVerdict`).
4. `expected_total_cents` gesetzt und ungleich zahlbar → `total_changed` mit dem neuen Betrag: angelegt wird nur, was vorgelesen wurde (ADR 0070).
5. Im Savepoint: Bestellnummer, Kopf, Fassung 1 (`writeOrderRevision`), Kundendaten, `order.created`, Einwilligung. Kollidiert der Schlüssel mit einer parallelen Anlage, rollt der Savepoint zurück und die bestehende Bestellung wird nachgelesen („erster gewinnt“).

Dazu:

- Die Eingabe ist eine diskriminierte Union auf `order_type`: Lieferadresse bei `delivery` Pflicht, sonst per `.strict()` verboten.
- Ein fehlender Name sperrt nie. Ob einer erwartet wird, meldet nur die Vorschau als `contact_name_expected` (`contact-name-rule.ts`), neben Rechnung und Urteil, nicht darin.
- Lücken in der Bestellnummer nach einem Rollback sind hinnehmbar; die lückenlose Reihenfolge trägt `order_events.seq`.
- Der Geschäftstag folgt Zeitzone und Tagesgrenze des Tenants, bei einer Vorbestellung dem Wunschtermin (`orderBusinessDateOf`). Derselbe Geschäftstag gilt für Tor, Tagespreis und `orders.business_date`.

## Urteil: feste Reihenfolge der ersten Ablehnung

geschlossen (`closed`) → Wunschzeit vorbei (`requested_time_past`) → noch kein Ort (`incomplete: 'delivery_place_missing'`) → Lieferung (`outside_delivery_area`, `delivery_unavailable`) → Position (`not_found`, `item_unavailable`, `price_missing`, Wahl-Fehler) → Kombi-Wahl → `below_minimum_order` → Obergrenzen (`invalid_input`) → gesetzter Betrag (`manual_total_exceeds_limit`).

- `closed` gilt für alle Bestellarten und wird von keiner Ausnahme aufgehoben. Bei einer Wunschzeit zählt die Öffnung zu diesem Zeitpunkt.
- `incomplete` ist kein Fehlercode, sondern ein Zustand der Vorschau: Lieferung ohne gewählten Ort wird trotzdem bepreist, die Zone nie geraten. `createOrder` erreicht ihn nie (dort wirft er als Programmfehler).
- Der Mindestbestellwert wird gegen den **Warenwert ohne Gebühr** geprüft, nach Kombipreis.
- Die Ausnahme `waive_minimum_order` hebt nur den Mindestbestellwert auf, nie eine andere Ablehnung.

## Personen-Ausnahmen

Mindestwert-Ausnahme, Gesamtpreis von Hand und fehlende Straße oder Hausnummer sind nur bei Akteur-Art `staff` (`user:<uuid>`) erlaubt; das prüft die Verfeinerung im Eingabe-Schema, sonst `invalid_input`. Keine Rollenprüfung im Kern. Eingangsformen für KI und Website lassen diese Felder weg; das Function-Call-Schema der KI kennt sie nie. Eine Kombi wählen dürfen `staff` und `voice`, sonst `combo_not_allowed`; die KI nennt nur die `offer_id`, die Positionen ordnet `saveConversationQuote` zu (ADR 0065, Nachtrag 2026-12-12).

## Preisformeln

- `line_total = effektiver Stückpreis × Menge`; effektiver Stückpreis = Variantenpreis + Aufpreise der Wahl + Aufpreise der Extras − Ausgleich (`effectiveUnitPriceCents`).
- Steuer: brutto mit enthaltener USt je Zeile, Satz des Gerichts in Basispunkten, kaufmännisch gerundet ohne Gleitkomma (`includedTax`). Die Gesamtsteuer ist die Summe der je Zeile gerundeten Steuer, nicht auf die Summe gerundet. Extras erben den Satz der Position. Brutto ist eine Bauannahme (`docs/open-questions.md`).
- Obergrenzen als Konstanten `MAX_*` in `packages/schemas/src/create-order.ts`. Die Einzelpreis-Grenze gilt gegen den effektiven Stückpreis, damit sie sich nicht über Extras umgehen lässt (`exceedsOrderLimits`).
- Fehlt der Aufpreis eines Extras für die gewählte Größe → `price_missing`, nie stille 0 €. Unbekannt, fremd, artikelfremd oder archiviert → `not_found`; `not_found` gewinnt vor `price_missing`.
- Snapshots in `order_items` (Extras, weggelassene Zutaten) sind Belegdaten und deterministisch sortiert: per UTF-16-Code-Unit statt `localeCompare`, damit sie auf jedem Rechner gleich entstehen (`compareOptions`).

## „Ohne“-Zutaten (ADR 0049)

Weglassen allein macht nicht billiger. `Ausgleich = min(Σ credit_cents der weggelassenen Zutaten, Σ Aufpreise der Extras)` (`creditCentsOf`); der Preis fällt nie unter den der Variante, und der Ausgleich mindert nur Extras, nie die Pflichtauswahl (ADR 0055). Die Eingabe trägt nur die Auswahl, nie einen Betrag. Der gekappte Ausgleich je Stück wird in `order_items` eingefroren.

## Gesamtpreis von Hand (ADR 0048)

- `total_cents` in Kopf, Fassung, Ereignis und allen Leseformen ist der **zahlbare** Betrag. Die berechnete Summe heißt immer `computed_total_cents` und kommt nur aus `computedTotalOf`.
- Mindestwert und Obergrenzen prüfen die berechnete Rechnung; der gesetzte Betrag wird zuletzt geprüft und hebt keine Ablehnung auf. Gleich der berechneten Summe = keine Ausnahme (`NULL`). 0 € ist erlaubt.
- CHECKs in `packages/db/src/schema/orders.ts` sichern das als Boden.
- `tax_cents` je Position bleiben berechnet; die fiskalische Behandlung ist offen (`docs/open-questions.md`).
- In `order.created` steht das Merkmal immer ausdrücklich (`ManualTotalSchema`); Verlauf und Listen zeigen nur Ja/Nein, nie Beträge.

## Zone und Öffnungszeit

- Zuordnung Adresse → Zone ist deterministisch über PLZ und Zonenname (`zone-assignment.ts`, ADR 0053), nie per Geocoder. Nicht eindeutig → `ambiguous`; `resolveDeliveryTerms` macht daraus `outside_delivery_area`. Wer die Fälle unterscheiden muss (Annahme, KI-Rückfrage), nimmt `checkDeliveryZone`.
- Eine Zone ohne Gebühr oder Mindestbestellwert liefert nicht: `delivery_unavailable`.
- Öffnung: Fenster `[open, close)`, ein Fenster über Mitternacht zählt zum Tag seines Beginns (`opening-hours-rule.ts`). `amendOrder` prüft die Öffnungszeit nicht.

# 0048 · Gesamtpreis von Hand als Merkmal der Bestellung, festgehalten im Anlege-Ereignis, nur für Personen (AP-077)

- **Status:** angenommen (2026-11-02, mit Abschluss von Scheibe A1 — Vorführung von Sirat bestätigt)
- **Datum:** 2026-11-02
- **Stufe:** [STACK] — technische Umsetzung von [ADR 0046](0046-gesamtpreis-von-hand.md) innerhalb von [FEST] Regel 3 (ein Eingang), Regel 4 (Zustandsmaschine), Regel 5 (Beträge rechnet der Server), Regel 7 (Event-Log nur anfügen), Regel 8 (keine Personendaten) und [FEST 11] (die KI sagt nichts zu, was Geld kostet). **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Jarvis (Weichen Datenmodell und Ereignis, 2026-11-02), von Sirat mit dem Plan von AP-077 freigegeben (2026-11-02, Fragen F1–F8 wie empfohlen); Entwurf `architect`, Gegenentwurf `planner`

## Anlass

ADR 0046 legt die Produktregeln fest: jede angemeldete Annahme-Kraft und der Inhaber dürfen den Gesamtpreis setzen, ohne Grenze und ohne Grund; der Mindestbestellwert gilt gegen die berechnete Summe. Sirat hat am 2026-11-02 ergänzt: **Die Liefergebühr ist im gesetzten Gesamtpreis enthalten** — der gesetzte Betrag ist das, was der Kunde zahlt.

Offen war, wie die Ausnahme im Kern, im Datenmodell und im Event-Log geführt wird, ohne dass der Kern Kanäle kennt, ohne die berechnete Summe zu verlieren und ohne dass irgendeine Anzeige einen falschen Betrag nennt. Dazu kommt eine Lücke: Die Änderungsroute `POST /orders/:id/amend` ist live; `amendOrder` rechnet die Summe neu und würde einen gesetzten Preis still überschreiben.

Der erste Entwurf dieses ADR (`architect`) hielt `total_cents` als berechnete Summe fest und sah ein eigenes Ereignis `order.price_overridden` vor. Der Gegenentwurf (`planner`) ließ `total_cents` „was der Kunde zahlt“ bedeuten und hielt die Ausnahme im Payload von `order.created` fest. Jarvis hat beide Weichen zugunsten des Gegenentwurfs entschieden; Sirat hat den Plan damit freigegeben.

## Entscheidung

1. **Merkmal, kein Zustand.** Ein gesetzter Gesamtpreis ist ein Betrag an der Bestellung, kein Zustand der Zustandsmaschine — wie das Quittieren ([ADR 0010](0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md), K3). Er bewegt keine Bestellung vorwärts und hat keinen eigenen Übergang.

2. **Berechtigung über den Akteur, nie über den Kanal.** `createOrder` nimmt `manual_total_cents` (Cent, ganzzahlig, `>= 0`) optional an. Die Verfeinerung am Eingabeschema lässt das Feld nur bei Akteur-Art `staff` (`actorKindOf === 'staff'`, `user:<uuid>`) zu — dieselbe Regel wie für `waive_minimum_order`, verallgemeinert auf „jede Personen-Ausnahme nur für `staff`“. Abgelehnt für `voice`, `system` und `device:`. Künftige Eingangsformen für Voice und Website entstehen per `.omit(...).strict()` ohne das Feld; das Function-Call-Schema der KI kennt es nie ([FEST 11]). Rollen `owner` und `annahme` sind beide `user:` und dürfen beide (ADR 0046); im Kern gibt es keine Rollenprüfung.

3. **Eine Rechnung** ([ADR 0040](0040-quoteorder-eine-rechnung.md)). Das Urteil wird zu `createOrderVerdict(quote, { waiveMinimumOrder?, manualTotalCents? })` und liefert zusätzlich den zahlbaren Betrag und das Merkmal; Vorschau und `createOrder` nutzen dasselbe Urteil.
   - Mindestbestellwert und Obergrenzen (je Position, je Bestellung) prüfen die **berechnete** Rechnung. Ein gesetzter Betrag hebt keine Ablehnung auf und löst keine aus.
   - Die Tippfehler-Bremse von 10.000 € je Bestellung gilt **auch** für den gesetzten Betrag (F2).
   - **0 €** („aufs Haus“) und ein Betrag **unter der Liefergebühr** sind erlaubt (F1).
   - Ist der gesetzte Betrag **gleich** der berechneten Summe, ist das **keine Ausnahme** (F6): `manual_total_cents` bleibt `NULL`, das Ereignis vermerkt nichts.
   - Gesetzter Preis und Mindestwert-Ausnahme sind serverseitig unabhängig voneinander erlaubt (F7).

4. **Datenmodell: `total_cents` ist „was der Kunde zahlt“.**
   - `orders.total_cents` und `order_revisions.total_cents` bedeuten künftig den **zahlbaren Betrag**: gesetzt, sonst berechnet. Der Spaltenname bleibt.
   - Neu `manual_total_cents integer NULL` an **beiden** Tabellen, mit den CHECKs `manual_total_cents >= 0` und `manual_total_cents IS NULL OR manual_total_cents = total_cents`.
   - Die **berechnete Summe** ist `subtotal_cents + coalesce(delivery_fee_cents, 0)` — beide Werte sind je Fassung eingefroren. Im Kern liest sie genau eine Funktion (`computedTotalOf`); kein Leser rechnet sie selbst.
   - `delivery_fee_cents` bleibt die Gebühr der Zone. Sie ist im gesetzten Betrag enthalten und wird nicht angepasst.
   - Ob zusätzlich `manual_total_cents IS NOT NULL OR total_cents = subtotal_cents + coalesce(delivery_fee_cents, 0)` als CHECK gilt, entscheidet der `database-reviewer` in A1 (Risiko: bestehende Testdaten).
   - Migration 0017 ist nur additiv; `tenant_id` und RLS beider Tabellen sind unverändert. `manual_total_cents` kommt auf `orders` in die spaltenbeschränkte Grant-Liste ([ADR 0021](0021-veraenderlicher-bestellkopf-spaltengrant.md), [ADR 0022](0022-bestellung-aendern-fassungen-spaltengrant.md)), weil `amendOrder` sie leert; `order_revisions` bleibt `SELECT, INSERT`.

5. **Ereignis: Felder im Payload von `order.created`, kein eigenes Ereignis.** Nach dem Muster von `MinimumOrderWaiverSchema` trägt `order.created` ein `ManualTotalSchema`: `{ manual_total: true, computed_total_cents }` oder `{ manual_total: false }`. `{ manual_total: false }` ist der Standard; alte Payloads ohne das Feld gelten als „nicht gesetzt“. `total_cents` im Payload ist der zahlbare Betrag, die berechnete Summe steht damit ausdrücklich daneben. Die Person steht nur als Akteur-ID in der Ereigniszeile (`actor`, `occurred_at`) — keine Rolle, keine Personendaten im Payload (Regel 8).

6. **Ändern einer Bestellung mit gesetztem Preis (F4).** `amendOrder` leert `manual_total_cents` ausdrücklich; die neue Fassung trägt die berechnete Summe als `total_cents`. `order.amended` vermerkt `manual_total_cleared: true` und den zahlbaren Betrag vorher und nachher. Nie still behalten, nie still überschreiben. Einen neuen Preis beim Ändern zu setzen, kommt erst mit FA-11. Das Tablet weist beim Ändern darauf hin, den Preis neu zu setzen (AP-071).

7. **Lesewege.** `total_cents` behält in allen Leseformen seinen Namen und ist der zahlbare Betrag. Zusätzlich:
   - Vorschau: `manual_total: { total_cents, computed_total_cents } | null`
   - Detail: `manual_total: { computed_total_cents } | null`
   - Listen und Heute: `manual_total: boolean` (F5, kurzes Textmerkmal)
   - Verlauf: `manual_total: boolean` an `order.created` und `manual_total_cleared: boolean` an `order.amended` (Nachtrag 2026-11-03, konsistent zu Punkt 6), **nie Beträge** (Q10)

8. **Tablet (F3, F7, F8).** Ein gesetzter Preis bleibt bei Änderungen am Zettel (Position, Menge, Bestellart, Ort) stehen; die neue berechnete Summe ist daneben sichtbar. Den gesetzten Preis bietet das Tablet vorerst nur an, wenn eine Summe dasteht (unter dem Mindestwert steht keine). Es gibt **kein Grund-Feld** — Freitext wäre Klasse a und dürfte nie ins Ereignis.

9. **Fiskalisch vorbereitet, nicht gelöst.** Positionen behalten Brutto und Steuersatz; `tax_cents` je Position bleiben berechnet. Berechnete Summe, zahlbarer Betrag und Akteur bleiben erhalten. Neue Frage an die Steuerberaterin (zu Q2/Q3/S1): Wie wird ein Gesamtnachlass oder -aufschlag auf 7 % und 19 % aufgeteilt, und wie erscheint er im Beleg und in der DSFinV-K (eigene Rabatt- oder Aufschlagzeile)? Der Bon (AP-002) zeigt den zahlbaren Betrag und darunter „Preis von Hand geändert, statt X“ — vorgemerkt.

## Betrachtete Alternativen

**Datenmodell**

| Alternative | Dafür | Dagegen |
|---|---|---|
| **`total_cents` = zahlbar, `manual_total_cents` daneben, berechnete Summe aus eingefrorenem Warenwert + Gebühr (gewählt)** | Jeder heutige und künftige Leser (Listen, Heute, Detail, „an der Kasse“, Bestätigung, Nachdruck, `order.amended`) zeigt ohne Änderung den Betrag, der an der Kasse gilt — ein vergessener Leser kann keinen falschen Betrag nennen; kein Backfill; kein falscher Abgleich in der Bestätigung; Migration nur additiv | Ändert die Bedeutung einer Beleg-Spalte und von `order.created.total_cents`; die Gleichung Warenwert + Gebühr = `total_cents` gilt nur noch ohne Ausnahme (siehe Folgen: Milderung) |
| `total_cents` = berechnet, `override_total_cents` daneben, `payable_total_cents` als generierte Spalte (erster Entwurf) | Bedeutung von `total_cents` und `order.created` unverändert; Regel an einer Stelle | Jeder Leser muss umgestellt werden; ein übersehener Leser nennt still den berechneten statt des zahlbaren Betrags — genau an der Kasse |
| Eigene Tabelle `order_price_overrides` (nur anfügen) | jede Ausnahme als eigener Fakt | Join in jedem Leseweg; der Fassungsbezug liegt ohnehin in `order_revisions` |

**Ereignis und Berechtigung**

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Felder im Payload von `order.created` wie `MinimumOrderWaiverSchema` (gewählt)** | dieselbe Tatsache, derselbe Akteur, atomar mit der Anlage; Vorbild vorhanden; keine neue Ereignisart in Positivlisten und Verlauf | Auswertung „Preisänderungen je Person“ filtert den Payload statt der Art; beim Ändern braucht es eigene Felder an `order.amended` (FA-11) |
| Eigenes Ereignis `order.price_overridden` direkt nach `order.created` (erster Entwurf) | wiederverwendbar beim Ändern; Filter über die Art | zwei Ereignisse für eine Tatsache; neue Art in Schema, Positivliste und Verlauf; FA-11 braucht an `order.amended` ohnehin eigene Felder |
| Berechtigung über `channel = 'manual'` | einfach | verstößt gegen Regel 3 — der Kern verzweigt nie nach Kanal |

## Folgen

- **Bewusster Trade-off: Die Bedeutung von `total_cents` ändert sich.** Bisher war es die berechnete Summe, jetzt der zahlbare Betrag. Milderung: (a) das Ereignis trägt die berechnete Summe ausdrücklich (`computed_total_cents`), der Trail bleibt vollständig; (b) die berechnete Summe ist aus eingefrorenen Werten jederzeit herleitbar, an genau einer Stelle (`computedTotalOf`); (c) Datenwörterbuch und K5 (`er-durchstich.md`) dokumentieren die neue Bedeutung; (d) der optionale Zusatz-CHECK (Entscheidung 4) sichert die Gleichung für Bestellungen ohne Ausnahme in der DB ab, falls der `database-reviewer` ihn empfiehlt.
- **Bestehende Leser bleiben unverändert richtig**; neu hinzu kommen nur das Merkmal und die berechnete Summe dort, wo sie gezeigt wird (Detail, Vorschau, Listen-Merkmal, Verlauf ohne Beträge).
- **Kern:** `create-order.ts`, `amend-order.ts` (F4), Urteil mit Optionen-Objekt, `order-event.ts` (`ManualTotalSchema`, Felder an `order.amended`). Keine neue Ereignisart in `OrderEventTypeSchema`.
- **Tests zuerst** (A1): Schema (angenommen für `user:` in allen Bestellarten, abgelehnt für `voice`/`system`/`device:`, negative Werte und Nicht-Ganzzahlen abgelehnt, altes Payload = nicht gesetzt), Kern-Unit (F1, F2, F6, Mindestwert und Obergrenzen gegen berechnet), DB gegen `fluvo_app` (Zeile + Fassung 1, Ereignis mit beiden Beträgen und Akteur-ID, Replay mit anderem Betrag → erste Anfrage gewinnt, Kombination mit Mindestwert-Ausnahme, CHECKs, Grant-Matrix, Zwei-Tenant-Test, `amendOrder` gemäß F4).
- **Idempotenz** unverändert („erste gewinnt“; die Bestätigung liest den Betrag vom Server). **Offline** keine Sonderbehandlung ([ADR 0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md)); am Tablet ist der Preis offline nicht setzbar.
- **Voice:** Merkpunkt für `voice-integrator` — das Function-Call-Schema kennt `manual_total_cents` nie.
- **Auswertung „Preisänderungen je Person“** (ADR 0046, vorgemerkt) filtert `order.created` nach `manual_total = true` und gruppiert nach Akteur-ID; mit FA-11 kommen die Felder an `order.amended` dazu.
- **Nachzuziehen (`doc-updater`, mit dem Code):** Datenwörterbuch und K5 (neue Bedeutung `total_cents`, `manual_total_cents`, Payload), K3 Zeile „— → received“ (Merkmal), FA-05 und Testszenario T24 (noch „Grund aus Liste“ — überholt durch ADR 0046), ADR 0046 (Liefergebühr enthalten), Q62, neue Steuerberaterin-Frage zu Q2/Q3/S1, Skill `fluvo-core-domain` (Muster „Personen-Ausnahme an `createOrder`“), Code-Übersicht.

## Wann neu bewerten

- Wenn FA-11 das Setzen oder Behalten eines Preises beim Ändern verlangt (dann Felder an `order.amended`, ggf. Grant und Urteil für `amendOrder`).
- Wenn die Steuerberaterin eine Aufteilung je Steuersatz oder eine Rabatt-/Aufschlagzeile im Beleg fordert — dann prüfen, ob `total_cents` als zahlbarer Betrag weiter trägt oder eine eigene Nachlass-Position nötig ist.
- Wenn fluvo wieder kassiert ([ADR 0033](0033-fluvo-kassiert-vorerst-nicht.md)) oder die TSE scharf geschaltet wird.
- Wenn ein Leser auftaucht, der ausdrücklich die berechnete Summe braucht (etwa Kassensturz oder Auswertung) und sie nicht über `computedTotalOf` liest.

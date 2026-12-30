# Function Calls im Einzelnen

Überblick und harte Regeln stehen in `../SKILL.md`. Kern-Abfragen unter kanalneutralen Namen im Kern; Argumente und Ergebnisse in `packages/schemas/src/order-checks.ts`; Sätze und Handler im Modul: `handle-check-call.ts`, `speech/*`, `check-port.ts`. WhatsApp (ADR 0024) nutzt dieselben Kern-Abfragen und baut eigene Texte.

## Antwortform

- `say` ist immer ein Satz an den Anrufer und darf leer sein.
- Anweisungen an die KI stehen nur im geschlossenen `next_step`: `proceed`, `ask_size`, `ask_choice`, `ask_which_item`, `ask_extra`, `ask_postal_code`, `ask_district`, `ask_name`, `ask_street`, `ask_phone`, `ask_time`, `offer_alternative`, `offer_combo`, `inform_closed`, `hand_to_human`, `retry_call` (eigenen Aufruf berichtigen). Genau dann, wenn ein Ergebnis von `quote_order` an einen Menschen übergibt, steht `next_step` auch oben in der Antwort.
- Gleicher Sachverhalt ergibt in allen Funktionen denselben `next_step`.
- Die Antwort wird vor der Rückgabe gegen das Schema geprüft.

## `quote_order` ohne neues Angebot

- `name_missing` (`ask_name`), `street_missing` (`ask_street`), `phone_missing` (`ask_phone`, nur Lieferung ohne übermittelte Nummer), `address_missing` (`ask_postal_code`; auch bei fehlender, leerer oder `null`-Postleitzahl und bei Adresse `null`), `quote_limit_reached`, `day_closed`, `large_order` und `intake_unreachable` (Annahme-Tablet still) mit `hand_to_human`, sonst die Ablehnungen der Rechnung.
- **Große Bestellung** (`large_order`): mehr Stücke als `tenants.large_order_threshold_items` (30) ohne den Vorlauf `large_order_lead_hours` (24). `largeOrderVerdict` im Kern, geprüft in `saveOrderQuote` und noch einmal in `createOrderFromQuote`, nie in `createOrder`. Kombi-Teile und Getränke zählen, Extras nicht.
- **Wunschzeit** (nicht in der Vorlage): `requested_day` (Kennwort: `today`, `tomorrow`, `day_after_tomorrow`, Wochentag, `later`, `none`) und `requested_time` (Uhrzeit, wie der Gast sie sagt), nie ein Datum. `checkRequestedTime` im Kern rechnet das Datum in der Zeitzone des Restaurants; ein Wochentag ist der nächste dieses Namens. Was fehlt oder nicht geht, ist `ask_time`: `day_missing` (auch Uhrzeit ohne Tag), `time_missing`, `time_past`, `rest_day`, `closed_at_time`, `time_too_soon` (vor der üblichen Abhol- oder Lieferzeit); jede dieser Rückfragen ist offen oder nennt zwei Möglichkeiten, nie nur Ja oder Nein. `later` ergibt `preorder_too_far` mit Übergabe. Solange geschlossen ist, bleibt es bei `closed` (Q15, Q83). Das Angebot trägt keine Minuten (`promised_minutes` `null`); Zusammenfassung und Abschlusssatz nennen Tag und Uhrzeit. Ohne Wunschzeit sagt die Zusammenfassung die Minuten, bei einer Zone ohne gepflegte Lieferzeit „so schnell wie möglich“ (eine Abholzeit hat jedes Restaurant).
- Kombis: `combo_hint` (`offer_combo`, höchstens einmal je Gespräch, gemerkt in `order_quotes` als sofort ungültiges Angebot), `combo_unavailable` (unbekannt, fremd oder heute nicht gültig, ohne Unterschied), `combo_incomplete`. Alle drei ohne Angebotsnummer.
- **Bereinigung an der Grenze** (`withSpokenGapsDropped` in `handle-check-call.ts`, nur hier, vor dem Schema): Was der Gast nicht gesagt hat, fehlt. Leere, nur aus Leerzeichen bestehende oder `null`-Felder (Name, optionale Adressfelder) gelten als nicht genannt. Eine Adresse bei Abholung fällt weg. Fehlt bei Lieferung die PLZ (leer, `null` oder ganz weg) oder ist die Adresse `null`, fällt die Adresse weg und der Server fragt nach der PLZ (`address_missing`). Gelesen werden nur eigene Felder. Alles andere entscheidet das strikte Schema: unsichtbare Zeichen, unbekannte Felder, falsche Typen bleiben `invalid_arguments`.

## Rückfragen ohne Kreis

- Eine Rückfrage nennt Kandidaten mit Kennung (`item_id`, `variant_id`, `group_id`/`choice_id`), beim Ort mit Namen.
- Die Antwort auf Gericht, Wahl, Extra oder Zutat kommt als Kennung aus genau dieser Liste; nach Namen wird dort nur beim ersten Aufruf zugeordnet. Die Größe ordnet der Server immer aus den Worten des Gastes zu (`size`), auch nach der Rückfrage; `size_unknown` liefert die Kennungen trotzdem mit, dass die KI keine davon wählt, steht nur im Prompt.
- Was sich nicht eindeutig klären lässt, geht an `hand_to_human`, nie raten.
- Eine Teil-ID, die nicht zum Artikel gehört, ergibt überall `part_not_on_item`.
- Extras und „ohne“: Namen nur beim ersten Aufruf (normalisiert, gleich oder eindeutiger Präfix); unklar → `extra_unknown`/`without_unknown` mit `ask_extra` und Kandidaten; nichts Passendes → `part_not_offered`; ein Extra ohne Aufpreis für die Größe → `price_missing`. „Doppelt Salami“ → `extra_unknown` mit `once_only`: Ein Extra gibt es je Gericht einmal. „Ohne“ gibt es nur für an der Karte gepflegte Zutaten.

## Getränke: über Sorte oder Namensende

- **Nur Getränke**, erkannt am vollen Steuersatz (`readDrinkIds`); Nudelsorten und Soßen findet die Suche nie. Regeln in `spoken-drink.ts`, eingereiht in `spoken-item.ts` hinter Name, Nummer und Kategorie, neben „Name beginnt so“.
- **Sorte:** „Cola“ findet „Softdrink“ mit der Wahl „Cola“; nennt der Gast sie ganz, zählt „Cola Zero“ nicht. **Namensende:** „Wasser“ findet „Mineralwasser“, ab vier Buchstaben. Jedes weitere Wort muss im Namen oder in der Kategorie stehen; mit „mit“, „ohne“, „und“, „oder“ gibt es keinen solchen Treffer. Mehrere Treffer oder nur ähnlicher Klang → Rückfrage.
- **`choice_ids`** nennt, was schon gewählt ist (`found`, `size_unknown`, `choice_needed`, Kandidaten); die KI gibt es an `quote_order` weiter. Kommt zur genannten Sorte eine andere Kennung derselben Gruppe, gilt die Kennung nur, wenn das Wort auch auf sie passt.

## Ort: bestätigt, unklar, nicht zugeordnet (ADR 0053, Nachtrag 2026-12-30)

- **Bestätigter Ort:** Nach `in_area` merkt sich der Server je Restaurant und Anruf die Zone und einen Hash der Straße (`confirmedZone` in `call-repeats.ts`, Arbeitsspeicher). Jede neue Adressprüfung und das Gesprächsende löschen ihn. Beim Angebot setzt `withConfirmedPlace` (Kern) ihn nur ein, wenn die Angaben mehrdeutig sind, Straße und PLZ stimmen und der genannte Ortsteil nicht widerspricht. Fehlt der Merker, fragt die KI nach.
- **Vorgelesen vor dem Ja:** Bei einer genannten Adresse nennt die Zusammenfassung Straße, Hausnummer, Ort (falls im Entwurf) und Postleitzahl, bei einer gemerkten nur die Straße (ADR 0074 B5).
- **`district_unknown`:** Ein Ortsteil ohne Zone auf einer geteilten PLZ ergibt einmal `ask_district` mit den Orten, beim zweiten Mal in Folge `hand_to_human`. `validate_address` und `quote_order` zählen gemeinsam.
- **Sofort `hand_to_human`:** `name_not_unique` (zwei gleichnamige Zonen), `zone_incomplete` (Gebühr oder Mindestwert fehlt).
- `reason` steht in der Antwort und in der Logzeile; Straße und Ort nie. Hat der bestätigte Ort die Angabe der KI ersetzt, trägt die Logzeile `flag: confirmed_place_used`.

## `create_order` (ADR 0070, Nachtrag 2026-12-10)

In `check-port.ts` (`createOrderOfCall`), unter der Sperre der Anruf-Zeile.

- `ordered`: Bestellart und vorgelesene Minuten bzw. `requested_time`, nie die Bestellnummer. Die Bestellung hat Kanal `voice`, ist unquittiert und trägt „· KI“; der Bon kommt mit `order.acknowledged`, spätestens nach 2 Minuten als Notdruck.
- `total_changed` mit `next_step` `requote`: Der Server legt aus demselben Entwurf sofort ein neues Angebot an (neue Nummer, Summe, Zusammenfassung); eine Bestellung entsteht nicht.
- Übergabe ohne Bestellung bei `already_ordered` (Anruf hat schon eine), `quote_unknown` (auch die Bestellung eines anderen Anrufs zu dieser Nummer), `quote_superseded`, `quote_expired`, `day_closed`, `large_order` (Grenze seit dem Vorlesen gesenkt), `intake_unreachable` und `order_rejected` (erwartbare Ablehnung des Kerns, mit Code).
- Eine Wiederholung derselben Nummer im selben Anruf liefert dieselbe Antwort, auch nach dem Gesprächsende. Sonst legt ein beendeter Anruf nichts mehr an.
- Der Anruf hält die Bestellung in `voice_calls.order_id` (`outcome = 'ordered'`, danach nie geändert, Migration 0059). Endet er ohne Bestellung, setzt das Ende `no_order`; `ordered` bleibt.
- `createOrder` lehnt das Präfix `quote:` in jeder Schreibweise ab; der Angebotsweg nutzt das paketinterne `createOrderUnderQuoteKey`, das zusätzlich `orders.quoted_minutes` aus `order_quotes.promised_minutes` schreibt.
- **Einwilligung (K20, ADR 0066 Abschnitt 1):** `remember_customer` (`ja`/`nein`) und `consent_text_version` sind ungeprüfte Argumente. Es zählt nur genau `ja` oder `nein` mit Fassung 2 (Frage am Telefon; 1 ist die der Annahme) und übermittelter Nummer; sonst gilt „nicht gefragt“, und die Bestellung entsteht trotzdem. Gemerkt wird im Kern nur bei einer Lieferung. Neuer Wortlaut heißt neue Fassung. Ein „Ja“ auf „Adresse merken?“ ersetzt am Telefon nie eine andere gemerkte Adresse (`keep_known_address`).

## `escalate_to_human` (ADR 0074)

Legt vor der Übergabe den Rückruf-Zettel an (`openTicketOfCall` → `openCallbackTicket` im Kern), höchstens einen je Gespräch, auch nach dem Gesprächsende. Ein weiterer Aufruf trägt nur eine fehlende Nummer nach (`number_added`).

- Argumente: `reason` (feste Liste, sonst `other`), `callback_phone` (zählt nur ohne übermittelte Nummer und nur, wenn sie wählbar ist), `draft` (Kennungen, Name, Adresse; Notizen fallen weg), `quote_id` (ohne Wirkung). Kein Argument ist ungültig (`readEscalation`).
- Antwort nur `has_callback_number` `ja`/`nein`, `say` leer. Unklarer Ausgang → 503 wie bei `create_order`, Frist 2 s.
- In der Vorlage ohne `quote_id` und ohne den Grund `allergy`. Veröffentlichen erst nach dem Ausrollen aller drei Images.

## `get_customer_by_phone` (E25, ADR 0074 B5)

Fragt, ob es wieder an die gemerkte Straße gehen soll, nur bei `delivery`; nennt nie mehr als die Straße. Danach genügt `use_remembered_address: 'ja'` an `quote_order`; eine genannte Adresse geht vor. Nicht in der Vorlage.

## Siegel

Was eine Antwort festschreibt (Bestellung, Angebot), wird erst nach bestandener Antwortprüfung festgeschrieben. Der Handler reicht `checkAnswer` (im Betrieb `checkAnswerBySchema`) in die Transaktion; lehnt sie ab, rollt sie zurück (`not_sealed`). `quote_order` macht zuerst die älteren Angebote ungültig und legt das neue in einen Savepoint; Ablehnung oder Wurf rollt nur den Savepoint zurück.

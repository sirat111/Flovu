# 0040 · `quoteOrder` und `createOrderVerdict` sind die eine Rechnung für Anlegen und Vorschau (AP-069)

- **Status:** angenommen (2026-10-26)
- **Datum:** 2026-10-26
- **Stufe:** [STACK] — konkretisiert [FEST] Regel 3 (ein Eingang `createOrder`), Regel 5 (Beträge sind deterministischer Server-Code), Regel 7 (Event-Log nur anfügen) und Regel 9 (eine Speisekarte) für Vorab-Berechnungen. Baut auf ADR [0024](0024-whatsapp-bestellkanal.md) (schreibfreier Angebotsweg, S-W3/S-W5), [0029](0029-strassenliste-ohne-tenant-id.md) (Straßenliste schlägt nur vor, Zone immer über PLZ/Ortsteil — daraus folgt: eine Ort-Kennung `place_id` ist nur Hilfe der Oberfläche, Vorgabe H3 der Planprüfung von AP-069) und [0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) / Q52 (Drossel) auf. **Keine [FEST]-Entscheidung wird neu verhandelt.** Entscheidung liegt bei Sirat.
- **Entschieden von:** Sirat, 2026-10-26 (Plan von AP-069 und zwei Nachbesserungen zur Form der Rechnung am selben Tag freigegeben; Entwurf `architect`).

## Anlass

Die Seite „Bestellung von Hand“ muss **vor dem Anlegen** zeigen, ob die Adresse im Liefergebiet liegt, welche Liefergebühr und welcher Mindestbestellwert gelten, wie lang die Lieferzeit ist und wie hoch die Summe wird. Beträge dürfen nur vom Server kommen (Regel 5), und es darf nur einen Eingang für Bestellungen geben (Regel 3). Eine zweite Rechnung — im Client oder als eigener Server-Weg — würde früher oder später von `createOrder` abweichen.

## Entscheidung

1. **Eine Rechnung, zwei Nutzer — für neue Bestellungen.** `quoteOrder(tx, draft, timezone, now, cutoff)` und die reine Funktion `createOrderVerdict(quote)` sind die einzige Stelle, an der Liefergebiet, Gebühr, Mindestwert, Lieferzeit, Positionen und Summe für eine **neue** Bestellung berechnet und beurteilt werden. `createOrder` ruft genau diese zwei Funktionen auf; die geplante Vorschau-Route `POST /api/orders/preview` wird dieselben zwei aufrufen.
2. **Geltungsbereich.** `amendOrder` nutzt `quoteOrder` bewusst nicht, sondern bleibt auf den gemeinsamen Bausteinen `resolveDeliveryTerms`, `resolveOrderLines` und `freezeOrderLines`. Das sind dieselben Bausteine, auf denen `quoteOrder` steht — es entsteht keine zweite Regel.
3. **`quoteOrder` ist nur lesend.** Es schreibt keine Zeile, kein Ereignis in `order_events` und zählt keinen Zähler hoch (keine Bestellnummer). Uhrzeit und Zeitzone werden hereingereicht.
4. **Form der Rechnung** (zwei Nachbesserungen, von Sirat am 2026-10-26 freigegeben):
   - Die Rechnung ist **flach und nach Bestellart getrennt**: `goods` (bepreist oder abgelehnte Position mit Stelle) steht immer an derselben Stelle, bei Lieferung zusätzlich `delivery` (Bedingungen oder Ablehnung), und `charge` trägt Summe und Obergrenzen-Meldung — oder ist `null`, wenn keine vollständige Summe möglich ist. `charge` trägt ein Pflicht-Merkmal `kind` (`collect` bzw. `delivery`); bei Lieferung enthält es zusätzlich den Fehlbetrag zum Mindestwert, bei Abholung/Mitnehmen ist er ebenso ausgeschlossen wie ein Lieferteil.
   - Die Typen schließen unmögliche Zustände **schon beim Erzeugen** aus, belegt durch einen Typtest: keine Lieferung ohne Lieferteil, keine Summe bei Lieferablehnung oder abgelehnter Position, kein Fehlbetrag bei Abholung. Ein einziger defensiver Wurf im Urteil bleibt für einen Zustand, den die Typen beim Erzeugen ausschließen, TypeScript beim Lesen aber nicht eingrenzen kann.
   - `createOrder` schreibt die Bestellart aus der Eingabe; das Urteil muss mit ihr übereinstimmen, sonst Invariantenfehler — eine Lieferung ohne Zone ist nicht schreibbar. Die Fehlerseite des Urteils ist eng: Lieferablehnung, Positionsablehnung, `below_minimum_order`, `invalid_input`.
   - Eine **Gesamtsumme** gibt es nur, wenn alle Positionen bepreist sind **und** die Bestellung Abholung/Mitnehmen ist oder eine Lieferung mit bekannter Zone. Bei einer Lieferablehnung gibt es **keine** Summe — eine unvollständige Liefersumme wird nie angezeigt.
   - Der **Fehlbetrag zum Mindestwert** steht nur bei bekannter Zone und bepreisten Waren in der Rechnung.
   - Das **Urteil prüft den Mindestwert selbst** und vertraut dafür nicht dem Fehlbetrag der Rechnung; Summe und Obergrenzen-Meldung übernimmt es aus der Rechnung, die sie mit denselben Bausteinen wie bisher bildet.
   - Die Rechnung meldet eine **Überschreitung der Obergrenzen** schon vor dem Anlegen. Es gibt eine Prüfung; das Urteil leitet `invalid_input` daraus ab.
5. **Reihenfolge in `createOrder`:** Schemaprüfung → Idempotenz-Replay → Namenspflicht → `quoteOrder` → Urteil (Lieferablehnung → Positionsablehnung → Mindestwert → Obergrenzen nach Gebühr) → schreiben.
6. **Vorschau ist schmaler.** Sie prüft weder Namenspflicht (Q62 offen) noch Idempotenz. Ihre Eingabe ist eine Teilmenge der `createOrder`-Eingabe; von der Adresse genügen PLZ und Ortsteil. Die Zone wird immer über PLZ/Ortsteil bestimmt, nie über eine Ort-Kennung (ADR 0029).
7. **Geschlossen und Lieferzeit.** „Geschlossen“ bleibt eine Ablehnung ohne Zonenangaben (Sirat 2026-10-26). Eine Lieferzeit darf `null` sein; das ist keine Ablehnung.
8. **Die Vorschau ist nur ein Hinweis.** `createOrder` rechnet beim Anlegen immer neu. Dieser ADR führt kein eingefrorenes Angebot und kein Quote-Token ein; eine Vorschau löst nie etwas aus, das Geld kostet. **Abgelöst durch [ADR 0070](0070-angebot-mit-nummer.md)**, siehe Nachtrag 2026-12-08.

### Nachtrag 2026-10-27 (AP-070 F1, Namens-Teil von Q62 entschieden)

Sirat hat am 2026-10-27 entschieden: „Name Pflicht“ heißt bei der Bestellannahme nur **Hinweis, keine Sperre**. Für Punkte 5 und 6 folgt daraus:

- **Zu Punkt 5:** `createOrder` prüft keine Namenspflicht mehr; der Fehlercode `name_required` existiert nicht mehr. Die Reihenfolge lautet jetzt: Schemaprüfung → Idempotenz-Replay → `quoteOrder` → Urteil (Lieferablehnung → Positionsablehnung → Mindestwert → Obergrenzen nach Gebühr) → schreiben. Die Lieferadresse bei Lieferung bleibt Pflicht (Schemaprüfung). **Überholt am 2026-11-04 für Straße und Hausnummer (F12):** Pflicht bleibt die Adresse mit PLZ; siehe Nachtrag 2026-11-04.
- **Zu Punkt 6:** Die Vorschau prüft weiterhin keine Namenspflicht (es gibt keine mehr), **meldet aber den Hinweis**: Die Antwort von `POST /api/orders/preview` trägt neben `quote` und `verdict` das Pflichtfeld `contact_name_expected: boolean`. Berechnet wird es nur auf dem Server mit `expectsContactName(order_type, tenants.require_name_takeaway)` (früher `requireContactName`): bei Lieferung und Abholung immer, bei Mitnehmen je Tenant-Einstellung. Das Feld steht bewusst **nicht in `quote`** (die eine Rechnung dieses ADR bleibt frei von Hinweisen ohne Betragsbezug) und **nicht in `verdict`** (das Urteil heißt „würde `createOrder` ablehnen“, und ein fehlender Name führt zu keiner Ablehnung). Das Tablet zeigt den Hinweis beim Anlegen anhand dieses Felds; `createOrder` meldet ihn nicht.
- Damit ist der Punkt „Wenn Q62 (Namenspflicht) entschieden ist“ unter „Wann neu bewerten“ erledigt.

### Nachtrag 2026-11-03 (AP-081, Warenwert ohne gewählten Ort)

**Vermerk:** Technische Form von Jarvis mit `architect` festgelegt. Sirat hat die Anforderung „die Summe soll immer angezeigt werden“ am 2026-11-03 gestellt und bestätigt sie bei der Vorführung.

**Anlass.** Die Summe soll der Annahme schon vor der Ortswahl etwas zeigen: bei einer Lieferung ohne gewählten Ort den **Warenwert** vom Server, mit dem Hinweis, dass die Liefergebühr mit dem Ort folgt. Heute geht ohne Ort keine Vorschau hinaus (`OrderQuoteDraftSchema` verlangt bei Lieferung eine Adresse). Beträge dürfen nur vom Server kommen (Regel 5), und es bleibt dieselbe Rechnung wie bei `createOrder`.

**Entscheidung.**

- **Eingabe (`OrderQuoteDraftSchema`, Lieferung):** `delivery_address` ist **optional (darf fehlen)**, nicht `null`. Fehlt sie, ist noch kein Ort gewählt. `createOrder` bleibt davon unberührt: `CreateOrderDeliveryInputSchema.delivery_address` ist weiter **Pflicht**, die volle `createOrder`-Eingabe trägt also immer eine Adresse und kann den neuen Zustand nie erzeugen.
- **Rechnung (`OrderQuote`): ein dritter Lieferteil-Zustand „noch kein Ort“.** Neben „Zone bekannt“ und „Zone abgelehnt“ gibt es `AwaitingPlace` (`{ awaiting_place: true }`): Die Zone wurde **nie bestimmt** (das ist keine Ablehnung), die Gebühr wird **nie geraten**. In diesem Zustand gibt es keine Zone, also keine Gebühr und keinen Mindestbestellwert — `charge` bleibt `null`, ein Fehlbetrag entsteht nicht. Die Waren werden normal bepreist (`goods` bepreist → Warenwert als `subtotal_cents`) oder abgelehnt (`goods` abgelehnt). Punkt 4 bleibt gültig: **eine Gesamtsumme nur mit bekannter Zone, ohne Zone nur der Warenwert.** Die Invariante „keine Lieferung ohne Lieferteil“ wird dabei **tri-state** statt zwei-state: ein Lieferteil ist weiterhin immer vorhanden, jetzt mit drei ehrlichen Zuständen.
- **Urteil: ein dritter, ehrlicher Zustand „unvollständig“.** `OrderPreviewVerdictSchema` bekommt neben „angenommen“ (`{ ok: true }`) und „abgelehnt“ (`{ ok: false, error }`) den Zustand `{ ok: false, incomplete: 'delivery_place_missing' }`. Das ist **kein Fehlercode** — `CreateOrderErrorSchema`/`OrderPreviewErrorSchema` bleiben unverändert — sondern ein eigener Zustand: ohne Ort kann `createOrder` gar nicht urteilen. Reihenfolge ohne Ort: eine **abgelehnte Position ist ortsunabhängig** und wird weiter mit ihrem Code gemeldet (`goods` abgelehnt → `{ ok: false, error }`); sind die Waren bepreist, lautet das Urteil `incomplete`. So gilt: **`incomplete` ⟺ Lieferung ohne Ort mit bepreisten Waren** — es gibt dann immer einen Warenwert zum Anzeigen.
- **`createOrder` erreicht `incomplete` nie.** Seine Eingabe trägt immer eine Adresse; ein `incomplete`-Urteil kann dort nicht entstehen. Ein defensiver Wurf (im Sinne des einen defensiven Wurfs aus Punkt 4) sichert das ab, statt den Zustand still weiterzureichen.
- **Lesend, dieselbe Route, dieselbe Drossel.** Die Vorschau bleibt nur lesend und läuft unverändert über `previewOrder` in der Nur-Lese-Transaktion derselben Route samt Drossel. Personendaten sind nicht betroffen: Die Vorschau bekommt nie mehr als PLZ und Ortsteil, ohne Ort nicht einmal das.

**Warum nicht die Alternativen.**

- **Lieferung als `pickup` tarnen, um den Warenwert zu bekommen:** verworfen. Die Antwort trüge dann eine **falsche Bestellart** (`collect`-Summe statt Lieferung), und Vorschau und spätere Bestellung liefen auseinander. Der Warenwert ist derselbe, aber die Bestellart muss ehrlich bleiben.
- **Den Warenwert im Client rechnen:** verstößt gegen Regel 5 (zweite Kopie der Preislogik).
- **Einen Fehlercode für „kein Ort“ erfinden** (statt eines eigenen Urteilszustands): unehrlich — es ist keine Ablehnung, die `createOrder` je ausspräche. Darum ein eigener Zustand `incomplete`, kein Code.

**Folgen.**

- `OrderQuoteDraftSchema` (Lieferung) akzeptiert jetzt das Fehlen der Adresse; die Zuweisbarkeit der vollen `createOrder`-Eingabe bleibt erhalten.
- `createOrderVerdict` ist über alle gültigen Rechnungen total (kein Wurf bei „kein Ort“); `rejectionOf` behandelt den Zustand type-seitig mit (defensiv). Das Antwort-Schema koppelt `incomplete` an genau die Rechnung mit `AwaitingPlace` und bepreisten Waren.
- Der Client (`quoteDraftOf`) muss künftig bei Lieferung ohne Ort einen Entwurf **ohne** `delivery_address` senden, statt die Vorschau zu unterdrücken — Teil der Oberflächen-Arbeit, nicht dieses Server-Nachtrags.
- Später erben Voice und WhatsApp denselben Zustand, falls dort ein Warenwert vor der Adresse gebraucht wird.

#### Anzeige-Felder im Warenteil (AP-075)

Die Rechnung nennt je Zeile `piece_total_cents` (Preis eines Stücks mit Extras, ohne Menge) und je Gericht `item_totals` (Summe seiner Zeilenbeträge), beide im Kern gebildet, damit das Positionsblatt nichts selbst rechnet (Regel 5). Sie sind nur Anzeige: `createOrder` schreibt sie weder in `order_items` noch ins Ereignis, das Urteil gibt sie nicht als Bestell-Zeile weiter.

### Nachtrag 2026-11-03 (AP-084, Öffnungszeit für alle Bestellarten)

**Vermerk:** Technische Form von Jarvis mit `architect` festgelegt. Sirat hat die Anforderung „die Öffnungszeit sperrt auch Abholung und Mitnehmen“ am 2026-10-27 gestellt (AP-070 F2); die Frage nach einer Ausnahme „trotzdem anlegen“ bestätigt er bei der Vorführung.

**Anlass.** Die Öffnungszeit wurde bisher nur bei Lieferung geprüft, weil die Prüfung in `resolveDeliveryTerms` saß (Zone → Vollständigkeit → Öffnungszeit). Abholung und Mitnehmen liefen auch außerhalb der Öffnungszeit durch — niemand bereitet sie zu. Die Prüfung muss für alle Bestellarten über dieselbe Rechnung und dasselbe Urteil laufen (Regel 3). Zugleich soll die Vorschau nennen, wann wieder geöffnet wird; die Uhrzeit liefert der Server heute nicht. Vorbestellungen gibt es im Code noch nicht; sie kommen später und bekommen ihre eigene Regel. Es gibt keine Ausnahme „trotzdem anlegen“.

**Entscheidung.**

- **Öffnungszeit ist ein eigenes, bestellart- und zonenunabhängiges Urteil.** Die Prüfung wandert aus `resolveDeliveryTerms` heraus in einen eigenen Schritt (`resolveOpeningState(tx, timezone, now)`), den `quoteOrder` **als Erstes** ausführt — für Abholung, Mitnehmen und Lieferung gleich. `resolveDeliveryTerms` betrifft danach nur noch die Zone; `DeliveryTermsError` verliert `closed` und trägt nur noch `outside_delivery_area` und `delivery_unavailable`.
- **Kein neuer Fehlercode.** `closed` bleibt ein Urteilscode von `createOrder` (`CreateOrderError` unverändert) und der Vorschau (`OrderPreviewError` zieht `closed` jetzt ausdrücklich, nicht mehr über `DeliveryTermsError`). Neu ist allein die Angabe, wann wieder geöffnet wird.
- **„Geschlossen“ steht in der Reihenfolge ganz oben**, auch vor `incomplete` (Lieferung ohne Ort) und vor jeder Zonen- oder Positionsablehnung. Das Urteil prüft `closed` zuerst und braucht dafür die Zone nicht. Ist geschlossen, wird die Zone gar nicht erst bestimmt (Punkt 7 bleibt: eine Ablehnung ohne Zonenangaben).
- **„Summe immer sichtbar“ gilt weiter.** Ist geschlossen, bepreist die Rechnung die Waren trotzdem. Bei Abholung und Mitnehmen steht die vollständige Summe (`charge`) daneben — sie braucht keine Zone. Bei Lieferung steht der Warenwert (`goods`), aber keine Summe und keine Zone.
- **Form der Rechnung.** `OrderQuote` bekommt die oberste Unterscheidung `open: true | false`. Bei `open: false` trägt die Rechnung zusätzlich `reopens_at` und hat bei Lieferung **keinen** Lieferteil (die Zone wird nie bestimmt). Bei Abholung/Mitnehmen bleibt die Summe wie im offenen Fall. Die Typen schließen „angenommen trotz geschlossen“ und „Lieferung geschlossen mit Zonenangabe“ schon beim Erzeugen aus. `reopens_at` reist mit dem Öffnungszustand in der Rechnung, weil dieser Zustand die Form der Rechnung bestimmt (strukturell) und in einem Durchlauf entsteht — keine zweite Berechnung.
- **Wann wieder geöffnet (`reopens_at`).** Ein ISO-Zeitpunkt in UTC, berechnet aus denselben Fenstern und Ausnahmen wie `isOpenAt` (eine Wahrheit) über eine neue reine Funktion `nextOpeningAt`; die Anzeige rechnet ihn in die Zeitzone des Tenants um. Gibt es im begrenzten Vorausblick keine Öffnung (heute nichts mehr, Öffnungszeiten nicht gepflegt, Sonderzeit ohne Zeiten), ist `reopens_at` `null` — nichts wird geraten, die Oberfläche zeigt dann „geschlossen“ ohne Zeit. Uhr und Zeitzone werden hereingereicht; der Wert ist mandantengebunden (RLS auf `opening_hours`/`closures`) und trägt keine Personendaten.
- **`amendOrder` bleibt unberührt.** Es nutzt `resolveDeliveryTerms`, nicht `quoteOrder` (Punkt 2). Da die Öffnungsprüfung dort herauswandert, sperrt die Öffnungszeit ein Ändern einer bereits angelegten Bestellung nicht mehr — auch nicht bei einem Adresswechsel. `AmendOrderError` verliert `closed`.

**Alternativen.**

- **Prüfung in `resolveDeliveryTerms` lassen und für Abholung/Mitnehmen zusätzlich aufrufen:** verworfen — die Öffnungszeit hat nichts mit der Zone zu tun, und ein zweiter Aufrufweg widerspräche „eine Prüfung, eine Stelle“ (Regel 3).
- **`closed` als eigener Urteilszustand wie `incomplete` (kein Fehlercode):** verworfen — anders als `incomplete` lehnt `createOrder` tatsächlich mit `closed` ab; es ist eine echte Ablehnung und bleibt ein Fehlercode. Neu getragen wird nur `reopens_at`.
- **`reopens_at` im Antwort-Objekt statt in der Rechnung (wie `contact_name_expected`):** erwogen wegen Punkt 4 („die Rechnung bleibt frei von Hinweisen ohne Betragsbezug“), aber verworfen, weil der Öffnungszustand die Form der Rechnung bestimmt und sonst ein zweiter Lesevorgang nötig wäre.
- **Ausnahme „trotzdem anlegen“:** nicht Teil dieses Pakets; kommt frühestens mit Vorbestellungen und mit eigener Regel.

**Folgen.**

- **Verhaltensänderung:** Abholung und Mitnehmen werden außerhalb der Öffnungszeit jetzt abgelehnt (`closed`). Bei einer Lieferung, die zugleich geschlossen und außerhalb des Gebiets ist, lautet das Urteil jetzt `closed` statt `outside_delivery_area` — „geschlossen“ steht oben.
- **Tests:** Jeder Test, der eine Abhol-/Mitnehmen-Bestellung ohne gepflegte Öffnungszeiten anlegt, würde jetzt `closed` erhalten. Die Tests pflegen Öffnungszeiten über einen gemeinsamen, uhrunabhängigen Seed (ganze Woche offen), passend zur hereingereichten Uhr; die Prüfung bleibt frei von der echten Uhrzeit. Ein Zwei-Tenant-Test sichert, dass die Öffnungszeiten eines Mandanten nicht auf einen anderen durchschlagen (RLS auf `opening_hours`/`closures`).
- **Oberfläche:** Die Seite liest `reopens_at` aus der Rechnung der Vorschau und zeigt „Geschlossen, öffnet heute um …“ oben; das Anlegen bleibt gesperrt. Entwurf der Oberfläche außerhalb dieses Server-Nachtrags.

### Nachtrag 2026-11-05 (AP-073, Vorbestellung)

**Vermerk:** Entschieden in Sirats Bau-Kette vom 2026-11-05 (Wunschzeit als Datum und Uhrzeit, Prototyp abgenommen).

- **Eine Rechnung für beide Pfade.** `quoteOrder` prüft bei einer Vorbestellung die Öffnungszeit zur Wunschzeit statt jetzt. Fehlt die Uhrzeit noch oder liegt sie zurück, sagt die Öffnung nichts aus: Die Rechnung bleibt offen und vollständig, damit Summe und Gebühr stehen bleiben.
- **Die Wunschzeit kommt als Wanduhr des Restaurants** (`requested_time: { date, time }`). In UTC rechnet nur der Server; das Datum ist der Kalendertag. 00:30 am Sonntag gehört zum Fenster der Samstagnacht und zu deren Geschäftstag.
- **Urteil.** Reihenfolge: geschlossen → Wunschzeit vorbei (`requested_time_past`) → wie bisher. Fehlt nur die Uhrzeit, meldet die Vorschau `incomplete: requested_time_missing`; `createOrder` verlangt beides schon im Schema. Die gewählte Dauer gehört nicht in die Rechnung, sie ändert keinen Betrag.
- **Die Öffnung jetzt steht getrennt:** `time.now` in der Antwort der Vorschau, daneben `time.raster_minutes`, `time.preselected_minutes` (Zonenwert nur, wenn er auf dem Raster liegt) und `time.requested` (was der Server zu Datum und Uhrzeit sagt). Die Annahme zeigt nur an.

### Nachtrag 2026-11-04 (AP-078, Straße und Hausnummer weich)

**Vermerk:** Status dieses Nachtrags: **angenommen (Sirat, 2026-11-04)**. Die Produktregel hat Sirat am 2026-11-01 entschieden (F12): Straße und Hausnummer werden bei einer Lieferung weich wie der Name, Hinweis statt Sperre; PLZ/Ort bleiben Pflicht. Die technische Form stammt von `architect`; Sirat hat sie mit der Vorführung am 2026-11-04 bestätigt. Der Weg zum Nachtragen steht im Nachtrag 2026-11-04 von [ADR 0022](0022-bestellung-aendern-fassungen-spaltengrant.md).

**Anlass.** Das Schema sperrt heute das Anlegen ohne Straße oder Hausnummer. Zone, Gebühr und Mindestwert hängen aber nur an PLZ und Ortsteil (`ZoneLookupAddress`, ADR 0029), die Rechnung braucht beides nicht.

**Entscheidung.**

- **Das Adress-Objekt bleibt Pflicht.** `CreateOrderDeliveryInputSchema.delivery_address` ist weiter Pflicht und trägt immer die PLZ. Der Nachtrag 2026-11-03 gilt also unverändert: `createOrder` erreicht `incomplete` nie.
- **Die strenge Form behält ihren Namen.** `DeliveryAddressSchema` bleibt die volle Adresse und gilt für `amendOrder` und künftige Eingaben von KI und Website. Die weiche Form `DeliveryAddressWithGapsSchema` wird per `.partial({ street: true, house_number: true })` daraus abgeleitet und nur in `CreateOrderDeliveryInputSchema` benutzt. Weich ist damit eine ausdrückliche Wahl, nie die Voreinstellung; Längengrenzen und Felder haben eine Definition.
- **Fehlend heißt fehlend.** Alle Adressfelder lehnen Steuerzeichen und unsichtbare Zeichen ab (`NO_CONTROL_OR_FORMAT_CHARS`), werden getrimmt und behalten `min(1)`: Eine leere Zeichenkette oder nur Leerraum ist `invalid_input`, kein Weg zur Lücke. Ein `null` gibt es am Eingang nicht. Eine halbe Angabe ist erlaubt (Straße ohne Hausnummer und umgekehrt).
- **Nur eine Person darf Lücken lassen (Muster [ADR 0048](0048-preis-ausnahme-merkmal-im-anlege-ereignis.md) Punkt 2).** Die Verfeinerung an `CreateOrderInputSchema` lehnt eine Lieferung ohne Straße oder Hausnummer ab, wenn `actorKindOf` nicht `staff` ist. Das ist mit Regel 3 verträglich: derselbe Befehl, dieselbe Form, keine Verzweigung nach Kanal. Geprüft wird, wer handelt, nicht woher die Bestellung kommt. Künftige Eingangsformen für KI und Website ersetzen `delivery_address` durch die strenge Form; die Akteur-Regel ist die zweite Sicherung dahinter.
- **Rechnung, Urteil und Vorschau bleiben unverändert.** Die Reihenfolge aus dem Nachtrag 2026-10-27 gilt weiter. Die Vorschau bekommt weiter nur PLZ und Ortsteil, Straße und Hausnummer gehen nicht an sie. Betroffen ist sie nur durch die gemeinsame Feldprüfung (Trimmen, keine unsichtbaren Zeichen): Eine PLZ aus Leerzeichen gibt dort 400; das Tablet erreicht den Fall nicht, weil es die PLZ aus der Ortsliste nimmt. Es gibt deshalb kein Hinweisfeld analog zu `contact_name_expected`: Das Tablet sieht am eigenen Entwurf, welches Feld leer ist, und bei einer Lieferung wird die Adresse immer erwartet, ohne Einstellung je Tenant. `createOrder` meldet die Lücke nicht.
- **Kaputt ist nur noch: PLZ fehlt.** Der Listen-Code `delivery_without_address` bleibt und gilt für eine Lieferung mit `delivery_postal_code IS NULL`. Das schließt „keine Kundenzeile“ ein, weil der Left Join dann ebenfalls `NULL` liefert. Für diese Prüfung liest die Liste nur, ob eine PLZ da ist, nie ihren Wert; die Listenantwort bleibt ohne PLZ. Das Detail eines solchen Belegs bleibt ein Fehler; eine Lücke ist dort keiner.
- **Die Lücke wird abgeleitet.** Keine Spalte, keine Migration: Alle Adressspalten dürfen schon `NULL` sein. `street` und `house_number` werden in `OrderListAddressSchema` und `OrderDetailAddressSchema` nullable.
- **Das neue Merkmal heißt `delivery_address_pending: boolean`.** Es steht in den Listen und im Detail, berechnet nur auf dem Server in einer reinen Funktion. Wahr heißt: Lieferung, Bestellung offen, PLZ vorhanden, Straße oder Hausnummer fehlt. Eine beendete Bestellung trägt `false`, weil es dort nichts mehr nachzutragen gibt. Der Name vermeidet `incomplete`: Das Listenfeld `incomplete` (kaputte Belege) und das Urteil `incomplete` der Vorschau (noch kein Ort) bleiben, was sie sind. Ein Merkmal im Ereignis gibt es nicht; die Spalten sind die Wahrheit.

**Alternativen.**

- **`DeliveryAddressSchema` weich machen, `CompleteDeliveryAddressSchema` neu:** verworfen. Jeder Aufrufer des bekannten Namens würde still weich. `amendOrder` bindet `inputAddress.street` ohne `?? null` direkt ins SQL, und das `sql`-Template meldet eine vergessene Umstellung nicht.
- **Spalte `address_incomplete` an der Kundenzeile:** verworfen. Zweite Wahrheit neben den Adressspalten, und eine Migration für etwas, das sich ableiten lässt.
- **Berechtigung über `channel = 'manual'`:** verstößt gegen Regel 3 (ADR 0048).
- **Straße und Hausnummer an die Vorschau schicken, damit der Server den Hinweis berechnet:** verworfen. Mehr Personendaten am Vorschau-Weg ohne Nutzen für die Rechnung.

**Folgen.**

- **Verhaltensänderung:** Eine Lieferung mit PLZ, aber ohne Straße oder Hausnummer stand bisher unter „Bitte ansehen“. Künftig ist sie eine reguläre Bestellung mit Merkmal. Tests, die Straße und Hausnummer als Sperre prüfen, ändern sich wegen F12.
- **Lesewege zuerst** (Scheibe S1), sonst fiele jede neue Bestellung unter „Bitte ansehen“.
- **Regel 5 bleibt:** Zone, Gebühr und Summe kommen weiter nur aus PLZ und Ortsteil. Regel 8 bleibt: Die Adresse steht nur in `order_customer_details`, auch der Name des Merkmals und das Ereignis tragen keinen Wert.
- **Neu bewerten,** falls die Zone je von der Straße abhängen soll (ADR 0029). Dann trägt diese Entscheidung nicht mehr.

### Nachtrag 2026-12-08 (AP-210, Punkt 8 abgelöst)

Inhalte entschieden von Sirat am 2026-12-08; [ADR 0070](0070-angebot-mit-nummer.md) ist angenommen (Löschweg Weg a, Sirat 2026-12-08).

- **Punkt 8 gilt nicht mehr.** Es gibt jetzt ein Angebot mit Nummer im Kern (`order_quotes`). Es entsteht aus derselben Rechnung und demselben Urteil wie hier beschrieben, löst selbst nichts aus und wird nur über `createOrder` zur Bestellung.
- **`createOrder` rechnet weiter immer neu.** Neu ist das optionale Feld `expected_total_cents`: Weicht die neue Summe ab, gibt es `total_changed`, und nichts wird geschrieben. Die Reihenfolge aus Punkt 5 lautet damit: … → Urteil → Summenprüfung → schreiben.
- Einzelheiten, `wa_quotes` und die Fristen stehen in ADR 0070.

## Bezug zu ADR 0024 (WhatsApp)

- Der dort vorgeschlagene Kandidat **„schreibfreier Angebotsweg `quoteOrder`“** (ADR 0024 §6, Wiederverwendung von `resolveOrderLines`/`freezeOrderLines`/Lieferbedingungen, kein zweiter Preiscode) ist **mit diesem ADR umgesetzt**. Seine dortige vorläufige Nummer ist keine eingetragene Q-Nummer (siehe Nummern-Hinweis in `open-questions.md`).
- Scheibe **S-W5** sieht `wa_quotes` vor (Angebot einfrieren). ADR 0040 **schließt ein eingefrorenes Angebot nicht aus**, sondern lässt es als eigene Entscheidung offen. Kommt es, setzt es auf `quoteOrder` auf, und `createOrder` rechnet beim Anlegen trotzdem neu (Punkt 8).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **`quoteOrder` + `createOrderVerdict` gemeinsam für Anlegen und Vorschau (gewählt)** | eine Rechnung, keine Abweichung möglich; Voice und WhatsApp können später dieselbe nutzen | `createOrder` wertet Positionen jetzt auch bei Lieferablehnung aus (siehe Folgen) |
| Eigene Vorschau-Rechnung im Client | keine Server-Runde, schnell | Beträge vom Client — Verstoß gegen Regel 5; zweite Kopie der Preislogik |
| Eigener Rechenweg im Server nur für die Vorschau | Vorschau unabhängig optimierbar | zwei Rechnungen laufen auseinander — widerspricht Regel 3 |
| `amendOrder` ebenfalls über `quoteOrder` | ein Aufruf für alles | Änderung hat andere Eingabe (bestehende Bestellung, Teiländerung); dieselben Bausteine reichen, kein Umbau ohne Not |
| Eingefrorenes Angebot mit Token | Kunde bekommt garantierten Preis | Zustand, Ablauf, Token-Sicherheit — für die Seite von Hand unnötig; eigene Entscheidung, falls WhatsApp (S-W5) es braucht |

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 3 Ein Eingang | Punkt 1, 8 — angelegt wird nur über `createOrder` | eingehalten |
| 5 Gehirn vs. Hände | Rechnung deterministisch im Kern, kein LLM, nicht im Client | eingehalten — Kernauflage |
| 6 Mandantentrennung | `quoteOrder` läuft in der Transaktion von `withTenant`; Zwei-Tenant-Test | eingehalten |
| 7 Event-Log unveränderlich | Punkt 3 — Vorschau schreibt kein Ereignis | eingehalten |
| 9 Eine Speisekarte | Preise und Zonen kommen aus derselben DB wie beim Anlegen | eingehalten |
| 1 Modularer Monolith | kein neuer Dienst, kein Cache | eingehalten |

## Folgen

- **Einzige Verhaltensänderung von `createOrder`:** Positionen werden auch bei einer Lieferablehnung ausgewertet. Ist dabei eine Karten-Invariante verletzt (unbekannter Steuersatz — durch den DB-CHECK praktisch ausgeschlossen), kommt ein Fehler statt der typisierten Lieferablehnung. Das wird hingenommen. Dadurch fallen bei einer Lieferablehnung **zusätzliche Kartenabfragen** an.
- **`DeliveryTerms`** bekommt `zone_name` und `delivery_time_minutes`. Beide werden auch für `amendOrder` gelesen; dessen Verhalten bleibt unverändert.
- **Stelle der ersten abgelehnten Position** (`item_index`) steht neu in der Rechnung, **nicht** im Fehler von `createOrder`. Die Telefon-KI bekommt sie damit vorerst nicht — mit der Voice-Scheibe klären.
- **Aufrufer-Pflichten:** Jeder Aufrufer von `quoteOrder` prüft seine Eingabe vorher mit einem Zod-Schema, das aus der `createOrder`-Eingabe abgeleitet ist (`OrderQuoteDraftSchema`, gleiche Positionsgrenzen über `orderPositionsSchema`), und ruft innerhalb von `withTenant` auf. Die Vorschau-Route führt die Rechnung über `previewOrder` in einer **Nur-Lese-Transaktion** aus; Zeitzone und Uhr kommen vom Server.
- **Eine Definition:** Alle Formen der Rechnung und des Urteils stehen als Zod-Schema in `packages/schemas`; der Kern übernimmt sie per `z.infer`. Das Antwort-Schema koppelt Urteil und Rechnung (kein „ok“ ohne Summe, Ablehnungscode nur mit passendem Teil der Rechnung).
- **Drossel:** Die Vorschau-Route hat eine eigene Drossel je Gerät, Mandant und global (ADR 0036, Muster der Suche); die Werte werden im Pilot-Betrieb beobachtet.
- **Später:** Voice und WhatsApp (ADR 0024) bauen auf dieselbe Rechnung auf, statt eigene Vorab-Berechnungen einzuführen.
- **Schwerer wird:** Jede neue Regel zu Preis, Gebühr oder Liefergebiet muss in `quoteOrder`/`createOrderVerdict` (bzw. die gemeinsamen Bausteine) landen und wirkt dann in Anlegen, Vorschau und Änderung gleich — das ist gewollt.

## Offene Folgepunkte

- **Datenbank-Regel „Lieferung braucht Zone“:** heute nur durch die Typen abgesichert; als eigene Migration nachziehen.
- **`item_index` für Voice:** ob und wie die Telefon-KI die Stelle der abgelehnten Position bekommt — mit der Voice-Scheibe.

## Wann neu bewerten

- Wenn ein Kanal (etwa WhatsApp, S-W5 `wa_quotes`) ein verbindliches, eingefrorenes Angebot braucht — dann eigener ADR zu Angebot und Token. — **Eingetreten 2026-12-08** mit der Telefon-KI: [ADR 0070](0070-angebot-mit-nummer.md).
- Wenn Q62 (Namenspflicht) entschieden ist: prüfen, ob die Vorschau sie anzeigen soll. — **Erledigt 2026-10-27:** Namens-Teil entschieden (Hinweis, keine Sperre); die Vorschau meldet `contact_name_expected`, siehe Nachtrag unter „Entscheidung“.
- Bei ersten Last-Messwerten: Drossel-Werte der Vorschau und gebündelte Abfragen der Positionen prüfen.

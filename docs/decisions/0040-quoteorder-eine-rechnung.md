# 0040 · `quoteOrder` und `createOrderVerdict` sind die eine Rechnung für Anlegen und Vorschau (AP-069)

- **Status:** angenommen (2026-10-26)
- **Datum:** 2026-10-26
- **Stufe:** [STACK] — konkretisiert [FEST] Regel 3 (ein Eingang `createOrder`), Regel 5 (Beträge sind deterministischer Server-Code), Regel 7 (Event-Log nur anfügen) und Regel 9 (eine Speisekarte) für Vorab-Berechnungen. Baut auf ADR [0024](0024-whatsapp-bestellkanal.md) (schreibfreier Angebotsweg, S-W3/S-W5), [0029](0029-strassenliste-ohne-tenant-id.md) (Straßenliste schlägt nur vor, Zone immer über PLZ/Ortsteil — daraus folgt: eine Ort-Kennung `place_id` ist nur Hilfe der Oberfläche, Vorgabe H3 der Planprüfung von AP-069) und [0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) / Q52 (Drossel) auf. **Keine [FEST]-Entscheidung wird neu verhandelt.** Entscheidung liegt bei Sirat.
- **Entschieden von:** Sirat, 2026-10-26 (Plan von AP-069 und zwei Nachbesserungen zur Form der Rechnung am selben Tag freigegeben; Entwurf `architect`).

## Anlass

Die Seite „Bestellung von Hand“ muss **vor dem Anlegen** zeigen, ob die Adresse im Liefergebiet liegt, welche Liefergebühr und welcher Mindestbestellwert gelten, wie lang die Lieferzeit ist und wie hoch die Summe wird. Beträge dürfen nur vom Server kommen (Regel 5), und es darf nur einen Eingang für Bestellungen geben (Regel 3). Eine zweite Rechnung — im Client oder als eigener Server-Weg — würde früher oder später von `createOrder` abweichen.

## Entscheidung

1. **Eine Rechnung, zwei Nutzer — für neue Bestellungen.** `quoteOrder(tx, draft, timezone, now)` und die reine Funktion `createOrderVerdict(quote)` sind die einzige Stelle, an der Liefergebiet, Gebühr, Mindestwert, Lieferzeit, Positionen und Summe für eine **neue** Bestellung berechnet und beurteilt werden. `createOrder` ruft genau diese zwei Funktionen auf; die geplante Vorschau-Route `POST /api/orders/preview` wird dieselben zwei aufrufen.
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
8. **Die Vorschau ist nur ein Hinweis.** `createOrder` rechnet beim Anlegen immer neu. Dieser ADR führt kein eingefrorenes Angebot und kein Quote-Token ein; eine Vorschau löst nie etwas aus, das Geld kostet.

### Nachtrag 2026-10-27 (AP-070 F1, Namens-Teil von Q62 entschieden)

Sirat hat am 2026-10-27 entschieden: „Name Pflicht“ heißt bei der Bestellannahme nur **Hinweis, keine Sperre**. Für Punkte 5 und 6 folgt daraus:

- **Zu Punkt 5:** `createOrder` prüft keine Namenspflicht mehr; der Fehlercode `name_required` existiert nicht mehr. Die Reihenfolge lautet jetzt: Schemaprüfung → Idempotenz-Replay → `quoteOrder` → Urteil (Lieferablehnung → Positionsablehnung → Mindestwert → Obergrenzen nach Gebühr) → schreiben. Die Lieferadresse bei Lieferung bleibt Pflicht (Schemaprüfung).
- **Zu Punkt 6:** Die Vorschau prüft weiterhin keine Namenspflicht (es gibt keine mehr), **meldet aber den Hinweis**: Die Antwort von `POST /api/orders/preview` trägt neben `quote` und `verdict` das Pflichtfeld `contact_name_expected: boolean`. Berechnet wird es nur auf dem Server mit `expectsContactName(order_type, tenants.require_name_takeaway)` (früher `requireContactName`): bei Lieferung und Abholung immer, bei Mitnehmen je Tenant-Einstellung. Das Feld steht bewusst **nicht in `quote`** (die eine Rechnung dieses ADR bleibt frei von Hinweisen ohne Betragsbezug) und **nicht in `verdict`** (das Urteil heißt „würde `createOrder` ablehnen“, und ein fehlender Name führt zu keiner Ablehnung). Das Tablet zeigt den Hinweis beim Anlegen anhand dieses Felds; `createOrder` meldet ihn nicht.
- Damit ist der Punkt „Wenn Q62 (Namenspflicht) entschieden ist“ unter „Wann neu bewerten“ erledigt.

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

- Wenn ein Kanal (etwa WhatsApp, S-W5 `wa_quotes`) ein verbindliches, eingefrorenes Angebot braucht — dann eigener ADR zu Angebot und Token.
- Wenn Q62 (Namenspflicht) entschieden ist: prüfen, ob die Vorschau sie anzeigen soll. — **Erledigt 2026-10-27:** Namens-Teil entschieden (Hinweis, keine Sperre); die Vorschau meldet `contact_name_expected`, siehe Nachtrag unter „Entscheidung“.
- Bei ersten Last-Messwerten: Drossel-Werte der Vorschau und gebündelte Abfragen der Positionen prüfen.

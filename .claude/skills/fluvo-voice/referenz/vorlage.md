# Retell-Vorlage: heutiger Stand von Ablauf und Gesprächsregeln

Code: `packages/modules/voice/src/providers/retell/template/`. Welche Version gilt, steht in `version.ts`; wie sie entstanden ist, in den Nachträgen zu [ADR 0068](../../../../docs/decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md). Hier steht nur, was heute gilt: Ändert eine neue Version etwas, wird der Satz ersetzt, nicht „seit vN“ angehängt.

## Aufbau

- `buildRetellSetup(spec)` ist eine reine Funktion: `AgentSpec` → Conversation Flow und Agent-Einstellungen.
- `checkRetellSetup` prüft gegen `RETELL_SETUP_RULES`; ein Verstoß bricht ab. Was auch für den Notfall-Agenten gilt, steht einmal in `check-shared.ts` (`SHARED_RULES`), nie abgeschrieben.
- Grenzwerte, KI-Ansage (`RETELL_GREETING`, wörtlich, nicht unterbrechbar) und Datenschutztexte: `packages/schemas/src/voice-retell-setup.ts` (`RETELL_SETUP_LIMITS` u. a.). Bauer und Prüfliste lesen beide von dort, damit die Prüfliste nicht gegen den Bauer selbst prüft.
- Sprachmodell aus `RETELL_MODELS`: der erste Eintrag ist der Standard, der zweite der Rückweg; nur `cascading`. Neuer Standard = Testsatz im Studio + neue Version. Die Gegenprobe meldet jede Umstellung von Hand im Dashboard.
- Jeder neue Knoten braucht einen festen Platz im Dashboard (`PLACES` in `build.ts`).
- Ein Kanten-Prüfstand im Test fährt den Ablauf mit dem echten `handleFunctionCall`; er ersetzt den Web-Call bei Retell nicht. Was nur dort zu klären ist, bevor bei Retell etwas Echtes angelegt wird: [AP-202](../../../../docs/arbeitspakete/AP-202-voice-agent-aus-speisekarte.md), Abschnitt „Schritte“.
- Abgebildet werden nur Antwortfelder, die zusammen mit `ok` sicher vorhanden sind.
- Nicht in der Vorlage: `get_customer_by_phone`.

## Ablauf

KI-Ansage („KI-Assistent von …“) → Aufnahme (`check_menu_item`) → bei Lieferung Adresse (`validate_address`) → `quote_order` mit Name und voller Adresse → Zusammenfassung des Servers (fester Text, nicht unterbrechbar) → nur auf das ausdrückliche Ja `create_order` mit `quote_id` (über `const` aus der Variable, nie vom Modell) → „aufgenommen“ und Ende. Ändern führt zurück in die Aufnahme, Nein ins Ende ohne Bestellung.

- **Reihenfolge der Aufnahme:** Ohne Gericht fragt die KI nur „Was möchten Sie bestellen?“, dann Gerichte → „sonst noch“ → Bestellart (nur wenn offen) → Name. Vor `quote_order` kommt kein Wartesatz.
- **Jede Runde endet mit einer Frage**, weil Retell die Wege erst nach einem Wort des Gastes prüft.
- `quote_ask` spricht die Rückfrage des Servers (Name, Straße) und legt danach neu an. `requote` liest nach `total_changed` die neue Zusammenfassung und holt ein neues Ja. `order_rejected` führt über `quote_rejected` („Bestellt ist noch nichts“) zu einem neuen Angebot, statt zu enden.
- Nach `retry_call` berichtigt die KI `check_menu_item` sofort und still. Bei `quote_order` nach `invalid_arguments` genau eine stille Berichtigung (`quote_retry`), danach die Bitte, die Bestellung zu wiederholen (`quote_again`).
- Nach dem Anlegen erst Ausführungsstatus `failure`, dann `ok == false`, dann die Ergebnisse; jeder unklare Ausgang führt zum Satz „unklar“, nie zu „nicht angelegt“, und dann in die Übergabe.
- Ist die Aufzählung zu lang, kommt sie in `summary_parts` (`start`, `part_1` … `part_6`), je Teil ein Knoten mit eigenem Ja.
- **Übergabe:** ein Weg für alle Lagen. `ticket` ist der einzige globale Knoten (Mensch verlangt, laufende Bestellung, Beschwerde, nicht verstanden; Bedingung und Beispiele `HANDOVER`) und Ziel jeder Kante mit `hand_to_human` oder gescheitertem Aufruf. Er spricht S11 und ruft `escalate_to_human` (4 s, 1 Wiederholung); danach stellt `transfer_callback` (S29, nur bei `ok` und `has_callback_number = ja`) oder `transfer_no_callback` (S30) kalt an `{{transfer_number}}` durch. Scheitert das: S14 bzw. S15, Ende. Kein Weg führt zurück.
- **Nach dem Ja** gehen `ticket_unclear`, `ticket_ordered` und `ticket_not_ordered` denselben Weg, sagen aber statt S11, wie es um die Bestellung steht.
- Bei `hand_to_human` spricht die KI den Server-Satz nicht. Frei sagt sie übers Verbinden nur die Frage „Soll ich Sie mit dem Restaurant verbinden?“. Unvollständige Sätze zählen nicht als unverständlich.
- Prüfregeln der Übergabe: `check-handover.ts`. `transfer_number` steht nur als Ziel der Durchstell-Knoten (`transfer_number_scope`).

## Gerichte, Größen, Extras

- **Namen:** Die Namensliste (`prompt_dish_names`, `prompt_size_names`) steht nur im Aufnahme-Knoten und dient nur dem Verstehen, nie dem Vorlesen oder Anbieten. Prüfregel `menu_names`; die Text-Regeln (Preis, Rufnummer, Testwert) blenden die Namenszeilen aus. Gebeugte Namen und Größen gibt die KI als Namen der Liste („einen grünen Salat“ → „Grüner Salat“); bei nur Ähnlichem fragt sie „Meinen Sie …?“ und nimmt es nie still.
- **`query`** trägt Name oder Nummer (genannt beides, dann beides) mit der Sorte, auch aus einem früheren Satz. Größe, Menge, Extras und „ohne“ gehören in ihre eigenen Felder; eine Größe im `query` („Tonno in klein“) trennt der Server trotzdem ab.
- **Server-Suche:** über den ganzen Namen oder die Nummer, auch mit der Sorte davor oder dahinter („Pizza Vesuvio“), sonst über den Anfang des Namens. Als Sorte zählt nur das Wort der Kategorie selbst (`stem` in `spoken-item.ts`): „Pizza“ meint nie „Pizzabrötchen“. Verhörte Sorte → `similar` mit der Sorte im Namen. `similar` nennt 1–3 Kandidaten, auch bei nur einem, und nimmt nie still etwas Ähnliches.
- Jeden nach einer Rückfrage oder nach „nicht gefunden“ neu oder anders genannten Namen prüft die KI wieder mit `check_menu_item`; sie sagt nie von sich aus, dass es ein Gericht nicht gibt.
- **Nur eine Sorte genannt** („Pizza“): `check_menu_item`; bei vielen Gerichten antwortet der Server mit `kind_only` und `ask_which_item` ohne Kandidaten, die KI gibt wieder `query` hin. Nach einer Zutat ohne Gericht sucht sie nicht. Nur auf die Frage nach der ganzen Karte sagt sie fest, dass sie die am Telefon nicht vorlesen kann.
- **Gleicher Name in zwei Kategorien:** Kandidaten tragen die Kategorie im Namen, die KI nimmt die `item_id` des gewählten. Bestätigung und Zusammenfassung nennen das Gericht mit der Kategorie (`spokenItemName`), die Bestellung behält den Namen der Karte.
- **Größe:** immer als `size` mit den Worten des Gastes (mit `item_id`), auch nach der Rückfrage dazu, bei neuer Größe ohne `variant_id`. `variant_id` nur beim erneuten Prüfen eines bestätigten Gerichts mit gleicher Größe, nie zusammen mit `size`. Die Größen nennt der Server, sobald der Aufruf `size` oder `item_id` trägt; fragt der Gast, welche es gibt, ruft die KI mit `item_id` ohne `size` erneut auf.
- **Bestellart:** Steht sie fest, gibt die KI `order_type` bei jedem `check_menu_item` mit, sonst nicht. Ohne `order_type` nennt der Satz zu einem Treffer keinen Betrag, nur „…, notiert.“ (der Kern rechnet dann mit Lieferung).
- **Extras und „ohne“:** `extras`/`without` als Namen, `option_ids`/`removed_ingredient_ids` als Kennungen; `quote_order` nimmt die Kennungen je Position.
- **Kombis:** `combos: [{ offer_id }]` (nur vom Gast genannte) und `combo_answer` (`ja`/`nein`, als `const` eingesetzt, vom Extraktionsknoten nach dem Kombi-Hinweis S4 abgelegt). Vom Hinweis führt kein Weg zum Anlegen; die KI nennt nie Betrag, Ersparnis oder Positionen.
- **Sonderwunsch** geht als `note` an `quote_order`, bis auf den Bon. Eine Wunschzeit sagt die KI mit festem Satz ab.
- **Allergene:** feste Antwort „Dazu habe ich leider keine Angabe.“ bzw. „Zu Extras habe ich keine Angabe.“ (K23, bis Q17/Q88), nie „frei von“. Nennt der Gast eine Allergie, sagt die KI einmal, dass sie das nicht an die Küche weitergeben kann, und notiert nichts; jede Kante, die weiterführt, schließt eine zum ersten Mal genannte Allergie aus (`RETELL_NO_NEW_ALLERGY_CONDITION`).
- **Rufnummer:** Bei Lieferung ohne übermittelte Nummer fragt der Server einmal (`phone_missing`), nach einer unbrauchbaren noch einmal, dann geht es ohne. Eine genannte Nummer zählt nur ohne übermittelte, auch bei Abholung. Die eigene Nummer des Restaurants zählt als keine.

## Zuhören

- Wartezeit nach dem Satz des Gastes: `responsiveness` nach `RETELL_SETUP_LIMITS.listeningResponsiveness` (0,9 = mindestens 1 s) genau an `RETELL_LISTENING_NODE_IDS` (`take`, `delivery`, `quote_ask`), nie am Agenten; dort nur `enable_dynamic_responsiveness: true`. Regel `turn_taking`. Zurücklesen vergleicht Zahlen mit Toleranz 10⁻⁶.
- An `RETELL_PATIENT_RECOGNITION_NODE_IDS` wartet auch die Spracherkennung (`patientRecognition`: Deepgram Nova 3 wie im Standard, 800 ms statt 100). Agent und alle anderen Knoten tragen kein `stt_mode`: `accurate` kann den Erkennungs-Anbieter wechseln (Unterauftragsverarbeiter, das entscheidet Sirat).
- Hörhilfe bei mehr als 100 Namen: einzelne Wörter der ganzen Karte, fremd geschriebene zuerst (`hearing-words.ts`), dazu die Kategorien (`category_names`).

## Gegen Endlosschleifen

`createCallRepeats` zählt je Anruf im Arbeitsspeicher (`break-loop.ts`): zweiter ungültiger Aufruf → Satz statt stillem `retry_call`, fünfter → Übergabe; dritte gleiche Rückfrage, bei „nicht gefunden“ schon die zweite → Ausweg-Satz (bei einem Getränk ohne die Frage nach der Nummer, `drink-words.ts`); bei Adresse nach fünf, bei Angaben zu `quote_order` nach drei gleichen → Übergabe (`END_AT`, Klasse `asked_too_often`).

## Notfall-Agent

Rolle `fallback`, ADR 0068 Nachtrag 2026-12-17. Beschreibung `FallbackAgentSpec` (`fallback-agent-spec.ts`), Vorlage `buildFallbackSetup` (eigene `FALLBACK_TEMPLATE_VERSION`), Prüfliste `checkFallbackSetup` (`FALLBACK_SETUP_RULES`) in `template/fallback-*.ts`.

- Ablauf: S16 wörtlich mit Restaurantname (Unterbrechung 0) → `cold_transfer` per `sip_refer` an die zweite Nummer → bei Fehlschlag S15. Höchstdauer 2 min, strengste Speicherstufe, kein Flex Mode, Datenschutz-Kurzhinweis aus wie beim Bestell-Agenten.
- Sein Ende spricht S15 vor dem Auflegen (`speak_during_execution`, Regel `end_speaks`: fester Text). Werkzeuge, globalen Prompt, Variablen und Hörhilfe sendet er nicht, auch nicht leer (`RETELL_ORDER_ONLY_*_FIELDS`); die Gegenprobe verlangt, dass dort nichts steht.
- Die zweite Nummer steht als feste E.164-Nummer **nur** im Durchstell-Knoten (bei Serverausfall kommt keine Variable an). Seine Prüfliste macht jede feste Nummer anderswo rot; die Regel `phone_number` des Bestell-Agenten macht jede rot. Ein Datum in einem Namen ist für beide keine Rufnummer.
- Der Fingerabdruck enthält Rolle und Nummer: Eine neue zweite Nummer zieht nur den Notfall-Agenten nach. Er geht nie von selbst live, auch nicht mit `data_only`: Ein neuer Entwurf wird sofort als `fallback_publish_pending` gemeldet, live schaltet ihn `pnpm voice:publish-agent`. Bis dahin stellt er an die alte Nummer durch.
- Er abonniert nur `call_ended`.

## Messen (Q5)

`pnpm voice:measure-menu --dir <Kundenordner>` zählt die Namen einer Import-Karte (vier CSV-Dateien, ADR 0057), nur Zahlen, und sagt, ob sie in die Anweisungen passen. Fehlen sie dort, melden es auch `voice:sync-agent` und der Takt (`menu_names_left_out`).

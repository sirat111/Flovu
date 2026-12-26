---
name: fluvo-voice
description: Anrufmanager KI — VoiceProvider-Adapter (Retell), Entscheidung vor dem Abheben (call_inbound, Flut-Bremse), Bestell- und Notfall-Agent je Restaurant, Retell-Vorlage als Code mit Prüfliste, Abgleich mit Retell (Sperre, Takt, Veröffentlichen), Karte per Funktion und Namen als Hörhilfe, Function Calls, erzwungene KI-Ansage, Eskalation, Idempotenz je Angebot (quote:<id>), Metering, Latenz- und Kostenbudget. Laden bei jeder Arbeit in packages/modules/voice.
---

# Anrufmanager KI

Voice wird gekauft, nicht gebaut. Das Modul `voice` ist ein dünner Übersetzer zwischen der Voice-Plattform und dem Kern.

## Adapter

`VoiceProvider` (`packages/modules/voice/src/voice-provider.ts`): `verifyRequest(rawBody, headers, now)`, `readCallEvent(body)`, `parseFunctionCall(body)`. Für die Einrichtung beim Anbieter gibt es den zweiten Port `VoiceAgentAdmin` (`agent-admin.ts`), für Retell über `fetch` in `providers/retell/admin.ts`.

Alles Retell-Spezifische liegt in `packages/modules/voice/src/providers/retell/`. Der Kern und die übrigen Dateien des Moduls kennen nur die neutralen Formen. Vapi dient als Diagnose-Werkzeug und bekommt bei Bedarf einen zweiten Adapter.

**Anbieter-API immer in der aktuellen Doku nachschlagen**, nicht aus dem Gedächtnis — Feldnamen und Webhook-Formate ändern sich.

## Agent-Einrichtung (ADR 0068)

**Karte nur per Funktion.** Die KI erfährt Artikel, Preise und Verfügbarkeit nur aus den Function Calls. Zu Retell gehen nur Namen: als Hörhilfe (Boosted Keywords), höchstens 100 je Liste (`RETELL_MAX_BOOSTED_KEYWORDS`, Retell-Grenze), und seit v10 die Namen der Gerichte und Größen als Daten im Aufnahme-Knoten (`prompt_dish_names`, `prompt_size_names`); passen sie nicht in `RETELL_MENU_NAMES_PROMPT_MAX_CHARS`, fehlen sie ganz. Quelle ist `readMenuNames` im Kern. Nie zu Retell: Preise, Verfügbarkeit, Allergene, Beschreibungen, Zutaten, die Zuordnung Nummer → Gericht. Die Namensliste ist ein Cache (Regel 9) und nie Grundlage einer Entscheidung.

**`AgentSpec`** (Schema `packages/schemas/src/voice-agent-spec.ts`, Bau in `packages/modules/voice/src/agent-spec.ts`): Rolle, Restaurantname, Namen, Vorlagen-Version, Server-Ursprung. Modul und Kern kennen nur diese neutrale Form. `agentSpecFingerprint` sagt, ob ein Abgleich nötig ist: Umbenennen und Archivieren ändern ihn, „gerade nicht verfügbar“ nicht.

**Vorlage als versionierter Code** in `packages/modules/voice/src/providers/retell/template/`. Das Repo ist die einzige Quelle; jede Textänderung ist ein PR mit neuer `TEMPLATE_VERSION`.
- `buildRetellSetup(spec)` ist eine reine Funktion: `AgentSpec` → Conversation Flow und Agent-Einstellungen.
- `checkRetellSetup` prüft die Einrichtung gegen `RETELL_SETUP_RULES`; ein Verstoß bricht ab. Was auch für den Notfall-Agenten gilt, steht einmal in `check-shared.ts` (`SHARED_RULES`), nie abgeschrieben.
- Grenzwerte, KI-Ansage (`RETELL_GREETING`, wörtlich, nicht unterbrechbar) und Datenschutztexte stehen in `packages/schemas/src/voice-retell-setup.ts` (`RETELL_SETUP_LIMITS` u. a.). Bauer und Prüfliste lesen beide von dort, damit die Prüfliste nicht gegen den Bauer selbst prüft.

**Vorlage v12** (`TEMPLATE_VERSION = 12`, ADR 0070, ADR 0068 Nachträge 2026-12-15 bis 2026-12-25):
- Sprachmodell aus `RETELL_MODELS` (`packages/schemas`): Standard `gpt-6.1-terra`, Rückweg `gpt-4.1`; nur `cascading`. Neuer Standard = Testsatz im Studio + neue Version; die Gegenprobe meldet jede Umstellung von Hand im Dashboard.
- Ablauf: KI-Ansage → Aufnahme (`check_menu_item`) → bei Lieferung Adresse (`validate_address`) → `quote_order` mit Name und voller Adresse → Zusammenfassung des Servers (fester Text, nicht unterbrechbar) → nur auf das ausdrückliche Ja `create_order` mit `quote_id` (über `const` aus der Variable, nie vom Modell) → genau ein fester Endsatz („aufgenommen“, „unklar“, „schon aufgenommen“). Ändern führt zurück in die Aufnahme, Nein ins Ende ohne Bestellung.
- `quote_ask` spricht die Rückfrage des Servers (Name, Straße) und legt danach neu an; `requote` liest nach `total_changed` die neue Zusammenfassung und holt ein neues Ja.
- Nach dem Anlegen erst Ausführungsstatus `failure`, dann `ok == false`, dann die Ergebnisse; jeder unklare Ausgang endet in „unklar“, nie in „nicht angelegt“.
- Globale Knoten führen je Lage in ein eigenes Ende (`GLOBAL_ENDS`, seit v12): Mensch verlangt, laufende Bestellung, Beschwerde, nicht verstanden. Ihre festen Sätze (`RETELL_WAY_OUT_TEXTS`) sagen, dass nichts bestellt ist. Bei `hand_to_human` spricht die KI den Server-Satz nicht. Kein Versprechen, zu verbinden oder zurückzurufen.
- Abgebildet werden nur Antwortfelder, die zusammen mit `ok` sicher vorhanden sind.
- Kein `get_customer_by_phone` in v7.
- Seit v3: `check_menu_item` nimmt `extras`/`without` (Namen) und `option_ids`/`removed_ingredient_ids` (Kennungen), `quote_order` die Kennungen je Position. Allergen-Fragen beantwortet der Prompt fest mit „Dazu habe ich leider keine Angabe.“ bzw. „Zu Extras habe ich keine Angabe.“ (K23, bis Q17/Q88), nie „frei von“. Notizen (`note`) nimmt die Vorlage seit v12 an.
- Seit v4 (Kombis, ADR 0065 Nachtrag 2026-12-12): `quote_order` nimmt `combos: [{ offer_id }]` (nur vom Gast genannte) und `combo_answer` (`ja`/`nein`, als `const` eingesetzt, vom Extraktionsknoten nach dem Kombi-Hinweis S4 abgelegt). Vom Hinweis führt kein Weg zum Anlegen; die KI nennt nie Betrag, Ersparnis oder Positionen.
- Seit v5: Name am Ende der Aufnahme, kein Wartesatz bei `quote_order`, nach `invalid_arguments` genau eine stille Berichtigung (`quote_retry`), danach die Bitte an den Gast, die Bestellung zu wiederholen (`quote_again`); jede Runde endet mit einer Frage, weil Retell die Wege erst nach einem Wort des Gastes prüft; feste Plätze im Dashboard (`PLACES` in `build.ts`; jeder neue Knoten braucht einen).
- Seit v6: kurze KI-Ansage „KI-Assistent von …“; ohne Gericht fragt die KI nur „Was möchten Sie bestellen?“, dann Gerichte → „sonst noch“ → Bestellart (nur wenn offen) → Name. Die Größe gibt die KI als `size` nur mit den Worten des Gastes zur Größe zurück (mit `item_id`), auch nach „Pizza Funghi, welche Größe?“; bei neuer Größe ohne `variant_id`; `variant_id` nur beim erneuten Prüfen eines bestätigten Gerichts mit gleicher Größe, nie zusammen mit `size`. Die Größen nennt der Server, sobald der Aufruf `size` oder `item_id` trägt; fragt der Gast zurück, welche es gibt, ruft die KI mit `item_id` ohne `size` erneut auf. Nach `retry_call` berichtigt sie `check_menu_item` sofort und still. Steht die Bestellart fest, gibt die KI `order_type` bei jedem `check_menu_item` mit, sonst nicht; solange der Aufruf keine `order_type` trägt, nennt der Satz zu einem Treffer keinen Betrag, nur „…, notiert.“ (der Kern rechnet dann mit Lieferung).
- Seit v7: Wartezeit nach dem Satz des Gastes (`responsiveness` 0,9 = mindestens 1 s, `RETELL_SETUP_LIMITS.listeningResponsiveness`) genau an `RETELL_LISTENING_NODE_IDS` (`take`, `delivery`, `quote_ask`); nie am Agenten, dort nur `enable_dynamic_responsiveness: true`. Regel `turn_taking`. Zurücklesen vergleicht Zahlen mit Toleranz 10⁻⁶. `stt_mode: accurate` kann den Erkennungs-Anbieter wechseln (Unterauftragsverarbeiter, Sirat entscheidet). Unvollständige Sätze zählen im globalen Ausweg nicht als unverständlich. Nur auf die Frage nach der ganzen Karte sagt die KI fest „Die ganze Karte kann ich am Telefon nicht vorlesen. Sagen Sie mir gern, worauf Sie Lust haben.“; eine Sorte wie „Pizza“ prüft sie mit `check_menu_item` (das System fragt, welches Gericht), nach einer Zutat ohne Gericht sucht sie nicht.
- Seit v9 (Gerichte mit Sorte und Nummer, ADR 0068 Nachtrag 2026-12-22): Die Server-Suche findet ein Gericht über seinen ganzen Namen oder seine Nummer, auch mit der Sorte davor oder dahinter („Pizza Vesuvio"), sonst über den Anfang des Namens. Die KI prüft jeden nach einer Rückfrage oder nach „nicht gefunden" neu oder anders genannten Namen wieder mit `check_menu_item` und sagt nie von sich aus, dass es ein Gericht nicht gibt. `query` trägt Name oder Nummer mit der Sorte, auch aus einem früheren Satz; Größe, Menge, Extras und „ohne" gehören in ihre eigenen Felder. Nennt der Gast nur eine Sorte mit vielen Gerichten, antwortet der Server mit Ausgang `kind_only` und `next_step` `ask_which_item` ohne Kandidaten, und die KI gibt wieder `query` hin; nennt er bei gleichem Namen in zwei Kategorien Kandidaten mit der Kategorie im Namen, nimmt die KI die `item_id` des gewählten. Bestätigung und Zusammenfassung nennen so ein Gericht mit der Kategorie (`spokenItemName`), die Bestellung behält den Namen der Karte. Als Sorte zählt nur das Wort der Kategorie selbst (`stem` in `spoken-item.ts`): „Pizza“ meint nie „Pizzabrötchen“.
- Seit v10 (Alltagssprache, ADR 0068 Nachtrag 2026-12-23): Namensliste nur im Aufnahme-Knoten und nur zum Verstehen, nie zum Vorlesen oder Anbieten. Gebeugte Namen und Größen gibt die KI als Namen der Liste („einen grünen Salat" → „Grüner Salat"), bei nur Ähnlichem fragt sie „Meinen Sie …?" und nimmt es nie still. Nummer und Name gehen zusammen in `query`. Prüfregel `menu_names`; die Text-Regeln (Preis, Rufnummer, Testwert) blenden die Namenszeilen aus.
- Seit v11 (besser hören, ADR 0068 Nachtrag „Version 11“): An `RETELL_PATIENT_RECOGNITION_NODE_IDS` wartet auch die Spracherkennung (`patientRecognition`: Deepgram Nova 3 wie im Standard, 800 ms statt 100); Agent und alle anderen Knoten tragen kein `stt_mode`. Hörhilfe über 100 Namen: einzelne Wörter der ganzen Karte, fremd geschriebene zuerst (`hearing-words.ts`), dazu die Kategorien (`category_names`). Verhörte Sorte („Pisek Tuno“) → `similar` mit der Sorte im Namen; Größe im `query` („Tonno in klein“) trennt der Server ab.
- Seit v12 (ohne stille Verluste, ADR 0068 Nachtrag „Version 12“): Sonderwunsch geht als `note` an `quote_order`, bis auf den Bon; Wunschzeit sagt die KI mit festem Satz ab. Ist die Aufzählung zu lang, kommt sie in `summary_parts` (`start`, `part_1` … `part_6`), je Teil ein Knoten mit eigenem Ja. `order_rejected` führt über `quote_rejected` („Bestellt ist noch nichts“) zu einem neuen Angebot, statt zu enden. Bei Lieferung ohne übermittelte Nummer fragt der Server einmal (`phone_missing`), nach einer unbrauchbaren noch einmal, dann geht es ohne; eine genannte Nummer zählt nur ohne übermittelte, auch bei Abholung. Die eigene Nummer des Restaurants zählt als keine. Nennt der Gast eine Allergie, sagt die KI einmal, dass sie das nicht an die Küche weitergeben kann, und notiert nichts; jede Kante, die weiterführt, schließt eine zum ersten Mal genannte Allergie aus (`RETELL_NO_NEW_ALLERGY_CONDITION`).
- Der Server fragt ebenso nach: `similar` (1–3 Kandidaten, auch bei nur einem) nimmt nie still etwas Ähnliches. Gegen Endlosschleifen zählt `createCallRepeats` je Anruf im Arbeitsspeicher (`break-loop.ts`): zweiter ungültiger Aufruf → Satz statt stillem `retry_call`, fünfter → Übergabe; dritte gleiche Rückfrage → Ausweg-Satz; bei Adresse nach fünf, bei Angaben zu `quote_order` nach drei gleichen → Übergabe (`END_AT`, Klasse `asked_too_often`).
- Ein Kanten-Prüfstand im Test fährt den Ablauf mit dem echten `handleFunctionCall`; er ersetzt den Web-Call bei Retell nicht.

**Notfall-Agent** (Rolle `fallback`, ADR 0068 Nachtrag 2026-12-17): je Restaurant ein zweiter Agent, fest an der Nummer, ohne Server und ohne Werkzeuge. Beschreibung `FallbackAgentSpec` (`fallback-agent-spec.ts`), Vorlage `buildFallbackSetup` (eigene `FALLBACK_TEMPLATE_VERSION`, seit 2026-12-26 Fassung 2), Prüfliste `checkFallbackSetup` (`FALLBACK_SETUP_RULES`) in `template/fallback-*.ts`.
- Ablauf: S16 wörtlich mit Restaurantname (Unterbrechung 0) → `cold_transfer` per `sip_refer` an die zweite Nummer → bei Fehlschlag S15. Höchstdauer 2 min, strengste Speicherstufe, kein Flex Mode, Datenschutz-Kurzhinweis aus wie beim Bestell-Agenten.
- Die zweite Nummer steht als feste E.164-Nummer **nur** im Durchstell-Knoten (bei Serverausfall kommt keine Variable an). Die Prüfliste macht jede feste Nummer anderswo rot; die Regel `phone_number` des Bestell-Agenten macht jede rot. Ein Datum in einem Namen ist für beide keine Rufnummer.
- Der Fingerabdruck enthält Rolle und Nummer: Eine neue zweite Nummer zieht nur den Notfall-Agenten nach. Er geht nie von selbst live, auch nicht mit `data_only`: Ein neuer Entwurf wird sofort als `fallback_publish_pending` gemeldet, live schaltet ihn `pnpm voice:publish-agent`. Bis dahin stellt er an die alte Nummer durch.
- Sein Ende spricht S15 vor dem Auflegen (`speak_during_execution`, Regel `end_speaks`: fester Text). Werkzeuge, globalen Prompt, Variablen und Hörhilfe sendet er nicht, auch nicht leer (`RETELL_ORDER_ONLY_*_FIELDS`); die Gegenprobe verlangt, dass dort nichts steht.
- Er abonniert nur `call_ended`.

**KI an/aus (FA-13):** Schalter in `voice_intake_settings`, ohne Zeile aus. `readAiIntakeState(tx, now)` in `intake-state.ts` liefert `decision`: `active` nur bei an **und** geöffnet (Pause zwischen zwei Zeitfenstern = geschlossen), sonst `switched_off` oder `closed`. Geschaltet wird nur über `setAiIntake` (`set-ai-intake.ts`), das `voice_intake.switched` `{from, to}` schreibt. Wer vor dem Abheben fragt (V3c), wertet jede Ausnahme und jedes Ergebnis ≠ `active` als „nicht abheben“.

**Messen (Q5):** `pnpm voice:measure-menu --dir <Kundenordner>` zählt die Namen einer Import-Karte (vier CSV-Dateien, ADR 0057), nur Zahlen, und sagt, ob sie in die Anweisungen passen. Fehlen sie dort, melden es auch `voice:sync-agent` und der Takt (`menu_names_left_out`).

**Offen für den Studio-Test**, bevor V3b etwas Echtes anlegt: die sieben Punkte in [AP-202](../../../docs/arbeitspakete/AP-202-voice-agent-aus-speisekarte.md), Abschnitt „Schritte“.

## Abgleich mit Retell (ADR 0068)

Stand je Agent in `voice_agent_syncs`. Code: `sync-state.ts` (Sperre, Buchungen, Rückzug), `sync-agent.ts`, `publish-agent.ts`, `create-agent.ts`, `sync-events.ts`, `register-voice-module.ts`.

**Je Rolle** (`orderBinding` / `fallbackBinding`): Jede Rolle läuft getrennt durch dieselben drei Teile. `syncVoiceAgent` gleicht beide ab, `combineSyncResults` fasst zusammen: Scheitert einer, scheitert der Abgleich, ohne das Ergebnis des anderen zu verlieren, Erfolg wie Fehler. **Je Rolle eigene Takte:** `voice_sync` und `voice_drift` für den Bestell-Agenten, `voice_fallback_sync` und `voice_fallback_drift` für den Notfall-Agenten (Codes mit Präfix `fallback_`). Jeder Takt sucht, gleicht ab und bucht nur Stände seiner Rolle (`rowsOfRole`); nie zwei Rollen in einem Lauf zusammenfassen, sonst verdeckt der Fehler der einen die Meldung der anderen. Höchstens ein nicht widerrufener Agent je Restaurant und Rolle.

- **Drei Teile, nie Netz in einer Transaktion.**
  1. Transaktion: Stand sperren (`FOR UPDATE SKIP LOCKED`, sonst `busy`, nie warten), Fingerabdruck vergleichen, Sperre mit Zufalls-Token und Ablauf nehmen, `synced_fingerprint` leeren.
  2. Ohne Transaktion: Der Adapter schreibt den vollständigen Stand, nie Teiländerungen, und liest ihn zurück.
  3. Transaktion: gebucht wird nur, wenn `reclaim` die Sperre mit dem eigenen Token findet, sonst `lease_lost`. Kam während Teil 2 eine Änderung (`change_seq`), bleibt der Stand `pending`.
  - Wirft Teil 2, gibt `releasedOnThrow` die Sperre frei.
- **Live-Schutz:** Teilt der Entwurf die Ablauf-Version einer veröffentlichten Version, schreibt der Adapter nichts (`live_flow_shared`). Wie `unauthorized`, `not_found`, `invalid_request` und `setup_rejected` gibt das sofort `failed`.
- **Veröffentlichen:**
  - Die erste Version und jede neue Vorlagen-Version gehen nur per `pnpm voice:publish-agent` live.
  - Automatisch nur mit `FLOVU_VOICE_AUTO_PUBLISH=data_only`, nur vom Takt und nur bei reiner Namensänderung: Vorlagen-Version und Rahmen (`agentSpecFrameFingerprint`, alles außer den Namen) gleich der veröffentlichten Fassung (`shouldAutoPublish`).
  - Jede gebuchte Version des Bestell-Agenten steht in `voice_agent_publications` (die des Notfall-Agenten nie: ihr Fingerabdruck entsteht aus der zweiten Nummer). **Rückweg:** `pnpm voice:restore-agent` bucht die vorige, sobald Retell sie als veröffentlicht bestätigt (`restore-agent.ts`), nur für den Bestell-Agenten; bei Retell ändert sich nichts. Solange eine zurückgenommene Version über der gebuchten liegt (`ROLLED_BACK`), veröffentlicht kein Takt von selbst, `voice:publish-agent` nur mit `--replace-restored`, und der Tageslauf prüft nur, ob Retell die Version noch als veröffentlicht führt. Gehört sie zu einer anderen Vorlagen-Version als der Server, warnt der Befehl (Notfallplan, Fall K), sperrt aber nicht.
  - `pnpm voice:sync-agent [--create]` legt an oder gleicht ab, veröffentlicht nie und holt einen `failed` zurück.
- **Markieren:** `sync-events.ts` teilt jede Kartenart fest ein (`mark` / `ignore` / `mark_new_price`). Eine neue Art im Kern lässt die Typprüfung scheitern, bis sie eingeteilt ist. Der Handler setzt nur `pending` und zählt `change_seq` hoch. Kartenereignisse markieren nur die Rolle `order`, `tenant.transfer_phone_changed` nur `fallback`.
- **Takt über `ctx.timers.every`** (Kern `timer-pass.ts`):
  - `listTenants` liest im Rundblick nur Restaurant-Kennungen (`listTenantsWithDueVoiceSync` mit Rolle und deren Vorlagen-Version; Policies `voice_sync_scan` und, für die Rolle aus `voice_agents`, `voice_call_audit_scan`).
  - `runTenant` bekommt einen `TenantScope` und arbeitet nur über `scope.transaction`, also `withTenant`.
  - Meldungen gibt der Lauf als `notices` zurück; `reported_at` wird erst in `afterNotices` gebucht. `rate_limited` beendet den Durchlauf (`stopPass`).
- **Rückzug:** Ein gescheiterter Versuch zählt `attempts` (1/2/4/8/16 min, beim sechsten `failed`). Ein Lauf, der nichts buchen konnte (Wurf, `busy`), ist kein Versuch: `holdBack` hält das Restaurant zurück und verdoppelt die Wartezeit über `hold_count` bis 16 min. Jede Buchung eines Laufs setzt `hold_count` auf 0.
- **Gegenprobe** (`readBack` in `admin.ts`): Gesendetes muss gleich zurückkommen; `NEVER_SET_*` muss leer sein; jeder Freitext in einem Feld, das flovu nicht sendet, ist eine Abweichung (`hasForeignText`). Schreibt Retell ein neues Feld mit harmlosem Text aus, gehört es nach `WITHOUT_EFFECT`.
- **Ausfall-Wächter** (`apps/api/src/voice-provider-watch.ts`, Probe `providers/retell/probe.ts`): alle 5 Minuten eine lesende Anfrage für das ganze Konto; der dritte Fehlschlag in Folge meldet `server.voice_provider_down`, Erinnerung je Grund alle 6 h; `rate_limited` zählt nicht. Er sieht die Verwaltung, nicht die Telefonie.
- **Einstellungen:** `FLOVU_RETELL_ADMIN_API_KEY` ist ein eigener Schlüssel, nie einer aus `FLOVU_RETELL_API_KEYS`. Ohne ihn läuft kein Takt, markiert wird trotzdem. Mit ihm ist `FLOVU_PUBLIC_HOST` Pflicht, sonst bricht der Start ab.

## Function Calls

| Function | Kern-Abfrage | Zweck |
|---|---|---|
| `check_menu_item` | `checkMenuItem` | Artikel, Verfügbarkeit, Größe, Wahlgruppen, Preis; ein Angebot per Namen mit Kennung und Bestandteilen, ohne Preis |
| `quote_order` | `saveConversationQuote` → `saveOrderQuote` | legt das Angebot ab (ADR 0070) und liefert Nummer, Summe und Zusammenfassung zum Vorlesen; das Gesprächsende verwirft die Angebote des Anrufs |
| `validate_address` | `checkDeliveryAddress` | Straße/Ort auflösen, Straße gegen Postleitzahl prüfen (`street_elsewhere`, einmal je Gespräch gefragt, dann gilt das Wort des Gastes), Liefergebiet mit Gebühr, Mindestbestellwert, Lieferzeit |
| `get_opening_state` | `checkOpeningState` | offen bis wann, sonst nächste Öffnung |
| `get_customer_by_phone` | `findKnownCustomer` | fragt, ob es wieder an die gemerkte Straße gehen soll, nur bei `delivery`; nennt nie mehr als die Straße (E25, ADR 0074 B5). Danach genügt `use_remembered_address: 'ja'` an `quote_order`; eine genannte Adresse geht vor. Nicht in der Vorlage |
| `create_order` | `createOrderFromQuote` → Schreibweg von `createOrder` | nur nach dem Ja, Argument nur `quote_id` (ADR 0070): Schlüssel `quote:<id>`, erwartete Summe = Summe des Angebots; Ergebnisse unten |
| `escalate_to_human` | — | erst V5; Ziel und Verhalten bei Nichtabnehmen: [OFFEN] |

**Ort:** Die Prüf-Abfragen liegen im Kern unter kanalneutralen Namen (Spalte 2) und lesen nur, außer `quote_order`: Es legt die Zeile des Anrufs in `voice_calls` an, legt das Angebot ab und macht ältere Angebote des Gesprächs ungültig. Argumente und Ergebnisse stehen in `packages/schemas/src/order-checks.ts`. Sätze und Handler liegen im Modul: `handle-check-call.ts`, `speech/*`, `check-port.ts`. WhatsApp (ADR 0024) nutzt dieselben Kern-Abfragen und baut eigene Texte.

**Antwortform:**
- `say` ist immer ein Satz an den Anrufer und darf leer sein.
- Anweisungen an die KI stehen nur im geschlossenen `next_step`: `proceed`, `ask_size`, `ask_choice`, `ask_which_item`, `ask_extra`, `ask_postal_code`, `ask_district`, `ask_name`, `ask_street`, `ask_phone`, `offer_alternative`, `offer_combo`, `inform_closed`, `hand_to_human`, `retry_call` (eigenen Aufruf berichtigen). Genau dann, wenn ein Ergebnis von `quote_order` an einen Menschen übergibt, steht `next_step` auch oben in der Antwort.
- `quote_order` ohne neues Angebot: `name_missing` (`ask_name`), `street_missing` (`ask_street`), `phone_missing` (`ask_phone`, nur Lieferung ohne übermittelte Nummer), `address_missing` (`ask_postal_code`; auch bei fehlender, leerer oder `null`-Postleitzahl und bei Adresse `null`), `quote_limit_reached` und `day_closed` (beide `hand_to_human`), sonst die Ablehnungen der Rechnung.
- Kombis in `quote_order`: `combo_hint` (`offer_combo`, höchstens einmal je Gespräch, gemerkt in `order_quotes` als sofort ungültiges Angebot), `combo_unavailable` (unbekannt, fremd oder heute nicht gültig, ohne Unterschied), `combo_incomplete`. Alle drei ohne Angebotsnummer.
- Gleicher Sachverhalt ergibt in allen Funktionen denselben `next_step`.
- Die Antwort wird vor der Rückgabe gegen das Schema geprüft.

**Bereinigung an der Grenze** (`withSpokenGapsDropped` in `handle-check-call.ts`, nur `quote_order`, vor dem Schema): Was der Gast nicht gesagt hat, fehlt. Leere, nur aus Leerzeichen bestehende oder `null`-Felder (Name, optionale Adressfelder) gelten als nicht genannt. Eine Adresse bei Abholung fällt weg. Fehlt bei Lieferung die PLZ (leer, `null` oder ganz weg) oder ist die Adresse `null`, fällt die Adresse weg und der Server fragt nach der PLZ (`address_missing`). Gelesen werden nur eigene Felder. Alles andere entscheidet das strikte Schema: unsichtbare Zeichen, unbekannte Felder, falsche Typen bleiben `invalid_arguments`.

**Rückfragen ohne Kreis:**
- Eine Rückfrage nennt Kandidaten mit Kennung (`item_id`, `variant_id`, `group_id`/`choice_id`), beim Ort mit Namen.
- Die Antwort auf Gericht, Wahl, Extra oder Zutat kommt als Kennung aus genau dieser Liste; nach Namen wird dort nur beim ersten Aufruf zugeordnet. Die Größe ordnet der Server immer aus den Worten des Gastes zu (`size`), auch nach der Rückfrage; `size_unknown` liefert die Kennungen trotzdem mit, dass die KI keine davon wählt, steht nur im Prompt.
- Was sich nicht eindeutig klären lässt, geht an `hand_to_human`, nie raten.
- Eine Teil-ID, die nicht zum Artikel gehört, ergibt überall `part_not_on_item`.
- Extras und „ohne“: Namen nur beim ersten Aufruf (normalisiert, gleich oder eindeutiger Präfix); unklar → `extra_unknown`/`without_unknown` mit `ask_extra` und Kandidaten; nichts Passendes → `part_not_offered`; ein Extra ohne Aufpreis für die Größe → `price_missing`. „Doppelt Salami“ → `extra_unknown` mit `once_only`: Ein Extra gibt es je Gericht einmal. „Ohne“ gibt es nur für an der Karte gepflegte Zutaten.

**`create_order` (ADR 0070, Nachtrag 2026-12-10):** in `check-port.ts` (`createOrderOfCall`), unter der Sperre der Anruf-Zeile.
- `ordered`: Bestellart und vorgelesene Minuten, nie die Bestellnummer. Die Bestellung hat Kanal `voice`, ist unquittiert und trägt „· KI“; der Bon kommt mit `order.acknowledged`, spätestens nach 2 Minuten als Notdruck.
- `total_changed` mit `next_step` `requote`: Der Server legt aus demselben Entwurf sofort ein neues Angebot an (neue Nummer, Summe, Zusammenfassung); eine Bestellung entsteht nicht.
- Übergabe ohne Bestellung bei `already_ordered` (Anruf hat schon eine), `quote_unknown` (auch die Bestellung eines anderen Anrufs zu dieser Nummer), `quote_superseded`, `quote_expired`, `day_closed` und `order_rejected` (erwartbare Ablehnung des Kerns, mit Code).
- Eine Wiederholung derselben Nummer im selben Anruf liefert dieselbe Antwort, auch nach dem Gesprächsende. Sonst legt ein beendeter Anruf nichts mehr an.
- Der Anruf hält die Bestellung in `voice_calls.order_id` (`outcome = 'ordered'`, danach nie geändert, Migration 0059). Endet er ohne Bestellung, setzt das Ende `no_order`; `ordered` bleibt.
- `createOrder` lehnt das Präfix `quote:` in jeder Schreibweise ab; der Angebotsweg nutzt das paketinterne `createOrderUnderQuoteKey`, das zusätzlich `orders.quoted_minutes` aus `order_quotes.promised_minutes` schreibt.

**Einwilligung in `create_order` (K20, ADR 0066 Abschnitt 1):** `remember_customer` (`ja`/`nein`) und `consent_text_version` sind ungeprüfte Argumente. Es zählt nur genau `ja` oder `nein` mit Fassung 2 (Frage am Telefon; 1 ist die der Annahme) und übermittelter Nummer; sonst gilt „nicht gefragt“, und die Bestellung entsteht trotzdem. Gemerkt wird im Kern nur bei einer Lieferung. Neuer Wortlaut heißt neue Fassung.

**`escalate_to_human` (ADR 0074):** legt vor der Übergabe den Rückruf-Zettel an (`openTicketOfCall` → `openCallbackTicket` im Kern), höchstens einen je Gespräch, auch nach dem Gesprächsende. Ein weiterer Aufruf trägt nur eine fehlende Nummer nach (`number_added`). Argumente `reason` (feste Liste, sonst `other`), `callback_phone` (zählt nur ohne übermittelte Nummer und nur, wenn sie wählbar ist), `draft` (Kennungen, Name, Adresse; Notizen fallen weg), `quote_id` (ohne Wirkung). Kein Argument ist ungültig (`readEscalation`). Antwort nur `has_callback_number` `ja`/`nein`, `say` leer. Unklarer Ausgang → 503 wie bei `create_order`, Frist 2 s. **Noch nicht in der Vorlage:** erst nach Anzeige und Ausrollen aller drei Images. Ein „Ja“ auf „Adresse merken?“ ersetzt am Telefon nie eine andere gemerkte Adresse (`keep_known_address`).

**Siegel:** Was eine Antwort festschreibt (Bestellung, Angebot), wird erst nach bestandener Antwortprüfung festgeschrieben. Der Handler reicht `checkAnswer` (im Betrieb `checkAnswerBySchema`) in die Transaktion; lehnt sie ab, rollt sie zurück (`not_sealed`). `quote_order` macht zuerst die älteren Angebote ungültig und legt das neue in einen Savepoint; Ablehnung oder Wurf rollt nur den Savepoint zurück.

Argumente sind LLM-Ausgabe, also Benutzereingabe: strikt mit Zod geprüft, ohne alles, was der Server setzt (übermittelte Rufnummer, Uhr, Akteur). Es gibt keine Function für Rabatt, Storno oder Preisänderung — die KI kann technisch nichts zusagen, was Geld kostet. Die Summe liest die KI aus der Serverantwort vor, sie rechnet nie selbst.

## Budgets

- **Latenz:** Gespräch unter 1 s. Serverseitig je Function Call Ziel unter 150 ms. Messen und je Aufruf protokollieren (ohne Personendaten).
- **Kosten:** bis 0,15 €/Min tragfähig, über 0,20 €/Min Preismodell anpassen. Kosten je Anruf in `voice_calls` mitschreiben.

## Eingang (Webhook)

`POST /api/voice/retell/events`, `POST /api/voice/retell/functions` und `POST /api/voice/retell/call-inbound` in `apps/api/src/routes/voice-retell*.ts`. Reihenfolge je Anfrage:

1. **Erlaubnisliste** `FLOVU_RETELL_SOURCE_IPS`: fremde Quelle → 403 in `onRequest`, vor Body und HMAC. Pflicht, sobald `FLOVU_RETELL_API_KEYS` gesetzt ist; Netze weiter als /16 (IPv4) bzw. /32 (IPv6) sind verboten.
2. **Drossel.**
3. **Signatur** `X-Retell-Signature: v={ms},d={hex}`: HMAC-SHA256 mit dem API-Key über roher Body + Zeitstempel, ±5 Minuten, gegen eine Schlüsselliste. Fehlschlag → 401.
4. **Parse** → 400.
5. **Agent → Tenant und Rolle** über `voice_agents` (`resolveVoiceAgent`, Lookup ohne BYPASSRLS, Skill `fluvo-multi-tenant`), nie über die Rufnummer.

**Vor dem Abheben (`call_inbound`, ADR 0067 §4a):** Retell fragt, wer annimmt. Code: `voice-retell-inbound.ts`, reine Entscheidung `decideInbound` (`inbound-decision.ts`), Antwortform im Adapter (`providers/retell/inbound.ts`).
- Quelle (403) und Signatur (401) vor dem Lesen des Inhalts. Danach immer 200; Frist 1 s (`INBOUND_DEADLINE_MS`). Bei Frist, Fehler, unlesbarem Inhalt, unbekanntem oder widerrufenem Agenten die **leere Antwort** `{"call_inbound":{}}`: Dann nimmt der Notfall-Agent an der Nummer ab, nie geht ein Anruf verloren.
- Feste Reihenfolge: Sperre (K38, heute immer `false`) → KI nicht aktiv → außerhalb der Öffnungszeit → Tablet stumm → Flut-Bremse → Bestell-Agent. Fälle 2–5 gehen an den Notfall-Agenten, ebenso ein Bestell-Agent ohne veröffentlichte Fassung. Ein abgeschlossener Geschäftstag zählt wie geschlossen. „KI aus“ und „geschlossen“ lassen sich an einer Stelle (`unavailableAction`) auf `reject` umstellen; Tablet stumm und Flut nie. Jede Annahme braucht die zweite Nummer, sonst leer.
- Gewählt wird nur per `override_agent_id` **mit** `override_agent_version` (gebuchte veröffentlichte Version, `readLiveVoiceAgents`), **nie** `agent_override`. Welche Version Retell ohne das Feld nimmt, sagt die Doku nicht (Testanruf offen, ADR 0068 Nachtrag 2026-12-25). `custom_sip_headers` werden nie gelesen, gespeichert oder geloggt (sie können die unterdrückte Nummer tragen). In die Variablen geht nur, was die Vorlage benutzt, heute `quote_id` (leer); vom Anrufer nichts.
- Die Entscheidung je Anruf steht in `voice_calls.webhook_decision` (ohne Nummer, nicht änderbar). Dieselbe Anruf-ID bekommt dieselbe Art und denselben Agenten. Abgelehnte Anrufe zählen in der Nachkontrolle nicht.
- **Flut-Bremse** (`voice-inbound-flood.ts`): höchstens 5 Bestell-Anrufe je Restaurant gleichzeitig, nur im Prozess (ADR 0036), ohne Nummer. Der Platz wird beim Wählen des Bestell-Agenten atomar belegt (`tryHold`), sonst Notfall-Agent; frei bei `call_ended` (auch mit unbrauchbaren Zeiten, dann trotzdem 400) oder nach 10 min.
- Nähte, hereingereicht: `isAiIntakeActive` (nur der Schalter, die Öffnung prüft die Entscheidung), `readTransferPhone`, `isIntakeDeviceReachable`. Die Uhr kommt von außen. Im Server füllt sie `voice-inbound-ports.ts`; das Tablet gilt dort fest als erreichbar, bis der Server sein Lebenszeichen kennt.

**Nur der Bestell-Agent ruft Funktionen auf.** Ein Aufruf mit der ID des Notfall-Agenten wird wie ein unbekannter Agent behandelt (gleiche Antwort, keine Unterscheidung nach außen).

**Keine Signatur-Sperre je IP:** Retell sendet für alle Kunden von denselben Adressen. Eine Sperre ließe jeden fremden Retell-Kunden Retell bei uns aussperren.

**Ereignisse:** idempotent über (`call_id`, `event`) in `voice_calls`, ohne Rufnummer und ohne Transkript. Ein Doppel bekommt 2xx, ein unerwarteter Fehler 5xx, damit Retell wiederholt: Ohne 2xx binnen 10 s schickt Retell ein Ereignis bis zu dreimal erneut (`retell-ai/doku/features/webhook-overview.md`). Ein Ende auf belegtem Gespräch antwortet deshalb mit eigener kurzer Sperrfrist (2 s je Wartestelle) 503 `busy`. Dauer und Ergebnis (`ordered` / `escalated` / `no_order`) stehen dort für das spätere Metering.

**Funktionsaufrufe:** Frist 2 s ab Eingang. Nach gültiger Signatur 200, notfalls `hand_to_human` (unbekannter Agent, Drossel, Fehler, Fristablauf, unlesbarer oder zu großer Body). Diese Werkzeuge wiederholt Retell nicht (`max_retry` 0); ein belegtes Gespräch bei `quote_order` endet deshalb in der Übergabe, nicht in 503. Die übermittelte Rufnummer kommt nur aus `callerPhoneOf`: erst `from_number`, dann `user_number` im signierten Body, sonst `null`.

**Ausnahme `create_order`:** Frist 6 s ab Eingang; nur für Test-Restaurants (`tenants.is_test`) und nur zur Probe per `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS` änderbar (1 bis 6000 ms, also nie länger als der Standard; Warnung beim Start nur mit eingeschalteter Telefon-KI). Die Marke liest das Anlegen in seiner Transaktion unter RLS über `tenantIsTest` des Kerns, als eigene Anweisung gleich nach dem Setzen der Sperrfrist (`onTestMark`); dann ersetzt die Route die Frist, wie jede ab Eingang. Ohne gelesene Marke gilt immer 6 s. Die Logzeile `voice.order_unavailable` nennt beim Grund `deadline` die Frist (`deadline_ms`). Ist der Ausgang unklar, antwortet der Server 503 ohne Satz, nie „nicht angelegt“. Unklar heißt: Frist um, Anruf gesperrt, unerwarteter Fehler, Agent unbekannt oder nicht nachschlagbar, Drossel. Retell wiederholt, und die Wiederholung findet die Bestellung über `quote:<id>` oder legt sie an. Deshalb gibt Vorlage v2 `create_order` 8 s und genau eine Wiederholung (Prüfliste: 7–8 s, die übrigen Werkzeuge 3–4 s ohne Wiederholung). Dass Retell nach 503 wiederholt, ist vor dem Livegang im Web-Call zu belegen, mit einem Test-Restaurant aus `pnpm tenant:create --test` und kurzer Frist.

**Angebote (ADR 0070):** Gesprächskennung ist `voice_calls.id`, vom Server erzeugt, nie die Anruf-ID von Retell und nie ein Argument der KI. Höchstens 10 gespeicherte Angebote je Gespräch. Sperrfrist beim Ablegen 350 ms, beim Anlegen 650 ms je Wartestelle, beim Gesprächsende 2 s; die Wartestellen zählt der Kommentar in `check-port.ts`, eine neue gehört dort in die Rechnung. Das Festschreiben ist die letzte: Bestellung und Rückruf-Zettel, und jeder weitere Telefon-Befehl, dessen Ergebnis das Tablet zeigt, geben ihm mit `allowCommitWait` den Rest der Frist ab Eingang (`remainingMs` der Route), mindestens die Frist je Stelle, zuletzt aufgerufen. Eine aufgelöste Verklemmung (40P01) gilt wie die abgelaufene Sperrfrist (55P03) als belegt (`isLockConflict`).

**Meldeweg:** Signatur abgelehnt, fremde Quelle, unbekannter Agent, unbrauchbares Ereignis, Fristablauf — jeweils einmal je Fenster. Belegtes Gesprächsende (`server.voice_call_busy`) und Prüfung gescheitert mit `call_ended` oder `foreign_call` (`server.voice_check_failed`) einmal je Fenster und Restaurant; die Logzeile zur Meldung nennt die Zahl der unterdrückten (`suppressed`). Jede andere gescheiterte Prüfung, auch `conversation_busy`, geht einzeln hinaus.
- `create_order` mit 503: `server.voice_order_unavailable` (Grund `deadline`, `call_busy`, `failed`, `unknown_agent`, `throttled`), einmal je Fenster und Restaurant. Ein unerwarteter Fehler beim Anlegen geht zusätzlich ungedrosselt als `server.voice_check_failed` hinaus.
- `escalate_to_human` mit 503: `server.voice_ticket_unavailable`, gleiche Gründe, eigenes Tor.
- `create_order` auf beendetem oder fremdem Anruf: `server.voice_check_failed`, ungedrosselt. `order_rejected` meldet nichts.
- Ende ohne Bestellung, während noch ein gültiges Angebot lag: `server.voice_quote_lost`, ungedrosselt, je Anruf einmal.
- Vor dem Abheben (ADR 0060 Nachtrag 2026-12-17): `server.voice_inbound_failed` (unerwarteter Fehler, mit Fehlerklasse; dazu `deadline` und je Restaurant `agent_unpublished` und `agent_missing`) und `server.voice_inbound_unusable` (signiert, aber `unreadable`/`malformed`), je einmal je Fenster; ohne oder mit unbekanntem Agenten `server.voice_agent_unknown`; die Antwort bleibt leer. Auch was sich erst nach der Frist zeigt, wird gemeldet.
- `server.voice_webhook_fallback`: `call_ended` des Notfall-Agenten ohne festgehaltenes `accept_fallback`, je Anruf einmal beim ersten Festhalten des Endes. Scheitert das Lesen der Entscheidung, wird trotzdem gemeldet, nie 5xx.

**Tests mit Frist:** Nie echt warten. Die Routen nehmen `sleep(ms, signal)` als Naht (Standard `sleepUntilAborted`); Tests reichen ein gesteuertes `sleep` herein und lösen die Frist selbst aus.

**Betrieb:** Agent zuordnen mit `pnpm voice:register-agent`. Lösen mit `pnpm voice:revoke-agent` (endgültig; ein fremder Agent ergibt `not_found`, ohne etwas zu verraten). Wechselt Retell seine Absender-Adressen, ist die KI aus, bis die Liste gepflegt ist.

**Grundsätze (Sirat, 2026-12-01/02):**
- Alle Agenten liegen in fluvos eigenem Retell-Konto, je Umgebung ein eigener Workspace mit eigenem Schlüssel. Kein Restaurant bekommt einen eigenen Schlüssel.
- Der API-Key liegt nur auf dem Server.
- Das Transkript läuft nur durch, gespeichert wird es nicht. Kein Audio.

## Datensparsamkeit

In die Voice-/LLM-Kette nur Bestellinhalt und eine pseudonymisierte Kennung.

- Die übermittelte Rufnummer kommt nur aus dem Server-Kontext (`callerPhone: string | null`); `null` heißt „keine Nummer“ und ist ein normaler Fall. Eine genannte (`contact_phone`) zählt nur dann und nur als Kontakt an der Bestellung, nie als Kundenschlüssel und nie für „Adresse merken?“.
- Name, angezeigte Nummer und Etage des Stammkunden werden für die KI gar nicht gelesen; vorgelesen wird nur die Adresse (Sirat 2026-12-01).
- Gemeldet werden nur Funktion, Ergebnis, Dauer, Anruf-ID, bei unerwarteten Fehlern die Fehlerklasse und bei `invalid_arguments` Feld und Art des Fehlers (`invalid_fields`), nie der Wert.
- Die Adresse eines Stammkunden wird vorgelesen (Sirat 2026-12-02); das Risiko einer gefälschten Anrufernummer klärt der Anwalt vor echten Anrufen.

## Telefonie

Overflow-Modus: Rufumleitung bei Nichtmelden vom Restaurant-Anschluss auf die Plattform-Nummer, An/Aus-Schalter im MVP. Je Restaurant eine eigene Nummer, an der fest der Notfall-Agent hängt (ADR 0067 Punkt 2); den Bestell-Agenten wählt erst der Server vor dem Abheben. Fällt unser Server aus, stellt der Notfall-Agent zur zweiten Nummer durch. Fällt das Internet oder der Anbieter aus, klingelt das Telefon normal durch (Grenzen davon: ADR 0067 F4). Ob bei der Umleitung die Nummer des Anrufers ankommt, hängt vom Netzbetreiber ab — [OFFEN], vor dem Bau mit dem Pilot-Anschluss testen.

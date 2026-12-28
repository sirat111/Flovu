# Server-Schnittstelle · Bestell-KI (Vorlage „bestellung")

Phase 3 (PHASEN.md). **Entwurf vom 2026-12-02**, am selben Tag um die Befunde von `architect` ergänzt (B1, M1–M10,
neue Gruppierung der Lücken). Gilt für **beide** Ablauf-Varianten: A Prüfliste (`ablauf.md`) und B Zweige
(`ablauf-variante-zweige.md`). Sirat hat E20 bis E24 am 2026-12-02 wie empfohlen entschieden (§7); der Entwurf ist
darauf gezogen. Keine Retell-Aufrufe, keine Simulation.

**Nachgezogen am 2026-12-02 in Phase 4** um V1–V14 aus `texte.md` §7, darunter die Befunde von `compliance-guard`
(V12–V14). V2, V3, V5 und V12 ändern die Schnittstelle nur in diesem Entwurf; die ADRs folgen bei AP-192. Sirats
Antworten zu T1–T3 (`texte.md` §9) stehen aus; jede Antwort ist eine Einstellung je Restaurant, die Schnittstelle
bleibt gleich (`texte.md` §6 „Je Restaurant einstellbar"). Ebenfalls nachgezogen: Sirats Entscheidungen **E6
geändert** (kalt durchstellen per SIP REFER, §2, F6, K26, K27) und **E25** (gemerkte Adresse mit Straße ohne
Hausnummer, F3, F4).

**Belege.** Retell: Pfade im Doku-Spiegel `retell-ai/doku/…` (Stand `doku/_stand.txt` 2026-12-02). flovu:
Repo-Pfade. Der Voice-Code liegt an zwei Stellen: **`origin/main`** (AP-193, PR #273: `order-checks.ts`,
`handle-check-call.ts`) und **Zweig `feat/ap-196-voice-retell-eingang`** (AP-196, PR #274, noch nicht in `main`:
Routen, Signatur, Zuordnung). Das lokale `main` steht hinter `origin/main`. Die Zeilenangaben gelten für beide
Stände.

Leitsatz: **Die KI versteht und spricht, der Server entscheidet und rechnet** (Regel 5). Jede Funktion liefert
dafür einen fertigen Satz (`say`) und einen nächsten Schritt aus einer festen Liste (`next_step`). Die KI rechnet
nie, sie liest vor.

---

## 0. Auf einen Blick

| # | Funktion | Zweck in einem Satz | A (Prüfliste) | B (Zweige) | Stand |
|---|---|---|---|---|---|
| W | **Vor dem Abheben** (Inbound-Webhook, keine Funktion) | Darf die KI rangehen, mit welchem Agenten und welchen Werten? | vor „KI-Ansage" | vor „KI-Ansage" | **fehlt** |
| F1 | `check_menu_item` · Artikel prüfen | Findet Gericht, Größe, Pflicht-Wahl, Extras, Beläge, Kombi | Werkzeug in „Bestellung aufnehmen" | Werkzeug in „Gerichte aufnehmen" | **teilweise** |
| F2 | `validate_address` · Lieferort prüfen | Liefergebiet, Zone, Gebühr, Lieferzeit zu einer Adresse | Werkzeug in „Bestellung aufnehmen" | Werkzeug im „Lieferung-Zweig" | **teilweise** |
| F3 | `get_customer_by_phone` · Stammgast | Satz und Kennung der gemerkten Adresse zur übermittelten Nummer; nie der Name, keine Adressfelder an das Modell | Werkzeug in „Bestellung aufnehmen" | Werkzeug im „Lieferung-Zweig" | **teilweise** |
| F4 | `quote_order` · Angebot rechnen | Summe, Zeit, Zusammenfassung, **Angebots-Nummer**; entscheidet Wunschpizza und Kombi-Zuordnung | Funktionsknoten „Angebot rechnen" | Funktionsknoten „Angebot rechnen" | **teilweise** |
| F5 | `create_order` · Bestellung anlegen | Legt nach dem Ja genau das Angebot über `createOrder` an | Funktionsknoten „Bestellung anlegen" | Funktionsknoten „Bestellung anlegen" | **fehlt** |
| F6 | `escalate_to_human` · Rückruf-Zettel | Zettel mit dem bisher Aufgenommenen aufs Tablet, dann kalt durchstellen | Funktionsknoten „Rückruf-Zettel", zugleich globaler Knoten | Funktionsknoten „Rückruf-Zettel", zugleich globaler Knoten | gebaut |
| — | `get_opening_state` | Öffnungszustand jetzt | **nicht im Ablauf** (§4) | — | gibt es |

Die Namen F5 und F6 stehen so schon im Briefing §5.4 (`create_order`, `escalate_to_human`); F1–F4 gibt es im
Code (`packages/schemas/src/order-checks.ts` Z. 28–34).

---

## 1. Regeln für alle Funktionen

**Ein Eingang, eine Form.** Alle Funktionen gehen an `POST /api/voice/retell/functions`; der Server
unterscheidet am Namen im Body (Zweig AP-196: `apps/api/src/routes/voice-retell.ts` Z. 43,
`voice-retell-functions.ts` Z. 154–207). Retell schickt `name`, `args` und das Objekt `call`
(`doku/build/conversation-flow/custom-function.md` §Request and response spec).

**Was nie von der KI kommt und woher es stattdessen kommt.** Statt `const`-Feldern nimmt der Server das signierte
`call`-Objekt, das Retell jeder Anfrage beilegt:

| Angabe | Quelle beim Server | Beleg |
|---|---|---|
| Restaurant | `call.agent_id` → `voice_agents` → `tenant_id` | Zweig AP-196: `packages/db/src/voice-agent-resolver.ts`; `voice-retell-functions.ts` Z. 77–81 |
| Anruf-ID | `call.call_id` | `custom-function.md` (Beispiel-Body); `voice-retell-functions.ts` Z. 97 |
| Anrufernummer | `call.from_number`, sonst `retell_llm_dynamic_variables.user_number`, sonst `null` | Zweig AP-196: `providers/retell/parse.ts` Z. 119–126 |

Ein `const`-Feld wäre schwächer: Es steht in der Agent-Einrichtung und kann dort falsch sein. `call` gehört zum
signierten Body. **Voraussetzung:** „Payload: args only" bleibt aus (`args_at_root` nicht setzen), sonst fehlt
`call` (`custom-function.md` §Payload: args only; `doku/api-references/create-conversation-flow.md` `args_at_root`).
`const` gibt es nur für Werte, die der Ablauf selbst festhält und die das Sprachmodell nicht verändern darf
(`custom-function.md` §7; `doku/build/dynamic-variables.md` „Fixed argument values (`const`) also support variables"):

| Argument | `const`-Wert | Funktion | Woher die Variable kommt |
|---|---|---|---|
| `quote_id` | `{{quote_id}}` | F5, F6 | Antwort von F4 (Grundwert `""`, §2) |
| `accepted_offer_id` | `{{combo_accepted}}` | F4 | Kante am Kombi-Hinweis: Ja setzt `{{combo_offer_id}}`, Nein setzt `""` (V3; `transition-condition.md` §Set variables on a transition) |
| `remember_customer` | `{{remember_answer}}` | F5 | Extract nach „Merken?" (S6): `ja` / `nein` / `unklar`; Grundwert `""` (V5) |
| `consent_text_version` | feste Versionsnummer von S6 aus dem Bauplan | F5 | `syncAgent` schreibt sie mit dem Wortlaut (V5; ADR 0066 `consent.recorded`) |

**Gebaut abweichend (Vorlage v4, ADR 0068 Nachtrag 2026-12-12):** Statt `accepted_offer_id` geht `combo_answer` (`ja`/`nein`,
von einem Extraktionsknoten abgelegt) an F4; welche Kombi gemeint war, weiß der Server aus dem Gespräch. `combo_say` ist
das `say` der Antwort.

Ob die Kombi angenommen ist und ob der Gast dem Merken zugestimmt hat, entscheidet damit eine **Kante** bzw. ein
**Extract-Knoten mit fester Liste**, nicht die freie Argument-Erzeugung im Funktionsknoten.

**Antwortform** (gibt es: `order-checks.ts` Z. 437–479): `ok`, `tool`, `result` mit `outcome` und `next_step`,
dazu `say` (ein Satz an den Gast, höchstens 200 Zeichen, Z. 427). Bei Fehlern `check_failed` oder `unknown_tool`
mit `hand_to_human`, bei falschen Argumenten `invalid_arguments` mit `retry_call` und leerem `say`. Fehlermeldungen
nennen nie Werte, das Log nie Personendaten (`handle-check-call.ts` Z. 89–101).

**Feste Liste `next_step`** (gibt es: `order-checks.ts` Z. 40–51): `proceed`, `retry_call`, `ask_size`,
`ask_choice`, `ask_which_item`, `ask_postal_code`, `ask_district`, `offer_alternative`, `inform_closed`,
`hand_to_human`. **Neu vorgeschlagen:**
- `ask_extra` (Extra oder Belag nicht eindeutig)
- `ask_name`
- `ask_street` (Straße oder Hausnummer fehlt)
- `ask_time` (Wunschzeit fehlt oder geht nicht)
- `offer_combo` (eine Kombi wäre wirklich günstiger, E23)
- `preorder_too_far` (Wunschtag weiter als eine Woche im Voraus, E24; führt zum Zettel)
- `requote` (Angebot veraltet)

**Ablage von `next_step` aus F1–F3** (V10): Jedes der drei Werkzeuge legt `next_step` in die Variable `check_next`
(`response_variables`, `custom-function.md` §Track execution status). Die Aufnahme verlässt der Gast dann über eine
Gleichungs-Kante `{{check_next}} == hand_to_human` zum Zettel; eine Gleichung vergleicht nur Variablen
(`transition-condition.md`), und Gleichungen werden auch direkt nach einem Werkzeug-Ergebnis geprüft
(`global-node.md` §When are global conditions evaluated). Ob `response_variables` auch bei Werkzeugen **im
Subagenten** greifen, prüft die Simulation (§9).

**Fehler und Zeitüberschreitung bei F1–F3** (V17, `leitplanken.md` R9): Läuft ein Prüf-Werkzeug in die Frist oder
antwortet mit Fehler, setzt Retell keine `response_variables`, `check_next` bleibt leer, und die Aufnahme hätte keinen
Ausweg. Jedes der drei Werkzeuge schreibt deshalb zusätzlich seinen Ausführungsstatus in `check_status`
(`execution_status_variable`, Werte `success`/`failure`, `custom-function.md` §Track execution status). Kante aus der
Aufnahme: `{{check_status}} == failure` → Zettel, wie `hand_to_human`. Grundwert `""` (`texte.md` §6). Ob
die Statusvariable bei Werkzeugen im Subagenten gesetzt wird, prüft G4 (Sim, §9).

**Was das Modell sieht** (V12): Retell kann je Funktion festlegen, welche Felder der Antwort beim Modell ankommen
(„Agent context", `custom-function.md` §8 „Choose which response fields the agent sees"). Maßgeblich bleibt, dass
der Server erst gar nichts Überflüssiges schickt (F3); der Filter ist die zweite Sicherung.

**Funktionsknoten lesen Server-Werte über Variablen.**
- Retell legt Felder der Antwort in Variablen ab (`response_variables`, Pfad mit Punkt) und merkt Erfolg oder
  Fehler getrennt (`execution_status_variable` = `success`/`failure`); danach wird per Gleichung verzweigt
  (`custom-function.md` §Track execution status; `create-conversation-flow.md`).
- Die Zusammenfassung liest deshalb den **Satz des Servers** als festen Text (`static_text` mit
  `{{quote_summary}}`; `dynamic-variables.md`: Variablen in „Conversation Flow static sentences").
- Die KI formuliert Beträge nie selbst.

**Zeitlimits und Wiederholung**

| Funktion | Retell `timeout_ms` | `max_retry` | Frist am Server | Satz beim Warten |
|---|---|---|---|---|
| F1, F2, F3 (nur lesen) | 4000 | 0 | 2 s (gibt es) | keiner; Ziel 150 ms. Retell rät erst ab 1 s zu einem Wartesatz (`doku/build/conversation-flow/subagent-node.md` „Speak During Execution") |
| F4 Angebot | 4000 | 0 | 2 s | fest: „Einen Moment, ich prüfe das." |
| F5 Anlegen | 8000 | 1 | 6 s; bei Fristablauf **503 statt Übergabe** (siehe F5) | fest: „Einen Moment, ich gebe die Bestellung durch." |
| F6 Zettel | 4000 | 1 | 2 s | Übergabe-Satz |
| W Webhook | 10 s je Versuch, 3 Versuche (fest bei Retell) | — | 1 s | Gast hört Klingeln |

Belege:
- Retell-Standard 120 s, erlaubt 1–600 s; das Zeitlimit gilt **je Versuch**. Wiederholt wird bei jedem Fehler,
  auch bei 4xx/5xx, und nur bei idempotentem Endpunkt (`custom-function.md` §Retries;
  `create-conversation-flow.md` `timeout_ms`, `max_retry`).
- Server-Frist 2 s: `voice-retell.ts` Z. 53 (Zweig AP-196).
- Im Code steht als Retell-Wert 5000 ms (`providers/retell/index.ts` Z. 12). Vorschlag: auf 4000 senken
  (Grundsatz „Prüfen 3–4 s").

**Idempotenz und „eine Bestellung je Anruf"** (M6). Unterbricht der Gast, läuft die Anfrage trotzdem zu Ende
(`custom-function.md` FAQ „What happens if the user interrupts").
- F1–F3 lesen nur.
- F4 legt ein Angebot an. Es liegt **kanalneutral im Kern**, sein Schlüssel ist die `quote_id`. Jede Antwort
  bekommt eine neue Nummer; ältere Angebote desselben Anrufs werden ungültig.
- F5: Der Schlüssel für `createOrder` kommt aus der **`quote_id`**, nicht aus der Anruf-ID.
- **Eine Bestellung je Anruf** ist eine eigene Regel im Voice-Teil. Sie prüft über die Anruf-ID und gehört
  nicht in den Kern. Die Anruf-ID `playground` aus der Simulation (L7) berührt deshalb nur diese Voice-Regel,
  nicht die Idempotenz im Kern.
- F6: ein Zettel je Anruf.

**Was die KI nicht aufrufen kann.** Es gibt keine Funktion für Rabatt, Storno, Ändern einer angelegten
Bestellung, Preis von Hand, Mindestwert-Ausnahme oder Liefergebiet-Ausnahme. Der Kern lehnt die Felder für
Nicht-Personen ohnehin ab (`packages/schemas/src/create-order.ts` Z. 219–263; ADR 0048 Punkt 2).

---

## 2. Vor dem Abheben (Inbound-Webhook) — **fehlt**

Retell fragt unseren Server, **bevor** abgehoben wird; der Gast hört so lange Klingeln
(`doku/features/inbound-call-webhook.md`, FAQ „The call would continue to stay in ringing state").

**Was der Server bekommt** (`inbound-call-webhook.md` §Request payload):
- `event = call_inbound`
- `call_inbound.call_id`: bleibt über Wiederholungen gleich, zum Entdoppeln
- `from_number`, `to_number`
- `agent_id`: **nur, wenn an der Nummer ein Agent hängt**
- ggf. `custom_sip_headers`

Der Webhook ist signiert wie alle anderen (`doku/features/secure-webhook.md`).

**`custom_sip_headers` werden verworfen** (M3): nie gelesen, nie gespeichert, nie geloggt. Sie können
`P-Asserted-Identity` tragen, also die Nummer trotz Unterdrückung (`inbound-call-webhook.md` §Request payload,
Positivliste der Kopfzeilen). Bei unterdrückter Nummer gilt das Recht des Anrufers (§ 15 TDDDG, ADR 0067 §4).

**Ein Notfall-Agent je Restaurant** (Hinweis `architect`). Absage-Agent und Notfall-Agent sind derselbe Agent. Er
dient für drei Fälle:
- Tablet nicht erreichbar (FA-13 Ausnahme 1c);
- unser Server antwortet nicht (E20);
- die Flut-Bremse greift (E26, K31).

Er sagt zuerst denselben festen KI-Satz wie der Bestell-Agent (M1, [FEST 14], AI Act Art. 50), dazu vorab: „Falls
gerade niemand abnimmt, rufen Sie bitte später noch einmal an." Danach stellt er **kalt per SIP REFER** an die zweite
Nummer des Restaurants durch (E22, E6 geändert) und ist nicht mehr im Anruf. Startet das Durchstellen nicht, sagt er
S15. Er braucht dafür keinen Server und legt keinen Zettel an (`texte.md` S16). Er hat **keine Werkzeuge**, dieselbe
strengste Speicherstufe wie der Bestell-Agent und eine Höchstdauer von **2 Minuten** (V18; vorläufig, LF1;
`leitplanken.md` R4, R6).

Er hängt **fest an jeder Nummer** des Restaurants (E20, E22). Seine zweite Nummer trägt er deshalb selbst im
Agenten als feste E.164-Nummer im Durchstell-Knoten, nicht als Variable: Fällt unser Server aus, kommt keine
Variable an (`inbound-call-webhook.md` §Webhook spec; feste Nummer erlaubt laut `call-transfer-node.md` §Transfer
destination). Wird die zweite Nummer geändert, muss der Server den Notfall-Agenten mit ändern (§6 K4).

**Gleicher Abgleich wie der Bestell-Agent** (V14, Befund `compliance-guard`): `syncAgent` erzeugt beide Agenten je
Restaurant und lehnt den Abgleich ab, wenn bei **einem** von beiden nicht stimmt:
- Startknoten: `start_speaker = agent`, `start_node_id` = KI-Ansage, fester Satz (`static_text`);
- Wortlaut genau S1 bzw. S16 in der freigegebenen Version, Versionsnummer mitgeschrieben;
- Startknoten `interruption_sensitivity = 0` (`doku/api-references/create-agent.md`);
- Flex Mode aus (`doku/build/conversation-flow/flex-mode.md`);
- strengste Speicherstufe, kürzeste Frist (E8);
- `restaurant_name` ist der echte Name; Testwerte wie „Pizzeria Testa" werden bei echten Agenten abgelehnt;
- `privacy_notice` ist leer oder genau S27 in freigegebener Version;
- jeder Durchstell-Knoten ist `cold_transfer` mit `cold_transfer_mode = sip_refer`. Die Vorgabe bei Retell ist
  `sip_invite` (`create-conversation-flow.md` `TransferOptionColdTransfer`;
  `doku/deprecation-notice/2026/01-23_cold_transfer_mode_selection.md`); dabei liefen die Agenten-Gebühren während
  des Klingelns weiter (E6 geändert).

Die Tabelle dazu steht in `texte.md` unter S1 („Abgleich durch syncAgent"). Dazu gehört ein **Test im Repo**, der
die erzeugte Einrichtung beider Agenten gegen diese Liste prüft (K22; Bau in AP-192, außerhalb von `retell-ai/`).
Im Notfall-Agenten setzt `syncAgent` Name und Datenschutz-Kurzhinweis **fest in den Wortlaut** (`<<…>>` in S16),
weil dort keine Variable ankommt, wenn unser Server ausfällt.

Jeder Agent steht mit seiner **Rolle** (`order` / `fallback`) in `voice_agents`. Sonst ordnet der Server die
Minuten des Notfall-Agenten keinem Restaurant zu, und sie gehen verloren ([FEST 21]).

**Was der Server tut, in dieser Reihenfolge** (alles deterministisch, Regel 5):

1. Quelle und Signatur prüfen wie bei den bestehenden Eingängen (Zweig AP-196, `voice-retell-common.ts`).
2. **Restaurant bestimmen** (Weg 1, E20): An jeder Nummer hängt fest der Notfall-Agent des Restaurants. Der
   Server ordnet über dessen `agent_id` (mit Rolle) in `voice_agents` zu, wie heute bei den Funktionsaufrufen.
   `to_number` dient nur als Gegenprobe; passt sie nicht, antwortet der Server leer (der Notfall-Agent an der
   Nummer stellt durch) und meldet den Fehler (§6 K2).
   Verworfen ist **Weg 2** (Zuordnung über `to_number` mit eigener Tabelle Nummer → Restaurant), weil an jeder
   Nummer ohnehin ein Agent hängt und die Agent-ID damit immer mitkommt; eine zweite Zuordnung wäre eine zweite
   Wahrheit, die auseinanderlaufen kann.
3. Doppel erkennen über `call_id`: dieselbe Antwort wie beim ersten Versuch. Die Entscheidung bleibt je `call_id`
   ohne Nummer stehen (K28).
4. Entscheiden:
   - Nummer **gesperrt** (E26, K38): `from_number` übermittelt, nicht die eigene Nummer des Restaurants, und ihr
     Schlüssel-Hash steht unabgelaufen in der Sperrliste des Restaurants → **ablehnen**, vor allen anderen Prüfungen.
     Unterdrückte Nummern werden nie gesperrt.
   - KI-Modul **aus oder nicht gebucht** (FA-13, V6) → **ablehnen**. **Nie** ablehnen, weil Minuten
     verbraucht sind (M2, [FEST 21]: „KI wird nie abgeschaltet").
   - Außerhalb der Öffnungszeit, auch in der Mittagspause (E5, FA-18) → **ablehnen**.
   - Annahme-Tablet nicht erreichbar (FA-13 1c) → **annehmen mit dem Notfall-Agenten**.
   - **Flut-Bremse** (E26, K31): das Restaurant hat schon die Höchstzahl gleichzeitiger KI-Anrufe (vorläufig 5) →
     **annehmen mit dem Notfall-Agenten**; Zählung im Speicher, ohne Nummer.
   - sonst → **annehmen mit dem Bestell-Agenten** des Restaurants.
5. Für die Zählung der automatischen Sperre (K38) den Schlüssel-Hash zur `call_id` nur im Speicher des Prozesses
   vormerken, solange die Zählfrist läuft; das Ergebnis des Anrufs kommt mit `call_ended` (dort zählt nur „ohne
   Bestellung"). In die Datenbank kommt erst die Sperre.
6. Antworten.

Die KI hat keine Funktion zum Sperren (E26 (3)); gesperrt wird nur nach der festen Regel oder vom Personal am Tablet.

**Was der Server zurückgibt**

| Fall | Antwort | Beleg |
|---|---|---|
| ablehnen (aus, geschlossen, gesperrt) | nur `{"call_inbound": {"reject": true}}`; Retell legt vor jedem Agenten auf. Was der Gast hört, ist unbelegt (G64) | `inbound-call-webhook.md` §Reject („recommend returning only `{ "reject": true }`") |
| annehmen | `override_agent_id` = Bestell-Agent (aus `voice_agents`), `dynamic_variables` (unten) | §Response |
| Tablet aus, Flut-Bremse | `override_agent_id` = Notfall-Agent | §Response |
| Fehler oder Frist (1 s) bei uns | leere Antwort `{"call_inbound": {}}`: Es nimmt der an der Nummer hinterlegte Agent ab, also der Notfall-Agent, der durchstellt | §Response („all of them are optional"); FAQ |

**Nie `agent_override`** (M1). Damit ließen sich pro Anruf `begin_message` (also der KI-Satz),
`data_storage_setting` und `webhook_url` überschreiben (`inbound-call-webhook.md` §Agent override). Alles davon
steht fest im Agenten ([FEST 14], Briefing §5.4, E8).

**Variablen bei „annehmen"** (alles Strings, `dynamic-variables.md` §Implement in production):

| Variable | Inhalt | Warum hier |
|---|---|---|
| `caller_number_known` | „ja" oder „nein": ist eine Anrufernummer übermittelt (nicht die Nummer selbst; V1) | Die KI fragt nur dann nach der Nummer; Split vor „Merken?" (S6). Die Nummer selbst bleibt beim Server (Skill `fluvo-voice` §Datensparsamkeit) |
| `payment_text` | Zahlweise als fertiger Satz, z. B. „Bezahlt wird bar beim Fahrer." (V1) | Antwort auf „Kann ich mit Karte zahlen?" nur aus dem Stammdatum (FA-01 T28); Quelle im Kern offen (K16) |
| `transfer_number` | zweite Nummer fürs Durchstellen (E6), Ziel des SIP REFER | Muss da sein, wenn unser Server während des Gesprächs ausfällt (E22). Der Notfall-Agent trägt dieselbe Nummer fest (oben). Kann ein privates Handy sein und liegt dann bei Retell → AVV, Q100 |
| `open_until` | Schließzeit heute, Wanduhr | Antwort auf „Wie lange habt ihr offen?" ohne eigene Funktion |
| `order_types_now` | z. B. `pickup,delivery` oder `pickup` (Annahmestopp FA-23) | Die KI sagt früh, dass gerade nicht geliefert wird; maßgeblich bleibt das Angebot |
| `quote_id` | leerer String | Grundwert, damit F6 ohne Angebot nicht `{{quote_id}}` wörtlich schickt (`dynamic-variables.md` §Handling Missing Variables) |

**Nicht im Webhook, sondern Standardwerte des Ablaufs** (V1), von `syncAgent` je Restaurant gesetzt
(`dynamic-variables.md` §Where values come from):
- `restaurant_name`: Name des Restaurants für S1, S27, S28 und den globalen Prompt. Er steht damit auch im Web-Call
  und in der Simulation, und S1 hängt nicht am Webhook. Testwert „Pizzeria Testa" nur in TEST-Agenten.
- `privacy_notice`: leer oder S27 in freigegebener Version (Datenschutz-Kurzhinweis, je Restaurant zuschaltbar; ob
  er nötig ist, entscheidet der Anwalt, `texte.md` §12).
- `privacy_answer`: S28 in freigegebener Version (feste Antwort auf Fragen zu Datenschutz oder Aufzeichnung).

Alle übrigen Variablen der Funktionen (`check_next`, `combo_*`, `remember_answer`, `has_callback_number`, …) bekommen im
Ablauf den Grundwert `""` (`texte.md` §6).

**Bewusst nicht im Webhook:**
- die gemerkte Adresse: Sie kommt erst über F3, wenn der Gast liefern will (E21). Im Webhook ginge sie bei jedem
  Anruf an Retell, auch wenn der Gast abholt.
- der Name: nie (AP-194).

**Wenn unser Server gar nicht antwortet:** Retell versucht es dreimal, danach nimmt der an der Nummer hinterlegte
Agent ab; ohne hinterlegten Agenten wird aufgelegt (`inbound-call-webhook.md` §Webhook spec und FAQ). An der Nummer
hängt deshalb **nie** der Bestell-Agent: Er liefe ohne Restaurant-Werte und auch nachts. Hebt der Notfall-Agent ab,
geht eine Meldung an Sirat (neue Fehlerart, ADR 0060, §6).

**Web-Call und Simulation:** Der Webhook gehört zur Telefonnummer und läuft dort nicht. Die Variablen kommen dann
aus den Standardwerten des Agenten oder aus dem Testfall (`dynamic-variables.md` §Where values come from, §Add &
test). Für die Tests in Phase 6 also Standardwerte setzen.

---

## 3. Funktionskarten

### F1 `check_menu_item` · Artikel prüfen — **teilweise**

- **Zweck:** Findet ein Gericht der Karte und sagt, was für eine gültige Position noch fehlt.
- **Knoten:** A „Bestellung aufnehmen", B „Gerichte aufnehmen" (Werkzeug im Subagent-Knoten,
  `subagent-node.md`).
- **Füllt die KI:**
  - `query` (Name wie gesagt) **oder** `item_id` (Antwort auf eine Rückfrage); `size` oder `variant_id`;
    `choice_ids`; `order_type`. Das gibt es schon (`order-checks.ts` Z. 63–79). Seit Vorlage Version 6:
    `size` trägt **nur die Worte des Gastes zur Größe**, ohne das Gericht („die große" aus „Ja, dann nehm ich die
    große Pizza"), auch als Antwort auf die Frage nach der Größe; bei einem Gericht für ein Angebot die Größe aus
    `choices`, ohne den Namen davor. Der Server ordnet zu, auch „klein / mittel / groß" mit üblichen
    Füllwörtern; eine Größen-Kennung wählt die KI nie selbst. `variant_id` nur beim Neuprüfen eines bestätigten
    Gerichts mit gleicher Größe; ändert sich die Größe, fällt `variant_id` weg und die neuen Worte gehen als `size`
    mit. Beim ersten Aufruf ohne Größe fragt der Server „<Gericht>, welche Größe?" (Rückfall „Welche Größe?"); passen
    die Worte keiner Größe oder kommt der Aufruf mit `item_id` ohne `size`, nennt er sie (`texte.md` S22). Bei `retry_call` ruft die KI sofort erneut auf und berichtigt die
    Felder aus `issues`, ohne dem Gast etwas zu sagen.
    **Ohne `order_type`** im Aufruf nennt der Server zu einem gefundenen Gericht keinen Betrag, sondern
    „<Gericht>, <Größe>, notiert."; mit `order_type` wie bisher „… kostet <Betrag>." (Preis je Bestellart kann
    abweichen; `packages/modules/voice/src/speech/menu-item.ts`).
  - **Neu:** `extras` und `without` als gesprochene Namen beim ersten Aufruf, danach `option_ids` und
    `removed_ingredient_ids` als Kennung aus der Rückfrage, nach dem Muster von Größe und Wahl (Z. 59–62).
- **Setzt Retell/Server:** nichts in den Argumenten; Restaurant und Anruf kommen aus `call` (§1).
- **Antwort heute:** `found` (mit Stückpreis aus der Rechnung), `ambiguous`, `not_found`, `unavailable`,
  `size_unknown`, `choice_needed`, `part_not_on_item`, `indistinguishable` (Z. 142–198).
- **Antwort neu:**
  - **Kein Stückpreis an das Modell** (E29): `found` trägt nur Kennungen und `say`. Mit Preis in der Antwort griff die
    Preisfrage-Regel nicht (Sparlauf G1). Den Preis braucht nur F4.
  - `extra_unknown` → `ask_extra` mit Kandidaten. Nie raten (L3).
  - `combo_found` → Kombi der Karte mit `offer_id`, Name und Bestandteilen. Die KI prüft danach jeden Bestandteil
    wie ein Gericht und nennt im Angebot **nur die `offer_id`** (M9).
  - **Wunschpizza:** F1 prüft nur, ob es die genannten Beläge gibt, und gibt sie als Kennungen zurück (Rückfrage
    bei Unklarheit). Welche Pizza daraus wird, entscheidet **F4**, weil der Preis von Bestellart, Tag und
    Tagespreis abhängt (M8, E18).
  - **Allergene nur als Satz `say`** (V13, Befund `compliance-guard`), nie als Liste, aus der die KI selbst
    formuliert:
    - **bis Q17 beantwortet ist:** zum Gericht „Dazu habe ich leider keine Angabe. Soll ich Sie mit dem Restaurant
      verbinden?" (S24), auch wenn die Karte Allergene trägt (`packages/schemas/src/allergen.ts`). Die Variante
      „Laut Karte enthält …" geht erst nach Q17 an echte Gäste;
    - zu Extras immer „Zu Extras habe ich keine Angabe. Soll ich Sie mit dem Restaurant verbinden?" (Q88);
    - **nie** „frei von" oder „ohne" ein Allergen; Spuren schließt der Satz nie aus (FA-01 T36);
    - danach bietet die KI an, mit dem Restaurant zu verbinden; der Zettel trägt den Code `allergy` (F6).
- **Zeit / Idempotenz:** 4 s, keine Wiederholung; nur lesen.
- **Fehler:**
  - Der Server antwortet immer, notfalls mit `check_failed` + `hand_to_human` (`handle-check-call.ts`
    Z. 112–136).
  - Bei Zeitüberschreitung erhält die KI den Fehler von Retell (`custom-function.md` §Retries). Der
    Aufnahme-Knoten verlässt der Gast dann über `{{check_status}} == failure` zum Zettel (§1, V17).
- **Stand:** gibt es (AP-193), `order-checks.ts` Z. 63–80, 142–198; `handle-check-call.ts` Z. 167–172. Es fehlen
  Extras und „ohne" (Z. 86–88 „NOT_OFFERED_YET"), Kombi, Beläge der Wunschpizza und der Allergen-Satz (V13).

### F2 `validate_address` · Lieferort prüfen — **teilweise**

- **Zweck:** Sagt zu einer Adresse, ob geliefert wird, in welche Zone, mit welcher Gebühr und Lieferzeit.
- **Knoten:**
  - A: „Bestellung aufnehmen".
  - B: „Lieferung-Zweig". Er muss dafür ein **Subagent** sein; ein Gesprächsknoten ruft keine Werkzeuge
    (`doku/build/conversation-flow/conversation-node.md` „without calling tools").
- **Füllt die KI:** `street`, `house_number`, `postal_code`, `city_district`; mindestens Straße oder PLZ
  (`order-checks.ts` Z. 100–111). **Neu, wenn Q85 entschieden ist:** ein bekannter Ort (FA-24).
- **Antwort:**
  - `in_area`: Zone, Gebühr, Mindestwert, Lieferzeit, dazu PLZ und Ortsteil zum Weitergeben;
  - `outside_area`, `zone_unavailable`, `street_not_found`;
  - `ambiguous`: Ortsteile zur Auswahl (Z. 350–369).
- **Zeit / Idempotenz:** 4 s, keine Wiederholung; nur lesen.
- **Stand:** gibt es (AP-193). Es fehlen die bekannten Orte (FA-24, Q85); die Hausnummer wird angenommen, aber nicht
  geprüft (Z. 99, Q6). Maßgeblich für die Bestellung bleibt F4.

### F3 `get_customer_by_phone` · Stammgast — **teilweise**

- **Zweck:** Findet zur übermittelten Nummer die gemerkte Adresse, nie den Namen.
- **Knoten:** A „Lieferung", B „Lieferung-Zweig" (je ein Subagent hinter einem Extract-Knoten). **Erst, wenn der Gast
  „liefern" gesagt hat** (E21): Die KI bietet dann nur die Adresse an, nie den Namen. Bei Abholung wird F3 nicht
  aufgerufen.
- **Fest gebaut (E29):** Retell schickt `order_type` als `const` `"{{order_type}}"` mit; den Wert setzt der
  Extract-Knoten vor dem Liefer-Schritt, nicht das Modell. Der Server gibt die gemerkte Adresse nur bei `delivery`
  heraus, sonst `not_available_yet` ohne `say`-Adresse und ohne `address_ref`. **Abweichung vom Wortlaut von E29**
  („nur, wenn vorher F2 `in_area` lief"): F3 soll dem Gast gerade die Straße ersparen; verlangte es vorher eine
  geprüfte Adresse, wäre die gemerkte Adresse nutzlos (C7). Von Sirat bestätigt 2026-12-04 (E29 korrigiert).
- **Vorlese-Stufe je Restaurant** (V12, E25, Q10): Der Server formt `say` nach einer Einstellung des Restaurants:
  - (a) nichts vorlesen: „Soll es an dieselbe Adresse gehen wie beim letzten Mal?";
  - (b) Straße ohne Hausnummer: „Soll es wieder in die Teststraße gehen?";
  - (c) volle Adresse: „Soll es wieder in die Teststraße fünf gehen?"

  **Vorgabe ist (b)** (E25, Sirat 2026-12-02); (a) und (c) sind je Restaurant einstellbar. Die Schnittstelle ist für
  alle drei gleich; nur der Satz ändert sich. Wortlaute: `texte.md` S18.
- **Hinweis:** Die Frage an den Anwalt aus AP-193 (Adresse am Telefon vorlesen) bleibt offen (`texte.md` §12); E21 und
  Stufe (b) ohne Hausnummer senken das Risiko, ersetzen die Antwort aber nicht.
- **Füllt die KI:** nichts. Einziges Argument ist `order_type` von Retell (`const`); `order-checks.ts` Z. 116–118
  lehnt heute jedes Argument ab und muss dafür angepasst werden.
- **Woher die Nummer kommt:** aus `call` (§1). Eine vom Gast genannte Nummer dient nie der Suche (ADR 0067 §4,
  Kandidat Q105).
- **Suche: ein einziger genauer Treffer auf die ganze Nummer** (ADR 0066 F8). Es gibt **keine** Suche „mit und ohne
  Vorwahl"; sie fände denselben Anschluss in einer anderen Stadt und läse dann einem Fremden die Adresse vor (B1).
- **Wie E16 trotzdem erfüllt wird:**
  - Der Suchschlüssel `phone_key` ergänzt **schon beim Schreiben** die Ortsvorwahl des Restaurants, wenn die
    eingetippte Nummer weder mit 0 noch mit + beginnt.
  - Alte Einträge ohne Vorwahl stellt eine Migration um, danach werden sie gefunden.
  - Die eigene Nummer des Restaurants gilt als „keine Nummer" (Q104).
  - Das ist alles Kern-Arbeit (K5); F3 selbst bleibt unverändert.
- **Antwort heute:** `no_number`, `not_found`, `found` mit Straße, Hausnummer, PLZ und
  Ortsteil (Z. 395–420); `say` darf leer sein.
- **Antwort neu** (V12, Befund `compliance-guard`): **keine Adressfelder an das Modell.**
  - `found` → `say` (S18 nach Vorlese-Stufe) und `address_ref`: eine **pseudonyme Kennung** der gemerkten Adresse,
    gültig nur für diesen Anruf (zufällig, an Restaurant und Anruf gebunden, nicht die Kunden-ID). Bestätigt der Gast,
    gibt die KI in F4 nur `address_ref` weiter; F4 löst sie am Server auf.
  - `no_number`, `not_found` → kein `address_ref`; die KI fragt nach der Adresse.
  - `customer_state` (`found` / `known` / `none`) als Variable für den Split vor „Merken?" (S6 nur bei `none`, also
    Erstbestellung mit übermittelter Nummer).
  - Im Retell-Ausgabefilter („Agent context") nur `outcome`, `next_step`, `say` und `address_ref` freigeben (§1).
- **Zeit / Idempotenz:** 4 s, keine Wiederholung; nur lesen.
- **Stand:** gibt es (AP-193). Es fehlen K5 (Vorwahl beim Schreiben, Q93), Q104 und die neue Antwortform mit
  `address_ref` und Vorlese-Stufe (K21).

### F4 `quote_order` · Angebot rechnen, mit Angebots-Nummer (E7) — **teilweise**

- **Zweck:** Rechnet die ganze Bestellung wie `createOrder`, prüft alles, was fehlt, und legt bei Erfolg ein
  **Angebot mit Nummer** ab. Auf dieses Angebot sagt der Gast Ja.
- **Knoten:** A und B „Angebot rechnen", Funktionsknoten mit „Wait for completion"
  (`doku/build/conversation-flow/function-node.md` §Choose an execution mode). Die Argumente erzeugt hier das
  Sprachmodell aus dem Gespräch (`function-node.md` §Node settings, „function argument generation"); die Kennungen
  nimmt es aus den Antworten von F1–F3.
- **Füllt die KI:**
  - `order_type`.
  - `items[]` in zwei Formen:
    - **Karte:** `item_id`, `variant_id`, `quantity`, `choice_ids`, `option_ids`, `removed_ingredient_ids`, `note`.
    - **Wunsch** (M8, E18): Art „Pizza", Größe, Beläge als Kennungen aus F1. Der Server löst sie **vor**
      `createOrder` in Kennungen der Karte auf; die Eingabe von `createOrder` bleibt unverändert.
  - `combos[]`: **nur** `offer_id`. Welche Positionen dazugehören, ordnet der Server zu (M9; ADR 0065 Nachtrag
    „Zuordnung günstig für den Gast").
  - `note` je Position und an der Bestellung: **nur die Anweisung** („ohne Nüsse"), **nie der Grund** (Allergie,
    Krankheit). So steht der Parameter beschrieben (`texte.md` §3; Befund `compliance-guard`).
  - Bei Lieferung **entweder** `delivery_address` (Straße, Hausnummer, PLZ, Ortsteil, Stockwerk) **oder**
    `address_ref` aus F3, wenn der Gast die gemerkte Adresse bestätigt hat (V12). Der Server löst `address_ref` auf;
    gilt die Kennung nicht (anderer Anruf, abgelaufen), antwortet er `ask_street`.
  - Bei Vorbestellung (E24): `requested_day` als Kennwort aus fester Liste (`today`, `tomorrow`, Wochentag,
    `later`) plus `requested_time` (Uhrzeit). **Das Datum rechnet der Server** in der Zeitzone des Restaurants:
    ein Wochentag ist der nächste dieses Namens, also höchstens eine Woche weit. Die Zusammenfassung nennt Tag und
    Datum, der Gast hört also, welcher Tag gemeint ist. Nennt der Gast ein Datum oder etwas wie „in drei Wochen",
    setzt die KI `later`; sie rechnet nie selbst ein Datum aus.
  - `contact_name`. Der Server entfernt Satzzeichen und Leerzeichen am Rand (das Modell übernimmt oft den Punkt
    aus der Spracherkennung, „Testkund."); bleibt nichts übrig, antwortet er `ask_name`. Der Stub macht es ebenso.
  - `contact_phone` **nur**, wenn keine Nummer übermittelt wurde. Ist eine übermittelt, **verwirft der Server** den
    Wert (E29; im Sparlauf G6 setzte das Modell eine vom Gast genannte Nummer trotzdem).
  - Nie Beträge.
  - **Notizen (E29, L3):** Nennt ein Teil von `items[].note` oder `order_note` ein Extra der Karte („extra Käse",
    „mehr Salami") ohne Verneinung, streicht der Server diesen Teil; „ohne Zwiebeln", „wenig Käse", „Hälfte scharf"
    bleiben. Ein Aufpreis entsteht nur aus dem strukturierten Extra (Sparlauf G17). Der Stub macht es ebenso.
- **Setzt Retell fest:** `accepted_offer_id` als `const` `"{{combo_accepted}}"` (V3, §1). Leer heißt: keine
  angebotene Kombi angenommen.
- **Setzt der Server:** Restaurant, Anruf, Anrufernummer, Uhr, Akteur `voice`, Kanal. Die zugesagte Zeit wählt der
  Server (Lieferzeit der Zone, Abholzeit des Restaurants oder die Wunschzeit), nie die KI.
- **Was der Server prüft:**
  - dieselbe Rechnung und dasselbe Urteil wie die Annahme (ADR 0040);
  - Name vorhanden (die Vorschau kennt `contact_name_expected`, `http/order-preview.ts` Z. 713–721);
  - Straße und Hausnummer vorhanden (für Nicht-Personen Pflicht, `create-order.ts` Z. 240–252);
  - Wunschzeit innerhalb der Öffnungszeit (`order-preview.ts` Z. 468–495); `later` oder ein Tag weiter als eine
    Woche → `preorder_too_far` mit `hand_to_human`, der Zettel trägt den Grund `preorder_too_far` (F6, E24);
  - Pflicht-Wahlen (E17, ADR 0055);
  - Kombi-Zuordnung (E13);
  - **Kombi-Hinweis (E23):** Wäre eine Kombi für genau diese Positionen wirklich günstiger, antwortet der Server
    einmal je Anruf mit `offer_combo`, `combo_say` (Name der Kombi und Ersparnis, vom Server gerechnet, als
    Sprechtext) und `combo_offer_id` (V3). Ob schon angeboten wurde, merkt der Server an der Anruf-ID, nicht die KI.
    Der Knoten „Kombi-Hinweis" sagt `combo_say` als festen Satz (S4); Ja oder Nein setzt eine Kante in
    `combo_accepted`, und der nächste F4 bekommt es als `accepted_offer_id`. Danach kommt kein zweiter Hinweis;
  - Wunschpizza (E18);
  - **Großbestellung** über der Schwelle des Restaurants → `large_order` mit `hand_to_human` (FA-01 9b, K15).
- **Antwort bei Erfolg:**
  - `outcome ok`, `next_step proceed`, `quote_id`, Summe, Gebühr, Zeilen;
  - `summary` = **der fertige Zusammenfassungssatz** mit Bestätigungsfrage (S2): Posten mit Größe und Wahl,
    Wunschpizza als Kartenname oder „Pizza mit …", Summe in Euro, Lieferung oder Abholung, ungefähre Zeit oder
    Wunschzeit, Zahlweise. Zahlen als Wörter (`texte.md` §0, §4). Die Adresse erscheint darin nach der Vorlese-Stufe
    (E25): kam sie über `address_ref`, bei (b, Vorgabe) nur die Straße, bei (a) „an Ihre gemerkte Adresse", bei (c)
    voll; eine neu genannte Adresse immer voll;
  - nur `summary` darf länger als 200 Zeichen sein.
- **Antwort sonst:**
  - wie heute: `item_rejected`, `closed`, `outside_area`, `ambiguous`, `zone_unavailable`,
    `below_minimum_order`, `address_missing`, `rejected` (Z. 302–344);
  - neu: `ask_name`, `ask_street`, `ask_time`, `large_order`, `offer_combo` (E23), `preorder_too_far` (E24).
- **In Retell:**
  - `response_variables`: `quote_id`, `quote_next` (= `next_step`), `quote_say`, `quote_summary`, `combo_say`,
    `combo_offer_id`;
  - `execution_status_variable`: `quote_status`.
- **Verzweigung danach (logic split):**
  - `quote_status == failure` → Zettel;
  - `quote_next == proceed` → Zusammenfassung;
  - `quote_next == hand_to_human` und `quote_say` nicht leer → „Server-Hinweis (Übergabe)": fester Satz
    `{{quote_say}}` (S5, etwa S17 oder S19), dann ohne Antwort zum Zettel (V4);
  - `quote_next == hand_to_human` ohne Satz → Zettel;
  - `quote_next == offer_combo` → „Kombi-Hinweis" (S4, V3);
  - `quote_next == retry_call` → einmal zurück zu „Angebot rechnen", beim zweiten Mal Zettel. Den Merker setzt eine
    Variablen-Zuweisung an der Kante (`doku/build/conversation-flow/transition-condition.md` §Set variables on a
    transition);
  - sonst → „Server-Hinweis (zurück)": fester Satz `{{quote_say}}` (S5), dann zurück in die Aufnahme (A) bzw. zu
    „Bestellart erfassen" (B), die das Fehlende erfragt (V4). So liest die KI Beträge und Gründe wörtlich.
- **Zeit / Idempotenz:** 4 s, keine Wiederholung. Legt nur das Angebot an, keine Bestellung (§1).
- **Fehler:** Der Server meldet notfalls `hand_to_human`. Bei Zeitüberschreitung bei Retell ist
  `quote_status = failure` → Zettel.
- **Stand:** gibt es als Prüfung ohne Ablage (AP-193): `order-checks.ts` Z. 82–97, 223–345;
  `handle-check-call.ts` Z. 173–178. Es fehlen:
  - Angebots-Nummer und Ablage, `summary`, die zugesagte Zeit, `combo_say`/`combo_offer_id`, `address_ref`;
  - Name, Straße und Hausnummer (heute nur PLZ und Ortsteil, `order-preview.ts` Z. 44–48);
  - Extras, „ohne", Notizen (`order-checks.ts` Z. 86–88);
  - Wunsch-Position, Kombis und Wunschzeit. Die Wunschzeit wurde **bewusst** ausgeschlossen (Z. 83–85
    „PERSON_ONLY"); sie kommt jetzt dazu (E24, K9).

### F5 `create_order` · Bestellung anlegen — **fehlt**

- **Zweck:** Legt **genau das** vorgelesene Angebot über denselben Kern-Befehl an wie Annahme und Website
  (Regel 3).
- **Knoten:** A und B „Bestellung anlegen", Funktionsknoten. Erreichbar **nur** über die Kante „ausdrückliches Ja"
  aus der Zusammenfassung; kein Werkzeug in einem Subagenten, kein globaler Knoten.
- **Füllt die KI:** **nichts.**
- **Setzt Retell fest** (alles `const`, §1):
  - `quote_id` = `"{{quote_id}}"` aus F4. Das Sprachmodell kann damit weder Positionen noch Beträge ändern;
  - `remember_customer` = `"{{remember_answer}}"` aus dem Extract nach „Merken?" (V5). Nur `ja` gilt als
    Einwilligung; `nein`, `unklar` und `""` (Frage übersprungen) gelten als Nein (ADR 0066: „nicht gefragt wird wie
    Nein behandelt");
  - `consent_text_version` = Versionsnummer des S6-Wortlauts (V5).
- **Was der Server tut:**
  1. Er nimmt das Angebot zur `quote_id`. Es muss das jüngste dieses Anrufs und noch gültig sein.
  2. Voice-Regel: Hat der Anruf schon eine Bestellung aus einem **anderen** Angebot, meldet er `already_ordered`
     → `hand_to_human`. Ändern darf nur ein Mensch (FA-03 Grund 2).
  3. Er ruft `createOrder` mit dem Inhalt des Angebots, Akteur `voice` und dem Schlüssel aus der `quote_id`
     (`create-order.ts` Z. 161–162: gleicher Schlüssel = dieselbe Bestellung).
  4. **Abgleich in derselben Transaktion** (M4): `createOrder` bekommt die im Angebot vorgelesene Summe als
     erwarteten Wert. Rechnet der Kern jetzt anders (Preis, Verfügbarkeit, Öffnung geändert), legt er nicht an und
     meldet das typisiert → `requote`. Ein Abgleich **vor** `createOrder` in eigener Transaktion reicht nicht,
     dazwischen kann sich die Karte ändern (K11).
  5. Er prüft die Großbestellung noch einmal (K15).
  6. **Einwilligung** (V5, K20): Nur bei `remember_customer = ja`, Lieferung und übermittelter Nummer legt er den
     Kundeneintrag (Nummer, Name, Adresse) an und schreibt `consent.recorded` mit `consent_text_version` (ADR 0066).
     Bei Abholung nie. Ohne Ja nichts merken. Was fehlt oder unklar ist, macht die Bestellung nicht ungültig.
- **Antwort:** `ok` mit `order_number` und `say` (Abschluss-Satz S9 mit Zeit vom Server, Nummer nur bei T3 = ja,
  als Wort); `requote` mit neuem `quote_id` und `quote_summary`; sonst `hand_to_human`.
- **In Retell:**
  - `response_variables`: `order_number`, `create_next`, `create_say`;
  - `execution_status_variable`: `create_status`;
  - `response_variables` zusätzlich `quote_id` und `quote_summary` (für `requote`);
  - `ok` → Abschluss (Endknoten, fester Satz `{{create_say}}`); `requote` → „Zusammenfassung neu" (S3, V6): der Gast
    hört, dass sich etwas geändert hat, und muss **noch einmal** ausdrücklich Ja sagen; sonst → Zettel.
- **Zeit / Idempotenz:** 8 s, **eine** Wiederholung; idempotent über die `quote_id`.
- **Nach Fristablauf:** Der Server darf **nicht** „an einen Menschen" melden, solange die Bestellung noch entstehen
  kann. Er antwortet dann mit 503; Retell wiederholt, und die Wiederholung mit demselben Schlüssel liefert die
  inzwischen angelegte Bestellung. Heute gibt der Eingang nach der Frist immer die Übergabe zurück
  (`voice-retell-functions.ts` Z. 190–199); das passt nur für Prüfungen.
- **Scheitert auch der zweite Versuch:** Der Zettel F6 prüft zuerst, ob zum Anruf oder Angebot schon eine Bestellung
  existiert, und nennt dann deren Nummer (M5).
- **Freigabe:** F5 darf **ohne K15 (Großbestellung) nicht an echte Gäste.**
- **Stand:** fehlt (Scheibe V4 in AP-192). `createOrder` mit Idempotenz gibt es im Kern
  (`packages/core/src/create-order.ts`, `concurrent-key-use.ts`); die erwartete Summe als Eingabe fehlt.

### F6 `escalate_to_human` · Rückruf-Zettel — gebaut

- **Zweck:** Legt einen sichtbaren Rückruf-Zettel mit dem bisher Aufgenommenen an, **bevor** durchgestellt wird
  (E6, E14).
- **Knoten:** A und B „Rückruf-Zettel anlegen", Funktionsknoten mit Wartesatz S11 („Einen Moment bitte."). **Er ist selbst der globale Knoten „Mensch gewünscht"** (V11; `function-node.md` §Node
  settings „Global Node"), mit der engen Bedingung aus `texte.md` §3 (V8, L1). Erreicht wird er außerdem
  - aus „Angebot geprüft" und „Anlegen geprüft" bei Fehlern,
  - über „Server-Hinweis (Übergabe)" nach einem Satz des Servers (V4),
  - aus der Aufnahme über `{{check_next}} == hand_to_human` (V10, §5).
- **Füllt die KI:**
  - `reason` aus fester Liste nach FA-03 Gründe 1–13: `asked_for_human`, `discount`, `change_or_cancel`,
    `complaint`, `order_status`, `allergy`, `area_exception`, `minimum_exception`, `not_understood`, `language`,
    `large_order`, `technical`, `other`, dazu neu `preorder_too_far` (Vorbestellung weiter als eine Woche im
    Voraus, E24; nicht in FA-03, Nachtrag nötig, §6 K9 und K13). **In der ersten Fassung nur dieser Code, kein Freitext**: Ein freies
    Anliegen könnte Gesundheitsangaben enthalten (Datenwörterbuch A4). Ob schon der Code `allergy` ein
    Gesundheitsdatum ist, klärt der Anwalt (`texte.md` §12).
  - `draft`: das bisher Aufgenommene in derselben Form wie F4, alle Felder freiwillig, Gerichte nur als Kennungen
    aus F1.
  - `callback_phone`: nur, wenn keine Nummer übermittelt wurde (FA-03 A3a).
- **Setzt Retell fest:** `quote_id` als `const` `"{{quote_id}}"` (leer, solange es kein Angebot gibt; §2).
- **Was der Server tut:**
  1. **Zuerst** sucht er, ob zum Anruf oder Angebot schon eine Bestellung existiert. Wenn ja, steht deren Nummer auf
     dem Zettel, damit die Annahme nicht doppelt anlegt (M5).
  2. Genau ein Zettel je Anruf; eine Wiederholung liefert denselben.
  3. Er hängt das jüngste Angebot an, sonst den Entwurf; Kennungen prüft er gegen die Karte und lässt Unbekanntes
     weg.
  4. Er markiert den Zettel „von der KI, nicht fertig" und zeigt ihn sofort auf dem Tablet.
  5. **Keine** neue Bestellung, kein Datensatz in `orders` (FA-01, E14).
- **Antwort** (V2: keine Sätze vom Server; die festen Sätze S11, S29, S30, S14, S15 stehen in Retell und gelten auch
  ohne Zettel):
  - `ok` mit `has_callback_number`: „ja", wenn der Zettel eine Rückrufnummer trägt (übermittelt oder genannt), sonst
    „nein";
  - `ticket_no` entfällt: Seit E6 geändert gibt es keinen Flüstersatz, die KI braucht die Zettelnummer nicht;
  - sonst Fehler.
- **In Retell** (E6 geändert, V9, V15):
  - `response_variables`: `has_callback_number`; `execution_status_variable`: `callback_status`;
  - **vor** dem Durchstellen Split nach `has_callback_number`: „ja" → Durchstell-Knoten „mit Rückruf" mit Talk While
    Waiting S29 („Ich verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, ruft man Sie zurück.");
    sonst → „ohne Rückruf" mit S30 („… rufen Sie bitte später noch einmal an."). Ohne Nummer wäre das
    Rückruf-Versprechen nicht wahr (Spannung zu FA-01 13a: `texte.md` §10);
  - beide Durchstell-Knoten: Ziel `{{transfer_number}}`, `cold_transfer` mit `cold_transfer_mode = sip_refer`, kein
    Flüstersatz, keine eigenen SIP-Kopfzeilen (`doku/build/conversation-flow/call-transfer-node.md` §2, §5;
    `create-conversation-flow.md` `TransferOptionColdTransfer`; Variable als Ziel laut `call-transfer-node.md` §1).
    Der Satz kommt vor dem Durchstellen (`call-transfer-node.md` §Rest of Node settings: „Speak a message before
    starting the transfer");
  - nach dem REFER ist die KI nicht mehr im Anruf; Retell rechnet keine Agenten-Minuten mehr, das Gespräch trägt der
    Telefonanbieter (`doku/accounts/billing-exceptions.md`: „Retell's agent usage ends"). Ob jemand abnimmt, erfährt
    weder die KI noch der Server sicher (Webhook-Ereignisse siehe „Nach dem Anruf");
  - **Fehlschlag-Kante** (an jedem Durchstell-Knoten vorbelegt, „Transfer failed", nach dem Versuch geprüft:
    `call-transfer-node.md` §When Can Transition Happen; `create-conversation-flow.md` `TransferFailedEdge`): „mit
    Rückruf" → S14, „ohne Rückruf" → S15. Gilt nur, wenn das Durchstellen nicht startet; was bei REFER dazu zählt,
    ist nicht belegt (§9).
  - Die Klingeldauer `transfer_ring_duration_ms` setzen wir **nicht** fest: Ob sie bei REFER wirkt, ist nicht belegt
    (§9); es klingelt, bis Twilio oder das Zieltelefon aufgibt.
- **Zeit / Idempotenz:** 4 s, eine Wiederholung; idempotent über die Anruf-ID.
- **Fehler:** Bei `callback_status = failure` wird **trotzdem durchgestellt** (E22), auch ohne Zettel, über
  „Durchstellen ohne Rückruf" (S30). Startet auch das nicht: S15. Das geht, weil `transfer_number` schon vor dem
  Abheben gesetzt ist (§2).
- **Zettel bleibt offen** (E6 geändert, K26): Die KI kann nicht wissen, ob abgenommen wurde. Der Zettel bleibt
  „offen", bis ein Mensch ihn am Tablet mit einem Knopf „erledigt" schließt.
- **Stand:** gebaut (Vorlage 13, 2026-12-28; [ADR 0074](../../../docs/decisions/0074-rueckruf-zettel-im-kern.md), [ADR 0068](../../../docs/decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md) Nachtrag). Abweichend: `quote_id` geht
  nicht mit (der Server findet das Angebot über das Gespräch), `allergy` fehlt in der Liste der Gründe, der Entwurf ist
  ein Objekt wie bei F4, kein Text.

### Nach dem Anruf (keine Funktion der KI)

Der bestehende Eingang für `call_ended` (Zweig AP-196) soll zusätzlich
- die Angebote des Anrufs und die `address_ref`-Kennungen löschen,
- das Ergebnis `ordered` / `escalated` / `no_order` setzen.

Bei Retell sollen die gesammelten Variablen mit Bestellinhalt (`quote_summary`, `quote_say`, `combo_say`,
`create_say`) mit dem Anrufende verworfen sein (strengste Speicherstufe, E8; Befund `compliance-guard`). Ob das so
ist, steht nicht in der Doku; Prüfung in Phase 8 (§9).

Retell meldet auch Durchstell-Ereignisse (`transfer_started`, `transfer_bridged`, `transfer_cancelled`,
`transfer_ended`, `doku/features/webhook-overview.md`). Der Server ignoriert sie heute bewusst (`parse.ts` Z. 30–37).
Welche davon bei SIP REFER überhaupt kommen, steht nicht in der Doku; nach dem REFER führt der Telefonanbieter den
Anruf (`billing-exceptions.md`). Deshalb schließt kein Ereignis den Zettel; das tut nur der Mensch am Tablet (K26).

---

## 4. Warum nicht mehr Funktionen

Retell rät zu wenigen, klaren Werkzeugen: „More tools make choosing the correct one less reliable"
(`subagent-node.md` §Best practices). Für Pflichtschritte empfiehlt es Funktionsknoten statt freier Werkzeuge
(ebd., „Use function nodes for guaranteed execution"). Darum:

- **Im Aufnahme-Knoten nur drei Werkzeuge** (F1–F3). Alles mit Wirkung (F4–F6) läuft als Funktionsknoten an
  festen Stellen; die KI kann es nicht spontan aufrufen.
- **Kein `get_opening_state` im Ablauf:**
  - Ob geöffnet ist, entscheidet der Webhook vor dem Abheben (E5).
  - Die Wunschzeit prüft das Angebot.
  - „Bis wann offen" steht in `{{open_until}}`.

  Die Funktion bleibt im Server für WhatsApp.
- **Keine eigenen Funktionen für Kombi, Wunschpizza, Extras, Allergene, bekannte Orte:** Sie stecken in F1/F2
  (erkennen) und F4 (entscheiden).
- **Keine Funktion für die Zielnummer:** Sie kommt mit dem Webhook.
- **Verworfen:** F3 durch eine Variable aus dem Webhook ersetzen. Das spart einen Aufruf, schickt aber die Adresse
  jedes Stammgastes an Retell, auch wenn er abholt; E21 lässt sie erst nach „liefern" zu.

---

## 5. Was das für die beiden Ablauf-Skizzen heißt

Das sind keine neuen Entscheidungen, nur Folgen der Schnittstelle und von E20–E24. **Stand 2026-12-02 (Phase 4):
alle sieben Punkte sind in `ablauf.md` und `ablauf-variante-zweige.md` nachgezogen**, zusammen mit V1–V14 aus
`texte.md` §7. Punkt 1 läuft über `check_next` (V10), Punkt 3 über die Knoten „Server-Hinweis", „Kombi-Hinweis" und
„Zusammenfassung neu" (V3, V4, V6), Punkt 6 über S16 und den Abgleich in §2 (V14).

1. **Die Aufnahme braucht einen dritten Ausgang:** „Server sagt: an einen Menschen" (`next_step = hand_to_human` aus
   F1–F3) → Rückruf-Zettel. Heute führen nur „alles da" und „will nicht mehr" hinaus; über den globalen Knoten ginge
   es auch, aber der soll eng bleiben (L1). Gilt für A und B.
2. **B: Der Lieferung-Zweig ist ein Subagent**, wenn F2/F3 dort laufen. Damit ist die offene Frage aus
   `ablauf-variante-zweige.md` §4 beantwortet.
3. **„Angebot geprüft"** verzweigt nach `quote_status` und `quote_next` wie in F4. **„Anlegen geprüft"** kennt
   zusätzlich `requote` → zurück zur Zusammenfassung.
4. **Wenn der Zettel scheitert:** Kante zum Durchstellen ohne Rückruf (E22, F6). Seit E6 geändert: kalt per SIP
   REFER, Hinweis vor dem Durchstellen, kein Flüstersatz, Rückrufnummer vor dem Durchstellen geprüft (V9, V15).
5. **Standardwerte im Agenten:** `quote_id = ""` und Testwerte für die Webhook-Variablen (Web-Call, Simulation).
6. **Notfall-Agent als eigener kleiner Ablauf:** fester KI-Satz mit dem Hinweis „falls niemand abnimmt, später
   anrufen", dann kalt per SIP REFER an die fest eingetragene zweite Nummer; startet das nicht, S15 (E22, E6 geändert,
   §2).
7. **Vorbestellung und Kombi-Hinweis** laufen über F4 (`ask_time`, `preorder_too_far`, `offer_combo`) und brauchen
   keinen eigenen Knoten; `preorder_too_far` kommt mit `hand_to_human` und führt zum Zettel.

**Nachgezogen aus Phase 5** (`leitplanken.md` §4, 2026-12-02): V17 dritter Ausgang auch bei Fehler oder
Zeitüberschreitung (`check_status`, §1), V18 Notfall-Agent mit Höchstdauer 2 min ohne Werkzeuge, V19 Prompt-Satz
„eine Bestellung je Anruf" nur bei rotem G12; dazu im Webhook (§2) Sperre und Flut-Bremse nach E26.

Schon nachgezogen (M10): `ablauf.md` §2 „Hinweise zu Querschnitt-Regeln" sagt jetzt, dass Restaurant, Anruf-ID und
Nummer aus dem signierten `call`-Objekt kommen. `ablauf-variante-zweige.md` enthält dazu keine eigene Aussage; dort
gilt „identisch zu A".

---

## 6. Lückenliste für den Kern, nach Entscheidungen gruppiert

ADRs legt `architect` an; hier steht nur der Bedarf.

**ADR „Angebot und Zettel" (neu)**

Er beantwortet auch, wie eine Vor-Anlage außerhalb der Zustandsmaschine aussieht (FA-01 9b).

| # | Lücke | Ein Satz |
|---|---|---|
| K10 | Angebots-Nummer (E7) | Kanalneutral im Kern, Schlüssel `quote_id`, nur das jüngste je Anruf gilt, kurze Frist. Es enthält Name und Adresse: Klasse a, `tenant_id` und RLS, nie in `order_events` oder im Log, im Löschweg nach ADR 0066 (M6, M7). `wa_quotes` aus ADR 0024 entfällt (Nachtrag 0024). |
| K11 | Anlegen aus dem Angebot (F5) | Akteur `voice`, Schlüssel aus `quote_id`, erwartete Summe als Eingabe von `createOrder` mit typisiertem Ergebnis in derselben Transaktion (M4), `already_ordered` als Voice-Regel. |
| K12a | 503 statt Übergabe beim Anlegen | Nach Fristablauf meldet der Server nie „nicht angelegt", solange die Bestellung noch entstehen kann. |
| K13 | Rückruf-Zettel (E14) | Eigenes Objekt im **Kern**: Grund-Code, Nummer, Entwurf oder Angebot, Nummer einer schon bestehenden Bestellung (M5), offen/erledigt, Live-Anzeige, „in Annahme übernehmen". Klasse a, RLS, Löschweg (M7). |
| K14 | Nach dem Anruf | Angebote des Anrufs löschen, Ergebnis am Anruf setzen. |
| K15 | Großbestellung (FA-01 9b) | Gibt es im Kern nicht. Schwelle und Vorlauf werden Einstellungen je Restaurant; F4 meldet `large_order`, F6 nimmt den Grund, F5 prüft noch einmal. **F5 nicht ohne K15 an echte Gäste.** |

**ADR 0067 direkt ändern** (er ist nur vorgeschlagen, nicht angenommen)

| # | Lücke | Ein Satz |
|---|---|---|
| K1 | Webhook vor dem Abheben | Neue Route mit Signatur, Entdoppeln über `call_id`, fester Entscheidungsreihenfolge, Antwort binnen 1 s, im Fehlerfall leere Antwort, nie `agent_override`, SIP-Kopfzeilen verworfen. |
| K2 | Zuordnung im Webhook | Weg 1 (E20): Notfall-Agent je Restaurant fest an jeder Nummer, Zuordnung über `voice_agents` mit Rolle, `to_number` als Gegenprobe (passt sie nicht: leere Antwort und Meldung). Weg 2 (Zuordnung über `to_number`) ist verworfen: zweite Wahrheit neben der Agent-ID. ADR 0067 Punkt 2 entsprechend ändern. |

**Nachtrag ADR 0066**

| # | Lücke | Ein Satz |
|---|---|---|
| K5 | Ortsvorwahl (E16, Q93, Q104) | `phone_key` ergänzt beim Schreiben die Ortsvorwahl des Restaurants, wenn die Nummer weder mit 0 noch mit + beginnt. Eine neue Migration stellt alte Schlüssel um. Weiter gilt ein genauer Treffer (F8). Die eigene Nummer des Restaurants zählt als „keine Nummer" (Nachtrag zu §2, B1). |

**Nachtrag ADR 0065**

| # | Lücke | Ein Satz |
|---|---|---|
| K8 | Kombis für die KI (E13) | `combo_not_allowed` nur für die Akteur-Art `voice` aufheben: Eine Kombi ist ein Kartenpreis, kein Rabatt. Die KI nennt nur die `offer_id`, der Server ordnet zu. Kombi-Hinweis einmal je Anruf, nur bei echter Ersparnis, gemerkt an der Anruf-ID (E23). |

**Eigener ADR Wunschpizza**

| # | Lücke | Ein Satz |
|---|---|---|
| K7 | Wunschpizza (E18) | Verbindung Belag ↔ Extra im Datenmodell statt Namensgleichheit. Die Grundpizza (z. B. Margherita) ist eine Einstellung je Restaurant. Günstigster Weg für den Gast, feste Ordnung bei Gleichstand. Aufgelöst wird in F4 vor `createOrder` (Wunsch-Position). |

**Nachtrag ADR 0060**

| # | Lücke | Ein Satz |
|---|---|---|
| K18 | Neue Fehlerarten | Webhook-Rückfall (Notfall-Agent hebt ab → Meldung an Sirat), 503 beim Anlegen, gescheiterter Zettel. |

**Ohne ADR**

| # | Lücke | Ein Satz |
|---|---|---|
| K3 | KI-Schalter und Tablet erreichbar | Schalter als Einstellung (FA-13, V6, ADR 0019). Für „Tablet erreichbar" zuerst prüfen, ob `devices.last_seen_at` reicht (`packages/db/src/schema/devices.ts` Z. 19); nur wenn nicht, braucht es einen ADR. |
| K4 | Zweite Nummer je Restaurant | Einstellung mit Prüfung, dass sie nicht die umgeleitete Hauptnummer oder die Twilio-Nummer ist; Hinweis, dass sie bei Retell liegt (AVV). Ändert sich die Nummer, schreibt der Server sie auch fest in den Notfall-Agenten (E22, §2). |
| K6 | Extras, „ohne", Beläge, Allergene in F1 | Namen → Kennungen mit Rückfrage statt Raten (ADR 0049, 0055 decken es). |
| K9 | Angebot vollständig | Extras, „ohne", Notizen, Name, Straße und Hausnummer, zugesagte Zeit, Zusammenfassungssatz. **Wunschzeit** (E24): Tag als Kennwort plus Uhrzeit, Datum vom Server, höchstens eine Woche weit; weiter → `preorder_too_far`. Der neue Grund-Code braucht einen Nachtrag in FA-03. |
| K12 | Frist je Funktion | Heute gilt 2 s für alle Aufrufe; F5 braucht eine längere Frist (siehe K12a). |
| K16 | Zahlweise im Zusammenfassungssatz | Woher der Satz „Zahlung bar beim Fahrer" kommt, ist im Kern nicht zu finden (Suche nach `payment_method` ohne Treffer). |
| K17 | Zeitwert bei Retell | `RETELL_FUNCTION_TIMEOUT_MS` von 5000 auf 4000 für Prüfungen; je Funktion ein eigener Wert. |
| K19 | Rolle in `voice_agents` | Bestell- und Notfall-Agent je Restaurant mit Rolle, damit alle Minuten dem Restaurant zugeordnet werden ([FEST 21]). |

**Neu aus Phase 4** (V5, V12–V14, Befunde `compliance-guard`; Zuordnung zu ADRs bei AP-192)

| # | Lücke | Ein Satz |
|---|---|---|
| K20 | Einwilligung im Voice-Weg | F5 nimmt `remember_customer` und `consent_text_version` an; nur ein klares Ja bei Lieferung mit übermittelter Nummer legt den Kundeneintrag an und schreibt `consent.recorded` mit Textversion (ADR 0066). Wortlaut S6 versioniert im Bauplan; Nachweis ohne Audio ist eine Anwaltsfrage (`texte.md` §12). |
| K21 | Gemerkte Adresse ohne Adressfelder | F3 liefert nur `say` nach Vorlese-Stufe und eine pseudonyme `address_ref` je Anruf; F4 löst sie auf; `call_ended` löscht sie. Vorlese-Stufe a/b/c als Einstellung je Restaurant, Vorgabe (b) nach E25 (Q10). **Seit 2026-12-14 ersetzt (ADR 0074 B5):** keine `address_ref`; F4 nimmt `use_remembered_address: 'ja'`, der Server schlägt selbst nach. Gebaut ist nur Stufe (b). |
| K22 | Abgleich beider Agenten | `syncAgent` prüft Bestell- und Notfall-Agent gleich (Startknoten, Wortlaut mit Version, Unterbrechung 0, kein Flex Mode, strengste Speicherstufe, kein Testname, Datenschutz-Kurzhinweis leer oder S27) und lehnt sonst ab; ein Test im Repo prüft die erzeugte Einrichtung. |
| K23 | Allergen-Satz in F1 | Bis Q17 nur „keine Angabe", zu Extras „keine Angabe" (Q88), nie „frei von". Die Variante mit hinterlegten Allergenen schaltet erst die Antwort auf Q17 frei. |
| K24 | Feste Sätze je Restaurant | `syncAgent` setzt `restaurant_name`, `privacy_notice` (aus/S27) und `privacy_answer` (S28) als Standardwerte des Ablaufs und schreibt Name und Hinweis fest in S16. Einstellungen je Restaurant für T1–T4 und den Kurzhinweis, damit jede Antwort ohne Umbau geht. |
| K25 | Webhook-Variablen | `caller_number_known` („ja"/„nein", nie die Nummer) und `payment_text` (fertiger Satz, Quelle K16) zusätzlich im Webhook. |

**Neu mit E6 geändert** (kalt durchstellen, Sirat 2026-12-02)

| # | Lücke | Ein Satz |
|---|---|---|
| K26 | Zettel erledigen | Der Zettel (K13) bleibt offen, bis ein Mensch ihn am Tablet mit einem Knopf „erledigt" schließt; kein Webhook schließt ihn, weil nach dem SIP REFER niemand sicher weiß, ob abgenommen wurde. F6 liefert nur noch `has_callback_number`, keine Zettelnummer. Nachtrag zu FA-03/E14: Der Zettel entsteht immer **vor** dem Durchstellen, nicht erst, wenn niemand abnimmt. |
| K27 | Twilio-Trunk für REFER (Einrichten, kein Code) | Im Twilio-Trunk SIP REFER und das Weiterleiten ins Telefonnetz erlauben (`doku/deploy/twilio.md` §Common issues); Trunk-Benutzername und -Passwort an der importierten Nummer, weil manche Netze die Digest-Anmeldung verlangen (`doku/deploy/custom-telephony.md` FAQ). Gehört in die Einrichtungs-Anleitung zu ADR 0067; ändert Sirats Konto, also nur mit seinem Ja. |

**Neu aus Phase 5** (Leitplanken und E26; Wortlaut und Belege in `leitplanken.md` §4; ADR-Zuordnung durch `architect`)

| # | Lücke | Ein Satz |
|---|---|---|
| K28 | Webhook-Entscheidung je Anruf | Zu jeder `call_id` die Entscheidung (Bestell-Agent, Notfall-Agent, abgelehnt) ohne Nummer festhalten; daran erkennt die Nachkontrolle den Rückfall. Gehört zu K1/K18. |
| K29 | Abgleich der Anrufe | Täglich `list-calls` gegen `voice_calls` innerhalb der 1-Tages-Frist bei Retell; fehlende Dauer nachtragen ([FEST 21]). |
| K30 | Täglicher Drift-Abgleich | K22 täglich, auch für die Telefonnummer und die Soll-Werte aus `leitplanken.md` R1–R15. |
| K31 | Flut-Bremse im Webhook | Je Restaurant höchstens eine einstellbare Zahl gleichzeitiger KI-Anrufe (vorläufig 5), nur im Speicher (Muster ADR 0036), ohne Rufnummer; darüber Notfall-Agent. Keine Nummern-Drossel mehr (E26). |
| K32 | Annahme-Gerät beim Anlegen | F5 prüft vor `createOrder` erneut, ob das Annahme-Gerät erreichbar ist (FA-13 1c); sonst `hand_to_human` und `has_callback_number = nein`. |
| K33 | Feldliste für `call_ended` | Feste, mit Zod geprüfte Liste; Transkript, Werkzeug-Ergebnisse und Variablen nie gespeichert oder geloggt (erweitert K14). |
| K34 | Fehlerarten und Tagessummen | `voice.transfer_failed`, `voice.webhook_fallback`, `voice.create_failed`, `voice.ticket_failed`, `voice.retell_error`, `voice.max_duration`, `voice.metering_gap`, `voice.config_drift`, `voice.cost_over_threshold`, `voice.number_blocked` und Tagessummen (Nachtrag ADR 0060, erweitert K18). |
| K35 | Kontakte bei Retell (Einrichtung) | Retell legt je Telefonanruf einen Kontakt an; ob auch bei strengster Speicherstufe, klärt ein Testanruf; dann löschen oder abschalten lassen. |
| K36 | Telefonnummer einrichten (Einrichtung) | Notfall-Agent mit fester Version, Webhook-URL, `fallback_number` = zweite Nummer, abgehend nur DE; Backup-Modus als Notschalter. Nur mit Sirats Ja. |
| K37 | Retell-Konto (Einrichtung) | Nachladen, Monatsbudget als Betrugsdeckel mit Warnungen (vorläufig, LF2), Burst aus, Warnregeln; Retell-Support zum Notfall-Agenten informieren. Nur mit Sirats Ja. |
| K38 | Sperrliste mit Tablet-Knopf (E26) | **Kern und Annahme.** Tabelle je Restaurant (`tenant_id`, RLS) mit Schlüssel-Hash (HMAC mit Server-Geheimnis über `tenant_id` und `phone_key` wie ADR 0066 F8, mit Ortsvorwahl nach E16/K5), Art, gesperrt bis; Löschung mit Ablauf im Löschweg nach ADR 0066. Automatisch: dritter Anruf ohne Bestellung in 10 Minuten → 24 h, Hinweis ans Tablet und `voice.number_blocked`. Von Hand: Knopf am Zettel und an der Bestellung, 30 Tage. Aufheben mit einem Tipp. Webhook lehnt gesperrte Nummern zuerst ab. Nie sperrbar: unterdrückte und eigene Nummer. Kein Weg für den Akteur `voice`. Hängt an K5. |

---

## 7. Entscheidungen von Sirat (2026-12-02)

E20–E24 wie empfohlen, dazu E6 geändert und E25; maßgeblich ist `wissen/entscheidungen.md`.

- **E22 (mit E20):** Fällt unser Server aus, wird trotzdem an die zweite Nummer durchgestellt, auch ohne Zettel.
  Der Notfall-Agent hängt fest an jeder Nummer, sagt den KI-Satz und stellt durch; nimmt niemand ab: „Bitte rufen
  Sie später noch einmal an." Zuordnung über Weg 1 (§2, K2). Umgesetzt in §2, F6, §5.
- **E23:** Die KI sagt einmal vor der Zusammenfassung, wenn eine Kombi wirklich günstiger ist; der Gast entscheidet.
  F4 meldet dafür `offer_combo`, der Server merkt sich das Angebot je Anruf (F4, K8).
- **E21:** Die gemerkte Adresse wird erst angeboten, wenn der Gast „liefern" sagt; nur die Adresse, nie den Namen
  (F3). Die Anwaltsfrage aus AP-193 bleibt offen (Hinweis in F3).
- **E24:** Vorbestellungen sind im ersten Umfang dabei. Tag als Kennwort plus Uhrzeit, das Datum rechnet der Server
  (etwa eine Woche weit). Weiter im Voraus → Rückruf-Zettel mit Grund `preorder_too_far` (F4, F6, K9).

- **E6 geändert (am selben Tag):** kalt per SIP REFER durchstellen statt warm mit 20 s; die KI sagt vorher, was
  passiert, wenn niemand abnimmt, und ist danach weg; kein Flüstersatz; Zettel offen bis „erledigt" am Tablet. Umgesetzt
  in §2, F6, §5, K26, K27.
- **E25:** Gemerkte Adresse mit Stufe (b), Straße ohne Hausnummer, als Vorgabe; je Restaurant einstellbar; die
  Zusammenfassung folgt derselben Stufe. Umgesetzt in F3, F4, K21.

- **E26 (Phase 5):** Spaß- und Daueranrufer sperren und melden: automatisch 24 h nach drei Anrufen ohne Bestellung in
  10 Minuten, von Hand 30 Tage, Aufheben mit einem Tipp; die KI sperrt nie; Bremse für gleichzeitige Anrufe bleibt.
  Umgesetzt in §2, K31, K38.

E7 (Angebots-Nummer) ist als Regel schon im abgenommenen Ablauf; offen ist nur die Bauform (ADR „Angebot und
Zettel").

---

## 8. Reihenfolge der Kern-Scheiben für AP-192 (Vorschlag)

1. F1 und F4 vervollständigen (K6, K9, K23; mit Wunschzeit).
2. Angebot und F5 mit Großbestellung und erneuter Geräteprüfung (ADR „Angebot und Zettel": K10, K11, K12a, K15, K32).
3. F6 Zettel mit Knopf „erledigt" und zweite Nummer (K13, K26, K4); dazu Einwilligung (K20) und gemerkte Adresse mit
   `address_ref` (K21).
4. Ortsvorwahl (K5).
5. Webhook vor dem Abheben mit Abgleich beider Agenten, Entscheidung je Anruf und Flut-Bremse (K1, K2, K3, K19, K22,
   K24, K25, K28, K31).
6. Sperrliste mit Tablet-Knopf (K38): nach K5 (gleicher `phone_key`) und K13 (Knopf am Zettel), zusammen mit oder
   direkt nach Scheibe 5 (Ablehnen im Webhook).
7. Nach dem Anruf und Nachkontrolle: Feldliste, Fehlerarten, Abgleich `list-calls`, täglicher Drift-Abgleich (K33,
   K34, K29, K30). Vor dem ersten echten Anruf.
8. Kombis (K8).
9. Wunschpizza (K7).

Einrichtung ohne Code (K27, K35–K37) läuft neben den Scheiben, jeweils erst mit Sirats Ja.

---

## 9. Was die Doku nicht belegt und wie wir es prüfen

| Punkt | Was fehlt | Prüfweg |
|---|---|---|
| Anrufernummer im Funktionsaufruf | Das Beispiel zeigt einen Web-Call ohne `from_number`; ob ein Telefonanruf sie in `call` mitbringt, ist offen (schon in AP-196 vermerkt). | Testanruf Phase 8 |
| Signatur-Schlüssel (Q100) | Nur der eine als „Webhook Key" markierte API-Schlüssel prüft Webhooks (`doku/accounts/manage-api-keys.md` Punkt 3, `secure-webhook.md`). Q100 (a) „kein eigenes Webhook-Geheimnis" ist danach zu präzisieren. Empfehlung `architect`: ein Prüfschlüssel mit wenigen Rechten (`manage-api-keys.md` §Restrict) und ein eigener Schlüssel für `syncAgent`. Ob auch Funktionsaufrufe mit dem markierten Schlüssel signiert werden, sagt `custom-function.md` nicht. | ein Probeaufruf (nach Sirats Ja) oder Retell-Support |
| `const` mit leerer Variable | Für Workflow-Funktionen fällt ein Eingang ohne Wert weg (`doku/agent/agent-workflow.md`); für Funktionsknoten ist das nicht beschrieben. | Grundwert `quote_id = ""`; Simulation |
| Form der Antwort-Variablen | Ob Zahlen und verschachtelte Felder als Text in der Variable landen, steht nicht da. | Simulation |
| Argumente im Funktionsknoten | Wie verlässlich das Sprachmodell eine lange Positionsliste mit Kennungen aus dem Verlauf baut, sagt keine Seite. | Simulation Phase 6 (V1, V7, V8) |
| Anruf-ID und Agent-ID in der Simulation | Die Anruf-ID ist `playground` (L7); ob `call.agent_id` mitkommt, ist offen. | Simulation gegen das Test-Restaurant |
| Was der Gast beim Ablehnen hört | Retell legt vor jedem Agenten auf (`inbound-call-webhook.md` §Reject); was Twilio und das Netz daraus machen, steht nirgends. Gilt auch für gesperrte Nummern (E26). | Testanruf Phase 8 (E5; `leitplanken.md` G64) |
| `execution_status_variable` im Subagenten | Ob `check_status` bei Fehler oder Zeitüberschreitung eines Werkzeugs im Subagenten gesetzt wird und die Kante sofort greift (V17). | Simulation Phase 6 (`leitplanken.md` G4) |
| Wochentag als Kennwort | Ob die KI „nächsten Freitag" oder ein Datum verlässlich in `requested_day` (Wochentag oder `later`) übersetzt, sagt keine Seite. | Simulation Phase 6 (V3, V12) |
| Wie lange das Netz klingeln lässt | Der Gast klingelt erst beim Restaurant, dann während des Webhooks; eine Grenze ist nicht belegt. | Testanruf Phase 8 |
| Fehlschlag-Kante bei SIP REFER | Belegt: Jeder Durchstell-Knoten hat die vorbelegte Kante „Transfer failed", geprüft nach dem Versuch (`call-transfer-node.md`; `TransferFailedEdge`). Nicht belegt: was bei REFER als gescheitert zählt (REFER abgelehnt, Digest-Anmeldung gescheitert, Ziel nicht erreichbar), und ob nach angenommenem REFER noch etwas zurückkommt. | Testanruf Phase 8, mit Sirats Ja: einmal mit freigeschaltetem REFER, einmal mit ungültigem Ziel |
| Klingeldauer bei SIP REFER | `transfer_ring_duration_ms` gehört zu den Kalt-Einstellungen, und die Doku sagt „works for cold transfer" (`call-transfer-node.md` §3; `create-agent.md` `ring_duration_ms` „call transfer ringtime"). Ob das bei REFER greift, wo Twilio den neuen Anruf aufbaut, steht nicht da. | Testanruf Phase 8: Klingeldauer messen, ohne Wert und mit Wert |
| Anrufernummer beim Restaurant | Bei REFER bestimmt der Anbieter, welche Nummer angezeigt wird (`call-transfer-node.md` §4); für Retell-Twilio-Nummern immer die des Gastes (`TransferOptionColdTransfer`), für einen eigenen Twilio-Trunk muss das im Trunk eingestellt sein (`custom-telephony.md` FAQ). | Testanruf Phase 8 |
| Mailbox der zweiten Nummer | Springt dort eine Mailbox an, landet der Gast darin; die KI erfährt es nicht. | Testanruf Phase 8; Hinweis an das Restaurant beim Einrichten |
| Was der Gast nach dem REFER hört | Freizeichen, Ansage des Netzes oder von Twilio, wenn niemand abnimmt; `on_hold_music` ist für REFER nicht beschrieben. | Testanruf Phase 8 |
| `response_variables` bei Werkzeugen im Subagenten | Belegt für Funktionsknoten und benutzerdefinierte Funktionen (`custom-function.md`); ob `check_next` auch bei einem Werkzeug **im Subagenten** gesetzt wird und die Gleichungs-Kante sofort greift, sagt keine Seite. | Simulation Phase 6: Fall „Server sagt an einen Menschen" aus der Aufnahme |
| „Agent context" über die API | Der Filter ist nur für den Dashboard-Dialog beschrieben (`custom-function.md` §8); der Feldname in `create-conversation-flow.md` fehlt im Spiegel. | TEST-Entwurf im Dashboard anlegen und per API lesen; sonst Retell-Support. Unkritisch, weil F3 ohnehin nichts Überflüssiges schickt |
| Variablen nach Anrufende | Ob gesammelte Variablen (`quote_summary` usw.) bei der strengsten Speicherstufe mit dem Anrufende verworfen sind, steht nicht da (E8). | Phase 8: nach einem Testanruf den Anruf per API lesen (nach Sirats Ja) |
| „KI" in S1 und S16 | Ob die Stimme „KI" als „Ka-I" spricht, sagt keine Seite. | Sprachtest Phase 7; sonst `pronunciation_dictionary` (`doku/build/add-pronunciation.md`) |

---

## 10. Stand der Prüfung durch `architect`

Eingearbeitet am 2026-12-02: B1 (Vorwahl beim Schreiben, ein genauer Treffer), M1–M10, die neue Gruppierung der
Lücken und die Hinweise (ein Notfall-Agent mit Rolle, Grund-Code statt Freitext, Wunschzeit als Kennwort, ADR 0060,
privates Handy als Zielnummer, Q100, Scheiben-Reihenfolge).

Sirats Antworten zu E20–E24 (2026-12-02) sind eingearbeitet (§7). Offen bleiben die ADRs (§6, bei `architect`),
die Prüfwege aus §9 und Sirats Tor für Phase 3.

Am 2026-12-02 in Phase 4 nachgezogen: V1–V14 aus `texte.md` §7 mit den Befunden von `compliance-guard` (K20–K25),
danach E6 geändert und E25 (V15, V16, K26, K27). Kein `architect`-Lauf dafür (Ansage Jarvis); die ADRs folgen bei
AP-192. Offen: T1–T3 (`texte.md` §9), die Anwaltsfragen (`texte.md` §12) und die Prüfpunkte zu SIP REFER (§9).

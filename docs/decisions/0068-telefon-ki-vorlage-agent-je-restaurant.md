# 0068 · Telefon-KI: Conversation Flow aus einer Vorlage, ein Agent je Restaurant, Karte per Funktion, Abgleich bei Kartenänderung

- **Status:** angenommen (2026-12-04)
- **Datum:** 2026-12-04
- **Stufe:** [STACK] — innerhalb von [FEST] Regel 1 (Monolith), 2 (Modulgrenze), 5 (Gehirn vs. Hände), 6 (`tenant_id` + RLS), 9 (eine Speisekarte), 10 (Anbieter hinter Adaptern) und Briefing §2 [FEST 3, 8, 14, 21]. **Keine [FEST]-Entscheidung wird neu verhandelt.** Ändert Briefing §5.4 („Speisekarte kompakt im Prompt“) im Sinn von [FEST 3]. Baut auf [ADR 0056](0056-ereignis-weg-zu-modulen.md) (Ereignisweg zu Modulen, Takt) auf.
- **Entschieden von:** Sirat, 2026-12-04 — E1 (Conversation Flow, 2026-12-02), E2 und E3 wie empfohlen, mit Anpassung von Briefing §5.4; Zuschnitt V3a/V3b/V3c. Entwurf `architect`

## Anlass

Der Anrufmanager KI (AP-192) braucht je Restaurant eine Retell-Einrichtung: Conversation Flow, Agent, Einstellungen. Das Retell-Studio hat dazu E1 (Conversation Flow, entschieden), E2 (eine Vorlage, ein Agent je Restaurant, Konfiguration im Repo) und E3 (Speisekarte per Funktion, im Prompt nur Artikelnamen als Hörhilfe) vorbereitet. Briefing §5.4 sah bisher die Karte „kompakt im Prompt“ vor. Das ist eine zweite, veraltende Kopie der Karte neben der API ([FEST 3], Regel 9). V1 und V2 liefern die Prüf-Funktionen, den signierten Retell-Eingang und `voice_agents`. Kartenänderungen erzeugen schon heute Ereignisse in der Outbox (ADR 0056 F-A). Offen bleibt [Q5](../open-questions.md) (sehr große Karten).

## Entscheidung

1. **Vorlage als Code im Adapter (E1, E2).**
   - Die Vorlage ist versionierter TypeScript-Code unter `packages/modules/voice/src/providers/retell/template/`.
   - Eine reine Funktion macht aus einer neutralen `AgentSpec` und der Vorlagen-Version die Retell-Einrichtung.
   - Die `AgentSpec` hat ein Zod-Schema in `packages/schemas`. Sie enthält Rolle, Restaurantname, Hörhilfe-Namen, Vorlagen-Version und die Basis-Adresse des Servers. Die zweite Nummer kommt mit dem Notfall-Agenten (V3c) dazu. Die Stufe für die vorgelesene Adresse (E25) gehört nicht hinein; sie wirkt im Server-Satz.
   - Die festen Sätze (S1, S6, S16, S27, S28) stehen mit Versionskennung in der Vorlage, Stimme, Sprachmodell und Höchstdauer ebenso (E9, entschieden im Studio als E30 am 2026-12-04: `cartesia-Lina`, gpt-4.1 `cascading`, 10 min).
   - Modul und Kern kennen nur die `AgentSpec`. Alles Retell-Eigene bleibt im Adapter (Regel 10).
   - **Eine Quelle:** Mit der Übernahme des Studio-Stands in V3a wird das Repo die einzige Quelle der Vorlage.
     - Jede spätere Änderung, auch aus den laufenden Phasen 4, 6 und 7 des Studios, ist ein PR mit neuer Vorlagen-Version.
     - Die Richtung ist ab dann Repo → Studio: Das Studio testet die Einrichtung, die das Repo erzeugt.
2. **Ein Bestell-Agent und ein Notfall-Agent je Restaurant (E2, E20, E22).**
   - Jeder Agent steht mit seiner Rolle in `voice_agents` (heute nur `order`; `fallback` kommt mit V3c).
   - Je Restaurant und Rolle gibt es höchstens einen nicht widerrufenen Agenten.
   - Das erste Anlegen ist ein Betreiber-Befehl. Automatisch läuft nur der Abgleich bestehender Agenten.
3. **Karte per Funktion, Namen nur als Hörhilfe (E3).**
   - Maßgeblich ist immer die Kern-API über die Prüf-Funktionen.
   - Zu Retell gehen nur Namen von Artikeln, Größen, Wahlen, Extras und Kombis, auch von gerade nicht verfügbaren Artikeln. Sie stehen in der Liste der Boosted Keywords und, wo nötig, als Namen im Prompt.
   - **Nie zu Retell:** Preise (Regel 5), Verfügbarkeit, Allergene (nur als Server-Satz `say`, FA-01, K23), Beschreibungen, Zutatenlisten und eine Zuordnung Nummer → Artikel (die macht der Server).
   - Die Namensliste ist ein Cache im Sinn von Regel 9. Sie wird nur aus der API erzeugt, trägt einen Fingerabdruck, wird nie von Hand in Retell gepflegt und ist nie Grundlage einer Entscheidung.
   - **Grenze:** Retell erlaubt höchstens **100 Hörhilfe-Wörter je Liste**. Conversation- und Subagent-Knoten können eine eigene Liste haben, die die globale ersetzt; das gilt nur für Agenten mit getrennter Spracherkennung, nicht für Speech-to-Speech (Retell-Doku `reliability/wrong-transcript.md`, Stand Oktober 2026).
   - Gibt es mehr Namen, kürzt eine **feste, deterministische Regel** die Liste. Welche Regel das ist, entscheidet die Messung zu Q5 in V3a.
4. **Prüfliste der Einrichtung (K22).**
   - Ein Test im Repo prüft die erzeugte Einrichtung beider Rollen gegen eine Liste:
     - Startknoten mit festem S1 bzw. S16 in freigegebener Version ([FEST 14]);
     - Unterbrechung 0 am Startknoten;
     - Flex Mode aus;
     - strengste Speicherstufe (E8);
     - kein Testname;
     - Datenschutz-Kurzhinweis leer oder S27;
     - jedes Durchstellen `cold_transfer` mit `sip_refer`.
   - Ein Verstoß bricht ab.
   - Die Adressstufe (E25) gehört nicht in die Vorlage. Sie ist eine Einstellung je Restaurant und wirkt im Server-Satz (Regel 5).
5. **Stand je Agent in eigener Tabelle `voice_agent_syncs`.**
   - Felder: `tenant_id`, Verweis auf `voice_agents`, Retell-Kennungen (Flow, Version), Vorlagen-Version, Soll- und Ist-Fingerabdruck, veröffentlichte Fassung samt Rahmen, Änderungszähler, Zeitpunkte von Änderung und Abgleich, Versuche, Fehlercode (nur Code, Regel 8), nächster Versuch, Sperre mit Ablauf, Status (`pending` / `synced` / `failed` / `retired`); für den Takt dazu `reported_at` und `hold_count`.
   - `provider_flow_id` ist global eindeutig, als bewusste Ausnahme von der Eindeutigkeit je Tenant: Ein Ablauf bei Retell gehört genau einem Stand.
   - Die Tabelle hat RLS mit FORCE und je Befehl eine Policy, kein DELETE. Die Rundblick-Policy `voice_sync_scan` (Migration 0054, Muster `app.dispatch_scan`, ADR 0056 Punkt 3) gilt nur für SELECT, nur ohne gesetzten Tenant und nie für `retired`. Sie gibt zeilenweise alle Spalten frei; die Abfrage liest nur die Spalten, aus denen sich die Fälligkeit ergibt, und gibt nur `tenant_id` zurück. Ein Zwei-Tenant-Test ist Pflicht.
   - `voice_agents` bleibt bis auf `role` unverändert. Seine UPDATE-Regel erlaubt weiter nur den Widerruf.
6. **Abgleich bei Kartenänderung über bestehende Kern-Ereignisse.**
   - Es gibt kein neues Ereignis `menu.changed`. Das Modul `voice` hört nur auf die bestehenden Kartenereignisse (`menu_*`, `menu.imported`, `menu_offer.*`), und von ihnen nur auf die, die Namen ändern können. Für den Restaurantnamen gibt es kein Ereignis; ihn fängt die tägliche Prüfung auf.
   - Der Handler markiert den Agenten nur als zu prüfen, in derselben Transaktion und ohne Netzaufruf. Er ist idempotent (ADR 0056 Punkt 2).
   - Ein Takt (`ModuleContext.timers`, ADR 0056 Punkt 5, neu im Kern) gleicht gebündelt ab. Ausgangswerte: alle 30 Sekunden höchstens 5 Restaurants; 2 Minuten ohne Änderung, spätestens nach 15 Minuten.
   - Ablauf:
     - Soll-Stand bilden.
     - Ist der Fingerabdruck gleich, nur die Markierung löschen.
     - Sonst Retell **außerhalb jeder DB-Transaktion** mit dem **vollständigen** Soll-Stand beschreiben, nie mit Teiländerungen.
     - Das Ergebnis danach in einer kurzen Transaktion schreiben. Die Markierung wird nur gelöscht, wenn inzwischen nichts Neues kam.
   - Fehler: Rückzug 1/2/4/8/16 Minuten, nach 6 Versuchen sichtbarer Endzustand `failed` (bei Fehlern, die Warten nicht behebt, sofort), Meldung über den Meldeweg ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md)) und danach täglich eine Erinnerung.
   - Eine tägliche Prüfung (K30) fängt verpasste Ereignisse und den Restaurantnamen auf. Sie vergleicht nur den lokalen Fingerabdruck und ruft Retell nur, wenn er sich geändert hat; Handarbeit im Retell-Dashboard fängt sie nicht.
7. **Eigener Schlüssel für den Abgleich.**
   - Der Abgleich nutzt einen eigenen Retell-Schlüssel mit Schreibrecht nur für Agent und Flow. Er ist getrennt vom Prüfschlüssel des Eingangs (`FLOVU_RETELL_API_KEYS`).
   - Retell kann das nicht so eng begrenzen; Umfang siehe Nachtrag 2026-12-04.
8. **Kein automatisches Veröffentlichen.**
   - Der Abgleich schreibt Entwürfe. Die Regel fürs Veröffentlichen steht im Nachtrag 2026-12-04.
   - Der Webhook vor dem Abheben (V3c) nennt später die veröffentlichte Version.

**Zuschnitt:**
- **V3a = AP-202:** Vorlage als Code, Namensliste, Q5-Messung, Prüfliste (Punkte 1, 3, 4). Ohne Kontakt zu Retell.
- **V3b = AP-203:** Abgleich mit Retell, `role`, Tabelle `voice_agent_syncs`, Takt, eigener Schlüssel (Punkte 2, 5–8).
- **V3c (eigene Scheibe):** Notfall-Agent zusammen mit dem Webhook vor dem Abheben (E20, E22, K1, K2, K4). Er nutzt die rollen-neutrale `AgentSpec` und denselben Abgleich.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Vorlage als Code im Adapter, Namen als Hörhilfe, Abgleich über bestehende Ereignisse und Takt (gewählt)** | eine Quelle, Review und Test über PR, typisiert; kein neues bewegliches Teil | Textänderung braucht einen PR; Kern bekommt `timers` |
| Vorlage in der Datenbank | zur Laufzeit änderbar | Texte ohne Review und ohne K22-Test änderbar ([FEST 14]); globale Tabelle ohne `tenant_id`; zweite Quelle neben dem Studio |
| Vorlage als JSON-Datei | Studio könnte sie direkt liefern | keine Typprüfung, Prüfung erst zur Laufzeit |
| Ganze Karte kompakt im Prompt (bisher Briefing §5.4) | weniger Funktionsaufrufe | zweite, veraltende Kopie der Karte; lädt die KI ein, Preise und Allergene selbst zu nennen; sprengt bei großen Karten Prompt und Kosten (Q5) |
| Retell-Wissensdatenbank | Retell-Bordmittel | weniger kontrollierbar, wieder eine Kopie der Karte bei Retell |
| Neues Kern-Ereignis `menu.changed` | ein Auslöser | doppelt zu den bestehenden Einzelereignissen; jeder Kartenbefehl müsste es zusätzlich schreiben |
| Abgleich direkt im Ereignis-Handler | sofort | Netzaufruf in der DB-Transaktion; bei vielen Änderungen viele Retell-Aufrufe |
| Nur Abfrage im Takt, ohne Ereignisse | kein Handler | jeder Lauf liest jede Karte; träger |
| Ein Agent für alle Restaurants | weniger Agenten | Zuordnung über die Agent-ID (E20, Weg 1) und Minuten je Restaurant ([FEST 21]) nicht mehr möglich |

## Folgen

- Briefing §5.4 ist angepasst (Karte per Funktion, Namen als Hörhilfe, Verweis hierher).
- Q5 bleibt offen, bis die Messung in V3a die Kürzungsregel festlegt.
- V3b bringt:
  - eine neue Migration (`role` in `voice_agents`, Tabelle `voice_agent_syncs`) mit Zwei-Tenant-Tests;
  - `ModuleContext.timers` im Kern;
  - die Anmeldung des Moduls `voice` in `apps/api/src/modules.ts`;
  - den Namen des neuen Schlüssels in `.env.example`.
- Retell ist schon Unterauftragsverarbeiter. Namen aus der Karte sind keine Personendaten.
- Ein Wechsel der Vorlagen-Version löst den Abgleich bei allen Restaurants aus. Der Takt braucht deshalb eine Drossel je Lauf.

## Nachtrag 2026-12-04 · Schlüssel und Veröffentlichen (AP-203)

Entschieden von Sirat am 2026-12-04.

- **Zu Punkt 7:** Enger als die Rechtegruppe „Build → Agent: Edit“ lässt sich ein Retell-Schlüssel nicht begrenzen. Die Gruppe umfasst auch Chat-Agenten, Stimmen und Wissensdatenbanken (Retell-Doku `accounts/manage-api-keys.md`). Der Abgleich-Schlüssel `FLOVU_RETELL_ADMIN_API_KEY` bekommt genau diese Gruppe, alle anderen „No Access“, und er ist nie der Webhook-Schlüssel. Ohne ihn läuft kein Takt, markiert wird trotzdem; ist er gesetzt, fehlt aber `FLOVU_PUBLIC_HOST`, bricht der Start ab. Auf den Server kommt er erst nach einem echten Lauf im Retell-Test-Workspace.
- **Zu Punkt 8:** Die erste Version eines Agenten und jede neue Vorlagen-Version werden nur per Befehl (`voice:publish-agent`) veröffentlicht. Danach darf der Abgleich automatisch veröffentlichen, wenn
  - sich nur die Gerichtsnamen geändert haben (Vorlagen-Version, Restaurantname und Server-Adresse gleich der veröffentlichten Fassung; alles andere nur per Befehl) und
  - Prüfliste und Gegenprobe bei Retell bestanden sind.

  Der Schalter `FLOVU_VOICE_AUTO_PUBLISH` (`off` / `data_only`) steht standardmäßig auf `off`. Er wird erst eingeschaltet, wenn der Studio-Test die offenen Versions-Fragen geklärt hat. Begründung: Ob es ein Gericht gibt und was es kostet, fragt die KI im Gespräch ab. Ein veralteter veröffentlichter Stand verschlechtert nur die Hörhilfe.

## Nachtrag 2026-12-10 (Vorlage v2)

Gilt ab `TEMPLATE_VERSION = 2` (AP-210, V4.5a); bei Retell noch nicht veröffentlicht.

- **Zu Punkt 1 · Umfang:** v2 führt das Gespräch bis zur Bestellung: KI-Ansage → Aufnahme → bei Lieferung Adresse → `quote_order` mit Name und voller Adresse → Zusammenfassung des Servers (fester Text, nicht unterbrechbar) → nach dem Ja `create_order` → genau ein fester Endsatz („aufgenommen“, „unklar“, „schon aufgenommen“). Dazu die Rückfrage `quote_ask`, die neue Zusammenfassung `requote` und der globale Knoten „Mensch“; kein `get_customer_by_phone`. Regeln zum Anlegen: [ADR 0070](0070-angebot-mit-nummer.md), Nachtrag 2026-12-10 (Vorlage v2).
- **Grenzen je Werkzeug:** `create_order` wartet bei Retell 8 s und wird genau einmal wiederholt; die Prüf-Funktionen und `quote_order` 4 s ohne Wiederholung. Die Fristen des Servers (2 s, `create_order` 6 s) und der Abstand von 1 s stehen in `packages/schemas`; die Wartezeit bei Retell liegt mindestens um diesen Abstand über der Frist des Servers.
- **Zu Punkt 4 · Prüfliste:** 34 Regeln. Neu sind sieben Bestellregeln (`check-order.ts`): Anlegen nur nach dem Ja, Argument fest, ehrlicher Endsatz, Endsätze nur nach dem Anlegen, Angebots- und Ergebnisvariablen nur vom Server, Zusammenfassung nur nach gelungenem Angebot. Dazu prüft sie die Grenzen je Werkzeug (`create_order` 7–8 s und eine Wiederholung, sonst 3–4 s ohne). Sie fängt plausible Baufehler des Bauers ab, keine absichtlich bösartige Einrichtung, und beurteilt keine freie Sprache des Modells.
- Ob Retell sich so verhält (Wiederholung nach 503, fest eingesetzte Nummer, Unterbrechung 0), belegt erst der Web-Call (V4.5b).

## Nachtrag 2026-12-11: Version 3 — Extras und „ohne“

Gilt ab `TEMPLATE_VERSION = 3` (AP-219, V8); bei Retell noch nicht veröffentlicht.

- `check_menu_item` nimmt Extras und Zutaten, die weg sollen, als gesprochene Namen (`extras`, `without`) und als Kennungen aus einer Rückfrage (`option_ids`, `removed_ingredient_ids`). Der Server ordnet Namen zu, ohne zu raten: gleicher Name oder einer, der nur um eine Endung oder (auf der Karte) ein weiteres Wort länger ist („Zwiebeln“ zu „Zwiebel“, „Schinken“ zu „Schinken roh“), erst ab drei Zeichen; ein Wortanfang mitten in einem zusammengesetzten Wort („Käse“ in „Käsesoße“) wird nur als Ja/Nein-Rückfrage angeboten; einleitende Wörter wie „extra“, „mit“, „keine“ vorn abgeschnitten, Mengenwörter wie „doppelt“ nicht. Derselbe Name zweimal (nach dem Normalisieren der Suche) ist ein ungültiger Aufruf; treffen zwei Schreibweisen dasselbe Teil, zählt es einmal. Unklares fragt er mit `ask_extra` und höchstens `MAX_EXTRA_CANDIDATES` Kandidaten mit eindeutigem Namen nach (mit Größe, Wahlen und schon Gewähltem; bei einem Kandidaten als Ja/Nein-Frage). Ein unklarer Name gilt nie durch eine Kennung als beantwortet, die Rückfrage zeigt nie schon Gewähltes und endet ohne Treffer in `part_not_offered`. Jede Antwort zu einem unklaren Namen nennt seine Stelle (`spoken_index`) und das schon Zugeordnete, aber nie den gesagten Namen; die KI ersetzt oder streicht genau diesen Namen, auch wenn der Gast keinen der Kandidaten will; mehrere gleichnamige Teile übergibt er (`part_indistinguishable`), ebenso ein Extra ohne Aufpreis für die Größe (`price_missing`).
- „ohne“ gilt nur für Zutaten, die das Restaurant am Gericht gepflegt hat. Passt keine, nennt der Server nie die Zutatenliste (das klänge wie eine Allergen-Auskunft), sondern sagt nur, dass er es nicht unter den Zutaten findet, die er weglassen kann (`part_not_offered`).
- `quote_order` nimmt je Position `option_ids` und `removed_ingredient_ids`; Notizen weiter nicht. Die Zusammenfassung nennt „extra …“ und „ohne …“.
- Die Aufnahme prüft jedes Extra und jedes „ohne“ mit `check_menu_item`; nach einer Rückfrage ersetzt die KI nur den erfragten Namen durch die Kennung und gibt alles Übrige zum Gericht wieder mit. Zu Allergenen sagt die KI nur die festen Sätze S24 ohne Angebot zu verbinden („Dazu habe ich leider keine Angabe.“, „Zu Extras habe ich keine Angabe.“); kein Satz sagt zu, dass etwas frei von einem Allergen ist.
- **Abweichung vom Studio-Fall K23:** Die Allergen-Sätze stehen in Version 3 als feste Sätze im Prompt statt als `say` des Servers, und ohne Angebot zu verbinden. So bleibt es, bis es ein Werkzeug zum Durchstellen gibt und Q17 (Allergene) beantwortet ist.

## Nachtrag 2026-12-12: Version 4 — Kombis

Gilt ab `TEMPLATE_VERSION = 4` (AP-220, V12); bei Retell noch nicht veröffentlicht. Regeln und Rechnung: ADR 0065, Nachtrag 2026-12-12.

- `quote_order` nimmt `combos` (nur `offer_id`, nur vom Gast genannte Angebote) und `combo_answer`, von Retell als `const` eingesetzt; leer heißt: noch kein Hinweis.
- Neuer Knoten „Kombi-Hinweis S4“ mit festem Text um den Satz des Servers, erreichbar nur nach `ok == true` und `offer_combo`. Ein Extraktionsknoten legt danach „ja“ oder „nein“ ab, dann rechnet der Server neu; vom Hinweis führt kein Weg zum Anlegen. Aus beiden Zusammenfassungen kann der Gast das Angebot wieder ablehnen.
- Drei neue Regeln der Prüfliste: `combo_hint_after_quote`, `combo_args_fixed`, `combo_answer_from_guest`.
- **Abweichung vom Studio** (`funktionen.md` §`quote_order`): `combo_answer` statt `combo_offer_id`/`accepted_offer_id`. Welche Kombi gemeint war, weiß der Server aus dem Gespräch; so läuft keine Kennung durch das Sprachmodell. Die Antwort legt ein Extraktionsknoten ab, weil die Schnittstelle von Retell keine Zuweisung an einer Kante kennt.
- **Bekannte Grenze:** Sagt der Gast Ja zum Hinweis, bestellt weiter und nimmt das Angebot noch in der Aufnahme zurück, bleibt das festgehaltene „ja“ stehen. Die Zusammenfassung nennt die Kombi dann, und dort kann er sie ablehnen.
- **Erst im Web-Call prüfbar:** ob Retell am Extraktionsknoten die Kante in Worten so wertet wie dokumentiert, und wie das Modell ein genanntes Angebot abfragt.

## Wann neu bewerten

- Die Q5-Messung zeigt, dass die Hörhilfe die Erkennung nicht verbessert oder die Kürzung zu viel verliert.
- Wechsel auf ein Speech-to-Speech-Modell (dort gibt es keine Knoten-Listen).
- Ein zweiter Voice-Anbieter kommt hinzu.
- Der Abgleich stößt bei vielen Restaurants an Retells Grenzen.

## Nachtrag 2026-12-14 · Leserecht auf die Anrufliste

Entschieden von Sirat am 2026-12-14. Ändert den Nachtrag 2026-12-04 zu Punkt 7.

- Der Verwaltungs-Schlüssel `FLOVU_RETELL_ADMIN_API_KEY` bekommt genau zwei Rechte: „Build → Agent: Edit“ und „Monitor → History: Read“. Alle anderen bleiben „No Access“.
- **Grund:** Die Nachkontrolle liest `POST /v3/list-calls`. Laut Retell-Doku gehört das zur Gruppe „History“; ohne das Recht scheitert sie und meldet sich bei jedem Durchlauf.
- **Folge:** Das Recht erlaubt bei Retell auch das Lesen von Transkripten und Aufnahmen. Unsere Vorlage lässt Retell keine speichern, und der Adapter liest je Anruf nur Kennungen, Status, Zeiten, Dauer und Grund des Endes.

## Nachtrag 2026-12-15: Version 5 — Gespräch ohne Umwege

Gilt ab `TEMPLATE_VERSION = 5` (AP-232). Anlass: das erste echte Gespräch.

- Den Namen erfragt die KI am Ende der Aufnahme, vor dem ersten Angebot. Der Server fragt weiter nach, wenn er fehlt. Will der Gast keinen nennen, sagt sie, dass es ohne nicht geht; bestellbar ohne Namen wäre eine neue Regel im Kern.
- Nach jeder Änderung und nach der Adressprüfung stellt die KI eine kurze Frage. Laut Retell-Doku werden die Wege weiter erst nach einem Wort des Gastes geprüft; ohne Frage bliebe es still.
- `quote_order` läuft ohne Wartesatz. Beim Anlegen bleibt er: Dort kann Retell wiederholen.
- Nach `invalid_arguments` berichtigt die KI ihren Aufruf einmal still (`quote_retry`); beim zweiten Mal bittet sie den Gast mit festem Satz, die Bestellung zu wiederholen (`quote_again`). Ohne ein Wort des Gastes dreht sich nichts im Kreis.
- Regel `combo_hint_after_quote` verlangt den Kombi-Hinweis an jeder Stelle, die ein gelungenes Angebot erkennt.
- Jeder Knoten hat einen festen Platz in der Ansicht des Dashboards. Er wirkt nicht auf das Gespräch und zählt beim Zurücklesen nicht: Ein verschobener Knoten hält den Abgleich nicht an, der nächste Abgleich schiebt ihn zurück.

## Nachtrag 2026-12-16: Version 6 — kurzer Einstieg

Gilt ab `TEMPLATE_VERSION = 6` (AP-233). Anlass: Testgespräche mit Version 5.

- Die KI-Ansage ist kürzer: „KI-Assistent von {{restaurant_name}}. {{privacy_notice}}Was darf es sein?“ Sie bleibt der feste, nicht unterbrechbare erste Satz ([FEST 14]).
- Hat der Gast noch kein Gericht genannt, fragt die KI nur „Was möchten Sie bestellen?“. Ohne genannte Menge gilt eins; nach der Menge fragt sie nur, wenn sie unklar ist. Grund: Aus „jedes Gericht mit Menge“ hatte das Modell eine Doppelfrage mit angehängter Bestellart gemacht.
- Reihenfolge der Fragen: Gerichte → „Darf es sonst noch etwas sein?“ → nur wenn offen die Bestellart → Name. Was der Gast von sich aus sagt, übernimmt sie ohne Nachfrage.
- Die Größe gibt die KI als `size` nur mit den Worten des Gastes zur Größe zurück, auch nach der Rückfrage nach der Größe; der Server ordnet sie zu. „Die große“ ordnet er nur zu, wenn ein Größenname das Wort trägt oder zwei bis drei Größen nach Maß vergleichbar sind; sonst, und bei einer Rückfrage wie „die große?“, nennt er die Größen. Ändert sich die Größe, lässt sie `variant_id` weg; `size` und `variant_id` nie zusammen. `variant_id` nur beim erneuten Prüfen eines bestätigten Gerichts mit gleicher Größe. Dass die KI keine Größen-Kennung aus einer Liste wählt (Regel 5), verlangt nur der Prompt: `size_unknown` liefert die Kennungen weiterhin mit.
- Ohne genannte Größe fragt der Server beim ersten Aufruf mit dem Gericht („Pizza Funghi, welche Größe?“); die Größen nennt er, sobald der Aufruf eine Größe oder die `item_id` trägt. Fragt der Gast zurück, welche es gibt, ruft die KI mit der `item_id` ohne `size` erneut auf.
- Steht die Bestellart fest, gibt die KI `order_type` bei jedem Aufruf von `check_menu_item` mit, sonst nicht. Solange der Aufruf keine Bestellart trägt, nennt der Satz zu einem Treffer keinen Betrag, nur „…, notiert.“: Der Kern rechnet dann mit Lieferung, und der Preis kann je Bestellart verschieden sein. Den Betrag hört der Gast in der Zusammenfassung. Hat der Server ein Gericht so bestätigt, bestätigt die KI es nicht noch einmal.
- Nach `retry_call` berichtigt die KI auch `check_menu_item` sofort und still.
- `responsiveness` setzt die Vorlage bewusst nicht (Sirat, 2026-12-16): Laut Retell-Doku ist es eine feste Pause vor jeder Antwort (1 ohne Pause, 0,9 eine Sekunde, jedes weitere Zehntel eine halbe Sekunde mehr), 0,8 hieße also anderthalb Sekunden in jeder Runde; ob der Gast mitten im Satz ist, berücksichtigt Retell ohnehin.

## Nachtrag 2026-12-17: Version 7 — Sprechpausen und Fragen zur Karte

Gilt ab `TEMPLATE_VERSION = 7` (AP-237). Anlass: zwei Testgespräche mit Version 6. Nach „Mein Name ist …“ und einer kurzen Pause antwortete die KI sofort („Ja, bitte?“); nach zwei Runden endete das Gespräch über den globalen Ausweg ohne Bestellung.

- Sirat hat am 2026-12-17 die Wartezeit nur an den Knoten freigegeben, an denen der Gast spricht; die Ablehnung einer festen Pause vom 2026-12-16 gilt weiter für alle übrigen Knoten und für den Agenten.
- In „Bestellung aufnehmen“, „Lieferung“ und der Rückfrage des Servers nach Name oder Straße (`RETELL_LISTENING_NODE_IDS`: `take`, `delivery`, `quote_ask`) wartet die KI, nachdem der Gast aufgehört hat zu sprechen, mindestens eine Sekunde (`responsiveness: 0.9` am Knoten, Wert `RETELL_SETUP_LIMITS.listeningResponsiveness`). KI-Ansage, Zusammenfassung, Anlegen und neue Zusammenfassung antworten weiter ohne Pause. Dazu `enable_dynamic_responsiveness: true` am Agenten: Retell passt die Wartezeit dem Tempo des Gastes an.
- Die Spracherkennung bleibt beim Standard von Retell. Der nächste Hebel wäre `stt_mode: accurate` an diesen Knoten (Voreinstellung, knotenweise setzbar, laut `build/transcription-mode.md` für abgeschnittene Sätze). Er ist bewusst nicht gesetzt: Retell wählt dafür womöglich einen anderen Erkennungs-Anbieter, also einen neuen Unterauftragsverarbeiter; darüber entscheidet Sirat.
- Neue Regel `turn_taking` der Prüfliste: Wartezeit genau an diesen drei Knoten, an keinem anderen, nicht am Agenten; Anpassung an das Tempo an; weder Agent noch Knoten tragen `stt_mode` oder `custom_stt_config`. Beim Zurücklesen gelten Zahlen mit einem Unterschied unter 10⁻⁶ als gleich, weil Retell 0,9 als einfache Gleitkommazahl zurückgeben kann.
- Der globale Ausweg zählt einen abgebrochenen oder unvollständigen Satz („Mein Name ist … äh …“) nicht als unverständlich; „nach zweimaligem Nachfragen“ bleibt. Kam der Name nur unvollständig an, fragt die KI noch einmal danach.
- Fragt der Gast nach der ganzen Karte oder allgemein, was es gibt, ohne eine Sorte zu nennen, liest die KI nichts vor (die Karte kennt nur der Server) und sagt fest: „Die ganze Karte kann ich am Telefon nicht vorlesen. Sagen Sie mir gern, worauf Sie Lust haben.“ Fragen zur Karte sind kein fremdes Thema. Größen, Wahlen und Extras eines genannten Gerichts fragt sie weiter beim System ab. Die Suche des Servers findet Gerichte nur über den Anfang des Namens oder die Nummer: Eine Sorte wie „Pizza“ prüft die KI mit `check_menu_item`, das System fragt dann, welches Gericht. Nach einer Zutat ohne Gericht („Was haben Sie mit Thunfisch?“) sucht sie nicht und sagt: „Sagen Sie mir gern, welches Gericht Sie möchten.“ Was in einem Gericht ist, sagt sie nur, wenn das System es genannt hat.
- Ob eine Sekunde reicht, zeigt erst ein Testgespräch; der nächste Schritt wäre 0,8 (anderthalb Sekunden).

## Nachtrag 2026-12-17: Sprachmodell austauschbar statt fest gpt-4.1 (AP-234)

Entschieden von Sirat am 2026-12-17 (E31, E32). Ändert Punkt 1: Das Sprachmodell der Vorlage ist nicht mehr fest `gpt-4.1` (E9/E30).

- Das Modell kommt aus einer festen Liste erlaubter `cascading`-Text-Modelle in `packages/schemas` (`voice-retell-setup.ts`). Standard ist `gpt-6.1-terra`, geprüfter Rückweg bleibt `gpt-4.1` (Sirat: „Ja, mit Rückweg“).
- Das Modell bleibt eine Einstellung der ganzen Vorlage: nicht je Restaurant, nicht je Gespräch, nicht je Knoten. Kein Rückfall-Modell.
- Speech-to-Speech-Modelle bleiben ausgeschlossen — Grund wie bisher (Punkt 3): Hörhilfe-Listen je Knoten gibt es nur bei getrennter Spracherkennung, nicht bei Speech-to-Speech.
- Ein Wechsel des Standards heißt: Modell in die Liste, Testsatz im Studio, neue Vorlagen-Version (`TEMPLATE_VERSION`). Damit läuft der Abgleich bei allen Restaurants an (Punkt 1, Folgen).
- Eine Umstellung von Hand im Dashboard bleibt eine Abweichung, auch auf ein anderes Listenmodell. Die Gegenprobe (`readBack`/`checkLive`) vergleicht exakt mit dem gebauten Standard; die Prüflisten-Regel `model` prüft dagegen nur, ob die gebaute Einrichtung ein Listenmodell nutzt. Absichtlich unterschiedlich streng.
- **Beleg und bewusste Abkürzung (E32):** Modellvergleich vom 2026-12-17, je Fall ein Lauf (`retell-ai/ergebnisse/bestellung/20261217-135*-A-*.md`). `gpt-6.1-terra` war in 11 von 12 Fällen strikt grün, gleichwertig zu gpt-4.1, und ist laut Retell-Bench günstiger und fähiger. Eine Quote über drei Läufe fehlt; diese Abkürzung hat Sirat bewusst gewählt (Aussage nur „hat einmal geklappt“, L6). Das Restrisiko wird an echten Testanrufen beobachtet; der Rückweg ist `gpt-4.1`.
- Unser Code nutzt schon `model_config`, nicht die Felder, die Retell am 31.01.2027 abschaltet (`model_choice`, `model_temperature` u. a.).

## Nachtrag 2026-12-17: Notfall-Agent (V3c, AP-239)

Gilt mit der Entscheidung vor dem Abheben ([ADR 0067](0067-telefonweg-twilio-retell.md) §4a). Setzt Punkt 2 (Rolle `fallback`) und Punkt 4 (Prüfliste, `cold_transfer` mit `sip_refer`) um und ergänzt sie.

- **Eigene Vorlage und Prüfliste.** Der Notfall-Agent hat eine eigene Vorlage `buildFallbackSetup` (S16 → Durchstellen → S15) und eine eigene Prüfliste `checkFallbackSetup`, getrennt vom Bestell-Agenten. Grund: Die allgemeine Prüfregel `phone_number` in `template/check.ts` verbietet feste Nummern in der Vorlage; der Notfall-Agent **braucht** die zweite Nummer fest, weil bei Serverausfall keine Variable ankommt (E22).
- **Feste Nummer nur im Durchstell-Knoten.** Die zweite Nummer steht als feste E.164-Nummer ausschließlich im einen `cold_transfer`-Knoten (`sip_refer`). Die Prüfliste erlaubt eine feste Nummer nur dort und macht jede andere Stelle rot. Sie kann ein privates Handy sein und liegt dauerhaft bei Retell; die AVV-Frage dazu bleibt für den Anwalt offen (Q121).
- **Quelle der Nummer:** `tenants.transfer_phone` (AP-230, seit 2026-12-17 Pflicht, Q4). Ändert sich die Nummer, ändert sich der Fingerabdruck des Notfall-Agenten und der Abgleich zieht ihn nach; der Bestell-Agent bleibt unberührt.
- **Umfang des Notfall-Agenten:** Startknoten S16 wörtlich mit Restaurantname und Datenschutzhinweis ([FEST 14]), Unterbrechung 0, kein Flex Mode, strengste Speicherstufe, **keine Werkzeuge**, Höchstdauer 2 min (E30); Fehlschlag des Durchstellens → S15. Kein Server nötig.
- **`syncAgent` über beide Rollen.** Der Abgleich erzeugt und prüft Bestell- und Notfall-Agent; scheitert einer, scheitert der Abgleich, und das Ergebnis des anderen steht trotzdem dabei.
- **Je Rolle eigene Takte (2026-12-18).** Abgleich und Drift (K30) laufen je Rolle in einem eigenen Takt mit der Vorlagen-Version der Rolle; jeder bucht nur Stände seiner Rolle. So verdeckt ein Fehler, eine Drosselung oder ein aufgegebener Stand des einen Agenten nie den anderen. Kartenänderungen machen nur den Bestell-Agenten fällig, eine neue zweite Nummer nur den Notfall-Agenten.
- **Nie von selbst live.** Der Notfall-Agent wird nur per Befehl veröffentlicht; ein neuer Entwurf wird sofort gemeldet (`fallback_publish_pending`), danach täglich erinnert. Bis zum Befehl stellt er an die alte Nummer durch.
- Hebt der Notfall-Agent ab, ohne dass der Webhook ihn gewählt hat, meldet der Server `server.voice_webhook_fallback` ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md), Nachtrag 2026-12-17).

## Nachtrag 2026-12-22: Version 9 — Gerichte mit Sorte und Nummer (AP-248)

Gilt ab `TEMPLATE_VERSION = 9` (AP-248); der Notfall-Agent ändert sich nicht. Anlass: ein Testgespräch mit Version 8. Auf „nicht gefunden“ und die Rückfrage, welche Pizza es stattdessen sein soll, sagte die KI zu „Vesuvio“ ohne neuen Aufruf von `check_menu_item`, dass es das Gericht nicht gebe; mit der Sorte davor hätte der Server es gefunden. Die Server-Suche findet ein Gericht nun über seinen ganzen Namen oder seine Nummer, auch mit der Sorte davor oder dahinter, sonst über den Anfang des Namens ([FEST] Regeln 5, 9 unberührt). Geändert ist nur der Teil „Anweisungen an die KI“ (`TAKE_PROMPT`, `TOOL_TEXT.query`).

- Die KI prüft jeden Namen und jede Nummer, die der Gast nach einer Rückfrage oder nach „nicht gefunden“ neu oder anders nennt, wieder mit `check_menu_item`, auch wenn er einem früheren ähnelt.
- Die KI sagt nie von sich aus, dass es ein Gericht nicht gibt; das sagt nur der Server.
- `query` trägt Name oder Nummer, wie der Gast sie sagt, mit der Sorte, wenn er sie genannt hat, auch aus einem früheren Satz („Pizza“, dann „Vesuvio“ → „Pizza Vesuvio“); Größe, Menge, Extras und „ohne“ gehören in ihre eigenen Felder, nicht in `query`.
- Fragt der Server, welches Gericht gemeint ist, und nennt er Kandidaten (etwa ein gleicher Name in zwei Kategorien, „Meinen Sie Pizza Rustica oder Pasta Rustica?“), nimmt die KI die `item_id` des gewählten; nennt er keine (nur die Sorte hat viele Gerichte, Ausgang `kind_only` mit `ask_which_item`), geht wieder `query` hin.
- Führt die Karte einen Namen in zwei Kategorien, nennt der Server das Gericht dem Gast überall mit der Kategorie, auch in Bestätigung und Zusammenfassung: Sonst klänge das falsche der beiden wie das richtige. Bestellung und Bon tragen weiter Namen und Nummer der Karte.
- Als Sorte zählt nur das Wort der Kategorie selbst, in Einzahl oder Mehrzahl, auch in „Nudelgerichte“ oder „Pizzaspezialitäten“. „Pizza“ meint nie „Pizzabrötchen“.
- KI-Ansage, Datenschutz-Text, Zusammenfassung, Größenfrage, Kanten, Modell und Sprechpausen bleiben wie in Version 8. Der Fingerabdruck der Vorlage ändert sich; der Abgleich zieht alle Bestell-Agenten nach (Punkt 1, Folgen).

## Nachtrag 2026-12-23: Version 10 — die Namen der Karte in den Anweisungen (AP-249)

Gilt ab `TEMPLATE_VERSION = 10` (AP-249); der Notfall-Agent ändert sich nicht. Anlass: ein Testgespräch mit Version 9. Alltagssprache („einen grünen Salat", „die Partygröße", ein verhörter Buchstabe) führte zu „nicht gefunden" oder Stille. Sirat hat am 2026-12-23 freigegeben, der KI die **Namen** aller Gerichte und aller Größen in die Anweisungen zu geben — Namen ja, Zutaten nein. Konkretisiert Punkt 3 („Namen als Hörhilfe und, wo nötig, als Namen im Prompt").

- **Zu Punkt 3 (Namen im Prompt):** Die `AgentSpec` trägt neben `menu_names` (Hörhilfe, flach, ≤ 100 Boosted Keywords) zwei neue Namenslisten für die Anweisungen: `prompt_dish_names` (Gerichte, Kombis dürfen dazu) und `prompt_size_names` (Größen). `agentSpecOf` leitet sie aus den Arten (`kinds`) von `readMenuNames` ab, getrennt, sortiert, eindeutig. Extras und Wahlen bleiben draußen (Länge); ihre Erkennung trägt die Hörhilfe. **Nie** in den Anweisungen: Preise, Verfügbarkeit, Allergene, Beschreibungen, Zutaten, die Zuordnung Nummer → Gericht.
- **Ort:** im Knoten der Aufnahme (`take`), nicht im globalen Prompt. Begründung: Die Liste wird nur beim Aufnehmen gebraucht; im globalen Prompt verlängerte sie jede Anfrage an jedem Knoten (Ansage, Zusammenfassung, Anlegen, Lieferung), im Aufnahme-Knoten nur die Anfragen, die sie brauchen. Die Namen stehen als Daten, je Art eine Zeile mit festem Anfang (`RETELL_MENU_DISH_PREFIX`, `RETELL_MENU_SIZE_PREFIX`), und der Text sagt, dass es Daten sind und nur dem Verstehen dienen.
- **Obergrenze:** `RETELL_MENU_NAMES_PROMPT_MAX_CHARS` (4.000 Zeichen über beide Namenszeilen). Rund 200 erfundene Gerichte (~15 Zeichen plus Trennung) passen darunter, das sind grob 1.200 Token. **Preis dafür:** Retell rechnet über 4.000 Token je Anfrage anteilig mehr ab (Faktor = Token ÷ 4.000) und zählt Anweisungen, Funktionen, Gesprächsverlauf und Antworten der Funktionen mit. Mit einer großen Karte liegt die Aufnahme darüber, ohne Liste meist darunter oder knapp daran; wie viel das je Gespräch ausmacht, misst der Vergleich mit und ohne Liste (Q5). Passt eine Karte nicht hinein, **entfällt die Liste ganz** — nie halb, sonst hielte die KI fehlende Gerichte für nicht vorhanden; der Aufnahme-Prompt ist dann wie ohne Liste. Dass die Liste entfällt, melden `voice:measure-menu`, `voice:sync-agent` und der Takt (`menu_names_left_out` im Protokoll), damit es nicht still geschieht.
- **Fingerabdruck:** `prompt_dish_names` und `prompt_size_names` gehören zum vollen Fingerabdruck (`agentSpecFingerprint`), nicht zum Rahmen (`agentSpecFrameFingerprint`). Eine reine Umbenennung bleibt eine reine Namensänderung und darf ohne Befehl veröffentlicht werden.
- **Prüfliste:** neue Regel `menu_names` — die Namenszeilen stehen nur im Aufnahme-Knoten (nicht im globalen Prompt) und tragen keine geschweiften Klammern (ein `{{…}}` aus einem Namen ergäbe eine Retell-Variable, wie bei der Hörhilfe R14). Die Text-Regeln `price_in_text`, `phone_number` und `test_value` blenden die Namenszeilen aus: „0,33 l" oder „Pizza Nr. 12" ist ein Name, kein Preis und keine Rufnummer; ein echter Preis in einem festen Satz wird weiter rot.
- **Verhalten der KI:** Die Liste dient nur dem Verstehen; die KI liest sie nie vor und bietet nichts daraus von sich aus an. Meint der Gast erkennbar genau einen Namen (gebeugt oder mit Sorte davor), gibt sie ihn statt der Worte des Gastes als `query`, mit Sorte und Nummer davor, wenn er sie genannt hat. Klingt es nur ähnlich, fragt sie „Meinen Sie …?" und prüft erst nach dem Ja; nie still etwas Ähnliches, höchstens drei Kandidaten. Steht das Genannte nicht in der Liste, prüft sie es trotzdem; dass es etwas nicht gibt, sagt nur der Server. Größen ebenso. Dazu greifen die neuen Server-Antworten: `similar` (`ask_which_item`, 1–3 Kandidaten, immer eine Rückfrage), der Wechsel von stillem `retry_call` zu einer gesprochenen Rückfrage nach dem zweiten ungültigen Aufruf, und ab der dritten gleichen Rückfrage ein Ausweg-Satz (Gericht weglassen bzw. abholen).
- KI-Ansage, Datenschutz-Text, Zusammenfassung, Kanten, Modell und Sprechpausen bleiben wie in Version 9. Der Fingerabdruck der Vorlage ändert sich; der Abgleich zieht alle Bestell-Agenten nach (Punkt 1, Folgen).

## Nachtrag 2026-12-23: Version 11 — besser hören (AP-253)

Gilt ab `TEMPLATE_VERSION = 11` (AP-253); der Notfall-Agent ändert sich nicht. Anlass: Testgespräche mit Version 10. Die Spracherkennung schloss Sätze nach jeder kurzen Pause ab, sodass Bruchstücke ankamen, und verhörte Sorten und Gerichte. Sirat hat am 2026-12-23 die längere Pause beim bisherigen Anbieter freigegeben.

- **Pause der Spracherkennung.** An den Knoten `RETELL_PATIENT_RECOGNITION_NODE_IDS` (Ansage, Aufnahme, Lieferung, Rückfragen, auf die der Gast frei antwortet) setzt die Vorlage `stt_mode: custom` mit `endpointing_ms: 800` statt Retells 100. 800 ms überbrücken eine Pause im Satz und liegen unter der Sekunde, die die KI bei Aufnahme und Adresse ohnehin wartet (`listeningResponsiveness`). Wo ein Ja oder Nein genügt, bleibt der schnelle Standard.
- **Kein neuer Anbieter.** `provider: deepgram`, `model: nova-3` nennt das Retell-Dashboard beim Standard (`fast`) dieses Agenten als eingesetzte Erkennung („Provider Config“, abgelesen am 2026-12-23). Die Retell-Doku nennt den Anbieter des Standards nicht und behält sich vor, zwischen mehreren zu verteilen; die feste Wahl engt das ein. Fällt Deepgram aus, weicht Retell weiter auf einen anderen Anbieter aus, wie schon vorher (Q122). Damit ist der Satz aus dem Nachtrag 2026-12-17, die Spracherkennung bleibe beim Standard, nur in der Pause überholt. `accurate` und jeder andere Anbieter bleiben ausgeschlossen, solange Sirat keinen neuen Unterauftragsverarbeiter freigibt. Die Regel `turn_taking` der Prüfliste verlangt genau diese Werte an genau diesen Knoten; der Agent und jeder andere Knoten tragen keine. Auch die Gegenprobe (`readBack`, täglicher Drift) meldet jetzt eine von Hand umgestellte Spracherkennung, an beiden Agenten.
- **Hörhilfe (Punkt 3, Q5).** Passen alle Namen in die Liste (100), stehen sie wie bisher darin. Sonst stehen statt der ersten 100 Namen einzelne Wörter der ganzen Karte darin (`hearing-words.ts`): zuerst fremd geschriebene Wörter der Kategorien und Gerichte, die häufigen zuerst, dann die übrigen Kategorien, Extras, Gerichte. „Fremd“ entscheidet eine feste Schreibregel, kein LLM und kein Wörterbuch. Dieselbe Karte ergibt dieselben Wörter.
- **Kategorien in der Namensliste.** Der Gast sagt die Sorte fast immer mit. `readMenuNames` liefert deshalb auch die Namen der Kategorien mit mindestens einem Gericht, die `AgentSpec` trägt sie als `category_names`. Sie gehören zum vollen Fingerabdruck, nicht zum Rahmen, und stehen nicht in den Anweisungen.
- **Verhörte Sorte.** Passt sonst nichts, sucht der Server auch dann nach dem Namen, wenn das Wort davor oder dahinter nur so ähnlich wie eine Sorte klingt („Pisek Tuno“). Ausgang ist immer `similar`, und die Rückfrage nennt die Sorte („Meinen Sie Pizza Tonno?“); still übernommen wird nichts. Eigenschaften („vegane“, „glutenfreie“, „halal“) und Wörter der Karte gelten nie als verhörte Sorte.
- **Größe im Namen.** Schickt die KI „Tonno in klein“ als `query`, trennt der Server die Größe ab, wenn kein Gericht so heißt. Widersprechen sich Name und Feld `size`, fragt er.
- **Sätze des Servers.** Kein „Standard“ (Platzhalter bei nur einer Größe), „Die Lieferung ist kostenlos“ statt null Euro, bei unbekannter Straße ohne Postleitzahl die Frage nach ihr.
- **Ungeprüft bis zum ersten Abgleich:** ob Retell die Einstellung an den Knoten unverändert zurückgibt (sonst meldet die Gegenprobe eine Abweichung, und nichts wird veröffentlicht) und wie sich das Umschalten an den Knotengrenzen im Gespräch anhört. Rückweg: eine neue Version ohne die Einstellung.

## Nachtrag 2026-12-25: Feste Fassung je Anruf, Rückweg, strengere Gegenprobe (AP-283)

**Status: angenommen (Sirat, 2026-12-25).** Gebaut und an der Attrappe geprüft, nie am echten Retell. Vorlage und Prüfliste ändern sich nicht.

- **Feste Fassung.** Vor dem Abheben nennt der Server Agent **und** Version (`override_agent_version`): die zuletzt geprüfte und veröffentlichte, gebucht in `voice_agent_syncs.published_version`. Ein neuerer Entwurf oder ein abgebrochener Abgleich ändert daran nichts. Gilt für beide Rollen.
- **Ohne veröffentlichte Fassung** wird ein Agent nie genannt. Beim Bestell-Agenten nimmt der Notfall-Agent an; hat auch er keine oder fehlt ein Agent ganz, bleibt die Antwort leer (dann entscheidet die Nummer bei Retell). Alles wird gemeldet (`agent_unpublished`, `agent_missing`, bei einem unbekannten Agenten `server.voice_agent_unknown`; ADR 0060). Die Logzeile `voice.call_inbound` nennt die Version. Folge: Ein von Hand eingetragener Agent ohne Abgleich-Stand nimmt keine Bestellungen mehr an.
- **Was die Doku offen lässt.** Retell beschreibt das Feld für eingehende Anrufe, sagt aber nicht, welche Fassung ohne es gilt und was bei einer unbekannten Fassung geschieht. **Ein Testanruf klärt es:** beim Anbieter einen neueren Entwurf liegen lassen, anrufen, dann in der Anrufliste `agent_version` mit der Version vergleichen, die flovu nennt. Vor echten Gästen Pflicht.
- **Rückweg.** `voice_agent_publications` (Migration 0074) hält jede veröffentlichte Version des Bestell-Agenten fest. `pnpm voice:restore-agent --tenant <ID>` lässt sich die vorige von Retell als veröffentlicht bestätigen und bucht sie; der nächste Anruf bekommt sie. Bei Retell ändert sich nichts. Jeder weitere Aufruf geht noch eine Version zurück. Danach veröffentlicht kein Takt von selbst, und `voice:publish-agent` ersetzt sie nur mit `--replace-restored`: Sonst schaltete, wer nur den Notfall-Agenten veröffentlichen will, die zurückgenommene Fassung wieder live. Der Tageslauf prüft, ob Retell die wiederhergestellte Version noch als veröffentlicht führt, und erinnert nach ein bis zwei Tagen, dann täglich an sie (`restored_version_stale`).
- **Nur der Bestell-Agent.** Eine alte Fassung des Notfall-Agenten könnte an eine alte Durchstellnummer verbinden; dort gilt: Einstellung berichtigen, abgleichen, veröffentlichen. Seine Versionen werden auch nicht festgehalten: Ihr Fingerabdruck entsteht aus der Nummer, eine Historie davon wäre ein Personendatum ohne Löschweg.
- **Beim Zurückrollen des Servers** (ADR 0074): zuerst die KI-Annahme aus, dann der Rückweg, zehn Minuten warten, dann der Server. Eine ältere Vorlage passt womöglich nicht zum neueren Server (siehe Version 12). Server-Fassungen vor diesem Nachtrag nennen keine Version; dort schützt der Rückweg nicht.
- **Gegenprobe.** Als Abweichung gelten jetzt auch Handbuch-Texte, eigene Vorgaben für die Betonung, ein zweites Sprachmodell, eigene Aussprachen, Texte für Anruf-Filter, Beispielgespräche an Knoten, ein öffentlich geschalteter Agent und jeder Freitext (mehr als ein Wort) in einem Feld, das flovu nicht sendet und nicht kennt. Namen und Notizen fürs Dashboard zählen nicht, ebenso `begin_message`, das ein Sprachagent nicht kennt. **Ungeprüft:** ob Retell bei einem echten Agenten von sich aus einen solchen Text ausschreibt. Dann scheitert der Abgleich laut mit `verify_mismatch`, und das Feld gehört auf die Liste `WITHOUT_EFFECT`.

**Verworfen.** Nur dem Schalter „veröffentlicht“ bei Retell vertrauen: Er sagt nicht, was flovu geprüft hat. Den Rückweg bei Retell selbst gehen (alte Einrichtung neu schreiben und veröffentlichen): braucht den alten Code und gerade im Störfall zwei schreibende Aufrufe.

**Offen:** die Fassung auch an der Rufnummer selbst festhalten (für den Fall der leeren Antwort, AP-203).

## Nachtrag 2026-12-25: Version 12 — ohne stille Verluste (AP-284)

**Status: angenommen (Sirat, 2026-12-25).** Die neuen Sätze liest er vor dem Veröffentlichen gegen. Gilt ab `TEMPLATE_VERSION = 12`. Leitsatz: Was der Gast sagt, steht am Ende an der Bestellung, oder er hört, dass es nicht geht.

- **Sonderwunsch als Notiz.** `quote_order` nimmt `note` an. Der Kern führt das Feld schon bis auf den Bon; die Zusammenfassung liest es vor dem Ja vor. Berichtigt den Satz „Notizen nimmt die Vorlage nicht an“ (Version 3). Die Antwort auf Allergen-Fragen bleibt.
- **Allergie genannt.** Sie wird nie notiert (Gesundheitsangabe). Die KI sagt es ehrlich, einmal je Gespräch: Sie kann sie nicht an die Küche weitergeben (Sirat, 2026-12-25; Wortlaut prüft der Anwalt). Die Regel steht im globalen Prompt. Die Bedingungen der Kanten schließen ein Ja aus, das zugleich zum ersten Mal eine Allergie nennt, und führen zurück in die Aufnahme: Retell prüft die Kanten, bevor die KI spricht.
- **Wunschzeit** sagt die KI mit einem festen Satz ab und fragt, ob es auch so schnell wie möglich passt (neue Regel `desired_time_refused`). Annehmen ist AP-230 S7.
- **Große Bestellung in Teilen.** Ist die Aufzählung zu lang für einen Satz, liefert der Server sie in bis zu sechs Teilen (`summary_parts`), jeder mit eigenem festen Knoten und eigenem Ja; danach folgt die Zusammenfassung mit Artikelzahl und Summe. Kein Weg führt an einem Teil vorbei zum Anlegen (neue Regel `order_read_in_full`).
- **Ablehnung nach dem Ja** führt zurück zu `quote_order` statt ins Ende. Ein eigener Knoten sagt dabei zuerst, dass noch nichts bestellt ist (`RETELL_ORDER_REJECTED_TEXT`); das neue Angebot nennt dann den Grund, und der Rest lässt sich noch bestellen.
- **Enden je Lage** statt eines gemeinsamen: geschlossen, Mensch verlangt, Frage zu einer laufenden Bestellung, Beschwerde, nicht verstanden. Kein Satz verspricht eine Weitergabe oder einen Rückruf, die es nicht gibt, und jeder sagt, dass in diesem Gespräch nichts bestellt ist (neue Regel `way_out_honest`, die auch stumme Enden verbietet): Wer mitten in seiner Bestellung dorthin gerät, wartete sonst vergeblich.
- **Eine Sicherheitsliste.** Was für beide Agenten gilt (Ansage, Speicherung, Ereignisse, Testwerte, Rufnummern), steht einmal in `check-shared.ts`. Ein Punkt im Restaurantnamen verletzt keine Regel mehr; Rufnummern fallen auch mit Punkten auf, ein Datum in einem Namen nicht.
- KI-Ansage, Datenschutz-Text, Modell, Spracherkennung und Sprechpausen bleiben wie in Version 11. Auch die Vorlage des Notfall-Agenten ändert sich nicht, nur seine Prüfung.
- **Reihenfolge beim Ausliefern:** Server und Vorlage passen nur zusammen. Version 11 kennt weder `ask_phone` noch `summary_parts`: Am neuen Server bricht sie Lieferungen ohne übermittelte Nummer ab und nennt von großen Bestellungen nur die Artikelzahl. Darum KI aus, Server ausliefern, Version 12 veröffentlichen, KI an. Zurück ebenso bei ausgeschalteter KI: erst die ältere Agenten-Version veröffentlichen, dann den Server zurückstellen.

## Nachtrag 2026-12-26: Notfall-Agent, Fassung 2 (AP-289)

**Status:** angenommen (Sirat, 2026-12-26). Gebaut und an der Attrappe geprüft, nie am echten Retell. Gilt ab `FALLBACK_TEMPLATE_VERSION = 2`; der Bestell-Agent ändert sich nicht. Alle Sätze bleiben wörtlich.

- **Letzter Satz.** Das Ende trägt `speak_during_execution: true` wie die Enden des Bestell-Agenten. Ohne die Einstellung legt Retell laut Doku sofort auf, und der Gast hört S15 nicht. Neue Regel `end_speaks`: Jedes Ende spricht S15 als festen Text.
- **Keine leeren Angaben.** `tools`, `boosted_keywords`, `global_prompt` und `default_dynamic_variables` gehen nicht mehr leer mit. Die Felder sind laut Doku freiwillig; was Retell bei einem fehlenden zurückgibt, sagt sie nicht. Die Gegenprobe nimmt deshalb fehlend, `null` und leer an und meldet jeden Eintrag mit Inhalt, den flovu nicht gesendet hat.
- **Schon veröffentlichte Agenten der Fassung 1** nennt der Server weiter mit ihrer veröffentlichten Version: Sie laufen ohne den letzten Satz weiter, bis `pnpm voice:publish-agent` die neue Fassung live schaltet. Der Abgleich legt nach dem Ausliefern von selbst den neuen Entwurf an und meldet ihn (`fallback_publish_pending`); bleibt er liegen, erinnert `fallback_publish_pending_stale` nach ein bis zwei Tagen, dann täglich. Ein aufgegebener Abgleich (`failed`) braucht zuerst `pnpm voice:sync-agent`.
- **Ohne Antwort des Servers** gilt der Nachtrag 2026-12-25 unverändert (Fassung an der Rufnummer, AP-203).
- **Grenze.** Nach unserer Annahme ändert ein Abgleich nur gesendete Felder. Steht bei Retell in einem der vier Felder etwas von Hand Eingetragenes, scheitert er laut mit `verify_mismatch`, bis es dort entfernt ist; so lange geht auch eine neue zweite Nummer nicht live.

## Nachtrag 2026-12-28: Version 13 — Übergabe an einen Menschen (AP-221)

**Status: angenommen (Sirat, 2026-12-28).** Gebaut und an der Attrappe geprüft, nie am echten Retell. Gilt ab `TEMPLATE_VERSION = 13`. Ersetzt die „Enden je Lage“ und das Ende „nicht weitergekommen“ aus Version 12.

- **Ein Weg für alle Lagen.** Verlangt der Gast einen Menschen, fragt er nach einer aufgegebenen Bestellung, beschwert er sich, bleibt er unverstanden, will der Server übergeben (`hand_to_human`) oder scheitert ein Aufruf: Die KI sagt „Einen Moment bitte.“, legt mit `escalate_to_human` den Rückruf-Zettel an und stellt kalt an die zweite Nummer durch ([ADR 0074](0074-rueckruf-zettel-im-kern.md)). Zurück in die Bestellung führt nichts.
- **Rückruf nur, wenn er stimmt.** S29 („… ruft man Sie zurück“) hört der Gast nur bei offenem Zettel mit Rückrufnummer, sonst S30. Bleibt die Antwort des Servers aus, stellt die KI trotzdem durch, ohne Versprechen.
- **Nach dem Ja** hört der Gast zuerst, wie es um seine Bestellung steht: unklar, schon aufgenommen oder nichts bestellt. Dann folgt derselbe Weg.
- **Anbieten statt versprechen.** Der einzige freie Satz übers Verbinden ist die Frage „Soll ich Sie mit dem Restaurant verbinden?“. Ein Rabatt, eine Ausnahme oder ein Storno wird weiter erst abgelehnt.
- **Was die KI mitgibt:** Grund aus fester Liste ohne `allergy`, eine genannte Rufnummer, das bisher Aufgenommene in der Form von `quote_order`. Keine Notiz: Ein freies Feld könnte Gesundheitsangaben tragen.
- **Zweite Nummer** nur als `{{transfer_number}}` und nur als Ziel der beiden Durchstell-Knoten; der Server gibt sie je Anruf vor dem Abheben mit, sobald beim Restaurant Vorlage 13 oder neuer veröffentlicht ist ([ADR 0067](0067-telefonweg-twilio-retell.md)).
- **Neue Prüfregeln:** `handover_ticket_first`, `handover_callback_honest`, `handover_from_anywhere`, `handover_args_fixed`. Strenger: Jedes Ende spricht und keines ist von überall erreichbar (`way_out_honest`); „verbinden“ und „zurückrufen“ stehen nur in den festen Sätzen.
- **Gegen eine Endlos-Übergabe:** Nach der Übergabe sperrt Retell die globale Bedingung drei Knoten lang (`cool_down`). Ob das so wirkt, zeigt erst ein echter Anruf.
- **Allergie-Sätze** bleiben (Q120).
- **Ausrollen:** erst die drei Images, dann die Vorlage (ADR 0074 „Ausrollen“); live erst, wenn Q121, Q122 und Q125 geklärt sind.

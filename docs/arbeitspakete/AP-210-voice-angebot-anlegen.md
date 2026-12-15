# AP-210 · Anrufmanager KI V4: Zusammenfassung, Ja, Bestellung

- **Status:** in Arbeit
- **Angelegt:** 2026-12-08 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Scheibe V4 aus Epic AP-192; Sirat 2026-12-08: „weiter gehts mit der nächsten Scheibe“, Plan freigegeben: „Ja, alle sieben“
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-08 für V4.1–V4.4 und V4.6; V4.5a (lokal, S1–S8) angesagt am 2026-12-10; V4.5b-B0 (lokal, Befehle ins Programm-Image) angesagt am 2026-12-14; V4.5b ab B1 (Retell, Server, Web-Calls) je Schritt nur mit eigenem Ja
- **Phase:** V4.5a vorgeführt und bestätigt (Sirat 2026-12-10); V4.5b wartet auf eigenes Ja
- **Rang:** 2.9956 — Notwendigkeit: erster Stand für den Piloten (Web-Call-Bestellung mit „· KI“ und Bon) hängt an V3b und V4
- **Epic:** [AP-192](AP-192-anrufmanager-ki.md)
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** —

## Ziel

> Als Anrufer will ich meine Bestellung erst nach einer Zusammenfassung bestätigen, und als Annahme-Kraft will ich sie sofort sehen, damit nichts ohne mein Ja und nichts unbemerkt angelegt wird.

Die KI rechnet ein Angebot mit Nummer, liest die Zusammenfassung mit der Summe vom Server vor und legt erst nach dem Ja über `createOrder` an. Die Bestellung erscheint mit „· KI“ in der Annahme, der Bon kommt nach dem Quittieren.

**Vorführung** (je Teilscheibe): V4.1–V4.4 lokal mit selbst signierten Retell-Aufrufen und der Wegwerf-Datenbank (`pnpm demo`); V4.4 zeigt Angebot → Ja → Bestellung mit „· KI“ → Quittieren → Bon am Test-Drucker. V4.5 ist der echte Web-Call.

## Einordnung

- **Berührt:** Regel 3 (ein Eingang `createOrder`), Regel 5, Regel 8, Regel 9, Regel 10 · [STACK] [ADR 0040](../decisions/0040-quoteorder-eine-rechnung.md) Punkt 8 fällt (neues ADR „Angebot“) · Nachträge ADR 0024, 0060, 0068, 0069 · [OFFEN] Q85 (entschieden, siehe unten)
- **Studio:** Kern-Punkte K9, K10, K11, K12, K12a, K15, K16, K17, K32 (`retell-ai/flow/bestellung/funktionen.md` §6); E7, E24, E25, E29, E30
- **Nicht Teil dieses Pakets:** Rückruf-Zettel, Einwilligung, `address_ref` (V5) · Extras, „ohne“, Notizen (V8) · Ortsvorwahl (V9) · Aufräumen nach dem Anruf, Nachkontrolle (V11) · Kombis (V12) · Live-Meldung (AP-067, vor echten Anrufen) · Notdruck (AP-087 S5)

## Entscheidungen (Sirat 2026-12-08, „Ja, alle sieben“)

1. Q85: Die KI verlangt immer die volle Adresse; nennt der Gast nur einen bekannten Ort, übergibt sie an einen Menschen.
2. Fristen: Anlegen 6 s am Server (Retell 8 s, eine Wiederholung), Prüf-Funktionen 4 s; nach Fristablauf 503 statt Übergabe, der Endsatz behauptet nie „nicht angelegt“.
3. Ein Angebot gilt bis zum Anrufende, höchstens 10 min; die Summe wird beim Anlegen noch einmal geprüft.
4. Zahlweise vorerst nicht in der Zusammenfassung; als Einstellung je Restaurant in V4.6.
5. Testmarke je Agent: Ein Test-Restaurant mit eigenem Agenten, alles dort zählt als Test und nicht für die Provision.
6. Für den Durchstich reicht Neuladen von Hand; AP-067 kommt vor echten Anrufen.
7. Studio E7 (Angebots-Nummer kanalneutral im Kern) ist entschieden.

## Teilscheiben

| # | Story / Inhalt | Migration | Stand |
|---|---|---|---|
| V4.1 | `createOrder` prüft die vorgelesene Summe (`expected_total_cents`, Ergebnis `total_changed`), K11 Kern-Teil | nein | fertig (vorgeführt 2026-12-08) |
| V4.2 | Angebot mit Nummer im Kern (`order_quotes`, nur das jüngste je Anruf, Ablauf, Aufräum-Takt, Löschen am Gesprächsende; Weg a, Sirat 2026-12-08), K10, K11 | ja (0056) | fertig (vorgeführt 2026-12-09, gemergt) |
| V4.3 | `quote_order` legt das Angebot ab und liefert die Zusammenfassung (Name, volle Adresse, zugesagte Zeit), K9-Teil; Gesprächsende ruft `discardConversationQuotes` (Pflicht aus Weg a, vor jedem echten Anruf); setzt [AP-211](AP-211-log-haertung.md) voraus | nein | fertig (vorgeführt 2026-12-09, gemergt) |
| V4.4 | `create_order` nach dem Ja, Frist je Funktion, 503, Messvorgabe (`voice_calls.order_id`, Testmarke); dazu AP-087 S4-Rest (Bon nach Quittieren), K11, K12, K12a, K17 | ja (0058, 0059) | vorgeführt, bestätigt (Sirat 2026-12-10) |
| V4.5a | Vorlage v2 lokal: Grenzen je Werkzeug, Prüfregeln zur Bestellung, Kanten-Prüfstand, Bereinigung der KI-Angaben, `tenant:create --test`, Probe-Frist nur für Test-Restaurants | nein | vorgeführt, bestätigt (Sirat 2026-12-10) |
| V4.5b | Vorlage v4 bei Retell und echter Web-Call — **extern, kostet, eigenes Ja** | nein | — |
| V4.6 | Vor echten Gästen: Großbestellung, Annahme-Gerät erreichbar, Wunschzeit, Zahlweise, K15, K32, K9-Rest, K16 | ja | — |

## Abnahmekriterien

- [ ] Neues ADR 0070 „Angebot“ mit Nachtrag 0040; Nachträge 0060, 0068, 0069 mit V4.4/V4.5 (Nachtrag 0024 macht die WhatsApp-Arbeit)
- [x] V4.1–V4.4 je mit Tests zuerst, Prüfung ohne Vorwissen und Vorführung
- [x] Lokaler Durchstich: Angebot → Ja → Bestellung mit „· KI“ → Quittieren → Bon
- [x] Eine Wiederholung mit demselben Angebot legt nie eine zweite Bestellung an; ein abweichender Preis legt nichts an
- [ ] Kein Name, keine Adresse, keine Rufnummer in Log, Event-Log oder Fehlermeldung
- [ ] V4.5 und V4.6 erledigt oder mit Sirat als Folge-Paket vereinbart

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `fluvo-voice` | Zerlegung (erledigt 2026-12-08) |
| 2 | `architect` | ADR „Angebot“, Nachträge |
| 3 | `tdd-guide` + `fluvo-core-domain` | Tests zuerst je Teilscheibe |
| 4 | `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `database-reviewer`, `compliance-guard`, `voice-integrator` | Prüfung je nach Teilscheibe |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Arbeitszyklus

Je Teilscheibe; hier der Stand der laufenden.

- [x] 1 · Planen — Plan V4.5 liegt vor, **Sirat hat V4.5a freigegeben** am 2026-12-10 (E1–E4, E7)
- [x] 2 · Testen zuerst — V4.5a: Tests je Schritt zuerst rot (Grenzen, Prüfregeln, Vorlage v2 und Kanten-Prüfstand, Bereinigung, Testmarke, Frist)
- [x] 3 · Bauen — V4.5a S1–S8 grün (Vorführung: Gang durch Vorlage v2 in `demo:voice-agent`)
- [x] 4 · Prüfen — V4.5a: Prüfung ohne Vorwissen (Code, DB, Mandanten, Sicherheit, Compliance); Funde behoben, keine Blocker offen
- [x] 5 · Verifizieren — V4.5a: `pnpm check:throwaway` grün, vier Telefon-Vorführungen grün
- [x] 6 · Vorführen und Sichern — V4.5a: Gang durch Vorlage v2 im Prüfstand von Sirat bestätigt 2026-12-10; Doku nachgezogen (ADR 0068, 0070, Skill `fluvo-voice`, Code-Übersicht)

V4.1 bis V4.4 durchliefen alle sechs Phasen; Sirat hat die Vorführungen am 2026-12-08 (V4.1), 2026-12-09 (V4.2, V4.3) und 2026-12-10 (V4.4) bestätigt.

**Plan V4.3** (`planner` 2026-12-09; Sirat: „du hast meine Codeansage und Freigabe“, 2026-12-09, Empfehlungen E1–E8 übernommen):
1. Kern: `supersedeConversationQuotes` als eigener Befehl, Obergrenze je Gespräch (`quote_limit_reached`), `promised_minutes` aus derselben Regel wie die Vorschau
2. Schemas und Modul: `quote_order` nimmt Name und Adresse (ohne Rufnummer, Beträge, Kennungen), antwortet mit Angebotsnummer und Satz `summary` (Posten → Name bzw. Straße → Summe → Zeit); `ask_name`, `ask_street`; `summary` auf die Schwärz-Liste
3. Route: Gesprächskennung = `voice_calls.id` (Server, Zeile bei Bedarf angelegt und gesperrt), Rufnummer nur vom Server, Ablehnung mit feiner Antwort, belegte Sperre → Übergabe
4. `call_ended` verwirft die Angebote im selben `withTenant`; 55P03 → 503
5. Vorführung im Abschnitt Telefonbestellung von `pnpm demo` (Schritte l–s), Skill `fluvo-voice`, Code-Übersicht

Entscheidungen: E1 Kennung `voice_calls.id`, keine Migration · E2 Vorlage bei Retell erst mit V4.5 · E3 höchstens 10 gespeicherte Angebote je Gespräch (abgelaufene löscht der Aufräum-Takt, sie zählen dann nicht mehr; keine Migration) · E4 auch ungültige Argumente und `ask_*` machen ältere Angebote ungültig · E5 Zone ohne Lieferzeit: Satz ohne Zeit · E6 `lock_timeout` 350 ms je Wartestelle (fünf Wartestellen) (zusammen unter der Frist von 2 s), belegt → Übergabe mit 200; Gesprächsende eigene Frist 3 s, belegt → 503 (Retell wiederholt bis zu dreimal), gedrosselt an den Meldeweg · E7 Präfix `quote:` im Kern reservieren in V4.4 · E8 Rufnummer von der KI erst mit V5. Bleibt in V4.4: `create_order`, höchstens eine Bestellung je Anruf, `quoted_minutes` an der Bestellung, Bon nach Quittieren.

**Stand V4.3** (2026-12-09): 106 Tests zuerst rot; drei Prüfrunden (Code, Mandanten/DB, Sicherheit, Datenschutz), letzte ohne Blocker; behoben u. a. fremder Anruf → immer Übergabe, Namensregel aus dem Kern (`require_name_takeaway`), `day_closed` als Übergabe, Drossel je Restaurant, Gesprächsende 3 s, Vorführ-Abschnitt 48, „Lieferadresse …“ statt „in die …“. `pnpm check:throwaway` Exit 0 (15 686 Unit-, 6 018 DB-Tests), alle vier Telefon-Vorführungen grün. Offen für Sirat: Ausnahme zu Briefing §6 (Satz `summary` wiederholt Name und Straße, die der Anrufer gerade genannt hat) als Nachtrag ADR 0070 und Briefing-Satz; zwei Rechtsfragen (Kopie bei Retell, Retell als Unterauftragsverarbeiter) für die Hauptsitzung. Vor dem ersten echten Agenten muss V4.5 kommen: Vorlage v1 schickt keinen Namen.

**Offen aus der Prüfung V4.3** (nicht Teil von V4.4): Freitext im Meldungstext prüft nur der Hook (Grenze in ADR 0060 nennen); Objektschlüssel unterhalb der obersten Log-Ebene werden nur gekürzt.

**Plan V4.4** (`planner` 2026-12-09; Sirat 2026-12-10: Freigabe, Empfehlungen E1–E8 übernommen; V4.1–V4.3 als #304, #306, #307 gemergt): Nach dem Ja ruft die KI `create_order` nur mit `quote_id`; `createOrderFromQuote` → `createOrder` legt genau das Vorgelesene an (`voice`, nicht quittiert, „· KI“); nach dem Quittieren kommt der Bon. Schritte: S1 Migration (`orders.quoted_minutes`, `order_quotes.promised_minutes`, `voice_calls.order_id` mit Fremdschlüssel und eindeutigem Teilindex, Testmarke) · S2 Kern (Präfix `quote:` in `createOrder` gesperrt, vorgelesene Minuten an die Bestellung, `orderForQuote`) · S3 Druck auch auf `order.acknowledged` (AP-087 S4-Rest) · S4 Modul: `create_order` unter Sperre der Anruf-Zeile, Wiederholung liefert dieselbe Bestellung, zweite Bestellung je Anruf → `already_ordered`, Angebot erst nach geprüfter Zusammenfassung festschreiben · S5 Route: Frist je Funktion (Anlegen 6 s, danach 503), Gesprächsende mit kleinerer Frist · S6 Vorführung (Schritte t–z, Bon-Vorschau im Terminal) und Doku. Vorschläge: E1 Testmarke am Restaurant · E2 Preis geändert → sofort neues Angebot und neue Zusammenfassung, neues Ja · E3 keine Bestellnummer im Abschlusssatz · E4 Bon zeigt „ca. 35 Min (KI)“ bis jemand eine Zeit bestätigt · E5 nach Gesprächsende nur noch Wiederholung · E6 800 ms je Wartestelle beim Anlegen, 2 s beim Gesprächsende · E7 Ergebnis `no_order` beim Gesprächsende · E8 Vorlage v2 erst mit V4.5.

**Stand V4.4** (2026-12-10): Gebaut sind Migration 0058 und 0059, Kern, Druck beim Quittieren, Testmarke, `create_order` mit `requote`, Fristen, 503 und `no_order`, dazu die Meldearten. Die Einzelheiten stehen im Nachtrag 2026-12-10 zu [ADR 0070](../decisions/0070-angebot-mit-nummer.md).

- **Erst festschreiben nach geprüfter Antwort:** Das Siegel läuft in der Transaktion. Der Handler reicht die Antwortprüfung `checkAnswer` hinein; lehnt sie ab, rollt die Transaktion zurück. Bei `quote_order` macht der Server die älteren Angebote in derselben Transaktion ungültig, das neue liegt in einem Savepoint.
- **Sperren beim Einspielen von 0058** (unabhängig bestätigt): Mit `createOrder` gibt es keinen Deadlock. Mit den Sprach- und Lesewegen gab es Kreise. Behoben durch die Reihenfolge `voice_calls` → `order_quotes` → `orders` → `tenants` plus `SET LOCAL lock_timeout 500ms`; der Läufer wiederholt auch bei 40P01.
- **Funde, behoben:**
  - abgelehntes Siegel ließ das alte Angebot gültig → Ungültigmachen vor dem Savepoint;
  - 40P01 galt nicht als wiederholbar → wie 55P03;
  - unklarer Ausgang von `create_order` endete teils in der Übergabe → immer 503;
  - verlorenes Angebot am Gesprächsende und entfallener erster Bon ohne Drucker blieben stumm → `server.voice_quote_lost`, `server.print_first_bon_skipped`.
- **Bewusst hingenommen:** Eine ältere Mitarbeiter-App zeigt bis zu ca. 5 Minuten lang einen Fehler in der Bestell-Detailansicht, bis sie sich neu lädt. Vorbild ist `combo_groups` (AP-182).
- **Offen:**
  - **Bedingung für V4.5:** `create_order` mit 8 s und einer Wiederholung steht in Vorlage v2 (V4.5a S1); dass Retell nach 503 wiederholt, ist vor dem Livegang zu belegen (W6).
  - Sirats Entscheidung, ob die Annahme bei verlorenem Angebot einen Hinweis bekommt.
  - Die vorgelesene Zeit auch in der Annahme-App zeigen; bisher steht sie nur auf dem Bon.

**Plan V4.5** (`planner` 2026-12-10; V4.5a von Sirat freigegeben 2026-12-10 mit E1 ja, E2 beide Endsätze wie vorgeschlagen bis V5, E3 A, E4 A, E7 bestätigt; E5 und E6 offen bis V4.5b). Befund: Vorlage v1 passt nicht mehr zum Server (`quote_order` ohne Name und Straße, `quote_id`/`summary` nicht abgelegt), die Prüfliste kennt `create_order` nicht und erlaubt nur 4 s/0. Retell wiederholt laut Doku bei jedem Fehler (Netz, Timeout, 4xx, 5xx), wenn `max_retry` > 0; fachliche Antworten von `create_order` sind heute alle 200.
- **V4.5a (lokal, ohne Kosten):** S1 Grenzen je Werkzeug (`create_order` 8 s/1, sonst 4 s/0, Server-Frist + 1 s ≤ Retell-Frist) · S2 Test „fachlich immer 200, nur Wiederholen 503“ · S3 Prüfregeln `order_after_yes`, `order_args_fixed`, `order_outcome_honest` · S4 v2 Teil 1: `quote_order` mit Name und voller Adresse, `quote_id`/`quote_summary` ablegen · S5 v2 Teil 2: Knoten „Bestellung anlegen“ mit Wartesatz, Kanten erst `failure`, dann `next_step`; `TEMPLATE_VERSION = 2`; Kanten-Prüfstand im Test · S6 `tenant:create --test` · S7 (E3) Anlege-Frist per Umgebungsvariable · S8 Vorführung und Doku (Nachträge ADR 0068, 0070).
- **V4.5b (extern, eigenes Ja):** B1 Auslieferung auf app.flovu.de mit Migrationen 0056–0059 · B2 Retell-Schlüssel auf dem Server (trägt Sirat ein) · B3 Test-Restaurant mit Marke · B4 Agent bei Retell anlegen und veröffentlichen · B5 Web-Calls W1–W6 (glatt, Lieferung, Nein, Ändern, Preisänderung live, erzwungenes 503).
- **Entscheidungen E1–E7:** Code-Ansage V4.5a · zwei neue Endsätze („unklar“, „schon aufgenommen“) bis V5 · Beleg der Wiederholung (A: Frist per Variable + W6) · Testmarke (A: `tenant:create --test`) · Bon im Web-Call (Drucker oder ohne Bon) · gebündeltes Ja für V4.5b samt Guthaben · Ausnahme Briefing §6 (Name und Straße in der Zusammenfassung) bestätigen.
- **Risiken:** Stille beim Anlegen bis ~12 s plus Backoff; ob der globale Knoten „Mensch“ einen wartenden Funktionsknoten verlässt; Kanten-Prüfstand ist nicht Retell; Guthaben reicht ohne Aufladen nicht; Rechtsfragen zu Retell vor echten Gästen.

**Stand V4.5a** (2026-12-10): S1–S7 gebaut und geprüft; Unit- und DB-Tests der berührten Bereiche grün. S8 (Vorführung, Doku) in Arbeit.
- **S1:** Grenzen je Werkzeug: `create_order` 8 s und eine Wiederholung, Prüfungen 3–4 s ohne Wiederholung; die Fristen des Servers stehen in `@fluvo/schemas` (`VOICE_FUNCTION_DEADLINE_MS` 2000, `VOICE_CREATE_ORDER_DEADLINE_MS` 6000, Abstand 1000), `RETELL_FUNCTION_TIMEOUT_MS` entfällt.
- **S2:** Vertragstest „fachlich immer 200, nur Wiederholen 503“; hält das Verhalten aus V4.4 fest.
- **S3:** sieben Bestellregeln in `check-order.ts` (`order_after_yes`, `order_args_fixed`, `order_outcome_honest`, `order_sentences_after_order`, `order_variables_from_server`, `order_summary_after_quote`, `quote_variables_from_server`), feste Form statt Wortlisten; Prüfliste insgesamt 34 Regeln.
- **S4/S5 · Vorlage v2** (`TEMPLATE_VERSION = 2`): start → take → delivery → quote (`quote_order` mit Name und voller Adresse; Nummer und Zusammenfassung vom Server) → summary (nicht unterbrechbar) → nach dem Ja `create_order` nur mit `quote_id` → genau ein fester Endsatz („aufgenommen“, „unklar“, „schon aufgenommen“). Dazu `quote_ask` (Rückfrage mit dem Satz des Servers), `requote` nach Preisänderung, globaler Knoten „Mensch“; kein `get_customer_by_phone`. Kanten-Prüfstand im Test mit dem echten `handleFunctionCall`.
- **Bereinigung an der Grenze** (`withSpokenGapsDropped` in `handle-check-call.ts`): leere, nur aus Leerzeichen bestehende oder `null`-Felder gelten als nicht genannt; eine Adresse bei Abholung fällt weg; fehlt bei Lieferung die PLZ oder ist die Adresse `null`, fragt der Server nach der PLZ (`address_missing`); gelesen werden nur eigene Felder; sonst Ungültiges bleibt `invalid_arguments`.
- **S6:** `pnpm tenant:create --test` setzt `tenants.is_test` (Migration 0058); Bestellungen erben die Marke (`orders.is_test`). Gesetzt nur über die Wartung, `fluvo_app` darf sie nicht ändern.
- **S7:** `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS` (1–6000 ms) verkürzt die Anlege-Frist nur für Test-Restaurants. Die Marke liest der Kern über `tenantIsTest(tx)` in der Anlege-Transaktion nach der Sperrfrist; bei Lesefehler gilt der Standard. Startwarnung nur mit eingeschalteter Telefon-KI; `voice.order_unavailable` nennt `deadline_ms`. Zweck: Wiederholung nach 503 im Web-Call belegen (W6).
- **Prüfmaßstab:** Die Prüfliste fängt plausible Baufehler unseres Bauers ab, keine absichtlich bösartige Einrichtung; freie Sprache des Modells beurteilt sie nicht.
- **Offen für den Web-Call (V4.5b):**
  - Springt der globale Knoten „Mensch“ während des Anlegens an?
  - Spricht Retell bei Stille eine Erinnerung?
  - Stimmt die Reihenfolge der Kantenauswertung?
  - Wiederholt Retell nach 503 genau einmal?
  - Wirkt `const '{{quote_id}}'`?
  - Wirkt `interruption_sensitivity: 0`?
  - Füllt das Modell Name und Adresse?
  - Bleiben alte Werte bei fehlenden Feldern stehen?
  - Wie klingt die Zusammenfassung?
- **Offen für Sirat bzw. Anwalt:**
  - Reicht der Satz „unklar“ bis V5 im Verbraucherschutz (Bestätigung, Haftung bei abgelehnter Lieferung)?
  - Reicht „schon aufgenommen … keine Änderungen“ ohne Weg zum Storno?
  - `already_ordered` gilt auch für eine inzwischen stornierte Bestellung (selten).
  - `ok == false` führt zu „unklar“, auch wenn sicher nichts angelegt ist.
  - Text bzw. Bedingung des globalen Knotens „Mensch“ in v2 (Frage nach einer bestehenden Bestellung).
  - Name und Adresse ungefiltert in der Zusammenfassung (eigenes Paket?).
  - Gemerkte Adresse (`get_customer_by_phone`) in v2 weglassen?
  - Zusammenfassung nennt bei zu langem Text nur „2 Positionen“.
  - `day_closed` → „später noch einmal anrufen“.
  - Testmarke steht nicht im Ereignis-Log.
  - `pnpm onboard` kennt kein `--test`.
  - Rückfrage-Schleifen sind unbegrenzt (`quote_ask`, `invalid_arguments` → `take`).
  - Nach 503 beim Test-Restaurant entsteht die Bestellung meist trotzdem; die Logzeile `voice.check` steht dann mit einem Ergebnis, das der Anrufer nie hörte.
- **Nicht beauftragt, notiert:**
  - `quote_error`/`quote_say` ohne eigenen Schutz; `tool_type` am Knoten untypisiert.
  - `retell-ai/` nennt noch `RETELL_FUNCTION_TIMEOUT_MS`.
  - Die Fehlermeldung von `parseServerEnv` verweist auf `docs/betrieb-tablet-vorfuehrung.md`; dort fehlt `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS`.
  - `core-queries-tenant-bound` prüft Abfragen auf `tenants` nicht.

**Plan V4.5b, Stand 2026-12-14** (ersetzt B1–B5 und W1–W6 aus dem Plan vom 2026-12-10; **wartet auf Sirats Ja je Schritt**). Vorlage v4, Migrationen bis 0063.

Befunde beim Nachziehen:
- **F1 · Die Produktion ist älter als angenommen:** Das ausgelieferte Programm trägt die Kennung `61f22fb9` (2026-11-21, von außen gelesen). Es fehlen 14 Migrationen (0050–0063), nicht vier. Dazu kommt vor dem Ausliefern die Rolle `fluvo_operator` (`docs/entwicklung.md`, „Vor dem Einspielen dieser Fassung auf einen bereits laufenden Server“).
- **F2 · Agent vom Server aus nicht anlegbar:** `voice:sync-agent` und `voice:publish-agent` liegen nur im Betreiber-Image. Dessen Container hat nur das interne Netz `migrate` (kein Ausgang zu Retell) und bekommt weder `FLOVU_PUBLIC_HOST` noch den Verwaltungs-Schlüssel. Gelesen in `compose.yml` und `Dockerfile`, am Server nicht probiert. **Behoben in B0** (Code-Ansage Sirat 2026-12-14): beide Befehle liegen im Programm-Image, Aufruf per `exec app`; der Schlüssel liegt nur in `app.env` (ADR 0064 Nachtrag 2026-12-14).
- **F3 · Recht für die Anrufliste:** `/v3/list-calls` gehört bei Retell laut Doku zur Gruppe „History“. ADR 0068 gibt dem Verwaltungs-Schlüssel nur „Agent: Edit“. Dann scheitert `voice_call_audit` mit `unauthorized` und meldet sich alle 15 Minuten beim Wächter. **Entschieden (Sirat 2026-12-14):** zusätzlich „History: Read“, ADR 0068 Nachtrag 2026-12-14. Das Recht erlaubt auch das Lesen von Gesprächsverläufen; unsere Vorlage lässt Retell keine speichern.
- **F5 · Ohne Drucker meldet jede Quittierung:** Die neue Fassung schickt je quittierter Bestellung ohne aktiven Drucker einmal `server.print_first_bon_skipped` (`no_printer`) an den Wächter. Bei „ohne Bon“ (E5) kommen also Meldungen zu den Test-Bestellungen. Dasselbe gilt ab dem Ausliefern für jedes Restaurant ohne Drucker.
- **F6 · Kein sicheres Werkzeug für die Retell-Schlüssel:** `deploy/server/host/set-secret.sh` nimmt für `app.env` nur die Namen des Meldewegs an und lehnt `FLOVU_RETELL_API_KEYS`, `FLOVU_RETELL_SOURCE_IPS` und `FLOVU_RETELL_ADMIN_API_KEY` ab. Empfehlung: die drei Namen erlauben (dazu `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS` für W8), damit kein Schlüssel von Hand in die Datei oder auf die Befehlszeile kommt. Umgesetzt (Ansage Sirat 2026-12-14); Eingabe und Rückweg in `docs/entwicklung.md`, Schritt 11.
- **F4 · Probelauf fehlt im alten Plan:** ADR 0068 (Nachtrag 2026-12-04) verlangt einen echten Lauf im Retell-Test-Workspace, bevor der Schlüssel auf den Server kommt. Er steht jetzt als B1.

Vorab geprüft (am Code gelesen):
- **Kein Rückruf-Zettel möglich:** Vorlage v4 bietet `escalate_to_human` nicht an, ein Test vergleicht die angebotenen Namen genau. Der Server kennt die Funktion; niemand darf sie deshalb bei Retell von Hand eintragen.
- **Die zwei neuen Takte ändern bei Retell nichts:** `voice_drift` liest nur (GET), `voice_call_audit` fragt nur ab (POST, laut Doku lesend) und schreibt allein in unsere Datenbank. Der ältere Takt `voice_sync` schreibt Entwürfe, aber nur für Restaurants mit eingetragenem Agenten, und veröffentlicht nicht, solange `FLOVU_VOICE_AUTO_PUBLISH` aus ist.

| # | Schritt | Außen | Rückweg |
|---|---|---|---|
| B0 | Lokal: F2 beheben (Arbeitszyklus); Umbau 0050 → 0063 mit Wegwerf-Daten proben, dabei prüfen, ob die alte Fassung auf der neuen Datenbank läuft; erfundenes Test-Restaurant mit Extras, „ohne“ und Kombi vorbereiten | nichts | — |
| B1 | Probelauf im Retell-Test-Workspace vom eigenen Rechner: anlegen, abgleichen, veröffentlichen, zurücklesen; Schlüssel mit „History: Read“ gegen `/v3/list-calls` prüfen (nur Statuscode ausgeben) | Retell | Agent löschen |
| B2 | Ausliefern: Rolle anlegen, Aufstellung neu, alle drei Images gemeinsam, außerhalb der Öffnungszeit; danach Sicherung und Register-Takt gesund | Produktion | `rollback.sh`; die Datenbank bleibt umgebaut |
| B3 | Produktions-Workspace: zwei Schlüssel (Webhook-Schlüssel, Verwaltungs-Schlüssel); Sirat trägt sie samt `FLOVU_RETELL_SOURCE_IPS` in `app.env` ein | Retell, Produktion | Werte leeren, Programm neu starten |
| B4 | Test-Restaurant: `create-tenant --test`, dann Karte mit `onboard --tenant … --apply` (`onboard` kennt kein `--test`), Kombi im Inhaber-Bereich | Produktion | keiner in der App; bleibt als Test markiert |
| B5 | Agent anlegen, veröffentlichen, im Dashboard ansehen | Retell | `voice:revoke-agent`, Agent löschen |
| B6 | Web-Calls im Dashboard („Test Audio“), je mit erfundenem Namen und erfundener Adresse | Retell, Guthaben | Fenster schließen |

| Web-Call | Inhalt | Beantwortet |
|---|---|---|
| W1 | Abholung, ein Gericht, Ja | Füllt das Modell den Namen, wirkt `const`, kommt das Ende-Ereignis auch beim Test aus dem Dashboard, erscheint „· KI“; Klang der Zusammenfassung; Hineinreden bei `interruption_sensitivity: 0` |
| W2 | Lieferung mit voller Adresse | Füllt das Modell die Adresse, Reihenfolge der Kanten |
| W3 | Nein nach der Zusammenfassung; vorher 15 s schweigen | Erinnerung bei Stille; keine Bestellung |
| W4 | Nach der Zusammenfassung ändern | Bleiben alte Werte stehen |
| W5 | Preis ändern, während die Zusammenfassung läuft | `requote` mit neuem Ja |
| W6 | Extra und „ohne“, ein Extra unklar genannt; Frage nach einem Allergen | Rückfrage, Kennungen, feste Allergen-Sätze |
| W7 | Kombi: zwei Gerichte ohne das Angebot zu nennen, Hinweis annehmen; zweiter Lauf ablehnen | Kante in Worten am Extraktionsknoten |
| W8 | Zuletzt: Anlege-Frist 1 ms, dann bestellen und beim Warten „Ich will einen Menschen“ sagen; danach Frist leeren | Genau eine Wiederholung nach 503, nur eine Bestellung; springt „Mensch“ beim Warten an |

Bekannte Grenze für W1–W7: `check_menu_item` findet „die Margherita“ oder „eine Cola“ womöglich nicht (AP-220); Befund, kein Abbruch. W8 löst am Wächter absichtlich eine Meldung aus.

**Ergebnis B0, 2026-12-14** (alles lokal, Wegwerf-Datenbanken und erfundene Daten):
- **Umbau 0050 → 0063:** 14 Migrationen in rund 2 s; 50 Bestellungen und das Ereignis-Protokoll unverändert (Prüfsumme gleich). Ohne die Rolle `fluvo_operator` bricht der Umbau mit klarer Meldung ab und wendet nichts an.
- **Rückrollen:** Die Fassung `61f22fb9` startet auf der umgebauten Datenbank gesund, ihre ganze Vorführung läuft durch.
- **Befehle im Programm-Image:** Beide starten. Mit unechtem Schlüssel und ohne Netz bricht `--create` sauber ab und trägt keinen Agenten ein. Der echte Ruf zu Retell ist damit nicht geprüft (B1).
- **Test-Restaurant:** `create-tenant --test`, dann `onboard --stdin --tenant … --apply` läuft durch; die Testmarke bleibt gesetzt. Sieben Gerichte, Extras, Zutaten für „ohne“, zwei Wahlgruppen, zwei Lieferzonen. Die Kombi legt Sirat in B4 im Inhaber-Bereich an. Die Dateien liegen außerhalb des Repos.
- **Geprüft:** `check:image` für `app` und `ops` sowie `check:deploy` (ausliefern, gescheiterte Fassung, zurückrollen) grün; `code-reviewer` und `security-reviewer` ohne Blocker.
- **Nicht grün: `pnpm check:throwaway`.** Drei ganze Läufe, jedes Mal genau ein DB-Test rot (zweimal `print-watch-pass`, einmal `voice-retell-escalation`), alles andere grün.
- **Befund Tests:** Zwei DB-Tests hängen unter Last an Zeitfristen: `voice-retell-escalation.db.test.ts` („a locked call, an unknown agent and a passed deadline“, Frist 20 ms gilt auch für den Fall „unknown_agent“) und `print-watch-pass.db.test.ts` („by default looks at every restaurant“, 20 s). Einzeln viermal grün. Empfehlung: eigene App ohne kurze Frist für „unknown_agent“.

**Stand B1, 2026-12-14** (freigegeben von Sirat, Retell-Test-Workspace, erfundenes Restaurant):
- **Rechte bestätigt:** Mit „Agent: Edit“ legt Retell Ablauf und Agent an (201), mit „History: Read“ antwortet die Anrufliste (200). Mit „Agent: Read“ lehnt Retell das Anlegen ab (403).
- **F7 · Gegenprobe scheitert an leeren Listen:** Nach dem Anlegen meldet `readBack` `verify_mismatch`, der Stand bleibt `pending`. Der Vergleich aller Felder ergab genau zwei Abweichungen: `parameters.required` von `check_menu_item` und `validate_address`; gesendet `[]`, Retell lässt das leere Feld weg. Alles andere, auch Modell, Stimme, Sprache, Speicher-Einstellung und Webhook, kommt gleich zurück. Inhaltlich harmlos, aber es blockiert Abgleich und Veröffentlichen. Behoben (Ansage Sirat 2026-12-14): Nur bei `required` gilt „leer gesendet“ und „fehlt“ als gleich; keine neue Vorlagen-Version. Mit den echten Antworten aus B1 besteht die Gegenprobe.
- **B1 bestanden** (zweiter Lauf mit der Reparatur): anlegen, Gegenprobe, Abgleich ohne Änderung, veröffentlichen, Abgleich danach: Stand `synced`, kein Fehler. Auch ein Restaurant ohne Karte besteht die Gegenprobe.
- **F8 · Absturz von Node beim Beenden, nur unter Windows gesehen:** Nach der Ablehnung (403) endete der Befehl mit einem Absturz-Code, die Meldung stand schon da. Im zweiten Lauf (Verbindungen je Ruf geschlossen) trat er nicht auf. Auf dem Linux-Server nicht geprüft; dort zählt die Meldung, nicht nur der Exit-Code.
- **Noch nicht geprüft:** Kartenänderung nach dem Veröffentlichen, also ob Retell dem neuen Entwurf eine eigene Ablauf-Version gibt. Falls nicht, schreibt der Abgleich nichts (`live_flow_shared`).

E5 entschieden (Sirat 2026-12-14): Test-Bestellungen ohne Bon.

**Vorbereitung B2, 2026-12-14:** Umbau-Probe mit Migration 0064 wiederholt (0050 → 0064, 15 Migrationen, Daten und Ereignis-Protokoll gleich); `61f22fb9` läuft auch auf dieser Datenbank gesund, ihre Vorführung geht durch. Netze und Türsteher sind seit `61f22fb9` unverändert. Die Aufstellung des Dienstes `db` ist geändert (neue Einbindung, neue Umgebung): Beim Ausliefern wird die Datenbank kurz neu gestartet, deshalb außerhalb der Öffnungszeit.

**Ergebnis B2, 2026-12-15** (von Sirat ausgeführt, außerhalb der Öffnungszeit): Stand `7a3dbc4f` läuft auf app.flovu.de, 15 Migrationen angewandt, die Rolle `fluvo_operator` hat die erwarteten Eigenschaften. Von außen geprüft: Lebenszeichen, Umleitung auf https, Zertifikat, Datenbank-Port zu, Retell-Eingänge antworten 404 (KI aus). Sicherung samt Probe mit der umgebauten Datenbank gelungen.

**Ergebnis B3, 2026-12-15:** eigener Produktions-Bereich bei Retell. Den Webhook-Schlüssel legt Retell mit dem Bereich selbst an; laut Sirat ohne Rechte, der Verwaltungs-Schlüssel mit „Agent: Edit“ und „History: Read“. Eingetragen mit `set-secret.sh`, Programm neu erstellt und gesund. Protokoll: Eingänge und Abgleich an; fremde Quellen bekommen 403. Ungeprüft: ob der Webhook-Schlüssel ohne Rechte unterschreibt (zeigt der erste Web-Call) und ob der Verwaltungs-Schlüssel anlegen darf (B5).

**Ergebnis B4, 2026-12-15:** Test-Restaurant mit Testmarke angelegt, erfundene Karte eingespielt (7 Gerichte, 12 Extras, 2 Wahlgruppen, 2 Lieferzonen, 7 offene Tage), Einladung eingelöst. Kombi aus Pizza und Cola im Inhaber-Bereich angelegt und eingeschaltet.

**Ergebnis B5, 2026-12-15:** Agent bei Retell als Entwurf angelegt, Abgleich-Stand `synced`. Der erste Versuch endete mit 403, weil der Verwaltungs-Schlüssel entgegen dem Vermerk zu B3 auf „Agent: Read“ stand; es wurde nichts eingetragen. Mit „Agent: Edit“ ging es ohne Eingriff am Server. Danach mit Sirats Ja veröffentlicht (Version 0, ohne Telefonnummer).

**W1, 2026-12-15 (Abholung, ein Gericht): Bestellung angelegt**, Gespräch etwa 2 Minuten. Aus dem Verlauf im Dashboard und Sirats Eindruck:

- Belegt: Der Webhook-Schlüssel ohne Rechte unterschreibt. Das Modell füllt Gericht, Größe und Namen. `const` wirkt (`create_order` mit der Nummer des Angebots). Abschluss S9 mit Zeit.
- **F-W1a, Größe doppelt erfragt:** Der Gast nannte „zweiunddreißig Zentimeter“ sofort, der Server fragte trotzdem nach. Der Größenvergleich kennt keine Zahlwörter und kein ausgeschriebenes „Zentimeter“. Ob das Modell die Größe so oder gar nicht mitgab, ist offen.
- **F-W1b, Angebot dreimal angelegt:** Der erste Versuch lief ohne Namen (erwartet, kostet aber eine Runde). Der zweite führte zurück in die Aufnahme; diesen Weg ohne Server-Satz gibt es nur bei `invalid_arguments`. Welches Argument falsch war, ist offen. Folge: zweites „Darf es sonst noch etwas sein?“ und rund 30 Sekunden mehr.
- **F-W1c, Wartesatz stört (Sirat):** „Einen Moment, ich prüfe das kurz.“ kam dreimal, obwohl der Server in etwa einer Sekunde antwortet.
- **F-W1d, „zu lange“ (Sirat):** Die Werkzeuge antworten laut Verlauf in höchstens etwa einer Sekunde; die Länge kommt vor allem aus den überzähligen Runden (F-W1a, F-W1b).
- **Server-Protokoll zu W1:** Antworten in 13 bis 38 ms; erste Artikelprüfung `size_unknown`, zweites Angebot `invalid_arguments`. Das Gesprächsende kam an (130 s, `ordered`, mit der Bestellung verknüpft), die Bestellung stand am Bildschirm. Retell speichert wie gewollt keinen Gesprächstext.
- **Folge:** F-W1a bis F-W1d in [AP-232](AP-232-voice-gespraech-fluessiger.md) bearbeitet.
- Nicht geprüft: Hineinreden in die Zusammenfassung (das „Moment“ fiel in die Aufnahme).

## Braucht von Sirat

- Für V4.6: Schwelle der Großbestellung, Vorlauf der Vorbestellung, ab wann das Annahme-Gerät als nicht erreichbar gilt (angefragt 2026-12-08)
- Q118 (an den Anwalt): Rechtsgrundlage und Auskunft/Löschung für die kurzlebige Kopie `order_quotes`; ändert den Bau nicht
- Für V4.5: Ja zu Schlüsseln auf dem Server, Agent bei Retell, Web-Call und Guthaben; wo der Test-Drucker steht
- Hinweis in der Annahme, wenn ein Anruf mit gültigem Angebot ohne Bestellung endet: ja oder nein

## Ergebnis

- V4.1 (2026-12-08): `createOrder` nimmt `expected_total_cents`; bei Abweichung `total_changed` mit neuer Summe, nichts geschrieben, keine Nummer verbraucht. Die Route der Annahme von Hand lehnt das Feld ab (400).

# AP-210 · Anrufmanager KI V4: Zusammenfassung, Ja, Bestellung

- **Status:** in Arbeit
- **Angelegt:** 2026-12-08 · **Zuletzt geändert:** 2026-12-10
- **Herkunft:** Scheibe V4 aus Epic AP-192; Sirat 2026-12-08: „weiter gehts mit der nächsten Scheibe“, Plan freigegeben: „Ja, alle sieben“
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-08 für V4.1–V4.4 und V4.6; V4.5a (lokal, S1–S8) angesagt am 2026-12-10; V4.5b (Server, Retell, Web-Calls) nur mit eigenem Ja
- **Phase:** Testen zuerst (V4.5a); V4.4 vorgeführt und bestätigt (Sirat 2026-12-10)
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
| V4.5 | Vorlage v2 bei Retell und echter Web-Call — **extern, kostet, eigenes Ja** | nein | — |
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

- [x] 1 · Planen — Plan V4.4 liegt vor, **Sirat hat freigegeben** am 2026-12-10
- [x] 2 · Testen zuerst — V4.4: Tests je Runde zuerst rot (Migration, Kern, Druck, Testmarke; `create_order`, `requote`, Fristen, `no_order`; Siegel)
- [x] 3 · Bauen — V4.4 grün, `pnpm check:throwaway` und vier Telefon-Vorführungen grün
- [x] 4 · Prüfen — V4.4: Prüfung ohne Vorwissen (Code, DB, Mandanten, Sicherheit, Compliance, stille Fehler) und unabhängige Sperrprüfung zu 0058; Funde behoben, keine Blocker offen (siehe Stand V4.4)
- [x] 5 · Verifizieren — V4.4: `pnpm check:throwaway` grün nach den Nachbesserungen
- [x] 6 · Vorführen und Sichern — V4.4: Vorführung (Schritte t–z, Bon-Vorschau im Terminal) von Sirat bestätigt 2026-12-10; Doku nachgezogen (ADR 0060, 0069, 0070, Skill `fluvo-voice`, Datenwörterbuch, ER-Modell)

V4.1 bis V4.3 durchliefen alle sechs Phasen; Sirat hat die Vorführungen am 2026-12-08 (V4.1) und 2026-12-09 (V4.2, V4.3) bestätigt.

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
  - **Bedingung für V4.5:** Vorlage v2 gibt `create_order` 8 s und eine Wiederholung; heute haben alle Werkzeuge 4 s und 0 Wiederholungen. Sonst kann eine Bestellung doppelt entstehen. Dass Retell nach 503 wiederholt, ist vor dem Livegang zu belegen.
  - Sirats Entscheidung, ob die Annahme bei verlorenem Angebot einen Hinweis bekommt.
  - Die vorgelesene Zeit auch in der Annahme-App zeigen; bisher steht sie nur auf dem Bon.

**Plan V4.5** (`planner` 2026-12-10; V4.5a von Sirat freigegeben 2026-12-10 mit E1 ja, E2 beide Endsätze wie vorgeschlagen bis V5, E3 A, E4 A, E7 bestätigt; E5 und E6 offen bis V4.5b). Befund: Vorlage v1 passt nicht mehr zum Server (`quote_order` ohne Name und Straße, `quote_id`/`summary` nicht abgelegt), die Prüfliste kennt `create_order` nicht und erlaubt nur 4 s/0. Retell wiederholt laut Doku bei jedem Fehler (Netz, Timeout, 4xx, 5xx), wenn `max_retry` > 0; fachliche Antworten von `create_order` sind heute alle 200.
- **V4.5a (lokal, ohne Kosten):** S1 Grenzen je Werkzeug (`create_order` 8 s/1, sonst 4 s/0, Server-Frist + 1 s ≤ Retell-Frist) · S2 Test „fachlich immer 200, nur Wiederholen 503“ · S3 Prüfregeln `order_after_yes`, `order_args_fixed`, `order_outcome_honest` · S4 v2 Teil 1: `quote_order` mit Name und voller Adresse, `quote_id`/`quote_summary` ablegen · S5 v2 Teil 2: Knoten „Bestellung anlegen“ mit Wartesatz, Kanten erst `failure`, dann `next_step`; `TEMPLATE_VERSION = 2`; Kanten-Prüfstand im Test · S6 `tenant:create --test` · S7 (E3) Anlege-Frist per Umgebungsvariable · S8 Vorführung und Doku (Nachträge ADR 0068, 0070).
- **V4.5b (extern, eigenes Ja):** B1 Auslieferung auf app.flovu.de mit Migrationen 0056–0059 · B2 Retell-Schlüssel auf dem Server (trägt Sirat ein) · B3 Test-Restaurant mit Marke · B4 Agent bei Retell anlegen und veröffentlichen · B5 Web-Calls W1–W6 (glatt, Lieferung, Nein, Ändern, Preisänderung live, erzwungenes 503).
- **Entscheidungen E1–E7:** Code-Ansage V4.5a · zwei neue Endsätze („unklar“, „schon aufgenommen“) bis V5 · Beleg der Wiederholung (A: Frist per Variable + W6) · Testmarke (A: `tenant:create --test`) · Bon im Web-Call (Drucker oder ohne Bon) · gebündeltes Ja für V4.5b samt Guthaben · Ausnahme Briefing §6 (Name und Straße in der Zusammenfassung) bestätigen.
- **Risiken:** Stille beim Anlegen bis ~12 s plus Backoff; ob der globale Knoten „Mensch“ einen wartenden Funktionsknoten verlässt; Kanten-Prüfstand ist nicht Retell; Guthaben reicht ohne Aufladen nicht; Rechtsfragen zu Retell vor echten Gästen.

## Braucht von Sirat

- Für V4.6: Schwelle der Großbestellung, Vorlauf der Vorbestellung, ab wann das Annahme-Gerät als nicht erreichbar gilt (angefragt 2026-12-08)
- Q118 (an den Anwalt): Rechtsgrundlage und Auskunft/Löschung für die kurzlebige Kopie `order_quotes`; ändert den Bau nicht
- Für V4.5: Ja zu Schlüsseln auf dem Server, Agent bei Retell, Web-Call und Guthaben; wo der Test-Drucker steht
- Hinweis in der Annahme, wenn ein Anruf mit gültigem Angebot ohne Bestellung endet: ja oder nein

## Ergebnis

- V4.1 (2026-12-08): `createOrder` nimmt `expected_total_cents`; bei Abweichung `total_changed` mit neuer Summe, nichts geschrieben, keine Nummer verbraucht. Die Route der Annahme von Hand lehnt das Feld ab (400).

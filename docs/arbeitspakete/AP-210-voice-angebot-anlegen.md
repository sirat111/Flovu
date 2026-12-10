# AP-210 · Anrufmanager KI V4: Zusammenfassung, Ja, Bestellung

- **Status:** in Arbeit
- **Angelegt:** 2026-12-08 · **Zuletzt geändert:** 2026-12-09
- **Herkunft:** Scheibe V4 aus Epic AP-192; Sirat 2026-12-08: „weiter gehts mit der nächsten Scheibe“, Plan freigegeben: „Ja, alle sieben“
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-08 für V4.1–V4.4 und V4.6; V4.5 berührt Retell und kostet, nur mit eigenem Ja
- **Phase:** Planen (V4.4, wartet auf Sirats Freigabe; V4.3 in PR #307)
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
| V4.2 | Angebot mit Nummer im Kern (`order_quotes`, nur das jüngste je Anruf, Ablauf, Aufräum-Takt, Löschen am Gesprächsende; Weg a, Sirat 2026-12-08), K10, K11 | ja (0055; PR #302 belegt 0055 ebenfalls — wer später merged, nummeriert neu) | fertig (vorgeführt 2026-12-09), nicht committet |
| V4.3 | `quote_order` legt das Angebot ab und liefert die Zusammenfassung (Name, volle Adresse, zugesagte Zeit), K9-Teil; Gesprächsende ruft `discardConversationQuotes` (Pflicht aus Weg a, vor jedem echten Anruf); setzt [AP-211](AP-211-log-haertung.md) voraus | nein | — |
| V4.4 | `create_order` nach dem Ja, Frist je Funktion, 503, Messvorgabe (`voice_calls.order_id`, Testmarke); dazu AP-087 S4-Rest (Bon nach Quittieren; erst nach dem Merge von PR #297, Sirat 2026-12-08), K11, K12, K12a, K17 | ja | — |
| V4.5 | Vorlage v2 bei Retell und echter Web-Call — **extern, kostet, eigenes Ja** | nein | — |
| V4.6 | Vor echten Gästen: Großbestellung, Annahme-Gerät erreichbar, Wunschzeit, Zahlweise, K15, K32, K9-Rest, K16 | ja | — |

## Abnahmekriterien

- [ ] Neues ADR 0070 „Angebot“ mit Nachtrag 0040; Nachträge 0060, 0068, 0069 mit V4.4/V4.5 (Nachtrag 0024 macht die WhatsApp-Arbeit)
- [ ] V4.1–V4.4 je mit Tests zuerst, Prüfung ohne Vorwissen und Vorführung
- [ ] Lokaler Durchstich: Angebot → Ja → Bestellung mit „· KI“ → Quittieren → Bon
- [ ] Eine Wiederholung mit demselben Angebot legt nie eine zweite Bestellung an; ein abweichender Preis legt nichts an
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

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-08
- [x] 2 · Testen zuerst — V4.2: 187 Fälle in Schema, DB, Kern und Server; 166 rot (Tabelle, Schemas, Befehle, Option fehlen), 20 übersprungen wegen `beforeAll`, 1 grüne Gegenprobe
- [x] 3 · Bauen — V4.2 grün, `pnpm check:throwaway` grün; Rechnung vor dem Schreiben als `priceOrderDraft` gemeinsam für `createOrder` und `saveOrderQuote`
- [ ] 4 · Prüfen — erste Runde: fünf Prüfer; Blocker: Entwurf konnte „quittiert“ mitbringen; Sollte: Gleichzeitigkeit je Gespräch, Präfix `quote:` frei, Takt still ohne Restaurants, Migration (`;;`, Höchstfrist, kein Zurücksetzen); zurück nach 2; 34 neue Fälle, 27 rot aus fachlichem Grund; nachgebaut (Sperre je Gespräch, `acknowledged` raus, Präfix `quote:` gesperrt, Migration ergänzt), `pnpm check:throwaway` grün; zweite Prüfrunde (vier Prüfer): Blocker Groß-/Kleinschreibung der Angebotsnummer ergibt zweite Bestellung; Sollte: Log-Schwärzung lückenhaft, Löschen am Gesprächsende ohne Sperre, fehlerhafter Entwurf lässt altes Angebot gültig, Uhr rückwärts; zurück nach 2; 25 Fälle rot, Anforderung geändert: auch `invalid_input` löst ältere Angebote ab; nachgebaut (Kleinschreibung, pino-Schwärzung statt eigener Rekursion, Sperre beim Verwerfen, `greatest`), `pnpm check:throwaway` grün; dritte Prüfrunde (Code, Sicherheit): keine Blocker; Sollte: `draft` ab Ebene 6 ungeschwärzt im Log → Platzhalter ab Ebene 6; nachgebaut als redact-Pfad `*.*.*.*.*.*`; Prüfung: 2 Blocker (Logger wirft bei Buffer/URL/Response, Zyklen blähen auf), dazu vorbestehende Lücken (Feldnamen nur bis Ebene 2, `err.message` als Meldungstext, Fehler unter anderem Schlüssel) → Sirat 2026-12-08 „Eigenes Paket“: Logger zurück auf `main` plus `draft`/`*.draft`, Härtung in [AP-211](AP-211-log-haertung.md) vor V4.3
- [ ] 5 · Verifizieren — AP-211 + V4.3 (2026-12-09): `pnpm check:throwaway` Exit 0 (15 686 Unit-, 6 018 DB-Tests), `security-reviewer` ohne Blocker, `pnpm audit --prod` 3 vorbestehende Funde (glob, minimatch; keine neue Abhängigkeit), vier Telefon-Vorführungen grün; V4.2: `pnpm check:throwaway` grün (Exit 0; 14 683 Unit-, 5 952 DB-Tests), `pnpm demo:voice-order:throwaway` grün (Schritte a–k), Logger = `main` plus `draft`; Doku Weg a nachgezogen (ADR 0066 §8, Datenwörterbuch, ADR 0060, Skill fluvo-compliance, ADR 0070)
- [ ] 6 · Vorführen und Sichern — V4.2: Sirat hat die Vorführung bestätigt am 2026-12-09 (Schritte f–k); Doku Weg a und Code-Übersicht nachgezogen; V4.3: Sirat hat die Vorführung bestätigt am 2026-12-09 (Schritte l–s, Abweichung E3 „10 gespeicherte Angebote“ und E6 „350 ms“ inbegriffen); Code-Übersicht nachgezogen

V4.1 durchlief alle sechs Phasen: 54 Tests zuerst rot, drei Prüfer ohne Blocker, `pnpm check:throwaway` zweimal grün, Vorführung von Sirat bestätigt am 2026-12-08.

**Mitnehmen in V4.3/V4.4** (Prüfung V4.2): Gesprächskennung erzeugt der Server, nie aus Argumenten der KI oder der Retell-Call-ID; Sperr-Zeitüberschreitung (55P03) beim Ablegen und Anlegen als 503, nicht 500; „höchstens eine Bestellung je Anruf“ unter derselben Gesprächssperre prüfen (Kern-Unterstützung nötig, `lockConversation` ist heute privat); Obergrenze bzw. Rate-Limit für Angebote je Gespräch; Präfix `quote:` auch an künftigen Routen (Website, WhatsApp) sperren oder im Kern reservieren.

**Plan V4.3** (`planner` 2026-12-09; Sirat: „du hast meine Codeansage und Freigabe“, 2026-12-09, Empfehlungen E1–E8 übernommen):
1. Kern: `supersedeConversationQuotes` als eigener Befehl, Obergrenze je Gespräch (`quote_limit_reached`), `promised_minutes` aus derselben Regel wie die Vorschau
2. Schemas und Modul: `quote_order` nimmt Name und Adresse (ohne Rufnummer, Beträge, Kennungen), antwortet mit Angebotsnummer und Satz `summary` (Posten → Name bzw. Straße → Summe → Zeit); `ask_name`, `ask_street`; `summary` auf die Schwärz-Liste
3. Route: Gesprächskennung = `voice_calls.id` (Server, Zeile bei Bedarf angelegt und gesperrt), Rufnummer nur vom Server, Ablehnung mit feiner Antwort, belegte Sperre → Übergabe
4. `call_ended` verwirft die Angebote im selben `withTenant`; 55P03 → 503
5. Vorführung im Abschnitt Telefonbestellung von `pnpm demo` (Schritte l–s), Skill `fluvo-voice`, Code-Übersicht

Entscheidungen: E1 Kennung `voice_calls.id`, keine Migration · E2 Vorlage bei Retell erst mit V4.5 · E3 höchstens 10 gespeicherte Angebote je Gespräch (abgelaufene löscht der Aufräum-Takt, sie zählen dann nicht mehr; keine Migration) · E4 auch ungültige Argumente und `ask_*` machen ältere Angebote ungültig · E5 Zone ohne Lieferzeit: Satz ohne Zeit · E6 `lock_timeout` 350 ms je Wartestelle (fünf Wartestellen) (zusammen unter der Frist von 2 s), belegt → Übergabe mit 200; Gesprächsende eigene Frist 3 s, belegt → 503 (Retell wiederholt bis zu dreimal), gedrosselt an den Meldeweg · E7 Präfix `quote:` im Kern reservieren in V4.4 · E8 Rufnummer von der KI erst mit V5. Bleibt in V4.4: `create_order`, höchstens eine Bestellung je Anruf, `quoted_minutes` an der Bestellung, Bon nach Quittieren.

**Stand V4.3** (2026-12-09): 106 Tests zuerst rot; drei Prüfrunden (Code, Mandanten/DB, Sicherheit, Datenschutz), letzte ohne Blocker; behoben u. a. fremder Anruf → immer Übergabe, Namensregel aus dem Kern (`require_name_takeaway`), `day_closed` als Übergabe, Drossel je Restaurant, Gesprächsende 3 s, Vorführ-Abschnitt 48, „Lieferadresse …“ statt „in die …“. `pnpm check:throwaway` Exit 0 (15 686 Unit-, 6 018 DB-Tests), alle vier Telefon-Vorführungen grün. Offen für Sirat: Ausnahme zu Briefing §6 (Satz `summary` wiederholt Name und Straße, die der Anrufer gerade genannt hat) als Nachtrag ADR 0070 und Briefing-Satz; zwei Rechtsfragen (Kopie bei Retell, Retell als Unterauftragsverarbeiter) für die Hauptsitzung. Vor dem ersten echten Agenten muss V4.5 kommen: Vorlage v1 schickt keinen Namen.

**Mitnehmen in V4.4** (Prüfung V4.3): `createOrderFromQuote` sperrt zuerst die Anruf-Zeile, dann das Gespräch; Gesprächsende-Frist 3 s gilt je Wartestelle (ungünstig 6–9 s, nah an Retells 10 s) → kleiner oder Gesamtbudget; Angebot erst nach geprüfter Zusammenfassung festschreiben (sonst bleibt es bei Übergabe bis zum Gesprächsende liegen); nach Fristablauf läuft `saveQuote` weiter; Freitext im Meldungstext prüft nur der Hook (Grenze in ADR 0060 nennen); Objektschlüssel unterhalb der obersten Log-Ebene nur gekürzt.

**Mitnehmen in V4.4** (Prüfung V4.1): Das Funktions-Schema von `create_order` nimmt nur `quote_id`, strikt, mit Test, dass `expected_total_cents` und ein Schlüssel abgelehnt werden; `total_changed` ausdrücklich in `statusForRejection`; Zwei-Tenant-Test vom Webhook bis `createOrder`, Tenant nur aus der Zuordnung des Anrufs; bei `total_changed` erst über `quote:<id>` nachsehen, ob die Bestellung inzwischen besteht (gleichzeitige Wiederholung während einer Preisänderung).

**Plan V4.4** (`planner` 2026-12-09, wartet auf Sirats Freigabe): Nach dem Ja ruft die KI `create_order` nur mit `quote_id`; `createOrderFromQuote` → `createOrder` legt genau das Vorgelesene an (`voice`, nicht quittiert, „· KI“); nach dem Quittieren kommt der Bon. Schritte: S1 Migration (`orders.quoted_minutes`, `order_quotes.promised_minutes`, `voice_calls.order_id` mit Fremdschlüssel und eindeutigem Teilindex, Testmarke) · S2 Kern (Präfix `quote:` in `createOrder` gesperrt, vorgelesene Minuten an die Bestellung, `orderForQuote`) · S3 Druck auch auf `order.acknowledged` (AP-087 S4-Rest) · S4 Modul: `create_order` unter Sperre der Anruf-Zeile, Wiederholung liefert dieselbe Bestellung, zweite Bestellung je Anruf → `already_ordered`, Angebot erst nach geprüfter Zusammenfassung festschreiben · S5 Route: Frist je Funktion (Anlegen 6 s, danach 503), Gesprächsende mit kleinerer Frist · S6 Vorführung (Schritte t–z, Bon-Vorschau im Terminal) und Doku. Vorschläge: E1 Testmarke am Restaurant · E2 Preis geändert → sofort neues Angebot und neue Zusammenfassung, neues Ja · E3 keine Bestellnummer im Abschlusssatz · E4 Bon zeigt „ca. 35 Min (KI)“ bis jemand eine Zeit bestätigt · E5 nach Gesprächsende nur noch Wiederholung · E6 800 ms je Wartestelle beim Anlegen, 2 s beim Gesprächsende · E7 Ergebnis `no_order` beim Gesprächsende · E8 Vorlage v2 erst mit V4.5.

## Braucht von Sirat

- Für V4.6: Schwelle der Großbestellung, Vorlauf der Vorbestellung, ab wann das Annahme-Gerät als nicht erreichbar gilt (angefragt 2026-12-08)
- Q118 (an den Anwalt): Rechtsgrundlage und Auskunft/Löschung für die kurzlebige Kopie `order_quotes`; ändert den Bau nicht
- Für V4.5: Ja zu Schlüsseln auf dem Server, Agent bei Retell, Web-Call und Guthaben; wo der Test-Drucker steht

## Ergebnis

- V4.1 (2026-12-08): `createOrder` nimmt `expected_total_cents`; bei Abweichung `total_changed` mit neuer Summe, nichts geschrieben, keine Nummer verbraucht. Die Route der Annahme von Hand lehnt das Feld ab (400).

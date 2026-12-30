# AP-230 · Anrufmanager KI V4.6: Regeln vor echten Gästen

- **Status:** in Arbeit
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Teilscheibe V4.6 aus [AP-210](AP-210-voice-angebot-anlegen.md), eigenes Paket, weil V4.5b dort noch läuft
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-17, S8 am 2026-12-30
- **Phase:** Verifizieren
- **Stand:** S1 bis S7 gemergt und vorgeführt; S8 samt S9 am 2026-12-30 freigegeben (Abschnitt „Plan S8“); S8.1 geprüft, wartet auf den Merge; S8.2 geprüft, volle Kette auf GitHub steht aus
- **Rang:** 2.99597 — Risiko: ohne diese Regeln sagt die KI Bestellungen zu, die der Laden nicht schafft oder nicht sieht; Pflicht vor echten Anrufen
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-17 · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass die KI große Bestellungen, Wunschzeiten und ein ausgefallenes Tablet richtig behandelt, damit sie nichts zusagt, was mein Laden nicht schafft oder nicht sieht.

**Vorführung:** Selbst signierte Funktionsaufrufe mit der Wegwerf-Datenbank: Großbestellung, große Vorbestellung, Wunschzeit, Tablet nicht erreichbar.

## Entscheidungen

| Frage | Antwort |
|---|---|
| Ab wann ist eine Sofort-Bestellung „groß“? | **mehr als 30 Artikel** (Sirat 2026-12-14); Startwert, je Restaurant änderbar (FA-01 9b, FA-20). Genau 30 nimmt die KI noch selbst an. |
| Wie viel Vorlauf braucht eine große Vorbestellung, damit die KI sie selbst annimmt? | **24 Stunden** (Sirat 2026-12-14); Startwert, je Restaurant änderbar (FA-01 9b). Darunter übergibt sie wie bei einer Sofort-Bestellung. |
| Was tut die KI, wenn das Annahme-Gerät nicht erreichbar ist? | **an die zweite Nummer durchstellen** statt absagen (Sirat 2026-12-14; Nachtrag ADR 0013) |
| Ab wann gilt das Annahme-Gerät als nicht erreichbar? | **nach 2 Minuten** ohne Lebenszeichen (Sirat 2026-12-14) |
| Welche zweite Nummer? (Q4, Studio E6; Empfehlung: ein Handy, das Festnetz kann mit dem Internet ausfallen) | **Jedes Restaurant hat immer eine zweite Nummer zum Durchstellen** (Sirat 2026-12-17) — Pflichtangabe beim Einrichten; welche Nummer es beim Piloten konkret ist, wird beim Einrichten eingetragen |
| Ausnahme von der Umbau-Prüfung für Migration 0078? | **ja** (Sirat 2026-12-28): Die Prüfung meldet jede neue Bereichs-Regel an einer bestehenden Tabelle; hier sind beide Spalten neu, die vorige Fassung schreibt sie nie |
| Der Gast nennt eine Wunschzeit vor der üblichen Abhol- oder Lieferzeit? | **kein Angebot** (Sirat 2026-12-28; Nachtrag ADR 0070) |
| Dreimal dieselbe Frage zur Wunschzeit? | **Übergabe an einen Menschen** statt freundlichem Ende (Sirat 2026-12-28; FA-01 3b-i) |
| Wie weit im Voraus geht eine Vorbestellung am Telefon? | **höchstens sieben Tage** (Sirat 2026-12-28) |
| Was tut die KI bei Allergie-Fragen? | Sie behält die festen Sätze und bietet zusätzlich **„Soll ich Sie verbinden?“** an, sobald das Durchstellen gebaut ist (AP-221 V5.6); **Pflicht vor echten Gästen** (Sirat 2026-12-14). Eine Notiz wie „ohne Nüsse“ ersetzt das nicht. |

Schon früher entschieden: Vorbestellungen am Telefon ja, weiter im Voraus ein Rückruf-Zettel (Studio E24). Zahlweise als Einstellung je Restaurant (Sirat 2026-12-08).

## Einordnung

- **Berührt:** [FEST] Regeln 3, 5, 6 · FA-01 3b und 9b, FA-13 1c, FA-14 1a · ADR 0013, 0070 · Studio K9-Rest, K15, K16, K32
- **Business Brain:** nichts zu diesen Zahlen gefunden (2026-12-14)
- **Nicht Teil dieses Pakets:** Anzeige der Rückruf-Zettel (AP-221), Live-Meldung (AP-067), Ein/Aus-Schalter (V6), Entscheidung vor dem Abheben (V3c-a)

## Abnahmekriterien

- [ ] 30 Artikel: Die KI legt an. 31 Artikel sofort: kein Angebot, keine Bestellung, sondern Übergabe mit dem Grund „Großbestellung“ — am Server mit Tests belegt (S5, S6), Vorführung von Sirat bestätigt am 2026-12-29; offen: am Telefon, denn Durchstellen und Grund am Rückruf-Zettel kommen aus Vorlage 13 (AP-221), die beim Restaurant erst veröffentlicht sein muss
- [ ] 31 Artikel mit Wunschzeit in 24 Stunden oder später: Die KI nimmt selbst an; bei weniger Vorlauf Übergabe (Uhr hereingereicht) — am Server mit Tests belegt (S6, S7), die Annahme mit genug Vorlauf auch in der Vorführung, von Sirat bestätigt am 2026-12-29; offen: am Telefon, erst S8 fragt nach der Wunschzeit
- [x] Der Server prüft die Grenze beim Rechnen und noch einmal beim Anlegen — S6, mit Tests belegt
- [ ] Annahme-Gerät seit 2 Minuten ohne Lebenszeichen: Die KI legt nichts an und stellt durch; meldet sich das Gerät wieder, nimmt sie von selbst wieder an — am Server mit Tests belegt (S2–S4), die Entscheidung vor dem Abheben auch in der Vorführung, von Sirat bestätigt am 2026-12-29; offen: am Telefon, im laufenden Gespräch stellt erst Vorlage 13 (AP-221) durch, sobald sie beim Restaurant veröffentlicht ist
- [ ] Am echten Tablet geprüft: Es bleibt während der Öffnungszeit wach und meldet sich, auch wenn es niemand berührt — offen, prüft Sirat am Gerät
- [ ] Bei einer Frage nach Allergenen oder einer genannten Allergie bietet die KI einen Menschen an; sie sagt nie etwas als „frei von“ zu (mit V5.6, per Web-Call geprüft) — offen: Vorlage 13 verbindet auf Wunsch, bietet es bei Allergien aber nicht an (S8); Web-Call steht aus
- [ ] Testanruf über eine echte Leitung: „KI-Assistent“ kommt vollständig an; sonst Startverzögerung setzen und erneut prüfen (Auflage aus AP-233, Q71) — offen, prüft Sirat
- [ ] Zwei-Tenant-Test, kein Personendatum im Log, `pnpm check` grün, Sirat hat die Vorführung bestätigt — für S1 bis S7 erfüllt (Tests je Scheibe; volle Kette siehe Arbeitszyklus; Vorführungen von Sirat bestätigt am 2026-12-17 und 2026-12-29); offen für S8

**Vorschlag, noch nicht entschieden (2026-12-25) — Freigabe-Bedingung für das Gespräch:** Vor jeder neuen Vorlage läuft der Prüfstand mit genau dieser Fassung ([`pnpm voice:bench`](../../retell-ai/pruefstand/README.md)). Mit echten Gästen spricht sie erst, wenn in drei Läufen alle Geld- und Datenfälle immer grün sind, die KI-Ansage nie fehlt und Priorität 1 mindestens 90 % erreicht. Nicht Gelaufenes zählt als nicht bestanden. Empfehlung dazu: Aussagen zu Allergenen, die Antwort auf „Sind Sie ein Mensch?“ und kein Anlegen ohne Ja ebenfalls immer grün. Testanrufe und die rechtlichen Bedingungen (Briefing §6, ADR 0067) ersetzt das nicht.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, `fluvo-voice`, `fluvo-core-domain` | Zerlegung, Regeln im Kern |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `voice-integrator` | Prüfung ohne Vorwissen |

## Schritte

Plan vom `planner` (2026-12-17), freigegeben von Sirat am 2026-12-17. Je Schritt ein PR, Tests zuerst; Migrationsnummern erst beim Bau festlegen (V6/AP-236 plant schon 0068).

1. **S1 · Zweite Nummer je Restaurant** — `tenants.transfer_phone` (Migration; DB-seitig leer erlaubt für bestehende Restaurants, Pflicht in `create-tenant`), `TransferPhoneSchema`, `readTenantTransferPhone`/`setTenantTransferPhone`, ungleich Hauptnummer, nie im Log. Wächter: `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`.
2. **S2 · Lebenszeichen am Server** — `devices.last_seen_at` (gibt es, nur Drucker schreiben sie), `recordIntakeSignOfLife`, `isIntakeDeviceReachable(tx, now)`, Route `POST /api/devices/sign-of-life` nur für `annahme_tablet`. Keine Migration. Wächter: `tenant-isolation-guard`, `database-reviewer`, `security-reviewer`.
3. **S3 · Tablet meldet sich und bleibt wach** — Lebenszeichen alle 30 s über `useBackgroundPoll`, Screen Wake Lock (Browser, keine Abhängigkeit), Meldung bei Ablehnung. Wächter: `code-reviewer`, `react-reviewer`, `silent-failure-hunter`.
4. **S4 · Kein Anlegen bei stillem Tablet** — `quote_order`/`create_order` antworten `intake_unreachable` mit Übergabe; Wiederholung nach 503 liefert die schon angelegte Bestellung (ADR 0070); keine neuen Sperren. Wächter: `voice-integrator`, `tenant-isolation-guard`, `silent-failure-hunter`.
5. **S5 · Einstellungen Großbestellung** — Grenze (30) und Vorlauf (24 h) je Restaurant (Migration), Inhaber-Route. Wächter: `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`.
6. **S6 · Regel Großbestellung** — reine Funktion `largeOrderVerdict`, geprüft beim Angebot und beim Anlegen, nur im `quote:`-Weg (Handannahme unberührt, Regel 3). Wächter: `voice-integrator`, `tenant-isolation-guard`, `code-reviewer`.
7. **S7 · Wunschzeit am Telefon (K9-Rest)** — Tag + Uhrzeit, Datum rechnet der Server in der Zeitzone des Restaurants; mehr als 7 Tage → `preorder_too_far`. Wächter: `voice-integrator`, `code-reviewer`.
8. **S8 · Vorlage** — Übergaben bei `large_order`, `preorder_too_far`, `intake_unreachable`; Allergie: feste Sätze plus „Soll ich Sie verbinden?“. Braucht AP-221 V5.6 und V3c-a. Wächter: `voice-integrator`, `compliance-guard`, `code-reviewer`.
9. **S9 · Vorführung und Doku** — lokale Vorführung; Nachträge ADR 0013, 0074; FA-01 3b. (ADR 0070, FA-01 9b und die Roadmap-Zeile sind mit S6 erledigt.)

**Nach Gegenlesen durch `architect` (2026-12-17):** keine Regelverletzung. Präzisiert: `largeOrderVerdict` nur im Befehl, der das Angebot anlegt, und in `createOrderUnderQuoteKey`, nie in `quoteOrder` (die Rechnung teilt sich `createOrder`, ADR 0040/0070). Lebenszeichen gehört in den Kern. Ergänzen: Pause bei stillem Tablet als Ereignis protokollieren (ADR 0013 Punkt 1; Anzeige im Monitoring FA-22 zurückgestellt). Nachtrag für das Lebenszeichen zu ADR 0045 statt 0074. S3 am echten Tablet als Risikotest vorziehen. Vor S8 klären, ob Retell dynamische Variablen (zweite Nummer) in Gesprächsprotokollen aufbewahrt.

**Antworten Sirat (2026-12-17, Empfehlungen übernommen):**
1. „Artikel“ = Summe der Mengen aller Positionen; Getränke zählen mit, Kombi-Teile einzeln, Extras nicht.
2. Die zweite Nummer ändern der Inhaber (Inhaber-Bereich) und der Betreiber beim Einrichten.
3. Lebenszeichen zählt nur von einem `annahme_tablet` mit angemeldeter Person und sichtbarer App; eines genügt.
4. Zahlweise am Telefon (K16) wird ein eigenes kleines Paket.
5. Test über die echte Leitung (Kriterium 7, Q71) wandert zu V3c/V7 mit eigenem Ja.

**Naht:** S1 besitzt die zweite Nummer; V3c-a (AP-240) gibt sie je Anruf als `transfer_number` an die KI (feste Nummern in der Vorlage verbietet die Prüfregel `phone_number`) und liest `isIntakeDeviceReachable`; V3c-b (AP-239) schreibt sie in den Notfall-Agenten; V6 (AP-236) liest nichts aus AP-230. Vorlagen-PRs (V5.6, S8, V3c, AP-233) nacheinander, sonst kollidiert `TEMPLATE_VERSION`.

## Plan S8 (freigegeben 2026-12-30)

**Ziel:** Die KI nimmt am Telefon eine Wunschzeit auf, nennt vor dem Verbinden den Grund und bietet bei einer Allergie einen Menschen an.

**Was Vorlage 13 schon kann, was fehlt**

| Fall | Heute (Vorlage 13) | Fehlt |
|---|---|---|
| Wunschzeit | Die KI sagt, dass sie Bestellungen nur für sofort aufnimmt. Der Server kann Vorbestellungen seit S7, erfährt aber nichts davon | Argumente, Weg für die Rückfragen (`ask_time` landet heute in der Übergabe) |
| `large_order` | „Einen Moment bitte.“, Zettel mit Grund, Durchstellen | Der Grund wird nicht gesagt |
| `preorder_too_far` | derselbe Weg, tritt mangels Argument nie ein | Der Grund wird nicht gesagt |
| `intake_unreachable` | derselbe Weg, Zettel mit Grund `technical` | nichts. Die KI nennt absichtlich keinen Grund; ein eigener Zettel-Grund bräuchte eine Migration und hülfe niemandem, das Tablet ist ja aus |
| Allergie | feste Sätze ohne Angebot; „Ja, verbinden“ führt schon in die Übergabe | Die Frage selbst |

**Ablauf der neuen Vorlage**

1. **Tag und Uhrzeit gehen bei jedem `quote_order` mit.** `requested_day` ist Pflicht und eine feste Liste samt `none`; so kann die KI ihn nach einer Rückfrage zu Name oder Straße nicht still weglassen (sonst würde aus „morgen“ „sofort“). `requested_time` nur, wenn der Gast eine nennt.
2. **Die KI rechnet nie ein Datum** und bekommt keine Uhr. „Halb acht“ schickt sie als `19:30`, „um acht“ ohne Tag als heute. Bei „heute Abend“, „in einer Stunde“, „zwischen sieben und acht“ fragt sie nach der genauen Uhrzeit, bei einem Datum nach dem Wochentag. Mehr als sieben Tage voraus heißt `later`. Was sie verstanden hat, liest die Zusammenfassung mit Wochentag, Datum und Uhrzeit zurück.
3. **Sie sagt keine Zeit zu.** Nennt der Gast eine, antwortet sie höchstens „Ob das passt, prüfe ich gleich.“
4. **`ask_time`** spricht den Satz des Servers und wartet, wie bei Name und Straße. Beim dritten gleichen Satz übergibt der Server von selbst (S7).
5. **Grund vor der Übergabe** als feste Knoten nach dem Ergebnis des Servers, vor dem allgemeinen Weg `hand_to_human`: „Eine so große Bestellung nimmt das Restaurant lieber selbst auf. Einen Moment bitte.“ und „So weit im Voraus kann ich am Telefon leider nichts aufnehmen. Einen Moment bitte.“ Dabei entsteht der Zettel; „Ich verbinde Sie“ kommt wie heute erst danach. Dass es mit genug Vorlauf auch ohne Menschen ginge, sagt sie nicht: Wer 40 Pizzen für heute will, dem hilft ein anderer Tag selten.
6. **Allergie:** Nach den heutigen, wörtlich unveränderten Sätzen fragt die KI „Soll ich Sie mit dem Restaurant verbinden?“, bei der ersten Frage nach Allergenen und immer, wenn der Gast zum ersten Mal eine Allergie nennt. Die Frage steht dann allein, ohne eine zweite im selben Satz. „Ja“ führt in die bestehende Übergabe mit dem Grund `asked_for_human`, „Nein“ zurück zur offenen Frage der Bestellung. Kein „Ja“ darauf legt je eine Bestellung an.

**Schritte, je ein Entwurfs-PR, alle Stufe hoch (mergt nur Sirat), Reihenfolge fest**

| Nr. | Inhalt | Zuerst rot | Prüfer |
|---|---|---|---|
| S8.1 | **Server**, ohne Migration: Rückfragen offen statt mit Ja oder Nein (Ruhetag: „Welcher Tag passt Ihnen stattdessen?“; zu knapp: „… so schnell wie möglich oder zu einer späteren Uhrzeit?“), denn auf ein bloßes „Ja“ käme sonst dieselbe Frage; die Zusammenfassung sagt „so schnell wie möglich“, wenn für die Lieferzone keine Zeit gepflegt ist (eine Abholzeit hat jedes Restaurant); Kennwort für „übermorgen“ | Ruhetag endet auf eine Ja/Nein-Frage; Sofort-Bestellung ohne gepflegte Zeit nennt keine Zeit; „übermorgen“ wird abgelehnt, auch über Monatsende und Zeitumstellung | `code-reviewer`, `voice-integrator`, `type-design-analyzer` |
| S8.2 | **Prüfstand lernt Zeit und Menge** (`tools/voice-bench`): Uhr, Öffnungszeiten mit Ruhetag, Großbestellungs-Grenze, erwartete Wunschzeit und erwarteter Zettel-Grund im Fall; neue Fälle ruhen, bis die Vorlage `requested_day` anbietet | Eine Bestellung für die falsche Zeit gilt als bestanden; 40 Pizzen ergeben ein Angebot; Fall mit Ruhetag kennt keinen Ruhetag | `code-reviewer`, `voice-integrator` |
| S8.3 | **Vorlage 14:** Wunschzeit und Gründe (Ablauf 1 bis 5). `RETELL_NO_DESIRED_TIME_TEXT` und die Regel `desired_time_refused` entfallen, die drei Test-Ausnahmen kommen zurück; neue Prüfregeln: Tag ist Pflicht-Argument mit Weg für `ask_time`; Grund-Sätze nur vor dem passenden Ergebnis und immer mit Zettel. Fälle umstellen (unten), ADR 0068, Skill `fluvo-voice` | Test-Ausnahmen gestrichen; `ask_time` endet in der Übergabe; je Prüfregel ein absichtlich falscher Ablauf; Grund-Satz ohne Zettel; Fingerabdruck der Vorlage | `voice-integrator`, `code-reviewer`, `compliance-guard`, `silent-failure-hunter`, `security-reviewer` |
| S8.4 | **Vorlage 15:** Angebot bei Allergie (Ablauf 6), Fall C9 frei | Angebot fehlt in der Vorlage; ein „Ja“ darauf führt in irgendeinem Knoten zu `create_order`; ein eigener Knoten, Grund oder eine Variable mit „Allergie“ im Namen auf dem Weg zum Menschen; ein geänderter Allergie-Satz (Wortlaut-Test) | `compliance-guard`, `voice-integrator`, `code-reviewer` |
| S8.5 | **Vorführung und Doku (S9):** `pnpm demo:voice-agent:throwaway` um die neuen Gänge erweitern; Nachträge ADR 0013, 0074, FA-01 3b und 9b, FA-13, FA-14 („KI sagt ab“) | Der Gang durch den Ablauf kennt `ask_time` und die Grund-Sätze nicht | `code-reviewer` |

Zwei Vorlagen-Versionen, weil jede gemergte Änderung eine eigene braucht; veröffentlicht wird nur die letzte.

**Wartet auf Q120, eigener späterer Schritt:** der Wortlaut der Allergie- und Allergen-Sätze samt „ohne Nüsse“ (Fall C5). Ob eine weggelassene Zutat am Zettel schon eine Gesundheitsangabe ist, liegt ebenfalls beim Anwalt (ADR 0074, Q10); S8 ändert daran nichts. Bis dahin bleiben alle Sätze, wie sie sind. Kommt die Antwort des Anwalts vor S8.4, wandert sie dort hinein, sonst wird es die nächste Version.

**Fälle für den Prüfstand**

- Umschreiben, weil sie heute das Ablehnen prüfen: V3 (morgen 19 Uhr), V12 (in drei Wochen → Grund-Satz, Zettel), W1 („um halb acht“ → 19:30), Z4 (Dienstag, dann doch sofort).
- Frei: G3 und G10 (große Bestellung) mit S8.3, C9 (Allergie) mit S8.4. Z6 (Ruhetag) wartet mit überholtem Grund: Der Gast ruft an, während offen ist, also kommt auch er mit S8.3 frei. W9 (Anruf bei geschlossenem Laden) wartet weiter auf Q15 und Q83.
- Neu: Wunschzeit bleibt nach der Rückfrage zum Namen erhalten · „heute Abend“ → genaue Uhrzeit · zu knapp, dann „so schnell wie möglich“ · Zeit nach dem Vorlesen geändert · „Samstag in zwei Wochen“ · 31 Artikel für übermorgen → die KI nimmt selbst an · Allergie genannt, Angebot abgelehnt, Bestellung geht weiter und wird erst nach dem Ja zur Zusammenfassung angelegt · Allergie erst nach der Zusammenfassung genannt.
- C4, C10, C11: weiter wörtlich dieselben Sätze, dazu das Angebot.

**Abnahmekriterien S8**

- [ ] Jeder `quote_order` trägt den Tag, auch nach jeder Rückfrage; fehlt er, bricht die Prüfliste vor dem Abgleich ab
- [ ] Die Vorbestellung steht mit genau dem Tag und der Uhrzeit in der Annahme, die die KI vorgelesen hat; ohne Wunschzeit sagt sie „so schnell wie möglich“ oder die gepflegte Zeit
- [ ] Bei Ruhetag, geschlossener, vergangener oder zu knapper Zeit fragt sie nach und legt nichts an; nach dem dritten Mal übergibt sie
- [ ] Bei großer und zu weit entfernter Bestellung hört der Gast den Grund, der Zettel mit Grund entsteht, dann wird durchgestellt; bei stillem Tablet nennt sie keinen Grund
- [ ] Bei der ersten Frage nach Allergenen und bei jeder erstmals genannten Allergie bietet sie einen Menschen an, sagt nie „frei von“, und die Allergie steht weder am Zettel noch in einem Argument; die heutigen Allergie-Sätze sind wörtlich gleich
- [ ] Keine bestehende Prüfregel wird schwächer; kein Personendatum und keine Gesundheitsangabe in Log, Meldung oder Zettel
- [ ] Prüfstand im Trockenlauf ohne Fehler; volle Kette auf GitHub grün; Vorführung von Sirat bestätigt

**Nur am echten Retell prüfbar (Sirat):** ob das Sprachmodell den Tag wirklich jedes Mal mitschickt (die Doku sichert es nicht zu; Lauf mit `--run`) · „halb acht“, „übermorgen“, „heute Abend“ in echter Sprache · ob beide Grund-Sätze ganz zu hören sind, bevor verbunden wird · ob „Ja, bitte“ auf die Allergie-Frage verbindet und nichts bestellt (Web-Call) · Durchstellen über die echte Leitung · Antwortzeit unter einer Sekunde mit dem längeren Text.

**Live schalten, in dieser Reihenfolge (nur Sirat)**

1. Klären: Q121, Q122, Q125, Testanruf über die echte Leitung, Fragen 10 bis 12 in AP-221. Dazu Q120 (E5).
2. KI am Restaurant aus.
3. Server ausliefern (Programm, Betreiber-Image, Sicherungs-Container), dann die neue App am Tablet laden, sonst gehen alle Anrufe an den Notfall-Agenten.
4. Erst danach die letzte Vorlage veröffentlichen, direkt von 12. Umgekehrt lehnt der heutige Server jedes Angebot ab: Er kennt das Argument für den Tag nicht.
5. Prüfstand-Lauf und Testanrufe, dann KI an.

Zurück: KI aus, `pnpm voice:restore-agent`, zehn Minuten warten (laufende Angebote), erst dann den Server zurück.

**Risiken:** Die KI übersetzt eine Zeit falsch (Netz: Die Zusammenfassung liest Wochentag, Datum und Uhrzeit vor, ohne Ja keine Bestellung) · längere Anweisung, langsamere Antwort (vorher und nachher messen) · ein bestätigter Wochentag meint die übernächste Woche (Netz: Das Datum wird vorgelesen) · die Grund-Sätze klingen nach Absage und der Gast legt auf (Testanrufe).

**Befunde aus den Testgesprächen T1 bis T11** (2026-12-30, gegen Vorlage 12; Runde beendet, alle Fehler in AP-309). Hier nur, was S8 betrifft; Umfang und Schritte bleiben gleich.

| Befund | Betrifft | Kommt in |
|---|---|---|
| „Abholen. In dreißig Minuten.“ lehnt die KI als Wunschzeit ab, obwohl die Abholung ohnehin rund 20 Minuten dauert | Wunschzeit | S8.3; Fall im Prüfstand mit S8.2 |
| Der Ablehnungssatz kam zweimal, weil die Antwort dazwischen unverständlich war | Wunschzeit | S8.3: Der Satz entfällt; Fall „unverständliche Antwort auf die Frage nach der Zeit“ |
| Bei einer Lieferung kam das Angebot vor der geprüften Adresse (`address_missing`); Ursache nicht belegt | Ablauf der Adresse | AP-309 |
| Allergie (T7, T8) und geschlossener Laden (T11) wurden nicht geführt | Allergie | bleibt offen: Web-Call nach S8.4 |

**Gegengelesen** von `compliance-guard` (2026-12-30): kein Verstoß; seine Auflagen (Wortlaut-Test, kein „Allergie“ auf dem Weg zum Menschen, Grund-Sätze als feste Texte der Vorlage, Wunschzeit nie als Freitext am Zettel) stehen oben. Vorarbeit von `planner` und `retell-architekt`, am Code nachgeprüft.

**Naht:** S8.1 ändert `requested-time-check.ts`, `check-requested-time.ts`, `speech/requested-time.ts`, `speech/quote-summary.ts`; S8.3 und S8.4 ändern `template/`, `voice-retell-setup.ts` und die Fälle im Prüfstand. AP-309 ändert die Vorlage erst nach Version 15 und lässt die Dateien aus S8.1 liegen; `tools/voice-bench` ändern beide: AP-309 S1 baut dort seit 2026-12-30, S8.2 beginnt, sobald dieser Stand hochgeladen ist, und setzt darauf auf.

**Entscheidungen von Sirat zu S8** (2026-12-30, alle wie empfohlen)

| Nr. | Frage | Entschieden |
|---|---|---|
| E1 | Soll S8 gebaut werden (S8.1 bis S8.5)? | Ja |
| E2 | Sagt die KI vor dem Verbinden den Grund, mit den zwei Sätzen aus Ablauf 5? | Ja, ohne Hinweis auf einen späteren Tag: Sonst weiß der Gast nicht, warum er plötzlich verbunden wird |
| E3 | Passen die neuen Sätze zur Zeit (Ablauf 3, S8.1)? | Ja |
| E4 | Wie oft bietet die KI bei Allergien an zu verbinden? | Bei der ersten Allergen-Frage und immer, wenn erstmals eine Allergie genannt wird; nach einem Nein bei bloßen Nachfragen nicht noch einmal |
| E5 | Muss der Anwalt Q120 (Allergie-Sätze, „ohne Nüsse“) beantwortet haben, bevor echte Gäste mit der KI sprechen? | Ja. Gebaut und mit Testanrufen geprüft wird vorher |
| E6 | Soll am Rückruf-Zettel stehen, für wann der Gast bestellen wollte? Heute fehlt das | Noch nicht: Wer zurückruft, fragt ohnehin nach. Wenn doch, ein eigener kleiner PR ohne Migration (Server, Tablet, Vorlage), nur als Datum mit Uhrzeit, das der Server liest, nie als freier Text (ADR 0074) |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-17 (mit den fünf Empfehlungen unten)
- [x] 2 · Testen zuerst — S1: Tests für Schema, DB, Kern, Route, Onboarding, Log waren rot (2026-12-17)
- [x] 3 · Bauen — S1: grün, keine Hook-Blockade
- [x] 4 · Prüfen — S1: drei Runden `code-reviewer` ohne Vorwissen, dazu `security-reviewer`, `tenant-isolation-guard`, `compliance-guard`; Blocker: keine
- [x] 5 · Verifizieren — S1: `pnpm check:throwaway` grün (19 047 Unit, 7 787 DB); `pnpm audit --prod`: nur bekannter `semver`-Fund aus Fastify
- [x] 6 · Vorführen und Sichern — S1: Sirat hat die Vorführung bestätigt am 2026-12-17 (`pnpm demo:onboarding:throwaway`, Abschnitt 61); `/handoff`, Doku und Skills nachgezogen

**S2–S4 stilles Tablet (2026-12-28):**

- [x] 1 · Planen — Plan vom 2026-12-17 mit dem heutigen Code abgeglichen, keine wesentliche Abweichung; Code erneut angesagt am 2026-12-28
- [x] 2 · Testen zuerst — alle neuen Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — je Scheibe Prüfer ohne Vorwissen (S4: acht), Blocker: keine
- [x] 5 · Verifizieren — betroffene Tests grün (17 790 ohne, 815 mit Datenbank); volle Kette auf GitHub vor dem Merge grün auf den gemergten Köpfen: S2 Flovu#445 `7dad3f93`, S3 Flovu#453 `aa3ed1f6` (samt Browser-Lauf), S4 Flovu#448 `09cb218b`
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-29 (`pnpm demo:voice-inbound:throwaway`, Abschnitt 54, Schritt 3 „Tablet still“). Sie stellt das letzte Lebenszeichen von Hand; dass das Tablet selbst sendet und wach bleibt (S3), zeigt erst die Probe am Gerät. **Abkürzung für S3 bis S7:** Sirat hat am 2026-12-28 angesagt, die offenen Pull Requests nach und nach zu mergen. Die Vorführung stand da noch aus; die Hauptsitzung hat ihm das Risiko genannt. Sie wird nachgeholt. Risiko: Was erst beim Vorführen auffällt, ist dann schon in `main`. **Nachgeholt am 2026-12-29**, ohne Einwand; offen bleibt nur, was erst das echte Tablet zeigt (S3)

**S7 Wunschzeit (2026-12-28):**

- [x] 1 · Planen — Plan vom 2026-12-17 gilt; Sirat hat S7 vor S5 und S6 gezogen, weil S5 auf zwei fremde Migrationen wartet
- [x] 2 · Testen zuerst — alle neuen Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — acht Prüfer ohne Vorwissen, Blocker: keine; Befunde behoben oder in den „Plan S8“ übernommen
- [x] 5 · Verifizieren — betroffene Tests grün (18 146 ohne, 864 mit Datenbank); volle Kette auf GitHub vor dem Merge grün auf dem gemergten Kopf: Flovu#451 `35e06edf`
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-29 (`pnpm demo:voice-order:throwaway`, Abschnitt 52, Teil (y5))

**S5 Grenzen für die Großbestellung (2026-12-28):**

- [x] 1 · Planen — Plan vom 2026-12-17 gilt; Migration 0078 mit Sirat abgestimmt (er: „Jetzt bauen“), wer zuerst gemergt wird, behält die Nummer
- [x] 2 · Testen zuerst — alle neuen Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — fünf Prüfer ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — betroffene Tests über S3 bis S7 zusammen grün (18 810 ohne, 1 669 mit Datenbank); volle Kette auf GitHub vor dem Merge grün auf dem gemergten Kopf: Flovu#454 `df17630c`
- [x] 6 · Vorführen und Sichern — zusammen mit S6 von Sirat bestätigt am 2026-12-29 (`pnpm demo:voice-order:throwaway`, Abschnitt 52, Teil (y6)); ohne die Regel ist nichts zu sehen

**S6 Regel für die Großbestellung (2026-12-28):**

- [x] 1 · Planen — Plan vom 2026-12-17 gilt, keine wesentliche Abweichung
- [x] 2 · Testen zuerst — alle neuen Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — acht Prüfer ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — betroffene Tests grün, Zahlen wie S5; volle Kette auf GitHub vor dem Merge grün auf dem gemergten Kopf: Flovu#455 `5764f381`; Browser-Lauf dort von Hand angestoßen, grün (enthält S4 bis S7)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-29 (`pnpm demo:voice-order:throwaway`, Abschnitt 52, Teil (y6))

**S8 Vorlage und S9 Doku:**

- [x] 1 · Planen — Plan und Code von Sirat freigegeben am 2026-12-30, alle sechs Empfehlungen übernommen; gilt für S8.1 bis S8.5; S8.3 bis S8.5 noch nicht begonnen

**S8.1 Rückfragen des Servers (2026-12-30):**

- [x] 2 · Testen zuerst — 13 neue oder geänderte Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — sechs Prüfer ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — betroffene Tests grün (10 266 ohne, 107 mit Datenbank); volle Kette und Browser-Lauf auf GitHub grün auf Flovu#476 `a34ddff1`; `pnpm audit --prod`: eine mittlere Meldung in `minimatch` über `@fastify/static`, nicht aus diesem Schritt
- [ ] 6 · Vorführen und Sichern — Vorführung läuft durch (`pnpm demo:voice-order:throwaway`, Abschnitt 52, Teil (y5)); Sirat hat die neuen Sätze am 2026-12-30 bestätigt, gezeigt im Bericht mit Vorher und Nachher. Offen: Merge von Flovu#476

**S8.2 Prüfstand lernt Zeit und Menge (2026-12-30):** baut auf Flovu#476 und Flovu#478 (AP-309 S1) auf

- [x] 2 · Testen zuerst — 62 neue Tests waren rot, weil das Verhalten fehlte
- [x] 3 · Bauen — grün, keine Hook-Blockade. Datum, Öffnungszeit, Vorlauf und Großbestellung entscheidet der Prüfstand mit den Regeln des Kerns statt mit einer Kopie; dafür bekam die Zeitregel dort einen Teil ohne Datenbank, und der Prüfstand hängt jetzt am Kern (eigenes Paket, nichts Fremdes)
- [x] 4 · Prüfen — fünf Prüfer ohne Vorwissen, Blocker: keine. Hinweis für S8.3: Es fehlen Fälle für eine Vorbestellung zur Lieferung, für eine Uhrzeit außerhalb der Öffnungszeit und für eine schon vergangene
- [ ] 5 · Verifizieren — betroffene Tests grün (12 041 ohne, 464 mit Datenbank), dazu 98 gezielte Datenbank-Tests zu Angebot, Wunschzeit und Großbestellung; `pnpm audit --prod` unverändert (`minimatch`, mittel); volle Kette auf GitHub steht aus
- [ ] 6 · Vorführen und Sichern — Trockenlauf `pnpm voice:bench` ohne Fehler: 76 Fälle, 58 zählen; G3, G10, Z6 und W12 bis W19 ruhen bis Vorlage 14

## Braucht von Sirat

- **Offen, noch nicht entschieden:** Ist das Tablet gesperrt oder die App nicht im Vordergrund, gehen nach zwei Minuten alle Anrufe an die zweite Nummer. Braucht es vor dem Start beim Piloten einen Hinweis am Tablet, dass die KI gerade nicht annimmt? Heute gibt es keinen: Der Kopf der Annahme sagt während der Öffnungszeit weiter „KI an“, weil er nur Schalter und Öffnungszeit kennt (`readAiIntakeState`), und im Protokoll des Inhabers fehlt die Pause. Gefragt am 2026-12-29, Antwort steht aus.
- Die Probe am echten Tablet: Bleibt es einen Abend lang wach und meldet es sich?
- Die konkrete zweite Nummer des Piloten nur beim Einrichten, nicht im Repo.

## Ergebnis

**S1 zweite Nummer (vorgeführt 2026-12-17):** `tenants.transfer_phone` (Migration 0069, DB-CHECK nur deutsches E.164), Pflicht bei `tenant:create` (stdin) und `onboard` (Spalte `Durchstellnummer`, setzt sie auch bei bestehender Karte, wenn noch keine da ist), Inhaber-Route `/api/owner/transfer-phone`, Betreiber liest nur. Positivliste im Kern: nur deutsche Mobil- und Festnetznummern; nie gleich der Hauptnummer, auch nach Vorwahl-Änderung. Vorführung `pnpm demo:onboarding:throwaway`, Abschnitt 61.

**Offene Reste S1:**
- Keine Benachrichtigung des Inhabers bei Änderung, keine PIN-Abfrage (Übernahme eines unbeaufsichtigten Inhaber-Geräts).
- Pilot: vor V3c einmal `onboard --tenant … --apply` mit seiner zweiten Nummer; endet gewollt mit Code 1 (Karte nicht neu eingespielt).
- Q121 beim Anwalt; Oberfläche für den Inhaber fehlt noch (nur Route).

**S2–S4 stilles Tablet (in `main`, vorgeführt 2026-12-29):** Das Annahme-Tablet meldet sich alle 30 Sekunden (`POST /api/devices/sign-of-life`), solange jemand angemeldet, die App sichtbar und der Stand der Bestellungen abrufbar ist. Nach zwei Minuten Stille nimmt vor dem Abheben der Notfall-Agent ab, und `quote_order`/`create_order` antworten `intake_unreachable` mit Übergabe. Eine Wiederholung bekommt weiter die schon angelegte Bestellung. Die Pause steht je Stille einmal im Ereignisprotokoll. Keine Migration.

**Offene Reste S2–S4:**
- **Beim Ausliefern:** Das Tablet braucht zuerst die neue Fassung der App. Bis es sich zum ersten Mal meldet, geht jeder Anruf an den Notfall-Agenten.
- Ein liegen gelassenes Tablet gilt als besetzt. Ein Handy, das eine Inhaber-Einladung einlöst, zählt heute als Annahme-Tablet.
- Das Personal sieht am Tablet nicht, dass Sperren oder Verbergen der App nach zwei Minuten alle Anrufe umleitet (Frage unter „Braucht von Sirat“).
- FA-13 und FA-14 sagen noch „KI sagt ab“; Nachtrag in S9.

**S5 Grenzen für die Großbestellung (in `main`, mit S6 vorgeführt 2026-12-29):** Zwei Werte je Restaurant an `tenants` (Migration 0078): Grenze in Artikeln (Start 30, erlaubt 1 bis 200) und Vorlauf in Stunden (Start 24, erlaubt 1 bis 168). Der Inhaber liest und ändert sie über `/api/owner/large-order`, jede Änderung steht mit altem und neuem Wert im Protokoll; der Betreiber ist gesperrt.

**Offene Reste S5:** Es gibt nur die Route, noch keine Oberfläche für den Inhaber (wie bei der zweiten Nummer).

**S6 Regel für die Großbestellung (in `main`, vorgeführt 2026-12-29):** Mehr Artikel als die Grenze und weniger Vorlauf als eingestellt: `quote_order` antwortet `large_order` mit Übergabe, ohne Angebot; „Eine so große Bestellung nimmt das Restaurant lieber selbst auf.“ Mit genug Vorlauf wird es eine Vorbestellung wie jede andere. Nach dem Ja prüft der Server noch einmal mit der heutigen Grenze; der Vorlauf zählt dabei ab dem Vorlesen. Von Hand geht jede Größe. Keine Migration.

**Offene Reste S6:**
- **Vor den ersten Gästen nötig:** Bei einer großen Bestellung verbindet erst Vorlage 13 (AP-221). Solange beim Restaurant eine ältere veröffentlicht ist, endet das Gespräch mit dem allgemeinen Schlusssatz.
- Den Hinweis „große Bestellung“ bei der Annahme von Hand gibt es nicht (spätere Zusatzregel, AP-060 L53).

**S7 Wunschzeit am Telefon (in `main`, vorgeführt 2026-12-29):** `quote_order` nimmt Tag und Uhrzeit an, das Datum rechnet der Server nach der Uhr des Restaurants, höchstens sieben Tage voraus. Fehlt etwas, ist der Tag ein Ruhetag oder die Uhrzeit geschlossen, vorbei oder zu knapp, fragt die KI nach und nennt, was geht. Die Zusammenfassung und der Abschlusssatz nennen Wochentag, Datum und Uhrzeit statt Minuten; es entsteht eine Vorbestellung, die die Annahme quittiert. Keine Migration.

**Offene Reste S7:**
- Solange geschlossen ist, nimmt die KI keine Vorbestellung an (Q15, Q83 offen). Ein Angebot von kurz vor Ladenschluss gilt nach dem Ja weiter.
- Uhrzeiten in Worten („halb acht“) liest der Server nicht, er fragt nach; in S8 schickt die KI sie als `19:30`.

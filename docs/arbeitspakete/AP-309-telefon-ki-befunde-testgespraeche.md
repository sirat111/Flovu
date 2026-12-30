# AP-309 · Telefon-KI: Fehler aus den Testgesprächen vom 30.12.

- **Status:** in Arbeit
- **Angelegt:** 2026-12-30 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat (2026-12-30: alle Fehler der Testgespräche in ein Verbesserungspaket)
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-30 („Verbesserungspaket anlegen und direkt loslegen in einer separaten Sitzung“)
- **Phase:** Vorführen und Sichern (S1, S2, S2b); S3 und S4 noch nicht begonnen
- **Rang:** 2.995961 — Notwendigkeit: Beide Testgespräche mit Lieferung brachen ohne Bestellung ab; so gehen echte Lieferbestellungen verloren
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-30 · **Fertig am:** —

## Ziel

> Als Anrufer will ich Straße, Ort und Getränk so sagen, wie ich rede, damit meine Bestellung ankommt und die KI nicht mitten im Gespräch auflegt.

Danach findet die KI die Adresse von der Straße her, ein einmal geprüfter Ort bleibt geprüft, und „eine Cola“ führt zum Getränk.

**Vorführung:** `pnpm demo:voice` mit erfundener Karte und erfundenem Liefergebiet (Straße in zwei Orten, zwei Ortsteile auf einer Postleitzahl, Getränk nur als Auswahl). Danach dieselben Testgespräche wie am 2026-12-30.

## Fehler

Geführt mit dem Test-Restaurant über „Test Audio“ (Vorlage 12, veröffentlicht). Eine Aufzeichnung gibt es nicht; die Belege sind das Server-Protokoll, der Code und bei F13 bis F16 der Wortlaut, den das Testfenster während des Gesprächs zeigt. Die genannten Stellen sind auf `main` unverändert.

| Nr. | Schwere | Fehler | Beleg | Ursache |
|---|---|---|---|---|
| F1 | **Abbruch** | Die Adresse war angenommen, das Angebot verwirft sie, die KI legt auf | 13:26:55 `in_area`, 13:27:25 `quote_order zone_unavailable` | Die KI schreibt die Adresse für das Angebot neu auf. Der Ortsteil muss dabei dem Zonennamen genau gleichen, aber keine Anweisung verlangt, ihn aus der Antwort der Prüfung zu übernehmen (`texts.ts`, `cityDistrict`). Der Server merkt sich die geprüfte Adresse nicht. |
| F2 | **Abbruch** | Ein Ortsteil, der nicht genau passt, beendet das Gespräch sofort | 13:16:05 `ambiguous`, 13:16:19 `zone_unavailable` | `checkDeliveryZone` gibt nach einem genannten Ortsteil ohne Treffer auf. Ein Buchstabe mehr, ein fehlender Bindestrich oder der halbe Name reichen. Widerspricht FA-01 7b (einmal nachfragen, Kandidaten nennen). |
| F3 | hoch | Den Ort, den der Gast mit der Straße nennt, verwirft die KI | Code | `cityDistrict`: „nur wenn das System danach gefragt hat; sonst weglassen“. `validate_address` kennt kein Feld für den Ort. |
| F4 | hoch | Die KI fragt nach der Postleitzahl, obwohl die Straße genügen könnte | 13:15:58 `street_not_found` | Der Prompt fragt nach Straße, Hausnummer und Postleitzahl. Liegt die Straße auf einer geteilten Postleitzahl ohne passenden Ortsteil in der Liste, fragt `checkByStreet` nach der Postleitzahl statt nach dem Ort. |
| F5 | hoch | Eine verhörte Straße wird nicht gefunden, ohne „Meinen Sie …?“ | Code | Verglichen wird nur der gleiche Name (`streetsNamed`). Straßen fehlen in der Hörhilfe, obwohl R14 sie vorsieht. |
| F6 | hoch | „Cola“ wird nicht gefunden, erst nach drei Fehlschlägen kommt das Getränk | 13:00:04, 13:00:32 und 13:01:07 `not_found`, 13:01:26 `choice_needed` | `findSpokenItems` durchsucht Name, Nummer und Kategorie, nie die Auswahlmöglichkeiten eines Gerichts. Ebenso findet „Wasser“ kein „Mineralwasser“. |
| F7 | mittel | Der Ausweg kommt erst beim dritten gleichen Fehlschlag und fragt nach der Nummer auf der Karte | Code | `break-loop.ts`, `WAY_OUT_AT = 3`. Für Getränke passt die Frage nach der Nummer nicht. |
| F8 | mittel | Das Angebot wurde vor der Adresse angelegt; das kostete eine Runde | 13:26:25 `address_missing` | Vermutlich die falsche Kante aus „Bestellung aufnehmen“ (Abholung statt Lieferung); nicht belegt. |
| F9 | mittel | Das Protokoll nennt bei `zone_unavailable` nicht den Grund | F1 und F2 ließen sich nur über den Code eingrenzen | Name passt nicht, Name doppelt und Zone ohne Gebühr oder Mindestwert ergeben dieselbe Meldung. |
| F10 | mittel | Der Prüfstand konnte F1, F2 und F6 nicht finden | `tools/voice-bench` | „Cola“ ist dort ein eigenes Gericht; eine geteilte Postleitzahl und eine Rückfrage nach dem Ortsteil kommen nicht vor. |
| F11 | beobachten | Die KI antwortet im Mittel nach 1,3 bis 2,2 Sekunden, Ziel ist unter 1 | Dashboard, sechs Gespräche | Größter Anteil in einem Gespräch: die Spracherkennung. Zielkonflikt mit der längeren Pause aus AP-253. |
| F12 | beobachten | Bei „Pizza“ fragte das System nach dem Gericht | 13:25:44 `kind_only` | Offen, was der Gast bis dahin gesagt hatte. |
| F13 | hoch | „Klein“, „groß“ und kurze Gerichtsnamen werden verhört; jede Rückfrage kostet Zeit | Gespräch 13:34 mit acht Pizzen: 127 von 262 Sekunden bis zur Bestellung waren Rückfragen | Die Hörhilfe hat 100 Plätze, alle belegt; „klein“ und „groß“ fehlen (Dashboard, Version 3). `hearing-words.ts` stellt Größen ans Ende und lässt Wörter unter vier Buchstaben ganz weg. |
| F14 | mittel | Bei unklarer Größe liest die KI alle Größen samt Zentimetern vor | 41 Sekunden vom Vorlesen bis zur Antwort | `sizeText` nennt die vollen Namen aller Größen, sobald der Aufruf eine Größe trug. Danach kam die Frage ein zweites Mal, vermutlich die Erinnerung nach 10 Sekunden Stille. |
| F15 | mittel | Jedes Gericht wird einzeln samt Zentimetern bestätigt und am Ende noch einmal vorgelesen | Gespräch 13:34 | `notedText`; bei einer großen Bestellung summiert sich das. |
| F16 | beobachten | „In dreißig Minuten“ lehnt die KI als Wunschzeit ab, obwohl die Abholung ohnehin rund 20 Minuten dauert | Gespräch 13:34 | So gebaut; löst AP-230 S8. |

**Zu F1, was sicher ist:** Dieselbe Zone war 30 Sekunden vorher lieferbar. Nach dem Code kann das Angebot dann nur scheitern, wenn die KI Ortsteil oder Postleitzahl anders mitgab als geprüft. Welche Worte es waren, steht aus Datenschutzgründen nirgends.

## Stand der Testgespräche

Von Sirat am 2026-12-30 beendet. Was offen blieb, gehört in die Vorführung dieses Pakets.

| Test | Paket | Ergebnis |
|---|---|---|
| T1 Sprechpause im Satz | AP-253 | bestanden (Sirat) |
| T2 alles in einem Satz | AP-249 | Bestellung angelegt; F6. Inhalt an der Annahme nicht bestätigt |
| T3 Sonderwunsch und Wunschzeit | AP-284 | Bestellung angelegt; dass die KI eine Wunschzeit ablehnt, belegt der Wortlaut von T10. Notiz an der Bestellung nicht bestätigt |
| T4 falsche Postleitzahl | AP-284 | abgebrochen (F2), nicht geprüft; der neue Ablauf ersetzt ihn |
| T5 Rufnummer bei Lieferung | AP-284 | gefragt, dann abgebrochen (F1); keine Bestellung |
| T6 Abholung ohne Frage nach der Rufnummer | AP-284 | bestanden (Sirat, mit T1) |
| T10 große Bestellung | AP-284 | Bestellung mit acht Pizzen nach 4:31 Minuten; Vorlesen in Teilen kam nicht vor |
| T7, T8 Allergie · T9 Doppel-Hinweis · T11 geschlossen | AP-284, AP-299 | nicht geführt |

## Gewünschter Ablauf der Adresse

Vorgabe von Sirat (2026-12-30): die Straße zuerst erkennen; gibt es sie in mehreren Orten, nach dem Ort fragen; nennt der Gast ihn mit, entfällt die Frage. Der Rest der Tabelle ist Vorschlag.

| Der Gast nennt | Die KI |
|---|---|
| Straße und Ort | erkennt beides und liest es zur Bestätigung vor |
| nur die Straße, es gibt sie in einem Ort | nimmt diesen Ort und liest ihn vor |
| nur die Straße, es gibt sie in mehreren Orten | „Ist das in (Ort) oder in (Ort)?“ |
| eine undeutliche Straße | „Meinen Sie die (Straße)?“, nie still etwas Ähnliches |
| einen Ort außerhalb | sagt es und bietet Abholung an |
| etwas, das nicht zu finden ist | fragt einmal nach der Postleitzahl, dann übergibt sie |

Den Ort liest sie immer vor: Eine gleichnamige Straße außerhalb des Liefergebiets fiele sonst erst dem Fahrer auf.

## Einordnung

- **Berührt:** [FEST] Regeln 3, 5, 8, 10 · [STACK] [ADR 0029](../decisions/0029-strassenliste-ohne-tenant-id.md) (Straßenliste), [ADR 0053](../decisions/0053-lieferzone-benannter-ortsteil.md) (Zone nur über Postleitzahl und Name), [ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md) (Vorlage) · FA-01 7b, FA-17 · [OFFEN] Q5 (Hörhilfe), Q6 (Geocoder, wird nicht gebraucht)
- **Business Brain:** wie [AP-192](AP-192-anrufmanager-ki.md)
- **Nicht Teil dieses Pakets:** Vorbestellungen ([AP-230](AP-230-voice-vor-echten-gaesten.md) S8), Weiterleiten an einen Menschen ([AP-221](AP-221-voice-rueckruf-zettel.md)), Geocoder, Prüfung der Hausnummer

## Scheiben

| Scheibe | Inhalt | Fehler |
|---|---|---|
| S1 | Geprüfte Adresse bleibt geprüft: Das Angebot nutzt den Ort, den der Server im Gespräch bestätigt hat. Unklarer Ortsteil: einmal nachfragen, dann übergeben. Grund im Protokoll, ohne Personendaten | F1, F2, F9 |
| S2 | Getränk über seine Sorte finden, früherer Ausweg | F6, F7 |
| S2b | Vor dem Ja hört der Gast auch den Ort, den der Server einträgt (vorgezogen aus S4, 2026-12-30) | Grenze aus S1 |
| S3 | Schneller aufnehmen: Größen und kurze Namen in die Hörhilfe, Größen kurz erfragen, nicht jedes Gericht einzeln bestätigen | F13, F14, F15 |
| S4 | Adresse von der Straße her, Ort als eigene Angabe, „Meinen Sie …?“, Straßen in der Hörhilfe | F3, F4, F5, F8 |

Der Prüfstand (F10) wächst in jeder Scheibe zuerst: Der neue Fall muss rot sein, bevor gebaut wird. S1 zuerst, weil es die Abbrüche behebt und klein ist.

## Abnahmekriterien

- [x] Eine vom Server bestätigte Adresse führt im selben Gespräch nie zu `zone_unavailable` beim Angebot, gleich wie die KI den Ortsteil schreibt; ändert der Gast die Adresse, wird neu geprüft (S1, Tests mit Datenbank)
- [x] Nach einem unklaren Ortsteil fragt die KI genau einmal nach und nennt die Orte; danach übergibt sie (S1, Tests mit Datenbank)
- [x] Das Protokoll unterscheidet „Name passt nicht“ und „Zone nicht gepflegt“, ohne Straße, Ort oder Rufnummer (S1)
- [x] „Cola“ findet Getränke, die Cola nur als Auswahl führen; bei mehreren fragt die KI nach der Größe (S2, Tests mit Datenbank)
- [ ] Alle Größen der Karte und auch Namen unter vier Buchstaben stehen in der Hörhilfe, auch bei einer Karte mit mehr als 100 Namen
- [ ] Die Frage nach der Größe nennt keine Maße, außer der Gast fragt danach
- [ ] Mehrere Gerichte in einem Satz bestätigt die KI zusammen; nachgefragt wird nur, was unklar ist
- [ ] Nennt der Gast Straße und Ort in einem Satz, fragt die KI weder nach Ort noch nach Postleitzahl
- [ ] Liegt die Straße in mehreren Orten des Liefergebiets, fragt die KI nach dem Ort, nicht nach der Postleitzahl
- [ ] Vor dem Ja hört der Gast immer Straße und Ort — S2b: ja, sobald der Ort im Entwurf steht; der Rest kommt mit S4
- [ ] Zwei-Tenant-Test: Keine Straße und kein Ort aus dem Gebiet eines anderen Restaurants
- [ ] Der Prüfstand enthält je einen Fall zu F1, F2, F5 und F6, vorher rot
- [ ] Zwei echte Testgespräche mit Lieferung enden mit einer angelegten Bestellung

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Schnitt je Scheibe; wo die geprüfte Adresse je Gespräch liegt (ADR 0053, 0068) |
| 2 | `tdd-guide` | Tests zuerst für Zonen- und Gerichtssuche |
| 3 | `voice-integrator`, Skill `fluvo-voice` | Vorlage, Sätze, Hörhilfe, Prüfstand |
| 4 | `tenant-isolation-guard`, `compliance-guard`, `code-reviewer` | Straßen je Restaurant, Protokoll ohne Personendaten, Diff |

## Schritte

1. Scheiben nacheinander, S1 zuerst; je Scheibe ein kurzer Plan, dann die Phasen 2 bis 5 und ein Pull Request als Entwurf. Rückfrage nur, wo eine offene Frage oder eine [FEST]-Entscheidung berührt ist.
2. Messen, wie viele Straßen des Liefergebiets eindeutig zu einem Ort gehören; davon hängt S4 ab. Die Messung liefert nur Zahlen und läuft bei Sirat.
3. Straßen in der Hörhilfe über eine eigene Liste am Knoten „Lieferung“ prüfen (ADR 0068 Punkt 3): Sie nähme der Karte keine Plätze weg.
4. Die offene Zeile zum Ortsteil in [AP-192](AP-192-anrufmanager-ki.md) schließen: FA-01 7b hat sie am 2026-09-23 entschieden.

**Naht zu AP-230 S8** (läuft seit 2026-12-30 gleichzeitig, ebenfalls von Sirat angesagt; damit sind zwei Bau-Pakete offen statt eines):

- S1 und S2 ändern nur den Server: Adress- und Gerichtssuche, Antworten, Protokoll. Keine Datei unter `template/`, keine Datei zur Wunschzeit (`requested-time*`, `quote-summary.ts`). Sie laufen neben S8.1.
- S3 und S4 ändern die Vorlage und kommen nach S8.3 und S8.4, die Version 14 und 15 belegen.
- `tools/voice-bench` ändern beide (dort S8.2): nacheinander, vorher bei der anderen Sitzung nachfragen.

## Plan S1 · Geprüfte Adresse bleibt geprüft

Mit `architect` geklärt am 2026-12-30; Regeln im Nachtrag zu [ADR 0053](../decisions/0053-lieferzone-benannter-ortsteil.md). Keine Migration, keine neue Abhängigkeit, keine Vorlage.

1. **Merken:** Sagt `validate_address` „Liefergebiet“, merkt sich der Server je Restaurant und Anruf die Zone und einen Hash der Straße, im Arbeitsspeicher neben dem Zähler der Rückfragen. Jede neue Prüfung ersetzt oder löscht den Stand, das Gesprächsende löscht ihn. Geht er verloren, fragt die KI nach; ein falscher Ort entsteht nie.
2. **Nutzen:** Bestimmen die Angaben beim Angebot selbst eine Zone, gelten sie. Sonst gilt die bestätigte Zone, wenn Straße und Postleitzahl gleich sind und der Ortsteil fehlt, gleich klingt oder nur ein Teil des Namens ist. Jeder andere unbekannte Ortsteil führt zur Rückfrage, nie still an den alten Ort. Der gespeicherte Entwurf trägt den bestätigten Ort, damit auch die Bestellung.
3. **Nachfragen:** Ein unbekannter Ortsteil auf einer geteilten Postleitzahl ergibt einmal die Frage mit den Orten, beim zweiten Mal die Übergabe. Prüfung und Angebot zählen gemeinsam. Ein doppelter Name und eine nicht gepflegte Zone übergeben weiter sofort.
4. **Protokoll:** `reason` mit `district_unknown`, `name_not_unique` oder `zone_incomplete`, in der Antwort und in der Logzeile. Springt der bestätigte Ort ein, trägt sie `confirmed_place_used`.
5. **Prüfstand:** Postleitzahl mit zwei Ortsteilen, Fälle G21 (F1) und G22 (F2). Im Trockenlauf zeigen sie nur, dass die Fälle lösbar sind. Dass der bestätigte Ort hält und nach einer Rückfrage übergeben wird, belegen die Tests mit Datenbank; im Gespräch erst ein Lauf gegen Retell.

**Bleibt offen für S4:** Ändert der Gast nur den Ort, Straße und Postleitzahl bleiben gleich und die KI gibt den neuen Ort nicht weiter, kann der Server das nicht merken. Erst wenn die Zusammenfassung den Ort nennt, hört der Gast es vor dem Ja.

## Plan S2 · Getränk über seine Sorte finden

Keine Migration, keine neue Abhängigkeit, keine Vorlage. Regel: Es wird nie geraten; passt mehr als eines, fragt die KI.

1. **Nur Getränke.** Der Kern sucht zusätzlich in den Namen der Auswahlmöglichkeiten, aber nur bei Artikeln mit dem vollen Steuersatz (`menu_items.tax_rate = 'standard'`). Das ist das einzige gepflegte Merkmal, das Getränke von Speisen trennt. Nudelsorten und Soßen bleiben außen vor. Auswahlnamen, die mit „mit“ oder „ohne“ beginnen („ohne Eis“), zählen nicht.
2. **Rangfolge.** Der Name eines Gerichts geht vor wie bisher. Erst danach zählen gemeinsam: Namen, die so beginnen, zusammengesetzte Getränkenamen („Wasser“ in „Mineralwasser“) und Sorten. Gleicht eine Sorte dem Gesagten genau („Cola“), zählen „Cola Zero“ und „Cola light“ nicht. Übrige Worte müssen im Namen des Getränks oder seiner Kategorie stehen („Dose Cola“).
3. **Auswahl gleich gesetzt.** Die Antwort trägt `choice_ids` (und beim Treffer `choice_names`), damit die KI sie an `quote_order` weitergibt, auch bei der Rückfrage nach Größe oder Artikel. Bei mehreren Treffern nennt die Frage Artikel und Sorte („Softdrink 0,33 l Cola oder Softdrink 1,0 l Cola“). Klingt eine Sorte nur ähnlich, wird gefragt. Die Worte des Gastes gehen vor: Schickt die KI dazu die Kennung einer anderen Sorte mit, gilt die nur, wenn das Wort auch auf sie passt („Cola“ mit der Kennung von „Cola Zero“).
4. **Ausweg.** Zweites „nicht gefunden“ statt drittes. Klingt das Gesagte nach einem Getränk, fragt der Satz nicht nach der Nummer auf der Karte.
5. **Prüfstand:** ein Getränk, das seine Sorte nur als Auswahl führt, Fall G23.

**Bleibt offen für S3 (Vorlage):** Die Beschreibung von `choice_ids` nennt nur Kennungen „aus einer Rückfrage“. Dort gehört „oder aus dem Ergebnis“ dazu. Bis dahin gilt: Lässt die KI die Sorte beim Angebot weg, fragt der Server nach ihr; falsch gebucht wird nichts.

## Arbeitszyklus (S1)

- [x] 1 · Planen — Plan liegt vor; Freigabe von Sirat am 2026-12-30 mit dem Auftrag (siehe „Entsteht Code?“)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Antworten und Protokoll, Zuordnung mit Datenbank, Merker je Gespräch, Gesprächsablauf über die Schnittstelle, Prüfstand G21 und G22
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — acht Prüfer ohne Vorwissen (Code, Mandantentrennung, Datenschutz, Sicherheit, Datenbank, Typen, verschluckte Fehler, Telefon-KI), Blocker: keine; daraus ergänzt: `confirmed_place_used`
- [x] 5 · Verifizieren — auf dem PC grün: Kurzprüfung, betroffene Tests, alle 51 Datenbank-Testdateien der Telefon-KI, Sicherheit; volle Kette grün am Pull Request [Flovu#478](https://github.com/sirat111/Flovu/pull/478) (Entwurf), Browser-Lauf von Hand ebenfalls grün, beide auf Stand `55eae401`
- [ ] 6 · Vorführen und Sichern — Vorführung von Sirat noch nicht bestätigt, sie wird nachgeholt (`pnpm demo:voice:throwaway`, für S1, S2 und S2b zusammen). Das Mergen ist angesagt, das ersetzt sie nicht. Doku und Skills nachgezogen

## Arbeitszyklus (S2)

- [x] 1 · Planen — Plan liegt vor; Freigabe wie S1
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Suche mit Datenbank und zwei Restaurants, Antwortform, Sätze, Ausweg, Gesprächsablauf über die Schnittstelle, Prüfstand G23
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; kein bestehender Test angepasst außer dem Ausweg (geänderte Anforderung: zweites statt drittes Mal)
- [x] 4 · Prüfen — acht Prüfer ohne Vorwissen wie bei S1, Blocker: keine; daraus ergänzt: mehr Getränkewörter für den Satz des Auswegs
- [x] 5 · Verifizieren — auf dem PC grün: Kurzprüfung, betroffene Tests, 85 Datenbank-Testdateien der Telefon-KI, Sicherheit; volle Kette und Browser-Lauf grün am Pull Request [Flovu#479](https://github.com/sirat111/Flovu/pull/479), Stand `7b900159`
- [ ] 6 · Vorführen und Sichern — mit S1 zusammen, noch nicht bestätigt

## Arbeitszyklus (S2b)

- [x] 1 · Planen — Plan liegt vor; Freigabe wie S1, aus S4 vorgezogen
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Satz mit Ort, längste Angaben, Angebot mit bestätigtem Ort gegen die Datenbank
- [x] 3 · Bauen — Tests grün; ein bestehender Test angepasst (Obergrenze 900 → 1150, geänderte Anforderung: Der Ort kommt dazu)
- [x] 4 · Prüfen — sechs Prüfer ohne Vorwissen (Code, Datenschutz, Sicherheit, Telefon-KI, verschluckte Fehler, Schemas); ein Blocker behoben: Die Obergrenze war zu knapp bemessen, der Längentest rechnet jetzt mit allen Grenzen des Schemas
- [x] 5 · Verifizieren — auf dem PC grün: Kurzprüfung, betroffene Tests, 80 Datenbank-Testdateien der Telefon-KI, Vorführung; volle Kette und Browser-Lauf grün am Pull Request [Flovu#481](https://github.com/sirat111/Flovu/pull/481), Stand `f2feff40`. Danach kam der neue Stand von `main` dazu; dafür zählt der letzte Lauf dort
- [ ] 6 · Vorführen und Sichern — mit S1 zusammen, noch nicht bestätigt

## Plan S2b · Der Gast hört den Ort vor dem Ja

Aus S4 vorgezogen, eigener Pull Request nach S2. Anlass: Der Server trägt den bestätigten Ort selbst ein; einen Irrtum muss der Gast hören, nicht erst der Fahrer bemerken.

1. **Zusammenfassung:** Hat der Gast die Adresse genannt und steht im Entwurf ein Ortsteil, liest die KI ihn mit Straße, Hausnummer und Postleitzahl vor. Fehlt er, bleibt der Satz wie heute; hergeleitet wird nichts.
2. **Gemerkte Adresse:** unverändert nur die Straße. Den Ort zu nennen, ginge über E25 hinaus ([ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md) B5) und wäre eine Frage an den Anwalt (Q10).
3. **Grenzen:** Der Ort steht nur im Satz, in keiner Logzeile und keinem Ereignis. Die Zusammenfassung darf 1150 statt 900 Zeichen lang sein: Mit den längsten erlaubten Angaben sind es mit Ort rund 1100; schon ohne Ort lagen sie über 900, das Angebot wäre dann gescheitert. Gewöhnliche Bestellungen betrifft das nicht.
4. **Naht:** `speech/quote-summary.ts` ändert auch AP-230 S8.1, dort nur die Wunschzeit. Am 2026-12-30 abgesprochen: Die Sitzung gibt die Zeilen zur Adresse frei. S8.1 ist seit dem 2026-12-30 in `main` und hier eingemischt; ein gemeinsamer Test belegt Ort und „so schnell wie möglich“ in einem Satz.

**Bleibt offen für S4:** Gehört die Postleitzahl zu einer einzigen Zone und schreibt die KI beim Angebot keinen Ort, steht keiner im Entwurf, auch nach einer bestätigten Adressprüfung. Dann hört der Gast wie bisher Straße, Hausnummer und Postleitzahl. Das Kriterium „immer Straße und Ort“ ist deshalb erst mit S4 ganz erfüllt. Auch offen: Wie die Stimme einen Zonennamen mit Schrägstrich oder Klammer ausspricht, zeigt erst ein echtes Gespräch.

## Braucht von Sirat

- Messung der Straßen im echten Liefergebiet (Befehl kommt mit S4).
- Ausliefern und Vorlage veröffentlichen, danach Testgespräche: zwei Lieferungen, dazu T5, T7, T8, T9 und T11.
- Merge: Bereiche der Stufe „hoch“ mergt nur Sirat.

## Ergebnis

S1, S2 und S2b sind gebaut und geprüft, aber nicht ausgeliefert. S3 und S4 stehen aus.

- **Adresse:** Eine bestätigte Adresse bleibt bis zur Bestellung bestätigt, auch wenn die KI den Ort danach anders schreibt. Einen unklaren Ort fragt sie einmal nach, statt gleich zu übergeben. Vor dem Ja liest sie den Ort mit vor.
- **Getränke:** „Cola“ und „Wasser“ findet sie auch, wenn die Karte sie nur als Sorte oder als Teil des Namens führt. Beim zweiten „nicht gefunden“ bietet sie einen Ausweg an.
- **Nicht geprüft:** kein echtes Gespräch über Retell; das geht erst nach dem Ausliefern.

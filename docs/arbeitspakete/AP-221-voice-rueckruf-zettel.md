# AP-221 · Anrufmanager KI V5: Rückruf-Zettel, Einwilligung, gemerkte Adresse

- **Status:** in Arbeit
- **Angelegt:** 2026-12-12 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-11 und 2026-12-12; B1, B5, B6, B7 und die Routen nach seinem Ja vom 2026-12-14. Anzeige in `apps/web-staff` nach seinem „Ja, so bauen“ vom 2026-12-14 zum Entwurf, ohne Ton und Zähler; Texte im Inhaber-Bereich nach seinem „Ja, bauen“ vom 2026-12-14; V5.6 angesagt am 2026-12-28, Plan mit P1 bis P4 am selben Tag freigegeben („Ja, so bauen“)
- **Phase:** Sichern
- **Rang:** 2.99594 — Notwendigkeit: ohne Zettel geht ein abgebrochenes Gespräch verloren (ADR 0018)
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-12 · **Fertig am:** —

## Ziel

> Als Mitarbeiter will ich sehen, wenn die KI nicht weiterkommt, damit ich zurückrufen kann.

Gebaut sind Server und Anzeige (V5.1 bis V5.5d): Die KI kann einen Rückruf-Zettel anlegen, er steht am Tablet unter „Zurückrufen“, lässt sich dort in eine neue Eingabe übernehmen oder erledigen und löscht sich nach seiner Frist. Im Inhaber-Bereich steht er in der Datenauskunft und wird mit „Alles löschen“ mitgelöscht. Seit V5.6 ruft die Vorlage (Version 13) es auf und stellt danach durch; live ist sie nicht.

**Vorführung** (nur bei Code): `pnpm serve:callbacks:throwaway` startet die App mit drei offenen und einem erledigten Rückruf (erfundene Daten). `pnpm demo:voice-agent:throwaway` spielt die Übergabe an der Attrappe durch, Gänge 4 bis 8.

## Einordnung

- **Berührt:** [FEST] Regeln 1, 3, 5, 6, 7, 8 · [OFFEN] Q4, Q10 · [ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md), Nachträge zu ADR 0060, 0066 und 0070
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Pflege der zweiten Nummer (AP-230 S1, AP-239), Telefonweg über Twilio (ADR 0067), Wortlaut der Einwilligungsfrage (Anwalt)

## Teilscheiben

| Nr. | Inhalt | Stand | Braucht |
|---|---|---|---|
| V5.1 | Zettel im Kern: anlegen, Bestellung anhängen, erledigen; Löschweg, Auskunft, Löschregister | gebaut | — |
| V5.2 | `escalate_to_human` auf dem Server, 503 bei unklarem Ausgang | gebaut | V5.1 |
| V5.3 | Einwilligung in `create_order` (K20), Fassung der Frage im Nachweis | gebaut | — |
| V5.4 | Gemerkte Adresse (K21): Die KI bekommt nur die Straße, ein Merkmal an `quote_order` genügt (B5); ein „Ja“ am Telefon ersetzt keine andere gemerkte Adresse (B7) | gebaut | — |
| V5.5a | Löschfrist in der täglichen Durchsicht (B1); fehlende Nummer einmal nachtragen (B6) | gebaut | — |
| V5.5b | Routen für Annahme und Inhaber: Zettel lesen, erledigen | gebaut | — |
| V5.5c | Anzeige in der Annahme | gebaut, vorgeführt 2026-12-14 | — |
| V5.5d | Texte im Inhaber-Bereich: 503 beim Löschen, Hinweis auf die Bestellnummer, Zettel in Auskunft, Datei und Löschblatt | gebaut, vorgeführt 2026-12-14 | — |
| V5.6 | Übergabe an einen Menschen in der Retell-Vorlage: Zettel, Satz, Durchstellen (Plan unten) | gebaut, gemergt 2026-12-28, vorgeführt 2026-12-29 | Live schalten: siehe „Bauen und live schalten“ |
| V5.7 | Frage „Soll ich mir … merken?“ in der Vorlage | wartet | Wortlaut vom Anwalt (Q10) |

**Anzeige (V5.5c):** Der Entwurf liegt im Prototyp, `annahme-uebersicht/index.html?state=rueckruf` (eigener Pull Request). Abschnitt „Zurückrufen“ zwischen Jetzt-Leiste und Bestellungen, Einzelheiten im Seitenblatt, „Erledigt“ mit fünf Sekunden „Rückgängig“. Über den Entwurf hinaus: ein Hinweis, wenn die Liste nicht abrufbar ist; eine Meldung nach der Übernahme, was nicht mitkam; ein zweites Übernehmen führt zur selben Eingabe. Wer vor Ablauf von „Rückgängig“ die Ansicht wechselt, den nächsten Zettel öffnet oder die App schließt, hat sich entschieden: „Erledigt“ geht dann sofort hinaus.

## Abnahmekriterien

- [x] Je Gespräch entsteht höchstens ein Zettel, auch bei zwei gleichzeitigen Aufrufen
- [x] Angehängt wird die Bestellung, sonst das gültige Angebot, sonst der Entwurf der KI; keine Notiz und keine Kennung, die die Karte nicht kennt
- [x] Schlechte Argumente der KI kosten nie den Zettel; die Logzeile sagt, dass etwas fehlt
- [x] Ist unklar, ob der Zettel steht, antwortet der Server 503 und meldet es
- [x] Nur ein Mensch kann einen Zettel erledigen
- [x] Löschen und Auskunft per Rufnummer oder Bestellung erfassen den Zettel; das Löschregister kennt ihn bis zum zweiten Ort
- [x] Am Telefon merkt sich flovu eine Adresse nur bei klarem Ja, Lieferung, übermittelter Nummer und bekannter Fassung der Frage; die Bestellung entsteht immer
- [x] Zwei Restaurants sehen nichts voneinander; kein Personendatum in Log oder Meldung
- [x] `pnpm check:throwaway` grün mit der endgültigen Migrationsnummer 0063
- [x] Sirat hat ADR 0074 entschieden (2026-12-14)
- [x] Ein Zettel verschwindet 7 Tage nach „erledigt“, spätestens 30 Tage nach Anlage, mit Eintrag im Löschregister; war er noch offen, gibt es eine Meldung
- [x] Von einer gemerkten Adresse verlässt den Server nur die Straße; Hausnummer, Postleitzahl, Ort, Etage und Name nie
- [x] Eine fehlende Rückrufnummer lässt sich genau einmal nachtragen, nur am offenen Zettel; die Datenbank erzwingt das
- [x] Ein „Ja“ am Telefon lässt eine andere gemerkte Adresse unverändert
- [x] Annahme und Inhaber lesen und erledigen nur die Zettel ihres Restaurants

## Plan V5.6 (freigegeben 2026-12-28)

**Ziel:** Kommt die KI nicht weiter oder will der Gast einen Menschen, legt sie den Rückruf-Zettel an, sagt, was passiert, und stellt an die zweite Nummer durch.

**Ablauf (Vorlage Version 13).** Ein gemeinsamer Übergabe-Knoten ersetzt die vier globalen Enden (Mensch, laufende Bestellung, Beschwerde, nicht verstanden) und das Ende „nicht weitergekommen“:

1. „Einen Moment bitte.“ (S11), dabei `escalate_to_human` mit 4 s und einer Wiederholung.
2. Zettel mit Rückrufnummer → S29, sonst oder ohne Antwort des Servers → S30; beide stellen kalt an `{{transfer_number}}` durch.
3. Scheitert das Durchstellen: S14 bzw. S15, Ende. Kein Weg führt zurück in die Bestellung.

- **Jeder Weg `hand_to_human` und jeder gescheiterte Aufruf** führt dorthin. So docken `large_order`, `preorder_too_far` und `intake_unreachable` (AP-230) ohne Umbau an; ein eigener Satz davor kommt als vorgeschalteter Knoten dazu.
- **Nach dem Ja des Gasts:** Ist unklar, ob die Bestellung steht, oder gibt es schon eine, sagt die KI das zuerst (heutige Endsätze ohne Verabschiedung) und übergibt dann (Studio „Anlegen geprüft“, FA-01 13a). Der Zettel zeigt die Bestellung, falls sie doch angelegt ist.
- **Rabatt, Ausnahme, Storno:** erst „Das kann ich leider nicht zusagen.“, auf Nachdruck „Soll ich Sie mit dem Restaurant verbinden?“ (Studio P6). Dieselbe Frage nutzt AP-230 S8 bei Allergien; die Allergie-Sätze ändert V5.6 nicht (Q120).
- **Was die KI mitgibt:** Grund aus fester Liste ohne `allergy`, genannte Rufnummer, die aufgenommene Bestellung in der Form von `quote_order` ohne Notizen. Ohne sie bliebe der Zettel vor dem ersten Angebot leer (E14).

**Schritte, je ein Entwurfs-PR, alle Stufe hoch.** Gemergt wird auf Sirats Ansage vom 2026-12-28 durch die Hauptsitzung, je Pull Request nach seinem Ja zu den Sätzen über seine Entscheidungen. Alle drei sind seit dem 2026-12-28 in `main` (`f2ec271b`).

| Nr. | Inhalt | Zuerst rot |
|---|---|---|
| 1 | Server, für heutige Anrufe ohne Wirkung: eigene Drossel für die Übergabe; eigene Meldung, wenn auch der zweite Versuch scheitert; erledigter Zettel → `has_callback_number = nein` | Verbrauchte Drossel der Prüfungen sperrt die Übergabe; zweiter Fehlschlag sieht aus wie der erste; erledigter Zettel verspricht Rückruf |
| 2 | Vorlage Version 13 samt `transfer_number` in der Antwort vor dem Abheben, erst sobald beim Restaurant Vorlage 13 oder neuer veröffentlicht ist (sie trägt nur, was die Vorlage benutzt, ADR 0067; P3), Prüfliste und Prüfstand-Fällen: W6, W10, W11, G4, G5, G8, G18 neu; V10a, V10b, Z5 frei; C4, C10, C11 ohne „gilt bis“; C9 wartet auf AP-230 S8 | Je Regel ein absichtlich falscher Ablauf: Durchstellen ohne Zettel davor, Rückruf-Versprechen ohne Nummer, Rückweg in die Bestellung, „verbinden“ an falscher Stelle; Variable fehlt; Nummer nie in Log oder Meldung |
| 3 | Vorführung an der Attrappe, Doku (ADR 0007, 0067, 0068, 0069, 0074, FA-01, FA-03, Studio, Skill `fluvo-voice`) | Der Gang durch den Ablauf kennt Durchstellen nicht |

**Abnahmekriterien**

- [ ] In jedem Fall, in dem die KI heute aufgibt, entsteht zuerst der Zettel, dann wird durchgestellt; scheitert der Zettel, wird trotzdem durchgestellt — geprüft: Reihenfolge und alle Wege dorthin (Regeln `handover_ticket_first`, `handover_from_anywhere`; Gänge 4, 5, 7 und 8 an der Attrappe auf `f2ec271b`); nicht geprüft: das Durchstellen am echten Anschluss
- [ ] Einen Rückruf verspricht die KI nur, wenn ein offener Zettel mit Rufnummer da ist — geprüft: die festen Sätze (Regel `handover_callback_honest`; ein erledigter Zettel ergibt keine Zusage, `handle-escalation.test.ts`); nicht geprüft: was das Sprachmodell frei sagt, der Prüfstand lief nur im Trockenlauf
- [ ] Ein Gast, der mitten in der Bestellung einen Menschen verlangt, hinterlässt seine bisherigen Gerichte auf dem Zettel — geprüft: Mitgegebene Gerichte stehen mit Größe und Menge am Zettel (Gang 5 auf `f2ec271b`); nicht geprüft: ob das Sprachmodell sie wirklich mitgibt, der Gang gibt sie fest vor
- [x] Nie „nicht bestellt“, wenn der Ausgang unklar ist; nie eine zweite Bestellung — Regel `order_outcome_honest`; Wiederholung nach 503 und zwei gleichzeitige Aufrufe ergeben genau eine Bestellung (`voice-retell-create-order*.db.test.ts`)
- [x] Rufnummern stehen in keinem Log, keiner Meldung, keiner Vorlage; zwei Restaurants sehen nichts voneinander — `voice-retell-call-inbound.db.test.ts`, `voice-retell-escalation.db.test.ts`, Schwärzung im Log, Regel `phone_number`; der Notfall-Agent bekommt die zweite Nummer beim Anlegen weiter fest (ADR 0068)
- [ ] Neue Prüfregeln brechen einen falschen Ablauf vor dem Abgleich ab; keine bestehende Regel wird schwächer — geprüft: Vier neue Regeln, je mit absichtlich falschem Ablauf (`retell-setup-check-handover.test.ts`); bei einem Verstoß geht nichts an Retell (`retell-admin.test.ts`); nicht erfüllt nach dem Wortlaut: `handover_promise` lässt zwei feste Sätze zu, die sie vorher verbot (die Frage „Soll ich Sie mit dem Restaurant verbinden?“ und den Rückruf-Satz nach gescheitertem Durchstellen), beide durch neue Regeln abgesichert
- [x] Prüfstand im Trockenlauf ohne Fehler; volle Kette auf GitHub grün; Vorführung von Sirat bestätigt — Trockenlauf ohne Befund (66 Fälle, 2026-12-29), Kette grün auf den gemergten Köpfen, Vorführung von Sirat bestätigt am 2026-12-29

**Bauen und live schalten.** Zum Bauen fehlt nichts. Vor `pnpm voice:publish-agent` (nur Sirat): Server mit V5.5a bis c und Schritt 1 in Programm, Betreiber-Image und Sicherungs-Container ausgeliefert, erst danach die Vorlage (ADR 0074 „Ausrollen“); Q121, Q122 und Q125 geklärt; Testanruf am echten Anschluss. Zurück geht es umgekehrt: erst Vorlage, dann Server.

**Nur am echten Retell prüfbar (Sirat):** ob Twilio das kalte Durchstellen annimmt, welche Nummer das Restaurant sieht, wie lange es klingelt, Verhalten bei Mailbox und bei leerer Zielnummer, ob Retell nach 503 wiederholt, ob die Übergabe ohne weiteres Wort des Gasts greift.

**Naht zu AP-230:** `voice-inbound.ts`, `voice-retell-inbound.ts`, `order-checks.ts`, `throttle-defaults.ts` können beide Pakete ändern; der Grund `intake_unreachable` fehlt noch in der Liste am Zettel. Vorlagen-PRs nacheinander, V5.6 vor S8.

**Entscheidungen von Sirat** (2026-12-28, alle wie empfohlen)

| Nr. | Frage | Entschieden |
|---|---|---|
| P1 | Übergibt die KI in jedem Fall, in dem sie heute aufgibt, auch bei Beschwerde, „nicht verstanden“, technischem Fehler, unklarem Ausgang und „schon bestellt“? | Ja |
| P2 | Verspricht sie auch bei technischem Fehler einen Rückruf, wenn Zettel und Nummer da sind? FA-01 13a (2026-09-23) sagt nein, damals gab es keinen Zettel | Ja, 13a nachziehen |
| P3 | Geht die zweite Nummer je Anruf an Retell, obwohl Q121 und Q125 offen sind? Im Notfall-Agenten steht sie dort schon | Jetzt bauen, erst nach der Klärung live schalten |
| P4 | Zweite Übergabe im selben Anruf, Zettel schon „erledigt“ (Frage 4 unten) | Kein zweiter Zettel: Die KI verspricht dann keinen Rückruf und stellt durch |

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Gelöst mit der Live-Meldung ([AP-067](AP-067-live-meldung.md)): Der Zettel erscheint nach rund einer Sekunde |
| 2 | `fluvo-core-domain`, `fluvo-voice`, `fluvo-multi-tenant`, `fluvo-compliance` | Fachregeln beim Testen und Bauen |
| V5.6 | `retell-architekt`, `voice-integrator`, `compliance-guard`, `planner` | Plan |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

1. Schema, Migration und Datenbank-Regeln des Zettels
2. Kern-Befehle, Löschweg, Auskunft
3. `escalate_to_human` und Einwilligung im Modul `voice` und in der Route
4. Löschregister im Sicherungs-Container und im Nachhol-Befehl
5. Doku, Prüfung, Entwurfs-PR

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; Code-Ansage von Sirat am 2026-12-11/12 für die Teile ohne neue Entscheidung
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 46 Datenbank-, 30 Unit-Tests, weil die Befehle fehlten
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — sechs Prüfer ohne Vorwissen, dazu Nachprüfungen nach den Korrekturen und nach dem Zusammenführen mit `main`; kein Blocker, wichtige Funde mit Test behoben
- [x] 4 · Prüfen (V5.4 bis V5.5b) — fünf Prüfer ohne Vorwissen, kein Datenleck; Funde mit Test behoben (Herkunft der Adresse am Zettel, Hausnummer im Straßenfeld, Teiladressen, Deckel der Liste, fehlende Zwei-Restaurant-Tests)
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün mit Migration 0063 auf dem Stand von `main` samt AP-217 bis AP-220 (2026-12-13: 17.119 Unit-, 6.908 Datenbank-Tests). `pnpm audit --prod`: drei bekannte Meldungen (zwei mittel, eine niedrig) in `@fastify/static`, unverändert zu `main`
- [x] 5 · Verifizieren (V5.4 bis V5.5b) — `pnpm check:throwaway` grün mit Migration 0064 auf dem Stand von `main` (2026-12-14: 17.162 Unit-, 6.973 Datenbank-Tests); `pnpm audit --prod` unverändert
- [x] 4 · Prüfen (V5.5c) — vier Prüfer ohne Vorwissen, kein Blocker; behoben mit Test: Zettel führte zur Eingabe eines anderen Kunden, alter Stand blieb bei kurzen Besuchen unbemerkt, „unvollständig“ und Gründe zum Ort fehlten nach der Übernahme, Fokus ging verloren oder rollte die Seite
- [x] 5 · Verifizieren (V5.5c) — `pnpm check:throwaway` grün (17.292 Einheits-, 6.982 Datenbank-Tests), Browser-Tests `rueckrufe`, `uebersicht`, `heute`, `zurueck-blaetter`, `mehrere-eingaben`, `shell` 87 von 87; nicht geprüft: echtes Tablet, TalkBack, Kontrastdesign. Einmal fielen zwei Tests in `callback-ticket.db.test.ts` an der Sperrfrist von 650 ms, allein und im nächsten vollen Lauf grün
- [x] 6 · Vorführen und Sichern (V5.5c) — von Sirat vorgeführt und bestätigt am 2026-12-14
- [x] 4 · Prüfen (V5.5d) — vier Prüfer ohne Vorwissen, kein Blocker; behoben mit Test: „Alles zu dieser Rufnummer zeigen“ führte bei umgeleitetem Anruf zur Nummer des Restaurants, Blatt und Meldung versprachen bei einem bloßen Rückruf zu viel, Frist der Rückrufe und fehlende Gerichte waren nicht genannt, Vorleser hörte den alten Treffer nach dem Löschen noch einmal, Fokus ging bei gescheiterter Folgesuche verloren
- [x] 5 · Verifizieren (V5.5d) — `pnpm check:throwaway` grün (2026-12-14: 17.312 Einheits-, 6.982 Datenbank-Tests), Browser-Tests `inhaber-kundendaten` und `rueckrufe` 15 von 15; nicht geprüft: echtes Tablet, Vorleser von Hand
- [x] 6 · Vorführen und Sichern (V5.5d) — von Sirat bestätigt am 2026-12-14
- [x] 1 · Planen (V5.6) — von Sirat freigegeben am 2026-12-28
- [x] 2 · Testen zuerst (V5.6, Schritt 1 · Server) — sechs Datenbank- und zwei Unit-Tests rot, weil Drossel, Meldung und Antwort fehlten
- [x] 3 · Bauen (V5.6, Schritt 1) — grün, dazu die Nachbartests der Route
- [x] 4 · Prüfen (V5.6, Schritt 1) — acht Prüfer ohne Vorwissen, kein Blocker. Bekannt und so gelassen: Startet der Server genau zwischen Erstversuch und Wiederholung neu, fehlt die zweite Meldung; die erste kommt
- [x] 5 · Verifizieren (V5.6, Schritt 1) — hier grün: Kurzprüfung, betroffene Tests (327 Dateien ohne, 16 mit Datenbank); volle Kette auf GitHub grün auf `bc0c08b9` und auf dem gemergten Kopf `79bf4bee`
- [x] 6 · Vorführen (V5.6, Schritt 1) — zusammen mit Schritt 3. **Abkürzung:** Sirat hat am 2026-12-28 in der Hauptsitzung angesagt, vor der Vorführung zu mergen; sie bleibt offen und wird nachgeholt. Risiko: Was ihm dort missfällt, braucht einen eigenen Pull Request. Live geht dadurch nichts. Nachgeholt am 2026-12-29 zusammen mit Schritt 3, von Sirat bestätigt
- [x] 2 · Testen zuerst (V5.6, Schritt 2 · Vorlage und Prüfstand) — rot: Vorlage, 74 von 75 neuen Prüfregel-Tests, Eingang (1 Unit-, 9 Datenbank-Tests), Prüfstand (19)
- [x] 3 · Bauen (V5.6, Schritt 2) — Vorlage 13, vier neue Prüfregeln, `transfer_number` vor dem Abheben (bewusst hier statt in Schritt 1: ADR 0067 erlaubt nur Angaben, die die Vorlage nutzt), Prüfstand mit Zettel-Erwartung und neuem Fall Z9
- [x] 4 · Prüfen (V5.6, Schritt 2) — acht Prüfer ohne Vorwissen, kein Blocker. Bekannt: Ein gescheiterter Zettel sieht im Prüfstand aus wie ein Zettel ohne Nummer, den Unterschied decken nur Unit-Tests und Prüfliste; fehlt die zweite Nummer, steht das nur im Log (Frage 10)
- [x] 5 · Verifizieren (V5.6, Schritt 2) — volle Kette auf GitHub grün auf `2b44b352`. Danach nachgebessert, weil die zweite Nummer auch bei älterer Vorlage mitging (gegen P3): acht Tests zuerst rot, dann grün; acht Prüfer erneut, kein Blocker; betroffene Tests grün (370 Dateien ohne, 22 mit Datenbank); volle Kette auf GitHub grün auf dem gemergten Kopf `fa77778e`
- [x] 6 · Vorführen (V5.6, Schritt 2) — zusammen mit Schritt 3. Nachgeholt am 2026-12-29 zusammen mit Schritt 3, von Sirat bestätigt
- [x] 2 bis 4 (V5.6, Schritt 3 · Vorführung und Doku) — vier neue Gänge an der Attrappe; `transfer_number` im Log geschwärzt (Test zuerst rot); sechs Prüfer ohne Vorwissen, kein Blocker
- [x] 5 · Verifizieren (V5.6, Schritt 3) — volle Kette auf GitHub grün auf dem gemergten Kopf `3b164033`; voller Ende-zu-Ende-Lauf grün auf `6bfd80dc`, danach nicht wiederholt
- [x] 6 · Vorführen (V5.6) — von Sirat bestätigt am 2026-12-29 (`pnpm demo:voice-agent:throwaway`, Gänge 4 bis 8, auf dem reparierten Stand), ohne Einwand. Seit `8bbbde8d` (AP-230 S4) brach die Vorführung in Gang 1 ab, weil sie kein Annahme-Tablet anlegte und der Server ohne erreichbares Tablet keine Bestellung annimmt. Repariert: Sie legt eines an und läuft wieder ganz durch, mit derselben Ausgabe wie auf `f2ec271b`

## Braucht von Sirat

Entschieden am 2026-12-14: [ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md) mit allen Empfehlungen (B1 bis B7, Entwurf auf dem Zettel); Annahme und Inhaber sehen und erledigen Zettel; die Anzeige wird im Prototyp entworfen. Offen:

| Nr. | Frage | Empfehlung |
|---|---|---|
| 1 | Kann ein durchgestellter Anruf klingeln, bevor der Zettel am Tablet erscheint? | Erledigt mit [AP-067](AP-067-live-meldung.md): Der Zettel erscheint nach rund einer Sekunde |
| 2 | Eine Kombi steht auf dem Zettel nur als Einzelgerichte | So lassen: Der Zettel sagt „Angaben unvollständig“, der Mensch fragt nach. Nachbauen nur, wenn es im Piloten stört |
| 3 | Ist der Zettel gelöscht, führt eine nur für den Rückruf genannte Nummer nicht mehr zur Bestellung desselben Gesprächs | Nummer nicht an die Bestellung kopieren. Gesucht wird dann über die Bestellnummer, und die Frist der Bestellung gilt. Mit dem Anwalt klären (Q10) |
| 4 | Übergibt die KI im selben Anruf ein zweites Mal, nachdem jemand den Zettel schon auf „erledigt“ getippt hat, steht auf der offenen Liste nichts, obwohl die KI einen Rückruf zusagt. Heute zeigt das nur eine Logzeile | Entschieden, siehe Plan V5.6, P4: kein zweiter Zettel |
| 5 | Die Liste der erledigten Zettel zeigt 7 Tage lang auch Entwurf und Adresse | So lassen: Nach einem Fehltipp auf „erledigt“ braucht der Mensch genau diese Angaben |
| 6 | Soll ein neuer Rückruf einen Ton geben, und wie erfährt es, wer gerade eine Bestellung eingibt? | Entschieden (Sirat 2026-12-16) und mit [AP-067](AP-067-live-meldung.md) gebaut: kurzer, eigener Ton und Zähler an der Leiste, in jeder Ansicht |
| 7 | Womit wird im Laden zurückgerufen? Am Tablet ohne Telefonfunktion bewirkt ein Tipp auf die Nummer nichts | Beim Piloten fragen. Der Entwurf zeigt die Nummer deshalb groß zum Abtippen |
| 8 | Ist die Bestellung zu einem Rückruf angelegt und niemand tippt „Erledigt“, sieht der Zettel unberührt aus; jemand könnte ein zweites Mal anrufen | Im Piloten beobachten. Nachbauen ließe sich „schon übernommen“ am Zettel; dafür müsste der Server die Übernahme kennen |
| 9 | „Rückgängig“ wartet nur bei Bedienung mit der Tastatur; mit Vorleser am Tablet bleiben fünf Sekunden (Barrierefreiheit, WCAG 2.2.1) | Am echten Tablet mit TalkBack prüfen; reicht es nicht, einen Weg „wieder öffnen“ bauen (berührt ADR 0074 B4) |
| 10 | Fehlt die zweite Nummer, hebt die KI nicht ab, der Notfall-Agent nimmt an. Das steht heute nur im Log, niemand wird benachrichtigt | Vor dem Live-Schalten eine Meldung bauen, zusammen mit der Pflege der Nummer (AP-239) |
| 11 | `pnpm voice:publish-agent` veröffentlicht Bestell- und Notfall-Agent zusammen. Wer nach der Auslieferung nur eine neue zweite Nummer live schalten will, schaltet Vorlage 13 mit ein; eine Sperre wegen Q121, Q122 und Q125 gibt es nicht | Bis zur Klärung den Befehl bei echten Restaurants nicht ausführen; ob es einen Weg nur für den Notfall-Agenten braucht, entscheidet Sirat |
| 12 | Nach der Auslieferung gehen geänderte Gerichtnamen nicht mehr von selbst live, auch nicht mit `data_only`, bis Vorlage 13 veröffentlicht ist; steht das länger als einen Tag aus, kommt täglich eine Meldung | So lassen: Preise und Verfügbarkeit kommen je Anruf vom Server, betroffen ist nur die Hörhilfe |

**An den Anwalt:** Frist · muss die Auskunft die gewünschten Gerichte nennen · Grund „Allergie“ als Gesundheitsdatum · Anrufer, die nie bestellt haben · Einwilligung am Telefon ohne Audio · Vorlesen der Straße. Eine erste Einschätzung liegt im Business Brain („Rechtsfragen Telefon-KI“); was daraus am Zettel vor dem ersten echten Anruf zu ändern ist, wird eine eigene Scheibe.

## Ergebnis

**Stand 2026-12-30:** V5.1 bis V5.6 sind in `main`; vorgeführt sind V5.5c, V5.5d und V5.6. Die Vorlage 13 ist nicht live. Offen: vier Abnahmekriterien von V5.6, V5.7 (Wortlaut vom Anwalt) und das Live-Schalten (Q121, Q122, Q125).

Für das Zusammenführen gilt:

- **Migration 0063** folgt lückenlos auf 0062 (AP-218), die auf `main` liegt.
- **Ausrollen:** Programm, Betreiber-Image und Sicherungs-Container gemeinsam ausliefern, bevor der erste Zettel entsteht; danach nicht auf eine Fassung davor zurückrollen (ADR 0074).
- **Mit AP-217 verbunden:** Der Suchschlüssel trägt die Ortsvorwahl, `setTenantAreaCode` stellt auch Zettel um, und die eigene Nummer des Restaurants ist keine Rückrufnummer.
- **Migration 0064** (Nummer einmal nachtragen) folgt auf 0063. V5.1 bis V5.3 sind seit 2026-12-14 auf `main`.
- **Abweichung vom Studio:** Der Satz zur gemerkten Adresse heißt „Soll es wieder an die Adresse {Straße} gehen?“, damit er auch mit „Am Markt“ stimmt (Studio S18: „in die …“).
- **Inhaber-Bereich:** Die Auskunft nennt von einem Rückruf nur die Zahl der Positionen und sagt das offen; ob die Gerichte hineinmüssen, klärt der Anwalt (Q10). Einen Rückruf ohne Rufnummer und ohne Bestellung findet die Suche nicht, die Seite nennt dafür die Frist.
- **Folgen für V5.6:** eigene Drossel für `escalate_to_human`, Meldung beim zweiten gescheiterten Versuch, Form des Entwurfs in der Vorlage; Einzelheiten in ADR 0074 „Folgen“.
- **Offen seit AP-220:** Von einer Kombi stehen die Gerichte auf dem Zettel, nicht die Kombi selbst; Zettel und Logzeile sagen dann, dass etwas fehlt (`incomplete`, `ticket_incomplete`).

# AP-192 · Anrufmanager KI: Telefonbestellung durch die KI (Epic)

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** 2026-12-17
- **Herkunft:** Auftrag Sirat (2026-12-01: „mit dem KI-Modul weitermachen“), Zuschnitt Jarvis
- **Roadmap-Schritt:** 2 (Durchstich-Spur: Voice-Adapter, K4 im Bau) und 4 (zehn Testanrufe)
- **Entsteht Code?** ja — je Scheibe nach Planfreigabe; angesagt für V1 und V2 am 2026-12-01, V3 am 2026-12-04
- **Phase:** —
- **Rang:** 2.995 — Notwendigkeit: zweiter Pilot-Schritt (Sirat 2026-11-13) und das Produktversprechen; erster Schritt Tablet plus Bon läuft (AP-159)
- **Epic:** eigenes Epic, belegt keinen WIP-Platz; jede Scheibe wird bei Freigabe ein eigenes AP
- **In Arbeit seit:** 2026-12-01 · **Fertig am:** —

## Ziel

> Als Restaurant-Inhaber will ich, dass die KI Anrufe annimmt, wenn niemand abhebt, und daraus eine richtige Bestellung mit Bon macht, damit kein Anruf und keine Bestellung verloren geht.

Danach nimmt die KI über Retell einen Anruf an, prüft Artikel, Preise, Adresse und Liefergebiet über unsere eigenen Funktionen, legt nach ausdrücklicher Bestätigung die Bestellung über `createOrder` an, und die Annahme sieht sie sofort. Unklare Fälle gehen an einen Menschen.

**Vorführung:** Sirat bestellt per Web-Call im Retell-Dashboard eine Lieferung. Die Bestellung erscheint mit Marke „· KI“ in der Annahme, der Bon kommt aus dem Drucker, die Summe stimmt mit der Rechnung des Servers überein.

## Einordnung

- **Berührt:** Regel 3 (ein Eingang `createOrder`), Regel 5 (Gehirn vs. Hände), Regel 8 (kein Audio, keine Personendaten in Logs), Regel 9 (Prompt ist nur ein Cache der Speisekarte), Regel 10 (`VoiceProvider`-Adapter) · [STACK] Retell · [ADR 0024](../decisions/0024-whatsapp-bestellkanal.md) (die Prüf-Funktionen aus V1 nutzt später auch WhatsApp) · [ADR 0040](../decisions/0040-quoteorder-eine-rechnung.md) · ADR 0067 (Telefonweg, Entwurf) · [OFFEN] Q1, Q4, Q5, Q6, Q9, Q15, Q83, Q85, Q93
- **Business Brain:** A11/A11b (Entlastung durch die KI), Assumptions Log; `wiki/syntheses/MVP-Scope fluvo.md` (Priorität 1 nach der Basis: KI am Telefon); `outputs/fluvo/experiment/Retell-Testanleitung.md` (Web-Call ohne Nummer); `outputs/fluvo/technik/Twilio-Retell Einrichtung — Anleitung.md` (Twilio wartet auf die Steuernummer)
- **Nicht Teil dieses Epics:** WhatsApp (AP-025, danach), Status-Auskunft am Telefon, weitere Sprachen, Abrechnung der Minuten an das Restaurant (Stripe Meters, Bauschritt 7), Fahrer-Teil

## Scheiben

Reihenfolge nach Abhängigkeit, übernommen aus der Übergabe des Retell-Studios (Phase 9, `retell-ai/flow/bestellung/uebergabe.md` §1, von Sirat am 2026-12-04 freigegeben: „Ja, übernehmen“). Die Kern-Punkte K1–K38 stehen im Studio unter `retell-ai/flow/bestellung/funktionen.md` §6. Jede Scheibe durchläuft den vollen Arbeitszyklus, braucht Sirats Code-Ansage nach Planfreigabe und endet mit einer Vorführung.

| # | Story-Satz | AP | Hängt an |
|---|---|---|---|
| V1 | Als KI will ich Artikel, Preise, Adresse, Liefergebiet, Öffnungszeit und Stammkunden über feste Regeln im Code abfragen, damit ich nie selbst einen Preis oder eine Zone erfinde. | [AP-193](AP-193-voice-pruef-funktionen.md) — **fertig (geprüft) 2026-12-01**, Vorführung von Sirat bestätigt am 2026-12-01 | — |
| V2 | Als Betreiber will ich, dass Retell-Ereignisse und Funktionsaufrufe nur mit gültiger Signatur, dem richtigen Restaurant zugeordnet und ohne Doppelzählung ankommen, damit niemand fremde Anrufe einspielen kann. | [AP-196](AP-196-voice-retell-eingang.md) — **fertig (geprüft) 2026-12-02**, Vorführung von Sirat bestätigt am 2026-12-02 | V1; ADR 0067 |
| V2b | Als Betreiber will ich einen Retell-Agenten per Befehl von einem Restaurant lösen, damit ein falsch zugeordneter Agent sofort keine Anrufe mehr dorthin bringt. | [AP-197](AP-197-voice-agent-widerrufen.md) — **fertig (geprüft) 2026-12-02** | V2 |
| V3a | Als Inhaber will ich, dass die KI meine aktuelle Speisekarte kennt, ohne dass ich sie zweimal pflege, damit sie keine gestrichenen Artikel anbietet. | [AP-202](AP-202-voice-agent-aus-speisekarte.md) — **fertig (geprüft) 2026-12-04**, Vorführung von Sirat bestätigt am 2026-12-04 | V2; Q5 (Messung mit der echten Karte) |
| V3b | Als Inhaber will ich, dass eine Änderung an meiner Speisekarte ohne mein Zutun bei der Telefon-KI ankommt, damit sie keine gestrichenen Artikel anbietet. | [AP-203](AP-203-voice-agent-abgleich.md) — **fertig (geprüft) 2026-12-05** | V3a; zweiter Retell-Schlüssel |
| V4 | Als Anrufer will ich meine Bestellung erst nach einer Zusammenfassung bestätigen, und als Annahme-Kraft will ich sie sofort sehen, damit nichts ohne mein Ja und nichts unbemerkt angelegt wird. | [AP-210](AP-210-voice-angebot-anlegen.md) — in Arbeit | V3b; AP-087 S4-Rest; AP-067 vor echten Anrufen |
| V5 | Als Mitarbeiter will ich sehen, wenn die KI nicht weiterkommt, damit ich zurückrufen kann. Dazu gehören die Einwilligung im Voice-Weg (K20: nur ein klares Ja bei Lieferung mit übermittelter Nummer legt den Kundeneintrag an) und die gemerkte Adresse ohne Adressfelder (K21: pseudonyme `address_ref` je Anruf). Teilscheiben und offene Fragen: AP-221. | [AP-221](AP-221-voice-rueckruf-zettel.md) (in Arbeit) | V4; Q4 |
| V9 | Als Annahme-Kraft will ich, dass ein Stammkunde auch dann erkannt wird, wenn ich seine Nummer ohne Vorwahl getippt habe, damit die KI und ich denselben Kunden finden (K5: `phone_key` ergänzt beim Schreiben die Ortsvorwahl des Restaurants, Migration für alte Schlüssel, nur genauer Treffer; E16, Q93, Q104). | [AP-217](AP-217-voice-ortsvorwahl.md) — fertig (geprüft) | V1; Nachtrag ADR 0066 |
| V3c-a | Als Betreiber will ich vor dem Abheben entscheiden, ob die KI rangeht, damit außerhalb der Öffnungszeit, bei ausgeschalteter KI oder bei Überlast kein Gast im Leeren landet (K1, K2, K3, K25, K28, K31: Webhook vor dem Abheben mit Signatur, Zuordnung über die Rolle in `voice_agents`, höchstens 5 gleichzeitige Anrufe je Restaurant). | [AP-240](AP-240-voice-vor-dem-abheben.md) — **fertig (geprüft) 2026-12-18**, Vorführung von Sirat bestätigt | V3b; AP-230 S1/S2, V6 (Nähte) |
| V3c-b | Als Anrufer will ich auch dann einen Menschen erreichen, wenn der Server von flovu nicht antwortet, damit kein Anruf verloren geht (Notfall-Agent je Restaurant, K22-Notfall; E20, E22). | [AP-239](AP-239-voice-notfall-agent.md) — **fertig (geprüft) 2026-12-18**, Vorführung von Sirat bestätigt | V3c-a; zweite Nummer (Q4/E6) |
| V10 | Als Inhaber will ich Spaß- und Daueranrufer sperren können, damit die KI nicht mit ihnen beschäftigt ist (K38: Sperrliste je Restaurant, nur gehasht, mit Knopf am Tablet; E26). | — | V3c-a |
| V6 | Als Inhaber will ich die KI ein- und ausschalten, und außerhalb der Öffnungszeit soll sie nicht bestellen lassen, damit sie nur arbeitet, wenn ich will. | [AP-236](AP-236-voice-ein-aus.md) — **fertig (geprüft) 2026-12-17**, Vorführung von Sirat bestätigt am 2026-12-17; ausgeliefert zusammen mit V3c-a | V2; Q15, Q83 |
| V11 | Als Betreiber will ich nach jedem Anruf aufräumen und täglich nachkontrollieren, damit keine Daten liegen bleiben und Abweichungen bei Retell auffallen (K14, K29, K30, K33, K34). Pflicht vor echten Anrufen. | [AP-218](AP-218-voice-nach-dem-anruf.md) — fertig (geprüft) | V3b, V4 |
| V8 | Als Anrufer will ich Extras dazu bestellen und Zutaten weglassen können, damit ich am Telefon dasselbe bestellen kann wie im Laden. Die Prüf-Funktionen nennen auch Extras und abwählbare Zutaten als Kandidaten mit Kennung; erst dann nimmt `quote_order` `option_ids` und `removed_ingredient_ids` an. V1 kommt ohne Extras aus (Sirat 2026-12-01). | [AP-219](AP-219-voice-extras-ohne.md) — fertig (geprüft) | V1, V3 |
| V12 | Als Anrufer will ich Kombi-Angebote am Telefon bestellen können, damit ich denselben Preis bekomme wie im Laden (K8: Kombi für die Akteur-Art `voice`, die KI nennt nur die `offer_id`, der Server ordnet zu; E13, E23). | [AP-220](AP-220-voice-kombis.md) — fertig (geprüft) | V4; Nachtrag ADR 0065 |
| V13 | Als Anrufer will ich eine Pizza mit Wunschbelag bestellen können, damit ich nicht die Nummer kennen muss (K7: Server ordnet den günstigsten Weg zu; E18). | — | V4, V8; neuer ADR |
| V7 | Als Gründer will ich zehn Testanrufe nach festem Satz bestehen, erst per Web-Call, dann über die echte Nummer, damit wir dem Piloten die KI zeigen können. Darin auch die offenen Proben am echten Anbieter aus AP-283, AP-284, AP-289 und AP-299. | — | V1–V6; AP-006 (K4), AP-001 Stufe 2 |

**Erster Stand für den Piloten (ADR 0018):** nach V3b und V4 — eine Web-Call-Bestellung erscheint mit „· KI“ in der Annahme, der Bon kommt, die Summe kommt vom Server. Für echte Anrufe zusätzlich V5, V9, V3c, V6, V11 und die Einrichtung ohne Code (Twilio-Trunk K27, Retell-Konto K35–K37, nur mit Sirats Ja).

**Entschieden im Studio, für alle Scheiben:** E9 (E30, Sirat 2026-12-04): Stimme `cartesia-Lina`, Modell gpt-4.1 (`cascading`), Höchstdauer 10 min Bestellung / 2 min Notfall, 5 gleichzeitige Anrufe je Restaurant, Monatsbudget als Betrugsdeckel (setzt Sirat selbst bei Retell). E29 korrigiert: Die gemerkte Adresse (F3) gibt es nur bei `order_type = delivery`, nicht erst nach geprüfter Adresse.

## ADR-Bedarf

Erst mit der jeweiligen Scheibe anlegen (`architect`). Nummern: die nächste freie beim Anlegen; ADR 0068 ist durch die Vorlage (AP-202) belegt.

| ADR | Inhalt | Scheibe |
|---|---|---|
| neu „Angebot und Zettel“ | `quote_id` kanalneutral, Rückruf-Zettel im Kern (K10–K13, K15) | V4, V5 |
| 0067 annehmen und nachziehen | Durchstellen kalt per SIP REFER (E6), Zuordnung über die Agent-ID (E20/E22) | V3c |
| Nachtrag 0066 | Ortsvorwahl beim Schreiben, genauer Treffer (E16, K5) | V9 |
| Nachtrag 0065 | Kombi für die Akteur-Art `voice` (E13, K8) | V12 |
| neu Wunschpizza | günstigster Weg, Server ordnet zu (E18, K7) | V13 |
| Nachtrag 0060 | neue Fehlerarten und Tagessummen (K18, K34) | V11 |

## Abnahmekriterien

- [ ] Alle Scheiben `fertig (geprüft)`
- [ ] Zehn Testanrufe bestanden, Ergebnisse in K4 und K11 nachgezogen
- [ ] Kosten je Minute neu gemessen und gegen die Kostenampel aus dem Briefing §5.4 gelegt (Q9)
- [ ] Vorführung mit Sirat bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skill `fluvo-voice` | jede Scheibe in Schritte von PR-Größe zerlegen |
| 2 | `voice-integrator` + `tdd-guide` | Adapter, Function Calls, Tests zuerst |
| 3 | `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `silent-failure-hunter` | unabhängige Prüfung je nach Scheibe |
| 4 | `doc-updater` + `code-erklaerer` | Sichern |

## Braucht von Sirat

- Ansage „Code“ je Scheibe, nach Planfreigabe (angefragt 2026-12-01)
- Ein Retell-Konto für die Tests (Sandbox, keine echten Kundendaten) — wohl vorhanden aus dem Experiment, bitte bestätigen
- Entscheidungen aus [AP-194](AP-194-voice-entscheidungen.md), spätestens vor V4/V5
- Offen aus V1 ([AP-193](AP-193-voice-pruef-funktionen.md), Ergebnis), noch keiner Scheibe zugeordnet:
  - Prompt-Regel: Die KI beantwortet Rückfragen mit der Kennung, `retry_call` ist begrenzt — in V3b oder V4 aufnehmen.
  - Antwortzeit der Prüf-Funktionen mit der echten Karte messen (bisher 2–38 ms mit kleiner Karte; Q5).
  - Gemerkte Adresse trotz möglicherweise gefälschter Anrufernummer vorlesen: Studio E25 (Straße ohne Hausnummer) ist entschieden, die Bestätigung durch den Anwalt steht aus.
  - ~~Ortsteil fällt bei geteilter PLZ heraus: übergeben oder nachfragen?~~ Entschieden in FA-01 7b (Sirat, 2026-09-23): einmal nachfragen, dann übergeben; umgesetzt in [AP-309](AP-309-telefon-ki-befunde-testgespraeche.md) S1.

## Ergebnis

—

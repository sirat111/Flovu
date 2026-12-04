# AP-192 · Anrufmanager KI: Telefonbestellung durch die KI (Epic)

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** 2026-12-04
- **Herkunft:** Auftrag Sirat (2026-12-01: „mit dem KI-Modul weitermachen“), Zuschnitt Jarvis
- **Roadmap-Schritt:** 2 (Durchstich-Spur: Voice-Adapter, K4 im Bau) und 4 (zehn Testanrufe)
- **Entsteht Code?** ja — Ansage steht aus (je Scheibe nach Planfreigabe)
- **Phase:** —
- **Rang:** 2.995 — Notwendigkeit: zweiter Pilot-Schritt (Sirat 2026-11-13) und das Produktversprechen; erster Schritt Tablet plus Bon läuft (AP-159)
- **Epic:** eigenes Epic, belegt keinen WIP-Platz; jede Scheibe wird bei Freigabe ein eigenes AP
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Restaurant-Inhaber will ich, dass die KI Anrufe annimmt, wenn niemand abhebt, und daraus eine richtige Bestellung mit Bon macht, damit kein Anruf und keine Bestellung verloren geht.

Danach nimmt die KI über Retell einen Anruf an, prüft Artikel, Preise, Adresse und Liefergebiet über unsere eigenen Funktionen, legt nach ausdrücklicher Bestätigung die Bestellung über `createOrder` an, und die Annahme sieht sie sofort. Unklare Fälle gehen an einen Menschen.

**Vorführung:** Sirat bestellt per Web-Call im Retell-Dashboard eine Lieferung. Die Bestellung erscheint mit Marke „· KI“ in der Annahme, der Bon kommt aus dem Drucker, die Summe stimmt mit der Rechnung des Servers überein.

## Einordnung

- **Berührt:** Regel 3 (ein Eingang `createOrder`), Regel 5 (Gehirn vs. Hände), Regel 8 (kein Audio, keine Personendaten in Logs), Regel 9 (Prompt ist nur ein Cache der Speisekarte), Regel 10 (`VoiceProvider`-Adapter) · [STACK] Retell · [ADR 0024](../decisions/0024-whatsapp-bestellkanal.md) (die Prüf-Funktionen aus V1 nutzt später auch WhatsApp) · [ADR 0040](../decisions/0040-quoteorder-eine-rechnung.md) · ADR 0067 (Telefonweg, Entwurf) · [OFFEN] Q1, Q4, Q5, Q6, Q9, Q15, Q83, Q85, Q93
- **Business Brain:** A11/A11b (Entlastung durch die KI), Assumptions Log; `wiki/syntheses/MVP-Scope fluvo.md` (Priorität 1 nach der Basis: KI am Telefon); `outputs/fluvo/experiment/Retell-Testanleitung.md` (Web-Call ohne Nummer); `outputs/fluvo/technik/Twilio-Retell Einrichtung — Anleitung.md` (Twilio wartet auf die Steuernummer)
- **Nicht Teil dieses Epics:** WhatsApp (AP-025, danach), Status-Auskunft am Telefon, weitere Sprachen, Abrechnung der Minuten an das Restaurant (Stripe Meters, Bauschritt 7), Fahrer-Teil

## Scheiben

Reihenfolge nach Abhängigkeit. Jede Scheibe durchläuft den vollen Arbeitszyklus und endet mit einer Vorführung.

| # | Story-Satz | AP | Hängt an |
|---|---|---|---|
| V1 | Als KI will ich Artikel, Preise, Adresse, Liefergebiet, Öffnungszeit und Stammkunden über feste Regeln im Code abfragen, damit ich nie selbst einen Preis oder eine Zone erfinde. | [AP-193](AP-193-voice-pruef-funktionen.md) — **fertig (geprüft) 2026-12-01**, Vorführung von Sirat bestätigt am 2026-12-01 | — |
| V2 | Als Betreiber will ich, dass Retell-Ereignisse und Funktionsaufrufe nur mit gültiger Signatur, dem richtigen Restaurant zugeordnet und ohne Doppelzählung ankommen, damit niemand fremde Anrufe einspielen kann. | [AP-196](AP-196-voice-retell-eingang.md) — **fertig (geprüft) 2026-12-02**, Vorführung von Sirat bestätigt am 2026-12-02 | V1; ADR 0067 |
| V3a | Als Inhaber will ich, dass die KI meine aktuelle Speisekarte kennt, ohne dass ich sie zweimal pflege, damit sie keine gestrichenen Artikel anbietet. | [AP-202](AP-202-voice-agent-aus-speisekarte.md) — **fertig (geprüft) 2026-12-04**, Vorführung von Sirat bestätigt am 2026-12-04 | V2; Q5 (Messung mit der echten Karte) |
| V3b | Als Inhaber will ich, dass eine Änderung an meiner Speisekarte ohne mein Zutun bei der Telefon-KI ankommt, damit sie keine gestrichenen Artikel anbietet. | [AP-203](AP-203-voice-agent-abgleich.md) | V3a; zweiter Retell-Schlüssel |
| V3c | Als Anrufer will ich auch dann einen Menschen erreichen, wenn der Server von flovu nicht antwortet, damit kein Anruf verloren geht (Notfall-Agent je Restaurant und Webhook vor dem Abheben, Studio E4, E20, E22). | — | V3b; zweite Nummer (Q4/E6) |
| V4 | Als Anrufer will ich meine Bestellung erst nach einer Zusammenfassung bestätigen, und als Annahme-Kraft will ich sie sofort sehen, damit nichts ohne mein Ja und nichts unbemerkt angelegt wird. | — | V3; AP-067 (Live-Meldung); Q85, Q93 |
| V5 | Als Mitarbeiter will ich sehen, wenn die KI nicht weiterkommt, damit ich zurückrufen kann. | — | V4; Q4 |
| V6 | Als Inhaber will ich die KI ein- und ausschalten, und außerhalb der Öffnungszeit soll sie nicht bestellen lassen, damit sie nur arbeitet, wenn ich will. | — | V2; Q15, Q83 |
| V7 | Als Gründer will ich zehn Testanrufe nach festem Satz bestehen, erst per Web-Call, dann über die echte Nummer, damit wir dem Piloten die KI zeigen können. | — | V1–V6; AP-006 (K4), AP-001 Stufe 2 |
| V8 | Als Anrufer will ich Extras dazu bestellen und Zutaten weglassen können, damit ich am Telefon dasselbe bestellen kann wie im Laden. Die Prüf-Funktionen nennen auch Extras und abwählbare Zutaten als Kandidaten mit Kennung; erst dann nimmt `quote_order` `option_ids` und `removed_ingredient_ids` an. V1 kommt ohne Extras aus (Sirat 2026-12-01). | — | V1, V3 |

Nach V4 gibt es den ersten Stand, den man dem Piloten zeigen kann (ADR 0018).

## Abnahmekriterien

- [ ] Alle Scheiben V1–V8 `fertig (geprüft)`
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

## Ergebnis

—

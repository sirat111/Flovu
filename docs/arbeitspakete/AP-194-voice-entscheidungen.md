# AP-194 · Voice-Entscheidungen vor dem Bau: Telefonweg und offene Fragen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Vorschlag Jarvis, Anlegen von Sirat bestätigt am 2026-12-01
- **Roadmap-Schritt:** 2
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.99 — Risiko: Twilio fehlt im Repo als Entscheidung und als Unterauftragsverarbeiter; offen Q4, Q83/Q15 (Q85 und Q93 beantwortet)
- **Epic:** — (Klärung für [AP-192](AP-192-anrufmanager-ki.md))
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Gründer will ich die Fragen, an denen der Bau der Telefon-KI hängt, in einer Runde entscheiden, damit die Scheiben V4 bis V6 nicht auf halber Strecke stehen bleiben.

Danach ist der Telefonweg (Twilio → Retell, Übergang per Web-Call) als ADR entschieden, Twilio und Retell stehen als Unterauftragsverarbeiter in den offenen Fragen, und die Produktfragen für den KI-Eingang sind beantwortet oder bewusst vertagt.

## Einordnung

- **Berührt:** [STACK] Retell · Regel 10 · ADR 0067 (Entwurf, `architect`) · [OFFEN] Q1, Q4, Q9, Q15, Q51, Q83, Q85, Q93
- **Business Brain:** `outputs/fluvo/technik/Twilio-Retell Einrichtung — Anleitung.md`; `log.md` 2026-11-30/2026-12-01 (Twilio-Profil wartet auf die Steuernummer); `wiki/syntheses/Rufnummernumleitung Deutschland — Recherche.md`
- **Nicht Teil dieses Pakets:** Gesprächsdesign (AP-006), WhatsApp-Entscheidungen (AP-025), Code, Twilio-Konto einrichten (läuft bei Sirat im Vault)

## Abnahmekriterien

- [ ] ADR 0067 (Telefonweg) von `architect` entworfen, von `compliance-guard` gegengelesen, von Sirat entschieden
- [ ] Twilio und Retell als Unterauftragsverarbeiter in `docs/open-questions.md` geführt (mit Fragen an den Anwalt)
- [ ] Q4 Eskalationsweg (Rückruf-Zettel oder Weiterleitung) entschieden
- [x] Q85 bekannter Lieferort am Telefon: volle Adresse, sonst Übergabe an einen Menschen (Sirat 2026-12-08, Plan V4)
- [x] Q93 Ortsvorwahl je Restaurant entschieden (gebaut in AP-217)
- [ ] Q83/Q15 Verhalten der KI außerhalb der Öffnungszeit entschieden
- [ ] Ergebnisse nachgezogen (`doc-updater`); Aufträge an den Business Brain hier ausformuliert

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | ADR 0067 Telefonweg |
| 2 | `compliance-guard` | Unterauftragsverarbeiter, Rufnummer, kein Audio |
| 3 | Jarvis + Sirat | Entscheidungsrunde, je Frage eine Empfehlung |
| 4 | `doc-updater` | Fragen, ADR-Status, Roadmap |

## Braucht von Sirat

- Eine Entscheidungsrunde, etwa 30 Minuten (angefragt 2026-12-01)
- Ob der Pilot die Q4-Frage schon beantwortet hat

**Schon entschieden (Sirat 2026-12-01, bei der Planfreigabe von AP-193):** Die KI bekommt von einem gemerkten Kunden nur die Adresse zum Vorlesen, nie den Namen (zu F5, Kandidat Q105).

**Schon entschieden (Sirat 2026-12-08, Freigabe Plan V4):** Q85 wie oben; E7 aus dem Studio (Angebots-Nummer im Kern) gilt als entschieden; Testanrufe laufen über ein eigenes Test-Restaurant mit eigenem Agenten.

**Nachzuziehen, wenn die WhatsApp-Sitzung ADR 0024 abschließt:** Kandidat Q56 (Ort der gemeinsamen Prüf-Funktionen) ist durch den Plan von AP-193 beantwortet: Abfragen im Kern, Sprechtexte im Modul `voice`. Dazu ADR 0040 „Offene Folgepunkte“ (`item_index` für Voice), sobald AP-193 fertig ist. Kandidat Q104 (eigene Nummer des Restaurants als Anrufernummer) gehört zu V2 oder V4.

## Ergebnis

—

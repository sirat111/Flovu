# AP-237 · Anrufmanager KI: Name und Sprechpausen

- **Status:** in Arbeit
- **Angelegt:** 2026-12-17 · **Zuletzt geändert:** 2026-12-17
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Sirat 2026-12-17 (gebaut und von ihm gemergt mit Flovu#351)
- **Phase:** Sichern
- **Rang:** 2.995965 — Risiko: verlorene Bestellungen; Pflicht vor den weiteren Testgesprächen und vor echten Gästen
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-17 · **Fertig am:** —

## Ziel

> Als Anrufer will ich meinen Namen in Ruhe sagen können, auch mit einer Sprechpause, damit meine Bestellung nicht an einer Schleife von Rückfragen scheitert.

In den zwei Testgesprächen zu AP-233 antwortete die KI sofort, sobald der Gast beim Namen kurz stockte. Ein Gespräch brauchte dafür vier Schleifen, das andere endete ohne Bestellung. Am echten Telefon wäre das eine verlorene Bestellung.

**Vorführung** (nur bei Code): Sirat führt ein Testgespräch und nennt seinen Namen mit einer Sprechpause; die Bestellung kommt an.

## Einordnung

- **Berührt:** [FEST] Regel 5 (der Server entscheidet, nicht die KI) · [STACK] Retell hinter `VoiceProvider`, ADR 0068 (neue Vorlagen-Version; die Wartezeit-Entscheidung im Nachtrag vom 2026-12-16 wird neu bewertet) · [OFFEN] nichts
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Sprachmodell und Stimme (E9), Durchstellen, Regeln vor echten Gästen (AP-230)

## Abnahmekriterien

- [ ] Die Ursache des Abbruchs im zweiten Testgespräch ist aus dem Server-Protokoll geklärt und hier benannt
- [ ] Macht der Gast beim Namen eine Sprechpause, kommt die Bestellung trotzdem zustande, ohne Schleife von Rückfragen
- [ ] Die Wartezeit ist neu bewertet: Wege mit ihren Folgen für die Gesprächsdauer liegen vor, Sirat hat entschieden
- [ ] Nach einer Größenantwort prüft die KI das Gericht einmal und sagt einmal „notiert“
- [ ] Auf die Frage nach der Karte kommt der Satz zur fehlenden Übersicht, nicht der Satz für fremde Themen
- [ ] Der Umweg nach einer Namenskorrektur („Ist das dann alles?“ und die ganze Zusammenfassung neu) entfällt
- [ ] Neue Vorlagen-Version; Prüfliste und `pnpm check` grün
- [ ] Sirat hat das Testgespräch geführt und bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `retell-architekt`, Skill `fluvo-voice` | Was Retell zum Sprecherwechsel anbietet, Ursache des Abbruchs |
| 2 | `planner` | Schritte von PR-Größe |
| 3 | `tdd-guide`, `voice-integrator` | Tests zuerst, dann Bau |
| 4 | `code-reviewer`, `voice-integrator`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

1. Server-Protokoll der zwei Testgespräche lesen (den Befehl führt Sirat aus): Warum endete das zweite ohne Bestellung, warum drei Prüfungen nach einer Größenantwort?
2. Wege für die Sprechpause mit ihren Folgen aufschreiben, Sirat entscheidet.
3. Plan vom `planner`, Freigabe, dann der Arbeitszyklus.

Beobachtungen ohne eigenes Kriterium: die Rückfrage „Welche Pizza mögen Sie gern?“; ein „Ähm“ in einer Antwort; nach einer mehrdeutigen Angabe („eine Pizza“) nannte die KI beim gewählten Gericht die Größen sofort.

## Arbeitszyklus

Gebaut in einer anderen Sitzung als Vorlage Version 7; die Belege der Zeilen 2 bis 5 stammen aus Flovu#351.

- [ ] 1 · Planen — Freigabe in der bauenden Sitzung; Datum und Wortlaut von dort nachtragen
- [x] 2 · Testen zuerst — laut Flovu#351 je Verhalten zuerst rot
- [x] 3 · Bauen — laut Flovu#351 Tests grün
- [x] 4 · Prüfen — laut Flovu#351 `code-reviewer` (zwei Runden), `voice-integrator`, `compliance-guard`; Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` grün in der CI (Flovu#351, 2026-12-17)
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Ausliefern, abgleichen, veröffentlichen und ein Testgespräch mit Sprechpause beim Namen.

## Ergebnis

Zwischenstand 2026-12-17: Vorlage Version 7 ist auf `main` (Flovu#351), nicht ausgeliefert, nicht vorgeführt. Die Wartezeit gilt jetzt an drei Stellen des Gesprächs, siehe den Nachtrag vom 2026-12-17 in [ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md). Die Abnahmekriterien sind noch nicht einzeln abgehakt; der Umweg nach einer Namenskorrektur und das doppelte „notiert“ sind im Text von Flovu#351 nicht genannt.

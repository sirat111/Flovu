# AP-237 · Anrufmanager KI: Name und Sprechpausen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-17 · **Zuletzt geändert:** 2026-12-17
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.995965 — Risiko: verlorene Bestellungen; Pflicht vor den weiteren Testgesprächen und vor echten Gästen
- **Epic:** AP-192
- **In Arbeit seit:** — · **Fertig am:** —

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

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Ansage, dass Code entstehen darf.
- Den Befehl für das Server-Protokoll ausführen (angefragt 2026-12-17).
- Entscheidung zur Wartezeit, sobald die Wege vorliegen.

## Ergebnis

—

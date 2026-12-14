# AP-225 · Anrufmanager KI: Tagessummen und Meldung teurer Anrufe

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Rest von K34 aus [AP-218](AP-218-voice-nach-dem-anruf.md); Sirat 2026-12-14: „Ja, beides“
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.99598 — Nutzen: zeigt, wie viele Anrufe ohne Bestellung enden; vor echten Anrufen sinnvoll, aber keine Sperre
- **Epic:** AP-192
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich je Tag sehen, was aus den Anrufen geworden ist, damit ich merke, wenn die KI Gäste verliert oder ein Anruf zu viel kostet.

**Vorführung:** Erfundene Anrufe eines Tages in `pnpm demo`, danach die Zeile mit den Summen und die Meldung für einen zu teuren Anruf.

## Entscheidungen

- **Tagessummen (Sirat 2026-12-14):** eine Logzeile je Restaurant und Tag, Tagesgrenze in der Zeitzone des Restaurants. Inhalt: Anrufe, Minuten, Bestellungen, Übergaben, Anrufe ohne Ergebnis. Keine tägliche Nachricht; später im Betreiber-Bereich (AP-205).
- **Teure Anrufe (Sirat 2026-12-04, Studio E30, LF2):** Meldung ab dem Dreifachen eines normalen Bestellanrufs. Der Wert in Cent wartet auf die Messung (Q9, Web-Calls aus AP-210 V4.5b).

## Einordnung

- **Berührt:** [FEST] Regeln 6, 8, 10 · ADR 0060, 0069 · [OFFEN] Q9
- **Business Brain:** Anteil der Anrufe ohne Bestellung: `wiki/syntheses/Provisionsmodell — Prognose KI-Bestellungen.md`
- **Nicht Teil dieses Pakets:** Anzeige im Betreiber-Bereich; Reparatur von Abweichungen bei Retell (nur melden, Sirat 2026-12-14)

## Abnahmekriterien

- [ ] Je Restaurant und Tag genau eine Zeile, auch nach einem Neustart; Uhr hereingereicht, Zeitumstellung getestet
- [ ] Ein Tag ohne Anrufe ist von einem ausgefallenen Lauf zu unterscheiden
- [ ] Test-Restaurants zählen nicht mit
- [ ] Ein Anruf über der Schwelle wird genau einmal gemeldet; ohne gesetzte Schwelle keine Meldung, aber ein Hinweis beim Start
- [ ] Nur Kennungen und Zahlen, kein Personendatum; Zwei-Tenant-Test
- [ ] `pnpm check` grün, Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `fluvo-voice` | Plan |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

Folgt vom `planner`.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Planfreigabe und Code-Ansage; für die Meldung teurer Anrufe zuerst die gemessenen Kosten.

## Ergebnis

—

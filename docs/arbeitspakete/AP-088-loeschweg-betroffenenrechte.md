# AP-088 · Löschweg und Betroffenenrechte

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02, Q45)
- **Roadmap-Schritt:** vor dem Piloten
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 3.52 — Notwendigkeit: Pflicht, bevor echte Kundendaten im System sind
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Restaurant will ich Kundendaten auf Anfrage auskunften und löschen können, damit ich die DSGVO einhalte, ohne den Beleg zu verlieren.

## Einordnung

- **Berührt:** [FEST] Regel 7 (Event-Log unverändert) · [OFFEN] Q45, Q10
- **Business Brain:** Recht und Compliance; hängt an den Antworten von Anwalt und Steuerberaterin
- **Nicht Teil dieses Pakets:** Fristen festlegen — sie bleiben Einstellung, bis der Anwalt geantwortet hat

## Abnahmekriterien

- [ ] Auskunft und Löschung per Rufnummer, auch über gemerkte Orte und Kundeneinträge
- [ ] Löschen entfernt die Personendaten (Klasse a), der Beleg (Klasse b) bleibt
- [ ] Löschfristen laufen als Job, Frist ist Einstellung
- [ ] Löschregister liegt unabhängig von der Datenbank-Sicherung (nur anfügen, nur interne IDs) und wird nach einem Rückspielen vor dem Start angewendet (ADR 0059)
- [ ] Das Löschkonzept nennt die Fehlerprotokolle auf dem Server: keine Löschung je Person, Verfall nach Frist (ADR 0060 Abschnitt 7, Q45)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-compliance` + `planner` | Schnitt und Scheiben |
| 2 | `compliance-guard` + `database-reviewer` | Prüfung |

## Braucht von Sirat

Code-Ansage; Antworten Anwalt zu den Löschfristen (Q10).

## Ergebnis

Wird beim Abschluss ausgefüllt.

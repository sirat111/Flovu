# AP-088 · Löschweg und Betroffenenrechte

- **Status:** in Arbeit
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-19
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02, Q45)
- **Roadmap-Schritt:** vor dem Piloten
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-19 (zusammen mit AP-080: „von vorne bis hinten, Frontend und Backend, alles getestet“; Bau je Scheibe nach Planfreigabe)
- **Phase:** 1 · Planen (freigegeben, Bau nach AP-080)
- **Rang:** 3.52 — Notwendigkeit: Pflicht, bevor echte Kundendaten im System sind
- **Epic:** —
- **In Arbeit seit:** 2026-11-19 · **Fertig am:** —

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
| 1 | `planner`, `architect`, Skill `fluvo-compliance` | Plan, ADR 0066 |
| 2 | Skills `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Mandantentrennung, Oberfläche |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `compliance-guard`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `silent-failure-hunter`, `react-reviewer`, `a11y-architect`, `code-reviewer` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Plan 2026-11-19 (`planner` + `architect`, [ADR 0066](../decisions/0066-kundeneintrag-und-loeschweg.md), Entwurf). Folgt auf [AP-080](AP-080-adresse-merken.md). Je Scheibe eigener Zweig und PR; Mergen durch Sirat.

| # | Scheibe | Story | Vorführung |
|---|---|---|---|
| 4 | Prototyp-Seite „Kundendaten“ im Inhaber-Bereich | Als Inhaber will ich eine Seite für Auskunft und Löschung, damit der Bau ein abgestimmtes Vorbild hat. | Sirat sieht die Seite im Prototyp |
| 5 | Löschweg im Kern + Löschregister | Als Restaurant will ich Personendaten löschen, ohne den Beleg zu verlieren, und jede Löschung sofort im Register festhalten. | Testlauf: Daten weg, Beleg da, Registereintrag da, Bestellung erscheint als „gelöscht“, nicht als kaputt (Q84) |
| 6 | Auskunft und Löschung per Rufnummer oder Bestellnummer (API) | Als Inhaber will ich zu einer Rufnummer alles sehen und löschen können, damit ich Art. 15 und 17 erfülle. | Auskunft als Anzeige und Datei; Löschen mit Bestätigung |
| 7 | Inhaber-Oberfläche „Kundendaten“ | Als Inhaber will ich Auskunft und Löschung selbst auslösen und die Löschfrist sehen. | Am Gerät, gegen den Prototyp abgeglichen, Playwright |
| 8 | Löschfrist als tägliche Durchsicht | Als Restaurant will ich, dass Abgelaufenes von selbst gelöscht wird (Vorgabe 24 Monate, Einstellung). | Testlauf mit hereingereichter Uhr |
| 9 | Register zum zweiten Ort schieben | Als Betrieb will ich jede Löschung binnen Minuten verschlüsselt außerhalb des Servers haben, mit Alarm bei Stau. | Testserver: Löschung → Objekt bei OVH |
| 10 | Register nach Rückspielen anwenden + Anleitung | Als Betrieb will ich nach einem Rückspielen vor dem Start alle Löschungen nachholen. | Rückspiel-Probe: gelöschter Kunde bleibt gelöscht; Ernstfall-Anleitung Schritt 6/7a nachgezogen; Löschkonzept nennt die Fehlerprotokolle |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-19 (alle Empfehlungen aus ADR 0066)
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Code-Ansage; Antworten Anwalt zu den Löschfristen (Q10).

## Ergebnis

Wird beim Abschluss ausgefüllt.

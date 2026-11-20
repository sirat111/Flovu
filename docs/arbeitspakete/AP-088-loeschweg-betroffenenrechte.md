# AP-088 · Löschweg und Betroffenenrechte

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-20
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02, Q45)
- **Roadmap-Schritt:** vor dem Piloten
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-19 (zusammen mit AP-080: „von vorne bis hinten, Frontend und Backend, alles getestet“; Bau je Scheibe nach Planfreigabe)
- **Phase:** 6 · Vorführen und Sichern — abgeschlossen
- **Rang:** 3.52 — Notwendigkeit: Pflicht, bevor echte Kundendaten im System sind
- **Epic:** —
- **In Arbeit seit:** 2026-11-19 · **Fertig am:** 2026-11-20

## Ziel

> Als Restaurant will ich Kundendaten auf Anfrage auskunften und löschen können, damit ich die DSGVO einhalte, ohne den Beleg zu verlieren.

## Einordnung

- **Berührt:** [FEST] Regel 7 (Event-Log unverändert) · [OFFEN] Q10, Q94 (Steuerberaterin), Q96 (Anwalt)
- **Business Brain:** Recht und Compliance; hängt an den Antworten von Anwalt und Steuerberaterin
- **Nicht Teil dieses Pakets:** Fristen festlegen — sie bleiben Einstellung, bis der Anwalt geantwortet hat

## Abnahmekriterien

- [x] Auskunft und Löschung per Rufnummer, auch über gemerkte Orte und Kundeneinträge — geprüft für Kundeneinträge und Bestellungen; bekannte Lieferorte (FA-24) **nicht** im Löschweg, offen als Q95
- [x] Löschen entfernt die Personendaten (Klasse a), der Beleg (Klasse b) bleibt — geprüft (DB-Tests, Vorführung)
- [x] Löschfristen laufen als Job, Frist ist Einstellung — geprüft (1–24 Monate, Vorgabe 24, vorläufig nach Anwalt, Q96)
- [ ] Löschregister liegt unabhängig von der Datenbank-Sicherung (nur anfügen, nur interne IDs) und wird nach einem Rückspielen vor dem Start angewendet (ADR 0059) — geprüft in Tests; am Server nicht geprüft (Healthchecks-Check und OVH-Ablaufregel stehen bei Sirat aus)
- [x] Das Löschkonzept nennt die Fehlerprotokolle auf dem Server: keine Löschung je Person, Verfall nach Frist (ADR 0060 Abschnitt 7, Q45) — geprüft (ADR 0066 Abschnitt 8)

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

| # | Scheibe | Story | Stand |
|---|---|---|---|
| 4 | Prototyp-Seite „Kundendaten“ im Inhaber-Bereich | Als Inhaber will ich eine Seite für Auskunft und Löschung, damit der Bau ein abgestimmtes Vorbild hat. | gemergt |
| 5 | Löschweg im Kern + Löschregister | Als Restaurant will ich Personendaten löschen, ohne den Beleg zu verlieren, und jede Löschung sofort im Register festhalten. | gemergt (#240): `eraseCustomerData`, `deletion_log`, `customer_data.erased` (Q84) |
| 6 | Auskunft und Löschung per Rufnummer oder Bestellnummer (API) | Als Inhaber will ich zu einer Rufnummer alles sehen und löschen können, damit ich Art. 15 und 17 erfülle. | gemergt (#250) |
| 7 | Inhaber-Oberfläche „Kundendaten“ | Als Inhaber will ich Auskunft und Löschung selbst auslösen und die Löschfrist sehen. | gemergt (#250) |
| 8 | Löschfrist als tägliche Durchsicht | Als Restaurant will ich, dass Abgelaufenes von selbst gelöscht wird (Vorgabe 24 Monate, Einstellung). | gemergt (#243): zwei Fristen 1–24 Monate, `GET`/`PUT /api/owner/retention` |
| 9 | Register zum zweiten Ort schieben | Als Betrieb will ich jede Löschung binnen Minuten verschlüsselt außerhalb des Servers haben, mit Alarm bei Stau. | gemergt (#244): minütlicher Schieber, Wächter-Check |
| 10 | Register nach Rückspielen anwenden + Anleitung | Als Betrieb will ich nach einem Rückspielen vor dem Start alle Löschungen nachholen. | gemergt (#244): `register-apply`/`replayErasures`, Ernstfall-Anleitung nachgezogen |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-19 (alle Empfehlungen aus ADR 0066)
- [x] 2 · Testen zuerst — je Scheibe zuerst rot: Löschweg, Löschfrist, Register-Schieber, Rückspielen
- [x] 3 · Bauen — alle Scheiben grün und gemergt (#240/#243/#244/#250)
- [x] 4 · Prüfen — je Scheibe per `/review` ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` und CI grün je Scheibe
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-20 (Pilot-Tablet 1138×712) und selbst ausprobiert

## Braucht von Sirat

Code-Ansage; Antworten Anwalt zu den Löschfristen (Q10).

## Ergebnis

Fertig am 2026-11-20, Vorführung von Sirat bestätigt. Gebaut und gemergt:

- **Löschweg (#240):** `eraseCustomerData` je Rufnummer (Kundeneintrag oder alles) und je Bestellung; löscht nur Klasse a, der Beleg bleibt; offene Bestellungen werden nicht gelöscht; Löschregister `deletion_log` nur mit IDs.
- **Löschfrist (#243):** tägliche Durchsicht, zwei Fristen je Restaurant 1–24 Monate, Vorgabe 24 (vorläufig, Anwalt).
- **Löschregister zu OVH (#244):** minütlicher Schieber mit Wächter-Check; `register-apply` holt Löschungen nach einem Rückspielen nach.
- **Auskunft und Bildschirm (#250):** Inhaber-Seite „Kundendaten“ mit Auskunft (Anzeige und JSON), zwei Löschknöpfen und Löschfristen.

**Offene Reste:** Healthchecks-Check „register“ und OVH-Ablaufregel für `deletion-register/` (Sirat, vor echten Kundendaten); bekannte Lieferorte im Löschweg (Q95); Fristen und Reichweite beim Anwalt (Q10, Q96) und der Steuerberaterin (Q94); Zeile „Wird von selbst gelöscht am“ weggelassen; Durchgang mit Vorleser und 200 % Zoom am echten Tablet nicht geprüft.

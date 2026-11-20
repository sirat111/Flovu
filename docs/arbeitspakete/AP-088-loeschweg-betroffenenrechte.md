# AP-088 · Löschweg und Betroffenenrechte

- **Status:** in Arbeit
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-20
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02, Q45)
- **Roadmap-Schritt:** vor dem Piloten
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-19 (zusammen mit AP-080: „von vorne bis hinten, Frontend und Backend, alles getestet“; Bau je Scheibe nach Planfreigabe)
- **Phase:** 3 · Bauen (Scheiben 5/8/9/10 gemergt; Auskunft-API und Inhaber-Oberfläche folgen)
- **Rang:** 3.52 — Notwendigkeit: Pflicht, bevor echte Kundendaten im System sind
- **Epic:** —
- **In Arbeit seit:** 2026-11-19 · **Fertig am:** —

## Ziel

> Als Restaurant will ich Kundendaten auf Anfrage auskunften und löschen können, damit ich die DSGVO einhalte, ohne den Beleg zu verlieren.

## Einordnung

- **Berührt:** [FEST] Regel 7 (Event-Log unverändert) · [OFFEN] Q10, Q94 (Steuerberaterin), Q96 (Anwalt)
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

| # | Scheibe | Story | Stand |
|---|---|---|---|
| 4 | Prototyp-Seite „Kundendaten“ im Inhaber-Bereich | Als Inhaber will ich eine Seite für Auskunft und Löschung, damit der Bau ein abgestimmtes Vorbild hat. | im Prototyp (dieser Zweig), noch nicht gemergt |
| 5 | Löschweg im Kern + Löschregister | Als Restaurant will ich Personendaten löschen, ohne den Beleg zu verlieren, und jede Löschung sofort im Register festhalten. | gemergt (#240): `eraseCustomerData`, `deletion_log`, `customer_data.erased` (Q84) |
| 6 | Auskunft und Löschung per Rufnummer oder Bestellnummer (API) | Als Inhaber will ich zu einer Rufnummer alles sehen und löschen können, damit ich Art. 15 und 17 erfülle. | **offen** — folgt noch |
| 7 | Inhaber-Oberfläche „Kundendaten“ | Als Inhaber will ich Auskunft und Löschung selbst auslösen und die Löschfrist sehen. | **offen** — folgt noch |
| 8 | Löschfrist als tägliche Durchsicht | Als Restaurant will ich, dass Abgelaufenes von selbst gelöscht wird (Vorgabe 24 Monate, Einstellung). | gemergt (#243): zwei Fristen 1–24 Monate, `GET`/`PUT /api/owner/retention` |
| 9 | Register zum zweiten Ort schieben | Als Betrieb will ich jede Löschung binnen Minuten verschlüsselt außerhalb des Servers haben, mit Alarm bei Stau. | gemergt (#244): minütlicher Schieber, Wächter-Check |
| 10 | Register nach Rückspielen anwenden + Anleitung | Als Betrieb will ich nach einem Rückspielen vor dem Start alle Löschungen nachholen. | gemergt (#244): `register-apply`/`replayErasures`, Ernstfall-Anleitung nachgezogen |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-19 (alle Empfehlungen aus ADR 0066)
- [x] 2 · Testen zuerst — je Scheibe zuerst rot: Löschweg, Löschfrist, Register-Schieber, Rückspielen
- [ ] 3 · Bauen — Scheiben 5/8/9/10 grün und gemergt (#240/#243/#244); Auskunft-API (6) und Inhaber-Oberfläche (7) fehlen noch
- [ ] 4 · Prüfen — gemergte Scheiben per `/review` ohne Vorwissen geprüft, Blocker: keine; Scheiben 6/7 offen
- [ ] 5 · Verifizieren — `pnpm check:throwaway` grün für die gemergten Scheiben; offen für 6/7
- [ ] 6 · Vorführen und Sichern — offen (gemeinsam mit AP-080)

## Braucht von Sirat

Code-Ansage; Antworten Anwalt zu den Löschfristen (Q10).

## Ergebnis

**Entwurf, Stand 2026-11-20.** Gebaut und gemergt:

- **Löschweg (#240):** `eraseCustomerData` mit drei Einstiegen (Rufnummer, Bestellnummer), löscht nur Klasse a tabellen-scharf, der Beleg bleibt; offene Bestellungen werden nie gelöscht; gelöschte Bestellung erscheint als „Kundendaten gelöscht" (`customer_data.erased`, Q84). Löschregister `deletion_log` (nur UUIDs, append-only).
- **Löschfrist (#243):** tägliche Durchsicht im Serverprozess; zwei Fristen je Restaurant 1–24 Monate, Vorgabe und Obergrenze 24, nur verkürzen; Auslöser fest im Code (Kundeneintrag ab letzter Bestellung mit „Ja", Kundendaten ab Bestelldatum); `GET`/`PUT /api/owner/retention`.
- **Löschregister zu OVH (#244):** minütlicher Schieber im Sicherungs-Container, eigener Wächter-Check, Alarm nach 15 Minuten Stau; nach einem Rückspielen holt `register-apply`/`replayErasures` die Löschungen nach; Ernstfall-Anleitung nachgezogen.
- **Werkzeug:** `pnpm test:e2e:throwaway`, `pnpm serve:throwaway`.

**Noch offen:** Auskunft und Löschung als Route und Inhaber-Bildschirm „Kundendaten" (Scheiben 6/7, folgt als eigener PR). Fristen und Reichweite bleiben beim Anwalt (Q10, Q96) und der Steuerberaterin (Q94). Abschluss gemeinsam mit AP-080.

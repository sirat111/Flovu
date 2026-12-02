# AP-197 · Retell-Agent widerrufen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-02 · **Zuletzt geändert:** 2026-12-02
- **Herkunft:** Befund aus der Prüfung von AP-196 (security-reviewer), Zuschnitt Jarvis; Sirat 2026-12-02: „Studio zuerst, hier Kleines“
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-02 (Planfreigabe in dieser Sitzung)
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 2.9953 — Risiko: Ein falsch zugeordneter Agent leitet Anrufe zum falschen Restaurant, und heute lässt er sich nur per Hand-SQL abklemmen
- **Epic:** [AP-192](AP-192-anrufmanager-ki.md)
- **In Arbeit seit:** 2026-12-02 · **Fertig am:** 2026-12-02

## Ziel

> Als Betreiber will ich einen Retell-Agenten per Befehl von einem Restaurant lösen, damit ein falsch zugeordneter Agent sofort keine Anrufe mehr dorthin bringt.

Danach gibt es `pnpm voice:revoke-agent --tenant <id> --agent <id>` als Gegenstück zu `voice:register-agent`. Ein widerrufener Agent wird vom Eingang wie ein unbekannter behandelt: Funktionsaufrufe werden an einen Menschen übergeben, Ereignisse abgewiesen.

**Vorführung:** Im Retell-Abschnitt von `pnpm demo:voice-retell:throwaway` wird der Agent widerrufen; der nächste Funktionsaufruf endet mit der Übergabe an einen Menschen, und ein zweiter Widerruf ändert nichts.

## Einordnung

- **Berührt:** Regel 6 (Widerruf nur unter dem eigenen Tenant, Zwei-Tenant-Test), Migration 0050 (UPDATE nur auf nicht widerrufene Agenten, Widerruf endgültig) · keine [FEST]- oder [OFFEN]-Frage
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Agent neu zuordnen (eine widerrufene ID bleibt belegt), Oberfläche für den Inhaber, Kombis am Telefon (E13, braucht eine Änderung an ADR 0048 und wartet auf Phase 3 des Retell-Studios)

## Abnahmekriterien

- [x] `pnpm voice:revoke-agent` widerruft einen Agenten des angegebenen Restaurants; Ergebnis `revoked`, `not_found` oder `already_revoked`, der erste Zeitpunkt bleibt
- [x] Restaurant B kann den Agenten von A nicht widerrufen und erfährt nicht, dass es ihn gibt (Zwei-Tenant-Test)
- [x] Nach dem Widerruf findet die Zuordnung den Agenten nicht mehr; ein Funktionsaufruf wird an einen Menschen übergeben
- [x] Ungültige Argumente werden mit einer Meldung ohne Werte abgewiesen
- [x] `pnpm check` grün (als `pnpm check:throwaway`)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Umsetzung | nach dem Muster von `voice:register-agent` |
| 3 | `code-reviewer`, `tenant-isolation-guard` | Prüfen ohne Vorwissen |

## Schritte

1. Tests: Modul-Funktion `revokeVoiceAgent(tx, input)` (DB, `fluvo_app`, Zwei-Tenant), Argumente, Ops-Lauf, Eingang nach Widerruf.
2. Bau nach dem Muster von `apps/api/ops/register-voice-agent*.ts` und `packages/modules/voice/src/register-agent.ts`; Script `voice:revoke-agent`, Eintrag in den Einstiegspunkten von `tools/legacy-env`.
3. Vorführung im Retell-Abschnitt.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-02
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 30 (29 an „not implemented“, 1 am fehlenden Wächter für alte Einstellungsnamen)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard` (ohne Vorwissen); Blocker: keine. Hilfetext richtiggestellt (Funktionsaufrufe werden übergeben, nicht abgewiesen); „schon widerrufen“ zählt nur widerrufene Zeilen
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (13 379 Einheits-, 5 100 DB-Tests)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-02; Code-Übersicht und Skill `fluvo-voice` nachgezogen

## Braucht von Sirat

- Den Merge des PR (PR 274 ist gemergt)

## Ergebnis

- `pnpm voice:revoke-agent --tenant <id> --agent <id>` löst einen Retell-Agenten endgültig von seinem Restaurant (`revokeVoiceAgent` im Modul voice, unter `withTenant`). Ergebnisse: `revoked`, `already_revoked` (der erste Zeitpunkt bleibt), `not_found` (auch für einen fremden Agenten, ohne etwas zu verraten), `invalid_agent_id`. Exit-Code 0 auch bei „schon widerrufen“, damit der Befehl wiederholbar ist.
- Danach übergibt der Eingang Funktionsaufrufe des Agenten an einen Menschen, Ereignisse bekommen 404. Die Vorführung steht im Retell-Abschnitt.
- **Retrospektive:** Gut lief, dass das Muster von `voice:register-agent` fast Zeile für Zeile passte. Gebremst hat nichts. Beibehalten: kleine Folgepakete aus Prüfbefunden sofort schneiden.

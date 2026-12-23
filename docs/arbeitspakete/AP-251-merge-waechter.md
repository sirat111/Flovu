# AP-251 · Merge-Wächter: grüne Pull Requests mergen sich selbst

- **Status:** in Arbeit
- **Angelegt:** 2026-12-23 · **Zuletzt geändert:** 2026-12-23
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Sichern
- **Rang:** 2.95495 — Nutzen: kein Warten auf die CI und kein Nachfragen je Pull Request
- **Epic:** —
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** —

## Ziel

> Als Gründer will ich, dass ein Pull Request von selbst gemergt wird, sobald die CI grün ist, damit ich nicht auf jeden Lauf warten muss.

**Vorführung:** Der erste Pull Request nach dem Einbau: Er wird ohne Zutun gemergt, und Jarvis meldet es.

## Einordnung

- **Berührt:** `.claude/rules/git.md` (bisher mergte Sirat selbst)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Dependabot, Ausliefern auf den Server

## Abnahmekriterien

- [x] Nach `gh pr create` oder `gh pr ready` startet der Wächter im Hintergrund, für Bash und PowerShell
- [x] Er mergt nur, wenn alle Prüfungen grün sind, und nur genau den geprüften Commit
- [x] Er mergt nie bei Rot, Entwurf, Konflikt, fremdem Repo oder anderem Ziel als `main`
- [x] Änderungen an der CI selbst (`.github/**`, `tools/merge-gate/**`) bleiben für Sirat liegen
- [x] Liegt der Zweig zurück, holt er `main` herein, höchstens fünfmal
- [x] Jedes Ende meldet er der Sitzung
- [ ] Ein echter Pull Request wurde so gemergt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Regeln, Tests, Hook |
| 2 | `silent-failure-hunter` | Prüfung ohne Vorwissen: falscher Merge, stilles Ende |

## Schritte

1. Regeln als reine Funktion mit Tests, dann Hook und Eintrag in den Einstellungen.
2. Probe gegen GitHub nur lesend, Git-Regeln nachziehen.

## Arbeitszyklus

- [x] 1 · Planen — direkter Auftrag von Sirat am 2026-12-23
- [x] 2 · Testen zuerst — `.claude/hooks/test/pr-merge.test.mjs`, war rot (Wächter fehlte)
- [x] 3 · Bauen — Tests grün
- [x] 4 · Prüfen — `silent-failure-hunter` ohne Vorwissen, keine Blocker; zwei Befunde behoben (Obergrenze für Merge-Versuche, Test des echten Merge-Befehls)
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-23; der Lauf davor war rot durch acht Zeitüberschreitungen in Tests ohne Bezug zum Wächter
- [ ] 6 · Vorführen und Sichern

## Braucht von Sirat

- Bestätigung, sobald der erste Pull Request von selbst gemergt ist

## Ergebnis

Entstanden: `.claude/hooks/pr-merge-guard.mjs`, Regeln in `.claude/hooks/lib/pr-merge.mjs`, Eintrag in `.claude/settings.json`, neue Regel in `.claude/rules/git.md`.

Grenzen:

- Der Wächter lebt nur, solange die Sitzung offen ist; danach von Hand neu starten.
- Ein Arbeitsordner hat ihn erst, wenn er den Stand von `main` mit diesem Paket enthält.
- Ungeprüft, bis der erste Pull Request durch ist: der echte Merge und das Hereinholen von `main` gegen GitHub.

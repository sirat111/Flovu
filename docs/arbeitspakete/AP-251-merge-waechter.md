# AP-251 · Merge-Wächter: grüne Pull Requests mergen sich selbst

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-23 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95495 — Nutzen: kein Warten auf die CI und kein Nachfragen je Pull Request
- **Epic:** —
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** 2026-12-28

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
- [x] Laufen die Hooks einer Sitzung in älterer Fassung als `main`, meldet das der Sitzungsstart
- [x] Ein echter Pull Request wurde so gemergt, ohne den Wächter von Hand zu starten — Flovu#386, #388, #391 und #396 am 2026-12-24, jeweils nach `gh pr ready`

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
- [x] 2 · Testen zuerst — `.claude/hooks/test/pr-merge.test.mjs`, war rot (Wächter fehlte); für die Warnung `.claude/hooks/test/session-start.test.mjs`, war rot
- [x] 3 · Bauen — Tests grün
- [x] 4 · Prüfen — `silent-failure-hunter` ohne Vorwissen, keine Blocker; zwei Befunde behoben (Obergrenze für Merge-Versuche, Test des echten Merge-Befehls); die Warnung ebenso, keine Blocker, Hinweise eingearbeitet
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-23, erneut mit der Warnung; der Lauf davor war rot durch acht Zeitüberschreitungen in Tests ohne Bezug zum Wächter
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; Beleg sind die vier von selbst gemergten Pull Requests

## Braucht von Sirat

- Nichts mehr.

## Ergebnis

Entstanden: `.claude/hooks/pr-merge-guard.mjs`, Regeln in `.claude/hooks/lib/pr-merge.mjs`, Eintrag in `.claude/settings.json`, Warnung in `.claude/hooks/session-start.mjs`, neue Regel in `.claude/rules/git.md`.

Grenzen:

- Der Wächter lebt nur, solange die Sitzung offen ist; danach von Hand neu starten.
- Er startet nur, wenn der **Hauptordner** ihn enthält. Die Desktop-App lädt Einstellungen und Hooks auch für Sitzungen in Arbeitsordnern von dort ([Claude-Code-Doku](https://code.claude.com/docs/en/worktrees.md#what-worktrees-share-with-the-main-checkout)); gemessen am 2026-12-23. Deshalb sprang er bei Flovu#379 und Flovu#380 nicht an; von Hand gestartet hat er beide gemergt.
- Seitdem warnt `.claude/hooks/session-start.mjs`, wenn dem Hauptordner Hook-Änderungen aus `main` fehlen, und `rules/git.md` nennt den Handstart. Auch die Warnung wirkt erst, wenn der Hauptordner sie enthält; die Regel wirkt sofort, sie kommt aus dem Arbeitsordner. Verglichen wird mit dem zuletzt geholten `origin/main`; ohne `git fetch` nach einem Merge bleibt sie still.
- Geprüft: Mit aktuellen Hooks springt der Wächter in einer Test-Sitzung nach einem nachgestellten `gh pr create` von selbst an und meldet sich, mit dem heutigen Hauptordner nicht.
- Selbststart an echten Pull Requests aus der Desktop-App: belegt am 2026-12-24. Ungeprüft bleibt das Hereinholen von `main` gegen GitHub.

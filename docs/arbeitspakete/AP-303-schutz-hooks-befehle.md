# AP-303 · Schutz-Hooks lesen Befehle vollständiger

- **Status:** in Arbeit
- **Angelegt:** 2026-12-27 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-27
- **Phase:** Sichern
- **Rang:** 2.961 — Risiko: Seit AP-300 ist die Prüfung vor dem Hochladen die wichtigste Kontrolle auf dem PC
- **Epic:** —
- **In Arbeit seit:** 2026-12-27 · **Fertig am:** —

## Ziel

> Als Sirat will ich, dass die Schutz-Hooks einen Befehl so lesen, wie die Shell ihn ausführt, damit kein gefährlicher Git-Befehl und kein ungeprüftes Hochladen durchrutscht.

Die Prüfer zu [AP-300](AP-300-pruefkette-auf-github.md) fanden sechs seltene Schreibweisen und Zustände, die schon vorher bestanden. Dieses Paket schließt sie.

**Vorführung:** Eine Liste seltener Schreibweisen läuft gegen die Sperren, vorher und nachher. Dazu Commit-Texte, die gesperrte Befehle nur nennen: Sie gehen weiter durch.

## Einordnung

- **Berührt:** [FEST] nichts · [STACK] nichts · [OFFEN] nichts
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** neue Sperren; Schutz gegen jemanden, der die Hooks absichtlich umgeht

## Abnahmekriterien

- [x] Alle sechs Funde haben einen Test, der vorher rot war
- [x] Beide Sperren sind geprüft: gefährliche Befehle und Hochladen
- [x] Texte, die gesperrte Befehle nur nennen, lösen nichts aus
- [x] Der Merge-Wächter nutzt denselben Zerleger, ohne eigene Sonderregeln
- [x] `pnpm check:quick` und `pnpm test:affected` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Tests und Umbau |
| 2 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Weg stand im Auftrag, Sirat hat den Beginn am 2026-12-27 freigegeben
- [x] 2 · Testen zuerst — 104 neue Tests waren rot, weil die Sperren durchließen
- [x] 3 · Bauen — alle Hook-Tests grün, Typen und Lint ohne Meldung
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `silent-failure-hunter` ohne Blocker
- [x] 5 · Verifizieren — Kurzprüfung und betroffene Tests grün, volle Kette an [Flovu#441](https://github.com/sirat111/Flovu/pull/441) grün
- [ ] 6 · Vorführen und Sichern — gemergt am 2026-12-27; offen: Sirats Bestätigung der Vorführung

## Braucht von Sirat

- **Vorführung bestätigen:** Acht Fälle, die vorher durchgingen, sind jetzt gesperrt. Ein Commit-Text, der so etwas nur nennt, und ein normales Hochladen gehen weiter durch.

## Ergebnis

- **Zerleger** (`.claude/hooks/lib/shell-command.mjs`): liest jeden Text in der Schreibweise der Shell, die ihn ausführt. Beide Sperren und der Merge-Wächter nutzen ihn, dessen eigene Sonderregeln sind weg.
- **Eine Sperre, die nicht prüfen kann, hält an**, statt den Aufruf durchzulassen.
- **Über die sechs Funde hinaus** geschlossen: ein verwandter Fund am Zerleger und das Verhalten bei einem Absturz.

**Geprüft gegen PowerShells eigenen Zerleger** an 5.763 Zufallsbefehlen: vorher 1.527 übersehen, jetzt keiner. An 113.861 echten Befehlen aus früheren Sitzungen keine neue und keine weggefallene Sperre.

**Die sechs Funde:** Zuweisung und Block in PowerShell, Aufruf über `cmd`, ein Text aus Bash an PowerShell, ein Backtick am Zeilenende, eine unlesbare Hook-Eingabe. Die Fälle stehen als Tests in `.claude/hooks/test/`.

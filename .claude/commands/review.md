---
description: Prüft die aktuellen Änderungen mit den passenden flovu-Reviewern
argument-hint: [Pfad oder Zweig, optional]
---

Prüfe die aktuellen Änderungen ($ARGUMENTS, sonst `git diff` inkl. gestageter Dateien).

1. `node tools/review-proof/cli.mjs plan` nennt die nötigen Prüfer und den Stand, den sie prüfen (Zuordnung: `.claude/hooks/lib/reviewers.json`, nur dort).
2. Starte sie parallel, jeden ohne Vorwissen.
3. Fasse zusammen: Blocker zuerst, dann Wichtiges, dann Hinweise — jeweils mit Datei:Zeile. Doppelte Befunde zusammenführen.
4. Sag klar, ob die Änderung so eingecheckt werden kann.
5. Ändert sich danach etwas, das einen Prüfer angeht, wieder bei 1 beginnen. Das letzte Ergebnis jedes Prüfers mit dem Befehl aus `plan` eintragen, sobald es den Pull Request gibt: Ohne Nachweis kein Merge.

Ändere nichts, bevor ich es sage.

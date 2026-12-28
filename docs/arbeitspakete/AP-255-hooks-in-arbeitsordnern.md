# AP-255 · Schutz-Hooks greifen auch in Arbeitsordnern

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-23 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Auftrag Sirat (Audit Dezember, Etappe 2)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95497 — Risiko: Die Sperren gegen Geheimnisse, Personendaten im Log und falsche Importe wirkten dort nicht, wo gearbeitet wird
- **Epic:** —
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** 2026-12-28

## Ziel

> Als Gründer will ich, dass die Sperren überall gelten, wo Agenten arbeiten, damit weder Arbeit noch Zugangsdaten verloren gehen.

**Vorführung:** Derselbe verbotene Import wird im Hauptordner und im Arbeitsordner gesperrt.

## Einordnung

- **Berührt:** `.claude/hooks/`, `.claude/rules/git.md`
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Schreiben per Shell an den Schreib-Sperren vorbei, Rückfrage vor `gh pr merge`, die Schnellprüfung am Ende einer Aufgabe

## Abnahmekriterien

- [x] Schreib-Sperre und Prüfung nach dem Schreiben rechnen mit dem Pfad im Arbeitsordner
- [x] Vor einem Commit wird der Ordner geprüft, in dem er stattfindet, auch das, was derselbe Befehl erst vormerkt
- [x] Gesperrt: alles verwerfen bei ungesicherten Änderungen, Zweige mit nirgends gesicherten Commits löschen, gemeinsamen Stash-Stapel leeren, Hochladen auf `main`
- [x] Umgebungsdateien sind für Agenten auch per Shell und außerhalb des Startordners gesperrt
- [x] Texte, die einen gesperrten Befehl nur nennen, lösen nichts mehr aus

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23
- [x] 2 · Testen zuerst — 13 Fälle in `secret-guards` und `post-edit-checks` waren rot; `git-guards.test.mjs` entstand vor dem Umbau
- [x] 3 · Bauen — 754 Hook-Tests grün, auch unter Linux; Gegenprobe mit 1.600 echten Befehlen ohne Absturz und ohne neue Fehlalarme
- [x] 4 · Prüfen — Prüfer ohne Vorwissen, kein Blocker; seine Lücke (`eval`) behoben
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün; verbotener Import im Arbeitsordner vorher erlaubt, jetzt gesperrt
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Nichts mehr.

## Ergebnis

**Ursache:** Alle Arbeitsordner liegen unter `.claude/worktrees/`, und die Hooks nahmen alles unter `.claude/` von der Prüfung aus.

**Grenzen:** Pfade in Variablen (`rm -rf $X`) beurteilt der Wächter nicht. Er schützt vor Versehen, nicht vor Absicht.

**Bewusst weggelassen:** Typprüfung und Modulgrenzen-Lauf nach jeder einzelnen Änderung. Sie kosten 5 bis 35 Sekunden je Änderung; in Arbeitsordnern prüfen das `pnpm check` und die CI.

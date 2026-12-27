# AP-278 · Kurze Prüfung vor dem Hochladen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, freigegeben 2026-12-23)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (ganzes Verbesserungsprogramm)
- **Phase:** Sichern
- **Rang:** 2.954196 — Risiko: Fehler und verbotene Inhalte fallen erst nach dem Hochladen in ein öffentliches Repo auf, rund 20 Minuten zu spät
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-27

## Ziel

> Als Sirat will ich, dass jede Änderung vor dem Hochladen in unter zwei Minuten geprüft wird, damit „fertig“ stimmt und nichts Verbotenes ins öffentliche Repo gelangt.

Ein Befehl, `pnpm check:quick`, prüft nur, was sich gegenüber `origin/main` geändert hat, und nennt alle Funde auf einmal. Ein Hook startet ihn vor jedem `git push` eines Agenten. Dazu fährt `pnpm check` Billiges zuerst und beide Testgruppen auch dann, wenn eine rot ist.

**Vorführung:** In einem Wegwerf-Repo schreibt Jarvis per Befehlszeile einen verbotenen Import und will hochladen. Sirat sieht, dass der Hook anhält und den Fund samt Reparaturhinweis nennt; nach der Korrektur geht der Push durch.

## Einordnung

- **Berührt:** [STACK] ADR 0028 (Prüfkette), Nachtrag 2026-12-25, angenommen · Regeltexte `.claude/rules/git.md`, Skill `fluvo-testlauf`
- **Business Brain:** kein Bezug
- **Stufe:** hoch (Prüfregeln und Hooks) — Sirats Ja zum Merge am 2026-12-25
- **Nicht Teil dieses Pakets:** Berechtigungen, neue Abhängigkeiten, `apps/web-staff`, Merge-Wächter

## Abnahmekriterien

- [x] Ein per Befehlszeile geschriebener Import eines fremden Moduls wird vor dem Hochladen gemeldet — geprüft: Test und Probe mit dem echten Hook in einer Wegwerf-Kopie (angehalten nach 20 s, nach der Korrektur durchgelassen)
- [x] Dauer an fünf echten früheren Änderungen gemessen, alle unter zwei Minuten; die Zeitgrenze steht im Befehl — geprüft: sechs Änderungen, höchstens 36 s (Tabelle unten); Grenze 110 s
- [x] Ein Test prüft, dass der Hook in `.claude/settings.json` eingetragen ist — geprüft, samt Reihenfolge der Zeitgrenzen
- [x] Windows und Linux laufen beide — geprüft: Hook- und Werkzeugtests unter Windows und im Linux-Container (1.142 grün). In der echten CI ungeprüft, weil noch nichts hochgeladen ist
- [x] `pnpm check`: Billiges zuerst, beide Testgruppen laufen, Gesamtergebnis bleibt rot, keine Prüfung fehlt — geprüft: Test, dazu zwei echte Läufe mit einem roten Unit-Test; die DB-Tests liefen zu Ende, Ergebnis rot
- [x] Alle Funde kommen auf einmal; Absturz und Zeitgrenze der Prüfung sind sichtbar — geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skill `fluvo-testlauf` | Plan, Tests, Bau |
| 2 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen: Der Hook entscheidet, was in ein öffentliches Repo gelangt |

## Schritte

1. Inhaltsregeln der Schreib-Sperren in gemeinsame Bausteine unter `.claude/hooks/lib/` ziehen, Verhalten unverändert.
2. `tools/quick-check/`: Änderungen gegenüber `origin/main` lesen, betroffene Prüfungen auswählen, nebeneinander laufen lassen, alles melden.
3. Hook `pre-push-check.mjs`: erkennt `git push`, prüft den Ordner, in dem er läuft.
4. `pnpm check` umordnen, Testgruppen nacheinander ohne Abbruch.
5. Messen: fünf frühere Änderungen; Stilprüfung für `tools/` und `.claude/hooks/`.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23 (ganzes Programm)
- [x] 2 · Testen zuerst — sieben neue Testdateien waren rot, weil die Bausteine fehlten
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `silent-failure-hunter` ohne Vorwissen, Blocker: keine; Lücken bei Nachrichten von Commits und Tags, älteren Zweigen und unlesbaren Ordnern geschlossen und nachgeprüft
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-25 auf dem Stand mit `main`: 23.098 Unit- und Oberflächen-Tests, 8.601 DB-Tests, 805 s; `pnpm audit --prod` ohne Fund. Abweichung: Abdeckung nicht gemessen, weil sie nur `apps/` und `packages/` zählt und dort nichts geändert ist
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-27 ohne Vorführung abgeschlossen

## Braucht von Sirat

- Vorführung ansehen (Ja zum Merge und zum Nachtrag in ADR 0028 liegt vor, 2026-12-25)

## Ergebnis

- **`pnpm check:quick`** (`tools/quick-check/`) prüft, was sich gegenüber `origin/main` geändert hat, und nennt alle Funde auf einmal. **Hook** `.claude/hooks/pre-push-check.mjs` startet ihn vor `git push`. Beschreibung: `docs/entwicklung.md` Abschnitt 3.
- **Regeln an einer Stelle:** `.claude/hooks/lib/forbidden-content.mjs` und `code-patterns.mjs`, benutzt von Schreib-Sperren und Kurzprüfung.
- **`pnpm check`:** Billiges zuerst, Unit- und DB-Tests laufen beide zu Ende. CI und `check:throwaway` rufen dieselbe Kette auf.
- **Start-Hook unter Last (AP-276):** Er wartete fest 5 Sekunden auf Git und verpasste auf einem ausgelasteten Rechner die eigene Frist von 9; der Start-Text nannte dann keinen Grund, und ein Test wurde gelegentlich rot. Er wartet jetzt nur, solange Zeit für die Meldung bleibt. Nachgestellt mit künstlicher Last: vorher 2 von 2 ohne Grund, jetzt 6 von 6 mit dem richtigen, auch bei liegen gebliebener Sperre.

**Dauer** (Sirats Rechner, daneben liefen Prüfer):

| Frühere Änderung | Dateien | Dauer |
|---|---|---|
| Flovu#391 (nur Doku) | 8 | 2 s |
| Flovu#392 | 5 | 8 s |
| Flovu#393 | 15 | 17 s |
| Flovu#404 | 110 | 23 s |
| Flovu#403 | 169 | 34 s |
| Flovu#389 | 13 | 36 s |

**Entscheidungen**

- **Eigener Hook** statt Teil von `pre-bash-guard.mjs`: Der beurteilt jeden Befehl in Sekunden. Liefe ihm die Zeit ab, ließe Claude Code den Befehl ohne Meldung durch, und alle Sperren fielen mit aus.
- **Kurzprüfung abgestürzt oder hängt: anhalten.** Die Inhalte prüft danach niemand mehr, und das Repo ist öffentlich.
- **Einzelnes Werkzeug abgestürzt oder Zeit abgelaufen: durchlassen und melden.** Diesen Teil prüft die CI noch einmal, ohne sie kein Merge.
- **Älterer Zweig ohne den Befehl:** Die Fassung des Hauptordners sucht nur verbotene Inhalte, dann geht der Push mit Hinweis durch.
- **Einchecken und Hochladen in einem Befehl: anhalten.** Der Hook läuft vor der ganzen Zeile und sähe nur den Stand davor.
- **Logs, `console` und Geld** zählen nur in `apps/` und `packages/` ohne Tests: Sonst hätten 11 von 60 früheren Änderungen gestoppt. So sind es 7 von 120. Vier davon löst ein begründender Kommentar im Aufruf; drei (Betreiber-Tabellen ohne `tenant_id`, Code und Test, die eine verbotene Einstellung selbst prüfen) hätten eine eingetragene Ausnahme oder Sirat gebraucht.
- **Stilprüfung für `tools/` und `.claude/`:** aufgenommen sind ESLint-Regeln für grobe Fehler (heute null Funde).

## Reste

- Format und Typen für `tools/` und `.claude/`: 138 von 186 Dateien weichen vom Format ab, die Typprüfung meldet 1.202 Fehler ohne und 4.420 mit strengen Einstellungen. Eigenes Paket, falls gewünscht. Dazu 34 ungenutzte Namen (`no-unused-vars`).
- Nicht erkannt wird ein Push aus einem Skript, über einen Git-Alias oder `cmd /c`; diese Grenze haben die übrigen Befehls-Sperren auch. Ebenso wenig sieht der Hook Git-Einstellungen, die still mehr hochladen (`push.followTags`: Nachrichten von Tags); auf diesem Rechner ist keine gesetzt.
- Zwei langsame Pushes aus verschiedenen Ordnern in einem Befehl teilen sich 125 Sekunden; reicht das nicht, wird angehalten.
- Der Hook wirkt erst, wenn er im Hauptordner auf `main` liegt.

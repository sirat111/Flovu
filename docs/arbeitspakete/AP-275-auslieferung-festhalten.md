# AP-275 · Auslieferung festhalten und alte Fassungen aufräumen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Vorschlag Jarvis (Audit Dezember 2026)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.93979 — Risiko: unklar, welche Fassung beim Restaurant läuft, und die Platte läuft mit jeder Auslieferung voll
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-29

## Ziel

> Als Betreiber will ich nach jeder Auslieferung eine Zeile mit Fassung und Zeit bekommen und jederzeit abfragen können, was läuft, und die Platte soll sich nicht mit alten Fassungen füllen, damit ich im Ernstfall weiß, wo ich stehe.

Bisher stand der Stand nur verstreut in `deploy.log`, und `deploy.sh` löschte nie etwas. Dazu kommt der Türsteher auf 3.7.23 (Sicherheitskorrekturen).

**Vorführung** (nur bei Code): Am Ende von `pnpm check:deploy` stehen die Schritte „deploy D und E“: nach D bleibt alles, nach E ist das Image von C weg, das von B bleibt (ein angehaltener Container hält es), und `status.sh` nennt dieselbe Zeile `Stand: Auslieferung …` wie die letzte Zeile von `deploy.sh`.

## Einordnung

- **Berührt:** [STACK] ADR 0064 Abschnitt 6 (Deploy-Befehl) — Nachtrag 2026-12-24, angenommen; kein [FEST]
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Rückweg auf die dritte Fassung, Aufräumen von Build-Zwischenspeicher oder Volumes, Ausliefern auf den echten Server

## Festgelegt

1. **Stand-Zeile:** `Stand: Auslieferung <Zeit in UTC> app=… ops=… backup=…` bzw. `Stand: Rückweg …`, ohne Uhrzeit davor, immer die letzte Zeile nach Erfolg. Zeit und Images sind genau die der eigenen Zeile in `deploy.log`.
2. **Abfrage:** `deploy/server/status.sh`, nur `FLOVU_DEPLOY_STATE_DIR`: zeigt `release.env`, `release.previous.env`, die letzte erfolgreiche Zeile aus `deploy.log`, einen Fehlschlag danach und zuletzt die Stand-Zeile. „Noch keine Auslieferung …“, wenn es keine gibt; Ende 1 und WARNUNG, wenn die Dateien nicht zusammenpassen.
3. **Reihenfolge der Fassungen:** `deploy.log` von unten nach oben. Erfolgreiche Zeilen (Auslieferung und Rückweg) zählen als Fassung, bis drei verschiedene beisammen sind. Was erst in älteren Zeilen steht, auch aus gescheiterten Läufen, ist alt. Ein Fehlschlag, der jünger ist als die dritte behaltene Fassung, bleibt vorerst.
4. **Sicherungen:** nur Images aus `deploy.log`, nie die der neuen oder vorigen Fassung, nie eines, das ein Container nach Kennung oder Name benutzt, nie mit Zwang. Eine Zeile in fremder Form, ein Image in fremder Form (etwa ohne Digest), eine vorige Fassung außerhalb der drei jüngsten: nichts gelöscht, WARNUNG mit Grund, „Fertig mit Warnung … Aufräumen prüfen“.
5. **Abgebrochener Wechsel:** Solange nicht feststeht, was läuft, liegt `release.switching` im Zustandsordner. `status.sh` meldet dann `Stand: offen …` mit Ende 1 statt der alten Fassung. Lässt sich die Datei nicht schreiben, startet nichts. Ein nicht beschreibbares `deploy.log` hält den Rückfall auf die bisherige Fassung nicht mehr auf.

## Abnahmekriterien

- [x] `deploy.sh` und `rollback.sh` enden nach Erfolg mit genau einer Stand-Zeile; Zeit und Images gleich der Zeile in `deploy.log`; nach Fehlschlag keine
- [x] `status.sh` zeigt den Stand nur lesend, ohne Docker, ohne Pfad und ohne Werte aus `server.env` und Geheimnisdateien; sagt klar, wenn es noch keine Auslieferung gibt
- [x] Bricht ein Lauf mitten im Wechsel ab (Signal, volle Platte), nennt `status.sh` keine Fassung als laufend und warnt
- [x] Nach einer erfolgreichen Auslieferung bleiben laufende, vorige und eine weitere Fassung; ältere eigene Images sind weg, fremde und benutzte bleiben; kein `prune`, kein Zwang
- [x] Scheitert das Aufräumen, bleibt die Auslieferung erfolgreich, mit Warnung und Grund; nach Fehlschlag und Rückweg wird nichts gelöscht
- [x] Reihenfolge nur aus `deploy.log`; ist sie nicht lesbar, wird nichts gelöscht
- [x] Türsteher 3.7.23 mit Digest des Mehr-Plattform-Index aus der Registry; `check:proxy`, `check:server` grün
- [x] Tests in `tools/deploy-check`, `tools/server-check`, `tools/pin-check` grün; `check:deploy`, `check:server-stack` grün gegen echtes Docker
- [x] `pnpm check:throwaway` grün
- [x] Am echten Server einmal ausgeliefert, die Stand-Zeile erschien; ob sie in Sirats Notiz steht, ist nicht geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst, Bau, gezielte Läufe |
| 2 | `code-reviewer`, `security-reviewer` | Prüfung ohne Vorwissen |
| 3 | `architect` | Nachtrag in ADR 0064 |

## Schritte

1. Türsteher anheben, eigener Commit.
2. Tests am Nachbau des Servers: Stand-Zeile, `status.sh`, Aufräumen samt allen Fällen, in denen nichts gelöscht wird.
3. `lib.sh`, `deploy.sh`, `rollback.sh`, `status.sh`; `check:deploy` um die Fassungen D und E erweitert.
4. Laufzettel, `entwicklung.md`, Nachtrag in ADR 0064.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe des Programms am 2026-12-23
- [x] 2 · Testen zuerst — rot belegt (39 Fälle in zwei neuen Testdateien, alle aus fehlender Stand-Zeile, fehlendem `status.sh` oder fehlendem Aufräumen)
- [x] 3 · Bauen
- [x] 4 · Prüfen — drei Prüfer ohne Vorwissen; ein Blocker (nach einem abgebrochenen Wechsel nannte `status.sh` die alte Fassung) behoben und nachgeprüft
- [x] 5 · Verifizieren — volle Kette und `check:deploy` grün
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 abgeschlossen; am echten Server einmal ausgeliefert, die Stand-Zeile erschien

## Braucht von Sirat

- Nach dem Merge bei der nächsten Auslieferung die Zeile `Stand: …` in die eigene Notiz auf dem PC übernehmen, nicht ins Repo.

## Ergebnis

Gebaut am 2026-12-24, zum Mergen freigegeben am 2026-12-25.

- **Dateien:** `deploy/server/lib.sh` (`state_line`, `clean_old_images`), `deploy.sh`, `rollback.sh`, neu `status.sh`; Tests `tools/deploy-check/deploy-state-line.test.mjs` und `deploy-cleanup.test.mjs`, `deploy-switch.test.mjs`, Nachbau um Images und Container erweitert; `check:deploy` mit fünf Fassungen.
- **Doku:** `entwicklung.md`, Notfallplan („Welche Fassung läuft?“, Fall A Schritt 4, Fall D), Ernstfall Schritt 7, `code-uebersicht.md`, Nachtrag in ADR 0064.
- **Nicht geprüft:** am echten Server; dort holt `deploy.sh` die Images aus der Registry, `check:deploy` nimmt lokal gebaute. Ob Docker auf dem Server mit dem klassischen Bildspeicher läuft, ist nicht nachgesehen; die Erkennung benutzter Images greift dann über den Namen und Dockers eigene Weigerung.

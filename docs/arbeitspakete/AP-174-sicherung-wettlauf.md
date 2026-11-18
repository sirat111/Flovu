# AP-174 · Sicherung scheitert zufällig an der Reihenfolge der Prozess-Enden

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-17 · **Zuletzt geändert:** 2026-11-17
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Auftrag aus der Deploy-Sitzung am 2026-11-17 (Fehlerbehebung vor dem zweiten Deployment)
- **Phase:** Sichern
- **Rang:** 2.93955 — Risiko: Deploy und nächtliche Sicherung scheitern zufällig, das zweite Deployment auf dem Testserver ist blockiert
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-17 · **Fertig am:** 2026-11-17

## Ziel

> Als Betreiber will ich, dass eine korrekte Sicherung immer als gelungen gilt, damit Deploy und nächtliche Sicherung nicht zufällig abbrechen.

Die Sicherung (`apps/backup`, ADR 0062) wertete es als Fehler, wenn das Verschlüsseln (`age`) oder die Probe sein Ende meldete, bevor das Ende des Abzugs (`pg_dump`) gemeldet war. Bei kleinen Datenbanken kommt diese Meldung oft in umgekehrter Reihenfolge an, obwohl alles stimmt: `pipeline_failed(encrypt)`, der Deploy bricht ab (CI-Lauf `check-deploy` auf PR #194, zweimal hintereinander).

**Vorführung:** `pnpm check:deploy` läuft grün; ein Test zeigt die schlechte Reihenfolge der Meldungen gezielt und besteht.

## Einordnung

- **Berührt:** [FEST] nichts · [STACK] nichts · ADR 0062 (Sicherung), ADR 0064 (Deploy bricht ohne gelungene Sicherung ab — bleibt so)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Ablauf von `deploy.sh`, echter Server, weitere Sicherungs-Schritte aus AP-157

## Abnahmekriterien

- [x] Ein Test erzwingt ohne Wartezeiten, dass das Ende des Verschlüsselns vor dem Ende des Abzugs gemeldet wird; er war rot und ist grün. — geprüft, gegen `main` rot
- [x] Ein Empfänger, der vor dem Ende des Stroms aufhört, gilt weiter als Fehler (Test). — geprüft; für die Probe mit der Voraussetzung, dass pg_restore ohne vollständiges Archiv nicht mit 0 endet (wie bisher)
- [x] Bisherige Pipeline-Tests bleiben grün (Fehlercodes, Abbruch, kein Hängen). — geprüft
- [x] `pnpm check` bzw. `pnpm check:throwaway` grün, `pnpm check:deploy` lokal grün. — geprüft
- [x] PR offen, CI grün inklusive `check-deploy`. — #195 grün; `check-deploy` lief danach auf #194 und #196 grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis (Seiten-Sitzung) | Test zuerst, Fix |
| 2 | `code-reviewer` | Diff ohne Vorwissen prüfen |
| 3 | `silent-failure-hunter` | Pipeline verschluckt keine echten Fehler |

## Schritte

1. Test mit Ersatz-Kindprozessen (eigene `spawn`-Funktion), der die Meldungen in schlechter Reihenfolge schickt.
2. `runPipeline` entscheidet über „zu früh beendet“ nach dem Ende aller Prozesse anhand von Fakten (Exit-Codes, Ende des Stroms, gescheiterte Schreibvorgänge), nicht an der Reihenfolge.
3. Review, `pnpm check`, `pnpm check:deploy`, PR.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Ursache, Grenzen und „fertig“ aus der Deploy-Sitzung am 2026-11-17
- [x] 2 · Testen zuerst — Ersatz-Prozesse ohne Wartezeiten; rot: korrekte Sicherung als `encrypt`-Fehler, falscher Schritt bei spätem Abzug-Fehler, nicht mehr lesender Empfänger als Erfolg
- [x] 3 · Bauen — Backup-Tests grün (mehrfach wiederholt), Typen und Lint sauber; jede der Prüfungen fällt einzeln durch einen Test auf
- [x] 4 · Prüfen — `code-reviewer` (zwei Runden) und `silent-failure-hunter` ohne Vorwissen; Funde behoben, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün, `pnpm check:deploy` lokal grün; keine neue Abhängigkeit, keine Geheimnisse, keine Personendaten berührt
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-17: zweites Deployment auf dem Testserver mit „Sicherung fertig“ über echte Daten

## Braucht von Sirat

Nichts; Mergen bleibt bei Sirat.

## Ergebnis

- **Ursache bestätigt:** Ein Empfänger, der mit 0 endete, bevor `pg_dump` sein Ende gemeldet hatte, galt als „zu früh“. pg_dump schließt aber erst seine Ausgabe und meldet sich danach von der Datenbank ab; age ist dann oft schon fertig. Bei kleinen Datenbanken fast die Regel.
- **Neu in `apps/backup/src/pipeline.ts`:** Ob ein Empfänger alles bekam, wird an Tatsachen entschieden, die in jeder Reihenfolge gleich ausfallen: kein Byte des Abzugs nach seinem Ende, kein gescheitertes Schreiben in seine Leitung, bei age zusätzlich `writableFinished`. Ein beendeter Empfänger wird sofort abgekoppelt (sonst kann der Abzug ewig auf Platz warten); endet age, ohne das Ende gesehen zu haben, wird sofort abgebrochen.
- **Tests:** Ersatz-Prozesse im Speicher, die sich bei Leitungen wie Node verhalten (`close` einen Umlauf nach `destroy`); acht neue Fälle, fünf davon gegen `main` rot.
- **Geprüft:** `pnpm check:throwaway` grün, `pnpm check:deploy` lokal grün, Backup-Tests unter Linux (node:24) grün.
- **CI-Nachtrag:** Ein Rückstau-Test hing am Standardpuffer von Node (16 KiB in 24.14, 64 KiB in 24.22) und prüfte unter der CI unbemerkt einen anderen Fall. Der Puffer der Ersatz-Leitung ist jetzt fest, Vorbedingungen im Test machen fehlenden Rückstau sichtbar. Keine Lücke im Fix: Bytes, die schon beim Betriebssystem liegen, sieht keine Prüfung von außen; dafür trägt, dass age erst nach dem Ende seiner Eingabe mit 0 endet.
- **Folge-Paket (Vorschlag):** Ein Schreibfehler in die Zwischendatei (etwa volle Platte) lässt den Sicherungs-Prozess abstürzen statt sauber `pipeline_failed(write)` zu melden (`fileClosed` wird erst spät abgewartet). Schon vorher so, nicht Teil dieses Pakets.

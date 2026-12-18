# AP-242 · Testlauf beschleunigen: Oberflächen-Tests und langsame Unit-Dateien

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-18 · **Zuletzt geändert:** 2026-12-18
- **Herkunft:** Auftrag Sirat („AP anlegen“, nach der Messung vom 2026-12-18)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-18 (nur Testcode, Test-Einstellungen und ein Skript-Eintrag, kein Produktcode)
- **Phase:** —
- **Rang:** 2.9549 — Nutzen: kürzere Prüfkette, weniger Stau zwischen parallelen Sitzungen (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-18 · **Fertig am:** 2026-12-18

## Ziel

> Als Gründer will ich, dass `pnpm test` auf meinem Rechner deutlich kürzer läuft, damit ein Paket schneller verifiziert ist und sich parallele Sitzungen seltener in die Quere kommen.

Heute braucht `pnpm test` allein gestartet 5,3 Minuten. Ein Drittel davon geht dafür drauf, für jede der 197 Oberflächen-Testdateien den Code der Browser-Attrappe (jsdom) neu zu laden; bei den Unit-Tests bestimmt eine einzige Datei die Untergrenze. Danach läuft derselbe Testumfang in rund der halben Zeit.

**Vorführung:** Sirat sieht drei Läufe von `pnpm test` hintereinander, alle grün, mit Dauer je Lauf neben dem heutigen Wert, und danach ein grünes `pnpm check`.

## Einordnung

- **Berührt:** ADR 0028 (eine Prüfkette — bleibt unverändert, `pnpm check` fährt weiter alle Tests) · Testregeln („kein roter Test wird passend gemacht“, `.claude/rules/testing.md`) · kein [FEST]/[STACK]/[OFFEN] betroffen
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Ende-zu-Ende-Lauf in der CI auf mehrere Läufe verteilen und die Frage, ob er bei jedem Pull Request mit Code läuft; Abdeckung in der CI messen statt im zweiten lokalen Lauf von `/verify`; Datenbank-Tests; Produktcode; ein automatischer Test für die Wartehilfe des Skills `fluvo-testlauf`. Gemessen und verworfen: die Trennung zwischen Unit-Dateien aufheben (144 statt 193 s, aber 6 Tests rot), „nur betroffene Tests“ (669 von 832 Dateien bei 147 geänderten Dateien), Lint mit vier Fäden (49 s bei 13,9 GB).

## Abnahmekriterien

- [x] Tablet-App und Betreiber-App testen mit `vmThreads`; die Oberflächen-Tests laufen allein in höchstens 70 Sekunden (heute 146)
- [x] Jede Testdatei startet mit frischem Browser-Zustand; Wächter-Tests belegen es und sind bei geteilter Attrappe rot
- [x] Die zwei im Versuch roten Tests sind grün, ihre Erwartungen und der Schutz gegen offene Verlaufsschritte sind unverändert, die Ursache ist benannt
- [x] Kein Test prüft weniger als vorher: `pnpm test` meldet weiter 19.215 bestandene Tests, oder jede Abweichung ist begründet
- [x] Die Wirkung des Aufteilens von `deploy-script.test.mjs` ist gemessen; bringt es weniger als 30 Sekunden, wird es zurückgenommen und der Grund steht im Ergebnis
- [x] `pnpm test` läuft dreimal hintereinander grün und allein in höchstens 3,5 Minuten (heute 5,3); der Speicherbedarf des Laufs ist gemessen — mit Abweichung angenommen (Sirat, 2026-12-18): 200 bis 243 s
- [x] `pnpm lint` läuft mit zwei Fäden und bleibt grün
- [x] `pnpm check` ist grün; die CI ist grün und nicht langsamer als heute (17 bis 20 Minuten)
- [x] Der Skill `fluvo-testlauf` nennt die neuen Messwerte

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` + Skills `fluvo-testlauf`, `fluvo-offline-pwa` | Gegenprobe zuerst, dann Umstellung, Aufteilen und Messen |
| 2 | `code-reviewer` | ohne Vorwissen: prüft kein Test weniger, bleibt die Trennung zwischen Dateien dicht? |
| 3 | `react-reviewer` | Test-Setup der Oberflächen: geteilter Zustand, Verlauf, Speicher |

## Schritte

Stand der Messung (2026-12-18, Sirats Rechner mit 12 Rechenfäden, jeder Lauf allein hinter der Wartehilfe):

| Lauf | Heute | Im Versuch | Befund |
|---|---|---|---|
| `pnpm test` (832 Dateien, 19.215 Tests) | 318 s | — | alle grün |
| Oberflächen-Tests allein, Attrappe je Arbeiter (`--pool=vmThreads`) | 146 s | 41 s | 4.798 von 4.800 grün |
| Unit-Tests allein | 193 s | — | 32 von 623 Dateien brauchen 90 % der Zeit |
| `tools/deploy-check/deploy-script.test.mjs` allein (374 Fälle) | 102 s | — | setzt die Untergrenze der Unit-Tests |
| Lint über das Repo, zwei Fäden (`--concurrency=2`) | 78 s, 5,8 GB | 54 s, 8,9 GB | grün |

Nach dem Bau (2026-12-18, jeder Lauf allein hinter der Wartehilfe, alles grün):

| Lauf | Vorher | Nachher | Befund |
|---|---|---|---|
| `pnpm test`, dreimal | 318 s | 201, 243, 200 s | 879 Dateien, 19.825 Tests; Speicher in der Spitze 8,5 bis 10,8 GB zusätzlich |
| Oberflächen-Tests allein | 146 s | 46 s | 228 Dateien, 5.304 Tests |
| Unit-Tests allein | 193 s | 160 s | 651 Dateien, 14.521 Tests |
| Deploy-Tests allein (374 Fälle) | eine Datei, 136 s | sieben Dateien, 88 s | Angabe `tdd-guide`, unter Last gemessen; danach die zwei größten noch einmal geteilt (neun Dateien) |
| Schutztest der Lösch-Skripte (6 Fälle) im vollen Unit-Lauf | 168 s | 57 s | Kindprozesse laufen nebeneinander statt nacheinander |
| `pnpm check:throwaway` | — | 799 s | grün; darin `pnpm test` 218 s und die DB-Tests 446 s |
| Abdeckung der Tablet-App, `vmThreads` gegen `forks` | 124 s | 67 s | dieselben Werte in allen vier Spalten; Speicher 8,9 statt 3,3 GB zusätzlich |
| CI, Job `check` | 17 min 38 s bis 20 min 8 s | 16 min 57 s | Vergleich: fünf andere Läufe vom selben Tag; darin `pnpm test` 268 statt 332 s im zeitgleichen Lauf. Der erste Lauf brauchte 21 min 57 s auf einem langsameren Rechner: auch unberührte Schritte waren dort 25 bis 30 % langsamer |

Zur Testzahl: Der Ausgangswert 19.215 stammt von einem älteren Stand. Gegenüber dem Stand, von dem der Zweig abzweigt, kommen nur die 24 Wächter-Tests dazu; alle anderen geänderten Dateien haben dieselbe Fallzahl wie vorher (Deploy 374, `NewOrderPage` 190, Schutztest 6).

Befund aus „Testen zuerst“ (belegt mit Läufen): Mit `vmThreads` bekommt weiterhin jede Testdatei eine eigene Browser-Attrappe; gespart wird das wiederholte Laden des jsdom-Codes je Datei. Testdateien teilen sich also weder Verlauf noch Speicher, ein Zurücksetzen ist nicht nötig. Die zwei roten Tests lassen selbst einen Verlaufsschritt offen; heute verschluckt ihn die gefälschte Uhr, mit `vmThreads` sieht ihn der Schutz im Setup.

1. Wächter-Tests: mehrere gleich gebaute Dateien je App, die zuerst einen sauberen Browser-Zustand prüfen und danach Zustand hinterlassen. Rot nur bei wirklich geteilter Attrappe (`--pool=threads --no-isolate --maxWorkers=1`).
2. In `vitest.config.ts` die beiden Oberflächen-Projekte auf `vmThreads` umstellen.
3. In den zwei roten Tests den offenen Verlaufsschritt abwarten — Erwartungen und Schutz bleiben unverändert.
4. Dreimal `pnpm test`, Dauer und Speicher messen. Wächst der Speicher je Arbeiter über den Lauf, eine Grenze setzen.
5. `deploy-script.test.mjs` entlang seiner neun Blöcke in mehrere Dateien aufteilen, messen, nur bei Gewinn behalten.
6. `pnpm lint` auf zwei Fäden stellen.
7. `pnpm check` und die Dauer der CI mit dem heutigen Stand vergleichen; Messwerte in den Skill.

Risiko: Mit `vmThreads` erfasst die gefälschte Uhr die Planung von jsdom nicht mehr; Tests, die sich darauf verlassen, werden rot statt still falsch. Der Speicher je Arbeiter kann über den Lauf wachsen. Rückweg: zwei Zeilen in `vitest.config.ts`.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-18 („Ja, freigegeben“)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: die zwei `NewOrderPage`-Tests mit `vmThreads` (offener Verlaufsschritt, auch allein); Wächter `fresh-browser-state-*` rot bei wirklich geteilter Attrappe, mit `vmThreads` grün
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen: `pnpm test` dreimal grün (879 Dateien, 19.825 Tests) in 201, 243 und 200 s; Oberflächen-Tests allein 46 s, Unit-Tests allein 160 s; Zeitziel von 210 s in zwei von drei Läufen erreicht
- [x] 4 · Prüfen — `/review` durch `code-reviewer` und `react-reviewer` (ohne Vorwissen), Blocker: keine; die zweite Bau-Runde hat `code-reviewer` nachgeprüft
- [x] 5 · Verifizieren — `/verify`: Standards grün (`pnpm check:throwaway`) · Sicherheit ohne Blocker (`security-reviewer`) · Abdeckung nur für die Tablet-App verglichen; fünf benannte Abweichungen von Sirat angenommen am 2026-12-18
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-18; gemergt mit [Flovu#361](https://github.com/sirat111/Flovu/pull/361); `/handoff`, Skill mit Messwerten nachgezogen

## Braucht von Sirat

- Freigabe des Plans und Ansage für den Code: erhalten am 2026-12-18.
- Die ersten zwei Abnahmekriterien sind am 2026-12-18 mit Sirats Ja umformuliert (sie gingen von einer geteilten Attrappe aus, die es mit `vmThreads` nicht gibt); die Wächter-Tests bleiben.
- Die benannten Abweichungen aus Phase 5 hat Sirat am 2026-12-18 angenommen („Ja, annehmen und PR“):
  - Zeitziel: `pnpm test` braucht 201, 243 und 200 s, in der Kette 218 s; die 210 s sind nur in zwei von vier Läufen erreicht.
  - Die volle Abdeckungs-Messung braucht die Umgebungsdatei und lief im Arbeitsordner nicht; verglichen ist nur die Tablet-App.
  - `pnpm audit --prod` meldet eine Lücke mittlerer Schwere in `semver` (über Fastify); sie stammt nicht aus diesem Paket.
  - Die Rot-Probe am Schutztest der Lösch-Skripte hat nur `tdd-guide` gemacht; die Wiederholung durch Jarvis hat der Wächter-Hook blockiert.
  - Die Dauer der CI ließ sich erst am Pull Request messen; sie ist inzwischen gemessen (siehe Schritte).
- Ansage für Commit, Push und Pull Request: erhalten am 2026-12-18.
- Mergen nach grüner CI: von Sirat an Jarvis übertragen am 2026-12-18 („merge alle PRs sinnvoll nach und nach“).
- Vorführung bestätigt am 2026-12-18. Nichts mehr offen.

## Ergebnis

`pnpm test` braucht allein gestartet rund 3,5 statt 5,3 Minuten (200 bis 243 s), der Job `check` in der CI knapp 17 statt 18 bis 20 Minuten. Der Testumfang ist gleich geblieben; dazu kamen 24 Wächter-Tests. Der Skill `fluvo-testlauf` mit der Wartehilfe gilt für alle Agenten.

Offene Reste:

- `vmThreads` braucht mehr Arbeitsspeicher (Tablet-App allein 8,9 statt 3,3 GB zusätzlich); eine Obergrenze ist nicht gesetzt.
- Die Wächter-Tests werden nur im gezielten Lauf mit geteilter Attrappe sicher rot; die CI fährt diesen Lauf nicht.
- Die volle Abdeckungs-Messung läuft in Arbeitsordnern ohne Umgebungsdatei nicht, weil `check:throwaway` sie nicht anbietet.
- Die Wartehilfe hat keinen automatischen Test; ihr Vormerk-Ordner hat einen festen Namen im Temp-Ordner.
- Die Meldung zu `semver` läuft als eigenes Paket.

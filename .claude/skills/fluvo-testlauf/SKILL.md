---
name: fluvo-testlauf
description: Pflicht vor jedem Test-, Lint- oder Prüflauf auf dem Entwicklungsrechner — nur ein schwerer Lauf zur Zeit (Wartehilfe freie-bahn.mjs), Arbeiter nur bei Bedarf begrenzen, beim Bauen gezielt testen, vor dem Hochladen die betroffenen Tests, volle Kette und voller Ende-zu-Ende-Lauf auf GitHub, Docker gedeckelt. Laden, bevor `pnpm check`, `pnpm test`, `pnpm test:affected`, `pnpm test:db`, `pnpm test:coverage`, `pnpm test:e2e`, `pnpm lint`, Vitest oder Playwright gestartet werden — auch von Prüfern und Fachagenten.
---

# Testläufe, die den Rechner nicht überlasten

Auf Sirats Rechner arbeiten oft mehrere Sitzungen und Agenten gleichzeitig. Der Rechner ist stark genug für **einen** schweren Lauf, nicht für mehrere nebeneinander: Ein Vitest-Lauf startet 11 Arbeiter auf 12 Threads und belegt in der Spitze 8,5 bis 11 GB Arbeitsspeicher, Lint über das Repo knapp 9 GB, die Kette fährt rund 1.450 Testdateien. Laufen zwei davon parallel, kippen Tests in ihre Zeitgrenze und melden rot, obwohl nichts kaputt ist.

Diese Regeln gelten für **jeden**, der etwas ausführt: Jarvis, `tdd-guide`, `e2e-runner`, `build-error-resolver`, alle Prüfer und Wächter. Sie ändern nichts daran, was als grün gilt (`.claude/rules/testing.md`, ADR 0028).

## Schwer oder leicht

| Schwer — nur einzeln, hinter der Wartehilfe | Leicht — jederzeit |
|---|---|
| `pnpm check`, `pnpm check:throwaway` | `pnpm typecheck` |
| `pnpm test:affected`, `pnpm test`, `pnpm test:db`, `pnpm test:coverage` | `pnpm check:traces`, `check:migrations`, `check:docs`, `check:architektur` |
| `pnpm test:e2e`, `pnpm test:e2e:throwaway` | `pnpm depcruise`, `pnpm format:check` |
| `pnpm lint` (ganzes Repo) | einzelne Testdateien, Lint über einzelne Dateien, `pnpm check:quick` (läuft vor jedem `git push` von selbst) |

## Die fünf Regeln

### 1. Nur ein schwerer Lauf zur Zeit

Jeder schwere Lauf startet hinter der Wartehilfe:

```bash
node .claude/skills/fluvo-testlauf/freie-bahn.mjs && pnpm test:affected
```

Sie wartet, bis auf dem Rechner kein schwerer Lauf mehr lebt — gleich aus welcher Sitzung oder welchem Ordner — und merkt die Bahn dann eine Minute für dich vor.

- **Ende 0:** frei, dein Befehl startet. **Ende 2:** nach 8 Minuten noch belegt. Dann erneut aufrufen. Nach drei vergeblichen Runden melden, was die Bahn belegt (die Ausgabe nennt Art, Dauer, Ordner).
- Nie trotzdem starten. Nie einen fremden Prozess beenden.
- Nie zwei schwere Läufe gleichzeitig aus einer Sitzung, auch nicht über mehrere Agenten.
- Kein Beobachtungsmodus (`vitest` ohne `run`, `--watch`): Er belegt die Bahn, bis ihn jemand beendet.
- Nur nachsehen, ohne zu warten: `node .claude/skills/fluvo-testlauf/freie-bahn.mjs --nur-pruefen`.

### 2. Arbeiter nur begrenzen, wenn daneben etwas laufen muss

- Allein gestartet läuft ein Lauf mit voller Arbeiterzahl. Gemessen braucht `pnpm test` so rund 3,5 Minuten (200 bis 243 Sekunden; die Oberflächen-Tests allein 46, die Unit-Tests allein 160). Mit 6 Arbeitern dauerte derselbe Lauf gut 40 % länger (gemessen, bevor die Oberflächen-Tests auf `vmThreads` umgestellt waren). Regel 1 sorgt dafür, dass er allein läuft.
- `--maxWorkers=6` nur, wenn der Rechner daneben frei bleiben muss (Vorführung, Sirat arbeitet selbst daran), und nur bei `pnpm test` und eigenen Vitest-Aufrufen.
- **Nie** bei `pnpm test:db`, `pnpm test:coverage` und `pnpm check`: Eine von außen gesetzte Zahl legt sich auch über die Betreiber-Tests, die nacheinander laufen müssen (Kommentar in `vitest.config.ts`).

### 3. Auf dem PC nur Betroffenes, die volle Kette auf GitHub

| Phase | Was läuft |
|---|---|
| 2 Testen zuerst, 3 Bauen | Nur die betroffenen Testdateien, dazu `pnpm typecheck`. |
| 4 Prüfen | Prüfer lesen den Diff. Sie starten keinen schweren Lauf. Brauchen sie einen Beleg: gezielter Test, Lint nur über die geänderten Dateien. |
| 5 Verifizieren | `pnpm check:quick`, dann `pnpm test:affected` hinter der Wartehilfe; danach `security-reviewer`, dann hochladen und den Pull Request als Entwurf öffnen, erst dann läuft die volle Kette auf GitHub. Ist dort etwas rot: den roten Teil hier gezielt wiederholen, beheben, Prüfer laut `node tools/review-proof/cli.mjs plan` erneut, hochladen, Wächter neu starten. |

Gezielte Befehle:

| Was | Befehl |
|---|---|
| Unit-Test | `pnpm exec vitest run --project unit <datei.test.ts>` |
| Oberfläche | `pnpm exec vitest run --project web-staff <datei.test.tsx>` (Betreiber-App: `web-operator`) |
| DB-Test mit `.env` | `pnpm test:db <datei.db.test.ts>` |
| DB-Test im Worktree | `pnpm check:throwaway test:db <datei.db.test.ts>` |
| Lint | `pnpm exec eslint <geänderte Dateien>` |

**`pnpm test:affected`** wählt aus, was sich gegenüber `origin/main` geändert hat, auch Uneingechecktes:

- **Ohne Datenbank:** Tests, die laut Importen davon abhängen und im selben Paket liegen; bei Werkzeugen und Hooks alle Tests des Ordners; bei Einstellungen, Abläufen und Doku alle, die den Dateinamen nennen.
- **Mit Datenbank:** Tests, die nach der geänderten Datei heißen (`create-order.ts` → `create-order*.db.test.ts`), gegen eine Wegwerf-Datenbank. Es braucht dafür Docker, keine `.env`.
- **„Kein Datenbank-Test zugeordnet“** nennt geänderte Server-Dateien, Migrationen und Test-Hilfen, nach denen kein Datenbank-Test heißt. Bei Datenbank, Geld, Anmeldung, Telefon-KI und Personendaten die passenden selbst wählen und laufen lassen: Diese Bereiche gehen nie ohne Datenbank-Test hoch.
- Gemessen an vier früheren Änderungen: 34 bis 205 Sekunden, die volle Kette braucht gut 15 Minuten.

Er ersetzt die Kette nicht: Als grün gilt nur die volle Kette, in der Regel der Lauf auf GitHub. Auf dem PC (`pnpm check:throwaway`, mit `.env` auch `pnpm check`) läuft sie nur, wenn GitHub gestört ist oder noch nicht hochgeladen werden darf.

**Abdeckung:** `pnpm test:coverage` fährt alle Tests ein zweites Mal (gut 10 Minuten). GitHub misst sie wöchentlich auf `main` (`weekly.yml`); hier nur bei Verdacht auf eine Lücke, im Worktree `pnpm check:throwaway test:coverage`.

### 4. Schweres in die CI

- Der volle Ende-zu-Ende-Lauf (30 bis 45 Minuten) gehört in die CI. Dort startet er von selbst nur, wenn ein Pull Request Oberfläche, Specs oder Paket-Fassungen ändert (`E2E_PATHS` in `tools/merge-gate/merge-gate.mjs`), dazu wöchentlich auf `main`. Ändert ein Paket nur Server oder Kern, startet er nicht: dann im Bericht nennen, dass der volle Lauf fehlt; Jarvis stößt ihn von Hand an, `gh workflow run e2e.yml --ref <zweig>`, und wartet im Hintergrund mit `gh run watch <Lauf> --exit-status`. Der Merge-Wächter meldet diesen Lauf nicht.
- Lokal nur die betroffenen Dateien: `pnpm test:e2e e2e/<datei>.spec.ts`, im Worktree `pnpm test:e2e:throwaway e2e/<datei>.spec.ts`.
- `pnpm check` fährt sie bei jedem Pull Request, auch bei Entwürfen. Der Merge-Wächter weckt die Sitzung, sobald das Ergebnis da ist; nicht selbst nachsehen und nicht „zur Sicherheit“ hier wiederholen. Er meldet sich **einmal**: Nach jedem weiteren Hochladen neu starten, im Hintergrund: `node .claude/hooks/pr-merge-guard.mjs <Nummer>`.

### 5. Docker gedeckelt

Docker darf den Rechner nicht leerräumen: Ohne Grenze nimmt es sich bis zur Hälfte des Arbeitsspeichers und alle Kerne. Die Grenze steht in `%USERPROFILE%\.wslconfig` (Richtwert: 8 GB, 6 Kerne). Sirat legt die Datei an; Agenten legen sie nicht an und ändern sie nicht. Fehlt sie, steht das als eine Zeile im Bericht.

Je Sitzung läuft höchstens eine Wegwerf-Datenbank; das Werkzeug räumt sie selbst ab.

## Für Jarvis

- In jedem Auftrag an einen Agenten steht, welche gezielten Tests er laufen lassen darf, und der Verweis auf diesen Skill.
- Bei `/review` laufen die Prüfer parallel, weil sie lesen. Soll einer etwas ausführen, dann nur einer und nur gezielt.
- Ein Bau-Platz (ADR 0018): Mehrere Sitzungen mit Code gleichzeitig sind der häufigste Grund für belegte Bahnen.

## Grenzen der Wartehilfe

- Sie ist eine weiche Sperre: Sie wirkt nur, wenn jeder schwere Lauf über sie startet. Die Kette selbst erzwingt nichts.
- Jeder Vitest-, ESLint- und Playwright-Prozess gilt als belegt, auch ein kurzer gezielter Lauf einer anderen Sitzung. Die Wartezeit ist dann kurz.
- Wer die Bahn vormerkt und dann doch nicht startet, hält sie höchstens eine Minute.

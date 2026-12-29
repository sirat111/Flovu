# Entwicklung — starten, testen, prüfen

Welcher Befehl wofür, was er voraussetzt und wo er stolpert. Für Coding-Agenten und für Sirat. Regeln stehen in `CLAUDE.md` und `.claude/rules/`, Entscheidungen in `docs/decisions/`, der Verlauf in Git. Was ein Skript genau tut, steht in `package.json` und im Code.

## Befehle auf einen Blick

„DB“ heißt: Docker läuft, `.env` liegt vor, `pnpm db:up` ist gelaufen. „Docker“ heißt: nur Docker, keine `.env`.

| Wofür | Befehl | Braucht |
|---|---|---|
| **Eigene Änderung prüfen, vor dem Hochladen** | `pnpm check:quick`, dann `pnpm test:affected` | `origin/main` geholt, Docker |
| Alles prüfen (läuft sonst auf GitHub) | `pnpm check` | DB |
| Dasselbe im Worktree ohne `.env` | `pnpm check:throwaway` | Docker |
| Format schreiben (vor `check`) | `pnpm format` | — |
| Einzelne Glieder der Kette | `pnpm typecheck` · `lint` · `check:traces` · `check:migrations` · `check:docs` · `check:architektur` · `depcruise` · `format:check` · `test` | — |
| DB-Tests | `pnpm test:db` | DB |
| DB-Tests, einzelne Datei, ohne `.env` | `pnpm check:throwaway test:db <datei.db.test.ts>` | Docker |
| Ende-zu-Ende-Tests | `pnpm test:e2e` | DB |
| Ende-zu-Ende ohne `.env` | `pnpm test:e2e:throwaway [e2e/<datei>.spec.ts[:Zeile]]` | Docker |
| Abdeckung messen | `pnpm test:coverage` · ohne `.env`: `pnpm check:throwaway test:coverage` | DB bzw. Docker, gut 10 min |
| Wackeltests aus den GitHub-Läufen | `pnpm flaky [--tage=30]` | angemeldete `gh`-CLI |
| Datenbank starten / stoppen | `pnpm db:up` · `pnpm db:down` | `.env` |
| Datenbank löschen und neu aufbauen | `pnpm db:reset` | `.env`, laufender Container |
| Migration erzeugen / anwenden | `pnpm db:generate` · `pnpm db:migrate` | — / DB |
| Nächste freie Nummer | `pnpm number ap` · `adr` · `migration` | — |
| Übersicht der Arbeitspakete | `pnpm backlog` (`--alle` samt fertigen) | — |
| Rolle in alter Datenbank nachziehen | `pnpm db:backup-role` · `pnpm db:operator-role` | DB |
| Vorführung auf der Konsole | `pnpm demo` | DB, setzt sie zurück |
| Teil-Vorführung ohne `.env` | `pnpm demo:<teil>:throwaway` (Abschnitt 5) | Docker |
| Testdaten anlegen | `pnpm seed` · `pnpm seed:closed` | DB |
| App im Browser | `pnpm serve` · `pnpm serve:e2e` (Seed + Start) | DB |
| App im Browser ohne `.env` | `pnpm serve:throwaway` · `pnpm serve:printer:throwaway` · `pnpm serve:callbacks:throwaway` | Docker |
| Restaurant einrichten | `pnpm onboard` (Regelweg) · `pnpm tenant:create` | nur Sirat, DB |
| Erfassungsvorlage | `pnpm onboard:template` · `onboard:fill` · `onboard:convert` · `onboard:pack` | — |
| Straßenliste | `pnpm streets:import` | DB |
| Drucker anmelden / Probe-Bon | `pnpm printer:register` · `pnpm demo:bon-probe` | nur Sirat, DB / — |
| Zustellung neu anstoßen | `pnpm dispatch:requeue` | DB |
| Telefon-KI-Agent verwalten | `pnpm voice:register-agent` · `sync-agent` · `publish-agent` · `restore-agent` · `revoke-agent` · `measure-menu` | Skill `fluvo-voice` |
| Prüfstand der Telefon-KI | `pnpm voice:bench` | Trockenlauf mit Fällen, Zahl und Kosten; echter Lauf nur mit Sirats Obergrenze (`retell-ai/pruefstand/README.md`) |
| Image prüfen / zeigen | `pnpm check:image` · `pnpm image:serve` | Docker / DB |
| Türsteher prüfen / zeigen | `pnpm check:proxy` · `pnpm proxy:serve` | Docker / DB |
| Server-Aufstellung prüfen / zeigen | `pnpm check:server` · `check:server-stack` · `server:serve` | Docker |
| Ausliefern und Rückspielen proben | `pnpm check:deploy` · `pnpm check:restore` | Docker |
| Sicherung vorführen | `pnpm demo:backup` | Docker |
| Pilot-Kopie sichern / prüfen | `pnpm db:backup` · `pnpm db:restore-check` | Pilot-Kopie (Abschnitt 9) |
| Alte `FLUVO_*`-Namen umstellen | `pnpm env:rename .env` | — |

**Für Agenten:** `.env` nie lesen oder anlegen. Im Worktree heißt die volle Kette `pnpm check:throwaway`. Fehlt dort `pnpm test:affected`, ist der Zweig älter als der Befehl: erst `origin/main` einmischen. Befehle, die einen Einladungs-Link oder Schlüssel ausgeben, führt nur Sirat aus.

---

## 1. Was vorher da sein muss

Windows 11, Node 24, pnpm 12.10.1 (Fassung in `package.json` hinterlegt), WSL 2 und Docker Desktop.

`corepack enable` braucht Administrator-Rechte. Ohne sie:

```bash
corepack enable pnpm --install-directory "%APPDATA%\npm"
```

---

## 2. Einmalig einrichten

```bash
pnpm install
```

### Die Datei `.env` anlegen

`.env.example` nach `.env` kopieren und je Name einen eigenen lokalen Wert eintragen, Passwörter als lange Zufallswerte. Die Datei ist von Git ausgeschlossen. **Nur Sirat fasst sie an.**

- Datenbank: `PGHOST` (lokal `127.0.0.1`), `PGPORT`, `PGDATABASE`, `POSTGRES_PASSWORD` (Superuser, nur für die Ersteinrichtung im Container).
- Je Rolle aus Abschnitt 4 ein Paar `FLOVU_<APP|MIGRATOR|BACKUP|OPERATOR>_USER` und `…_PASSWORD`. `FLOVU_OPERATOR_USER` muss `fluvo_operator` sein.
- `FLOVU_OPERATOR_KEY` ([ADR 0026](decisions/0026-inhaber-zugang-einladung.md)): öffnet nur `POST /invitations` mit der Kopfzeile `x-operator-key`. Leer oder kürzer als 32 Zeichen: der Weg ist zu (401). Auf dem Server nicht gesetzt.

- Betreiber-Bereich ([ADR 0071](decisions/0071-betreiber-zugang.md)): `FLOVU_OPERATOR_HOST` (Rechnername, darf nicht gleich `FLOVU_PUBLIC_HOST` sein) und `FLOVU_OPERATOR_TOTP_KEY` (verschlüsselt das Geheimnis des zweiten Faktors: genau 32 Zufallsbytes in base64url, nicht in dieselbe Sicherung wie die Datenbank). Er ist nur an, wenn diese beiden und `FLOVU_OPERATOR_USER`, `FLOVU_OPERATOR_PASSWORD` gesetzt sind. Fehlen alle, läuft der Server ohne ihn; ist nur ein Teil gesetzt oder ein Wert ungültig, startet er nicht und nennt nur Feldnamen.

- `FLOVU_OPERATOR_BILLING_DETAILS` ([ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md), Nachtrag 2026-12-16): Rechnungsdaten je Kunde im Betreiber-Bereich. Genau `on` oder `off`; fehlt die Einstellung oder ist sie leer, gibt es die Wege nicht (404). Ein anderer Wert oder `on` ohne Betreiber-Bereich bricht den Start ab. Auf dem Server gehört sie in `app.env`; dort bleibt sie aus, bis Q112 und Q114 beantwortet sind.
- `FLOVU_OPERATOR_CONTRACT` ([ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md), Nachtrag 2026-12-22): Vertrag je Kunde im Betreiber-Bereich. Werte, Verhalten und Ort wie bei `FLOVU_OPERATOR_BILLING_DETAILS`; auf dem Server ebenfalls aus, bis Q112 und Q114 beantwortet sind.

- `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS`: Frist des Servers für `create_order` der Telefon-KI in Millisekunden, nur für Test-Restaurants (`tenants.is_test`) und nur zur Probe (etwa 1, um mit einem Test-Restaurant zu belegen, dass Retell nach einem 503 wiederholt); alle anderen Restaurants behalten immer 6000. Erlaubt 1 bis 6000 ms (nur kürzer als der Standard oder gleich, nie länger), sonst startet der Server nicht, leer gilt der Standard 6000. Weicht sie davon ab, warnt der Server beim Start, wenn die Telefon-KI an ist. Nach der Probe wieder leeren.

Ohne `FLOVU_OPERATOR_PASSWORD` startet `pnpm db:up` nicht; fehlt ein Name der Betreiber-Rolle, bricht `pnpm check` ab und nennt ihn.

### Einstellungsnamen `FLOVU_*` und die Startsperre

Jede eigene Einstellung beginnt mit `FLOVU_` ([ADR 0063](decisions/0063-produktname-flovu.md)). Steht ein alter Name `FLUVO_…` in der Umgebung, bricht jeder Start ab (Server, Betreiber-Befehle, Sicherung, Demo, Bau, Werkzeuge) und nennt nur die Namen. `pnpm env:rename .env` benennt die Schlüssel um und legt vorher `.env.bak-flovu` mit den alten Werten an: nach dem Prüfen löschen. Stehen alter und neuer Name zugleich in der Datei, bricht er ab.

**Bleibt `fluvo`**, weil es gespeichert ist oder Wächter echte Daten daran erkennen: Rollen `fluvo_app`, `fluvo_migrator`, `fluvo_backup`, `fluvo_probe`, `fluvo_operator`; Datenbanknamen; Compose-Projekt, Volume und Netz; Ordner der Pilot-Kopie und der Sicherungen samt Hook-Mustern; Cookie `__Host-fluvo_session`; Browser-Speicher der Tablets; Namen der Sicherungsdateien; Sperr-Schlüssel der Sicherung; Namen der Wegwerf-Container; `realm="fluvo"` des Druckers; `FLUVO_BUSINESS_BRAIN` (nur der Sitzungs-Hook). Begründung je Name: [AP-170](arbeitspakete/AP-170-betriebsnamen-flovu.md).

---

## 3. Die Prüfkette — was jeder Befehl macht

Auf dem PC laufen die Kurzprüfung und die betroffenen Tests, die ganze Kette auf GitHub ([ADR 0028](decisions/0028-qualitaetswerkzeuge-lint-check-ci.md), Nachtrag 2026-12-27). Vorher `pnpm format`. `pnpm check` ist die ganze Kette (Glieder: Skript `check` in `package.json`, Billiges zuerst). Bis zu den Tests hört sie beim ersten Rot auf; Unit- und DB-Tests (`check:tests`) laufen beide zu Ende, auch wenn einer rot ist. Sie läuft in der CI (`.github/workflows/ci.yml`) bei jedem Pull Request gegen `main` (auch Entwürfen), der nicht nur Doku ändert; Pull Requests gegen andere Zweige laufen immer voll. Ob sie laufen muss, entscheidet dort der Vorab-Job `ci-changes`; der Job `merge-gate` meldet danach in jedem Fall ein Ergebnis (siehe „Schutz von `main`“).

Was sich nicht aus dem Namen ergibt:

- **`pnpm lint`** enthält die Größenbremse: höchstens 20 Verzweigungen und 150 Zeilen je Funktion, höchstens 1.000 Zeilen je Datei (auch `.mjs`); Tests, Vorführung und CSS sind ausgenommen. Ältere Überschreitungen sind in `tools/lint-limits/frozen-limits.mjs` eingefroren und dürfen nur sinken; nach einer Zerlegung schreibt `node tools/lint-limits/measure.mjs` die Liste neu.
- **`pnpm lint`** hält außerdem Tests von der Auslastung des Rechners frei (`tools/lint-limits/test-clocks.mjs`), siehe „Rot, obwohl nichts kaputt ist“.
- **`pnpm lint`** meldet im Code auch verschluckte Fehler (`.catch(() => {})` ohne Grund als Kommentar) und Geld mit Kommazahl (`tools/lint-limits/code-rules.mjs`).
- **Werkzeuge und Hooks** (`tools/`, `.claude/hooks`, JavaScript) prüft `pnpm typecheck` über `tsconfig.tools.json`; ihre Typen stehen als JSDoc im Kommentar. Einige Ordner und die Tests sind noch ausgenommen, die Liste darf nur kürzer werden (`tools/quick-check/tools-types.test.mjs`).
- **Neue Spalte in einer Restaurant-Tabelle:** `packages/core/test/personal-data-columns.db.test.ts` bleibt rot, bis sie in `helpers/personal-data-columns.ts` eingeordnet ist (wessen Daten, welcher Weg in Auskunft und Löschung).
- **`pnpm check:traces`** verbietet in Code und Tests Spuren der Arbeitsweise (AP-Nummern, Fragenummern wie `F12`, Prüfrunden, Phasen, Namen). Erlaubt bleiben ADR, Qn, FA-/TU-Nummern und Migrationen. Dazu meldet es, auch in `e2e/`, Mobilnummern, die jemandem gehören können: Testdaten nehmen `0171 39200 00` bis `99` oder eine andere für Medienproduktionen reservierte Nummer. Umfang: `tools/process-traces/process-traces.mjs`, Nummern: `phone-numbers.mjs` daneben.
- **`pnpm check:migrations`** hält Umbauten der Datenbank hinzufügend (siehe „Migrationen“).
- **`pnpm check:docs`** schlägt an, wenn eine Datei aus `tools/doc-budget/doc-budget.mjs` über ihre Wortgrenze wächst (dann kürzen, nicht die Grenze anheben), eine Nummer doppelt vergeben ist, eine AP-Datei falsch heißt oder ihr Kopf unvollständig ist oder wieder eine Paket-Tabelle in `docs/arbeitspakete/README.md` steht. Eine eigene Grenze haben auch die Texte, die jede Sitzung vor dem ersten Schritt liest (`CLAUDE.md`, `jarvis.md` und alles unter `.claude/rules/`, zusammen höchstens 3.000 Wörter), und jede `SKILL.md` (2.000 Wörter, Ausnahmen in derselben Datei). Was nur manchmal zählt, gehört in den Ordner `referenz/` des Skills, der hat keine Grenze. Ab 90 % einer Wortgrenze warnt es nur.
- **`pnpm check:architektur`** schlägt an, wenn `docs/architektur/ist.md` nicht mehr zum Repo passt (neuer Baustein, neue Paket-Abhängigkeit, verschobene Datei, umbenannte Funktion). `pnpm gen:architektur` schreibt den erzeugten Abschnitt neu, auch nach einem Merge-Konflikt darin; den Rest zieht der Agent `architektur-chronist` nach.
- **`pnpm depcruise`** hält die Grenzen zwischen den Paketen (`.dependency-cruiser.cjs`): Modulgrenze (Regel 2), Anbieter nur über ihre Anschlussstelle, `packages/schemas` ohne alles andere, Werkzeuge nicht per Pfad in Pakete. Ein neues Fremdpaket ist erst erlaubt, wenn es dort in `EXTERNAL_PACKAGES` bei seinem Paket steht.

**`pnpm check:quick`** prüft in unter zwei Minuten nur, was sich gegenüber `origin/main` geändert hat, auch Uneingechecktes und gleich womit geschrieben: Typen der betroffenen Teile, Lint und Format der geänderten Dateien, die Prüfungen über das ganze Repo außer den Tests und verbotene Inhalte (Schlüssel und Schlüsselspeicher, `.env`- und Tondateien, abgeschalteter Zeilen-Schutz, fremdes Modul; in `apps/` und `packages/` auch Personendaten in Logs). Alle Funde kommen auf einmal. Tests fährt er keine.

- Vor jedem `git push` eines Agenten startet ihn der Hook `.claude/hooks/pre-push-check.mjs`, im Ordner des Push und nur bei neuen Commits. Er sucht Schlüssel dann auch in jedem einzelnen Commit und in den Nachrichten von Commits und Tags: Hochgeladen wird die ganze Geschichte. Nicht erkannt wird ein Push aus einem Skript oder über einen Git-Alias; wer selbst im Terminal hochlädt, wird nicht geprüft.
- Angehalten wird bei einem Fund und wenn die Kurzprüfung selbst abstürzt oder hängt. Stürzt nur ein Werkzeug ab oder reicht die Zeit nicht, geht der Push mit einer Meldung durch; die CI prüft denselben Teil noch einmal. Hat ein älterer Zweig die Kurzprüfung noch nicht, werden nur seine Inhalte geprüft, mit Hinweis.
- Steht im Befehl vor dem Push etwas, das den Stand ändert (`git commit … && git push`), hält der Hook an: Er sähe nur den Stand davor.
- Dauer, gemessen an sechs früheren Änderungen: 2 bis 36 Sekunden, bei 169 geänderten Dateien 34. Nach 110 Sekunden bricht die Kurzprüfung ab, nach 125 beendet sie der Hook, nach 150 griffe die Grenze in `.claude/settings.json`; diese Reihenfolge hält ein Test fest.

**`pnpm test:affected`** fährt die Tests zur Änderung in rund einer halben bis dreieinhalb Minuten: ohne Datenbank, was laut Importen davon abhängt und im selben Paket liegt oder eine geänderte Einstellung beim Namen nennt; mit Wegwerf-Datenbank, was nach der geänderten Datei heißt. Am Ende steht, was er nicht abdeckt, auch geänderte Server-Dateien, zu denen kein Datenbank-Test gehört. Auswahl: `tools/affected-tests/affected-tests.mjs`. Nur hinter der Wartehilfe starten (Skill `fluvo-testlauf`).

- **Warum nicht alles, was abhängt?** Über die Sammeldateien von `schemas` und `core` hängt fast jeder Test an jeder Änderung dort.
- **Rot erst auf GitHub:** Der Merge-Wächter weckt die Sitzung, auch bei einem Entwurf. Den roten Teil gezielt wiederholen, beheben, Prüfer laut `plan` erneut, hochladen und den Wächter neu starten (`node .claude/hooks/pr-merge-guard.mjs <Nummer>`): Er meldet sich je Start einmal.
- **GitHub gestört:** `pnpm check:throwaway` fährt dieselbe Kette auf dem PC, gut 15 Minuten.

**`pnpm check:throwaway`** startet eine Wegwerf-Datenbank (ohne Volume, Port nur auf `127.0.0.1`, Zugangsdaten frisch je Lauf), lässt `pnpm check` dagegen laufen und entfernt den Container danach immer. Zwei Läufe stören sich nicht. Die Zugangsdaten sind während des Laufs für jeden mit Docker-Zugriff auf dem Rechner sichtbar. Ohne `.env` nicht abgedeckt: `pnpm demo` als Ganzes und alles gegen die gemeinsame Datenbank.

**`pnpm test:e2e`** (Playwright mit axe, Specs unter `e2e/`) gehört nicht zu `pnpm check`, ist für Oberflächen vor „fertig“ aber Pflicht (ADR 0035). Der Lauf seedet selbst und startet einen eigenen Server auf Port 4178.

- Anderer Port: `FLOVU_E2E_PORT=4179 pnpm test:e2e` (Git Bash) bzw. `$env:FLOVU_E2E_PORT='4179'; pnpm test:e2e` (PowerShell); gilt auch für `test:e2e:throwaway`.
- **Restaurant-Website:** Das Projekt `website` (Specs `e2e/website-*.spec.ts`) baut `apps/site` nach `apps/site/dist/e2e` und startet sie auf dem Port zwei über dem des Servers; die Beispiel-Auftritte erreicht der Browser unter `beispiel-….localhost`. Das fällt bei jedem Lauf ohne `--project` an.
- Bricht der Lauf nach Sekunden mit einem Hinweis auf den Browser ab, fehlt der Browser zur neuen Playwright-Fassung: `pnpm exec playwright install chromium`.
- **Tipp-Schutz der Annahme-App:** Ein Skript tippt schneller als ein Mensch. Liegt nach einem Tipp, der etwas öffnet, wechselt oder schließt, das nächste Ziel an derselben Stelle, zählt der Tipp dort 0,4 Sekunden lang nicht. Den Schritt davor dann mit der Taste auslösen (`.press('Enter')`); „Quittieren“ tippt man mit `tapOnceSeen` aus `e2e/live-aufbau.ts`.
- In der CI läuft `.github/workflows/e2e.yml` wöchentlich, von Hand und bei Pull Requests, die Paket-Fassungen, die Specs, die Playwright-Einstellung, die Tablet- oder Betreiber-App, die Restaurant-Website oder die Wegwerf-Datenbank ändern. Die genaue Pfadliste steht nur in `tools/merge-gate/merge-gate.mjs` (`E2E_PATHS`); der Vorab-Job `e2e-changes` wendet sie an, der Job `e2e-gate` meldet in jedem Fall ein Ergebnis.
- WebKit, die Grundlage von Safari: `E2E_BROWSER=webkit` fährt nur die Auswahl aus `tools/e2e/e2e-browser.mjs`; vorher `pnpm exec playwright install webkit`. WebKit nimmt die Sitzungs-Cookies nur über https an, deshalb steht dort ein TLS-Vorsatz mit Wegwerf-Zertifikat vor dem Server (`tools/e2e/tls-front.mjs`); er belegt den Port über dem des Servers und braucht `openssl`, unter Windows also die Git-Bash. In der CI läuft das wöchentlich (`weekly.yml`).

> `pnpm test:e2e`, `pnpm demo`, `pnpm seed` und `pnpm test:db` teilen sich **dieselbe** lokale Datenbank und setzen sie zurück: nie gleichzeitig. Nach jedem Seed gilt ein vorher notierter Geräte-Code nicht mehr; ein Vorführ-Tablet neu einrichten.

### Nummern und Übersicht der Arbeitspakete

- **`pnpm number ap|adr|migration`** nennt die nächste freie Nummer aus allen lokalen und entfernten Zweigen und allen Arbeitsordnern und hält sie drei Tage für den Ordner frei, in dem er läuft. Ohne Angabe zeigt er nur den Stand. Die Reservierung liegt unter `.git/flovu-numbers/` auf diesem Rechner; doppelte Nummern aus der Cloud meldet erst `check:docs`.
- Migrationen müssen lückenlos sein. Hält ein anderer Zweig eine kleinere Nummer, nennt der Befehl ihn: erst dessen Stand einmischen, dann `pnpm db:generate`.
- **`pnpm backlog`** baut die Übersicht aus den Köpfen der AP-Dateien. Sie liegt nicht im Repo; Start-Text, Statuszeile und Cockpit lesen dieselben Dateien (`tools/work-packages/`).
- Ältere Zweige ändern noch die Tabelle in `docs/arbeitspakete/README.md`. Beim Konflikt mit `main` gilt die Fassung von `main`: `git checkout origin/main -- docs/arbeitspakete/README.md`. Was in der eigenen Zeile stand, gehört in den Kopf der AP-Datei.

### Der Merge-Wächter

Regeln: `.claude/rules/git.md`. Nach `gh pr create` und `gh pr ready` startet der Hook `.claude/hooks/pr-merge-guard.mjs` im Hintergrund, wartet auf die CI und mergt (Sirat, 2026-12-23). Er lebt nur, solange die Sitzung offen ist.

- **Neu starten** nach Rot, Konflikt, fehlendem Nachweis oder geschlossener Sitzung: `node .claude/hooks/pr-merge-guard.mjs <Nummer>` im Hintergrund. Er mergt nur, wenn er selbst in der Fassung von `main` läuft; in älteren Arbeitsordnern endet er bei Entwürfen sofort.
- Pull Requests, die niemand in einer Sitzung geöffnet hat (Dependabot), mergt er nicht von selbst.
- **Hauptordner:** Die Desktop-App lädt Einstellungen, Hooks, Agenten, Skills und Befehle auch für Sitzungen in Arbeitsordnern aus dem Hauptordner (erste Zeile von `git worktree list`), in der Fassung des dort ausgecheckten Zweigs. Nur `CLAUDE.md` und die Regeln kommen aus dem Arbeitsordner. Der Start-Hook zieht den Hauptordner bei jedem Sitzungsstart nach (nicht beim Verdichten einer laufenden Sitzung), nur vorwärts und nie über ungesicherte Dateien.
- Fehlt `.claude/hooks/pr-merge-guard.mjs` im Hauptordner, springt der Wächter nicht an und meldet nichts: nach `gh pr create` und `gh pr ready` nachsehen und ihn dann von Hand aus dem Arbeitsordner starten.
- **Regeldateien immer ganz laden:** Ein `paths`-Kopf in `.claude/rules/` lädt eine Regel nur, wenn das Lese-Werkzeug eine passende Datei öffnet. Beim Lesen per Befehlszeile bleibt sie weg (Probe im Arbeitsordner, 2026-12-26, Claude Code 2.1.328). Deshalb nicht benutzen.

### Prüf-Nachweis und offene Fragen vor dem Merge

Der Merge-Wächter mergt nur, wenn jeder nötige Fachprüfer den Stand ohne Blocker gesehen hat. Welche nötig sind, steht einmal als Daten in `.claude/hooks/lib/reviewers.json`.

1. `node tools/review-proof/cli.mjs plan` nennt den Stand (auch vor dem Einchecken) und die Prüfer. Erst danach die Prüfer starten.
2. `… post <PR> <Stand> <Prüfer>=ok …` schreibt das Ergebnis als Kommentar an den Pull Request, bei Befunden `=blocker`. `ok` braucht einen Lauf aus derselben Sitzung nach diesem Stand (laut Protokoll der Hooks). Kommt danach etwas dazu, das den Prüfer angeht, gilt er wieder als offen.
3. `… adopt <PR> <PR> …` übernimmt Nachweise in einen Sammel-Pull-Request.

- Als neu zählt, was von `main` samt den geprüften Commits abweicht: späterer Code und von Hand gelöste Konflikte, nicht das bloße Einmischen von `main`.
- Ein Blocker gilt, bis derselbe Prüfer einen späteren Commit freigibt; noch einmal fragen reicht nicht.
- Ohne Nachweis gehen reine Doku und Commits, die Dependabot selbst geschrieben hat; was jemand dazulegt, braucht Prüfer.
- Außerdem bleibt liegen, was in Sirats Namen entscheidet: Eine offene Frage verschwindet oder gilt als beantwortet, oder eine neue Zeile in ADRs, Arbeitspaketen oder Fragen behauptet „Sirat, <Datum>“ oder „Status: angenommen“. Der Wächter zitiert die Stelle; stimmt sie, mergt Sirat selbst. Freigaben zum Bauen und Verschobenes zählen nicht.
- Grenzen: Beides schützt vor Vergessen, nicht vor Absicht; alle Sitzungen teilen sich ein GitHub-Konto. Belegt ist nur, dass der Prüfer in dieser Sitzung lief, nicht wofür. Ändert jemand den Inhalt neben einem alten Vermerk „Sirat, <Datum>“, fällt das nicht auf, ebenso wenig ein frei formulierter Satz: Erkannt wird, wo zwei von dreien beieinanderstehen, nämlich sein Name, ein Entscheidungswort und ein Datum.

### Schutz von `main`

GitHub lässt einen Merge nach `main` nur über einen Pull Request zu (ohne verlangte Freigabe), wenn `merge-gate` (aus `ci.yml`) und `e2e-gate` (aus `e2e.yml`) grün sind und der Zweig den neuesten Stand von `main` enthält; `main` lässt sich weder überschreiben noch löschen, Ausnahmen gibt es keine. Beide Torprüfungen laufen an jedem Pull Request, Entwürfe werden mitgeprüft: Sie sind grün, wenn die Prüfung grün war oder zu Recht übersprungen wurde, und rot bei rot, abgebrochen oder gescheitertem Vorab-Job. Die Regel liegt in `.github/rulesets/main.json`; ein Test in `tools/merge-gate` hält ihre Pflicht-Prüfungen und die Job-Namen der Abläufe zusammen.

- Ob eine Prüfung laufen muss, entscheidet der Vorab-Job an den Dateien des geprüften Merge-Commits.
- Reine Doku: jede geänderte Datei endet auf `.md` und liegt unter `docs/`, `.claude/` oder `retell-ai/` oder heißt `README.md` bzw. `CLAUDE.md` (Liste `DOCS_ONLY_PATHS` in `tools/merge-gate/merge-gate.mjs`). Ausgenommen sind Datenwörterbuch, `docs/betrieb-ernstfall.md` und diese Datei, weil Tests sie lesen (`READ_BY_TESTS` daneben). Bei reiner Doku läuft die Prüfkette nicht; `merge-gate` prüft trotzdem Doku-Größe (`check:docs`) und Ist-Architektur (`check:architektur`), nach Sekunden mergebar. Markdown anderswo formatiert die Kette mit Prettier, dafür läuft sie.
- Pull Requests gegen andere Zweige als `main` laufen immer voll. Wird ein Pull Request nachträglich auf `main` umgehängt, startet kein neuer Lauf: danach einen neuen Commit pushen oder den Pull Request schließen und wieder öffnen.
- Wird der Lauf eines Pull Requests abgebrochen (etwa durch einen neuen Push), ist das Tor rot, bis ein neuer Lauf grün ist; notfalls unter Actions „Re-run all jobs“.
- Grenze: Die Regel schützt vor Versehen. Wer Verwaltungsrechte am Repo hat, kann sie ändern oder abschalten, und ein Pull Request kann die Abläufe oder `tools/merge-gate` selbst ändern. Deshalb Änderungen an Prüfregeln und Hooks vor dem Merge ansehen; der Merge-Wächter (`.claude/rules/git.md`) lässt sie und alles andere der Stufe „hoch“ liegen.

Die Befehle gelten aus dem Wurzelordner des Repos:

- Setzen (einmal, mit Admin-Rechten am Repo): `gh api repos/sirat111/Flovu/rulesets --method POST --input .github/rulesets/main.json`. Nach einer Änderung der Datei die bestehende Regel ersetzen: Kennung mit `gh api repos/sirat111/Flovu/rulesets` nachsehen, dann `gh api repos/sirat111/Flovu/rulesets/<id> --method PUT --input .github/rulesets/main.json`.
- Notfall (GitHub Actions gestört, ein dringender Fix muss hinein): Zuerst muss `pnpm check:throwaway` auf genau diesem Stand grün sein, sonst hat niemand die volle Kette gesehen. Dann die Regel abschalten unter Settings → Rules → Rulesets → `main` → Enforcement status „Disabled“, oder per `gh api repos/sirat111/Flovu/rulesets/<id> --method PUT -f enforcement=disabled`. Danach sofort wieder auf „Active“ stellen.

### Abdeckung (Coverage)

`pnpm test:coverage` misst alle drei Testprojekte (`unit`, `db`, `web-staff`) und endet rot unter den Schwellen aus `vitest.config.ts` (`coverage`). Nicht Teil von `pnpm check`: In der CI misst `.github/workflows/weekly.yml` jeden Sonntag auf `main`, von Hand über Actions → Weekly und bei Pull Requests, die die Schwellen ändern. Der Lauf ist keine Pflicht für den Merge; rot heißt ansehen.

### Rot, obwohl nichts kaputt ist

Ein Test hat genau eine Uhr: seine Zeitgrenze in Vitest oder Playwright. Sie soll nur einen Hänger melden. Eine zweite, knappere Uhr macht den Test auf einem vollen Rechner rot. ESLint verbietet deshalb in Tests:

- **eine eigene Frist am Kindprozess** (`spawnSync(…, { timeout })`, `AbortSignal.timeout(…)`, `setTimeout(() => child.kill())`). Stattdessen `spawn` mit dem `signal` des Tests: `it('…', async ({ signal }) => …)`; Vorlagen sind `apps/api/test/helpers/run-script.ts` und `tools/deploy-check/bash-runner.test-support.mjs`. `spawnSync` hält auch die Zeitgrenze des Tests an und taugt nur für kurze Befehle.
- **eine gemessene Dauer** (`Date.now() - start`). Rechenaufwand misst `process.threadCpuUsage()` (`cpuUsage()` zählt fremde Testdateien im selben Prozess mit); eine Frist prüft man über die Reihenfolge der Ereignisse oder eine hereingereichte Uhr (`manual-deadline.ts`, `call-lock-race.ts` in `apps/api/test/helpers/`, für einen eigenen Prozess `.claude/hooks/test/slow-clock.mjs`).

Umwege über Variablen und Hüllen (`promisify(execFile)`) sieht die Regel nicht. Dauert ein Test wirklich lange, bekommt er selbst eine höhere Grenze.

**`pnpm flaky`** nennt Tests, die in den GitHub-Läufen erst rot und auf demselben Commit dann grün waren, mit Tag und Lauf. Fehlt ein Protokoll, sagt die Liste, dass sie unvollständig ist, und der Befehl endet rot. Ein Eintrag ist ein Fehler im Test oder in der App: Ursache suchen, nicht wiederholen lassen.

**Absturz unter Windows.** „Worker exited unexpectedly“ mit Code 3221226505 und ohne weitere Meldung heißt: Die genannte Testdatei ist abgestürzt und nicht geprüft. Neu laufen lassen; andere rote Tests im selben Lauf bleiben rot. Node 24.0 bis 24.15 stürzt unter Windows selten ab, wenn ein Programm eine Verbindung zum eigenen Rechner öffnet, zum Beispiel zur Testdatenbank; behoben ab 24.16 ([nodejs/node#62561](https://github.com/nodejs/node/pull/62561)). Abhilfe ist eine neuere Fassung derselben Linie: `winget show --id OpenJS.NodeJS.LTS --versions` nennt sie, `winget install --id OpenJS.NodeJS.LTS --version <24.x>` holt sie. CI und Server laufen unter Linux und sind nicht betroffen.

### Wissensgraph (graphify)

Unter `graphify-out/` liegt ein lokaler Wissensgraph über Code und Doku (Skill `graphify`; der Ordner ist nie im Repo). Er zeigt, welche ADRs, Arbeitspakete, Anwendungsfälle oder offenen Fragen ein Thema berühren.

- Fragen: `graphify query "<Begriffe>"`, `graphify path "<A>" "<B>"`, `graphify explain "<Knoten>"`. Begriffe so wählen, wie sie in den Beschriftungen vorkommen; Deutsch und Code-Namen mischen.
- Er ist Wegweiser, nicht Quelle: Bei [FEST]-Fragen Briefing und ADR selbst lesen. Konzepte und Code-Symbole sind nur schwach verknüpft.
- Er veraltet still: nach Code-Änderungen `graphify update .` (ohne LLM), nach Doku-Änderungen `/graphify . --update` (Unter-Agenten, kostet Token).
- Nicht einrichten: Git-Hooks, einen Wächter vor dem Lesen oder einen Abschnitt in `CLAUDE.md`; das Repo hat eigene Hooks. Nie über den Business-Brain-Ordner laufen lassen.

---

## 4. Die Datenbank

PostgreSQL 17 mit PostGIS in Docker, nur über `127.0.0.1` erreichbar. Die Entwicklungs-Datenbank heißt `fluvo`.

- **`pnpm db:down`** lässt die Daten stehen. **`pnpm db:reset` löscht alle lokalen Daten.**
- Wächter (`tools/db-guard/cli.mjs`): `db:reset` läuft nur im Entwicklungs-Projekt (`COMPOSE_PROJECT_NAME` leer oder `fluvo`) gegen `fluvo` oder `…_test`, nie mit `pilot` im Namen, und nur bei laufendem Container (er sieht im Volume nach). Läuft der Container nicht: erst `pnpm db:up`. `db:up` und `db:migrate` verweigern eine Pilot-Datenbank ohne Pilot-Projekt (Abschnitt 9).
- Die Einrichtungs-Skripte unter `docker/postgres/init/` laufen **nur bei leerem Volume**. Ändert sich eines, greift es erst nach `pnpm db:reset`.
- Läuft die Datenbank nicht oder fehlt die `.env`, scheitert `pnpm test:db` laut; nichts wird übersprungen.

### Vier Rollen (getrennt, mit Absicht)

| Rolle | Aufgabe |
|---|---|
| `fluvo_migrator` | Eigentümer: Tabellen, Migrationen, Test-Seeds, Schreiben der Straßenliste |
| `fluvo_app` | Laufzeit: keine Sonderrechte, kann die Zeilen-Sicherheit nicht umgehen. Tests verbinden mit ihr (Skill `fluvo-multi-tenant`) |
| `fluvo_backup` | liest alles, schreibt nichts; nur der Sicherungs-Container ([ADR 0062](decisions/0062-sicherung-zugang-ort-zeitplan.md)) |
| `fluvo_operator` | sieht nur die Betreiber-Tabellen; im Code führt nur `withOperator` zu ihr ([ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md)) |

Ein leeres Volume bekommt alle Rollen beim ersten Start. Eine ältere Datenbank (auch die Pilot-Kopie) braucht einmal `pnpm db:backup-role` und `pnpm db:operator-role`, die zweite **vor** `pnpm db:migrate`: Die Migration der Betreiber-Tabellen scheitert ohne die Rolle.

### Migrationen (drizzle-kit)

Schema in `packages/db/src/schema/`, Dateien in `packages/db/migrations/`. Nach einer Schema-Änderung `pnpm db:generate` (vergleicht nur Dateien, ohne Datenbank und ohne `.env`), dann `pnpm db:migrate`; nach jedem `git pull` ebenfalls `pnpm db:migrate` (der Server startet nur, wenn alle Migrationen gelaufen sind).

- **Ein Runner, ein Ledger:** Nur drizzles `migrate` mit `drizzle.__drizzle_migrations`. Auch das Test-Setup (`packages/db/test/global-setup.db.ts`) nutzt ihn.
- **Zeilen-Sicherheit von Hand, in derselben Datei:** drizzle-kit erzeugt nur Tabellen, Indizes und Fremdschlüssel. `ENABLE`/`FORCE ROW LEVEL SECURITY`, Policies über `current_setting('app.tenant_id')` und die `GRANT`s für `fluvo_app` unten an dieselbe Migration anhängen (Muster: `0000_narrow_wolfsbane.sql`). Keine pauschalen `DEFAULT PRIVILEGES`; `order_events` nur `SELECT`/`INSERT`.
- **Eingecheckte Migrationen nie ändern** (`.claude/rules/git.md`), auch nicht den RLS-Teil.
- **Umbauten nur hinzufügend (ADR 0064 §2):** Ein Rückroll tauscht nur das Programm, nie die Datenbank; die vorige Fassung muss mit der umgebauten Datenbank laufen. `pnpm check:migrations` (`tools/migration-safety/`) liest jede Migration als Text und meldet Entfernen, Umbenennen, geänderte Typen, neue Pflichtspalten ohne Vorgabewert, `SET NOT NULL`, `DROP DEFAULT`, neue oder ersetzte Regeln (CHECK, UNIQUE, Fremdschlüssel, Auslöser) auf bestehenden Tabellen, entzogene Rechte, geänderte Zeilen-Regeln, ersetzte Funktionen und alles, was es nicht einordnen kann. Sicher sind zwei Auslieferungen: erst hinzufügen und beides bedienen, später entfernen. Eine Ausnahme steht als Kommentar direkt über der Anweisung, `-- rueckroll-ausnahme <regel>: <Begründung>`, und braucht Sirats Ja; alte Fälle bis 0073 stehen in `legacy-exceptions.mjs`. Nicht geprüft: geänderte Daten (`UPDATE`, `DELETE`), was eine Funktion oder Sicht fachlich tut (Umbau-Anweisungen in ihrem Rumpf liest die Prüfung mit), und ob die vorige Fassung wirklich läuft.
- Scheitert `pnpm db:migrate` auf einer alten Entwicklungs-Datenbank ohne Meldung, liegen meist doppelte Zonennamen aus alten Testdaten vor (Migration 0028): `pnpm db:reset`, danach `pnpm seed`.
- **Migration 0057 (Betreiber-Anmeldung, ADR 0071)** bricht mit eigener Meldung ab, wenn `operator_accounts` oder `operator_audit_log` schon Zeilen enthalten. Lokal dann `pnpm db:reset`.

---

## 5. Die Vorführung: `pnpm demo`

`pnpm demo` (Einstieg `apps/api/demo/demo.ts`, Ablauf `demo-run.ts`) zeigt den Gesamtablauf auf der Konsole, prüft jeden Schritt selbst (Abweichung: Exit 1) und **setzt die lokale Datenbank zu Beginn zurück**. Alle Daten sind erfunden.

- **Teile ohne `.env`:** `pnpm demo:<teil>:throwaway` mit `meldeweg`, `angebote`, `onboarding`, `voice`, `voice-retell`, `voice-agent`, `voice-agent-sync`, `voice-after-call`, `voice-order`, `voice-intake`. Ohne `:throwaway` laufen sie gegen die Datenbank aus der Umgebung des Aufrufs und setzen sie zurück.
- **`pnpm demo:backup`** baut das Sicherungs-Image und zeigt Sicherung, Verschlüsselung und abgelehntes Hochladen mit Wegwerf-Containern.
- **`pnpm seed`** legt Testdaten für die Annahme-App an, darunter zwei unquittierte KI-Bestellungen und Bestellungen in jedem Endzustand. Quittieren verändert sie: vor einer zweiten Vorführung neu seeden. `pnpm seed:closed` schließt das Testrestaurant ab jetzt.
- **`pnpm demo:betreiber:throwaway`** zeigt nur den Betreiber-Bereich ([ADR 0071](decisions/0071-betreiber-zugang.md)): Konto per Befehl anlegen, anmelden, falsche Passwörter bis zur Pause je Herkunft, falsche Codes bis zur harten Sperre, Freigabe per Befehl, abmelden, Protokoll; danach das Verzeichnis der Restaurants und die Rechnungsdaten je Kunde.
- **`pnpm serve:betreiber:throwaway`** startet mit Wegwerf-Datenbank und Testdaten beide gebauten Apps: Restaurant-App unter `http://127.0.0.1:3000`, Betreiber-Bereich unter `http://operator.localhost:3000`. Es legt ein erfundenes Vorführ-Konto an und zeigt Name, Passwort, das Geheimnis als `otpauth://`-Zeile und laufend den gültigen Code. Nur dieser Weg zeigt Zugangsdaten; ohne Wegwerf-Datenbank verweigert er den Start.
- **Browser-Tests** laufen immer mit eingeschaltetem Betreiber-Bereich; mit eigener `.env` müssen dort `FLOVU_OPERATOR_USER`, `FLOVU_OPERATOR_PASSWORD` und `FLOVU_OPERATOR_TOTP_KEY` stehen, sonst bricht der Lauf vor den Testdaten mit einer Meldung ab.
- **`pnpm serve:printer:throwaway`** startet die App mit einem angemeldeten Drucker ohne Gerät auf `http://127.0.0.1:3000` (Nachdruck vorführen).
- **`pnpm serve:callbacks:throwaway`** startet die App mit drei offenen Rückruf-Zetteln der Telefon-KI auf `http://127.0.0.1:3000` (Abschnitt „Zurückrufen“ und Live-Meldung vorführen). Im selben Fenster legt `b` + Enter eine KI-Bestellung an (klingelt am Tablet), `r` + Enter einen neuen Rückruf; das geht auch bei `serve:throwaway` und `serve:printer:throwaway`.
- **Anderer Port** für alle `serve:…:throwaway`-Befehle: `FLOVU_PORT=3100 pnpm serve:throwaway` (Git Bash) bzw. `$env:FLOVU_PORT='3100'; pnpm serve:throwaway` (PowerShell).
- **Vorführung am Tablet** mit HTTPS: [betrieb-tablet-vorfuehrung.md](betrieb-tablet-vorfuehrung.md).
- **Neue App-Fassung:** Der Server merkt sich die Dateinamen beim Start; nach einem Build neu starten. Die App übernimmt die neue Fassung selbst, sobald nichts offen ist und 30 Sekunden niemand tippt. Steht unten rechts „Aktualisierung klemmt, bitte melden.“, nennt die Browser-Konsole den Grund. Die Fassung in der Leiste kommt aus `FLOVU_APP_VERSION`, sonst aus dem Git-Stand. Ein Tablet ohne „Fassung“ in der Leiste einmal aus der Liste der letzten Apps wegwischen.

### Gemeinsame Regeln der Betreiber-Befehle

Gelten für `tenant:create`, `onboard`, `streets:import`, `printer:register`, `dispatch:requeue` (Skripte in `apps/api/ops/`):

- **Sirat führt sie selbst im eigenen Terminal aus.** Einladungs-Link und Drucker-Schlüssel erscheinen nur einmal und nie in einer Agenten-Sitzung, einem Ticket oder einer Datei im Repo. Tenant-ID, Nutzer-ID des Inhabers und Geräte-ID außerhalb des Repos notieren.
- Sie laufen nur gegen eine Datenbank auf diesem Rechner (`PGHOST` lokal, notfalls SSH-Tunnel) oder im Betreiber-Container auf dem Server, nie unter einer Testkennung (`VITEST`, `NODE_ENV=test`). Welche Datenbank gemeint ist, bestimmt allein die `.env`: vorher prüfen. Die Prüfung schützt vor Versehen, sie ist keine Sicherheitsgrenze.
- Mit Pfaden immer `pnpm --silent …`: Sonst zeigt pnpm die Befehlszeile samt Ordnerpfad, der oft den Kundennamen trägt.
- Meldet ein Befehl „Ausgang unklar“, nie blind wiederholen: erst mit der genannten Tenant-ID nachsehen.

### Betreiber-Konten verwalten: `pnpm operator:account`

```bash
pnpm operator:account <create|reset-password|reset-totp|unlock|disable|status> --login <name>
```

Braucht ein Terminal, die laufende Datenbank und in `.env` Betreiber-Zugang und `FLOVU_OPERATOR_TOTP_KEY`. Das Passwort tippst du zweimal verdeckt ein, nie als Argument; den Schlüssel des zweiten Faktors zeigt der Befehl einmal als Text und speichert erst nach einem richtigen Code aus der App. Was jeder Unterbefehl bewirkt: [ADR 0071](decisions/0071-betreiber-zugang.md) Punkt 5. Auf dem Server läuft er im laufenden Programm-Container (`docker compose … exec app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/operator-account.ts …`), nie im Wartungs-Container: [betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md).

### Ein echtes Restaurant anlegen: `pnpm tenant:create`

Ausnahmeweg ohne Kunden-Ordner: Restaurant mit leerer Karte, sonst nichts. Der reguläre Weg ist `pnpm onboard` (unten); dort steht die zweite Nummer in `restaurant.csv`.

```bash
pnpm tenant:create --name "Name des Restaurants" --timezone Europe/Berlin --cutoff 04:00 --invite
```

- `--timezone` als Gebiet/Ort; Kürzel wie `CET` werden abgelehnt. `--cutoff` ist die Tagesgrenze, nicht zwischen `02:00` und `02:59` (Zeitumstellung).
- Die zweite Nummer, an die die KI durchstellt, wenn das Tablet nicht erreichbar ist, ist Pflicht. Sie ist kein Schalter (sonst stünde sie im Shell-Verlauf und in der Prozessliste): Der Befehl fragt am Terminal danach, sonst liest er sie als erste Zeile von stdin. Nur deutsche Mobil- und Festnetznummern (`+49 …` oder `0 …`, gespeichert als E.164), keine 0700/0800/0900/0180/0137/0118/031/032. Ohne gültige Nummer bricht er mit Code 2 ab, ohne die Datenbank zu berühren. Die Befehle nennen sie nie; was am Terminal eingetippt wird, steht aber auf dem Bildschirm.
- `--invite` stellt den Einladungs-Link aus: beginnt mit `/einladung#t=…`, wird an die Server-Adresse gehängt, gilt 7 Tage und einmal.
- `--test` legt ein Test-Restaurant an (`tenants.is_test`, auch mit `--invite`): seine Bestellungen erben die Testmarke (`orders.is_test`); Anrufe und Bestellungen dort zählen nicht für Provision und Kennzahlen; die Ausgabe nennt es ausdrücklich. Die Marke lässt sich danach in der App nicht ändern.
- **Nur einmal ausführen.** Jeder Aufruf legt ein neues Restaurant an; doppelte Namen erkennt dieser Befehl nicht. Scheitert die Einladung nach dem Anlegen, sie über `POST /invitations` mit Betreiber-Schlüssel nachholen.

### Ein Restaurant aus einem Kunden-Ordner einrichten: `pnpm onboard`

Regelweg: Dateien prüfen, Restaurant anlegen, Karte importieren, Inhaber einladen. Den Ablauf je Kunde führt [onboarding-checkliste.md](onboarding-checkliste.md), die Entscheidung steht in ADR 0057.

**Kunden-Ordner** außerhalb des Repos, mit bis zu sieben CSV-Dateien aus der Erfassungsvorlage (`docs/vorlagen/erfassung/erfassungsvorlage.xlsx`; Beispielzeilen je Datei in `docs/vorlagen/speisekarte-import/`). Die drei Vorlagen-Befehle brauchen weder Datenbank noch `.env` und lehnen Pfade im Repo ab:

```bash
pnpm --silent onboard:template --out "<Kunden-Ordner>\erfassung.xlsx"
pnpm --silent onboard:fill --json "<Kunden-Ordner>\karte.json" --out "<Kunden-Ordner>\erfassung.xlsx"
pnpm --silent onboard:convert --file "<Kunden-Ordner>\erfassung.xlsx" --dir "<Kunden-Ordner>"
```

`onboard:fill` füllt aus dem JSON des Skills `karte-erfassen`. `onboard:convert` schreibt alles oder nichts und lehnt Beispielzeilen, unbeantwortete Fragen, fehlende oder unmögliche Pflichtangaben und Zellen ab, die Excel nicht als Text hält.

| Datei | Zu beachten |
|---|---|
| `restaurant.csv` | genau eine Zeile; Adresse und Telefon stehen im Fuß des Bons, dürfen einzeln fehlen und leeren nichts; `Durchstellnummer` (zweite Nummer zum Durchstellen) ist Pflicht, nur deutsche Mobil- oder Festnetznummer und nicht dasselbe wie das Telefon; mit `--tenant --apply` gesetzt nur, wo das Restaurant noch keine hat, auch wenn die Karte schon da ist; eine abweichende gespeicherte bleibt (ändert der Inhaber) |
| `kategorien.csv`, `gerichte.csv` | Pflicht |
| `extras.csv`, `pflichtauswahl.csv` | dürfen fehlen, solange kein Gericht darauf verweist |
| `lieferzonen.csv` (darf fehlen) | **Spalte PLZ in Excel als Text**, sonst fehlt die führende Null. Gleiche PLZ mehrfach erlaubt, gleicher Ortsteil nicht. Lieferzeit in Minuten, muss ins Zeitraster passen (`off_raster`) |
| `oeffnungszeiten.csv` (darf fehlen) | Fenster über Mitternacht erlaubt; ein Wochentag ohne Zeile wird Ruhetag. Feiertage trägt der Inhaber-Bereich ein |

Lieferzonen, Öffnungszeiten, Adresse und Telefon setzt der Ordner **nur zusammen mit dem ersten Import**, alles oder nichts. Danach gilt die Datenbank; Änderungen laufen über den Inhaber-Bereich. Die Straßenliste kommt danach mit `pnpm streets:import`.

1. **Probelauf**, schreibt nichts. Wiederholen, bis kein Fehler mehr kommt; Meldungen nennen Datei, Zeile, Spalte und Grund, nie Inhalte.

   ```bash
   pnpm --silent onboard --dir "<Kunden-Ordner>"
   ```

2. **Einrichten.** Zeigt sofort die Tenant-ID (nur dieses eine Mal).

   ```bash
   pnpm --silent onboard --dir "<Kunden-Ordner>" --apply
   ```

3. **Inhaber einladen**, gleich mit `--apply --invite` oder später ohne `--apply`. Unter dem Link steht die Nutzer-ID des Inhabers.

   ```bash
   pnpm --silent onboard --dir "<Kunden-Ordner>" --tenant <Tenant-ID> --invite
   ```

**Wenn etwas schiefgeht**, nennt die Meldung den nächsten Befehl. Die Regeln dahinter:

- Steht das Restaurant schon (gleicher Name, gleiche Zeitzone), lehnt `--apply` ohne `--tenant` ab und nennt die Tenant-ID. Ab dann **immer mit `--tenant <Tenant-ID>`** weitermachen; der Befehl vergleicht dabei Name und Zeitzone mit `restaurant.csv`.
- „Ausgang unklar“: denselben Schritt mit `--tenant` wiederholen. Nur bei „gibt es kein Restaurant“ wurde nichts angelegt.
- `menu_not_empty`: Die Karte ist schon importiert. Fehlt nur die Einladung: `--tenant … --invite`, **nicht** `--apply`.
- `delivery_setup_not_empty`: Es gibt schon Zonen oder Öffnungsfenster. Die zwei Dateien aus dem Ordner nehmen oder im Inhaber-Bereich pflegen.
- `owner_exists`: Es gibt schon einen Inhaber, auch einen nur eingeladenen. Einen neuen Link für ihn stellt `--owner-reset` aus (nächster Abschnitt).

#### Neuer Link für den Inhaber: `--owner-reset`

Für: Code vergessen, Handy verloren, erster Link nie angekommen ([ADR 0026](decisions/0026-inhaber-zugang-einladung.md)). Vorher sicherstellen, dass wirklich der Inhaber fragt ([Notfallplan](betrieb-notfallplan.md), Fall H).

```bash
pnpm --silent onboard --dir "<Kunden-Ordner>" --tenant <Tenant-ID> --owner-reset
```

- Nur mit `--tenant`, nie mit `--apply` oder `--invite`. `restaurant.csv` muss zum Restaurant passen (Name, Zeitzone); die übrigen Dateien liest der Lauf nicht.
- Vor dem Link zeigt der Befehl Tenant-ID, Zeitzone, Testmarke und Nutzer-ID des Inhabers, nie einen Namen. Hat das Restaurant keinen oder mehr als einen aktiven Inhaber, bricht er ab und ändert nichts; ohne Inhaber ist `--invite` der Weg.
- Der Link gilt einmal und 7 Tage. Er steht nur in dieser Ausgabe, gespeichert wird sein Hash.
- **Bis zum Einlösen** gilt der bisherige Code weiter, laufende Anmeldungen bleiben. **Beim Einlösen** setzt der Inhaber einen neuen Code, das Gerät in seiner Hand wird eingerichtet, alle seine laufenden Anmeldungen enden; die der Mitarbeiter laufen weiter.
- Bisherige Geräte bleiben eingerichtet. Ein verlorenes sperrt der Inhaber danach selbst unter „Mitarbeiter und Geräte“.
- Jeder neue Link macht ältere, noch offene Links für ihn ungültig; bei „Ausgang unklar“ den Befehl einfach wiederholen.
- Eine Sperre nach zu vielen falschen Codes hebt der Link nicht auf; sie endet nach wenigen Minuten von selbst.
- Im Protokoll des Restaurants stehen Ausstellen und Einlösen, nur mit Kennungen.

#### Auf dem Server einspielen

Der Kunden-Ordner liegt nie als Datei auf dem Server. `onboard:pack` packt ihn lokal in eine Textzeile, die per ssh in den Betreiber-Container geht (`<dc>` siehe „Umbau und Betreiber-Befehle auf dem Server“). Drei getrennte Läufe in PowerShell, jeder frisch gepackt:

```
pnpm --silent onboard:pack --dir "<Kunden-Ordner>" | ssh <kurzname> "<dc> run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/onboard.ts --stdin"
```

1. **Probelauf:** wie oben.
2. **Einrichten:** hinten `--stdin --apply`, Tenant-ID notieren.
3. **Inhaber einladen:** hinten `--stdin --tenant <Tenant-ID> --invite`.

Neuer Link für den Inhaber: derselbe Aufruf, hinten `--stdin --tenant <Tenant-ID> --owner-reset`.

- Ohne `--silent` und ohne `-T` kommt die Zeile nicht unverändert an („keine unveränderte Zeile“). Dieselbe Meldung kommt, wenn der Server einen älteren Stand hat: erst ausliefern.
- Verbindung abgerissen: Schritt wiederholen. Lehnt Schritt 2 ab und nennt die Tenant-ID, weiter mit `--stdin --tenant <Tenant-ID> --apply`; bei `menu_not_empty` weiter mit Schritt 3.
- Die Ausgabe sieht nur der Aufrufer. Windows PowerShell 5.1 hängt BOM und Zeilenende an, das verträgt der Befehl; sonst `pwsh` versuchen.

### Gescheiterte Zustellung wieder anstoßen: `pnpm dispatch:requeue`

Scheitert ein Modul (z. B. der Druck) an einem Ereignis, versucht der Server es noch viermal (10, 20, 40, 80 s) und gibt dann auf. Jeder Fehlschlag steht als `dispatch_delivery_failed` im Log, mit Tenant-ID, Bestell-ID, Modul und Fehlerart. Ist die Ursache behoben:

```bash
pnpm dispatch:requeue --tenant <Tenant-ID> --order <Bestell-ID>
```

Ändert nur den Zustellstand, nie das Ereignis-Log. Endet eine Zustellung bei laufendem Server noch einmal „blockiert“, wiederholen. Ein spät angestoßener Erstdruck druckt einen Bon mit Kundendaten: vorher prüfen, ob er noch gebraucht wird. `dispatch_tenant_failed` heißt: Der Durchlauf für dieses Restaurant konnte gar nicht arbeiten.

### Einen Bondrucker anmelden: `pnpm printer:register`

```bash
pnpm printer:register --tenant <Tenant-ID> --label "Drucker Tresen"
```

Gibt **Geräte-ID** und **Schlüssel** aus (Star TSP143IV, CloudPRNT; Skill `fluvo-printing`, ADR 0058). Jeder Aufruf legt einen weiteren Drucker an. In der Weboberfläche des Druckers unter CloudPRNT: Server-URL `https://<Rechner>:<Port>/api/cloudprnt`, Benutzer = Geräte-ID, Passwort = Schlüssel.

- Gespeichert wird nur der Hash des Schlüssels; er gilt bis zum Widerruf. Ein neuer Drucker macht einen alten Schlüssel nicht ungültig: erst widerrufen, dann neu anmelden.
- **Widerrufen:** Einen Befehl gibt es noch nicht. Der Weg ist `POST /api/devices/<Geräte-ID>/revoke` mit dem JSON-Body `{}` aus einer angemeldeten Inhaber-Sitzung.

### Probe-Bon am echten Drucker: `pnpm demo:bon-probe`

Druckt einen erfundenen Lieferbon ohne Datenbank und Schlüssel, zur Abnahme von Logo und Bon-Bild. Der Befehl zeigt Adressen `http://<Rechner-IP>:8787/cloudprnt` (`--port <Zahl>`); im Drucker nur die Server-URL kurz darauf stellen und danach zurückstellen. Enter bietet den Bon erneut an, `q` + Enter beendet.

**Vorsicht:** Der Drucker kann seinen Schlüssel unverschlüsselt an die eingetragene Adresse mitschicken: nur im eigenen Netz, nur die Adresse des eigenen Rechners. Solange die Adresse umgestellt ist, holt der Drucker keine echten Bons: nicht während der Öffnungszeit.

### Straßenliste einspielen: `pnpm streets:import`

Die Annahme schlägt Straßen nur für PLZ mit aktiver Lieferzone vor (ADR 0029). Reihenfolge: erst `onboard`, dann `streets:import`.

```bash
node --import ./apps/api/demo/enable-ts.mjs tools/osm-streets/src/cli.ts --out <außerhalb>/strassen.csv 10115 10117
pnpm --silent streets:import --file <außerhalb>/strassen.csv
pnpm --silent streets:import --file <außerhalb>/strassen.csv --apply --tenant <Tenant-ID>
```

Erste Zeile holt die Straßen ([README](../tools/osm-streets/README.md)), zweite ist der Probelauf ohne Datenbank, dritte spielt ein (alles oder nichts je Datei, Wiederholen legt nichts doppelt an). `--tenant` nennt PLZ ohne Lieferzone.

- Die CSV kommt **nie ins Repo** (Größe, Lizenz ODbL, Q57). Dateinamen ohne Kundennamen.
- Geschrieben wird als `FLOVU_MIGRATOR_USER`; eine andere Rolle lehnt die Datenbank ab (42501).
- Höchstens 20 MB je Datei, UTF-8. Nie zwei Läufe gleichzeitig.
- Auf dem Server per stdin: `<dc> run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/streets-import.ts --file - --apply --tenant <Tenant-ID> < strassen.csv`

### Fremde Images erneuern

Node, PostGIS und Traefik (der Türsteher) stehen mit Tag und Digest fest. Dependabot schlägt montags neue Fassungen als Pull Request vor, frühestens sieben Tage nach ihrem Erscheinen (`.github/dependabot.yml`). Dafür müssen sie wörtlich in `FROM` oder `image:` stehen, nicht hinter einer Variablen; `tools/pin-check` prüft das in `pnpm check`.

| Image | Wo es steht | Der Vorschlag |
|---|---|---|
| Node | `Dockerfile`, Stufe `node-base` | ist vollständig. Eine neue Hauptfassung kommt nicht: Sie folgt `engines` und `.nvmrc` |
| Traefik | `deploy/server/compose.yml` | ist vollständig; `proxy.yml` und `server.yml` prüfen die vorgeschlagene Fassung |
| PostGIS | `docker-compose.yml`, `deploy/server/compose.yml`, `Dockerfile`, `ci.yml`, `image-build.yml` | ändert nur die zwei Compose-Dateien und ist rot, bis die übrigen nachgezogen sind; die Meldung nennt jede Zeile |

- **Ausgeliefert** werden Türsteher und Datenbank mit der neuen `compose.yml`: Der nächste Deploy startet beide mit dem neuen Image, die Datenbank schon beim Schritt „Sichern“, also vor der Sicherung. Deshalb nur im Wartungsfenster, und vorher noch mit der alten `compose.yml` sichern. `rollback.sh` stellt keines der beiden Images zurück.
- **Ein neues PostGIS-Image kann ein anderes Betriebssystem mitbringen,** mit neuem Tag fast immer, aber auch unter demselben. Unter dem Bestand ändert sich dann die Sortierung von Text, und Indizes darauf können falsch werden. Vor dem Merge klären: `REINDEX` samt `ALTER DATABASE … REFRESH COLLATION VERSION`, die Fassung von `age` im `Dockerfile` und ein Rückspielen der Sicherung (`pnpm check:restore`). Das ist ein eigenes Arbeitspaket; bis dahin den Vorschlag offen lassen.
- **Neues PostgreSQL** schlägt Dependabot nicht vor: Der Bestand zieht dabei mit Abzug und Rückspielen um.

### Paket bauen und lokal starten

flovu wird als Image ausgeliefert (ADR 0059). Das `Dockerfile` hat die Ziele `app` (Server samt Tablet-App) und `ops` (dazu Migrationen und Betreiber-Skripte); `.dockerignore` ist eine Positivliste.

```bash
docker build --target app -t fluvo-app:local .
docker build --target ops -t fluvo-ops:local .
pnpm check:image <image> <app|ops|backup> [--network <netz>]
```

- Erst `ops` prüfen, dann `app`: So laufen die Migrationen, bevor der Server startet. Das Ziel `backup` braucht weder Datenbank noch `--network`.
- Fehlt das Basis-Image lokal, lädt `check:image` es vorab, bei einer Netz-Störung bis zu dreimal. Bleibt es dabei, nennt die Meldung Netz oder Registry als Ursache; das ist kein Befund am geprüften Image.
- `check:image` läuft nur gegen eine Wegwerf-Datenbank in einem eigenen Docker-Netz, Zugang aus der Umgebung des Aufrufs (`PGHOST` = Containername, `PGPORT` 5432). Der Datenbankname muss auf `_image_check` enden.
- Den Datenbank-Container mit `--rm` und `--tmpfs /var/lib/postgresql/data` starten, sonst bleibt ein anonymes Volume liegen. In Git Bash dazu `MSYS_NO_PATHCONV=1`. Danach das Netz entfernen.
- **`pnpm image:serve`** startet `fluvo-app:local` auf `https://localhost:8443`. Braucht die laufende Datenbank, einen Geräte-Code aus `pnpm seed` und `FLOVU_TLS_CERT_FILE`/`FLOVU_TLS_KEY_FILE` (mkcert, [betrieb-tablet-vorfuehrung.md](betrieb-tablet-vorfuehrung.md)) in der `.env` oder im Terminal.
- **`pnpm check:proxy`** prüft den Türsteher aus `deploy/proxy/` mit einem Stellvertreter ([ADR 0061](decisions/0061-betrieb-hinter-dem-tuersteher.md)). **`pnpm proxy:serve [image]`** zeigt das Image dahinter unter `https://flovu-proxy.localhost:8443`: In der Betriebsart `proxy` antwortet flovu nur auf seinen Rechnernamen (`FLOVU_PUBLIC_HOST`), auf fremde Namen mit 421.

Die CI prüft Image, Türsteher und Aufstellung bei Pull Requests, die sie berühren (`image.yml`, `proxy.yml`, `server.yml`); diese Prüfungen sind keine Pflicht für den Merge. Nach jedem Merge mit Code ruft `image.yml` als Job `verify-main` die Prüfkette aus `ci.yml` auf und lädt die Images erst danach hoch.

### Server-Aufstellung

Auf dem Server läuft flovu als Aufstellung aus sieben Diensten (Türsteher, Programm, Datenbank, Sicherung, Wegwerf-Probe; nur einzeln gestartet und ohne Protokoll: Betreiber-Container und `backup-open`) aus `deploy/server/compose.yml` ([ADR 0064](decisions/0064-server-aufstellung-und-deploy-befehl.md)). Laufzettel für Sirat: [betrieb-live-tag.md](betrieb-live-tag.md), [betrieb-ernstfall.md](betrieb-ernstfall.md), [betrieb-notfallplan.md](betrieb-notfallplan.md).

- `pnpm check:server` prüft die Dateien statisch.
- `pnpm check:server-stack` stellt alles mit Wegwerf-Geheimnissen auf und prüft Gesundheit, Rollen und Netzgrenzen.
- `pnpm server:serve` lässt die Aufstellung laufen, Strg+C räumt ab.
- `pnpm check:deploy` prüft `deploy.sh`, `rollback.sh` und `status.sh` gegen mehrere Fassungen samt Aufräumen, dazu den ersten Start mit `temporary-certificate.sh` und den Wechsel zum echten Zertifikat (Attrappe der Zertifikatsstelle). `pnpm check:restore` prüft den Rückspiel-Weg samt Löschregister auf zwei Wegwerf-Servern.

`check:server-stack`, `check:deploy` und `check:restore` belegen dieselben festen Netze: **nie gleichzeitig**.

#### Einmalig auf einem neuen Server (von Hand)

Voraussetzung: Debian mit Docker, `ufw`, automatischen Sicherheits-Updates und Zeitabgleich; Zwei-Faktor-Anmeldung bei Hoster und Domain-Anbieter; DNS A/AAAA auf den Server, CAA für Let's Encrypt. Befehle für PowerShell auf dem eigenen Rechner; `<ip>` steht nicht im Repo.

1. **Eigener Schlüssel mit Passphrase:** `ssh-keygen -t ed25519 -a 100 -f $HOME\.ssh\flovu_<server>_ed25519`, prüfen mit `ssh-keygen -y -f …`. Für den Agenten: `Set-Service ssh-agent -StartupType Automatic; Start-Service ssh-agent` (als Administrator), dann `ssh-add …`.
   - **Produktion:** je Umgebung ein neuer Schlüssel, **ohne ssh-agent**. Der Eintrag `Host <kurzname>` bekommt zusätzlich `IdentityAgent none`, `IdentitiesOnly yes`, `AddKeysToAgent no`, `ForwardAgent no`. Prüfen: `ssh-add -l` zeigt den Schlüssel nicht.
   - Windows: Rechtsklick ins Fenster kopiert markierten Text, statt einzufügen. Bei `ssh -t` kommt Strg+V nicht an, dort Rechtsklick ohne Markierung.
2. **Betriebs-Nutzer `flovu`** (noch als root): `useradd -m -s /bin/bash -G sudo,docker flovu` und `install -d -m 700 -o flovu -g flovu /home/flovu/.ssh`.
   - Schlüssel ablegen: `Get-Content <schlüssel>.pub | ssh root@<ip> "tr -d '\r' > /home/flovu/.ssh/authorized_keys && chown flovu:flovu /home/flovu/.ssh/authorized_keys && chmod 600 /home/flovu/.ssh/authorized_keys"`
   - sudo-Passwort aus der Zwischenablage (Befehl einfügen, Passwort kopieren, dann Enter): `"flovu:$(Get-Clipboard)" | ssh root@<ip> "tr -d '\r' | chpasswd"`
   - Eintrag `Host <kurzname>` mit `HostName`, `User flovu`, `IdentityFile`, `IdentitiesOnly yes` in `$HOME\.ssh\config`. Test: `ssh -t <kurzname> "sudo -v && docker ps"`.
   - Die Gruppe `docker` kommt Root-Rechten gleich; geschützt wird der Zugang über Schlüssel und Passphrase.
   - **Produktion:** `useradd -u 1001 …`. Ohne `-u` bekommt `flovu` die uid 1000 des Nutzers in den Containern. Prüfen: `id flovu`.
3. **root aussperren**, erst nach dem Test aus Schritt 2: `deploy/server/host/sshd-flovu.conf` nach `/etc/ssh/sshd_config.d/10-flovu.conf`, andere eigene Dateien dort entfernen, `sshd -t && systemctl reload ssh`. Prüfen: `ssh <kurzname> whoami` geht, `ssh root@<ip>` nicht. Ausgesperrt: Konsole im Panel des Hosters.
4. **Host einrichten.** Dateien in einen eigenen Ordner, nicht nach `/tmp`:
   `ssh <kurzname> "mkdir -p -m 700 ~/prep"`, dann `scp deploy\server\host\setup-host.sh deploy\server\host\daemon.json deploy\server\host\journald-fluvo.conf deploy\server\host\disk-watch.sh deploy\server\host\flovu-disk-watch.service deploy\server\host\flovu-disk-watch.timer <kurzname>:prep/`, dann `ssh -t <kurzname> "sudo bash ~/prep/setup-host.sh <rechnername>"`. Am Ende steht `HOST-FERTIG`. Bricht bei aktivem swap ab: erst `swapoff -a` und den Eintrag aus `/etc/fstab` entfernen. Wiederholbar, startet dabei Docker neu.
5. **Prüfen, was wartet:** `ssh <kurzname> 'ss -tlnH'` zeigt nur `:22`. Von außen über IPv4 **und** IPv6 prüfen, nach dem ersten Ausliefern noch einmal.
6. **Firewall:** mit sudo `ufw default deny incoming`, `ufw default allow outgoing`, `ufw allow 22/tcp`, `ufw allow 80/tcp`, `ufw allow 443/tcp`, `ufw enable`; `ufw status verbose` prüfen. Docker umgeht `ufw` für veröffentlichte Ports, deshalb veröffentlicht nur der Türsteher welche.
   - **Produktion:** `ufw limit 22/tcp` statt `allow`. Die Bremse sperrt kurz bei mehr als etwa sechs Anmeldungen in 30 Sekunden: zwischen `ssh`- und `scp`-Befehlen warten.
7. **Zugang zur Image-Ablage (ghcr.io):** auf GitHub ein **klassisches** Token nur mit `read:packages` und Ablaufdatum, in KeePassXC ablegen. Befehl einfügen, **dann** das Token kopieren, dann Enter:
   `$t = Get-Clipboard; if ($t -like 'ghp_*') { $t | ssh <kurzname> "docker login ghcr.io -u sirat111 --password-stdin" } else { 'Kein Token in der Zwischenablage' }; $t = $null`
8. **Schlüsselpaar für die Sicherung (age)**, je Umgebung neu, auf dem eigenen Rechner mit dem Sicherungs-Image aus der Release-Datei:
   `docker run --rm -v "${env:TEMP}:/out" --entrypoint age-keygen <sicherungs-image> -o /out/flovu-age.txt`
   Nicht mit `>` umleiten (PowerShell 5.1 schriebe UTF-16). Die Datei als Anhang in KeePassXC legen, den öffentlichen Schlüssel mit `Select-String "public key" $env:TEMP\flovu-age.txt` anzeigen, dann die Datei löschen. Nicht über die Zwischenablage. **Der private Schlüssel kommt nie auf den Server.** Schlüsselwechsel: `FLOVU_BACKUP_AGE_RECIPIENT` in `/srv/flovu/secrets/backup.env` von Hand ersetzen und neu ausliefern.
9. **Aufstellung, Ordner und Geheimnisse.** Archiv aus dem Commit, den man ausliefert, außerhalb des Repo-Ordners:
   `git archive --format=tar.gz -o $env:TEMP\flovu-deploy.tar.gz <commit> deploy/server docker/postgres/init`
   Dann `scp $env:TEMP\flovu-deploy.tar.gz deploy\server\host\prepare-server.sh <kurzname>:prep/` und `ssh -t <kurzname> "sudo bash ~/prep/prepare-server.sh <rechnername> <age-öffentlicher-schlüssel> ~/prep/flovu-deploy.tar.gz <betreiber-name>"`. Am Ende steht `VORBEREITUNG-FERTIG`. `<betreiber-name>` ist der eigene Rechnername des Betreiber-Bereichs ([betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md)); Pflicht, solange er in `server.env` fehlt, sonst bricht das Skript ab, bevor es etwas ändert. Unter `/srv/flovu` entstehen `app`, `secrets` (frisch erzeugte Passwörter, Rechte 600), `state`, `releases`, `acme` und `server.env`. **Wiederholbar:** ersetzt nur `app`; Geheimnisse und `server.env` bleiben und müssen zu Rechnername und age-Schlüssel passen. Liegen im laufenden `proxy/dynamic` von Hand angelegte Dateien, bricht es vor dem Tausch ab und nennt sie; `--drop-proxy-files` als erstes Argument verwirft sie bewusst. Welche Werte übereinstimmen müssen: `deploy/server/secrets.example/`.
10. **Plattenwarnung:** Der Timer aus Schritt 4 meldet stündlich die Belegung an den Wächter (ADR 0060). Beim Wächter eine eigene Prüfung je Umgebung anlegen (Zeitraum und Nachfrist je 1 Stunde). Adressen ablegen (Befehl einfügen, dann Ping-Adresse kopieren, dann Enter):
    `$u = "$(Get-Clipboard)".Trim(); if ($u -like 'https://*') { "FLOVU_DISK_WATCH_URL=$u", "FLOVU_DISK_WATCH_FAIL_URL=$u/fail" | ssh <kurzname> "umask 077; tr -d '\r' > /srv/flovu/secrets/disk-watch.env" } else { 'Keine https-Adresse in der Zwischenablage' }; $u = $null`
    Prüfen: `ssh <kurzname> /usr/local/bin/flovu-disk-watch` zeigt „Platte in Ordnung …“ („nicht gezählt“: Adresse falsch oder Eintrag beim Wächter gelöscht); Läufe des Timers mit `sudo journalctl -u flovu-disk-watch.service -n 20 --no-pager`. Schwelle wahlweise `FLOVU_DISK_WATCH_MAX_PERCENT=<1–99>` (Vorgabe 85); zur Probe kurz auf 1 setzen und wieder entfernen.
11. **Zweiter Ort und Wächter (`backup.env`, `app.env`)** mit `deploy/server/host/set-secret.sh`: `scp deploy\server\host\set-secret.sh <kurzname>:`, dann `ssh <kurzname> "chmod 700 ~/set-secret.sh"`.
    - Aufruf: `<wert> | ssh <kurzname> "~/set-secret.sh <app|backup> FLOVU_NAME"`, Ausgabe nur `NAME gesetzt (<n> Zeichen)`. **Nie mit `sudo`**, Aufrufe nacheinander, genau eine Zeile, nur ASCII ohne `$` und Anführungszeichen.
    - Geheime Werte aus KeePassXC, nie über Zwischenablage oder Chat: `$v = & "C:\Program Files\KeePassXC\keepassxc-cli.exe" show -a Password <datenbank.kdbx> "<Eintrag>"; $v | ssh <kurzname> "~/set-secret.sh backup FLOVU_BACKUP_S3_SECRET_ACCESS_KEY"; $v = $null` (Zugangsschlüssel mit `-a UserName`, Ping-Adressen mit `-a URL`). Nach Strg+C `Remove-Variable v`.
    - `backup.env` (Regeln: `apps/backup/src/config.ts`): `FLOVU_BACKUP_S3_ENDPOINT`, `…_REGION`, `…_BUCKET`, wahlweise `…_PREFIX`, `…_ACCESS_KEY_ID`, `…_SECRET_ACCESS_KEY` (Anlegen-Zugang, nie der Lese-Zugang); `FLOVU_BACKUP_HEARTBEAT_URL` und `…_FAIL_URL`; `FLOVU_BACKUP_REGISTER_HEARTBEAT_URL` und `…_FAIL_URL` (**ohne sie startet `backup serve` bei `s3` nicht**); zuletzt `FLOVU_BACKUP_STORAGE=s3` statt `local-only`.
    - `app.env` (Meldeweg): `FLOVU_ERROR_REPORT_MODE=watcher`, `FLOVU_ERROR_REPORT_URL` (Ping-Adresse mit `/fail`), `FLOVU_ERROR_REPORT_RESET_URL` (ohne `/fail`), wahlweise `FLOVU_ERROR_REPORT_CONTENT` (`technical` oder `status_only`) und `FLOVU_ERROR_REPORT_HEARTBEAT_URL` (tägliches Lebenszeichen, eigener Eintrag beim Wächter: Abstand 1 Tag, Nachfrist 6 Stunden; braucht die Reset-Adresse).
    - `app.env` (Telefon-KI, Regeln: `apps/api/src/voice-env.ts`): `FLOVU_RETELL_API_KEYS` und `FLOVU_RETELL_SOURCE_IPS` nur zusammen; `FLOVU_RETELL_ADMIN_API_KEY` ist ein eigener Schlüssel, ohne ihn sind Abgleich, Nachkontrolle der Anrufe und Ausfall-Wächter aus. Zur Probe `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS` (1 bis 6000, nur für Test-Restaurants), danach wieder `6000`. Vorher das Skript neu kopieren, eine alte Fassung lehnt die Namen ab.
      - Kommt ein Wert über die Leitung leer an, in einer angemeldeten Sitzung unsichtbar eingeben. Erst diese Zeile mit Enter, dann den Schlüssel, dann Enter: `read -rs v; printf '%s\n' "$v" | ~/set-secret.sh app FLOVU_RETELL_ADMIN_API_KEY; unset v`.
      - **Ein ungültiger Wert hält das ganze Programm an, für alle Restaurants:** Das Skript prüft nur die Zeichen, die Regeln prüft erst der Start. Darum die gemeldete Zeichenzahl vergleichen, außerhalb der Öffnungszeit neu erstellen und mit `<dc> ps app` auf `healthy` prüfen. Rückweg: `sed -i '/^FLOVU_RETELL_/d;/^FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS=/d' /srv/flovu/secrets/app.env` (nie mit `sudo`, nicht neben `set-secret.sh`), dann neu erstellen.
      - Der Rückweg schaltet nur die Eingänge auf unserem Server ab. Soll die KI keine Anrufe mehr annehmen, zuerst die Rufumleitung abschalten bzw. die Nummer vom Agenten lösen. Bei Verdacht auf einen bekannt gewordenen Schlüssel ihn bei Retell widerrufen.
    - `app.env` (Website, Regeln: `apps/api/src/site-key.ts`, [ADR 0081](decisions/0081-website-bestellweg-kanal-und-grenzen.md)): `FLOVU_SITE_KEYS` ist der Schalter für Website-Bestellungen. Ohne ihn gibt es ihre Wege nicht (404). In KeePassXC erzeugen: mindestens 32 zufällige Buchstaben und Ziffern, je Umgebung ein eigener.
      - **Erst setzen, wenn jedes Annahme-Tablet eine Fassung zeigt, die Website-Bestellungen kennt** („Fassung …“ in der App). Ein älteres Tablet verliert schon bei einer einzigen Website-Bestellung die ganze Bestellliste. Ab dann nie auf eine Fassung davor zurückrollen.
      - Danach neu erstellen und die Startzeile lesen: `site.intake_on` mit der Zahl der Schlüssel. `site.intake_off` oder `site.key_ignored` heißt: Der Wert ist zu kurz oder unbrauchbar. Ein falscher Wert hält hier nichts an, die Website kann dann nur nicht bestellen.
      - Wechsel ohne Ausfall: erst `<neu>,<alt>` hier, dann `<neu>` bei der Website, zuletzt nur `<neu>` hier; nach jedem Schritt neu erstellen. Ausschalten: die Zeile entfernen und neu erstellen.
    - Prüfen ohne Werte: `ssh <kurzname> "cut -d= -f1 /srv/flovu/secrets/backup.env /srv/flovu/secrets/app.env"`. Die Dienste lesen die Dateien nur beim Erstellen: später erst nach `<dc> up -d --force-recreate backup app`.

#### Umbau und Betreiber-Befehle auf dem Server

Kurzform `<dc>` für jeden Compose-Aufruf auf dem Server:

```bash
docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env
```

Migrationen und Betreiber-Skripte laufen im kurzlebigen Container `ops`: `<dc> run --rm ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/<skript>.ts …` mit `migrate`, `create-tenant`, `onboard`, `register-printer`, `requeue-dispatch`, `streets-import`. Kommt die Eingabe per Leitung, mit `-T`. Die Ausgabe sieht nur der Aufrufer, nie das Protokoll des Servers.

**Telefon-KI anlegen, abgleichen, veröffentlichen** (ADR 0064 Nachträge 2026-12-14 und 2026-12-25): Diese drei Befehle rufen Retell und laufen deshalb im laufenden Server-Container; `ops` hat keinen Ausgang ins Internet. Schlüssel und Rechnername kommen aus der Umgebung des Containers, nie auf die Befehlszeile.

```bash
<dc> exec -e FLOVU_OPS_CONTEXT=server-container app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/sync-voice-agent.ts --tenant <Tenant-ID> --create
<dc> exec -e FLOVU_OPS_CONTEXT=server-container app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/publish-voice-agent.ts --tenant <Tenant-ID>
<dc> exec -e FLOVU_OPS_CONTEXT=server-container app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/restore-voice-agent.ts --tenant <Tenant-ID>
```

Der erste legt nur einen Entwurf an (spätere Abgleiche ohne `--create`), der zweite schaltet ihn live. **Der dritte ist der Rückweg:** Er stellt die vorige veröffentlichte Fassung des Bestell-Agenten wieder her, nachdem Retell sie als veröffentlicht bestätigt hat; der nächste Anruf bekommt sie. Jeder weitere Aufruf geht noch eine Fassung zurück. Danach geht nichts von selbst live; `publish-voice-agent` ersetzt die wiederhergestellte Fassung nur mit `--replace-restored` (ohne den Schalter veröffentlicht er nur den Notfall-Agenten und sagt das). Den Notfall-Agenten nimmt er nicht zurück: Eine alte Fassung trüge womöglich eine alte Durchstellnummer; dort Einstellung berichtigen, abgleichen, veröffentlichen. Alle anderen Betreiber-Skripte bleiben im Container `ops`.

**Probe-Meldung an den Wächter** (ADR 0060), im laufenden Server-Container, weil nur er `app.env` hat:
`<dc> exec app node --import ./apps/api/demo/enable-ts.mjs apps/api/src/watcher-probe.ts`

Gut ist die Zeile `Probe angenommen und Waechter wieder scharf gestellt` (Exit 0). `Probe angenommen, keine Reset-Adresse` (Exit 0): Der Wächter bleibt gestört, bis ihn jemand scharf stellt. Exit 1: nicht angenommen oder Scharfstellen gescheitert. Exit 2: kein Meldeweg eingerichtet. Exit 3: Einstellungen ungültig. Die Probe löst beim Wächter einen echten Alarm aus.

Der Wächter benachrichtigt nur beim Wechsel auf „gestört“. Mit `FLOVU_ERROR_REPORT_RESET_URL` stellt das Programm ihn nach jeder angenommenen Meldung selbst wieder scharf; scheitert das, steht `error_report_reset_failed` im Protokoll. Ohne Reset-Adresse nach einem Alarm von Hand pingen. Alle Adressen des Meldewegs müssen auf `hc-ping.com` liegen und dürfen im Pfad kein `%` tragen, sonst startet der Server nicht.

#### Vor dem Einspielen dieser Fassung auf einen bereits laufenden Server

Gilt für eine Datenbank, die noch keine Rolle `fluvo_operator` hat. Angemeldet per `ssh -t <kurzname>` als Betriebs-Nutzer, nie mit `sudo`:

1. **Neue Aufstellung auf den Server bringen** („Ausliefern“, Schritt 3), mit dem Betreiber-Namen als viertem Argument von `prepare-server.sh`.
2. **Passwort nur in `db.env`** erzeugen, ohne es anzuzeigen:

   ```bash
   f=/srv/flovu/secrets/db.env; grep -q '^FLOVU_OPERATOR_PASSWORD=' "$f" || { [ -z "$(tail -c1 "$f")" ] || echo >> "$f"; printf 'FLOVU_OPERATOR_PASSWORD=%s\n' "$(openssl rand -hex 32)" >> "$f"; }
   cut -d= -f1 /srv/flovu/secrets/db.env; ls -l /srv/flovu/secrets/db.env
   ```

   Erwartet: der Name genau einmal, Datei gehört `flovu` mit `-rw-------`.
3. **Rolle in der laufenden Datenbank anlegen** (wiederholbar):

   ```bash
   cd /srv/flovu/app
   ( export FLOVU_OPERATOR_PASSWORD="$(sed -n 's/^FLOVU_OPERATOR_PASSWORD=//p' /srv/flovu/secrets/db.env)"
     <dc> exec -T -e FLOVU_OPERATOR_PASSWORD db bash -s < docker/postgres/init/40-fluvo-operator-role.sh )
   ```

4. **Eigenschaften kontrollieren:**
   `<dc> exec -T db psql -U postgres -d postgres -Atc "select rolcanlogin, rolsuper, rolbypassrls, rolreplication, rolcreaterole, rolcreatedb, rolinherit, rolconnlimit, (select count(*) from pg_auth_members m where m.member = r.oid or m.roleid = r.oid) from pg_roles r where rolname = 'fluvo_operator'"`
   Erwartet: `t|f|f|f|f|f|f|3|0`. Sonst anhalten.
5. **Dann ausliefern.** Der Umbau prüft die Rolle vor der ersten Migration; bei einem Befund ist nichts angewandt. Endet die Abbruchzeile mit „Rollen-Skript … erneut ausführen“ oder „fehlt in der Datenbank“: Schritt 3. Endet sie mit „Das von Hand entziehen.“: die genannten Rechte von Hand entziehen.

Danach den Betreiber-Bereich mit eigener Adresse einschalten: [betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md). Ab dieser Fassung verlangen `compose.yml` `FLOVU_OPERATOR_HOST` in `server.env` und `deploy.sh` Passwort und Schlüssel des Betreiber-Bereichs in `app.env`.

#### Ausliefern und zurückrollen

Produktion: Kurzname `flovu-prod`, Adresse `app.flovu.de`. Befehle in PowerShell auf dem eigenen Rechner.

1. **Commit wählen:** ein Commit auf `main`, dessen Lauf „Image“ grün ist.
2. **Release-Datei anlegen** mit den drei Digests aus diesem Lauf:
   `gh run view <lauf-id> --log | Select-String -Pattern 'ghcr\.io/[a-z0-9/._-]+@sha256:[0-9a-f]{64}' -AllMatches | % { $_.Matches.Value } | Sort-Object -Unique`
   Daraus `$env:TEMP\<commit>.env` mit genau drei Zeilen `FLOVU_APP_IMAGE=…`, `FLOVU_OPS_IMAGE=…`, `FLOVU_BACKUP_IMAGE=…` (je `<repo>@sha256:<digest>`), dann `scp $env:TEMP\<commit>.env <kurzname>:/srv/flovu/releases/`.
3. **Ändert sich `deploy/server`,** zuerst Archiv und `prepare-server.sh` neu (Schritt 9 oben). Geänderte Dateien unter `proxy/` liest der Türsteher erst nach `…/deploy/server/recreate-proxy.sh` (Einstellungen wie in Schritt 4; prüft vorher `FLOVU_OPERATOR_ALLOW`, nie `<dc> up … proxy`), unter `postgres/` die Datenbank erst nach `<dc> up -d --force-recreate db` (nur im Wartungsfenster). Ändert sich ein Netz, schließt Docker den Türsteher ohne feste Adresse wieder an, die App antwortet dann mit 403: `recreate-proxy.sh` (meldet es, die Restaurants antworten nicht, trotzdem weiter), mit `docker network inspect fluvo_edge` prüfen, dass er auf `10.157.1.2` steht, und noch einmal ausliefern ([AP-186](arbeitspakete/AP-186-auslieferung-netz-aenderung.md)). Ein Zurückrollen startet die vorige Fassung mit der neuen `compose.yml`.
   **Ändert sich `deploy/server/host/disk-watch.sh`,** legt es weder `prepare-server.sh` noch `deploy.sh` auf den Server. Im Ordner mit dem gewählten Commit: `scp deploy\server\host\disk-watch.sh <kurzname>:prep/`, dann `ssh -t <kurzname> "tr -d '\r' < ~/prep/disk-watch.sh > ~/prep/flovu-disk-watch && sudo install -o root -g root -m 755 ~/prep/flovu-disk-watch /usr/local/bin/flovu-disk-watch"`. Prüfen: `(Get-FileHash deploy\server\host\disk-watch.sh).Hash` und `ssh <kurzname> "sha256sum /usr/local/bin/flovu-disk-watch"` zeigen dieselbe Prüfsumme (Groß- und Kleinschreibung egal), dann zeigt `ssh <kurzname> /usr/local/bin/flovu-disk-watch` „Platte in Ordnung …“.
4. **Ausliefern:**
   `ssh <kurzname> "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env /srv/flovu/app/deploy/server/deploy.sh /srv/flovu/releases/<commit>.env"`
   **Zurückrollen** ebenso mit `…/deploy/server/rollback.sh` ohne Release-Datei. Beide Einstellungen sind Pflicht; `~/.profile` gilt nur für angemeldete Sitzungen, nicht für `ssh <kurzname> "…"`.
   Nach Erfolg ist die letzte Zeile `Stand: Auslieferung …` bzw. `Stand: Rückweg …` (Zeit in UTC, die drei Images): in die eigene Notiz auf dem PC übernehmen, nicht ins Repo. Den Stand jederzeit, nur lesend: `ssh <kurzname> "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state /srv/flovu/app/deploy/server/status.sh"`.
5. **Restaurant ohne Kunden-Ordner anlegen** (Ausnahme), per `ssh -t <kurzname>`:
   `<dc> run --rm ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/create-tenant.ts --name "<Name>" --timezone Europe/Berlin --cutoff 04:00 --invite`
   Der Befehl fragt nach der zweiten Nummer zum Durchstellen; eintippen, Enter. Den Link gleich einlösen und nie in eine Agenten-Sitzung einfügen. Regulär richtet `pnpm onboard` ein Restaurant ein (Abschnitt oben).
6. **Von außen prüfen:**
   - `curl.exe -4 https://<rechnername>/api/health` und mit `-6`: beide `{"ok":true}`.
   - `curl.exe -s -k -o NUL -w "%{certs}" https://<rechnername>/ | Select-String "Issuer|Expire" | Select-Object -First 2`: Let's Encrypt, nicht abgelaufen.
   - `curl.exe -sI http://<rechnername>/` leitet auf `https://` um; `/api/health` über HTTP liefert nie Daten.
   - Nur 22, 80, 443 offen, über IPv4 und IPv6 (`Test-NetConnection <rechnername> -Port 5432` schlägt fehl).
   - Nach `ssh -t <kurzname> "sudo reboot"` zeigt `docker ps` wieder fünf Dienste: `app`, `db` und `backup-probe` mit `healthy`, `proxy` und `backup` nur mit `Up` (keine eigene Prüfung).

**Was `deploy.sh` tut:** Vorprüfung → Images nach Digest holen → sichern → umbauen → starten → Lebenszeichen durch den Türsteher. Bis zum Start läuft die bisherige Fassung weiter; wird die neue nicht gesund, startet die vorige wieder. Im Zustandsordner liegen `release.env` (läuft), `release.previous.env` und `deploy.log` (eine Zeile je Lauf). Frist für Start und Lebenszeichen: `FLOVU_DEPLOY_WAIT_SECONDS` (Vorgabe 180).

- Die Sicherung muss `run_succeeded` melden (nur beim ersten Deployment genügt `run_skipped_empty`), der Umbau mit „Umbau fertig: N …“ enden. Sonst startet keine neue Fassung.
- Vorab abgelehnt: alte Einstellungsnamen und aktiver swap.
- **Aufräumen:** Nach Erfolg bleiben die laufende Fassung, die vorige und eine davor; ältere Images von Programm, Betreiber-Container und Sicherung entfernt das Skript (`docker image rm`, ohne Zwang). Die Reihenfolge kommt nur aus `deploy.log`; fremde Images und solche, die ein Container benutzt, bleiben. Scheitert es, endet der Lauf mit „Fertig mit Warnung … Aufräumen prüfen“, die neue Fassung läuft; von Hand: Notfallplan Fall D. Nach einem Fehlschlag und beim Zurückrollen wird nichts gelöscht.
- **Abgebrochener Wechsel:** Bricht ein Lauf zwischen Start und Eintrag ab (Signal, volle Platte), bleibt `release.switching` im Zustandsordner, und `status.sh` meldet `Stand: offen …`. Abhilfe: Ursache beheben (Platz), dann denselben `deploy.sh`-Aufruf mit derselben Release-Datei wiederholen; er räumt die Datei weg. Nicht zurückrollen: `release.previous.env` ist dann eine Fassung zu alt. Brach ein Rückweg ab, vorher mit `docker compose ps` nachsehen, welche Fassung läuft.
- **Zurückrollen spielt die Datenbank nie zurück.** Die vorige Fassung muss mit der umgebauten Datenbank laufen; das Skript warnt mit der Zahl der Migrationen. Sobald es Rückruf-Zettel gibt, nicht mehr vor AP-221 zurückrollen ([ADR 0074](decisions/0074-rueckruf-zettel-im-kern.md), „Ausrollen“). **Kam mit der neuen Fassung auch eine neue Vorlage der Telefon-KI live:** zuerst die KI-Annahme ausschalten, dann `restore-voice-agent` je Restaurant, zehn Minuten warten (so lange gelten Angebote), dann den Server zurückrollen und wieder einschalten. Fassungen vor Migration 0074 nennen Retell keine Fassung; dort entscheidet Retell, welche ein Anruf bekommt, und der Rückweg schützt nicht: KI-Annahme ausschalten.
- **`COMPOSE_PROJECT_NAME` in der Betreiber-Shell nie setzen:** Die Fassung landete in einem fremden Projekt neben der laufenden.
- `FLOVU_CORS_ORIGINS` nennt nur die Adresse der eigenen Umgebung.
- `--no-pull` und `--allow-swap` sind nur für Wegwerf-Server.

**Sicherung holen und öffnen (Ernstfall, ADR 0062):** Reihenfolge und fertige Befehle in [betrieb-ernstfall.md](betrieb-ernstfall.md). Die Bausteine:

- `<dc> run --rm --no-deps -T backup fetch --latest` (oder `fetch <name>`) holt eine Sicherung vom zweiten Ort (OVH), prüft Länge und Prüfsumme und schreibt nur ihren Namen nach stdout. Der Lese-Zugang kommt über stdin, zwei Zeilen: Zugangsschlüssel, dann Geheimnis.
- `<dc> run --rm --no-deps -T backup-open decrypt <name> | <dc> exec -T -e 'PGOPTIONS=-c log_min_messages=panic' db pg_restore -U postgres -d fluvo --single-transaction --exit-on-error` öffnet und spielt zurück. Nur im Dienst `backup-open`: Er hat weder Protokoll noch Netz (ADR 0064); im Dienst `backup` lehnt der Befehl ab (`wrong_service`). Der private age-Schlüssel kommt nur über stdin. Mit `set -o pipefail` den Exit-Code prüfen, bevor flovu startet.
- Meldungen sind je eine JSON-Zeile auf stderr (`fetch_succeeded`/`fetch_failed`, `decrypt_succeeded`/`decrypt_failed` mit Grund; Gründe in `apps/backup/src/fetch.ts` und `decrypt.ts`). `credentials_rejected`: Reihenfolge der zwei Zeilen prüfen.
- Direkt nach `fetch` öffnen: Der Dienst `backup` räumt alte Sicherungen bei seinem nächsten Lauf weg.
- Abzüge ab Migration 0055 brauchen `fluvo_operator` im Ziel („Vor dem Einspielen …“, Schritt 3).
- **Lese-Zugang bei OVH (einmal):** eigener Nutzer nur für das Rückspielen mit der Richtlinie `deploy/server/backup/ovh-backup-restore-user-policy.json`; Zugangsdaten nur in KeePassXC, nie auf einem Server. Lehnt OVH beim Import eine Aktion ab, Katalog in `tools/server-check/storage-policy-check.mjs` und beide Richtlinien anpassen und neu importieren.

**Löschregister (ADR 0066 Abschnitt 7):** Bei `s3` schiebt der Dienst `backup` jede Minute neue Einträge aus `deletion_log` verschlossen nach `<präfix>deletion-register/`. Beim Wächter eine eigene Prüfung je Umgebung (Zeitraum 5, Nachfrist 10 Minuten); Alarm, wenn ein Eintrag länger als `FLOVU_BACKUP_REGISTER_ALARM_MINUTES` (Vorgabe 15) hängt. Die Ablaufregel bei OVH muss das ganze Präfix erfassen. Im Ernstfall: `backup register-fetch` (nach einem Einbruch mit `--before <UTC-Zeitpunkt>`), `backup-open register-decrypt`, dann `apps/api/ops/register-apply.ts --file -` (lokal `pnpm register:apply`); Reihenfolge in [betrieb-ernstfall.md](betrieb-ernstfall.md), Schritt 6.

---

## 6. Die Datenbank-Tests im Detail

- Vor dem Lauf verwirft `packages/db/test/global-setup.db.ts` die Tabellen und Funktionen samt Ledger und baut sie als `fluvo_migrator` aus den Migrationen neu auf, zweimal hintereinander: So fällt sofort auf, wenn eine Migration etwas anlegt, das der Neuaufbau nicht verwirft. Die Tests verbinden als `fluvo_app`.
- **Lösch-Schutz (`assertLocalTestDatabase`):** Verworfen wird nur, wenn `PGHOST` lokal ist **und** `PGDATABASE` `fluvo` heißt oder auf `_test` endet. Ein Name mit `pilot` bricht immer ab. `resetDatabase` fragt zusätzlich die Datenbank selbst, womit es verbunden ist.

### Woher der Verbindungs-Pool seine Zugangsdaten nimmt

`packages/db/src/pool.ts` (`resolvePoolConfig`): Im Betrieb sind `PGHOST`, `PGPORT`, `PGDATABASE`, `FLOVU_APP_USER`, `FLOVU_APP_PASSWORD` Pflicht ohne Default; fehlt einer, scheitert der Start und nennt die Namen. Test-Defaults gelten nur mit `VITEST=true` oder `NODE_ENV=test`; ein leeres `VITEST` zählt nicht. Zeit-Schranken: `FLOVU_LOCK_TIMEOUT_MS` (5000), `FLOVU_STATEMENT_TIMEOUT_MS` (15000), `FLOVU_QUERY_TIMEOUT_BUFFER_MS` (5000); 0 ist unzulässig. `FLOVU_PG_POOL_MAX` ist nur für Tests.

---

## 7. Wo was liegt

Struktur von `apps/` und `packages/`: Briefing §5.1 und [code-uebersicht.md](code-uebersicht.md). Für diese Seite wichtig: Vorführung in `apps/api/demo/`, Testdaten in `apps/api/seed/`, Betreiber-Skripte in `apps/api/ops/`, Sicherungs-Container in `apps/backup/`, Werkzeuge der Prüfkette in `tools/`, Server-Dateien in `deploy/`.

---

## 8. Wenn etwas klemmt

| Zeichen | Was tun |
|---|---|
| „Datenbank nicht erreichbar“, `pnpm test:db` bricht ab | Docker Desktop starten, dann `pnpm db:up` |
| `check:throwaway`: „Docker-Dienst antwortet nicht“ | Docker Desktop starten, wiederholen |
| Container `fluvo-throwaway-db-…` nach hartem Abbruch übrig | Der nächste `check:throwaway` räumt ihn ab; von Hand `docker rm --force <name>` |
| „Virtualization support not detected“ | WSL 2 fehlt: PowerShell als Administrator, `wsl --install --no-distribution`, neu starten |
| Datei zeigt nur Zeilenenden als Änderung | `.gitattributes` erzwingt LF; `pnpm format` |
| Start bricht mit Namen `FLUVO_…` ab | `pnpm env:rename .env` (Abschnitt 2) |
| „Hochladen angehalten“ | Fundliste abarbeiten, einchecken, erneut hochladen. „Vergleichsstand origin/main nicht gefunden“: `git fetch origin main`. Fehlalarm: nicht umgehen, Sirat melden |
| `pnpm test:e2e` bricht nach Sekunden ab | `pnpm exec playwright install chromium` |
| Start-Text: „ACHTUNG: Hauptordner“ | Der Start-Hook konnte den Hauptordner nicht nachziehen, der Grund steht dabei. Datei im Weg: dort sichern oder entfernen (Sirat entscheidet), offene Programme schließen; die nächste Sitzung zieht nach. Bleibt `index.lock` liegen, obwohl kein Git mehr läuft: die Datei löschen |
| Start-Text: „ACHTUNG: Hooks ausgefallen“ | Ein eingetragener Hook fehlt oder ist kaputt, seine Sperre wirkt nicht. Nichts einchecken, bis er wieder lädt |
| „Angehalten: Die Eingabe der Sperre ist nicht lesbar“ oder „… selbst ist abgestürzt“ | Ein Schutz-Hook konnte nicht prüfen und hält deshalb an. Einmal wiederholen; kommt es wieder, Ursache im genannten Hook beheben. Trifft es jeden Befehl, kommt die Sitzung dort nicht mehr selbst heraus: Sirat setzt den Hauptordner auf den Stand davor |

---

## 9. Pilot-Kopie — die echte Karte sicher halten

Die echte Speisekarte liegt in einer **Pilot-Kopie**: ein zweiter Klon des Repos in einem eigenen Ordner (z. B. `…\Projekte\fluvo-pilot`), mit eigener `.env` und eigenem Docker-Projekt. Tests, Seed, Vorführung und Zurücksetzen der Entwicklung erreichen sie so nicht. Hooks sperren Agenten jeden Befehl und jede Datei, die Pilot-Kopie oder Sicherungen nennen.

### Einrichten (einmal)

Klonen, `pnpm install`, `.env` anlegen, darin zusätzlich:

| Name | Wert in der Pilot-Kopie |
|---|---|
| `COMPOSE_PROJECT_NAME` | `fluvo-pilot` — **Pflicht.** Fehlt er, landet die Pilot-Datenbank im Speicher der Entwicklung |
| `PGDATABASE` | `fluvo_pilot` |
| `PGPORT` | `5433` |
| `FLOVU_PORT` | `4300` |
| `FLOVU_APP_USER`, `FLOVU_MIGRATOR_USER` | unverändert `fluvo_app`, `fluvo_migrator`: Die Migrationen vergeben Rechte an diese Namen |
| `FLOVU_BACKUP_DIR` | Sicherungsordner, siehe unten |
| Passwörter | eigene, neue Zufallswerte |

Dann `pnpm db:up` und `pnpm db:migrate`. `pnpm serve` startet auf `FLOVU_PORT`; aufrufen über **`http://pilot.localhost:4300`**. Browser trennen Cookies nach Rechnername, nicht nach Port: Über `127.0.0.1` teilten sich Pilot und Entwicklung das Cookie `__Host-fluvo_session` und meldeten sich gegenseitig ab.

### Was in der Pilot-Kopie verboten ist

- `pnpm check`, `pnpm seed`, `pnpm demo`, `pnpm test:e2e`, `pnpm db:reset` und Agenten-Sitzungen in diesem Ordner.
- Datenbank anhalten mit `docker compose stop`, nicht `pnpm db:down`. **Nie** `docker compose down -v` und **nie** `docker … prune`: Dabei hilft kein Wächter.
- Ändert sich ein Skript unter `docker/postgres/init/`: nicht `pnpm db:reset`, sondern Jarvis fragen.

### Sicherungsordner

Im eigenen Benutzerprofil auf dem Systemlaufwerk, **nicht** unter Dokumente, Desktop, Bilder oder einem Cloud-Ordner (OneDrive, Dropbox, Google Drive, iCloud): Was dort abgeglichen wird, geht ohne Auftragsverarbeitungsvertrag an einen weiteren Dienstleister. `pnpm db:backup` lehnt OneDrive, Netzwerkfreigaben, Git-Repos und andere Laufwerke selbst ab; andere Cloud-Dienste erkennt es nicht.

Die Geräteverschlüsselung von Windows 11 Home deckt nur `C:` ab und muss „Ein“ sein. Auch die Plattendatei von Docker Desktop (Einstellungen → Resources → Advanced → „Disk image location“) muss auf dem Systemlaufwerk liegen.

```powershell
New-Item -ItemType Directory "$env:USERPROFILE\fluvo-sicherung"
icacls "$env:USERPROFILE\fluvo-sicherung" /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F"
```

In der `.env`: `FLOVU_BACKUP_DIR` = vollständiger Pfad. Aufbewahrung: vorläufig die letzten 5, ältere von Hand löschen; Höchstdauer offen (Q10).

### Sichern und Zurückspielen

- **`pnpm db:backup`** schreibt `fluvo_pilot-<Datum>T<Uhrzeit>Z.dump`, liest die Datei ganz zurück und meldet erst dann „Gesichert“. Eine liegen gebliebene `….dump.partial` ist nie eine gültige Sicherung.
- **`pnpm db:restore-check [<datei>.dump]`** spielt die neueste oder genannte Sicherung in eine neue Datenbank `fluvo_pilot_restore_<Zeit>`, prüft Zeilen-Sicherheit, Rechte und Besitz und verwirft die Kopie wieder. Liegen gebliebene Kopien früherer Läufe meldet es mit dem Befehl zum Löschen.
- **Vor jedem `git pull` mit `pnpm db:migrate`:** erst `pnpm db:backup`, dann `pnpm db:restore-check`; nur bei grün weiter. Dasselbe vor `pnpm onboard` in der Pilot-Kopie. Sobald Bestellungen anfallen, braucht es Rhythmus und zweiten Ort (Q87).

### Ernstfall: eine Sicherung in Betrieb nehmen

1. `pnpm db:restore-check --keep fluvo_pilot-<Zeit>.dump`. Die Kopie bleibt nur bei „Prüfung bestanden“; nur eine solche in Betrieb nehmen.
2. Pilot-Server stoppen, dann umbenennen (`.env` bleibt):

   ```powershell
   docker compose exec db psql -U postgres -d postgres -c "ALTER DATABASE fluvo_pilot RENAME TO fluvo_pilot_defekt_<Zeit>;"
   docker compose exec db psql -U postgres -d postgres -c "ALTER DATABASE fluvo_pilot_restore_<Zeit> RENAME TO fluvo_pilot;"
   ```

3. `pnpm serve` neu starten.
4. **Löschanfragen nachholen:** Was seit der Sicherung auf Wunsch von Kunden gelöscht wurde (Art. 17 DSGVO), ist wieder da und muss erneut gelöscht werden. Auf dem Server erledigt das das Löschregister ([betrieb-ernstfall.md](betrieb-ernstfall.md), Schritt 6); für die Kopie auf dem eigenen Rechner gibt es keines.
5. **Zugänge nachholen:** Was seit der Sicherung gesperrt oder geändert wurde, gilt wieder: widerrufene Geräte, deaktivierte Personen, alte PINs, schon eingelöste Einladungen. Alles erneut widerrufen, deaktivieren oder ändern.
6. Die alte Datenbank `fluvo_pilot_defekt_<Zeit>` **nicht löschen**, solange sie Bestellungen oder Ereignisse enthalten kann, die in der Kopie fehlen (GoBD, Q87). Löschen tut sie Sirat selbst.

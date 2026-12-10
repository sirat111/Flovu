# Entwicklung — starten, testen, prüfen

Diese Seite erklärt, wie du flovu auf deinem Rechner zum Laufen bringst, die Tests startest und vor „fertig" alles prüfst. Sie ist für dich geschrieben, nicht für einen Profi-Entwickler. Jeder Fachbegriff bekommt beim ersten Mal einen kurzen Halbsatz Erklärung.

Stand: 2026-11-04. Grundlage sind AP-014 (das Gerüst des Projekts) und die darauf folgenden Kern-Scheiben bis AP-027 (Inhaber-Zugang); die Prüfkette und das eine Vorführ-Skript `pnpm demo` wurden mit AP-029 vereinheitlicht; Ende-zu-Ende-Tests, Testdaten und Vorführung der Annahme-App sind bis AP-072 (Seite „Heute“) nachgezogen. Der Abschnitt zur Vorführung ist bis zu den Abgleich-Paketen 2026-11-03/04 ergänzt (`pnpm seed:closed`, aktuelle Ende-zu-Ende-Zahl, Vorführ-Hinweis zum Server-Dateinamen-Cache).

---

## 1. Was vorher da sein muss

- **Windows 11** — dein Rechner.
- **Node 24** — die Laufzeit, die JavaScript/TypeScript außerhalb des Browsers ausführt. Das Projekt verlangt mindestens Version 24.
- **pnpm 12.6.0** — der Paket-Manager, der die Programmbausteine (Abhängigkeiten) herunterlädt und die Befehle bündelt. Die Version ist im Projekt fest hinterlegt.
- **WSL 2** — „Windows-Subsystem für Linux", eine Linux-Umgebung innerhalb von Windows. Docker braucht sie.
- **Docker Desktop** — das Programm, das die Datenbank in einem abgeschlossenen Container startet (ein Container ist eine kleine, gekapselte Umgebung, in der ein Programm sauber für sich läuft).

### pnpm einschalten

pnpm kommt über **corepack** (ein Node-Werkzeug, das den richtigen Paket-Manager in der richtigen Version bereitstellt). Der normale Befehl `corepack enable` braucht Administrator-Rechte. Ohne Admin-Rechte schaltest du pnpm so ein — der Befehl legt es in deinem Benutzerordner ab statt systemweit:

```bash
corepack enable pnpm --install-directory "%APPDATA%\npm"
```

---

## 2. Einmalig einrichten

Alle Abhängigkeiten holen (einmal nach dem Klonen, danach nur bei Änderungen):

```bash
pnpm install
```

### Die Datei `.env` anlegen

`.env` ist die lokale Datei mit deinen Zugangsdaten (Passwörter für die Datenbank). Sie liegt im Wurzelordner des Projekts und ist von git ausgeschlossen — sie landet also **nie** im Repo.

Vorgehen:

1. Kopiere `.env.example` zu `.env`. Die Vorlage enthält nur die Namen der Werte, keine Werte selbst.
2. Trage bei jedem Namen deinen eigenen lokalen Wert ein. Für die Passwörter nimm lange Zufallswerte.

Diese Namen stehen darin:

| Name | Wofür |
|---|---|
| `PGHOST` | Adresse der Datenbank (lokal `127.0.0.1`) |
| `PGPORT` | Port, über den die Datenbank erreichbar ist |
| `PGDATABASE` | Name der Datenbank |
| `POSTGRES_PASSWORD` | Passwort des Superusers — nur für die Ersteinrichtung im Container, die Anwendung nutzt ihn nie |
| `FLOVU_APP_USER` | Name der Laufzeitrolle (siehe Abschnitt 4) |
| `FLOVU_APP_PASSWORD` | Passwort der Laufzeitrolle |
| `FLOVU_MIGRATOR_USER` | Name der Eigentümer-Rolle (siehe Abschnitt 4) |
| `FLOVU_MIGRATOR_PASSWORD` | Passwort der Eigentümer-Rolle |
| `FLOVU_BACKUP_USER` | Name der Sicherungsrolle (`fluvo_backup`, siehe Abschnitt 4) |
| `FLOVU_BACKUP_PASSWORD` | Passwort der Sicherungsrolle |
| `FLOVU_OPERATOR_USER` | Name der Betreiber-Rolle, muss `fluvo_operator` sein (siehe Abschnitt 4) |
| `FLOVU_OPERATOR_PASSWORD` | Passwort der Betreiber-Rolle |
| `FLOVU_OPERATOR_HOST` | Rechnername des Betreiber-Bereichs ([ADR 0071](decisions/0071-betreiber-zugang.md)); darf nicht gleich `FLOVU_PUBLIC_HOST` sein |
| `FLOVU_OPERATOR_TOTP_KEY` | Schlüssel, mit dem das Geheimnis des zweiten Faktors verschlüsselt wird: genau 32 Zufallsbytes in base64url. Nicht in dieselbe Sicherung wie die Datenbank |
| `FLOVU_OPERATOR_KEY` | Betreiber-Schlüssel ([ADR 0026](decisions/0026-inhaber-zugang-einladung.md)): öffnet nur `POST /invitations` mit der Kopfzeile `x-operator-key`, für die erste Einladung eines Restaurants über die Schnittstelle. Leer oder kürzer als 32 Zeichen heißt: der Weg ist zu (401). Auf dem Server ist er nicht gesetzt; Einladungen laufen dort über `onboard … --invite` bzw. `create-tenant … --invite` |

Ohne `FLOVU_OPERATOR_PASSWORD` in `.env` startet `pnpm db:up` nicht. Eine neue lokale Datenbank (leeres Volume) legt die Rolle `fluvo_operator` beim ersten Start selbst an. Eine schon bestehende braucht einmal `pnpm db:operator-role`; der Befehl legt die Rolle an oder setzt sie neu. Fehlt einer der beiden Namen, bricht `pnpm check` ab und nennt ihn. `pnpm check:throwaway` braucht beide nicht.

Der Betreiber-Bereich ist nur an, wenn `FLOVU_OPERATOR_HOST`, `FLOVU_OPERATOR_USER`, `FLOVU_OPERATOR_PASSWORD` und `FLOVU_OPERATOR_TOTP_KEY` alle gesetzt sind. Fehlen alle, läuft der Server ohne ihn. Ist nur ein Teil gesetzt oder ein Wert ungültig, startet der Server nicht; die Meldung nennt nur Feldnamen.

> **Wichtig:** `.env`-Dateien fasst nur du an. Agenten dürfen sie nie lesen oder schreiben.

### Einstellungsnamen `FLOVU_*` und die Startsperre

Seit der Umbenennung in „flovu“ ([ADR 0063](decisions/0063-produktname-flovu.md)) beginnt jede eigene Einstellung mit `FLOVU_`. Steht noch ein alter Name `FLUVO_…` in der Umgebung, bricht jeder Start ab: Server, Betreiber-Befehle, Sicherung, Demo, Bau und Werkzeuge. Die Meldung nennt nur die Namen, nie Werte. So läuft nichts still mit Vorgabewerten weiter. Die Sperre bleibt dauerhaft.

Eine alte Datei stellst du so um:

```bash
pnpm env:rename .env
```

Der Befehl benennt nur die Schlüssel um, gibt nur Namen und Anzahl aus und legt vorher `.env.bak-flovu` an (von Git ausgeschlossen, enthält die alten Werte: nach dem Prüfen löschen). Ein zweiter Lauf ändert nichts. Stehen alter und neuer Name einer Einstellung zugleich in der Datei, bricht er ab, und du entscheidest von Hand.

**Bleibt `fluvo`**, weil es gespeichert ist oder Wächter echte Daten daran erkennen: Rollen `fluvo_app`, `fluvo_migrator`, `fluvo_backup`, `fluvo_probe`, `fluvo_operator`; Datenbanknamen; Compose-Projekt, Volume und Netz; Ordner der Pilot-Kopie und der Sicherungen samt Hook-Mustern; Cookie `__Host-fluvo_session` (der Präfix ist kein Name, sondern eine Regel des Browsers); Browser-Speicher der Tablets; Namen der Sicherungsdateien; Sperr-Schlüssel der Sicherung; Namen der Wegwerf-Container; `realm="fluvo"` des Druckers; `FLUVO_BUSINESS_BRAIN` (nur der Sitzungs-Hook). Die Begründung je Name steht in [AP-170](arbeitspakete/AP-170-betriebsnamen-flovu.md).

---

## 3. Die Prüfkette — was jeder Befehl macht

Vor „fertig" oder vor einem Commit muss die ganze Kette grün sein. Grün heißt: der Befehl läuft ohne Fehler durch.

**Typprüfung** — kontrolliert, ob die Typen (die Festlegung, welche Form ein Datenwert hat) zusammenpassen, ohne etwas auszuführen:

```bash
pnpm typecheck
```

**Tests** — die schnellen Tests ohne Datenbank und ohne Netz:

```bash
pnpm test
```

**Datenbank-Tests** — die Tests, die sich mit der echten Datenbank verbinden. Dafür muss die Datenbank laufen (siehe Abschnitt 4):

```bash
pnpm test:db
```

**Modulgrenze prüfen** — kontrolliert mit dependency-cruiser (ein Werkzeug, das die Import-Beziehungen im Code prüft), dass kein Modul heimlich ein anderes Modul benutzt. Das ist Regel 2 aus `CLAUDE.md`: Module reden nur über den Kern:

```bash
pnpm depcruise
```

**Format schreiben** — Prettier (das Werkzeug, das den Code einheitlich einrückt und formatiert) bringt alle Dateien in die richtige Form:

```bash
pnpm format
```

**Format prüfen** — kontrolliert nur, ob alles formatiert ist, ändert nichts. Das läuft in der Prüfkette:

```bash
pnpm format:check
```

**Lint** — ESLint (das Werkzeug, das über die Typprüfung hinaus auf verdächtige Muster und Stil achtet):

```bash
pnpm lint
```

Zum Lint gehört die **Größenbremse**: Im Quellcode (nicht in Tests, Vorführung und Seed) darf eine Funktion höchstens 20 Verzweigungen (`complexity`) und 150 Zeilen (`max-lines-per-function`, ohne Leer- und Kommentarzeilen) haben. Dateien, die bei der Einführung darüber lagen, sind in `tools/lint-limits/frozen-limits.mjs` auf ihrem Wert eingefroren — die Werte dürfen nur sinken, neue Einträge sind nicht vorgesehen. Nach einer Zerlegung schreibt `node tools/lint-limits/measure.mjs` die Liste neu.

**Prozess-Spuren** — `pnpm check:traces` sucht in Code und Tests (`apps`, `packages`, `tools/osm-streets`) nach Spuren der Arbeitsweise, die dort nicht hingehören: AP-Nummern, Prüfrunden, Phasen, Namen, Prüfer-Agenten — und seit AP-072 auch die Fragenummern eines Arbeitspakets (`F1`, `F12`). Erlaubt bleiben Verweise auf ADR, Qn, FA-/TU-Nummern (`FA-12` hat den Bindestrich) und Migrationen. Geprüft werden nur Dateien mit den Endungen `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`, `.sql` (siehe `tools/process-traces/process-traces.mjs`).

```bash
pnpm check:traces
```

**Wortgrenzen der Doku** — `pnpm check:docs` schlägt an, wenn Roadmap, Code-Übersicht, offene Fragen, `CLAUDE.md` oder `jarvis.md` über ihre Grenze wachsen (`tools/doc-budget/doc-budget.mjs`). Dann kürzen, nicht die Grenze anheben.

**Die ganze Kette auf einmal** — `pnpm check` führt nacheinander alles aus: Typprüfung, Lint, Prozess-Spuren, Wortgrenzen, Modulgrenze, Format-Prüfung, Unit-Tests und DB-Tests (dafür muss die Datenbank laufen, siehe Abschnitt 4):

```bash
pnpm check
```

> Genau dieses `pnpm check` läuft auch in der **GitHub-CI** (`.github/workflows/ci.yml`) — bei jedem Pull Request, der kein Entwurf ist (auf `main` nur von Hand), gegen ein echtes PostgreSQL mit denselben Rollen wie lokal. So fällt dasselbe rot auf wie auf deinem Rechner.

**Die ganze Kette in einem Arbeitsordner ohne `.env`** — `pnpm check:throwaway` startet eine eigene Wegwerf-Datenbank (PostGIS-Image aus `docker-compose.yml`, ohne Volume, Daten nur im Arbeitsspeicher, freier Port nur auf `127.0.0.1`, Zugangsdaten frisch je Lauf), lässt `pnpm check` samt DB-Tests dagegen laufen und entfernt den Container danach immer. Gedacht für Worktrees der Agenten; zwei Läufe stören sich nicht. Braucht nur Docker. Der Container hängt am Standard-Netz von Docker und ist vom Rechner aus nur über `127.0.0.1` erreichbar. Die Zugangsdaten eines Laufs sind währenddessen für jeden mit Docker-Zugriff auf diesem Rechner in der Container-Konfiguration sichtbar und verschwinden mit dem Container. Auch die Ende-zu-Ende-Tests laufen so: `pnpm test:e2e:throwaway` startet dieselbe Wegwerf-Datenbank, Playwright spielt die Testdaten ein und baut und startet den Server ohne `--env-file` (über `FLOVU_TEST_ENV_SOURCE`). Einzelne Dateien laufen mit `pnpm test:e2e:throwaway e2e/heute.spec.ts` (nur Spec-Dateien unter `e2e/`, wahlweise mit `:Zeile`); `FLOVU_E2E_PORT` wählt auch hier den Port. Nur die DB-Tests, wahlweise einzelne Dateien, laufen mit `pnpm check:throwaway test:db apps/api/test/streets-search-throttle.db.test.ts` (nur `.db.test.ts`-Dateien unter `apps/` oder `packages/`). Nicht abgedeckt bleiben nur die Vorführung (`pnpm demo`, außer Meldeweg und Angebote) und die gemeinsame Datenbank — sie brauchen weiter die `.env`.

```bash
pnpm check:throwaway
```

**Ende-zu-Ende-Tests** — Playwright (ein Werkzeug, das einen echten Browser fernsteuert) klickt die Annahme-App gegen den echten Server durch, mit axe-Prüfung der Barrierefreiheit in hell und dunkel. Stand 2026-12-10: **662 Fälle** in 47 Spec-Dateien unter `e2e/` (die aktuelle Zahl zeigt `pnpm exec playwright test --list`). Läuft nicht in `pnpm check`, sondern getrennt; die Testdaten legt der Lauf selbst per `pnpm seed` an:

```bash
pnpm test:e2e
```

> Der Lauf startet seinen eigenen Server auf Port 4178. Läuft dort schon ein Vorführ-Server (z. B. `serve-lokal`), den Ende-zu-Ende-Lauf auf einen freien Port legen: `FLOVU_E2E_PORT=4179 pnpm test:e2e` (Git Bash) bzw. `$env:FLOVU_E2E_PORT='4179'; pnpm test:e2e` (PowerShell). Erlaubt sind 1–65535, sonst bricht der Lauf mit einer Meldung ab. Die Datenbank bleibt geteilt: der Lauf setzt per `pnpm seed` die Testdaten neu, die der Vorführ-Server dann ebenfalls sieht. Danach das Vorführ-Tablet neu einrichten (neuer Geräte-Code, neu anmelden) — alte Sitzungen und der alte Code gelten nicht mehr.

> **Test-Browser:** Jede Playwright-Fassung braucht genau ihren eigenen Browser. Kommt eine neue Fassung herein (etwa per Dependabot), fehlt er auf dem Rechner. Dann bricht `pnpm test:e2e` nach wenigen Sekunden mit einer Meldung ab, statt jeden Fall einzeln rot zu melden. Nachladen mit `pnpm exec playwright install chromium`, danach neu starten. In der GitHub-CI lädt `.github/workflows/e2e.yml` den passenden Browser bei jedem Lauf frisch. Der Ablauf läuft wöchentlich (Sonntagnacht) auf `main`, von Hand (Actions → E2E → Run workflow) und bei jedem Pull Request, der Paket-Fassungen, `e2e/`, `tools/e2e/`, `playwright.config.ts` oder die Tablet-App `apps/web-staff/` ändert. Eine neue Playwright-Fassung kommt so nie ungetestet auf `main`.

> E2E-Tests, `pnpm demo`, `pnpm seed` und `pnpm test:db` teilen sich **dieselbe** lokale Datenbank — nie gleichzeitig laufen lassen.

Reihenfolge in der Praxis: erst `pnpm format` (schreibt die Form), dann `pnpm check` (prüft alles in einem Durchlauf, DB muss laufen). Wenn etwas rot ist, erst das reparieren — nichts wird passend gemacht, damit es grün wird (siehe `.claude/rules/testing.md` und der Arbeitsablauf in `CLAUDE.md`).

### Abdeckung (Coverage)

„Abdeckung" (Coverage) misst, wie viel vom Code die Tests tatsächlich ausführen (`@vitest/coverage-v8`). Ein Befehl misst alle drei Testprojekte (`unit`, `db`, `web-staff`) über Backend und Tablet-App; dafür muss die Datenbank laufen (Abschnitt 4), der Lauf dauert gut zehn Minuten:

```bash
pnpm test:coverage
```

Umfang, Ausnahmen (Einstiegspunkte, die nach ADR 0033 stillgelegten Routen) und Schwellen stehen in `vitest.config.ts` unter `coverage`. Die Schwellen liegen knapp unter dem gemessenen Stand; fällt die Abdeckung darunter, endet der Befehl rot. Die Messung ist nicht Teil von `pnpm check`.

Gemessen am 2026-11-12 über alle Tests:

| Bereich | Zeilen | Zweige |
|---|---|---|
| Gesamt | 95,46 % | 88,74 % |
| `apps/api/src` (ohne Unterordner) | 96,61 % | 85,09 % |
| `apps/api/src/routes` | 95,04 % | 84,63 % |
| `apps/web-staff/src` (ohne Unterordner) | 97,38 % | 93,83 % |
| `packages/core/src` | 97,63 % | 89,11 % |
| `packages/db/src` (ohne Unterordner) | 95,20 % | 87,23 % |
| `packages/modules/printing/src` | 99,16 % | 92,30 % |
| `packages/schemas/src` (ohne Unterordner) | 99,76 % | 97,22 % |

Gesamt außerdem: Funktionen 96,28 %, Anweisungen 93,46 %. Schwellen: Zeilen 94, Zweige 87, Funktionen 95, Anweisungen 92. Am schwächsten abgedeckt sind in der Tablet-App `amend` (84,52 % Zeilen), `outage` (82,75 %) und `owner` (90,98 %).

---

## 4. Die Datenbank

Die Datenbank ist PostgreSQL 17 mit PostGIS (die Erweiterung für Geodaten, z. B. Liefergebiete). Sie läuft in Docker.

**Starten:**

```bash
pnpm db:up
```

**Stoppen** (die Daten bleiben erhalten):

```bash
pnpm db:down
```

**Zurücksetzen** — ⚠️ **zerstörerisch:** löscht alle lokalen Datenbank-Daten und baut die Datenbank frisch auf:

```bash
pnpm db:reset
```

Vorher prüft ein Wächter (`tools/db-guard/cli.mjs`), ob überhaupt zurückgesetzt werden darf. Erlaubt ist das nur im Entwicklungs-Projekt (`COMPOSE_PROJECT_NAME` leer oder `fluvo`) mit der Datenbank `fluvo` oder einer Test-Datenbank (`…_test`), und nie, wenn ein Name `pilot` enthält. Läuft der Datenbank-Container, schaut der Wächter zusätzlich nach, welche Datenbanken wirklich im Speicher (Volume) liegen. Ist dort eine mit `pilot` dabei, bricht er ab. Läuft der Container nicht, kann er nicht hineinschauen und bricht ebenfalls ab: dann erst `pnpm db:up`, danach noch einmal `pnpm db:reset`. Auch `pnpm db:up` und `pnpm db:migrate` haben einen Wächter: Sie verweigern eine Pilot-Datenbank (`PGDATABASE` mit `pilot`) ohne eigenes Pilot-Projekt (`COMPOSE_PROJECT_NAME` ohne `pilot`), denn sie landete sonst im Speicher der Entwicklung (siehe Abschnitt 9).

Zurücksetzen brauchst du, wenn sich das Einrichtungs-Skript `docker/postgres/init/20-fluvo-roles.sh` geändert hat. Dieses Skript läuft nämlich **nur bei einer leeren Datenbank**. Solange alte Daten da sind, greift eine Änderung darin nicht — deshalb der Neuaufbau.

### Vier Rollen (getrennt, mit Absicht)

Eine „Rolle" ist ein Datenbank-Benutzer mit bestimmten Rechten.

- **`fluvo_migrator`** — die **Eigentümer-Rolle**. Ihr gehört die Datenbank, sie legt Tabellen an und führt Migrationen aus (Migration = ein Schritt, der die Struktur der Datenbank verändert).
- **`fluvo_app`** — die **Laufzeitrolle**, mit der die Anwendung im Betrieb arbeitet. Sie hat bewusst keine Sonderrechte und darf die Zeilen-Sicherheit (Row-Level-Security, die jede Zeile einem Tenant zuordnet) **nicht** umgehen. So ist sichergestellt, dass die Mandantentrennung wirklich greift.
- **`fluvo_backup`** — die **Sicherungsrolle** ([ADR 0062](decisions/0062-sicherung-zugang-ort-zeitplan.md)). Sie darf alles lesen, auch über alle Restaurants hinweg, aber nichts schreiben; nur der Sicherungs-Container meldet sich mit ihr an. Eine Datenbank, die vor ihrer Einführung angelegt wurde, bekommt sie einmal mit `pnpm db:backup-role` (vorher `FLOVU_BACKUP_USER` und `FLOVU_BACKUP_PASSWORD` in `.env` eintragen); ohne sie scheitern die DB-Tests der Sicherung mit einem Hinweis.
- **`fluvo_operator`** — die **Betreiber-Rolle** ([ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md)). Sie hat kein Recht auf Restaurant-Tabellen und darf die Zeilen-Sicherheit nicht umgehen; sie sieht nur die Betreiber-Tabellen. Im Code führt nur `withOperator` zu ihr. Eine Datenbank, die vor ihrer Einführung angelegt wurde (auch die Pilot-Kopie), bekommt sie einmal mit `pnpm db:operator-role`, **vor** `pnpm db:migrate`: Die Migration mit den Betreiber-Tabellen scheitert ohne sie.

PostGIS ist aktiv. Die Datenbank ist nur von deinem eigenen Rechner erreichbar (Adresse `127.0.0.1`), nie aus dem Netz.

### Wenn die Datenbank nicht läuft

`pnpm test:db` schlägt dann **laut** fehl, mit einer klaren Meldung — die Tests werden nicht stillschweigend übersprungen. Fehlt außerdem die `.env`-Datei, bricht der Lauf ebenfalls mit einem klaren Hinweis auf `.env.example` ab.

### Migrationen (drizzle-kit)

Eine Migration ist ein versionierter Schritt, der die Struktur der Datenbank verändert (Tabelle anlegen, Spalte hinzufügen …). Das Werkzeug dafür ist drizzle-kit. Die Migrationsdateien liegen in `packages/db/migrations/`.

**SQL aus dem Drizzle-Schema erzeugen** (wenn sich eine Tabelle in `packages/db/src/schema/` geändert hat):

```bash
pnpm db:generate
```

**Migrationen anwenden** (führt die noch nicht angewendeten Migrationen gegen die Datenbank aus):

```bash
pnpm db:migrate
```

drizzle-kit lädt die `.env` **nicht** selbst — es erwartet die Datenbank-Variablen in der Umgebung. Deshalb reichen die beiden Skripte sie über `node --env-file=../../.env` herein (so bekommt drizzle-kit `PGHOST`, `FLOVU_MIGRATOR_USER` usw.). Die Migrationen laufen als Eigentümer-Rolle `fluvo_migrator`.

**Ein einziger Runner, ein Ledger (seit AP-018).** Welche Migrationen schon gelaufen sind, merkt sich drizzles eigene Ledger-Tabelle `drizzle.__drizzle_migrations` — der Datenbank-Abgleich läuft **ausschließlich** über drizzles `migrate`. Es gibt **keinen** zweiten, selbstgebauten Mechanismus daneben. Auch das **Test-Setup** (`packages/db/test/global-setup.db.ts`) nutzt denselben `migrate`-Runner: es verwirft zuvor die flovu-Tabellen **samt** dem Ledger und baut deterministisch aus den Migrationsdateien neu auf. So kann eine neue Migration nicht „halb" gelten und die Läufe hängen nicht an angesammelten Zeilen.

**Row-Level-Security von Hand, in derselben Datei.** drizzle-kit erzeugt nur die Tabellen, Indizes und Fremdschlüssel. Die Zeilen-Sicherheit ist sicherheitskritisch und wird **nicht** aus dem Schema abgeleitet: `ENABLE`/`FORCE ROW LEVEL SECURITY`, die Policies über `current_setting('app.tenant_id')` und die exakten `GRANT`s für `fluvo_app` werden **von Hand unten an dieselbe Migrationsdatei** angehängt (siehe `packages/db/migrations/0000_narrow_wolfsbane.sql`). So steht die Tabelle nie ohne ihre Wände da. Keine pauschalen `DEFAULT PRIVILEGES` — jede Tabelle bekommt ihre Rechte einzeln (`order_events` z. B. nur `SELECT`/`INSERT`, append-only).

**Migration 0028 (Lieferzonen, ADR 0053) auf einer bestehenden Entwicklungs-DB:** Sie bricht ab, wenn aktive Lieferzonen eines Restaurants denselben Namen tragen; `drizzle-kit migrate` zeigt die Meldung dazu nicht. Scheitert `pnpm db:migrate` nach diesem Stand ohne Meldung, liegen vermutlich doppelte Zonennamen aus alten Testdaten vor — dann die lokale Datenbank neu aufbauen (`pnpm db:reset`, danach `pnpm seed`).

**Migration 0057 (Betreiber-Anmeldung, ADR 0071):** Sie bricht mit eigener Meldung ab, wenn `operator_accounts` oder `operator_audit_log` schon Zeilen enthalten. Lokal dann `pnpm db:reset`.

> **Migrationen nie nachträglich ändern.** Sobald eine Migrationsdatei eingecheckt ist, wird sie nicht mehr bearbeitet (auch nicht der von Hand ergänzte RLS-Teil). Eine Korrektur oder Erweiterung kommt immer als **neue** Migration (`.claude/rules/git.md`).

## 5. Die Vorführung: `pnpm demo`

Es gibt **ein** Vorführ-Skript, das den heutigen Gesamtablauf auf der Konsole zeigt — vom leeren Restaurant bis zur stornierten Bestellung und zum widerrufenen Tablet:

```bash
pnpm demo
```

**Voraussetzung:** Docker läuft und die Datenbank ist gestartet (`pnpm db:up`), und die `.env` ist angelegt (Abschnitt 2) — das Skript liest die Datenbank-Zugangsdaten von dort.

Das Skript (`apps/api/demo/demo.ts`) führt in Abschnitten durch den ganzen Weg (die Abschnitte 19–21 zeigen Artikelnummer und Positionsnotiz, die Lesewege der Übersicht und das Quittieren; Abschnitt 22 die Tagesliste der Seite „Heute“ in jedem Zustand und die Suche nach dem Rufnummern-Ende — ein fremdes Restaurant mit gleicher Endung erscheint nie; Abschnitt 23 den Verlauf einer stornierten Bestellung mit Akteur nur als Art und die Bremse der Suche nach 30 Anfragen je Gerät und Minute; Abschnitte 24–26 die Vorschau, die Karte zum Bestellen mit Artikelsuche und die Orte des Liefergebiets mit Straßenvorschlägen; Abschnitt 27 den Gesamtpreis von Hand — Lieferung mit gesetztem Preis inklusive Gebühr (Bestellung zahlbar, Ereignis mit berechneter Summe und Akteur nur als ID), ein Preis gleich der berechneten Summe ist keine Ausnahme, die KI wird ohne Schreiben abgelehnt, 0 € ist erlaubt, über 10.000 € gibt es `manual_total_exceeds_limit`, und beim Ändern entfällt der gesetzte Preis mit Vermerk im Ereignis, während Fassung 1 ihn behält; dazu die Lesewege: die Vorschau zeigt neben der berechneten Summe den gesetzten Preis (gleich berechnet → keiner, über 10.000 € → `manual_total_exceeds_limit`), das Detail zahlbaren und berechneten Betrag, offene Liste und Heute-Liste nur das Merkmal „Preis von Hand“, der Verlauf nur, dass der Preis gesetzt bzw. beim Ändern verworfen wurde — ohne jedes Betragsfeld; Abschnitte 36–38 die Tagespreis-Angebote (siehe unten); die Abschnitte ab 22 stehen in eigenen Dateien `demo-day.ts`, `demo-history.ts`, `demo-ordering.ts`, `demo-menu.ts`, `demo-delivery.ts`, `demo-manual-total.ts`, `demo-offers.ts` mit gemeinsamen Helfern in `demo-fixtures.ts`): Der Betreiber stellt die Inhaber-Einladung aus; der Inhaber löst den Link ein (Handy wird registriert, Code gesetzt) und ein zweites Einlösen wird abgelehnt; der Inhaber meldet sich an, legt einen Mitarbeiter mit PIN an, registriert ein Annahme-Tablet; ein falscher PIN sperrt die Person nach fünf Fehlversuchen; der Mitarbeiter meldet sich am Tablet an, eröffnet eine Schicht, legt eine Bestellung an und kassiert; Storno aus dem Endzustand darf nur der Inhaber; ein Zugriff auf das fremde Restaurant endet mit 404; der Inhaber widerruft das Tablet; am Ende das Abmelden. Es prüft jeden Schritt selbst (Abweichung → Abbruch mit Exit-Code 1), die Uhr wird hereingereicht (keine echte Wartezeit), und in der Ausgabe stehen nur gekürzte IDs, nie ein PIN, ein Link oder ein vollständiges Token — alle Daten sind erfunden.

> **Wichtig:** `pnpm demo` **setzt die lokale Test-Datenbank zu Beginn zurück** (`resetDatabase`, wie die DB-Tests). Lass es deshalb **nicht parallel** zu `pnpm test:db` laufen — beide würden sich gegenseitig die Daten unter den Füßen wegziehen. Dank des Rücksetzens lässt sich die Vorführung beliebig oft hintereinander starten. Es greift derselbe Lösch-Schutz wie bei den Tests (nur lokale Datenbank, siehe Abschnitt 6).

**Vorführung der Sicherung:** `pnpm demo:backup` braucht nur Docker, keine `.env` und keine laufende Datenbank. Es baut das Sicherungs-Image und zeigt mit Wegwerf-Containern und einer Attrappe für Speicher und Wächter: Sicherung läuft durch, Datei ist verschlüsselt, mit Test-Schlüssel geöffnet ein gültiger Abzug, ein abgelehntes Hochladen zählt nicht und meldet „gescheitert“, die Rolle `fluvo_backup` schreibt nichts. Danach räumt es alles ab; die Entwicklungs-Datenbank fasst es nie an.

**Nur der Fehler-Meldeweg, ohne `.env` und ohne die eigene Datenbank:** `pnpm demo:meldeweg:throwaway` startet eine Wegwerf-Datenbank (wie `pnpm check:throwaway`, braucht nur Docker), zeigt die Abschnitte 31–35 von `pnpm demo` (Serverfehler beim Wächter nur mit technischen Kennungen, Restaurant und Bestellung über die Meldungs-Kennung im Protokoll, Meldung der Tablet-App, Bündelung einer Fehlerserie, Abweisung ohne Anmeldung; [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)) und entfernt die Datenbank danach. Der Wächter ist dabei ein kleiner Empfänger auf diesem Rechner, kein echter Dienst.

**Nur die Tagespreis-Angebote, ohne `.env` und ohne die eigene Datenbank:** `pnpm demo:angebote:throwaway` startet ebenso eine Wegwerf-Datenbank, zeigt nur die Abschnitte 36–38 von `pnpm demo` und entfernt die Datenbank danach. Der Inhaber legt über die Befehle des Kerns einen „Pizzatag“ (Pizzen in 28 cm, eine ausgenommen) und einen „Nudeltag“ (einzelne Gerichte, eines nur in einer Größe) an ([ADR 0065](decisions/0065-angebote-im-kern.md)); die Annahme darf das nicht, falsche Eingaben werden mit Grund abgelehnt, dieselbe Anfrage zweimal ergibt ein Angebot. Gezeigt werden dann Montag und Dienstag, die Ausnahme und die andere Größe, Bestellungen nach Mitternacht (der Tag geht bis 04:00), eine Vorbestellung für Montag, Angebotsname und Kartenpreis auf der gespeicherten Zeile, ein Extra obendrauf, eine spätere Änderung und ein zweites Restaurant ohne Angebot; zuletzt die Pflege: Preis und Ausnahme ändern (alte Bestellungen bleiben), die Liste der Angebote mit dem Hinweis „nicht günstiger“ und „unvollständig“ nach einer Kartenänderung, Aus- und Einschalten, Entfernen und das Protokoll mit Angebotsnamen, die im gespeicherten Ereignis nicht stehen. `pnpm demo:angebote` allein läuft gegen die Datenbank aus der Umgebung des Aufrufs und setzt sie zu Beginn zurück, wie `pnpm demo` — nie gegen eine Datenbank mit Daten, die bleiben sollen.

**Nur die Onboarding-Strecke, ohne `.env` und ohne die eigene Datenbank:** `pnpm demo:onboarding:throwaway` startet eine Wegwerf-Datenbank und zeigt Abschnitt 60 von `pnpm demo`: Eine leere Vorlage und eine unbeantwortete Frage werden abgelehnt; ein erfundenes Restaurant wird aus der gefüllten Vorlage umgewandelt, im Probelauf geprüft und mit `onboard --apply --invite` eingerichtet; der Inhaber löst die Einladung ein und sieht Karte, Lieferzonen und Öffnungszeiten, ohne etwas im Inhaber-Bereich eingetragen zu haben; zuletzt eine Lieferbestellung in eine importierte Zone mit Extra und Liefergebühr. Danach entfernt es die Datenbank.

**Nur die Betreiber-Anmeldung, ohne `.env` und ohne die eigene Datenbank:** `pnpm demo:betreiber:throwaway` startet eine Wegwerf-Datenbank und zeigt den Abschnitt aus `pnpm demo` ([ADR 0071](decisions/0071-betreiber-zugang.md)): Konto per Befehl anlegen, anmelden, falsche Passwörter bis zur Pause je Herkunft, falsche Codes bis zur harten Sperre, Freigabe per Befehl, abmelden, Protokoll. Name, Passwort und Schlüssel sind erfunden.

**Vorführung der Annahme-App im Browser (Stand 2026-10-23):** `pnpm seed` legt erfundene Testdaten an — **Hand-Bestellungen direkt quittiert** (wie die manuelle Route), **zwei KI-Bestellungen unquittiert** (Akteur `voice`), damit Jetzt-Leiste und Spalte „Quittieren" etwas zeigen, dazu Bestellungen in jedem Endzustand (Storno mit Grund, „nicht abgeholt“) für die Seite „Heute“. Nur `pnpm seed` legt zusätzlich eine **am Vortag angenommene, heute übergebene** Bestellung an (Option `earlierDayOrder` in `apps/api/seed/run-seed.ts`, gesetzt in `seed.ts`); der Seed-Test (`apps/api/test/seed.db.test.ts`) prüft die Grundform ganz auf dem heutigen Geschäftstag. Die Ende-zu-Ende-Tests rufen `pnpm seed` und sehen die Vortags-Bestellung also mit. Quittieren verändert die Daten; für eine zweite Vorführung oder einen Ende-zu-Ende-Lauf mit Änderungen deshalb neu seeden. Die Seite „Heute“ liegt unter `/heute`.

> **`pnpm seed:closed`** legt dieselben Testdaten wie `pnpm seed` an, schließt das lokale Testrestaurant aber **ab jetzt** (für Tests und Vorführung der Öffnungszeit außerhalb der Betriebszeiten — AP-084). Zurück zum rund um die Uhr offenen Stand mit `pnpm seed`.

> **`pnpm serve:printer:throwaway`** startet die App mit Wegwerf-Datenbank, denselben Testdaten und einem angemeldeten Drucker ohne Gerät (`pnpm seed --printer`), auf `http://127.0.0.1:3000`. Für die Vorführung des Nachdrucks: Der erste Tipp meldet „angefordert“, gedruckt wird nichts. Braucht nur Docker und liest keine `.env`.

> **`pnpm serve:betreiber:throwaway`** startet mit Wegwerf-Datenbank und Testdaten beide gebauten Apps und den Betreiber-Bereich: Restaurant-App unter `http://127.0.0.1:3000`, Betreiber-Bereich unter `http://operator.localhost:3000`. Es legt ein erfundenes Vorführ-Konto an und zeigt Name, Passwort, das Geheimnis als `otpauth://`-Zeile zum Einscannen und laufend den gültigen Code. Nur dieser Weg zeigt Zugangsdaten; er verweigert den Start ohne Wegwerf-Datenbank. Die Browser-Tests laufen immer mit eingeschaltetem Betreiber-Bereich; mit eigener `.env` müssen dort `FLOVU_OPERATOR_USER`, `FLOVU_OPERATOR_PASSWORD` und `FLOVU_OPERATOR_TOTP_KEY` stehen, sonst bricht der Lauf vor den Testdaten mit einer Meldung ab.

> **`pnpm serve:e2e`** ist `pnpm seed && pnpm serve` in einem: es setzt die Testdaten frisch und startet dann den Server. Weil beim Start `pnpm seed` läuft, wird ein **vorher notierter Geräte-Code ungültig** — nach einem `serve:e2e`-Start das Vorführ-Tablet neu einrichten (neuen Code aus der Seed-Ausgabe nehmen, neu anmelden). **Für die Vorführung:** Der Server merkt sich die ausgelieferten Dateinamen **beim Start**; ein bereits laufender Vorführ-Server (z. B. auf Port 8443) liefert nach einem neuen Build deshalb **weiter die alten Dateinamen** aus, bis er neu gestartet wird (Q63) — unabhängig vom Service-Worker-Cache.

> **Neue App-Fassung aufs Tablet (Q63):** Nach einem neuen Build den Server neu starten; den Rest erledigt die App. Sie fragt alle 5 Minuten und bei jeder Rückkehr ans Tablet nach einer neuen Fassung und übernimmt sie von selbst, sobald nichts offen ist und 30 Sekunden niemand das Tablet berührt hat. Solange etwas offen ist, steht unten rechts „Neue Fassung wartet, bis nichts mehr offen ist.“; erzwungen wird nichts. Während der 30 Sekunden steht dort „Die App lädt gleich neu.“, ein Vorleser hört es einmal. Steht dort „Aktualisierung klemmt, bitte melden.“, kommt keine neue Fassung an: Die Registrierung ist gescheitert, drei Prüfungen nacheinander schlugen fehl (auch bei längerem Ausfall, die nächste gelungene Prüfung nimmt es zurück), oder eine gerufene Fassung wurde binnen 60 Sekunden nicht aktiv; den Grund nennt die Browser-Konsole. Welche Fassung läuft, steht daneben („Fassung 99f03f3“): beim Bauen `FLOVU_APP_VERSION`, sonst der kurze Git-Stand, sonst `dev`. Zwei Bauten desselben Commits unterscheidet nur ein gesetztes `FLOVU_APP_VERSION`. **Einmalig von Hand:** Ein Tablet, das noch eine Fassung ohne diese Übernahme zeigt (keine „Fassung“ in der Leiste), bekommt die erste neue Fassung nur, wenn die App einmal aus der Übersicht der letzten Apps weggewischt wird.

### Betreiber-Konten verwalten: `pnpm operator:account`

```bash
pnpm operator:account <create|reset-password|reset-totp|unlock|disable|status> --login <name>
```

Braucht ein Terminal, die laufende Datenbank und in `.env` Betreiber-Zugang und `FLOVU_OPERATOR_TOTP_KEY`. Das Passwort tippst du zweimal verdeckt ein, nie als Argument; den Schlüssel des zweiten Faktors zeigt der Befehl einmal als Text und speichert erst nach einem richtigen Code aus der App. Was jeder Unterbefehl bewirkt: [ADR 0071](decisions/0071-betreiber-zugang.md) Punkt 5. Auf dem Server läuft er im laufenden Programm-Container (`docker compose … exec app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/operator-account.ts …`), nie im Wartungs-Container: [betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md).

### Ein echtes Restaurant anlegen: `pnpm tenant:create`

Für ein echtes Restaurant (ohne Testdaten) gibt es einen eigenen Befehl. Er legt das Restaurant mit einer **leeren Speisekarte** an und hält das Anlegen im Ereignis-Log fest (`tenant.created`, nur Zeitzone und Tagesgrenze, kein Name) — sonst nichts: keine Öffnungszeiten, kein Liefergebiet, keine Personen, keine Geräte. Das pflegt danach der Inhaber selbst.

```bash
pnpm tenant:create --name "Name des Restaurants" --timezone Europe/Berlin --cutoff 04:00 --invite
```

- `--name`: der Name, wie er im Restaurant erscheinen soll (1 bis 120 Zeichen).
- `--timezone`: die Zeitzone des Restaurants in der Form Gebiet/Ort, z. B. `Europe/Berlin`, `Europe/Vienna` oder `Europe/Zurich`. Kürzel wie `CET` oder `UTC` lehnt der Befehl ab, damit nicht still eine andere Zone gespeichert wird.
- `--cutoff`: die Tagesgrenze. Alles vor dieser Uhrzeit zählt noch zum Vortag (meist `04:00`). Nicht zwischen `02:00` und `02:59`: Diese Stunde fehlt bei der Umstellung auf Sommerzeit und kommt bei der Rückstellung doppelt vor, der Befehl lehnt sie deshalb ab.
- `--invite` (empfohlen): stellt gleich den **Einladungs-Link für den Inhaber** aus. Eine E-Mail-Adresse wird dabei nicht gespeichert.

So gehst du vor:

0. **Selbst ausführen, in deinem eigenen Terminal** — nicht über Jarvis oder eine andere Claude-Sitzung. Den Einladungs-Link nie in eine Agenten-Sitzung einfügen: Alles, was dort steht, geht an den KI-Anbieter.

1. **Nur einmal ausführen.** Jeder Aufruf legt ein neues Restaurant an. Das System kann doppelte Namen nicht erkennen, weil es wegen der Mandantentrennung immer nur das eine Restaurant sieht, das es gerade anlegt. Zwei Aufrufe mit demselben Namen ergeben also zwei Restaurants.
2. **Die Tenant-ID notieren — außerhalb des Repos** (z. B. in deinem Passwort-Manager). Sie steht nur dieses eine Mal auf dem Bildschirm.
3. **Den Link von Hand weitergeben.** Er beginnt mit `/einladung#t=…`. Hänge ihn an die Adresse des Servers an und schick ihn dem Inhaber persönlich. Er gilt 7 Tage und nur einmal. Der Inhaber setzt damit seinen Code und meldet sich danach ganz normal an. Der Link ist ein Zugangsschlüssel und erscheint nur dieses eine Mal: nicht in eine Datei im Repo umleiten, nicht in Tickets, Chats mit Dritten oder Notizen kopieren, die andere lesen.

Der Befehl zerstört nichts und darf deshalb auch auf der Pilot-Datenbank laufen. Er arbeitet aber nur gegen eine Datenbank **auf diesem Rechner** (`PGHOST` lokal, notfalls über einen SSH-Tunnel). Diese Prüfung schützt nur vor Versehen, sie ist keine Sicherheitsgrenze: Eine lokale und eine getunnelte Datenbank unterscheiden sich nur im Port. Welche Datenbank gemeint ist, bestimmt allein die `.env` — vor dem Aufruf prüfen. Scheitert nach dem Anlegen die Einladung, steht die Tenant-ID trotzdem auf dem Bildschirm; die Einladung dann über `POST /invitations` mit Betreiber-Schlüssel nachholen, **nicht** den Befehl wiederholen (sonst entsteht ein zweites Restaurant). Meldet der Befehl „Ausgang unklar“ (die Verbindung riss beim Speichern ab), nennt er die Tenant-ID, unter der das Restaurant entstanden sein könnte: erst nachsehen, ob es sie gibt, dann entscheiden — auch hier nicht einfach wiederholen. Unbekannte oder doppelte Angaben lehnt er ab, statt zu raten. Der Name des Restaurants und der Link landen in keiner Fehlermeldung.

### Ein Restaurant aus einem Kunden-Ordner einrichten: `pnpm onboard`

Richtet ein echtes Restaurant in einem Ablauf ein: Dateien prüfen, Restaurant anlegen, Speisekarte importieren, auf Wunsch den Inhaber einladen. Anlegen und Einladung funktionieren wie bei `pnpm tenant:create` oben.

**Der Kunden-Ordner** liegt außerhalb des Repos (z. B. `C:\Users\<du>\Kunden\<kunde>\`) und enthält bis zu sieben CSV-Dateien. Sie entstehen aus der **Erfassungsvorlage** (`docs/vorlagen/erfassung/erfassungsvorlage.xlsx`, ein Blatt je Datei, Anleitung im ersten Blatt); den ganzen Ablauf je Kunde führt [onboarding-checkliste.md](onboarding-checkliste.md):

- `pnpm --silent onboard:template --out "<Kunden-Ordner>\erfassung.xlsx"` legt eine leere Kopie an; eine vorhandene Datei wird nie überschrieben.
- `pnpm --silent onboard:fill --json "<Kunden-Ordner>\karte.json" --out "<Kunden-Ordner>\erfassung.xlsx"` füllt sie aus dem JSON, das Jarvis mit dem Skill `karte-erfassen` aus einer öffentlichen Quelle schreibt.
- `pnpm --silent onboard:convert --file "<Kunden-Ordner>\erfassung.xlsx" --dir "<Kunden-Ordner>"` schreibt die CSV-Dateien (UTF-8, `;`). Er prüft vorher alle Blätter und schreibt alles oder nichts: nicht bei Beispielzeilen, unbeantworteten Fragen, unbekannten Spalten oder Zellen, die Excel nicht als Text hält (Zahl, Datum, Formel). Meldungen nennen Blatt und Zelle, nie Inhalt oder Pfad. Leere freiwillige Blätter (Extras, Pflichtauswahl, Lieferzonen, Öffnungszeiten) lässt er weg und entfernt eine alte Datei gleichen Namens.

Alle drei laufen ohne Datenbank, ohne `.env` und ohne Netz, lehnen Pfade im Repo ab und gehören nicht zur ausgelieferten App. Einzelne CSV-Dateien mit erfundenen Zeilen liegen weiter in `docs/vorlagen/speisekarte-import/`.

| Datei | Inhalt |
|---|---|
| `restaurant.csv` | Kopfzeile `Name;Zeitzone;Tagesgrenze;Straße und Hausnummer;PLZ;Ort;Telefon`, darunter genau eine Zeile; Zeitzone und Tagesgrenze wie bei `tenant:create`. Eine Spalte `Hinweis` ist erlaubt und wird nicht gelesen |
| `kategorien.csv`, `gerichte.csv` | Kategorien mit Größen; Gerichte mit Preisen, Allergenen, Zutaten |
| `extras.csv`, `pflichtauswahl.csv` | Extras und Pflicht-Auswahl; dürfen fehlen, solange kein Gericht darauf verweist |
| `lieferzonen.csv` (darf fehlen) | Kopfzeile `Ortsteil;PLZ;Mindestbestellwert;Liefergebühr;Lieferzeit`, eine Zeile je Lieferort. Beträge wie in der Karte (`12,50`, auch `0`). `Lieferzeit` in Minuten (`45` oder `45 min`) darf leer bleiben: dann hat die Zone keine Angabe. Gleiche PLZ in mehreren Zeilen ist erlaubt, gleicher Ortsteil nicht. **Die Spalte PLZ in Excel als Text formatieren**, sonst streicht Excel die führende Null (`01067` wird `1067`; der Probelauf weist darauf hin) |
| `oeffnungszeiten.csv` (darf fehlen) | Kopfzeile `Tag;Von;Bis`, eine Zeile je Zeitfenster. Tag: `Mo`…`So`, ausgeschrieben oder als Bereich `Mo-Fr`. Zeit als `HH:MM`; `24:00` nur bei „Bis“. Fenster über Mitternacht (`17:00;01:00`) sind erlaubt. Ein Wochentag ohne Zeile wird Ruhetag (der Probelauf nennt ihn). Feiertage und einzelne geschlossene Tage gehören nicht in die Datei; die trägt der Inhaber-Bereich mit Datum ein |

**Adresse und Telefon** des Restaurants stehen im Fuß des Bons. Eine Seite dafür hat der Inhaber-Bereich noch nicht; der Weg ist `restaurant.csv`. Die vier Spalten `Straße und Hausnummer`, `PLZ`, `Ort`, `Telefon` dürfen einzeln fehlen oder leer bleiben. Gesetzt wird nur, was in der Datei steht; eine leere oder fehlende Angabe lässt stehen, was das Restaurant schon hat, und leert nichts. Gespeichert werden sie mit `--apply` zusammen mit der Karte: entweder beides oder nichts.

**Lieferzonen und Öffnungszeiten** legt der Befehl mit denselben Regeln an wie der Inhaber-Bereich, mit `--apply` zusammen mit Karte und Kontakt: entweder alles oder nichts. Das geht nur beim ersten Einrichten: Hat das Restaurant schon eine Lieferzone oder ein Öffnungsfenster, bricht der Befehl ab und ändert nichts. Fehlt eine der zwei Dateien, bleibt dieser Teil unberührt und der Inhaber pflegt ihn selbst. Die **Straßenliste** (Vorschläge in der Annahme) kommt danach mit `pnpm streets:import` (unten): erst `onboard`, dann `streets:import`.

**Selbst ausführen, in deinem eigenen Terminal** Immer `pnpm --silent onboard` schreiben. Ohne `--silent` zeigt pnpm die ganze Befehlszeile samt Ordnerpfad an, und der Pfad trägt oft den Namen des Kunden.

1. **Probelauf.** Schreibt nichts und verbindet sich mit keiner Datenbank. Er listet Fehler und Hinweise mit Datei, Zeile, Spalte und Grund, nie mit dem Inhalt einer Zelle, und am Ende Zeitzone, Tagesgrenze, ob Adresse und Telefon „angegeben“ sind (nie die Werte) die Anzahlen der Karte, der Lieferzonen (und wie viele ohne Lieferzeit) und der offenen Tage und Fenster. So oft wiederholen, bis kein Fehler mehr kommt. Manches lehnt erst das Schreiben ab (etwa eine Lieferzeit, die nicht ins Zeitraster des Restaurants passt); das zeigt sich mit `--apply`, das Restaurant bleibt dann leer.

   ```bash
   pnpm --silent onboard --dir "<Kunden-Ordner>"
   ```

2. **Einrichten.** Legt das Restaurant an, zeigt sofort die **Tenant-ID** und importiert die Karte samt Adresse und Telefon. Die Tenant-ID notieren, außerhalb des Repos; sie erscheint nur dieses eine Mal. Zum Ansehen im Inhaber-Bereich und in der Annahme braucht es einen Zugang; den gibt erst die Einladung (Schritt 3).

   ```bash
   pnpm --silent onboard --dir "<Kunden-Ordner>" --apply
   ```

3. **Inhaber einladen.** Entweder gleich im selben Lauf: Mit `--apply --invite` kommt der Link nach erfolgreichem Import. Der Link ist einmalig, gilt 7 Tage, wird an die Adresse des Servers angehängt und von Hand weitergegeben. Darunter steht die Nutzer-ID des Inhabers: mit notieren, nur mit ihr gibt es später einen neuen Link.

   ```bash
   pnpm --silent onboard --dir "<Kunden-Ordner>" --apply --invite
   ```

   Oder erst einrichten und abnehmen, dann einladen: Schritt 2 ohne `--invite`, später nur die Einladung mit `--tenant` und `--invite`, ohne `--apply`. Dabei muss `restaurant.csv` zum Restaurant unter der ID passen (Name, Zeitzone), und die Karte darf nicht mehr leer sein; die Kartendateien prüft der Befehl dabei nicht. Gibt es schon einen Inhaber, auch einen nur eingeladenen, stellt er keine zweite aus. Den Link deshalb gleich sichern: Ein neuer Link für denselben Inhaber geht nur über `POST /invitations` mit Betreiber-Schlüssel und der Nutzer-ID des Inhabers.

   ```bash
   pnpm --silent onboard --dir "<Kunden-Ordner>" --tenant <Tenant-ID> --invite
   ```

**Wenn etwas schiefgeht:** Ein zweites Restaurant entsteht nicht: Gibt es schon eines mit gleichem Namen (Groß- und Kleinschreibung und überzählige Leerzeichen zählen nicht) und gleicher Zeitzone, lehnt `--apply` ohne `--tenant` das Anlegen ab und nennt dessen Tenant-ID. Zwei echte Restaurants gleichen Namens brauchen einen Zusatz im Namen. Mit der ID weitermachen; dann importiert der Befehl in das schon angelegte, leere Restaurant (`--invite` nach Bedarf):

```bash
pnpm --silent onboard --dir "<Kunden-Ordner>" --tenant <Tenant-ID> --apply --invite
```

Dabei vergleicht er zuerst Name und Zeitzone aus `restaurant.csv` mit dem Restaurant unter dieser ID und bricht bei Abweichung ab. So landet eine Karte nie über eine vertippte ID in einem fremden Restaurant. Meldet er `menu_not_empty`, ist die Karte nicht mehr leer: bei einem eben angelegten Restaurant heißt das, sie ist schon vollständig importiert.

| Meldung | Was tun |
|---|---|
| `Fehler  <Datei> · Zeile … · Spalte … · <Grund>`, dann „Nichts angelegt“ (mit `--tenant`: „Nichts geändert“) | Datei berichtigen, Probelauf wiederholen |
| „Ein Restaurant mit diesem Namen und dieser Zeitzone gibt es schon (Tenant-ID …)“ | Ist es dieses: den genannten Befehl mit `--tenant` ausführen |
| „Ausgang unklar … Tenant-ID … prüfen“ | Den genannten Befehl mit `--tenant` ausführen. Nur wenn der meldet „gibt es kein Restaurant“, wurde nichts angelegt; erst dann ohne `--tenant` neu starten. Meldet er wieder „Ausgang unklar“: denselben Befehl mit `--tenant` wiederholen |
| „Karte nicht importiert: <Datei> Zeile …, Grund …“ | Datei berichtigen, dann weiter mit `--tenant`, wie in der Meldung |
| „Lieferzonen abgelehnt: …“ oder „Öffnungszeiten abgelehnt: <Datei> Zeile …, Grund …“ | Nichts wurde geschrieben, auch die Karte nicht. Datei berichtigen (`off_raster`: Lieferzeit passt nicht ins Zeitraster, z. B. 37 statt 30 oder 45), dann weiter mit `--tenant`, wie in der Meldung |
| „… abgelehnt (delivery_setup_not_empty)“ | Das Restaurant hat schon eine Lieferzone oder ein Öffnungsfenster; nichts geändert. Die zwei Dateien aus dem Ordner nehmen und erneut ausführen, oder Zonen und Zeiten im Inhaber-Bereich pflegen |
| „Import-Ausgang unklar“ | Mit `--tenant` erneut ausführen; `menu_not_empty` heißt bei einem eben angelegten Restaurant: Die Karte ist vollständig da, die Einladung dann mit dem genannten Befehl |
| „Karte nicht importiert (menu_not_empty)“ | Die Karte ist nicht mehr leer, nichts geändert. Fehlt nur die Einladung: den genannten Befehl mit `--tenant … --invite` ausführen |
| „Karte importiert, Einladung fehlgeschlagen“ | Den genannten Befehl mit `--tenant … --invite` ausführen, **nicht** mit `--apply` wiederholen |
| „Keine zweite Einladung ausgestellt (owner_exists)“ | Es gibt schon einen Inhaber, auch wenn er nur eingeladen ist. Liegt sein Link vor, gilt der weiter. Fehlt er: neuer Link nur über `POST /invitations` mit Betreiber-Schlüssel und der Nutzer-ID des Inhabers (sie stand unter dem Link). Kam der Link nie an, fehlt auch sie; dafür gibt es noch keinen Befehl, dann bei Jarvis melden |
| „Einladung: Ausgang unklar“ | Den genannten Befehl mit `--tenant … --invite` ausführen, **nicht** mit `--apply` wiederholen. Kommt dann `owner_exists`, gibt es einen Inhaber. Stammt seine Einladung aus dem Lauf davor, ist ihr Link verloren: weiter wie in der Zeile darüber |
| „Die Karte dieses Restaurants ist leer, keine Einladung ausgestellt“ | Erst die Karte importieren, mit dem genannten Befehl (`--tenant … --apply`) |
| „restaurant.csv passt nicht zum Restaurant unter dieser Tenant-ID“ | Tenant-ID und Datei prüfen; geändert wurde nichts |

**Grenzen:** Läuft nur gegen eine Datenbank auf diesem Rechner (`PGHOST` lokal) oder im Betreiber-Container auf dem Server (unten), auch beim Probelauf; `--apply` und `--invite` nie unter einer Testkennung (`VITEST`, `NODE_ENV=test`). Nach dem Import gilt die Datenbank, nicht mehr der Ordner: Änderungen an Karte, Lieferzonen und Öffnungszeiten laufen über den Inhaber-Bereich. Adresse, Telefon, Lieferzonen und Öffnungszeiten lassen sich über den Ordner nur zusammen mit dem Import setzen, also nicht mehr bei gefüllter Karte.

#### Auf dem Server einspielen

Auf dem Server liegt der Kunden-Ordner nie als Datei: `pnpm --silent onboard:pack` packt ihn auf deinem Rechner (im Repo-Ordner) in eine Textzeile, die per ssh in den kurzlebigen Betreiber-Container geht; dort liest `onboard --stdin` sie (`-T`: ohne Terminal, sonst kommt die Leitung nicht an). Drei getrennte Läufe in PowerShell, jeder mit frisch gepackter Zeile:

1. **Probelauf:**
   ```
   pnpm --silent onboard:pack --dir "<Kunden-Ordner>" | ssh <kurzname> "docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/onboard.ts --stdin"
   ```
2. **Einrichten**, Tenant-ID notieren:
   ```
   pnpm --silent onboard:pack --dir "<Kunden-Ordner>" | ssh <kurzname> "docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/onboard.ts --stdin --apply"
   ```
3. **Inhaber einladen:**
   ```
   pnpm --silent onboard:pack --dir "<Kunden-Ordner>" | ssh <kurzname> "docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/onboard.ts --stdin --tenant <Tenant-ID> --invite"
   ```

- **Immer `pnpm --silent`.** Sonst schreibt pnpm Kopfzeilen samt Ordnerpfad in die Leitung, und der Server lehnt ab („keine unveränderte Zeile“). Ohne Leitung schreibt `onboard:pack` nichts; `onboard --stdin` wartet höchstens 30 Sekunden auf die Zeile und bricht dann ab.
- **Erst ausliefern, dann nutzen.** Ein Server mit älterem Stand kennt `lieferzonen.csv` und `oeffnungszeiten.csv` nicht und lehnt eine Zeile mit ihnen ab („keine unveränderte Zeile“); geschrieben wird dabei nichts.
- **Verbindung abgerissen:** den Schritt einfach wiederholen. Ein Doppel entsteht nicht: Steht das Restaurant schon, lehnt Schritt 2 ab und nennt die Tenant-ID; weiter mit demselben Befehl, aber hinten statt `--stdin --apply` genau `--stdin --tenant <Tenant-ID> --apply`. Meldet der `menu_not_empty`, war der Import durch: weiter mit Schritt 3.
- **Die Ausgabe sieht nur der Aufrufer**, auch Link und Tenant-ID; ins Protokoll des Servers geht sie nicht. Den Link nie in eine Agenten-Sitzung einfügen.
- **Windows PowerShell 5.1** gibt die Zeile als Text weiter und hängt Byte-Order-Mark und Zeilenende an; beides verträgt der Befehl. Kommt trotzdem „keine unveränderte Zeile“, mit PowerShell 7 (`pwsh`) versuchen — noch nicht am Server belegt.

### Gescheiterte Zustellung wieder anstoßen: `pnpm dispatch:requeue`

Scheitert ein Modul (z. B. der Druck) an einem Ereignis, versucht der Server es noch viermal, mit wachsendem Abstand (10, 20, 40, 80 s). Danach gibt er auf. Jeder Fehlschlag steht als Logzeile `dispatch_delivery_failed` im Server-Log, mit Tenant-ID, Bestell-ID, Modul und Fehlerart, nie mit Kundendaten. Ist die Ursache behoben, stößt dieser Befehl alle gescheiterten Zustellungen der Bestellung wieder an; der nächste Takt stellt sie der Reihe nach zu:

```bash
pnpm dispatch:requeue --tenant <Tenant-ID> --order <Bestell-ID>
```

Beide IDs stehen in der Logzeile. Der Befehl ändert nur den Zustellstand, nie das Ereignis-Log, und arbeitet wie `tenant:create` nur gegen eine Datenbank auf diesem Rechner; mit gesetzter Testumgebung (`VITEST`, `NODE_ENV=test`) lehnt er ab. Läuft der Server im selben Moment, kann eine jüngere Zustellung der Bestellung noch einmal als „blockiert“ enden — dann den Befehl einfach wiederholen. Ereignisse ohne Bestellung deckt er nicht ab. Ein spät wieder angestoßener Erstdruck druckt einen Bon mit Kundendaten, auch für eine längst beendete Bestellung; vorher also prüfen, ob er noch gebraucht wird. Steht im Log `dispatch_tenant_failed`, konnte der Durchlauf für dieses Restaurant gar nicht arbeiten; die Tenant-ID steht dabei.

### Einen Bondrucker anmelden: `pnpm printer:register`

Meldet einen Drucker (Star TSP143IV, CloudPRNT) für ein Restaurant an und gibt **Geräte-ID** und **Schlüssel** aus:

```bash
pnpm printer:register --tenant <Tenant-ID> --label "Drucker Tresen"
```

`--label` ist freiwillig: ein Etikett zur Wiedererkennung, ohne Namen von Personen. Jeder Aufruf legt einen weiteren Drucker an.

In der Weboberfläche des Druckers (seine IP-Adresse im Browser) unter CloudPRNT eintragen:

- **Server-URL:** `https://<Rechner-IP>:<Port>/api/cloudprnt` — Rechner und Port des laufenden flovu-Servers. Aus dem Netz ist der Server nur mit TLS erreichbar; ohne Zertifikat hört er nur auf diesem Rechner (siehe [betrieb-tablet-vorfuehrung.md](betrieb-tablet-vorfuehrung.md)).
- **Benutzer:** die Geräte-ID.
- **Passwort:** der Schlüssel.

**Selbst ausführen, in deinem eigenen Terminal** — nicht über Jarvis oder eine andere Claude-Sitzung, und den Schlüssel nie in eine Agenten-Sitzung, ein Ticket oder eine Datei im Repo kopieren. Der Schlüssel erscheint **nur dieses eine Mal**, gespeichert wird nur sein Hash. Er gilt, bis der Drucker widerrufen wird. Die **Geräte-ID** ist kein Geheimnis, aber nur hier zu sehen: außerhalb des Repos notieren, nur mit ihr lässt sich der Drucker später widerrufen. Ist der Schlüssel verloren oder in falsche Hände geraten, zuerst die alte Geräte-ID widerrufen, dann einen neuen Drucker anmelden — ein neuer Drucker macht den alten Schlüssel nicht ungültig.

**Widerrufen:** Einen eigenen Befehl gibt es noch nicht, und der Inhaber-Bereich zeigt nur Tablets und Inhaber-Handys, keine Drucker. Der Weg ist `POST /api/devices/<Geräte-ID>/revoke` mit dem leeren JSON-Body `{}` aus einer angemeldeten Inhaber-Sitzung; danach weist der Schlüssel sofort ab. Ein bedienbarer Widerruf (Befehl oder Druckerliste im Inhaber-Bereich) folgt als eigenes Paket.

Der Befehl arbeitet wie `dispatch:requeue` als Laufzeitrolle nur gegen eine Datenbank auf diesem Rechner und lehnt unter einer Testkennung (`VITEST`, `NODE_ENV=test`) ab. Gibt es unter der Tenant-ID kein Restaurant, legt er nichts an. Fehlermeldungen nennen nie den Schlüssel; scheitert das Anlegen, wurde kein Schlüssel ausgegeben, und der Befehl kann wiederholt werden.

### Probe-Bon am echten Drucker: `pnpm demo:bon-probe`

Druckt einen erfundenen Lieferbon (Station) mit denselben Funktionen wie im Betrieb, ohne Datenbank, `.env` und Schlüssel. Gedacht für die Abnahme von Logo und Bon-Bild, bevor eine Änderung ausgeliefert wird. Der Befehl zeigt eine oder mehrere Adressen `http://<Rechner-IP>:8787/cloudprnt` (anderer Port mit `--port <Zahl>`); die aus dem Heimnetz nehmen, meist `192.168.…`. In der Weboberfläche des Druckers unter CloudPRNT nur die **Server-URL** kurz auf diese Adresse stellen. Der Bon kommt bei der nächsten Abfrage des Druckers. Danach die Server-URL zurückstellen. Enter bietet den Bon noch einmal an, `q` + Enter beendet. Rechner und Drucker müssen im selben Netz sein; eine Firewall muss den Port im Heimnetz zulassen.

**Vorsicht:** Benutzer und Passwort im Drucker bleiben stehen, und der Drucker kann seinen Schlüssel unverschlüsselt an die eingetragene Adresse mitschicken. Der Probedruck liest und speichert ihn nicht. Trotzdem nur im eigenen Netz und nur die Adresse des eigenen Rechners eintragen; im Zweifel den Schlüssel danach widerrufen und den Drucker neu anmelden. Solange die Adresse umgestellt ist, holt der Drucker keine echten Bons, und die Annahme kann ihn als stumm melden: die Probe nicht während der Öffnungszeit des Restaurants machen, zu dem der Drucker gehört.

### Straßenliste einspielen: `pnpm streets:import`

Die Annahme schlägt beim Tippen einer Lieferadresse Straßen aus der gemeinsamen Straßenliste vor (ADR 0029), aber nur für PLZ, die eine aktive Lieferzone des Restaurants hat. `pnpm seed` lädt nur erfundene Test-Straßen; für ein echtes Restaurant kommen die Straßen so in die Datenbank:

1. **Straßen holen** mit `tools/osm-streets` (gesendet wird nur die PLZ, siehe [README](../tools/osm-streets/README.md)), Datei **außerhalb des Repos** ablegen:
   ```bash
   node --import ./apps/api/demo/enable-ts.mjs tools/osm-streets/src/cli.ts --out <außerhalb>/strassen.csv 10115 10117
   ```
2. **Probelauf** — prüft nur die Datei, berührt die Datenbank nicht. Meldet Zeilen, PLZ, Dubletten und kaputte Zeilen mit Zeile und Grund (höchstens 20 gezeigt, dazu die Gesamtzahl); eine Datei nur mit Kopfzeile meldet „Datei enthält keine Straßen“:
   ```bash
   pnpm --silent streets:import --file <außerhalb>/strassen.csv
   ```
3. **Einspielen** mit `--apply`, alles oder nichts je Datei. Wiederholen ist harmlos: Nichts wird doppelt angelegt, ein zweiter Lauf meldet „0 neu, alle schon vorhanden“. Mit `--tenant <Tenant-ID>` nennt der Befehl die PLZ der Datei, für die dieses Restaurant noch keine Lieferzone hat (dort erscheinen keine Vorschläge); gibt es unter der ID kein Restaurant, schreibt er nichts:
   ```bash
   pnpm --silent streets:import --file <außerhalb>/strassen.csv --apply --tenant <Tenant-ID>
   ```

Eingespielt wird über die Import-Rolle (`FLOVU_MIGRATOR_USER`), denn nur sie darf in die Straßenliste schreiben; mit einer anderen Rolle lehnt die Datenbank ab (42501). Die Zonen-Prüfung läuft als Laufzeitrolle unter dem Restaurant. Wie alle Betreiber-Befehle nur gegen eine Datenbank auf diesem Rechner (Pilot-Kopie) oder im Betreiber-Container, und nie unter einer Testkennung (`VITEST`, `NODE_ENV=test`). Die Ausgabe nennt nur PLZ und Zahlen, nie Straßen oder den Dateipfad; `--silent` hält auch pnpm davon ab, den Pfad anzuzeigen. Datei höchstens 20 MB, UTF-8: Das reicht für einige hunderttausend Straßen; größere Mengen in mehrere Dateien teilen (je eine Gruppe PLZ), jede gilt für sich ganz oder gar nicht. Nie zwei Läufe gleichzeitig starten — einer kann abbrechen, kaputt geht nichts, dann einfach wiederholen. Dateinamen ohne Kundennamen wählen und immer `pnpm --silent` nutzen. `--file -` ohne Pipe bricht sofort ab, statt auf Eingabe zu warten.

**Auf dem Server** kommt die Datei per stdin in den kurzlebigen Betreiber-Container und bleibt dort nicht liegen (`-T`: ohne Terminal, sonst kommt die Umleitung nicht an):

```bash
docker compose run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/streets-import.ts --file - --apply --tenant <Tenant-ID> < strassen.csv
```

**Selbst ausführen, in deinem eigenen Terminal.** Die CSV kommt **nie ins Repo** (Größe, Lizenz ODbL, Q57).

### Paket bauen und lokal starten

Für den Server im Internet wird flovu als **Image** ausgeliefert (ein fertig gepacktes Paket, aus dem Docker einen Container startet; ADR 0059). Das `Dockerfile` im Wurzelordner kennt zwei Ziele: `app` (nur der Server samt gebauter Tablet-App) und `ops` (dazu Migrationen und Betreiber-Skripte, für kurzlebige Umbau-Container). Was überhaupt in den Bau darf, legt `.dockerignore` als Positivliste fest — `.env*`, Tests, Abzüge und Schlüssel bleiben draußen.

```bash
docker build --target app -t fluvo-app:local .
docker build --target ops -t fluvo-ops:local .
```

**Prüfen:** `pnpm check:image <image> <app|ops|backup> [--network <netz>]` prüft Einstellungen, Bau-Verlauf, Dateiliste, Schreibrechte, die Suche nach Schlüsseln im Inhalt und Änderungen außerhalb von `/app`, beim Ziel `app` außerdem, dass kein Paketmanager drin ist, den Fehlstart ohne Umgebung, die Antwort von `/api/health` und das saubere Ende auf SIGTERM, beim Ziel `ops` das Migrations-Journal und die Migrationen. Erst `ops` prüfen, dann `app`: So laufen die Migrationen, bevor der Server startet. Scheitert eine Suche, bricht die Prüfung ab statt „ok“ zu melden, und sie entfernt ihre Container auch bei Abbruch. Das Ziel `backup` (Sicherungs-Container) braucht weder Datenbank noch Umgebung noch `--network`: Geprüft werden Einstellungen, nur die eigenen Bau-Schritte über dem PostGIS-Image, Dateiliste, Schlüssel-Suche, die Änderungen gegenüber dem PostGIS-Image (nur Node, `/backups`, das Paket age) und der Fehlstart ohne Umgebung. Die CI macht das bei jedem Pull Request, der das Image berührt (`.github/workflows/image.yml`). Es gehört nicht zu `pnpm check`, weil es Docker braucht.

Lokal nur gegen eine **Wegwerf-Datenbank**: ein eigener Container aus demselben PostGIS-Image wie in `docker-compose.yml`, in einem eigenen Docker-Netz, mit frisch erzeugten Zugangsdaten und den Rollen aus `docker/postgres/init/20-fluvo-roles.sh` — nie die Entwicklungs-Datenbank, nie die Pilot-Kopie. Der Zugang kommt aus der Umgebung des Aufrufs, nicht aus der `.env`: `PGHOST` ist der Name des Datenbank-Containers, `PGPORT` 5432, dazu die Rollen-Zugänge, und `--network` nennt das Netz. Der Datenbankname muss auf `_image_check` enden (z. B. `fluvo_image_check`), sonst bricht die Prüfung ab, bevor sie einen Container startet. Den Datenbank-Container mit `--rm` und `--tmpfs /var/lib/postgresql/data` starten: Das PostGIS-Image legt für diesen Ordner sonst ein anonymes Volume an, das liegen bliebe; so liegen die Daten nur im Speicher, und `docker stop` entfernt alles (in Git Bash dazu `MSYS_NO_PATHCONV=1`, sonst wird der Pfad umgeschrieben). Danach noch das Netz entfernen.

**Vorführen:** Mit laufender Datenbank (`pnpm db:up`) und dem mkcert-Zertifikat aus [betrieb-tablet-vorfuehrung.md](betrieb-tablet-vorfuehrung.md) startet `pnpm image:serve` das Image `fluvo-app:local`. Erreichbar ist es nur auf diesem Rechner unter `https://localhost:8443`. `FLOVU_TLS_CERT_FILE` und `FLOVU_TLS_KEY_FILE` müssen gesetzt sein — in der `.env` oder beim Start im Terminal; im Terminal gesetzte Werte haben Vorrang vor der `.env`:

```
$env:FLOVU_TLS_CERT_FILE='C:\Users\<du>\.fluvo-certs\fluvo.pem'; $env:FLOVU_TLS_KEY_FILE='C:\Users\<du>\.fluvo-certs\fluvo-key.pem'; pnpm image:serve
FLOVU_TLS_CERT_FILE='C:\Users\<du>\.fluvo-certs\fluvo.pem' FLOVU_TLS_KEY_FILE='C:\Users\<du>\.fluvo-certs\fluvo-key.pem' pnpm image:serve
```

Die erste Zeile gilt für PowerShell, die zweite für Git Bash. Für die Anmeldung am Gerät braucht man einen Geräte-Code aus der Ausgabe von `pnpm seed` — vorher anlegen, nicht während der Server läuft. Endet der Container mit einem Fehler, nennt das Werkzeug den Exit-Code; die Ursache steht in den Zeilen darüber (mit `FLOVU_LOG_LEVEL=silent` schweigt der Server). Der Container bekommt aus der `.env` nur den Zugang der Laufzeitrolle, den Datenbanknamen und die Zertifikat-Pfade (Zertifikat nur lesbar eingehängt), nie den Umbau-Zugang. Beenden mit Strg+C. Auf einem Linux-Rechner muss die eingehängte Schlüsseldatei für den Nutzer mit der uid 1000 lesbar sein (unter Docker Desktop für Windows ist sie das immer).

**Hinter dem Türsteher** ([ADR 0061](decisions/0061-betrieb-hinter-dem-tuersteher.md)): Die Einstellungen des Türstehers (Traefik) liegen in `deploy/proxy/`. `pnpm check:proxy` prüft sie in Docker mit einem Stellvertreter statt flovu: echte Absender-Adresse für IPv4 und IPv6 trotz gefälschter Angabe, Rechnername unverändert, HSTS und Sicherheits-Header, Port 80 (`/api` → 403, Seiten → HTTPS), getrennte Bremsen je Absender und je IPv6-/64, getrennte Töpfe für Drucker und übrigen Verkehr, Protokoll ohne Adressen. Dauer rund eine halbe Minute, nicht Teil von `pnpm check`; die CI macht es bei Pull Requests, die den Türsteher berühren (`.github/workflows/proxy.yml`). `pnpm proxy:serve [image]` zeigt das gebaute Image `fluvo-app:local` in der Betriebsart `proxy` hinter dem Türsteher unter `https://flovu-proxy.localhost:8443` (Port 8080 für Klartext) — Voraussetzungen wie bei `pnpm image:serve`, das mkcert-Zertifikat ist optional. Ein eigener Name statt einer IP-Adresse, weil flovu in der Betriebsart `proxy` nur seinen Rechnernamen (`FLOVU_PUBLIC_HOST`) beantwortet; HSTS merkt sich der Browser dann nur für diesen Namen, nicht für `localhost`.

### Server-Aufstellung

Im Internet läuft flovu nicht als einzelner Container, sondern als **Aufstellung** aus sechs Containern (Türsteher, Programm, Datenbank, Sicherung, Wegwerf-Probe und ein kurzlebiger Betreiber-Container), beschrieben in einer einzigen Compose-Datei. Alles dafür liegt unter **`deploy/server/`**: `compose.yml` (die Aufstellung), `postgres/pg_hba.conf` (wer sich an der Datenbank aus welchem Netz anmelden darf), `proxy/traefik.yml` (der Türsteher), `host/` (Einstellungen und Einrichtungs-Skript, einmalig auf dem Server) und `secrets.example/` (eine Vorlage je Dienst für die Geheimnis-Dateien — nur Namen, keine Werte). Die Entscheidungen dahinter stehen in [ADR 0064](decisions/0064-server-aufstellung-und-deploy-befehl.md).

**Statisch prüfen** (braucht nur Docker) — liest Compose-Datei, `pg_hba`, Türsteher-Datei, Host-Dateien, Beispiel-Geheimnisse und die Image-Pins und meldet, was nicht zusammenpasst:

```bash
pnpm check:server
```

**Die ganze Aufstellung aufstellen und prüfen** — stellt alle Container mit **Wegwerf-Geheimnissen** (frisch erzeugt, nur für den Lauf) auf und prüft Gesundheit, Rollen und Netzgrenzen; beim ersten Mal rund zwei Minuten (die Images werden gebaut), danach schneller:

```bash
pnpm check:server-stack
```

**Vorführen** — stellt dieselbe Aufstellung auf und lässt sie laufen, zum Ansehen; **Strg+C** hält an und räumt alle Container und das Netz wieder ab:

```bash
pnpm server:serve
```

#### Einmalig auf einem neuen Server (von Hand)

Voraussetzung: Debian mit Docker, `ufw`, automatischen Sicherheits-Updates und Zeitabgleich (Hoster-Abbild), Zwei-Faktor-Anmeldung beim Hoster und beim Domain-Anbieter, DNS-Einträge A/AAAA auf den Server und CAA für Let's Encrypt. Befehle unten für PowerShell auf dem Rechner des Betreibers; `<ip>` ist die Adresse des Servers, sie steht nicht im Repo.

1. **Eigener Schlüssel mit Passphrase** (Passphrase im Passwort-Manager): `ssh-keygen -t ed25519 -a 100 -f $HOME\.ssh\flovu_<server>_ed25519`. Gleich danach mit `ssh-keygen -y -f …` prüfen, ob die Passphrase sitzt. Damit sie nicht bei jeder Anmeldung abgefragt wird: Dienst `ssh-agent` einmal als Administrator einschalten (`Set-Service ssh-agent -StartupType Automatic; Start-Service ssh-agent`), dann `ssh-add …`.
   - **Produktion:** je Umgebung ein neuer Schlüssel, **ohne ssh-agent** (kein `ssh-add`). Der Eintrag `Host <kurzname>` in `.ssh/config` (Schritt 2) bekommt zusätzlich `IdentityAgent none`, `IdentitiesOnly yes`, `AddKeysToAgent no`, `ForwardAgent no`. Dann fragt jede `ssh`- und `scp`-Zeile die Passphrase ab. Prüfen: `ssh-add -l` zeigt den Schlüssel nicht.
   - Stolperstellen unter Windows: Ein Rechtsklick ins Fenster **kopiert** markierten Text, statt einzufügen. Bei `ssh -t` kommt **Strg+V** nicht als Text an, dort nur Rechtsklick ohne Markierung. Passwort-Manager leeren die Zwischenablage nach Sekunden.
2. **Betriebs-Nutzer `flovu`** (noch als root): `useradd -m -s /bin/bash -G sudo,docker flovu` und `install -d -m 700 -o flovu -g flovu /home/flovu/.ssh`. Den öffentlichen Schlüssel ablegen: `Get-Content <schlüssel>.pub | ssh root@<ip> "tr -d '\r' > /home/flovu/.ssh/authorized_keys && chown flovu:flovu /home/flovu/.ssh/authorized_keys && chmod 600 /home/flovu/.ssh/authorized_keys"`. Das sudo-Passwort ohne Abfrage aus der Zwischenablage setzen: Befehl einfügen, Passwort im Passwort-Manager kopieren, dann erst Enter: `"flovu:$(Get-Clipboard)" | ssh root@<ip> "tr -d '\r' | chpasswd"`. Eintrag `Host <kurzname>` mit `HostName`, `User flovu`, `IdentityFile`, `IdentitiesOnly yes` in `$HOME\.ssh\config` (ohne Endung `.txt`). Test: `ssh -t <kurzname> "sudo -v && docker ps"`. Die Gruppe `docker` kommt Root-Rechten gleich, das sudo-Passwort ist also keine zweite Hürde. Das ist bewusst so, weil `flovu` der Nutzer ist, der ausliefert; geschützt wird der Zugang über Schlüssel und Passphrase.
   - **Produktion:** mit eigener Nummer anlegen, `useradd -u 1001 -m -s /bin/bash -G sudo,docker flovu`. Ohne `-u` bekommt `flovu` die uid 1000, dieselbe wie der Nutzer in den Containern; `prepare-server.sh` warnt dann nur. Prüfen: `ssh -t <kurzname> "id flovu"` zeigt `uid=1001`.
3. **root aussperren** — erst nach dem Test aus Schritt 2: `deploy/server/host/sshd-flovu.conf` nach `/etc/ssh/sshd_config.d/10-flovu.conf`, andere eigene Dateien dort entfernen, `sshd -t && systemctl reload ssh`. Danach prüfen: `ssh <kurzname> whoami` geht, `ssh root@<ip>` wird abgewiesen. Sperrt man sich doch aus, hilft die Konsole im Server-Panel des Hosters.
4. **Host einrichten** mit dem Skript. Die Dateien in einen eigenen Ordner legen, nicht nach `/tmp` (dort könnte ein anderer Nutzer sie vor dem Lauf mit root-Rechten austauschen): `ssh <kurzname> "mkdir -p -m 700 ~/prep"`, `scp deploy\server\host\setup-host.sh deploy\server\host\daemon.json deploy\server\host\journald-fluvo.conf deploy\server\host\disk-watch.sh deploy\server\host\flovu-disk-watch.service deploy\server\host\flovu-disk-watch.timer <kurzname>:prep/`, dann `ssh -t <kurzname> "sudo bash ~/prep/setup-host.sh <rechnername>"`; am Ende steht `HOST-FERTIG`. Es bricht ab, wenn eine Auslagerungsdatei (swap) aktiv ist, denn die Wegwerf-Probe der Sicherung hält entschlüsselte Daten im Arbeitsspeicher. Dann zuerst `swapoff -a` und den swap-Eintrag aus `/etc/fstab` entfernen. Das Skript stellt Docker auf journald als Protokolltreiber, begrenzt die Protokolle auf 14 Tage, setzt den Rechnernamen, lässt nach Sicherheits-Updates um 04:00 neu starten, entfernt den root-Schlüssel und schaltet die stündliche Plattenwarnung ein (Schritt 10). Wiederholbar; ein zweiter Lauf startet allerdings Docker neu, laufende Dienste sind kurz weg.
5. **Prüfen, was wartet:** `ssh <kurzname> 'ss -tlnH'` zeigt nur `:22`, solange die Aufstellung nicht läuft. Von außen prüfen, über IPv4 **und** IPv6, nach dem ersten Ausliefern noch einmal (Docker öffnet eigene Ports).
6. **Firewall auf dem Server:** eingehend nur **22** (SSH), **80** und **443** zulassen, mit sudo: `ufw default deny incoming`, `ufw default allow outgoing`, `ufw allow 22/tcp`, `ufw allow 80/tcp`, `ufw allow 443/tcp`, `ufw enable`; `ufw status verbose` zeigt die Regeln für IPv4 und IPv6. Wichtig: Docker umgeht die Regeln von `ufw`/`iptables` für veröffentlichte Ports — deshalb veröffentlicht in der Aufstellung nur der Türsteher Ports, und nur diese drei brauchen eine Freigabe (ADR 0064).
   - **Produktion:** `ufw limit 22/tcp` statt `ufw allow 22/tcp`; `ufw status verbose` zeigt 22 dann als `LIMIT`. Die Bremse sperrt kurz, wenn mehr als etwa sechs Anmeldungen in 30 Sekunden kommen — zwischen den `ssh`- und `scp`-Befehlen warten, vor allem in Schritt 11.
7. **Zugang zur Image-Ablage (ghcr.io):** auf GitHub ein **klassisches** Token nur mit `read:packages` und mit Ablaufdatum (z. B. 90 Tage, Erneuerung im Kalender) anlegen (feingranulare Tokens können keine Pakete), in KeePassXC ablegen. Es liest alle Pakete, die das Konto sehen darf, nicht nur flovu. Auf dem Server anmelden, ohne das Token zu tippen oder anzuzeigen: erst den Befehl in PowerShell einfügen, **dann** das Token in KeePassXC kopieren (KeePassXC hält es aus dem Zwischenablage-Verlauf von Windows heraus und leert die Zwischenablage), dann Enter:
   `$t = Get-Clipboard; if ($t -like 'ghp_*') { $t | ssh <kurzname> "docker login ghcr.io -u sirat111 --password-stdin" } else { 'Kein Token in der Zwischenablage' }; $t = $null`
   Docker legt das Token unverschlüsselt in `~/.docker/config.json` des Betriebs-Nutzers ab; es darf nur lesen.
8. **Schlüsselpaar für die Sicherung (age)** je Umgebung neu (Test und Produktion nie mit demselben Paar, eigener KeePassXC-Eintrag) auf dem eigenen Rechner erzeugen, mit dem Sicherungs-Image aus der Release-Datei (Schritt 2 unter „Ausliefern“): `docker run --rm -v "${env:TEMP}:/out" --entrypoint age-keygen <sicherungs-image> -o /out/flovu-age.txt` (ist das Paket privat, vorher auch auf dem eigenen Rechner `docker login ghcr.io`). Die Datei schreibt `age-keygen` selbst: Mit `>` schriebe Windows PowerShell 5.1 sie als UTF-16, und `age` läse sie beim Zurückspielen nicht. Die Datei in KeePassXC als Anhang an einen Eintrag hängen, den öffentlichen Schlüssel mit `Select-String "public key" $env:TEMP\flovu-age.txt` anzeigen und für Schritt 9 abschreiben bzw. markieren, dann die Datei löschen (`Remove-Item $env:TEMP\flovu-age.txt`). Nicht über die Zwischenablage — Windows merkt sie sich im Verlauf. **Der private Schlüssel kommt nie auf den Server**; ohne ihn lässt sich keine Sicherung lesen. Schlüsselwechsel später: `FLOVU_BACKUP_AGE_RECIPIENT` in `/srv/flovu/secrets/backup.env` von Hand ersetzen und neu ausliefern; `prepare-server.sh` bricht bei einem anderen Schlüssel ab, statt ihn still zu übergehen.
9. **Aufstellung, Ordner und Geheimnisse** mit dem Skript `deploy/server/host/prepare-server.sh`. Die Aufstellung (nur `deploy/server` und die Init-Skripte der Datenbank) entsteht aus dem Commit, den man ausliefert:
   `git archive --format=tar.gz -o $env:TEMP\flovu-deploy.tar.gz <commit> deploy/server docker/postgres/init`
   (außerhalb des Repo-Ordners, damit sie nicht versehentlich eingecheckt wird). Dann `ssh <kurzname> "mkdir -p -m 700 ~/prep"`, `scp $env:TEMP\flovu-deploy.tar.gz deploy\server\host\prepare-server.sh <kurzname>:prep/` und `ssh -t <kurzname> "sudo bash ~/prep/prepare-server.sh <rechnername> <age-öffentlicher-schlüssel> ~/prep/flovu-deploy.tar.gz <betreiber-name>"`; am Ende steht `VORBEREITUNG-FERTIG`, davor Hinweise, was vor dem Echtbetrieb noch fehlt. `<betreiber-name>` ist der eigene Rechnername des Betreiber-Bereichs ([betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md)); auf einem neuen Server Pflicht, auf einem bestehenden nur nötig, solange er in `server.env` fehlt. Fehlt er an beiden Stellen, bricht das Skript ab, bevor es etwas ändert. Das Skript legt unter `/srv/flovu` an: `app` (die Aufstellung), `secrets` (fünf Geheimnisdateien mit frisch erzeugten Passwörtern, Rechte 600, Eigentümer `flovu`), `state` (Zustand des Deploy-Befehls), `releases` (Release-Dateien), `acme` (Zertifikate des Türstehers, gehört dessen Nutzer 65532) und `server.env` mit `FLOVU_PUBLIC_HOST`, `FLOVU_OPERATOR_HOST`, `FLOVU_SECRETS_DIR` und `FLOVU_ACME_DIR`. Es gibt kein Passwort und keinen Schlüssel aus. **Wiederholbar** für eine neue Aufstellung: Es prüft das Archiv (nur diese beiden Ordner, nur Dateien und Ordner, alle Pflichtdateien da), wartet auf keinen laufenden Deploy (gleiche Sperre) und ersetzt nur `app`; vorhandene Geheimnisse und `server.env` bleiben, wie sie sind, und müssen zu Rechnername und age-Schlüssel passen. Ist nur ein Teil der Geheimnisdateien da, bricht es ab, statt neue Passwörter zu erzeugen, die nicht mehr zur Datenbank passen. Aus `server.env` zeigt es nur die Namen. Die Sicherung legt zunächst nur auf dem Server ab (`local-only`); den zweiten Speicherort richtet Schritt 11 ein. Hinweis: Die Passwörter sind später in `docker inspect` sichtbar — der Schutz ist allein der Zugang zum Server. Welche Werte über die Dateien übereinstimmen müssen, steht in `deploy/server/secrets.example/`.
10. **Plattenwarnung:** Der Timer aus Schritt 4 startet stündlich `/usr/local/bin/flovu-disk-watch` als `flovu`. Das Skript liest die Belegung von Blöcken und Inodes aller echten Dateisysteme (ohne tmpfs, overlay, squashfs u. Ä.) und meldet beim Wächter: unter der Schwelle (Vorgabe 85 %) „gut“, ab der Schwelle „Fehler“; ist `df` nicht lesbar oder hängt es, ebenfalls „Fehler“. Bleibt die Meldung aus, alarmiert der Wächter selbst. Die Meldung trägt nur die höchste Belegung, ob Blöcke oder Inodes, und die Schwelle (ADR 0060).
    - Beim Wächter (Healthchecks) eine **eigene Prüfung** je Umgebung anlegen: Zeitraum 1 Stunde, Nachfrist 1 Stunde, Benachrichtigung wie bei der Sicherung.
    - Adressen ablegen, ohne sie anzuzeigen: Befehl in PowerShell einfügen, **dann** die Ping-Adresse der Prüfung kopieren, dann Enter. Die Fehler-Adresse ist dieselbe mit `/fail`; die beiden nicht vertauschen, sonst meldet eine volle Platte „gut“:
      `$u = "$(Get-Clipboard)".Trim(); if ($u -like 'https://*') { "FLOVU_DISK_WATCH_URL=$u", "FLOVU_DISK_WATCH_FAIL_URL=$u/fail" | ssh <kurzname> "umask 077; tr -d '\r' > /srv/flovu/secrets/disk-watch.env" } else { 'Keine https-Adresse in der Zwischenablage' }; $u = $null`
      Die Datei gehört dann `flovu` mit Rechten 600. Schwelle wahlweise mit einer Zeile `FLOVU_DISK_WATCH_MAX_PERCENT=<1–99>` (`deploy/server/secrets.example/disk-watch.env`).
    - Prüfen: `ssh <kurzname> "systemctl list-timers flovu-disk-watch.timer"` zeigt den nächsten Lauf; `ssh <kurzname> /usr/local/bin/flovu-disk-watch` meldet sofort und zeigt „Platte in Ordnung …“; `ssh -t <kurzname> "sudo journalctl -u flovu-disk-watch.service -n 20 --no-pager"` zeigt die Läufe des Timers. Ohne Datei steht dort stündlich `PLATTENWARNUNG ABBRUCH …`.
    - Probe mit kurz abgesenkter Schwelle (die letzte Zeile gilt): `ssh <kurzname> "echo FLOVU_DISK_WATCH_MAX_PERCENT=1 >> /srv/flovu/secrets/disk-watch.env && /usr/local/bin/flovu-disk-watch"` zeigt `PLATTENWARNUNG …`, der Wächter meldet die Prüfung als ausgefallen. Danach zurück: `ssh <kurzname> "sed -i '/^FLOVU_DISK_WATCH_MAX_PERCENT=1/d' /srv/flovu/secrets/disk-watch.env && /usr/local/bin/flovu-disk-watch"` — wieder „Platte in Ordnung“, die Prüfung wird wieder gut.
11. **Zweiter Ort und Wächter (`backup.env`, `app.env`)** mit `deploy/server/host/set-secret.sh`. Es setzt `NAME=Wert` in `/srv/flovu/secrets/<app|backup>.env`, ersetzt eine vorhandene Zeile gleichen Namens und gibt nur `NAME gesetzt (<n> Zeichen)` aus. Nur für diese beiden Dateien; `disk-watch.env` entsteht wie in Schritt 10. **Am Server noch nicht geprobt:** den Ablauf zuerst einmal mit einem harmlosen Wert proben — einen Probe-Eintrag in KeePassXC mit dem Passwort `local-only` anlegen und damit wie unten `FLOVU_BACKUP_STORAGE` setzen; erwartet `FLOVU_BACKUP_STORAGE gesetzt (10 Zeichen)`.
    - Auf den Server bringen wie die anderen Host-Skripte: `scp deploy\server\host\set-secret.sh <kurzname>:`, dann `ssh <kurzname> "chmod 700 ~/set-secret.sh"` (das Ausführrecht kommt von Windows aus nicht sicher mit).
    - Regeln: als Betriebs-Nutzer, **nie mit `sudo`** (das Skript bricht ab, die Datei gehörte sonst root). Aufrufe nacheinander, nie gleichzeitig (eine Sperre lässt nur einen Lauf zu). Genau eine Zeile auf stdin, nur die Zeichen `A–Z a–z 0–9 . _ ~ : / ? & = % + @ , -` — Docker Compose deutet `$` und Anführungszeichen in der Datei um. BOM und Windows-Zeilenende werden entfernt. Leerer Wert, eine zweite Zeile, ein anderes Zeichen oder ein anderer Name als unten genannt: Abbruch, nichts geschrieben, der Wert wird nicht gezeigt. Die Passwörter und `FLOVU_BACKUP_AGE_RECIPIENT` aus Schritt 9 setzt es nie. Nach einem Abbruch liegengebliebene `*.env.XXXXXX` in `/srv/flovu/secrets` löschen (`ssh <kurzname> "ls -a /srv/flovu/secrets"` zeigt nur Namen).
    - Aufruf: `<wert> | ssh <kurzname> "~/set-secret.sh <app|backup> FLOVU_NAME"`. Nicht geheime Werte als Text: `'s3' | ssh <kurzname> "~/set-secret.sh backup FLOVU_BACKUP_STORAGE"`. Geheime Werte aus KeePassXC, nie über die Zwischenablage oder einen Chat, in zwei Schritten wie in Schritt 7 — ohne ssh-agent fragten sonst `keepassxc-cli` und `ssh` gleichzeitig in derselben Konsole nach Hauptpasswort und Passphrase:
      `$v = & "C:\Program Files\KeePassXC\keepassxc-cli.exe" show -a Password <datenbank.kdbx> "<Eintrag>"; $v | ssh <kurzname> "~/set-secret.sh backup FLOVU_BACKUP_S3_SECRET_ACCESS_KEY"; $v = $null`
      Erst fragt KeePassXC das Hauptpasswort, dann `ssh` die Passphrase. Den Zugangsschlüssel ebenso mit `-a UserName`; Ping-Adressen vorher je Prüfung in einen Eintrag legen und mit `-a URL` lesen. Jede Zeile ist eine Anmeldung (Bremse aus Schritt 6). Nach einem Abbruch mit Strg+C läuft `$v = $null` nicht: `Remove-Variable v` oder das Fenster schließen. Nur Werte aus ASCII-Zeichen; die gemeldete Länge mit dem Eintrag vergleichen.
    - `backup.env` (Regeln je Feld: `apps/backup/src/config.ts`): `FLOVU_BACKUP_S3_ENDPOINT`, `FLOVU_BACKUP_S3_REGION`, `FLOVU_BACKUP_S3_BUCKET` (Speicher der Umgebung, in der Produktion `flovu-backup-prod`), wahlweise `FLOVU_BACKUP_S3_PREFIX`, dazu `FLOVU_BACKUP_S3_ACCESS_KEY_ID` und `FLOVU_BACKUP_S3_SECRET_ACCESS_KEY` (der Anlegen-Zugang des Servers, nie der Lese-Zugang); Lebenszeichen der Sicherung `FLOVU_BACKUP_HEARTBEAT_URL` und `FLOVU_BACKUP_HEARTBEAT_FAIL_URL`; Wächter des Löschregisters `FLOVU_BACKUP_REGISTER_HEARTBEAT_URL` und `FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL` — **ohne diese beiden startet `backup serve` bei `s3` nicht**. Je Paar die Ping-Adresse ohne und mit `/fail`. Zuletzt `FLOVU_BACKUP_STORAGE=s3` (ersetzt `local-only`). `FLOVU_BACKUP_REGISTER_ALARM_MINUTES` setzt das Skript nicht; falls nötig, von Hand in der Datei.
    - `app.env` (Meldeweg, ADR 0060): `FLOVU_ERROR_REPORT_MODE=watcher`, `FLOVU_ERROR_REPORT_URL` (Ping-Adresse mit `/fail`), `FLOVU_ERROR_REPORT_RESET_URL` (ohne `/fail`), wahlweise `FLOVU_ERROR_REPORT_CONTENT` (`technical` oder `status_only`).
    - Prüfen ohne Werte: `ssh <kurzname> "cut -d= -f1 /srv/flovu/secrets/backup.env /srv/flovu/secrets/app.env"` zeigt nur die Namen. Die Dienste lesen die Dateien nur beim Erstellen: Gesetzt vor dem ersten Ausliefern, gelten sie gleich; später erst nach `… up -d --force-recreate backup app` (wie unter „Ausliefern“, Schritt 3).

`FLOVU_PUBLIC_HOST` ist im Betrieb hinter dem Türsteher **Pflicht**: Türsteher und Programm antworten nur auf diesen Namen, Anfragen mit fremdem Host weist das Programm mit **421** ab.

#### Umbau und Betreiber-Befehle auf dem Server

Datenbank-Umbauten (Migrationen) und die Betreiber-Skripte laufen in einem **kurzlebigen Betreiber-Container** (`ops`), nie dauerhaft. Der Umbau:

```bash
docker compose run --rm ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/migrate.ts
```

Die übrigen Betreiber-Befehle (`create-tenant`, `onboard`, `register-printer`, `requeue-dispatch`, `streets-import`) laufen ebenso über `docker compose run --rm ops …` (kommt die Eingabe per Leitung, mit `-T`; `onboard` siehe oben). Seine Ausgabe, auch Einladungs-Links und Drucker-Schlüssel, sieht nur der Aufrufer, nie das Protokoll des Servers (`logging: driver: none`, ADR 0064). Die Kennung `FLOVU_OPS_CONTEXT=server-container` muss gesetzt sein (steht in `compose.yml`), sonst lehnt die Schranke den Datenbank-Rechner `db` ab.

> **Der Server startet nur, wenn alle Migrationen gelaufen sind.** Fehlt eine, bricht das Programm ab und Docker versucht es erneut. Nach einem Update deshalb erst den Umbau fahren; lokal heißt das wie bisher: nach einem `git pull` `pnpm db:migrate`.

**Probe-Meldung an den Wächter** (ADR 0060): läuft im laufenden Server-Container (`exec app`, nicht `ops`), weil nur er die Meldeweg-Einstellungen aus `app.env` hat. Angemeldet per `ssh -t <kurzname>`:
`docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env exec app node --import ./apps/api/demo/enable-ts.mjs apps/api/src/watcher-probe.ts`
Eine Zeile sagt das Ergebnis, die Melde-Adresse steht in keiner Ausgabe:

| Exit | Zeile beginnt mit | Bedeutung |
|---|---|---|
| 0 | `Probe angenommen und Waechter wieder scharf gestellt` | Probe und Erfolgs-Ping bestätigt. |
| 0 | `Probe angenommen, keine Reset-Adresse` | Probe bestätigt; der Wächter bleibt gestört, bis ihn jemand wieder scharf stellt. |
| 1 | `Probe angenommen, scharf stellen gescheitert` | Probe bestätigt, Erfolgs-Ping nicht; weitere Meldungen kämen still an. |
| 1 | `Probe nicht angenommen` | Ablehnung, Umleitung, Zeitlimit oder nicht erreichbar; kein Erfolgs-Ping. |
| 1 | `Probe abgebrochen: unerwarteter Fehler` | Fehler im Programm; nichts über den Wächter gesagt. |
| 2 | `Kein Meldeweg eingerichtet` | Modus Protokoll, nichts gesendet. |
| 3 | `Meldeweg-Einstellungen ungueltig` | Nennt nur die Feldnamen aus `app.env`, nichts gesendet. |

Beim Wächter kommt eine Nachricht `probe` an (bei `status_only` nur Status `probe` und Zeit). Sie geht an dieselbe Adresse wie echte Fehler und löst dort einen echten Alarm aus.

**Wieder scharf stellen:** Der Wächter benachrichtigt nur beim Wechsel auf „gestört“; weitere Meldungen kommen still an, bis die Prüfung einen Erfolgs-Ping bekommt. Ist `FLOVU_ERROR_REPORT_RESET_URL` gesetzt (die Ping-Adresse **ohne** `/fail`, ebenfalls ein Geheimnis), schickt das Programm nach jeder angenommenen Meldung und nach der Probe selbst einen leeren Erfolgs-Ping dorthin — nie vorher, nie nach einer abgelehnten Meldung, ohne Wiederholung. Scheitert er, steht `error_report_reset_failed` im Protokoll (ohne Adresse), bei jedem weiteren gescheiterten Versuch erneut, und der nächste Takt erinnert einmal mit `error_report_watcher_not_armed`. Ohne Reset-Adresse warnt der Start mit `error_report_reset_url_missing`; dann nach einem Alarm von Hand pingen. Melde- und Reset-Adresse müssen auf `hc-ping.com` liegen (`https`, ohne Port, Name exakt); `FLOVU_ERROR_REPORT_HOSTS` ersetzt die Liste nur für Tests und Attrappen. Startet das Programm hinter dem Türsteher im Modus „nur Protokoll“, schreibt es beim Start die Warnzeile `error_report_log_only_behind_proxy`. Die Türsteher-Warnungen `proxy.rejected_socket` und `proxy.unreadable_sender` gehen gedrosselt (höchstens eine je Minute und Art) auch als `server.proxy_rejected_socket` und `server.proxy_unreadable_sender` an den Wächter, ohne Adresse.

#### Vor dem Einspielen dieser Fassung auf einen bereits laufenden Server

Gilt einmal für einen Server, der vor der Betreiber-Rolle `fluvo_operator` ([ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md)) eingerichtet wurde. Ein neuer Server bekommt alles über `prepare-server.sh` und den ersten Start. Angemeldet per `ssh -t <kurzname>` als Betriebs-Nutzer, nie mit `sudo`:

1. **Neue Aufstellung auf den Server bringen** wie unten unter „Ausliefern“, Schritt 3 (`compose.yml`, `deploy.sh`, `lib.sh`, `postgres/pg_hba.conf`, `docker/postgres/init/40-fluvo-operator-role.sh`), mit dem Betreiber-Namen als viertem Argument von `prepare-server.sh`: Ohne `FLOVU_OPERATOR_HOST` in `server.env` scheitert schon der `docker compose`-Aufruf in Schritt 3.
2. **Ein neues Passwort nur in `db.env`** erzeugen, ohne es anzuzeigen, und als eigene Zeile anhängen (fehlt der Datei der letzte Zeilenumbruch, kommt er zuerst). Besitzer und Rechte 600 bleiben. `backup-probe.env` bekommt keins: Die Probe legt die Rolle ohne Anmeldung an.

   ```bash
   f=/srv/flovu/secrets/db.env; grep -q '^FLOVU_OPERATOR_PASSWORD=' "$f" || { [ -z "$(tail -c1 "$f")" ] || echo >> "$f"; printf 'FLOVU_OPERATOR_PASSWORD=%s\n' "$(openssl rand -hex 32)" >> "$f"; }
   cut -d= -f1 /srv/flovu/secrets/db.env; ls -l /srv/flovu/secrets/db.env
   ```

   Erwartet: `FLOVU_OPERATOR_PASSWORD` steht genau einmal da, die Datei gehört `flovu` mit `-rw-------`.
3. **Rolle einmal in der laufenden Datenbank anlegen.** Aus `db.env` wird nur diese eine Variable gelesen, nie die ganze Datei geladen; `-e` ohne Wert reicht sie durch. Aufruf aus dem Kopf von Skript 40, im Ordner `/srv/flovu/app` und mit denselben Angaben `-f … --env-file …` wie `deploy.sh`:

   ```bash
   cd /srv/flovu/app
   ( export FLOVU_OPERATOR_PASSWORD="$(sed -n 's/^FLOVU_OPERATOR_PASSWORD=//p' /srv/flovu/secrets/db.env)"
     docker compose -f deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env exec -T -e FLOVU_OPERATOR_PASSWORD db bash -s < docker/postgres/init/40-fluvo-operator-role.sh )
   ```

   Wiederholbar: legt die Rolle an oder setzt sie neu und entzieht Mitgliedschaften.
4. **Eigenschaften kontrollieren:**
   `docker compose -f deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env exec -T db psql -U postgres -d postgres -Atc "select rolcanlogin, rolsuper, rolbypassrls, rolreplication, rolcreaterole, rolcreatedb, rolinherit, rolconnlimit, (select count(*) from pg_auth_members m where m.member = r.oid or m.roleid = r.oid) from pg_roles r where rolname = 'fluvo_operator'"`
   Erwartet: `t|f|f|f|f|f|f|3|0`. Sonst anhalten.
5. **Dann wie üblich ausliefern** (unten, Schritt 4). Vor der ersten Migration prüft der Umbau die Rolle; bei einem Befund ist nichts angewandt, `deploy.log` nennt `migrations=0`, die laufende Fassung bleibt. Jede Abbruchzeile endet mit dem, was hilft:
   - „… fehlt in der Datenbank“ oder „… Rollen-Skript unter docker/postgres/init/ erneut ausführen.“ (Eigenschaften, Mitgliedschaften): Schritt 3 wiederholen.
   - „… Das von Hand entziehen.“ (Eigentum, Rechte auf Objekte, Schema oder Datenbank, Standardrechte): Das Rollen-Skript hilft nicht; die genannten Rechte von Hand entziehen.

Hinweise: Der Datenbank-Container muss vor dem Ausliefern neu erstellt werden (`up -d --force-recreate db`, kurzer Neustart), sonst bricht `deploy.sh` ab, weil seine `pg_hba.conf` nicht die ausgelieferte ist. `pg_hba.conf` lässt `fluvo_operator` nur aus dem Netz des Programms und nur auf die Datenbank `fluvo` zu; anmelden tut sich mit ihr nur der Betreiber-Bereich im Programm-Container.

#### Betreiber-Bereich einspielen (eigene Adresse)

Ab dieser Fassung verlangt `compose.yml` `FLOVU_OPERATOR_HOST` in `server.env`, und das Programm startet nur mit `FLOVU_OPERATOR_PASSWORD` und `FLOVU_OPERATOR_TOTP_KEY` in `app.env` ([ADR 0071](decisions/0071-betreiber-zugang.md)). Reihenfolge, Befehle und Prüfungen: [betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md). Kurz:

1. A/AAAA-Eintrag für den Betreiber-Namen setzen und abwarten.
2. `FLOVU_OPERATOR_HOST` in `server.env`; Rolle `fluvo_operator` vorhanden (Abschnitt oben); Rollen-Passwort aus `db.env` und frischer Schlüssel in `app.env`, Schlüssel zusätzlich in KeePassXC.
3. Aufstellung neu erzeugen, `prepare-server.sh`; `up -d --force-recreate db proxy` (liest `pg_hba.conf` und die neuen Wege); ausliefern.
4. Von außen: Betreiber-Name `200` mit gültigem Zertifikat; `/api/operator…` unter dem Restaurant-Namen `403`; `/api/health` unverändert.
5. Konto anlegen, anmelden, abmelden, Speicher messen, Protokoll ohne Schlüssel.

Was ohne Schritt 2 geschieht:

- `prepare-server.sh` bricht ohne `FLOVU_OPERATOR_HOST` (in `server.env` oder als viertes Argument) ab, bevor es die Aufstellung tauscht, und meldet nicht `VORBEREITUNG-FERTIG`. Fehlen Passwort oder Schlüssel in `app.env`, nennt ein `HINWEIS` nur den Feldnamen.
- `deploy.sh` prüft vor dem Holen der Images, vor Sicherung und Umbau: die Compose-Konfiguration (`config -q`; genannt werden nur fehlende Einstellungen, nie die übrige Ausgabe von Compose), `FLOVU_OPERATOR_HOST` als eigener Rechnername, `FLOVU_OPERATOR_PASSWORD` und `FLOVU_OPERATOR_TOTP_KEY` je genau einmal und in der erzeugten Form in `app.env`, das Passwort gleich dem in `db.env`, und dass die `pg_hba.conf` im laufenden Datenbank-Container die ausgelieferte ist. Bei einem Befund: `Abbruch:` mit Feld- bzw. Dateinamen, nie mit Werten; nichts geholt, gesichert oder umgebaut, die laufende Fassung bleibt.
- `rollback.sh` prüft nur die Compose-Konfiguration und nennt eine fehlende Einstellung, statt die vorige Fassung für krank zu halten; Passwort und Schlüssel verlangt es nicht.
- Von Hand gestartete `$dc …`-Befehle (Protokolle, Notfall) scheitern ohne den Namen mit `required variable FLOVU_OPERATOR_HOST is missing a value`: Name in `server.env` eintragen.
- Beim Start schreibt das Programm einmal `server.operator_db_reachable` bzw. `server.operator_db_unreachable` mit SQLSTATE ins Protokoll; ein Fehlschlag hält die Restaurants nicht auf ([betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md), Schritt 3.4).

#### Ausliefern und zurückrollen

Eine neue Fassung spielt ein Bash-Skript auf dem Server auf (nur Docker mit Compose, kein Node):

```bash
deploy/server/deploy.sh <release-datei>
deploy/server/rollback.sh
```

**So geht es auf dem Server** (Produktion: Kurzname `flovu-prod`, Adresse `app.flovu.de`; Ordner aus `prepare-server.sh`, Befehle in PowerShell auf dem eigenen Rechner):

1. **Commit wählen:** einen Commit auf `main`, dessen Lauf „Image“ grün ist.
2. **Release-Datei anlegen** mit den drei Digests aus diesem Lauf — aus der Zusammenfassung des Laufs auf GitHub oder aus seinem Protokoll:
   `gh run view <lauf-id> --log | Select-String -Pattern 'ghcr\.io/[a-z0-9/._-]+@sha256:[0-9a-f]{64}' -AllMatches | % { $_.Matches.Value } | Sort-Object -Unique`
   Daraus eine Datei `$env:TEMP\<commit>.env` mit den drei Zeilen `FLOVU_APP_IMAGE=…`, `FLOVU_OPS_IMAGE=…`, `FLOVU_BACKUP_IMAGE=…` machen und kopieren: `scp $env:TEMP\<commit>.env <kurzname>:/srv/flovu/releases/`.
3. **Ändert sich `deploy/server`** (z. B. `compose.yml`), zuerst die Aufstellung neu erzeugen und `prepare-server.sh` noch einmal laufen lassen (Schritt 9 oben); Geheimnisse und `server.env` bleiben. Geänderte Dateien unter `proxy/` oder `postgres/` liest ein laufender Dienst erst beim Neuerstellen: danach `docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env up -d --force-recreate proxy` (bzw. `db`, kurze Unterbrechung, nur im Wartungsfenster). Ändert sich ein Netz in `compose.yml`, baut Docker es beim Ausliefern neu auf und schließt den Türsteher ohne seine feste Adresse wieder an: Die App weist dann jede Anfrage mit 403 ab, und `deploy.sh` meldet beide Fassungen als nicht gesund. Dann denselben Befehl mit `--force-recreate proxy` ausführen, mit `docker network inspect fluvo_edge` prüfen, dass der Türsteher auf `10.157.1.2` steht, und noch einmal ausliefern ([AP-186](arbeitspakete/AP-186-auslieferung-netz-aenderung.md)). Grenze: Es gibt nur eine Aufstellung; ein Zurückrollen startet die vorige Fassung mit der neuen `compose.yml`.
4. **Ausliefern:**
   `ssh <kurzname> "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env /srv/flovu/app/deploy/server/deploy.sh /srv/flovu/releases/<commit>.env"`
   **Zurückrollen** ebenso mit `…/deploy/server/rollback.sh` ohne Release-Datei. Wer per `ssh -t <kurzname>` angemeldet arbeitet, kann die beiden Einstellungen einmal in `~/.profile` von `flovu` eintragen (`export FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state` und `export FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env`); ein einzelner Befehl per `ssh <kurzname> "…"` liest `~/.profile` nicht und braucht sie weiter vorn dran.
5. **Restaurant ohne Kunden-Ordner anlegen** (Ausnahme; der Regelweg ist `onboard`, oben „Auf dem Server einspielen“; Bedeutung der Angaben wie bei `pnpm tenant:create` oben), angemeldet per `ssh -t <kurzname>`:
   `docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env run --rm ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/create-tenant.ts --name "<Name>" --timezone Europe/Berlin --cutoff 04:00 --invite`
   > **Die Zeile mit dem Einladungs-Link nie in eine Agenten-Sitzung (Jarvis, Claude) einfügen.** Der Link ist ein Zugang zum Restaurant; alles in einer Agenten-Sitzung geht an den KI-Anbieter.
   >
   > **Den Link gleich einlösen.** Er erscheint nur in deinem Terminal, nicht im Protokoll des Servers. Ein eingelöster Link gilt nicht mehr; ein nicht eingelöster bis zu 7 Tage.
6. **Kurz von außen prüfen** (vom eigenen Rechner, `curl.exe` gibt es in Windows):
   - Lebenszeichen: `curl.exe -4 https://<rechnername>/api/health` und dasselbe mit `-6` — beide `{"ok":true}`.
   - Zertifikat: `curl.exe -vI https://<rechnername>/ 2>&1 | Select-String "issuer|expire"` — ausgestellt von Let's Encrypt, nicht abgelaufen.
   - Umleitung: `curl.exe -sI http://<rechnername>/` zeigt eine Umleitung auf `https://`; `curl.exe -sI http://<rechnername>/api/health` wird nicht beantwortet bzw. umgeleitet, nie mit Daten.
   - Ports: nur 22, 80, 443 offen, über IPv4 und IPv6 (z. B. `Test-NetConnection <rechnername> -Port 5432` schlägt fehl). Auf dem Server zeigt `sudo nft list ruleset | grep -E 'dnat|dport'`, welche Ports Docker weiterleitet — nur 80 und 443 zum Türsteher.
   - Neustart: `ssh <kurzname> "sudo reboot"`, danach zeigt `ssh <kurzname> "docker ps"` alle Dienste wieder `healthy` und das Lebenszeichen antwortet.

`deploy.sh` geht der Reihe nach vor und bricht bei jedem Fehler ab; bis zum Start läuft die bisherige Fassung unberührt weiter: Vorprüfung → Images nach Digest holen → **sichern** → **umbauen** (Migrationen) → **starten** → **Lebenszeichen durch den Türsteher** (`/api/health` im Türsteher-Container unter dem echten Rechnernamen, nicht über Loopback). Wird die neue Fassung nicht gesund oder bleibt das Lebenszeichen aus, startet das Skript die **vorige Fassung** wieder (beim ersten Deployment hält es die neuen Dienste an). Erst bei Erfolg wird die neue Fassung `release.env`. `rollback.sh` startet ohne Argumente die vorige Fassung und tauscht danach `release.env`/`release.previous.env`.

**Pflicht-Einstellungen** (keine Geheimnisse): `FLOVU_DEPLOY_STATE_DIR` (Zustandsordner, nur dem Betriebs-Nutzer gehörend), `FLOVU_DEPLOY_ENV_FILE` (Server-Umgebungsdatei für Compose; enthält u. a. `FLOVU_PUBLIC_HOST`). Optional `FLOVU_DEPLOY_WAIT_SECONDS` (Frist für Start und Lebenszeichen, Vorgabe 180).

**Release-Datei:** genau drei Zeilen `FLOVU_APP_IMAGE`, `FLOVU_OPS_IMAGE`, `FLOVU_BACKUP_IMAGE`, je `<repo>@sha256:<digest>` (Digests wie in Schritt 2 oben). Die Datei wird nur Zeile für Zeile geprüft, nie als Skript ausgeführt.

**Zustandsordner:** `release.env` (läuft), `release.previous.env` (davor), `deploy.log` (eine Zeile je Lauf: Zeit, Ergebnis, Digests, Zahl der Migrationen). Eine Sperre (`flock`) lässt immer nur einen Lauf zu. **Vorab geprüft** werden alte Einstellungsnamen (ADR 0063) in Shell und Umgebungsdatei sowie, dass keine Auslagerungsdatei (swap) aktiv ist (die Sicherungs-Probe hält entschlüsselte Daten im Arbeitsspeicher). Den Swap-Zustand liest das Skript aus `/proc/swaps`, nicht mit `swapon` — das läge in `/usr/sbin`, das ein Betriebs-Nutzer per ssh nicht im Suchpfad hat; ist die Liste nicht lesbar, bricht es ab.

**Sichern und Umbau zählen nur mit Erfolgsmeldung:** Die Sicherung muss `run_succeeded` melden; nur beim ersten Deployment (noch keine `release.env`) genügt `run_skipped_empty` — die Datenbank hat dann noch keinen Umbau, es gibt nichts zu sichern. Meldet die Sicherung später „leer", bricht `deploy.sh` ab. Der Umbau muss mit „Umbau fertig: N …" enden; fehlt die Zeile, startet keine neue Fassung, und `deploy.log` vermerkt `migrations=unbekannt`.

**Grenze beim Zurückrollen:** „zurück" startet nur die vorige Programmfassung. Die **Datenbank wird nie automatisch zurückgespielt**; sie bleibt umgebaut, und die vorige Fassung muss damit laufen — deshalb bauen Migrationen nur hinzu (ADR 0064). Wurden seit der vorigen Fassung Migrationen angewandt, warnt das Skript mit ihrer Zahl; ist die Zahl eines Laufs unbekannt, warnt es, dass die Datenbank umgebaut sein könnte.

**Eine Sicherung öffnen (Ernstfall, ADR 0062):** `docker compose … run --rm --no-deps -T backup decrypt <name>` öffnet die Sicherung `<name>` aus dem Sicherungsordner und schreibt den Klartext nur nach stdout, zum direkten Weiterleiten in `docker compose … exec -T db pg_restore …` (ganze Reihenfolge auf einem neuen Server: [betrieb-ernstfall.md](betrieb-ernstfall.md)). Geöffnet wird nur eine Sicherung, die frisch vom zweiten Ort (OVH) geholt und gegen deren Prüfsumme abgeglichen wurde (`fetch`, nächster Absatz). Der private age-Schlüssel kommt **nur über stdin**, ohne Zwischenablage direkt aus dem Anhang in KeePassXC, vom eigenen Rechner aus PowerShell:
`& "C:\Program Files\KeePassXC\keepassxc-cli.exe" attachment-export --stdout <datenbank.kdbx> "<Eintrag>" <anhang> | ssh <kurzname> "set -o pipefail; docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env run --rm --no-deps -T backup decrypt <name> | docker compose … exec -T db pg_restore -U postgres -d fluvo --single-transaction --exit-on-error"`. `--no-deps`: sonst startet Compose über `depends_on` auch die Probe und wartet, bis sie gesund ist — Öffnen braucht weder Probe noch Datenbank. **Abzüge ab Migration 0055 brauchen die Rolle `fluvo_operator` im Ziel**, sonst bricht das Rückspielen ab: Rolle vorher anlegen (neue Datenbank: Einrichtungs-Skripte beim ersten Start; bestehende: „Vor dem Einspielen dieser Fassung …“, Schritt 3).
KeePassXC fragt dabei das Hauptpasswort im Terminal ab; Windows-Zeilenenden stören `decrypt` nicht. Der Schlüssel steht so nie in einem Argument, in einer Umgebung, einer Datei oder im Protokoll, der Klartext nie auf der Platte. Ohne `-T` (Terminal an stdout) lehnt `decrypt` ab. **Vor dem Start von flovu den Exit-Code prüfen:** Mit `pipefail` ist er nur 0, wenn `decrypt` und `pg_restore` beide gelungen sind; mit `--single-transaction --exit-on-error` bleibt bei einem Fehler nichts halb zurückgespielt. Meldungen von `decrypt` gehen als eine JSON-Zeile nach stderr: `decrypt_succeeded`, sonst `decrypt_failed` mit Grund (`name_invalid` — nur ein Sicherungsname, kein Pfad —, `not_found`, `key_missing`, `key_invalid`, `key_unreadable`, `age_failed`, `output_failed`, `stdout_is_terminal`, `aborted`). Was age selbst meldet, wird nicht weitergegeben. Reagiert age nach einem Abbruch nicht binnen 5 Sekunden, wird es hart beendet.

**Eine Sicherung vom zweiten Ort holen (Ernstfall, vor `decrypt`):** `docker compose … run --rm -T backup fetch --latest` holt die neueste Sicherung von OVH in den Sicherungsordner, `fetch <name>` eine bestimmte. Neueste heißt: jüngster Zeitpunkt im Namen; was dort sonst liegt, zählt nicht. Die Datei entsteht als `<name>.partial` (nur für den Eigentümer lesbar), dabei wird ihre SHA-256 gebildet; erst wenn sie mit der Prüfsumme übereinstimmt, die OVH beim Anlegen geprüft hat, bekommt sie ihren Namen. Liegt die Sicherung schon im Ordner, wird nichts überschrieben. stdout trägt nur den Namen der geholten Sicherung — den gibt man danach `decrypt`. Der Zugang des Servers (`backup.env`) darf nur anlegen und wird für `fetch` nie benutzt; der Ort (Endpunkt, Region, Speicher, Präfix) kommt aus der Umgebung des Containers.
**Lese-Zugang anlegen (einmal, bei OVH):** im Object Storage einen eigenen Nutzer nur für das Rückspielen anlegen, ihm die Richtlinie `deploy/server/backup/ovh-backup-restore-user-policy.json` per JSON-Import zuordnen (nur lesen und auflisten, Anlegen, Löschen und jede Änderung an Versionen, Sperre, Ablaufregeln und Speicher ausdrücklich verboten — für den Eigentümer greift bei OVH kein stilles Verbot) und S3-Zugangsdaten erzeugen. Zugangsschlüssel als Benutzername, Geheimnis als Passwort **nur in KeePassXC** ablegen. Der Zugang liegt nie auf einem Server, auch nicht in `backup.env`. Die Richtlinien (auch `ovh-backup-user-policy.json` des Servers) verbieten jede Aktion aus dem Katalog von OVH, die nicht ausdrücklich erlaubt ist; nennt OVH beim Import eine Aktion als ungültig oder kommt eine neue hinzu, Katalog in der Prüfregel `tools/server-check/storage-policy-check.mjs` und beide Richtlinien anpassen; nach jeder Änderung die Richtlinie bei OVH neu importieren.
**Zugang hereinreichen:** nur über stdin, zwei Zeilen — Zugangsschlüssel, dann Geheimnis —, ohne Zwischenablage aus KeePassXC, vom eigenen Rechner aus PowerShell. Ohne ssh-agent in zwei Schritten wie in Schritt 7 („Einmalig auf einem neuen Server“), sonst fragen `keepassxc-cli` und `ssh` gleichzeitig in derselben Konsole (**am Server noch nicht geprobt**; einmal mit einem harmlosen Eintrag proben, erwartet dann `credentials_rejected`):
`$v = & "C:\Program Files\KeePassXC\keepassxc-cli.exe" show -a UserName -a Password <datenbank.kdbx> "<Eintrag>"; $v | ssh <kurzname> "docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env run --rm -T backup fetch --latest"; $v = $null`.
Der Zugang steht so nur kurz in einer Variablen der eigenen PowerShell, nie in einem Argument, in einer Umgebung oder Datei des Servers oder im Protokoll, und ist nach dem Lauf weg. BOM und Windows-Zeilenenden stören nicht. Meldungen gehen als eine JSON-Zeile nach stderr: `fetch_succeeded` mit Name und Größe, sonst `fetch_failed` mit Grund — `name_invalid` (nur `--latest` oder ein Sicherungsname), `exists`, `credentials_missing`, `credentials_invalid` (nicht genau zwei Zeilen), `credentials_unreadable`, `credentials_rejected` (Zugang falsch; Reihenfolge Benutzername/Passwort prüfen), `denied` (Richtlinie fehlt), `unreachable`, `not_found`, `none_available`, `checksum_missing` (OVH nennt keine Prüfsumme: lieber kein Rückspielen), `checksum_mismatch`, `size_missing` (OVH nennt keine Länge), `size_mismatch` (Datei auf der Platte anders lang, als OVH nennt), `write_failed`, `output_failed` (Name kam nicht auf stdout an; die geprüfte Datei liegt dann unter dem gemeldeten Namen im Ordner), `aborted`, `timed_out` (nach 2 Stunden), `unknown`. Ein Verbindungsaufbau gibt nach 10 Sekunden auf, eine stille Leitung — auch mitten im Herunterladen — nach 60 Sekunden (`stalled`: erreichbar, aber stumm; `unreachable` heißt keine Verbindung). Liefert OVH mehr als die genannte Länge, bricht `fetch` sofort mit `size_mismatch` ab. Exit 0 nur bei vollständigem Erfolg; nach jedem Fehler außer `output_failed` bleibt keine Datei zurück, nie eine `.partial`-Datei. **Direkt danach `decrypt` aufrufen:** Ein laufender Dienst `backup` räumt bei seinem nächsten Lauf Sicherungen weg, die älter als die Aufbewahrung sind.

**Löschregister (ADR 0066 Abschnitt 7):** Bei `s3` schiebt der Dienst `backup` jede Minute jeden neuen Eintrag aus `deletion_log` als eigenes, mit age verschlossenes Objekt nach `<präfix>deletion-register/` — mit dem Anlegen-Zugang, ohne zu lesen. Der Objektname ist die Nummer mit einem Fingerabdruck des Ziels, nie eine Kennung im Klartext. Der Schieber merkt sich seinen Stand in `deletion-register.state` im Sicherungsordner; fehlt die Datei oder passt sie nach einem Rückspielen nicht mehr, legt er von vorn ab, was OVH als „gibt es schon“ ablehnt. Die Ablaufregel bei OVH muss das ganze Präfix erfassen, damit kein Register-Objekt vor der ältesten Sicherung verfällt.
- **Wächter:** beim Wächter eine eigene Prüfung „register-…“ je Umgebung anlegen (Zeitraum 5 Minuten, Nachfrist 10 Minuten) und ihre Adressen als `FLOVU_BACKUP_REGISTER_HEARTBEAT_URL` und `…_FAIL_URL` in `backup.env` setzen (Weg: „Einmalig auf einem neuen Server“, Schritt 11). Der Schieber meldet jede Minute „lebt“, solange alles bei OVH liegt; hängt ein Eintrag länger als `FLOVU_BACKUP_REGISTER_ALARM_MINUTES` (Vorgabe 15), „gescheitert“, dazwischen nichts. **Mit `s3` startet `serve` ohne diese beiden Adressen nicht** (`config_invalid`). Ohne zweiten Ort (`local-only`) schiebt er nichts und meldet nichts.
- **Im Ernstfall:** `backup register-fetch` holt alle Register-Objekte (Lese-Zugang über stdin wie bei `fetch`), `backup register-decrypt` öffnet sie (Schlüssel über stdin wie bei `decrypt`) und gibt die personenfreie Liste aus, die `ops … apps/api/ops/register-apply.ts --file -` je Restaurant als Laufzeitrolle anwendet (`pnpm register:apply` lokal). Reihenfolge: [betrieb-ernstfall.md](betrieb-ernstfall.md), Schritt 6.

**In der Betreiber-Shell nie setzen:** `COMPOSE_PROJECT_NAME` — `deploy.sh` reicht ihn absichtlich durch (der Integrationslauf braucht einen eigenen Projektnamen); in der Shell gesetzt, landete die Fassung in einem fremden Projekt neben der laufenden. Eigene `FLOVU_*`-Einstellungen der Shell verwirft das Skript dagegen, damit nur die beiden Dateien gelten.

**Test und Produktion getrennt halten:** `FLOVU_CORS_ORIGINS` nennt nur die Adresse der eigenen Umgebung, nie die Test- und die Produktions-Adresse zusammen — beide liegen unter derselben Domain, eine gemeinsame Liste ließe die eine Umgebung Anfragen an die andere schicken.

Die Schalter `--no-pull` (nur lokal vorhandene Images) und `--allow-swap` sind **nur für einen Wegwerf-„Server"** — auf dem echten Server darf nichts Entschlüsseltes auf die Platte. Der Integrationslauf prüft deploy und rollback gegen zwei Fassungen:

```bash
pnpm check:deploy
```

**Rückspiel-Weg prüfen:** `pnpm check:restore` zeigt mit `deploy/server/compose.yml` auf zwei Wegwerf-„Servern“, dass eine Sicherung zurückgespielt werden kann: Der alte Server sichert erfundene Testdaten zweier Restaurants mit `backup once` (`local-only`, Schlüsselpaar nur für diesen Lauf), der neue spielt sie in seine leere Datenbank aus den Einrichtungs-Skripten zurück — mit genau der Zeile `docker compose run --rm --no-deps -T backup decrypt <name> | docker compose exec -T db pg_restore -U postgres -d fluvo --single-transaction --exit-on-error`, der Schlüssel nur über stdin. Danach prüft es die Kopie mit den SQL-Prüfungen der Probe: gleiche Zeilenzahl und gleicher Inhalt (Prüfsumme) je Tabelle, Sequenzen mit Stand, Funktionen und Trigger gleich, Zeilen-Sicherheit erzwungen, `fluvo_app` ohne Sonderrechte, `order_events` nur lesen und anfügen, Lesen ohne Restaurant-Kontext scheitert, gleicher Migrationsstand, Besitz und Rechte. Braucht Docker, baut die Images `backup` und `ops`, nicht Teil von `pnpm check`; räumt alles ab, auch bei Abbruch. Belegt die festen Netze von `compose.yml` — nicht gleichzeitig mit `check:server-stack` oder `check:deploy` laufen lassen.

```bash
pnpm check:restore
```

> **Nach dem Update melden sich alle Geräte einmal neu an.** Das Sitzungs-Cookie heißt jetzt `__Host-fluvo_session`; der Präfix bindet es host-only an die Adresse, bestehende Anmeldungen gelten damit nicht mehr.

---

## 6. Die Datenbank-Tests im Detail

- **Frischer Aufbau vor jedem Lauf:** Vor dem db-Testprojekt wendet ein globaler Setup-Schritt (`packages/db/test/global-setup.db.ts`) die Migrationen als `fluvo_migrator` an. Er verwirft zuvor die flovu-Tabellen und baut sie frisch aus den Migrationen auf — so sind die Läufe deterministisch und wiederholbar und hängen nicht an angesammelten Seed-Zeilen. Test-Seeds laufen als `fluvo_migrator`; die eigentlichen Tests verbinden als `fluvo_app` (sonst griffe RLS nicht).
- **Lösch-Schutz (`assertLocalTestDatabase`):** Bevor irgendetwas verworfen wird, prüft eine Schutzfunktion, dass die Ziel-DB wirklich lokal ist. Zwei Bedingungen müssen beide gelten, sonst bricht der Lauf **laut** ab: `PGHOST` ist eine lokale Adresse (`localhost` / `127.0.0.1` / `::1`), **und** `PGDATABASE` ist die dokumentierte Entwicklungs-DB `fluvo` **oder** endet auf `_test` (z. B. `fluvo_test`). So kann eine entfernte oder produktive Datenbank nie getroffen werden. Vorrang hat eine dritte Regel: Enthält der Name `pilot` (auch `fluvo_pilot_test`), wird immer abgebrochen. `resetDatabase` fragt außerdem selbst bei der Datenbank nach, mit welcher DB es wirklich verbunden ist, und prüft das vor dem ersten Löschen noch einmal — unabhängig davon, was in der `.env` steht.
- **Keine erreichbare DB → lauter Fehler**, kein stilles Überspringen (siehe oben).

### Woher der Verbindungs-Pool seine Zugangsdaten nimmt

Der Datenbank-Pool wird in `packages/db/src/pool.ts` erst beim ersten Zugriff gebaut; die Umgebung wird dabei einmal mit Zod geprüft (`resolvePoolConfig`):

- **Im Betrieb** sind `PGHOST`, `PGPORT`, `PGDATABASE`, `FLOVU_APP_USER`, `FLOVU_APP_PASSWORD` **Pflicht — ohne Default**. Fehlt ein Wert, scheitert der Start **laut** und nennt die fehlenden Variablennamen (nie Werte/Geheimnisse). Es gibt **keinen** stillen Rückfall auf eine Default-Datenbank oder ein leeres Passwort (`.claude/rules/security.md`).
- **Sichere lokale Test-Defaults** (u. a. DB `fluvo_test`, Benutzer `fluvo_app`) gelten **nur**, wenn ein echtes Testkennzeichen gesetzt ist: `VITEST=true` **oder** `NODE_ENV=test`. Ein leer gesetztes `VITEST` zählt bewusst **nicht**.
- `FLOVU_PG_POOL_MAX` ist eine **interne, nicht exportierte** Stellschraube für die Pool-Größe. Sie dient den Tests, die Pool-Größe auf 1 zu setzen (damit der Zwei-Tenant-Test über **dieselbe** Verbindung prüft, dass kein Tenant-Kontext überläuft), ohne den Pool selbst zu exportieren.
- **Zeit-Schranken der Verbindung (seit AP-018):** `FLOVU_LOCK_TIMEOUT_MS` (Standard **5000** = 5 s) und `FLOVU_STATEMENT_TIMEOUT_MS` (Standard **15000** = 15 s) werden als Server-Startoptionen jeder Laufzeit-Verbindung gesetzt. Dadurch hängt eine Pflege-/Bestellaktion nie endlos an einer Zeilensperre, sondern scheitert nach wenigen Sekunden **laut** (SQLSTATE 55P03), und ein Ausreißer-Statement wird nach 15 s abgebrochen. Beide Werte sind positive Ganzzahlen (0 ist bewusst unzulässig, wäre „unbegrenzt"); die DB-Tests setzen ein kurzes `lock_timeout`, um die Sperr-Grenze nachzuweisen. `FLOVU_QUERY_TIMEOUT_BUFFER_MS` (Standard **5000**) ist der Aufschlag für das Limit im Client (`statement_timeout` + Aufschlag); antwortet eine Verbindung bis dahin nicht, wird sie verworfen. Auch diesen Wert verkürzen nur Tests.

---

## 7. Wo was liegt

| Ordner | Inhalt |
|---|---|
| `apps/api` | die Server-Anwendung (Fastify): Routen für Anmeldung, Einladungen, Personal, Bestellungen, Schichten, Abschlüsse in `src/routes/`; die Vorführung in `demo/`; Betreiber-Skripte wie `pnpm tenant:create` und `pnpm onboard` in `ops/` |
| `packages/core` | der Kern — die Fachlogik (Zustandsmaschine, Regeln) |
| `packages/schemas` | die Datenformen, einmal zentral definiert (mit Zod, dem Werkzeug zum Prüfen von Eingaben) |
| `packages/db` | der Datenbank-Zugang |
| `packages/modules/*` | die Fachmodule, heute `printing` (Bon-Druck) und `voice` (Anrufmanager KI). Ein Modul importiert nur `core`, `schemas`, `db` — nie ein anderes Modul (die Grenzregel, geprüft mit `pnpm depcruise`) |

Genaueres zur Struktur steht im Briefing, Abschnitt §5.1 (`docs/briefing.md`).

---

## 8. Wenn etwas klemmt

**„Datenbank nicht erreichbar" oder `pnpm test:db` bricht ab:**
Starte Docker Desktop und dann die Datenbank:

```bash
pnpm db:up
```

**`pnpm check:throwaway` meldet „Docker-Dienst antwortet nicht" oder „Docker ist nicht installiert":**
Docker Desktop starten und den Befehl wiederholen; vorher entsteht kein Container.

**Nach einem harten Abbruch (Fenster abgeschossen, Rechner aus) ist ein Container `fluvo-throwaway-db-…` übrig:**
Der nächste `pnpm check:throwaway` räumt ihn selbst ab, weil sein Besitzer-Prozess nicht mehr lebt. Von Hand geht es mit `docker rm --force <name>` — er hat kein Volume, es geht nichts verloren.

**Meldung „Virtualization support not detected":**
Dann fehlt WSL 2. Öffne PowerShell als Administrator und installiere es, danach den Rechner neu starten:

```bash
wsl --install --no-distribution
```

**Eine Datei zeigt im git-Status nur Änderungen, obwohl du nichts geändert hast (nur Zeilenenden):**
Das regelt `.gitattributes` — es erzwingt einheitliche LF-Zeilenenden (die unsichtbaren Zeichen am Zeilenende; Windows und Linux setzen sie unterschiedlich). Wenn eine Datei trotzdem auffällt, hilft in aller Regel `pnpm format`.

---

## 9. Pilot-Kopie — die echte Karte sicher halten

Die echte Speisekarte des Pilot-Restaurants liegt **nicht** in der Entwicklungs-Datenbank, sondern in einer eigenen **Pilot-Kopie**: ein zweiter Klon des Repos in einem eigenen Ordner neben dem Arbeitsordner (z. B. `C:\Users\<name>\Projekte\fluvo-pilot`), mit eigener `.env` und eigenem Docker-Projekt. Tests, Seed, Vorführung und Zurücksetzen der Entwicklung erreichen sie so nicht.

### Einrichten (einmal)

Repo in den neuen Ordner klonen, `pnpm install`, `.env` aus `.env.example` anlegen. Darin zusätzlich zu den Namen aus Abschnitt 2:

| Name                                    | Wert in der Pilot-Kopie                                                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `COMPOSE_PROJECT_NAME`                  | `fluvo-pilot` — **Pflicht.** Eigenes Docker-Projekt mit eigenem Speicher (Volume `fluvo-pilot_fluvo-pgdata`). Fehlt der Name, landet die Pilot-Datenbank im Speicher der Entwicklung. Sichern und Zurückspielen verweigern dann den Dienst |
| `PGDATABASE`                            | `fluvo_pilot`                                                                                                                                                                                                                              |
| `PGPORT`                                | `5433` (die Entwicklung bleibt auf ihrem Port)                                                                                                                                                                                             |
| `FLOVU_PORT`                            | `4300` — Port der Pilot-App                                                                                                                                                                                                                |
| `FLOVU_APP_USER`, `FLOVU_MIGRATOR_USER` | **unverändert** `fluvo_app` und `fluvo_migrator` — die Migrationen vergeben ihre Rechte fest an diese Namen                                                                                                                                |
| `FLOVU_BACKUP_DIR`                      | Sicherungsordner, siehe unten                                                                                                                                                                                                              |
| Passwörter                              | eigene, neue Zufallswerte — nicht die der Entwicklung                                                                                                                                                                                      |

Dann `pnpm db:up` (legt beim ersten Start Rollen, Datenbank und Rechte an) und `pnpm db:migrate`.

**Starten:** `pnpm serve` baut die App und startet den Server auf `FLOVU_PORT`. Aufrufen über **`http://pilot.localhost:4300`**. Chrome und Edge leiten jeden Namen `….localhost` auf den eigenen Rechner und behandeln ihn als sichere Verbindung, das Anmelde-Cookie funktioniert also. Der eigene Name ist nötig, weil Browser Cookies nach Rechnername trennen, **nicht nach Port**. Die Entwicklung läuft über `127.0.0.1` (z. B. Port 4178). Riefe man den Pilot ebenfalls über `127.0.0.1` auf, teilten sich beide dasselbe Cookie `__Host-fluvo_session` und würden sich gegenseitig abmelden. Mit `pilot.localhost` hat der Pilot sein eigenes.

### Was in der Pilot-Kopie verboten ist

`pnpm check`, `pnpm seed`, `pnpm demo`, `pnpm test:e2e`, `pnpm db:reset` — und keine Agenten-Sitzungen in diesem Ordner. Seed, Demo, DB-Tests und Zurücksetzen brechen bei einem Namen mit `pilot` zwar selbst ab, die Regel gilt trotzdem.

Zum Anhalten der Datenbank in der Pilot-Kopie `docker compose stop` nehmen, nicht `pnpm db:down`. **Nie** `docker compose down -v` direkt und **nie** einen `docker … prune`-Befehl: Beide können den Speicher mit der echten Karte löschen, und dabei hilft kein Wächter.

**Ändert sich `docker/postgres/init/20-fluvo-roles.sh`** (das Einrichtungs-Skript läuft nur beim allerersten Start): in der Pilot-Kopie **nicht** `pnpm db:reset` — das löschte die echte Karte. Stattdessen Jarvis fragen; die Änderung kommt dann als einzelner, geprüfter Schritt in die laufende Pilot-Datenbank.

### Sicherungsordner

Ein Ordner im eigenen Benutzerprofil, aber **nicht** unter Dokumente, Desktop oder Bilder und nicht in einem Ordner von OneDrive, Dropbox, Google Drive oder iCloud. Der Grund ist Datenschutz: Was ein solcher Dienst abgleicht, geht an einen weiteren Dienstleister, ohne Auftragsverarbeitungsvertrag und womöglich in ein Drittland. `pnpm db:backup` lehnt OneDrive-Ordner, Netzwerkfreigaben und jeden Ordner in einem Git-Repo von selbst ab; andere Cloud-Dienste kann das Werkzeug nicht erkennen.

Die Sicherungen enthalten echte Daten. Deshalb gehören sie nur auf einen **verschlüsselten Datenträger**. Unter Windows 11 Home deckt die Geräteverschlüsselung (Einstellungen → Datenschutz und Sicherheit → Geräteverschlüsselung, muss „Ein“ sein) höchstens das Systemlaufwerk `C:` ab. Ein USB-Stick oder eine externe Platte ist damit nicht verschlüsselt. `pnpm db:backup` lehnt deshalb jeden Sicherungsordner ab, der nicht auf dem Systemlaufwerk liegt. Dasselbe gilt für die Pilot-Datenbank selbst: Docker Desktop speichert sie in einer eigenen Plattendatei (Einstellungen → Resources → Advanced → „Disk image location“). Auch die muss auf dem Systemlaufwerk liegen, sonst liegt die echte Karte unverschlüsselt.

Einmal anlegen und so einstellen, dass nur das eigene Konto, das System und die Administratoren hineinkommen (PowerShell; `*S-1-5-18` ist SYSTEM, `*S-1-5-32-544` die Administratoren, unabhängig von der Sprache von Windows):

```powershell
New-Item -ItemType Directory "$env:USERPROFILE\fluvo-sicherung"
icacls "$env:USERPROFILE\fluvo-sicherung" /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F"
```

In der `.env`: `FLOVU_BACKUP_DIR` = der vollständige Pfad dieses Ordners.

**Aufbewahrung:** vorläufig die letzten 5 Sicherungen behalten, ältere von Hand löschen. Dazu kommt eine Höchstdauer, nach der auch eine der letzten 5 weg muss — **Höchstdauer: offen, Q10** (Löschfristen, `docs/open-questions.md`).

### Sichern und Zurückspielen

**Sichern:** `pnpm db:backup` schreibt eine Datei `fluvo_pilot-<Datum>T<Uhrzeit>Z.dump` (Zeit in UTC) in den Sicherungsordner, sorgt dafür, dass sie wirklich auf der Platte steht, und liest sie danach einmal **ganz** zurück. Erst dann meldet es „Gesichert“. Bis dahin heißt die Datei `….dump.partial`; wird die Sicherung abgebrochen (auch mit Strg+C oder durch Schließen des Fensters), räumt sie diese Zwischendatei weg. Eine liegen gebliebene `.partial` ist nie eine gültige Sicherung und wird nie zurückgespielt. Eine vorhandene Datei wird nie überschrieben (zwei Sicherungen in derselben Sekunde: kurz warten). Läuft nur in der Pilot-Kopie (`PGDATABASE` und `COMPOSE_PROJECT_NAME` mit `pilot`).

**Zurückspielen prüfen:** `pnpm db:restore-check` nimmt die neueste Sicherung aus dem Sicherungsordner, oder eine dort liegende Datei, deren Namen man dazuschreibt (`pnpm db:restore-check fluvo_pilot-20261111T143005Z.dump`; Pfade oder fremde Dateien lehnt es ab). Es spielt die Sicherung in eine **neue** Datenbank `fluvo_pilot_restore_<Zeit>` und prüft dort: Zeilen-Sicherheit an allen Tabellen, ohne Restaurant nichts lesbar, die Laufzeitrolle besitzt nichts und darf auf `order_events` nur lesen und anfügen (auch keine Rechte auf einzelne Spalten). Dazu vergleicht es Besitzer, Rechte und Policies aller Tabellen mit dem Original. Fehlt das Original oder hat es einen anderen Migrationsstand als die Sicherung, wird nur dieser Vergleich übersprungen und angesagt, die übrigen Prüfungen laufen trotzdem. Danach **verwirft es die neue Datenbank wieder**, auch wenn etwas schiefging oder der Lauf mit Strg+C oder durch Schließen des Fensters abgebrochen wird. Sie ist eine vollständige Kopie echter Daten und darf nicht liegen bleiben. Zu Beginn und am Ende sucht es nach Kopien `fluvo_pilot_restore_…`, die frühere Läufe hinterlassen haben (etwa nach einem Absturz). Die meldet es laut mit dem Befehl zum Löschen, löscht sie aber nicht selbst. Die laufende Pilot-Datenbank fasst es nie an.

**Vor jedem `git pull` mit anschließendem `pnpm db:migrate`:** erst `pnpm db:backup`, dann `pnpm db:restore-check`. Erst wenn beides grün ist, ziehen und migrieren. Das reicht nur, solange die Pilot-Datenbank allein die Karte trägt. Sobald dort Bestellungen anfallen, braucht es einen festen Sicherungsrhythmus und einen zweiten Ort (offen, Q87).

**Das Pilot-Restaurant einrichten:** in der Pilot-Kopie mit `pnpm onboard` (Abschnitt 5), davor `pnpm db:backup`.

### Ernstfall: eine Sicherung in Betrieb nehmen

1. `pnpm db:restore-check --keep fluvo_pilot-<Zeit>.dump` (die gewünschte Sicherung). Mit `--keep` bleibt die Kopie nur bestehen, wenn die Prüfung bestanden hat; eine durchgefallene wird immer verworfen. **In Betrieb nehmen nur eine Kopie, bei der „Prüfung bestanden“ steht.** Ist die kaputte Pilot-Datenbank nicht mehr lesbar oder hat einen anderen Migrationsstand, sagt die Ausgabe, dass der Vergleich mit ihr übersprungen wurde; die übrigen Prüfungen gelten trotzdem.
2. Pilot-Server stoppen. Dann die Datenbanken umbenennen, damit die geprüfte Kopie wieder `fluvo_pilot` heißt und der Name `fluvo_pilot_restore_…` nur für kurzlebige Prüf-Kopien steht (`.env` bleibt unverändert):

   ```powershell
   docker compose exec db psql -U postgres -d postgres -c "ALTER DATABASE fluvo_pilot RENAME TO fluvo_pilot_defekt_<Zeit>;"
   docker compose exec db psql -U postgres -d postgres -c "ALTER DATABASE fluvo_pilot_restore_<Zeit> RENAME TO fluvo_pilot;"
   ```

3. `pnpm serve` neu starten.
4. **Löschanfragen nachholen:** Alles, was seit der Sicherung auf Wunsch von Kunden gelöscht wurde (Art. 17 DSGVO), steht in der zurückgespielten Sicherung wieder drin und muss erneut gelöscht werden. Auf dem Server erledigt das das Löschregister ([betrieb-ernstfall.md](betrieb-ernstfall.md), Schritt 6); für diese Kopie auf dem eigenen Rechner gibt es kein Register bei OVH.
5. **Zugänge nachholen:** Was seit der Sicherung gesperrt oder geändert wurde, gilt nach dem Rückspielen wieder: widerrufene Geräte, deaktivierte Personen, alte PINs, schon eingelöste Einladungen. Das alles erneut widerrufen, deaktivieren oder ändern.
6. Die alte, kaputte Datenbank (`fluvo_pilot_defekt_<Zeit>`) **nicht löschen**, solange sie Bestellungen oder Ereignisse enthalten kann, die in der Kopie fehlen — das sind Belege (GoBD). Wie lange sie bleibt und was mit den fehlenden Belegen geschieht, klärt Q87. Löschen tut sie Sirat selbst.

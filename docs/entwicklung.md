# Entwicklung — starten, testen, prüfen

Diese Seite erklärt, wie du fluvo auf deinem Rechner zum Laufen bringst, die Tests startest und vor „fertig" alles prüfst. Sie ist für dich geschrieben, nicht für einen Profi-Entwickler. Jeder Fachbegriff bekommt beim ersten Mal einen kurzen Halbsatz Erklärung.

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
| `FLUVO_APP_USER` | Name der Laufzeitrolle (siehe Abschnitt 4) |
| `FLUVO_APP_PASSWORD` | Passwort der Laufzeitrolle |
| `FLUVO_MIGRATOR_USER` | Name der Eigentümer-Rolle (siehe Abschnitt 4) |
| `FLUVO_MIGRATOR_PASSWORD` | Passwort der Eigentümer-Rolle |

> **Wichtig:** `.env`-Dateien fasst nur du an. Agenten dürfen sie nie lesen oder schreiben.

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

**Ende-zu-Ende-Tests** — Playwright (ein Werkzeug, das einen echten Browser fernsteuert) klickt die Annahme-App gegen den echten Server durch, mit axe-Prüfung der Barrierefreiheit in hell und dunkel. Stand 2026-11-04: **504 Fälle** über die Spec-Dateien unter `e2e/` (darunter `e2e/heute.spec.ts` für die Seite „Heute“ und `e2e/geschlossen.spec.ts` für die Öffnungszeit außerhalb der Betriebszeiten). Läuft nicht in `pnpm check`, sondern getrennt; die Testdaten legt der Lauf selbst per `pnpm seed` an:

```bash
pnpm test:e2e
```

> Der Lauf startet seinen eigenen Server auf Port 4178. Läuft dort schon ein Vorführ-Server (z. B. `serve-lokal`), den Ende-zu-Ende-Lauf auf einen freien Port legen: `FLUVO_E2E_PORT=4179 pnpm test:e2e` (Git Bash) bzw. `$env:FLUVO_E2E_PORT='4179'; pnpm test:e2e` (PowerShell). Erlaubt sind 1–65535, sonst bricht der Lauf mit einer Meldung ab. Die Datenbank bleibt geteilt: der Lauf setzt per `pnpm seed` die Testdaten neu, die der Vorführ-Server dann ebenfalls sieht. Danach das Vorführ-Tablet neu einrichten (neuer Geräte-Code, neu anmelden) — alte Sitzungen und der alte Code gelten nicht mehr.

> E2E-Tests, `pnpm demo`, `pnpm seed` und `pnpm test:db` teilen sich **dieselbe** lokale Datenbank — nie gleichzeitig laufen lassen.

Reihenfolge in der Praxis: erst `pnpm format` (schreibt die Form), dann `pnpm check` (prüft alles in einem Durchlauf, DB muss laufen). Wenn etwas rot ist, erst das reparieren — nichts wird passend gemacht, damit es grün wird (siehe `.claude/rules/testing.md` und der Arbeitsablauf in `CLAUDE.md`).

### Abdeckung (Coverage)

„Abdeckung" (Coverage) misst, wie viel vom Code die Tests tatsächlich ausführen. Dafür ist `@vitest/coverage-v8` eingebunden (seit AP-017, von Sirat freigegeben).

```bash
pnpm test:coverage
```

> **Einschränkung (offener Punkt, siehe `docs/open-questions.md`):** `pnpm test:coverage` misst derzeit **nur das Unit-Testprojekt** (`--project unit`), nicht die Datenbank-Tests. Der entscheidende Kern-Code in `packages/db` (Event-Writer, `withTenant`) wird aber über die DB-Tests abgedeckt. Die **Gesamtabdeckung über beide Testprojekte** erhältst du vorläufig von Hand so (DB muss laufen):
>
> ```bash
> npx vitest run --coverage --coverage.include='packages/*/src/**'
> ```
>
> Gemessen am 2026-10-19 (Audit): 96,8 % Zeilen / 84,4 % Zweige über alle Tests. Dass `pnpm test:coverage` beide Projekte misst, ist als Folgeaufgabe notiert.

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

Zurücksetzen brauchst du, wenn sich das Einrichtungs-Skript `docker/postgres/init/20-fluvo-roles.sh` geändert hat. Dieses Skript läuft nämlich **nur bei einer leeren Datenbank**. Solange alte Daten da sind, greift eine Änderung darin nicht — deshalb der Neuaufbau.

### Zwei Rollen (getrennt, mit Absicht)

Eine „Rolle" ist ein Datenbank-Benutzer mit bestimmten Rechten.

- **`fluvo_migrator`** — die **Eigentümer-Rolle**. Ihr gehört die Datenbank, sie legt Tabellen an und führt Migrationen aus (Migration = ein Schritt, der die Struktur der Datenbank verändert).
- **`fluvo_app`** — die **Laufzeitrolle**, mit der die Anwendung im Betrieb arbeitet. Sie hat bewusst keine Sonderrechte und darf die Zeilen-Sicherheit (Row-Level-Security, die jede Zeile einem Tenant zuordnet) **nicht** umgehen. So ist sichergestellt, dass die Mandantentrennung wirklich greift.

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

drizzle-kit lädt die `.env` **nicht** selbst — es erwartet die Datenbank-Variablen in der Umgebung. Deshalb reichen die beiden Skripte sie über `node --env-file=../../.env` herein (so bekommt drizzle-kit `PGHOST`, `FLUVO_MIGRATOR_USER` usw.). Die Migrationen laufen als Eigentümer-Rolle `fluvo_migrator`.

**Ein einziger Runner, ein Ledger (seit AP-018).** Welche Migrationen schon gelaufen sind, merkt sich drizzles eigene Ledger-Tabelle `drizzle.__drizzle_migrations` — der Datenbank-Abgleich läuft **ausschließlich** über drizzles `migrate`. Es gibt **keinen** zweiten, selbstgebauten Mechanismus daneben. Auch das **Test-Setup** (`packages/db/test/global-setup.db.ts`) nutzt denselben `migrate`-Runner: es verwirft zuvor die fluvo-Tabellen **samt** dem Ledger und baut deterministisch aus den Migrationsdateien neu auf. So kann eine neue Migration nicht „halb" gelten und die Läufe hängen nicht an angesammelten Zeilen.

**Row-Level-Security von Hand, in derselben Datei.** drizzle-kit erzeugt nur die Tabellen, Indizes und Fremdschlüssel. Die Zeilen-Sicherheit ist sicherheitskritisch und wird **nicht** aus dem Schema abgeleitet: `ENABLE`/`FORCE ROW LEVEL SECURITY`, die Policies über `current_setting('app.tenant_id')` und die exakten `GRANT`s für `fluvo_app` werden **von Hand unten an dieselbe Migrationsdatei** angehängt (siehe `packages/db/migrations/0000_narrow_wolfsbane.sql`). So steht die Tabelle nie ohne ihre Wände da. Keine pauschalen `DEFAULT PRIVILEGES` — jede Tabelle bekommt ihre Rechte einzeln (`order_events` z. B. nur `SELECT`/`INSERT`, append-only).

**Migration 0028 (Lieferzonen, ADR 0053) auf einer bestehenden Entwicklungs-DB:** Sie bricht ab, wenn aktive Lieferzonen eines Restaurants denselben Namen tragen; `drizzle-kit migrate` zeigt die Meldung dazu nicht. Scheitert `pnpm db:migrate` nach diesem Stand ohne Meldung, liegen vermutlich doppelte Zonennamen aus alten Testdaten vor — dann die lokale Datenbank neu aufbauen (`pnpm db:reset`, danach `pnpm seed`).

> **Migrationen nie nachträglich ändern.** Sobald eine Migrationsdatei eingecheckt ist, wird sie nicht mehr bearbeitet (auch nicht der von Hand ergänzte RLS-Teil). Eine Korrektur oder Erweiterung kommt immer als **neue** Migration (`.claude/rules/git.md`).

## 5. Die Vorführung: `pnpm demo`

Es gibt **ein** Vorführ-Skript, das den heutigen Gesamtablauf auf der Konsole zeigt — vom leeren Restaurant bis zur stornierten Bestellung und zum widerrufenen Tablet:

```bash
pnpm demo
```

**Voraussetzung:** Docker läuft und die Datenbank ist gestartet (`pnpm db:up`), und die `.env` ist angelegt (Abschnitt 2) — das Skript liest die Datenbank-Zugangsdaten von dort.

Das Skript (`apps/api/demo/demo.ts`) führt in 27 Abschnitten durch den ganzen Weg (Stand 2026-11-02; die Abschnitte 19–21 zeigen Artikelnummer und Positionsnotiz, die Lesewege der Übersicht und das Quittieren; Abschnitt 22 die Tagesliste der Seite „Heute“ in jedem Zustand und die Suche nach dem Rufnummern-Ende — ein fremdes Restaurant mit gleicher Endung erscheint nie; Abschnitt 23 den Verlauf einer stornierten Bestellung mit Akteur nur als Art und die Bremse der Suche nach 30 Anfragen je Gerät und Minute; Abschnitte 24–26 die Vorschau, die Karte zum Bestellen mit Artikelsuche und die Orte des Liefergebiets mit Straßenvorschlägen; Abschnitt 27 den Gesamtpreis von Hand — Lieferung mit gesetztem Preis inklusive Gebühr (Bestellung zahlbar, Ereignis mit berechneter Summe und Akteur nur als ID), ein Preis gleich der berechneten Summe ist keine Ausnahme, die KI wird ohne Schreiben abgelehnt, 0 € ist erlaubt, über 10.000 € gibt es `manual_total_exceeds_limit`, und beim Ändern entfällt der gesetzte Preis mit Vermerk im Ereignis, während Fassung 1 ihn behält; dazu die Lesewege: die Vorschau zeigt neben der berechneten Summe den gesetzten Preis (gleich berechnet → keiner, über 10.000 € → `manual_total_exceeds_limit`), das Detail zahlbaren und berechneten Betrag, offene Liste und Heute-Liste nur das Merkmal „Preis von Hand“, der Verlauf nur, dass der Preis gesetzt bzw. beim Ändern verworfen wurde — ohne jedes Betragsfeld; die Abschnitte ab 22 stehen in eigenen Dateien `demo-day.ts`, `demo-history.ts`, `demo-ordering.ts`, `demo-menu.ts`, `demo-delivery.ts`, `demo-manual-total.ts` mit gemeinsamen Helfern in `demo-fixtures.ts`): Der Betreiber stellt die Inhaber-Einladung aus; der Inhaber löst den Link ein (Handy wird registriert, Code gesetzt) und ein zweites Einlösen wird abgelehnt; der Inhaber meldet sich an, legt einen Mitarbeiter mit PIN an, registriert ein Annahme-Tablet; ein falscher PIN sperrt die Person nach fünf Fehlversuchen; der Mitarbeiter meldet sich am Tablet an, eröffnet eine Schicht, legt eine Bestellung an und kassiert; Storno aus dem Endzustand darf nur der Inhaber; ein Zugriff auf das fremde Restaurant endet mit 404; der Inhaber widerruft das Tablet; am Ende das Abmelden. Es prüft jeden Schritt selbst (Abweichung → Abbruch mit Exit-Code 1), die Uhr wird hereingereicht (keine echte Wartezeit), und in der Ausgabe stehen nur gekürzte IDs, nie ein PIN, ein Link oder ein vollständiges Token — alle Daten sind erfunden.

> **Wichtig:** `pnpm demo` **setzt die lokale Test-Datenbank zu Beginn zurück** (`resetDatabase`, wie die DB-Tests). Lass es deshalb **nicht parallel** zu `pnpm test:db` laufen — beide würden sich gegenseitig die Daten unter den Füßen wegziehen. Dank des Rücksetzens lässt sich die Vorführung beliebig oft hintereinander starten. Es greift derselbe Lösch-Schutz wie bei den Tests (nur lokale Datenbank, siehe Abschnitt 6).

**Vorführung der Annahme-App im Browser (Stand 2026-10-23):** `pnpm seed` legt erfundene Testdaten an — **Hand-Bestellungen direkt quittiert** (wie die manuelle Route), **zwei KI-Bestellungen unquittiert** (Akteur `voice`), damit Jetzt-Leiste und Spalte „Quittieren" etwas zeigen, dazu Bestellungen in jedem Endzustand (Storno mit Grund, „nicht abgeholt“) für die Seite „Heute“. Nur `pnpm seed` legt zusätzlich eine **am Vortag angenommene, heute übergebene** Bestellung an (Option `earlierDayOrder` in `apps/api/seed/run-seed.ts`, gesetzt in `seed.ts`); der Seed-Test (`apps/api/test/seed.db.test.ts`) prüft die Grundform ganz auf dem heutigen Geschäftstag. Die Ende-zu-Ende-Tests rufen `pnpm seed` und sehen die Vortags-Bestellung also mit. Quittieren verändert die Daten; für eine zweite Vorführung oder einen Ende-zu-Ende-Lauf mit Änderungen deshalb neu seeden. Die Seite „Heute“ liegt unter `/heute`.

> **`pnpm seed:closed`** legt dieselben Testdaten wie `pnpm seed` an, schließt das lokale Testrestaurant aber **ab jetzt** (für Tests und Vorführung der Öffnungszeit außerhalb der Betriebszeiten — AP-084). Zurück zum rund um die Uhr offenen Stand mit `pnpm seed`.

> **`pnpm serve:e2e`** ist `pnpm seed && pnpm serve` in einem: es setzt die Testdaten frisch und startet dann den Server. Weil beim Start `pnpm seed` läuft, wird ein **vorher notierter Geräte-Code ungültig** — nach einem `serve:e2e`-Start das Vorführ-Tablet neu einrichten (neuen Code aus der Seed-Ausgabe nehmen, neu anmelden). **Für die Vorführung:** Der Server merkt sich die ausgelieferten Dateinamen **beim Start**; ein bereits laufender Vorführ-Server (z. B. auf Port 8443) liefert nach einem neuen Build deshalb **weiter die alten Dateinamen** aus, bis er neu gestartet wird (Q63) — unabhängig vom Service-Worker-Cache.

> **Neue App-Fassung aufs Tablet (Q63):** Nach einem neuen Build den Server neu starten; den Rest erledigt die App. Sie fragt alle 5 Minuten und bei jeder Rückkehr ans Tablet nach einer neuen Fassung und übernimmt sie von selbst, sobald nichts offen ist und 30 Sekunden niemand das Tablet berührt hat. Solange etwas offen ist, steht unten rechts „Neue Fassung wartet, bis nichts mehr offen ist.“; erzwungen wird nichts. Während der 30 Sekunden steht dort „Die App lädt gleich neu.“, ein Vorleser hört es einmal. Steht dort „Aktualisierung klemmt, bitte melden.“, kommt keine neue Fassung an: Die Registrierung ist gescheitert, drei Prüfungen nacheinander schlugen fehl (auch bei längerem Ausfall, die nächste gelungene Prüfung nimmt es zurück), oder eine gerufene Fassung wurde binnen 60 Sekunden nicht aktiv; den Grund nennt die Browser-Konsole. Welche Fassung läuft, steht daneben („Fassung 99f03f3“): beim Bauen `FLUVO_APP_VERSION`, sonst der kurze Git-Stand, sonst `dev`. Zwei Bauten desselben Commits unterscheidet nur ein gesetztes `FLUVO_APP_VERSION`. **Einmalig von Hand:** Ein Tablet, das noch eine Fassung ohne diese Übernahme zeigt (keine „Fassung“ in der Leiste), bekommt die erste neue Fassung nur, wenn die App einmal aus der Übersicht der letzten Apps weggewischt wird.

## 6. Die Datenbank-Tests im Detail

- **Frischer Aufbau vor jedem Lauf:** Vor dem db-Testprojekt wendet ein globaler Setup-Schritt (`packages/db/test/global-setup.db.ts`) die Migrationen als `fluvo_migrator` an. Er verwirft zuvor die fluvo-Tabellen und baut sie frisch aus den Migrationen auf — so sind die Läufe deterministisch und wiederholbar und hängen nicht an angesammelten Seed-Zeilen. Test-Seeds laufen als `fluvo_migrator`; die eigentlichen Tests verbinden als `fluvo_app` (sonst griffe RLS nicht).
- **Lösch-Schutz (`assertLocalTestDatabase`):** Bevor irgendetwas verworfen wird, prüft eine Schutzfunktion, dass die Ziel-DB wirklich lokal ist. Zwei Bedingungen müssen beide gelten, sonst bricht der Lauf **laut** ab: `PGHOST` ist eine lokale Adresse (`localhost` / `127.0.0.1` / `::1`), **und** `PGDATABASE` ist die dokumentierte Entwicklungs-DB `fluvo` **oder** endet auf `_test` (z. B. `fluvo_test`). So kann eine entfernte oder produktive Datenbank nie getroffen werden.
- **Keine erreichbare DB → lauter Fehler**, kein stilles Überspringen (siehe oben).

### Woher der Verbindungs-Pool seine Zugangsdaten nimmt

Der Datenbank-Pool wird in `packages/db/src/pool.ts` erst beim ersten Zugriff gebaut; die Umgebung wird dabei einmal mit Zod geprüft (`resolvePoolConfig`):

- **Im Betrieb** sind `PGHOST`, `PGPORT`, `PGDATABASE`, `FLUVO_APP_USER`, `FLUVO_APP_PASSWORD` **Pflicht — ohne Default**. Fehlt ein Wert, scheitert der Start **laut** und nennt die fehlenden Variablennamen (nie Werte/Geheimnisse). Es gibt **keinen** stillen Rückfall auf eine Default-Datenbank oder ein leeres Passwort (`.claude/rules/security.md`).
- **Sichere lokale Test-Defaults** (u. a. DB `fluvo_test`, Benutzer `fluvo_app`) gelten **nur**, wenn ein echtes Testkennzeichen gesetzt ist: `VITEST=true` **oder** `NODE_ENV=test`. Ein leer gesetztes `VITEST` zählt bewusst **nicht**.
- `FLUVO_PG_POOL_MAX` ist eine **interne, nicht exportierte** Stellschraube für die Pool-Größe. Sie dient den Tests, die Pool-Größe auf 1 zu setzen (damit der Zwei-Tenant-Test über **dieselbe** Verbindung prüft, dass kein Tenant-Kontext überläuft), ohne den Pool selbst zu exportieren.
- **Zeit-Schranken der Verbindung (seit AP-018):** `FLUVO_LOCK_TIMEOUT_MS` (Standard **5000** = 5 s) und `FLUVO_STATEMENT_TIMEOUT_MS` (Standard **15000** = 15 s) werden als Server-Startoptionen jeder Laufzeit-Verbindung gesetzt. Dadurch hängt eine Pflege-/Bestellaktion nie endlos an einer Zeilensperre, sondern scheitert nach wenigen Sekunden **laut** (SQLSTATE 55P03), und ein Ausreißer-Statement wird nach 15 s abgebrochen. Beide Werte sind positive Ganzzahlen (0 ist bewusst unzulässig, wäre „unbegrenzt"); die DB-Tests setzen ein kurzes `lock_timeout`, um die Sperr-Grenze nachzuweisen. `FLUVO_QUERY_TIMEOUT_BUFFER_MS` (Standard **5000**) ist der Aufschlag für das Limit im Client (`statement_timeout` + Aufschlag); antwortet eine Verbindung bis dahin nicht, wird sie verworfen. Auch diesen Wert verkürzen nur Tests.

---

## 7. Wo was liegt

| Ordner | Inhalt |
|---|---|
| `apps/api` | die Server-Anwendung (Fastify): Routen für Anmeldung, Einladungen, Personal, Bestellungen, Schichten, Abschlüsse in `src/routes/`; die Vorführung in `demo/` |
| `packages/core` | der Kern — die Fachlogik (Zustandsmaschine, Regeln) |
| `packages/schemas` | die Datenformen, einmal zentral definiert (mit Zod, dem Werkzeug zum Prüfen von Eingaben) |
| `packages/db` | der Datenbank-Zugang |
| `packages/modules/*` | die Fachmodule (z. B. `intake`, `voice`, `kitchen`). Ein Modul importiert nur `core`, `schemas`, `db` — nie ein anderes Modul (die Grenzregel, geprüft mit `pnpm depcruise`) |

Genaueres zur Struktur steht im Briefing, Abschnitt §5.1 (`docs/briefing.md`).

---

## 8. Wenn etwas klemmt

**„Datenbank nicht erreichbar" oder `pnpm test:db` bricht ab:**
Starte Docker Desktop und dann die Datenbank:

```bash
pnpm db:up
```

**Meldung „Virtualization support not detected":**
Dann fehlt WSL 2. Öffne PowerShell als Administrator und installiere es, danach den Rechner neu starten:

```bash
wsl --install --no-distribution
```

**Eine Datei zeigt im git-Status nur Änderungen, obwohl du nichts geändert hast (nur Zeilenenden):**
Das regelt `.gitattributes` — es erzwingt einheitliche LF-Zeilenenden (die unsichtbaren Zeichen am Zeilenende; Windows und Linux setzen sie unterschiedlich). Wenn eine Datei trotzdem auffällt, hilft in aller Regel `pnpm format`.

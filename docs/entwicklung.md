# Entwicklung — starten, testen, prüfen

Diese Seite erklärt, wie du fluvo auf deinem Rechner zum Laufen bringst, die Tests startest und vor „fertig" alles prüfst. Sie ist für dich geschrieben, nicht für einen Profi-Entwickler. Jeder Fachbegriff bekommt beim ersten Mal einen kurzen Halbsatz Erklärung.

Stand: 2026-10-06. Grundlage sind AP-014 (das Gerüst des Projekts), AP-017 (erste Scheibe Kern: Mandanten-Wände und Event-Log — Migrationen, DB-Tests, Vorführung) und AP-018 (zweite Scheibe: Speisekarte und Preisrechnung — Migration `0001`, Kern-Befehle, Timeouts, Vorführung `demo:ap018`).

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

Reihenfolge in der Praxis: erst `pnpm format`, dann `pnpm typecheck`, `pnpm test`, `pnpm test:db` (bei laufender DB) und `pnpm depcruise`. Wenn etwas rot ist, erst das reparieren — nichts wird passend gemacht, damit es grün wird (siehe `.claude/rules/testing.md` und der Arbeitsablauf in `CLAUDE.md`).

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
> In AP-017 (Phase 5) gemessen: 91 % Zeilen / 75 % Zweige über alle Tests. Dass `pnpm test:coverage` beide Projekte misst, ist als Folgeaufgabe notiert.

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

> **Migrationen nie nachträglich ändern.** Sobald eine Migrationsdatei eingecheckt ist, wird sie nicht mehr bearbeitet (auch nicht der von Hand ergänzte RLS-Teil). Eine Korrektur oder Erweiterung kommt immer als **neue** Migration (`.claude/rules/git.md`).

## 5. Die Vorführung von AP-017

AP-017 hat eine Vorführung, die auf der Konsole zeigt, dass die Mandanten-Wände und das append-only Event-Log halten (DB muss laufen):

```bash
pnpm demo:ap017
```

Das Skript (`packages/db/demo/ap017.ts`) legt Restaurant A und B je mit einem Ereignis an, zeigt, dass A keine Zeile von B sieht, dass ein Versuch, ein Ereignis zu ändern oder zu löschen, scheitert, und dass die laufende Nummer `seq` je Bestellung lückenlos ist. Es nutzt denselben Lösch-Schutz wie die Tests (nur lokale Datenbank).

**Vorführung von AP-018 (Speisekarte und Preisrechnung):**

```bash
pnpm demo:ap018
```

Das Skript (`packages/db/demo/ap018.ts`) legt eine kleine Testkarte an und rechnet „2× Pizza klein" Zeile für Zeile in Cent und Euro mit enthaltener Steuer, führt Archivieren/Wiederherstellen vor, zeigt die Ablehnung der Annahme beim Wiederherstellen (`forbidden`) und dass Restaurant A die Karte von B nicht sieht. Gleicher Lösch-Schutz (nur lokale Datenbank).

**Vorführung von AP-019 (Bestellung / `createOrder`):**

```bash
pnpm demo:ap019
```

Das Skript (`packages/db/demo/ap019.ts`) legt eine Abholbestellung an (Nr. 1, Kanal `voice`) und zeigt Bestellnummer, Status `received`, eingefrorene Position und genau ein Ereignis `order.created` ohne Name/Notiz; ein zweiter Aufruf mit gleichem Idempotenz-Schlüssel liefert dieselbe Bestellung (keine zweite), eine Mitnahme-Bestellung ohne Name legt keine Kundendaten-Zeile an, und ein nicht verfügbarer Artikel ergibt `item_unavailable`. Gleicher Lösch-Schutz (nur lokale Datenbank).

**Vorführung von AP-020 (Lieferung mit Zone, Mindestbestellwert und Öffnungszeit):**

```bash
pnpm demo:ap020
```

Das Skript (`packages/db/demo/ap020.ts`) zeigt die vier Fälle der Vorführung: eine Lieferung in der Zone mit Liefergebühr in der Summe und bestimmter Zone (über PLZ/Ortsteil); eine Adresse außerhalb aller Zonen → `outside_delivery_area`; eine Bestellung unter dem Mindestbestellwert → `below_minimum_order` (die Gebühr zählt nicht mit); und eine Bestellung außerhalb der Öffnungszeit → `closed` (Uhr wird hereingereicht). Gleicher Lösch-Schutz (nur lokale Datenbank).

**Vorführung von AP-021 (Größen, Extras und Aufpreise je Größe):**

```bash
pnpm demo:ap021
```

Das Skript (`packages/db/demo/ap021.ts`) legt eine Position mit Extras an und zeigt, wie der Server den größenabhängigen Aufpreis der gewählten Variante auflöst, `line_total = (Einzelpreis + Σ Aufpreise) × Menge` rechnet und die Extras in `options_snapshot` deterministisch sortiert einfriert; außerdem die Ablehnung `price_missing`, wenn für die gewählte Größe kein Aufpreissatz hinterlegt ist, und dass `not_found` davor gewinnt. Gleicher Lösch-Schutz (nur lokale Datenbank).

**Vorführung von AP-022 (Zustandsmaschine und Endzustände):**

```bash
pnpm demo:ap022
```

Das Skript (`packages/db/demo/ap022.ts`) führt drei Bestellungen in je ein Ende — `delivered`, `ended_unpaid` (ein Beenden **ohne Grund** wird vorher abgelehnt) und `cancelled` — zeigt, dass jeder Rückwärts-Versuch abgelehnt wird (nie stumm) und dass ein wiederholter Übergang wirkungslos ist (`changed:false`, kein zweites Ereignis); am Ende stehen **Schwund (`ended_unpaid`) und Storno (`cancelled`) getrennt gezählt**. Gleicher Lösch-Schutz (nur lokale Datenbank).

## 6. Die Datenbank-Tests im Detail

- **Frischer Aufbau vor jedem Lauf:** Vor dem db-Testprojekt wendet ein globaler Setup-Schritt (`packages/db/test/global-setup.db.ts`) die Migrationen als `fluvo_migrator` an. Er verwirft zuvor die fluvo-Tabellen und baut sie frisch aus den Migrationen auf — so sind die Läufe deterministisch und wiederholbar und hängen nicht an angesammelten Seed-Zeilen. Test-Seeds laufen als `fluvo_migrator`; die eigentlichen Tests verbinden als `fluvo_app` (sonst griffe RLS nicht).
- **Lösch-Schutz (`assertLocalTestDatabase`):** Bevor irgendetwas verworfen wird, prüft eine Schutzfunktion, dass die Ziel-DB wirklich lokal ist. Zwei Bedingungen müssen beide gelten, sonst bricht der Lauf **laut** ab: `PGHOST` ist eine lokale Adresse (`localhost` / `127.0.0.1` / `::1`), **und** `PGDATABASE` ist die dokumentierte Entwicklungs-DB `fluvo` **oder** endet auf `_test` (z. B. `fluvo_test`). So kann eine entfernte oder produktive Datenbank nie getroffen werden.
- **Keine erreichbare DB → lauter Fehler**, kein stilles Überspringen (siehe oben).

### Woher der Verbindungs-Pool seine Zugangsdaten nimmt

Der Datenbank-Pool wird in `packages/db/src/pool.ts` erst beim ersten Zugriff gebaut; die Umgebung wird dabei einmal mit Zod geprüft (`resolvePoolConfig`):

- **Im Betrieb** sind `PGHOST`, `PGPORT`, `PGDATABASE`, `FLUVO_APP_USER`, `FLUVO_APP_PASSWORD` **Pflicht — ohne Default**. Fehlt ein Wert, scheitert der Start **laut** und nennt die fehlenden Variablennamen (nie Werte/Geheimnisse). Es gibt **keinen** stillen Rückfall auf eine Default-Datenbank oder ein leeres Passwort (`.claude/rules/security.md`).
- **Sichere lokale Test-Defaults** (u. a. DB `fluvo_test`, Benutzer `fluvo_app`) gelten **nur**, wenn ein echtes Testkennzeichen gesetzt ist: `VITEST=true` **oder** `NODE_ENV=test`. Ein leer gesetztes `VITEST` zählt bewusst **nicht**.
- `FLUVO_PG_POOL_MAX` ist eine **interne, nicht exportierte** Stellschraube für die Pool-Größe. Sie dient den Tests, die Pool-Größe auf 1 zu setzen (damit der Zwei-Tenant-Test über **dieselbe** Verbindung prüft, dass kein Tenant-Kontext überläuft), ohne den Pool selbst zu exportieren.
- **Zeit-Schranken der Verbindung (seit AP-018):** `FLUVO_LOCK_TIMEOUT_MS` (Standard **5000** = 5 s) und `FLUVO_STATEMENT_TIMEOUT_MS` (Standard **15000** = 15 s) werden als Server-Startoptionen jeder Laufzeit-Verbindung gesetzt. Dadurch hängt eine Pflege-/Bestellaktion nie endlos an einer Zeilensperre, sondern scheitert nach wenigen Sekunden **laut** (SQLSTATE 55P03), und ein Ausreißer-Statement wird nach 15 s abgebrochen. Beide Werte sind positive Ganzzahlen (0 ist bewusst unzulässig, wäre „unbegrenzt"); die DB-Tests setzen ein kurzes `lock_timeout`, um die Sperr-Grenze nachzuweisen.

---

## 7. Wo was liegt

| Ordner | Inhalt |
|---|---|
| `apps/api` | die Server-Anwendung (aktuell nur eine Hülle mit einem `/health`-Endpunkt) |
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

# 0064 · Server-Aufstellung und Deploy-Befehl

- **Status:** angenommen
- **Datum:** 2026-11-16
- **Stufe:** [STACK] — setzt [ADR 0059](0059-pilot-betrieb-server-auslieferung-sicherung.md) (Fragen 2, 3, 6, 7, 9, 10, 11) und [ADR 0062](0062-sicherung-zugang-ort-zeitplan.md) für den Bau um. Keine [FEST]-Entscheidung wird berührt: ein Programm, eine Datenbank, ein Deployment (Regel 1).
- **Entschieden von:** Sirat, 2026-11-16
- **Gegengelesen:** `security-reviewer` (2026-11-16), Auflagen eingearbeitet (Abschnitt 1).
- **Ändert/ergänzt:** [ADR 0059](0059-pilot-betrieb-server-auslieferung-sicherung.md) (Fragen 2, 7, 9, 10, 11), [ADR 0060](0060-fehler-meldeweg-ohne-sentry.md) §7, [ADR 0026](0026-inhaber-zugang-einladung.md).

## Anlass

[AP-155](../arbeitspakete/AP-155-server-aufstellung.md) baut die Server-Aufstellung, [AP-156](../arbeitspakete/AP-156-deploy-befehl.md) den Deploy-Befehl. ADR 0059 hat die Richtung entschieden (Q32 Weg A: kein TLS im internen Netz; Q66 Weg A: Umbau nur im Wartungsfenster) und die konkrete Form dem Bau überlassen; ADR 0062 hat dafür zwei weitere Netze und die Sicherungsrolle ergänzt. Diese ADR hält die von Sirat am 2026-11-16 bestätigte Form fest und bindet die Auflagen des Gegenlesens ein.

## Entscheidung

fluvo läuft als sechs Container auf einem Server, beschrieben in **einer** Compose-Datei (`deploy/server/compose.yml`) mit **sieben Netzen** und festen Subnetzen. Die Datenbank bleibt **ohne TLS im internen Netz** (Q32 Weg A), der Weg zu TLS bleibt über zwei Umgebungsfelder an allen Zugängen offen. Datenbank-Umbauten laufen **nur im Deploy-Befehl außerhalb der Öffnungszeit** über einen eigenen Umbau-Läufer (Q66 Weg A). Das Programm **startet nicht**, wenn die Datenbank fehlt oder Migrationen fehlen. Der Deploy-Befehl ist ein **Bash-Skript auf dem Server** ohne Container mit Docker-Zugriff; „zurück" startet nur die vorige Programmfassung, die Datenbank nie automatisch. Betreiber-Befehle laufen in einem **kurzlebigen ops-Container** mit ausdrücklicher Kennung.

## Überblick

| # | Punkt | Entscheidung |
|---|---|---|
| 1 | TLS zur Datenbank (Q32) | Weg A, begründeter Verzicht intern; offen gehalten über `FLUVO_PG_TLS`/`FLUVO_PG_TLS_CA_FILE` an allen Zugängen |
| 2 | Datenbank-Umbau (Q66) | Weg A, eigener Umbau-Läufer `apps/api/ops/migrate.ts`, Sperrfrist 5 s, nur hinzufügend |
| 3 | Startprüfung | kein Start ohne Datenbank und ohne die erwarteten Migrationen |
| 4 | Aufstellung | `deploy/server/compose.yml`, sieben Netze, feste Subnetze, Härtung, Prüfer `pnpm check:server` |
| 5 | Protokolle | journald, `MaxRetentionSec=14day` als Startwert bis Q10 |
| 6 | Deploy-Befehl | Bash-Skript auf dem Server, Release-Dateien mit Digests, „zurück" nur das Programm |
| 7 | Betreiber-Befehle | kurzlebiger ops-Container, Schranke `FLUVO_OPS_CONTEXT=server-container` + Rechner `db` |
| 8 | Server-Auflage | Auslagerungsdatei (swap) aus oder verschlüsselt |

---

## 1 · TLS zur Datenbank (Q32, Weg A)

Begründeter Verzicht auf TLS zwischen Programm und Datenbank im internen Netz. Es gelten die **fünf Bedingungen** aus ADR 0059 Frage 2 (Datenbank ohne Port nach außen; getrennte Netze mit dem Türsteher nie im Datenbank-Netz; Anmeldung nur per `scram-sha-256` aus dem eigenen Netz, Superuser nur im eigenen Container; Türsteher und Programm ohne Recht, rohen Netzverkehr zu lesen; Programm und Datenbank auf demselben Server). Dazu die **sieben Auflagen des Gegenlesens** (2026-11-16):

1. `cap_drop: ALL` und `no-new-privileges` für **jeden** Container im Datenbank-, Sicherungs- und Proben-Netz, nicht nur Türsteher und Programm; von der CI geprüft.
2. `privileged` und `network_mode: host` verboten; nur der Türsteher hat `ports:` (CI).
3. Feste Subnetze je Netz in der Compose-Datei (nur so greift `pg_hba`); Test: Anmeldung aus falschem Netz scheitert, `fluvo_backup` aus dem Datenbank-Netz scheitert.
4. `password_encryption = scram-sha-256`, keine `trust`/`md5`/`password`-Zeile; Superuser nur über den lokalen Socket, über TCP abgelehnt (Test).
5. Kein `ports:` an Datenbank, Sicherung und Probe; Host-Firewall in der Anleitung.
6. Den Weg zu TLS (verwaltete Datenbank, ADR 0059 Frage 2 Weg C) an **allen vier Zugängen** offen halten: Programm (`pool.ts`), Umbau (`drizzle.config.ts`, heute `ssl: false` fest, und der neue Umbau-Läufer), Sicherung per node-pg und per `pg_dump`/`pg_restore`. Nur „prüfen mit eigener Zertifikatsdatei" ist erlaubt; der Start verweigert bei TLS ohne Zertifikatsdatei oder bei einem Modus, der verschlüsselt ohne zu prüfen.
7. Die Probe hält entschlüsselte Daten im Arbeitsspeicher → Auslagerungsdatei auf dem Server aus oder verschlüsselt, Speichergrenze der Probe (Abschnitt 8).

**Zwei Umgebungsfelder** an allen Zugängen (Programm, Umbau-Läufer, Betreiber-Skripte, Sicherung inklusive `pg_dump`):

- `FLUVO_PG_TLS` = `off` (Standard) | `verify-full`. Jeder andere Wert → Start verweigert.
- `FLUVO_PG_TLS_CA_FILE` = Pfad zur Zertifikatsdatei. Pflicht bei `verify-full`, verboten bei `off`, nicht lesbar → Start verweigert. Meldungen nennen nur Feldnamen, nie Pfad oder Inhalt.
- `off` heißt ausdrücklich `ssl: false` bzw. `PGSSLMODE=disable` (sonst zöge node-pg oder libpq einen Modus aus der Umgebung). `verify-full` heißt Zertifikatsprüfung samt Rechnername, nie „verschlüsseln ohne prüfen".
- Die **Proben-Instanz** ist immer lokal im Proben-Netz und läuft **ausdrücklich ohne TLS**.

Der Sicherungs-Container prüft diese Felder mit einer **eigenen kleinen Prüfung** (Importregel ADR 0062 D4: `apps/backup` importiert nie `packages/db`), nach denselben Regeln. Das ist eine **bewusste Ausnahme von „eine Definition je Datenform"** — begründet durch die Importgrenze zwischen Sicherung und Datenbank-Paket.

## 2 · Datenbank-Umbau (Q66, Weg A)

Umbauten laufen **nur im Deploy-Befehl, nur außerhalb der Öffnungszeit**, in einem eigenen kurzlebigen ops-Container. Dafür ein eigener Umbau-Läufer `apps/api/ops/migrate.ts`: er wendet die Migrationen mit dem Migrator von `drizzle-orm` an (`drizzle-orm/node-postgres/migrator`) — **dasselbe Ledger** `drizzle.__drizzle_migrations` wie drizzle-kit, **keine neue Abhängigkeit**, und im ops-Image ist drizzle-kit damit nicht mehr nötig.

- Sperrfrist `lock_timeout` = **5 Sekunden** (`FLUVO_MIGRATE_LOCK_TIMEOUT_MS`, Standard 5000): bekommt der Umbau die Sperre nicht, bricht er ganz ab, nichts ist geändert, die alte Fassung läuft weiter.
- Anweisungsfrist = **15 Minuten** (`FLUVO_MIGRATE_STATEMENT_TIMEOUT_MS`, Standard 900000).
- **Regel für alle künftigen Umbauten: nur hinzufügen** — nichts in einem Schritt umbenennen oder entfernen. Nur so läuft die vorige Programmfassung nach einem „zurück" mit der umgebauten Datenbank weiter.
- Weg B (große Indizes ohne Sperre, `CREATE INDEX CONCURRENTLY`) kommt später nach ADR 0059, sobald ein Umbau auf dem Testserver spürbar lange sperrt.

## 3 · Startprüfung

Das Programm **startet nicht**, wenn die Datenbank nicht erreichbar ist oder Migrationen fehlen:

- Soll-Stand = das Journal im Image (`packages/db/migrations/meta/_journal.json`), Ist-Stand = das Ledger `drizzle.__drizzle_migrations`. Fehlt ein Soll-Eintrag → Abbruch, Exit 1 (Docker startet neu). **Mehr** in der Datenbank ist erlaubt, weil nach einem „zurück" auf die vorige Fassung die Datenbank schon weiter sein darf.
- Das Programm-Image behält dafür nur das Journal, nicht den ganzen Migrationsordner.
- Eine **neue Migration** gibt `fluvo_app` nur **Leserecht** auf das Ledger (`GRANT USAGE ON SCHEMA drizzle`, `GRANT SELECT ON drizzle.__drizzle_migrations`). Begründung zu Regel 6: eine tenant-freie Tabelle, nur gelesen, kein Schreib-, Änderungs- oder Anlegerecht — das schwächt die Zeilen-Sicherheit nicht.

## 4 · Aufstellung (`deploy/server/`)

**Sieben Netze mit festen Subnetzen** (nur so greift `pg_hba`; nur `public` mit IPv6):

| Netz | Subnetz | intern | Mitglieder |
|---|---|---|---|
| `public` | 10.157.0.0/24 + IPv6 ULA | nein | proxy |
| `edge` | 10.157.1.0/24 | nein | proxy (feste Adresse), app |
| `database` | 10.157.2.0/24 | ja | app, db |
| `backup` | 10.157.3.0/24 | ja | db, backup |
| `probe` | 10.157.4.0/24 | ja | backup, backup-probe |
| `backup-egress` | 10.157.5.0/24 | nein | backup |
| `migrate` | 10.157.6.0/24 | ja | db, ops |

Sechs Dienste in `deploy/server/compose.yml`: `proxy` (Traefik), `app`, `db` (PostGIS), `backup`, `backup-probe` (Daten nur im Arbeitsspeicher) und `ops` (nur über `docker compose run --rm ops …`); seit dem Nachtrag 2026-12-24 dazu `backup-open`. Nur `proxy` hat `ports:`. Jeder Dienst ist gehärtet (nie Root, `cap_drop: ALL`, `no-new-privileges`, `read_only` mit `tmpfs`, Speichergrenze, kein Docker-Socket). Die Datenbank liest eine eigene `pg_hba.conf`: jede Rolle nur aus ihrem Netz per `scram-sha-256` — `fluvo_app` aus `database` (und aus `migrate`, weil die Betreiber-Skripte auch die Laufzeitrolle nutzen), `fluvo_migrator` nur aus `migrate`, `fluvo_backup` nur aus `backup` —, danach `reject` für alles andere. Das Programm kann sich so auch mit gestohlenem Passwort nie als Umbau-Rolle anmelden; das ist die Grundlage von Q32 Weg A. **Geheimnisse** kommen per `env_file` je Dienst (Hinweis in der Anleitung: in `docker inspect` sichtbar — der Server-Zugang bleibt der Schutz). Das Türsteher-Zertifikat holt eine **eigene statische Traefik-Datei**; die Domain-Bindung kommt später mit der Domain.

Geprüft wird mit `pnpm check:server` (Compose, `pg_hba`, Traefik-Datei, Host-Dateien, Beispiel-Geheimnisse, Image-Pins) und einem Integrationslauf `pnpm check:server-stack` (stellt die ganze Aufstellung mit Wegwerf-Geheimnissen auf und prüft Gesundheit, Rollen und Netzgrenzen). **Host-Dateien** unter `deploy/server/host/`: `daemon.json` (journald als Treiber, kein userland-proxy, `no-new-privileges`) und ein journald-Drop-in (Abschnitt 5). Das Anwenden auf dem Server ist Handarbeit nach Anleitung.

## 5 · Protokolle (ADR 0060 §7 umgesetzt)

journald ist der Docker-Protokolltreiber. Protokolle mit IDs werden zusätzlich **nach Zeit** gelöscht: `MaxRetentionSec=14day` als **Startwert** im journald-Drop-in, bis Q10 (Anwalt) die Höchstdauer klärt.

## 6 · Deploy-Befehl (Bau folgt im nächsten Paket)

Als Entscheidung festgehalten; die Einzelheiten überlässt diese ADR dem Bau (AP-156):

- Ein **Bash-Skript auf dem Server**, nur über die Docker-CLI. **Kein Container mit Docker-Zugriff.**
- Zwei Release-Dateien mit Digests: `release.env` (aktuell) und `release.previous.env` (vorige Fassung).
- „Zurück" startet **nur die vorige Programmfassung**. Die **Datenbank wird nie automatisch zurückgespielt** (Regel 7, ADR 0059 Frage 3).

## 7 · Betreiber-Befehle auf dem Server

Betreiber-Skripte (`create-tenant`, `onboard`, `register-printer`, `requeue-dispatch`, der neue `migrate`) laufen auf dem Server in einem **kurzlebigen ops-Container** aus demselben Image. Die Schranke `apps/api/ops/local-database.ts` erlaubt wie bisher nur lokale Rechner; **zusätzlich** den Rechner `db` **nur**, wenn `FLUVO_OPS_CONTEXT=server-container` gesetzt ist. Jeder andere Wert dieser Kennung wird abgelehnt (Nachtrag zu ADR 0026).

## 8 · Server-Auflage

Die Auslagerungsdatei (swap) auf dem Server ist **aus oder verschlüsselt**, weil die Proben-Instanz entschlüsselte Daten im Arbeitsspeicher hält (ADR 0062). Steht im Kopf von `deploy/server/compose.yml` und in `docs/entwicklung.md`, ebenso die Firewall (Auflage 5).

---

## Prüfung gegen die zehn Regeln und die Prüfliste

| Punkt | Ergebnis |
|---|---|
| Regel 1 · ein Monolith, eine DB, ein Deployment | eingehalten — ein Programm-Container, eine Datenbank, eine Compose-Datei, ein Deploy-Befehl. Türsteher, Sicherung, Probe, Umbau-Läufer und ops sind Betrieb, kein zweiter fluvo-Dienst. |
| Regel 2 · Modulgrenze | eingehalten — `apps/backup` prüft TLS mit eigener Definition statt `packages/db` zu importieren (ADR 0062 D4). |
| Regel 3, 4, 5, 9 | nicht berührt. |
| Regel 6 · Mandantentrennung | `fluvo_app` bekommt nur Leserecht auf das Ledger (tenant-frei, nur lesen); `pg_hba` erzwingt Rolle und Netz; RLS unverändert. |
| Regel 7 · Event-Log unveränderlich | Umbauten fügen nur hinzu; die Datenbank wird nie automatisch zurückgespielt. |
| Regel 8 · keine Personendaten in Logs | TLS-Meldungen nennen nur Feldnamen, nie Pfad oder Inhalt; Protokolle mit IDs verfallen nach Zeit (Abschnitt 5). |
| Regel 10 · Anbieter hinter Adaptern | der Weg zur verwalteten Datenbank bleibt über die TLS-Felder offen; Türsteher und Hoster über Standards angebunden. |
| Prüfliste 7 · Internetausfall | unberührt (ADR 0013). |
| Prüfliste 8 · bewegliche Teile | neu: sieben Netze, ein Umbau-Läufer, ein Deploy-Skript, Host-Dateien. Keine neue Abhängigkeit (Umbau-Läufer nutzt den vorhandenen drizzle-orm-Migrator), kein neuer Dienstleister. |

## Folgen

- **Einfacher:** ein Ablauf für Umbau, Start und „zurück"; der Weg zu TLS bleibt an allen Zugängen offen, ohne ihn heute zu betreiben; die Aufstellung wird maschinell geprüft.
- **Schwerer:** sieben Netze und feste Subnetze müssen zusammenpassen; der Sicherungs-Container trägt eine zweite TLS-Prüfung; die swap-Auflage ist Handarbeit auf dem Server.

## Wann neu bewerten

- Die Datenbank zieht auf einen eigenen Server oder zu einem verwalteten Dienst → TLS Pflicht, Netze und Rollen neu (ADR 0059, ADR 0062).
- Ein Umbau sperrt auf dem Testserver spürbar lange → Q66 Weg B (`CREATE INDEX CONCURRENTLY`).
- Updates müssen in der Öffnungszeit möglich sein → Wechsel ohne Unterbrechung, Umbau in Schritten.
- Q10 beantwortet die Höchstdauer der Protokolle → `MaxRetentionSec` anpassen.

## Was nicht geklärt ist

- Die Höchstdauer der Protokolle (Q10, Anwalt); `14day` ist ein Startwert.
- Ob der Server eine Auslagerungsdatei hat und wie sie verschlüsselt wird (Anleitung, AP-152/AP-155).
- Die Einzelheiten des Deploy-Befehls (Abschnitt 6, AP-156).

## Nachtrag 2026-11-17 — Form des Deploy-Befehls und Domain-Bindung (AP-156)

**Zu Abschnitt 6 (Form des Befehls).** `deploy/server/deploy.sh <release-datei>` und `deploy/server/rollback.sh`, Gemeinsames in `lib.sh`, nur Docker-CLI mit Compose. Der **Zustand** liegt in `FLOVU_DEPLOY_STATE_DIR` (`release.env`, `release.previous.env`, `deploy.log`, Sperre per `flock`); Compose liest ihn und die Server-Umgebungsdatei `FLOVU_DEPLOY_ENV_FILE`. Die **Release-Datei** (drei Images nach `@sha256`-Digest) wird nur zeilenweise geprüft, nie als Skript gelesen. Das **Lebenszeichen** läuft im **Türsteher-Container** gegen `/api/health` unter dem echten Rechnernamen (`FLOVU_PUBLIC_HOST`), nicht über Loopback (ADR 0061). Bei fehlendem Lebenszeichen fällt der Befehl auf die vorige Fassung zurück; die Datenbank wird nie zurückgespielt. `--no-pull` und `--allow-swap` sind nur für einen Wegwerf-„Server". Nachweis: Vitest-Einheitstests und `pnpm check:deploy`.

**Domain-Bindung (Sirat, 2026-11-17).** Test und Produktion liegen unter derselben Domain (`test.flovu.de`, später z. B. `app.flovu.de`); für den Browser dieselbe Site. Deshalb bindet `FLOVU_PUBLIC_HOST` den Rechnernamen an **Türsteher und Programm**: der Türsteher mit `Host()`-Regeln, `sniStrict: true` und TLS ≥ 1.2 (`minVersion: VersionTLS12`); das Programm weist Anfragen mit fremdem `Host` mit **421** ab (Ausnahme nur der Loopback-Socket für die Sonde). Das Sitzungs-Cookie trägt den Präfix `__Host-` (`__Host-fluvo_session`, host-only, kein `Domain`, `Secure`, `Path=/`), damit ein Nachbar-Server der Produktion kein Cookie unterschieben kann.

## Nachtrag 2026-11-20 — Betreiber-Container ohne Protokoll (zu Abschnitt 5)

**Entscheidung (Sirat, 2026-11-20).** Der Dienst `ops` läuft mit `logging: driver: none`; seine Ausgabe geht nur an den Aufrufer, weil sie Einladungs-Links und Drucker-Schlüssel enthalten kann (`rules/security.md`: Tokens nie loggen). Alle anderen Dienste haben keinen eigenen `logging`-Eintrag und bleiben beim journald des Docker-Dienstes. `pnpm check:server` erzwingt beides: bei `ops` genau `driver: none`, bei allen anderen keinen eigenen Eintrag.

**Folge, bewusst in Kauf genommen.** Der Umbau-Schritt des Deploy-Befehls läuft im `ops`-Container; auch seine Ausgabe steht nicht mehr im journald. Es bleibt, was `deploy/server/deploy.sh` selbst festhält: je Lauf nach der Vorprüfung eine Zeile in `deploy.log` im Zustandsordner (Zeit, `deploy`, `ok` oder `fehler`, die drei Image-Digests, Zahl der angewandten Migrationen oder `unbekannt`). Die festen Zeilen des Umbau-Läufers („Umbau fertig: N …“, „Abbruch: …“ mit Klasse und SQLSTATE) gibt der Befehl nur an den Aufrufer weiter.

**Wann neu bewerten:** wenn ein Betreiber-Befehl eine Spur auf dem Server braucht.

## Nachtrag 2026-12-14 — Befehle der Telefon-KI im Programm-Container (zu Abschnitt 7)

**Anlass.** `sync-voice-agent` und `publish-voice-agent` rufen Retell. Der Container `ops` hängt nur am internen Netz `migrate`, hat keinen Ausgang ins Internet und bekommt weder `FLOVU_PUBLIC_HOST` noch den Verwaltungs-Schlüssel. Auf dem Server liefen die Befehle dort nie.

**Festlegung (Code-Ansage Sirat, 2026-12-14).** Genau diese zwei Befehle liegen zusätzlich im Programm-Image und laufen per `exec` im laufenden Programm-Container, mit `FLOVU_OPS_CONTEXT=server-container` nur für diesen Aufruf. Sie arbeiten als `fluvo_app` unter `withTenant`. Die Dateiliste steht in `tools/image-check/image-check.mjs` (`VOICE_AGENT_COMMAND_FILES`); jedes andere Betreiber-Skript lehnt die Image-Prüfung im Programm-Image weiter ab. Kommt der Konto-Befehl aus [ADR 0071](0071-betreiber-zugang.md) §7 dazu, wird die Liste gezielt erweitert, nie der Ordner `apps/api/ops` als Ganzes kopiert. Ihre Ausgabe geht nur an den Aufrufer und enthält keine Schlüssel.

**Verworfen.** Ausgang ins Internet und Verwaltungs-Schlüssel für `ops`: Dieser Container hält das Migrator-Passwort, er soll nichts nach außen senden können.

## Nachtrag 2026-12-24 — Öffnen einer Sicherung ohne Protokoll (zu Abschnitten 4 und 5)

**Status:** angenommen (Sirat, 2026-12-24; Vorschlag `architect`).

**Anlass.** Im Ernstfall schreiben `decrypt` und `register-decrypt` den Klartext nach stdout, für die Leitung zum nächsten Befehl. Liefen sie im Dienst `backup`, schriebe Docker diese Ausgabe ins journald (Regel 8, ADR 0062 „nie auf der Platte“).

**Festlegung.** Ein siebter Dienst `backup-open` aus dem Sicherungs-Image, nur einzeln gestartet: ohne Protokoll, ohne Netz, ohne Umgebungsdatei, der Sicherungsordner nur lesend. `check:server` erzwingt genau das, `check:restore` benutzt ihn. Der Dienst `backup` lehnt beide Befehle ab (`wrong_service`); Holen bleibt bei ihm, weil es den Ausgang braucht und nur Namen und Zahlen ausgibt. Beim Einspielen steht `log_min_messages=panic` in der Verbindung von `pg_restore`: Postgres schriebe eine gescheiterte Zeile sonst mit Inhalt in sein Protokoll. Kein neues Image, keine neue Abhängigkeit.

## Nachtrag 2026-12-24 — Erster Start ohne echtes Zertifikat (zu Abschnitt 4 und zum Nachtrag 2026-11-17)

**Status:** angenommen (Sirat, 2026-12-24; Vorschlag `architect`).

**Anlass.** Zeigt die Adresse noch nicht auf den Server, stellt keine Zertifikatsstelle eines aus, und der Türsteher mit strenger SNI (`sniStrict` bleibt) antwortet nicht: Das Lebenszeichen des ersten Deployments scheitert.

**Festlegung.** `deploy/server/temporary-certificate.sh create` legt vor dem ersten Start ein selbst ausgestelltes Wegwerf-Zertifikat für beide Rechnernamen aus `server.env` neben die Wege des Türstehers. `remove` löscht es, erstellt den Türsteher neu und gilt nur als erfolgreich, wenn er danach mit einem Zertifikat der Zertifikatsstelle antwortet. `check:deploy` geht diesen Weg beim ersten Start und prüft den Wechsel gegen eine selbst geschriebene ACME-Attrappe, die nur in der Probe läuft: Solange das Wegwerf-Zertifikat liegt, fragt der Türsteher nicht an, danach holt er eines. Die Einstellungen des Türstehers in Produktion ändern sich nicht.

**Verworfen.** Strenge SNI lockern; DNS-Prüfung (DNS-Zugang auf dem Server); altes Zertifikat mitsichern (privater Schlüssel am zweiten Ort).

**Ungeprüft** bleibt die Ausstellung durch Let's Encrypt selbst; das zeigt erst ein echter Server.

## Nachtrag 2026-12-24 — Stand festhalten und alte Fassungen aufräumen (zu Abschnitt 6 und zum Nachtrag 2026-11-17)

**Status:** angenommen (Sirat, 2026-12-25).

**Anlass.** `deploy.sh` löschte bisher nie etwas: Jede Auslieferung ließ ihre drei Images liegen, bis die Platte voll war und von Hand aufgeräumt werden musste (Notfallplan Fall D). Welche Fassung läuft und seit wann, stand nur verstreut in `deploy.log`.

**Festlegung.**

- `deploy.sh` und `rollback.sh` enden nach Erfolg mit einer Zeile `Stand: <Auslieferung|Rückweg> <Zeit in UTC> app=… ops=… backup=…`; Zeit und Images stammen aus ihrer eigenen Zeile in `deploy.log`, keine zweite Quelle. `status.sh` zeigt denselben Stand jederzeit, nur lesend: keine Sperre, kein Docker, kein Pfad in der Ausgabe.
- Vor dem Start einer Fassung legen beide Skripte `release.switching` in den Zustandsordner und löschen sie, sobald feststeht, was läuft. Bricht ein Lauf dazwischen ab, nennt `status.sh` keinen Stand, sondern `Stand: offen …` mit Ende 1. Lässt sich die Datei nicht schreiben (volle Platte), startet nichts; das gilt auch für den Rückweg.
- Nach einer **erfolgreichen** Auslieferung bleiben drei Fassungen: die laufende, die vorige (Rückweg) und eine davor. Ältere Images von Programm, `ops` und Sicherung entfernt `deploy.sh` mit `docker image rm`, ohne Zwang. Die Reihenfolge kommt nur aus `deploy.log`, jüngste Zeile zuerst; erfolgreiche Läufe zählen, auch Rückwege. In Frage kommen nur Images, die dort stehen — nie Datenbank oder Türsteher —, und nie eines, das ein Container benutzt.
- Ist eine Zeile von `deploy.log` nicht in der Form, die das Skript schreibt, oder passen `deploy.log` und die Release-Dateien nicht zusammen, wird nichts gelöscht. Ein Fehler beim Aufräumen nimmt der Auslieferung nichts: Sie endet mit „Fertig mit Warnung“ und nennt den Grund. Nach einer gescheiterten Auslieferung und beim Rückweg wird nichts gelöscht.
- „Zurück“ bleibt bei der vorigen Fassung (Abschnitt 6). Die dritte ist nur ein Puffer; einen Befehl für sie gibt es nicht.

**Verworfen.** `docker image prune -a` oder `docker system prune`: träfe fremde Images und solche, die ein angehaltener Container hält. Reihenfolge nach dem Alter der Images: Eine wieder ausgelieferte frühere Fassung trüge ihr altes Datum.

**Nachweis.** Einheitstests in `tools/deploy-check` (Nachbau des Servers) und `pnpm check:deploy` mit fünf Fassungen gegen echtes Docker.

## Nachtrag 2026-12-25 — Dritter Befehl der Telefon-KI im Programm-Container (zum Nachtrag 2026-12-14)

**Status: angenommen (Sirat, 2026-12-25).** `restore-voice-agent` (ADR 0068, Nachtrag 2026-12-25) fragt Retell und läuft deshalb wie `sync-voice-agent` und `publish-voice-agent` im laufenden Programm-Container, mit denselben Grenzen. `VOICE_AGENT_COMMAND_FILES` ist um genau seine Dateien erweitert.

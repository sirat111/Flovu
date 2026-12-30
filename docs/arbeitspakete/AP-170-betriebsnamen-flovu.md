# AP-170 · Umgebungsvariablen `FLUVO_*` → `FLOVU_*` mit Startsperre; Gespeichertes bleibt

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-16
- **Phase:** Vorführen und Sichern
- **Rang:** 2.93945 — Notwendigkeit: nach AP-155, vor AP-156; vor AP-156 läuft kein Server, also nie einer mit alten Namen (Sirat, 2026-11-16)
- **Epic:** AP-166
- **In Arbeit seit:** 2026-11-17 · **Fertig am:** 2026-11-17

## Ziel

> Als Betreiber will ich, dass die Einstellungen „flovu“ heißen, ohne dass eine alte Einstellung still ignoriert wird oder Daten verloren gehen.

Teil D, erste Scheibe. Grundsatz nach ADR 0063 (Empfehlung): **Was nur Konfiguration ist und bei jedem Start neu gelesen wird, wird umbenannt. Was gespeichert ist, in eingecheckten Migrationen steht oder woran ein Wächter echte Daten erkennt, behält `fluvo`.** Images, Türsteher und Repo-Name folgen in [AP-172](AP-172-images-tuersteher-flovu.md). Die Tabelle „Bleibt `fluvo`“ unten gilt für ganz Teil D.

**Vorführung:** Entwicklung und Pilot-Kopie starten mit den neuen Variablen; ein Start mit einer alten Variable bricht mit einer Meldung ab, die nur Namen nennt. Die Pilot-Kopie zeigt danach dieselbe Speisekarte; `pnpm db:backup` läuft.

## Einordnung

- **Berührt:** Regel 6 (Rollen und RLS unverändert), Regel 7, „Migrationen nie ändern“ · [STACK] ADR 0059, 0061, 0062 · Hook-Wächter für Pilot-Daten (`.claude/hooks/lib.mjs`, `pre-bash-guard.mjs`)
- **Business Brain:** keine
- **Nicht Teil dieses Pakets:** Images, Türsteher, Repo (AP-172); Paketnamen (AP-169); sichtbare Texte (AP-167).

## Vorbedingungen

- ADR 0063 angenommen, Anwaltsprüfung positiv (2026-11-16).
- **Kein offener Zweig ändert Umgebungsvariablen**, Compose, CI, `deploy/` oder `tools/throwaway-db`. AP-154, AP-155, AP-157 und die Wegwerf-Datenbank (AP-160) sind gemergt (#176–#183). Stand 2026-11-16 offen: **PR #187** (AP-155, Sicherungs-Image in der CI; berührt `image-build.yml` und `tools/image-check`). Er wird vor Phase 2 gemergt, dieser Zweig danach neu auf `main` gesetzt. AP-156 beginnt erst nach dieser Scheibe.
- **Zeitpunkt:** AP-155 wird fertig gebaut, dann AP-170, dann AP-156 (Sirat, 2026-11-16: „AP-155 fertig, dann 170“). Vor AP-156 läuft kein Server, also nie einer mit alten Namen. Die Vorlagen aus AP-155 werden hier mit umgestellt; es gibt keinen Deploy über die Umbenennung.

## Übergang und Risiken

| Was | Übergangsweg | Risiko, wenn man es falsch macht |
|---|---|---|
| 66 Variablen `FLUVO_*` (Programm, `packages/db`, `apps/backup`, `apps/api/ops`, Demo und Seed, `drizzle.config.ts`, `tools/*.mjs`, Vite `FLUVO_APP_VERSION` als Build-Argument, `ENV` und Konstante, e2e `FLUVO_E2E_PORT`; `docker-compose.yml`, `.github/workflows/*.yml`, Init-Skripte `20-fluvo-roles.sh` und `30-fluvo-backup-role.sh`, `throwaway-db.mjs`) | Harter Wechsel in einem Commit. Die Init-Skripte behalten ihren Dateinamen, lesen aber die neuen Variablen; bestehende Volumes brauchen dafür nichts (sie laufen nur beim ersten Anlegen). | **Alte `.env` brechen laut** bei Pflicht-Variablen und in Compose (`:?`), **still** bei allen mit Vorgabewert: `FLUVO_TRANSPORT` fällt auf `direct` (ADR 0061), Zeitlimits in `packages/db/src/pool.ts`, Fristen, Lock-Modus und Zeitplan der Sicherung (`apps/backup/src/config.ts`), Meldeweg auf `log` (`apps/api/src/error-report/env.ts`), `FLUVO_APP_VERSION` auf „dev“. |
| **Startsperre** | Jeder Einstieg prüft eine **feste Liste** der alten Namen (kein Präfix — `FLUVO_BUSINESS_BRAIN` aus Sirats Umgebung für den Sitzungs-Hook darf keinen Server stoppen) und bricht mit Liste der Namen ab, ohne Werte. Einstiege einzeln im Plan. Für den Türsteher (liest `FLUVO_HSTS_SECONDS`, `FLUVO_PUBLIC_HTTPS_PORT` ohne eigenen Code; HSTS fiele still auf 1 Tag) prüft der Deploy-Befehl die Umgebungsdatei. Die Sperre bleibt dauerhaft (Sirat, 2026-11-16) und steht deshalb auf der Liste „bleibt“. | Ohne Sperre läuft alles mit Vorgaben weiter und niemand merkt es. |
| Hook-Sperre `FLUVO_BACKUP_DIR` (`.claude/hooks/pre-bash-guard.mjs`) | In der Übergangszeit **beide** Namen sperren. | Agenten dürften Sicherungen lesen; was ein Agent liest, geht an den KI-Anbieter. |
| Filter in `tools/throwaway-db/throwaway-db.mjs` (wirft `FLUVO_*` hinaus) | Beide Präfixe filtern. | Eine Wegwerf-Datenbank zielte auf die echte. |
| `.env`-Dateien in Entwicklung, Pilot-Kopie, Worktrees, Testserver; `.env.example` | Sirat stellt mit `pnpm env:rename <datei>` um (Schritt 5). Agenten lesen `.env*` nicht. GitHub hat nichts umzustellen: Die Workflows nutzen keine `secrets.`/`vars.` mit `FLUVO_`-Namen, nur `env:`-Werte in der YAML-Datei. | Halb umgestellte Datei → stille Vorgaben, siehe oben. |

## Bleibt `fluvo` (für ganz Teil D)

| Name | Warum er bleibt | Falls doch umbenannt: Weg und Risiko |
|---|---|---|
| Rollen `fluvo_app`, `fluvo_migrator`, `fluvo_backup`, `fluvo_probe` | Migrationen vergeben Rechte wörtlich an `"fluvo_app"` (z. B. `0000_narrow_wolfsbane.sql`); jede frische Datenbank (Tests, CI, Image-Prüfung, neuer Server) braucht die Rolle unter diesem Namen. Prüf-Abfragen der Sicherung (`security-catalogue.sql`, `source.ts`, `probe.ts`) nennen sie beim Namen. | **Praktisch ausgeschlossen.** `ALTER ROLE … RENAME` trägt die Rechte mit (SCRAM-Passwort bleibt, MD5 ginge verloren), wirkt aber auf die ganze Instanz. Eine zusätzliche Gruppe `fluvo_app` für alte Migrationen hilft nicht: die Laufzeitrolle ist NOINHERIT und erbte nichts; die Prüf-Abfragen prüften still die falsche Rolle; frische und umbenannte Datenbanken liefen auseinander. |
| Datenbanken `fluvo`, `fluvo_pilot`, `fluvo_test`, `fluvo_image_check`, `fluvo_throwaway_test`, `fluvo_demo`, `fluvo_pilot_restore_*` | Lösch-Schutz und Pilot-Wächter (`tools/db-guard`, `tools/pilot-db`, `assert-local-db.ts`) erkennen sie am Namen. | `ALTER DATABASE … RENAME` je Umgebung; ein Wächter, der den neuen Namen nicht kennt, lässt eine Pilot-Datenbank löschen (Q33). |
| Compose-Projekt `fluvo`/`fluvo-pilot`, Volume `fluvo-pgdata`, Netz `fluvo_default` | Docker leitet Volume- und Netznamen vom Projekt ab. | Neuer Projektname = **neue, leere Datenbank**. Ein fest eingetragener Volume-Name wäre noch gefährlicher: `docker-compose.yml` gilt für Entwicklung **und** Pilot-Kopie, die Pilot-Kopie hängte nach `git pull` das Volume der Entwicklung ein. Wenn je, dann `${COMPOSE_PROJECT_NAME:-fluvo}_fluvo-pgdata`. |
| Ordner `Projekte\fluvo`, `fluvo-pilot`, `fluvo-sicherung`, `.fluvo-certs`; Hook-Muster `/fluvo[-_]pilot/`, `/fluvo-sicherung/` (`.claude/hooks/lib.mjs`) | Die Wächter erkennen Pilot-Daten am Namen; der Pfad des Hauptordners steckt im Agenten-Gedächtnis. | Muster mechanisch mit den Tests umbenannt → Tests grün, Schutz weg. |
| Cookie `fluvo_session` | Unsichtbar für Nutzer. | Außerhalb der Öffnungszeit umstellen, alle melden sich einmal neu an; „beide lesen“ müsste auch beim Abmelden beide löschen (`routes/auth.ts`). |
| Browser-Speicher: `fluvo.device-code`, `fluvo.theme`, IndexedDB `fluvo-outage`, `fluvo.outage-snapshot.*` (auch `…removal-owed`), `fluvoSheet`, `fluvoOwnerArea` | Unsichtbar; Service-Worker-Caches tragen kein `fluvo`. | Ohne Übernahme verliert jedes Tablet Geräte-Anmeldung und Ausfall-Stand; ein offenes Löschen würde vergessen, Kundendaten blieben auf dem Gerät. IndexedDB lässt sich nur kopieren und löschen; alter und neuer App-Stand laufen beim Update nebeneinander. |
| Sicherungsdateien `fluvo-<db>-<zeit>.dump.age`, `fluvo_pilot-<zeit>.dump`; S3-Bucket und Präfix | Aufbewahrung erkennt Dateien am Präfix (`apps/backup/src/retention.ts`); unter Objektsperre lässt sich nichts umbenennen. | Alte Dateien würden nie gelöscht, die Höchstdauer (Q10) überschritten. |
| Sperr-Schlüssel in `apps/backup/src/database/source.ts` | Alter und neuer Container müssen sich beim Deploy gegenseitig ausschließen. | Darf sich nie ändern (nur der Kommentar). |
| Werkzeug-Reste: Labels und Präfixe `fluvo.throwaway-db.*`, `fluvo-throwaway-db-`, `fluvo-image-check-`, `fluvo-proxy-check-`, `fluvo-demo-backup-` | Die Werkzeuge räumen alte Reste am Namen ab. | Umbenannt bleiben alte Container liegen. |
| CloudPRNT-Bereich `realm="fluvo"` | Nur im Protokoll des Druckers. | Gering; vorher am Gerät prüfen. |

## Abnahmekriterien

- [x] Alle 68 Einstellungen (65 plus die drei Image-Variablen der Compose-Datei), der Schalter `TEST_ENV_SOURCE` und die Vite-Konstante heißen `FLOVU_*`; die Sperrliste hat 69 Namen. `FLUVO_BUSINESS_BRAIN` gehört Sirats Sitzungs-Hook und wird mit AP-168 entschieden. `FLUVO_PILOT`, `FLUVO_PILOT_TEST` und `FLUVO_IMAGE_CHECK` in Tests sind Datenbanknamen für die Wächter und bleiben. — geprüft in Phase 2–5
- [x] Startsperre: je Einstieg ein Test, dass eine gesetzte alte Variable den Start mit Liste der Namen abbricht, ohne Werte, und dass `FLUVO_BUSINESS_BRAIN` allein nicht abbricht. `check:server` meldet jedes `FLUVO_` in `deploy/**`. Die Umgebungsdatei auf dem Server prüft der Deploy-Befehl (AP-156) mit derselben Liste. — geprüft in Phase 2–5
- [x] Die Fassung im gebauten Image ist die echte, nicht „dev“ (Build-Argument). — geprüft in Phase 2–5
- [x] `pnpm env:rename` gibt nie Werte aus und bricht ab, wenn alter und neuer Name zugleich stehen. — geprüft in Phase 2–5
- [x] Hook-Sperre und Wegwerf-Filter erkennen beide Präfixe; `.claude/hooks/test/pilot-guards.test.mjs` unverändert grün. — geprüft in Phase 2–5
- [ ] Jeder Name aus „Bleibt `fluvo`“ kommt genauso oft vor wie vorher (Zählskript). — nicht belegt: Es gab kein Zählskript; Stichprobe über Git vor und nach #191 am 2026-12-30: `fluvo_migrator`, `fluvo_session` und `fluvoSheet` gleich oft, `fluvo_app` viermal mehr (nur in Tests); den Rest kann ein Agent zählen
- [ ] Umstell-Liste je Umgebung liegt im AP; Sirat hat umgestellt; die Pilot-Kopie zeigt dieselben Daten. — teilweise: Sirats `.env` umgestellt und der Testserver mit `FLOVU_*` eingerichtet (2026-11-17); nicht geprüft: die Pilot-Kopie, das kann nur Sirat
- [x] `pnpm check` grün, Images bauen und bestehen `check:image`. — geprüft in Phase 2–5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` + `planner` | Einstiege, Umstell-Liste |
| 2 | `tdd-guide` | Startsperre zuerst |
| 3 | `security-reviewer` + `silent-failure-hunter` | stille Vorgaben, Hook-Wächter |
| 4 | `database-reviewer` | keine Rolle, Datenbank, kein Volume berührt |

## Schritte

Plan von `planner`, gegengelesen von `architect` (tragfähig, keine Blocker), 2026-11-16. **Ein PR, harter Wechsel**: Ein halb umbenannter Zwischenstand erzeugt genau die stillen Vorgaben, die das AP verhindern soll. Neue Abhängigkeiten: keine.

1. **Liste.** Umbenannt werden 68 Einstellungen: Server 8, Meldeweg 5, `OPERATOR_KEY`, `OPS_CONTEXT`, `CORS_ORIGINS`, Pool 6, Umbau 4, Datenbank-TLS 2, Init und Wegwerf 3 (`DB_NAME`, `BACKUP_USER`, `BACKUP_PASSWORD`), `E2E_PORT`, Sicherung 28, Server-Compose 8 (`ACME_DIR`, `SECRETS_DIR`, `HSTS_SECONDS`, `PUBLIC_HTTP(S)_PORT`, `APP/OPS/BACKUP_IMAGE`; die Image-Werte bleiben bis AP-172). Dazu kommen die Vite-Konstante `__FLUVO_APP_VERSION__`, der Schalter `TEST_ENV_SOURCE` und die erfundenen Namen `SESSION_SECRET` und `PRIVATE_KEY_FILE` in Tests. Der Keep-Alive-Wert in `tools/proxy-check` ist keine Einstellung und heißt jetzt `KEEP_ALIVE_SECONDS`. Es bleiben `FLUVO_BUSINESS_BRAIN` (AP-168), die Historie (Teil E) und alles in „Bleibt `fluvo`“. Das ganze Inventar mit Fundstellen steht in den Sitzungsnotizen und wird im Bau als Zählskript festgehalten.
2. **Startsperre.** `assertNoLegacyEnv(env)` mit fester Liste in einer eigenen Datei `packages/schemas/src/legacy-env.ts`, **nicht** im Index, damit sie nicht ins Browser-Paket gerät. `@fluvo/schemas` ist das einzige Paket, das Server, ops, `drizzle.config.ts`, `vite.config.ts` und `playwright.config.ts` alle importieren dürfen. Weil `apps/backup` kein Repo-Paket importieren darf und `tools/*.mjs` kein TypeScript laden, gibt es dazu zwei Kopien (`apps/backup/src/legacy-env.ts`, `tools/legacy-env/legacy-env.mjs`). Ein Abdrift-Test gleicht sie gegen die Liste in `packages/schemas` ab, ebenso die Liste des Umbenennungs-Skripts und die Ausnahmen des Zählskripts. Er prüft außerdem, dass jedes `FLOVU_X` im Code genau einen gesperrten Zwilling `FLUVO_X` hat. Ausgenommen: `docs/**`, Migrationen, die Listen selbst, der Hook, `FLUVO_BUSINESS_BRAIN`.
   Einstiege, jeweils am Prozessrand und nie in Bibliotheksfunktionen wie `assertDatabaseEnv`: `apps/api/src/server.ts`, `apps/api/ops/ops-process.ts` (einmal für alle Betreiber-Befehle), `drizzle.config.ts`, `apps/backup/src/main.ts`, `apps/web-staff/vite.config.ts`, `playwright.config.ts`, `apps/api/demo/demo.ts`, die CLIs in `tools/` (throwaway-db, server-check, image-check, proxy-check, pilot-db, backup-demo, db-guard).
3. **Was die Sperre nicht sieht, prüft der Bau.** Das Build-Argument `FLUVO_APP_VERSION` wird an vier Stellen gleichzeitig umgestellt (`Dockerfile`, `vite.config.ts`, `app-version*.ts`, `--build-arg` in `image-build.yml`). `build-output.test.ts` belegt die echte Fassung. Der Türsteher bekommt im Template `deploy/proxy/dynamic/fluvo.yml` (Dateiname bis AP-172) und in `deploy/server/compose.yml` die neuen Namen, die Vorgaben 80/443/1 Tag bleiben. `check:server` meldet jedes `FLUVO_` in `deploy/**`.
4. **CI, Compose, Werkzeuge, Hook.** Umgestellt werden `ci.yml`, `image-build.yml`, `docker-compose.yml`, `deploy/server/compose.yml` und `secrets.example/*.env`, ebenso die Init-Skripte (Dateinamen bleiben; sie laufen nur beim ersten Anlegen eines Volumes, Rollennamen bleiben), `pnpm demo`, `tools/backup-demo` und `.claude/launch.json`. Der Wegwerf-Filter (`throwaway-db.mjs`) und der Umgebungsfilter in `server-check/stack-plan.mjs` erkennen dauerhaft beide Präfixe. Die Hook-Sperre (`pre-bash-guard.mjs`) erkennt dauerhaft `FLUVO_BACKUP_DIR` und `FLOVU_BACKUP_DIR`. Die Muster in `lib.mjs` bleiben, `pilot-guards.test.mjs` bleibt unverändert.
5. **Übergang `.env`.** `pnpm env:rename <datei>` (`tools/env-rename/`) arbeitet mit fester Liste und gibt nur Namen und Anzahl aus, nie Werte. Vor dem Umschreiben legt es eine Sicherungskopie `<datei>.bak-flovu` an; das nimmt es nur für Dateien, deren Name mit `.env` beginnt, weil `.gitignore` (`.env.*`) und der Commit-Hook genau diese erfassen. Ein zweiter Lauf ändert nichts. Stehen alter und neuer Name zugleich in der Datei, bricht es ab und nennt die Namen. Getestet wird nur mit erfundenen Dateien.
   Umstell-Liste für Sirat nach dem Merge: (a) im Hauptordner `git pull`, dann `pnpm env:rename .env`; (b) dasselbe in der Pilot-Kopie; (c) in Arbeitsordnern mit eigener `.env` dasselbe; (d) GitHub: nichts; (e) Testserver: es gibt noch keinen, AP-156 legt die Dateien gleich mit neuen Namen an.
6. **Tests zuerst (rot).** Neu: Startsperre in `packages/schemas`, `apps/backup` und `tools/legacy-env`, je Einstieg ein Aufruf-Test; Abdrift-Test; `env-rename` (Werte nie in der Ausgabe, Konflikt, zweiter Lauf, Sicherungskopie); Zählskript „Bleibt `fluvo`“; `check:server` mit altem Namen im Template. Rot, weil Sperre, Skript und Prüfung noch fehlen. Umgestellt werden alle bestehenden Tests, die `FLUVO_*` setzen (rund 60 Dateien, z. B. `server-env*.test.ts`, `backup/config.test.ts`, `server-check.*.test.mjs`, `throwaway-db.test.mjs`). Rot, weil der Code nach dem Umbenennen `FLOVU_` liest. Das ist eine Änderung der Anforderung; der Commit begründet sie.
7. **Prüfen.** `code-reviewer`, `security-reviewer` und `silent-failure-hunter` prüfen stille Vorgaben (`TRANSPORT`→`direct`, `HOST`, `PORT`, Zeitlimits, `PG_POOL_MAX`, `ERROR_REPORT_MODE`→`log`, `APP_VERSION`→`dev`, `PG_TLS` aus, Fristen und Zeitplan der Sicherung, HSTS), keine Werte in Meldungen und die Hook-Wächter. `database-reviewer` bestätigt: keine Rolle, keine Datenbank, kein Volume berührt. Danach `pnpm check:throwaway` und `check:image`.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (planner, gegengelesen von architect, 2026-11-16), **Sirat hat freigegeben** am 2026-11-17, samt `pnpm env:rename` auf `.env.example`
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 43 Testdateien, 544 Tests (Sperre und Skript fehlten, Code las noch `FLUVO_`)
- [x] 3 · Bauen — Tests grün (unit und web-staff 483 Dateien), Typen, Lint, Modulgrenzen, Format grün; keine Hook-Blockade offen
- [x] 4 · Prüfen — code-reviewer, security-reviewer, silent-failure-hunter, database-reviewer ohne Vorwissen, Blocker: keine; Befunde behoben und nachgeprüft (Rechte der Sicherungskopie, CR-Zeilenenden, Scan der `*.env`-Beispiele, Konstante mit Einstellungs-Präfix)
- [x] 5 · Verifizieren — `pnpm check:throwaway`, `check:server`, `check:proxy` grün; Images gebaut, `check:image backup` grün, Fassung im App-Image echt, Sperre im App- und Sicherungs-Image greift; `pnpm audit --prod` sauber; `check:image app/ops` läuft in der CI
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-17; `.env` umgestellt, `pnpm demo` grün; der Testserver läuft nur mit `FLOVU_*`

## Braucht von Sirat

- Code-Ansage: liegt vor (2026-11-16). Planfreigabe: offen.
- PR #187 vor Phase 2 mergen.
- Darf der Agent `pnpm env:rename` im PR auf `.env.example` anwenden? Die Datei enthält nur Namen; das Skript zeigt keinen Inhalt. Sonst macht Sirat es nach dem Merge.
- Nach dem Merge: eigene `.env`-Dateien mit `pnpm env:rename` umstellen (Schritt 5).

## Ergebnis

- Alle Einstellungen heißen `FLOVU_*`; eine dauerhafte Startsperre bricht mit den alten Namen ab, ohne Werte (#191). `pnpm env:rename` stellt eine `.env` um und legt eine Sicherungskopie an.
- Abnahmekriterien über Phase 2–5 belegt (Tests rot, dann grün; Prüfer ohne Blocker; `check:throwaway`, `check:server`, `check:image`). Nicht eigens geprüft: die Pilot-Kopie nach dem Umstellen (Kriterium „Umstell-Liste“).

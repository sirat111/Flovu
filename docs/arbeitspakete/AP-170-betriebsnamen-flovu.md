# AP-170 · Umgebungsvariablen `FLUVO_*` → `FLOVU_*` mit Startsperre; Gespeichertes bleibt

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.939673 — Risiko: jede Umgebung mit alten Namen muss später im Betrieb umgestellt werden; vor dem ersten Server-Betrieb am billigsten
- **Epic:** AP-166
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass die Einstellungen „flovu“ heißen, ohne dass eine alte Einstellung still ignoriert wird oder Daten verloren gehen.

Teil D, erste Scheibe. Grundsatz nach ADR 0063 (Empfehlung): **Was nur Konfiguration ist und bei jedem Start neu gelesen wird, wird umbenannt. Was gespeichert ist, in eingecheckten Migrationen steht oder woran ein Wächter echte Daten erkennt, behält `fluvo`.** Images, Türsteher und Repo-Name folgen in [AP-172](AP-172-images-tuersteher-flovu.md). Die Tabelle „Bleibt `fluvo`“ unten gilt für ganz Teil D.

**Vorführung:** Entwicklung und Pilot-Kopie starten mit den neuen Variablen; ein Start mit einer alten Variable bricht mit einer Meldung ab, die nur Namen nennt. Die Pilot-Kopie zeigt danach dieselbe Speisekarte; `pnpm db:backup` läuft.

## Einordnung

- **Berührt:** Regel 6 (Rollen und RLS unverändert), Regel 7, „Migrationen nie ändern“ · [STACK] ADR 0059, 0061, 0062 · Hook-Wächter für Pilot-Daten (`.claude/hooks/lib.mjs`, `pre-bash-guard.mjs`)
- **Business Brain:** keine
- **Nicht Teil dieses Pakets:** Images, Türsteher, Repo (AP-172); Paketnamen (AP-169); sichtbare Texte (AP-167).

## Vorbedingungen

- ADR 0063 angenommen, Anwaltsprüfung positiv.
- **Kein offener Zweig ändert Umgebungsvariablen**, Compose, CI, `deploy/` oder `tools/throwaway-db` — heute betrifft das AP-154, AP-155, AP-156, AP-157, AP-160 und AP-165.
- **Zeitpunkt:** Kommt die Anwaltsprüfung vor dem Bau von AP-155/AP-156, wird diese Scheibe vorgezogen und die Server-Vorlagen entstehen gleich mit `FLOVU_*`. Sonst danach und **vor dem ersten Dienst des Testservers** — beim ersten Deploy über die Umbenennung startet ein automatisches Zurück das alte Image mit der neuen Umgebungsdatei und scheitert (ADR 0059: bei Fehler vorige Fassung starten). Der Deploy-Befehl muss dafür je Image-Fassung eine eigene Umgebungsdatei führen, oder dieser Deploy läuft, bevor der Server Dienst tut.

## Übergang und Risiken

| Was | Übergangsweg | Risiko, wenn man es falsch macht |
|---|---|---|
| 66 Variablen `FLUVO_*` (Programm, `packages/db`, `apps/backup`, `apps/api/ops`, Demo und Seed, `drizzle.config.ts`, `tools/*.mjs`, Vite `FLUVO_APP_VERSION` als Build-Argument, `ENV` und Konstante, e2e `FLUVO_E2E_PORT`; `docker-compose.yml`, `.github/workflows/*.yml`, Init-Skripte `20-fluvo-roles.sh` und `30-fluvo-backup-role.sh`, `throwaway-db.mjs`) | Harter Wechsel in einem Commit. Die Init-Skripte behalten ihren Dateinamen, lesen aber die neuen Variablen; bestehende Volumes brauchen dafür nichts (sie laufen nur beim ersten Anlegen). | **Alte `.env` brechen laut** bei Pflicht-Variablen und in Compose (`:?`), **still** bei allen mit Vorgabewert: `FLUVO_TRANSPORT` fällt auf `direct` (ADR 0061), Zeitlimits in `packages/db/src/pool.ts`, Fristen, Lock-Modus und Zeitplan der Sicherung (`apps/backup/src/config.ts`), Meldeweg auf `log` (`apps/api/src/error-report/env.ts`), `FLUVO_APP_VERSION` auf „dev“. |
| **Startsperre** | Jeder Einstieg prüft eine **feste Liste** der alten Namen (kein Präfix — `FLUVO_BUSINESS_BRAIN` aus Sirats Umgebung für den Sitzungs-Hook darf keinen Server stoppen) und bricht mit Liste der Namen ab, ohne Werte. Einstiege einzeln im Plan. Für den Türsteher (liest `FLUVO_HSTS_SECONDS`, `FLUVO_PUBLIC_HTTPS_PORT` ohne eigenen Code; HSTS fiele still auf 1 Tag) prüft der Deploy-Befehl die Umgebungsdatei. Die Sperre wird nach einer Frist entfernt (Datum im Plan) oder steht auf der Liste „bleibt“. | Ohne Sperre läuft alles mit Vorgaben weiter und niemand merkt es. |
| Hook-Sperre `FLUVO_BACKUP_DIR` (`.claude/hooks/pre-bash-guard.mjs`) | In der Übergangszeit **beide** Namen sperren. | Agenten dürften Sicherungen lesen; was ein Agent liest, geht an den KI-Anbieter. |
| Filter in `tools/throwaway-db/throwaway-db.mjs` (wirft `FLUVO_*` hinaus) | Beide Präfixe filtern. | Eine Wegwerf-Datenbank zielte auf die echte. |
| `.env`-Dateien in Entwicklung, Pilot-Kopie, Worktrees, Testserver; Geheimnisse in GitHub; `.env.example` | Sirat stellt selbst um (Agenten dürfen `.env*` nicht lesen, auch nicht `.env.example`). Ein kleines Skript benennt Schlüssel um, ohne Werte anzuzeigen. Umstell-Liste je Umgebung im Plan. | Halb umgestellte Datei → stille Vorgaben, siehe oben. |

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

- [ ] Alle 66 Variablen heißen `FLOVU_*` an allen Einstiegen aus der Tabelle; `FLUVO_BUSINESS_BRAIN` gehört Sirats Sitzungs-Hook und wird mit AP-168 entschieden.
- [ ] Startsperre: je Einstieg ein Test, dass eine gesetzte alte Variable den Start mit Liste der Namen abbricht, ohne Werte; der Deploy-Befehl prüft die Umgebungsdatei des Türstehers.
- [ ] Hook-Sperre und Wegwerf-Filter erkennen beide Präfixe; `.claude/hooks/test/pilot-guards.test.mjs` unverändert grün.
- [ ] Jeder Name aus „Bleibt `fluvo`“ kommt genauso oft vor wie vorher (Zählskript).
- [ ] Umstell-Liste je Umgebung liegt im AP; Sirat hat umgestellt; die Pilot-Kopie zeigt dieselben Daten.
- [ ] `pnpm check` grün, Images bauen und bestehen `check:image`.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` + `planner` | Einstiege, Umstell-Liste, Frist der Sperre |
| 2 | `tdd-guide` | Startsperre zuerst |
| 3 | `security-reviewer` + `silent-failure-hunter` | stille Vorgaben, Hook-Wächter |
| 4 | `database-reviewer` | keine Rolle, Datenbank, kein Volume berührt |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Positive Anwaltsprüfung; Entscheidung in ADR 0063, welche Namen bleiben.
- Ob die Startsperre dauerhaft bleibt oder nach einer Frist entfällt.
- Umstellen der eigenen `.env`-Dateien, von `.env.example` und der Geheimnisse in GitHub und auf dem Server.

## Ergebnis

Wird beim Abschluss ausgefüllt.

# AP-157 · Sicherung automatisch, verschlüsselt, zweiter Ort, Alarm

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-15
- **Phase:** —
- **Rang:** 2.9396 — Risiko: die Bestellungen gibt es nur einmal; heute wird nur von Hand und auf dasselbe Laufwerk gesichert
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-16 · **Fertig am:** 2026-11-19

## Ziel

> Als Betreiber will ich, dass die Datenbank ohne mein Zutun gesichert, an einen zweiten Ort gebracht und nachts probeweise zurückgespielt wird, damit ein Ausfall des Servers keine Bestellungen kostet.

Baut auf `pnpm db:backup` und `pnpm db:restore-check` (AP-117) auf: Zeitplan, Verschlüsselung, Hochladen, Aufräumen alter Stände, Nachricht bei Fehlschlag. Am Ende wird der Ernstfall einmal geübt.

**Vorführung:** Sirat sieht eine Sicherung am zweiten Ort, löst absichtlich einen Fehlschlag aus und bekommt die Nachricht; die Ernstfall-Übung läuft mit Stoppuhr.

## Einordnung

- **Berührt:** Regel 7 und GoBD (Ereignis-Protokoll) · Regel 8 (Sicherungen enthalten Personendaten: verschlüsselt, nie im Log) · [OFFEN] Q87 (Rhythmus: Steuerberaterin; Ort: Sirat), Q10 (Löschfristen gelten auch für Sicherungen) · zweiter Ort ist ein neuer Unterauftragsverarbeiter · Audit-Befunde E5
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** laufende Mitschrift der Datenbank (Verlust nur Minuten) — erst, wenn Q87 es verlangt

## Abnahmekriterien

- [x] Rhythmus und Ort sind Einstellungen, nicht fest verdrahtet (Q87 bleibt offen haltbar) — geprüft: Umgebung `FLUVO_BACKUP_*`, Tests `config.test.ts`
- [x] Jede Sicherung verlässt den Server nur verschlüsselt; der Schlüssel liegt zusätzlich außerhalb des Servers bei Sirat — Verschlüsseln geprüft (Docker-Durchlauf, Datei beginnt mit `age-encryption.org/v1`); Schlüssel an zwei Orten laut Sirat 2026-11-18
- [x] Die nächtliche Rückspiel-Probe läuft gegen eine leere Datenbank und prüft den Inhalt, nicht nur die Datei — geprüft lokal: Wegwerf-Instanz, 35 Tabellen, Rechte, Restaurant-Kontext, Vergleich mit der Quelle
- [x] Fehlschlag von Sicherung oder Probe erzeugt eine Nachricht an Sirat; ausbleibende Läufe fallen ebenfalls auf — Testserver 2026-11-18: absichtlicher Fehlschlag → Nachricht nach wenigen Sekunden (laut Sirat); ausbleibende Läufe über Zeitraum 1 Tag + 2 Stunden Nachfrist bei Healthchecks.io
- [x] Alte Stände werden nach einer einstellbaren Frist entfernt — geprüft: lokal nach Aufbewahrung, jüngste nur bis zur Höchstdauer; am zweiten Ort per Ablaufregel des Anbieters (Sirat)
- [ ] Ernstfall geübt: neuer Server, letzte Sicherung, App läuft; Dauer und möglicher Datenverlust stehen im Ergebnis — **zurückgestellt (Sirat 2026-11-19), keine Voraussetzung für den Pilot (ADR 0059, Nachtrag 2026-11-19).** Belegt: Zurückspielen in eine leere Datenbank (`pnpm check:restore`, #221), Holen von OVH und Öffnen mit dem echten Schlüssel auf dem Testserver (2026-11-19). Offen: frischer Server, Dauer mit Stoppuhr; braucht Sirat — Anleitung [betrieb-ernstfall.md](../betrieb-ernstfall.md)
- [x] Speicher mit Versionen und Sperre gegen Überschreiben; der Server darf nur neu anlegen; Sperrdauer unter der Frist aus Q10 (ADR 0059) — Adapter geprüft am Ersatz; Speicher bei OVHcloud eingerichtet und im Probelauf geprüft (2026-11-17: Versionen, Sperre COMPLIANCE 14 Tage, `IfNoneMatch` → 412 beim zweiten Anlegen, Löschen/Lesen/Auflisten → 403); Lauf aus dem Container auf dem Server 2026-11-18 grün (`run_succeeded`, 35 Tabellen, Datei im Speicher von Sirat gesehen)
- [x] Abzug aus eigenem Container ohne Zugriff auf Docker; Klartext nur flüchtig; Rückspiel-Probe nie auf dem Testserver; Öffnungsschlüssel an zwei Orten, geöffnet wird nur auf dem Ziel-Server — `check:server` (kein Docker-Zugriff, Probe nur im Arbeitsspeicher), `check:restore` (Öffnen); Schlüssel an zwei Orten laut Sirat 2026-11-18; „nie auf dem Testserver“ heißt nie eine Produktions-Sicherung (ADR 0062)
- [ ] Löschregister am zweiten Ort; nach einem Rückspielen: System-Ereignis mit der Lücke, Nummernsprung, Vorfall-Protokoll (Q87) — Register gebaut (AP-088); die Schritte nach einem Rückspielen fehlen, AP-165 ist verworfen; bis dahin gilt die Start-Regel in [betrieb-ernstfall.md](../betrieb-ernstfall.md); klären müssen es Sirat und die Steuerberaterin (Q87)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Umsetzung | Zeitplan, Verschlüsselung, Alarm |
| 4 | `silent-failure-hunter`, `compliance-guard`, `security-reviewer`, `database-reviewer` | Prüfen |

## Schritte

Plan des `planner` vom 2026-11-15, von Sirat freigegeben am 2026-11-15 samt `age`, S3-Bibliothek, Hook-Erweiterung und Startwerten der Fristen; der `architect` klärt in ADR 0062 Zugang des Abzugs, Ort des Codes und Zeitplan.

- **S0** Wächter-Hook kennt die neuen Dateinamen verschlüsselter Sicherungen (`.claude/hooks/lib.mjs`).
- **S1** Gerüst `apps/backup` mit reinen Teilen: Einstellungen, Namen, Zeitplan-Rechnung, Fristen-Regel.
- **S2** Verschlüsselter Abzug in einen Ordner: nur lesende Rolle `fluvo_backup`, Verschließen im Datenstrom, nie Klartext auf der Platte; `pnpm check:backup` mit Wegwerf-Containern.
- **S3** Rückspiel-Probe in eine zweite Wegwerf-Instanz im Arbeitsspeicher, prüft Inhalt und Rechte (Vorführung 1, lokal).
- **S4** Lebenszeichen und Fehlschlag-Meldung als Anschlussstelle.
- **S5** Ablage am zweiten Ort (S3-artiger Speicher): nur neu anlegen, Prüfung der Speicher-Einstellungen.
- **S6** Zeitplan im Container, versäumte Läufe nachholen (Vorführung 2).
- **S7** Einbindung in die Server-Aufstellung (wartet auf AP-155).
- **S8** Rückspielen im Ernstfall und Ernstfall-Übung (Vorführung 3; wartet auf AP-152, AP-155, Anbieter).
- **S9** Schritte nach einem Rückspielen (gesperrt bis `architect`, Q69, Q87) — Vorschlag: eigenes Paket.

Jetzt baubar: S0 bis S6. Neue Abhängigkeiten zur Entscheidung: Programm `age` zum Verschließen, S3-Bibliothek zum Hochladen. Das Löschregister gehört ganz zu AP-088.

**S8 Plan (planner 2026-11-18, Sirat freigegeben 2026-11-18):** S8.1 Befehl `decrypt` (öffnen im Strom, Schlüssel nur über stdin) → S8.2 Befehl `fetch` mit eigenem OVH-Zugang nur zum Lesen (pro Lauf über stdin, Richtlinie als Datei) → S8.3 fester Test des Rückspiel-Wegs mit Docker → S8.4 Anleitung „Rückspielen auf einem neuen Server“, Verweis im Notfallplan. Übung auf einem eigenen Wegwerf-Server bei netcup, danach löschen (Sirat). Lücke/Nummernsprung (AP-165) und Löschregister (AP-088) gehören nicht zur Übung — der Weg ist danach geübt, pilotreif erst mit beiden. Je Schritt Pull Request; grüne PRs merged Jarvis (Sirat 2026-11-18).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-15; ADR 0062 angenommen 2026-11-16
- [x] 2 · Testen zuerst — Tests geschrieben (`tdd-guide`), waren rot: fehlende Module, fehlende Prüfregeln, Hook-Fälle, Image-Ziel
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; echter Docker-Durchlauf (`once`, öffnen mit Test-Schlüssel, `serve`) grün
- [x] 4 · Prüfen — `/review` durch code-reviewer, database-reviewer, security-reviewer, tenant-isolation-guard, silent-failure-hunter, compliance-guard (ohne Vorwissen); Blocker: einer (nicht abgelegter Abzug zählte als Sicherung) — behoben
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (Unit und DB), `pnpm audit --prod` ohne Lücken, keine Geheimnisse im Diff
- [x] 6 · Vorführen und Sichern — S0–S6 vorgeführt 2026-11-16; Übungen 1 und 2 auf dem Testserver von Sirat durchgeführt 2026-11-19; gemergt #180, #195, #218, #220, #221, #223, #225; Ernstfall-Übung auf frischem Server zurückgestellt (ADR 0059 Nachtrag)

## Braucht von Sirat

- Erledigt: Code-Ansage und Plan (2026-11-15), Vorführung S0–S6 (2026-11-16).
- Erledigt 2026-11-17: zweiter Sicherungsort gewählt — OVHcloud Object Storage, Standort Deutschland (Q87, ADR 0062 Nachtrag).
- Erledigt 2026-11-17: Speicher eingerichtet und mit eingeschränktem Zugang geprüft (siehe Ergebnis).
- Offen und blockierend: Testserver mit erstem Deployment (AP-156); Wächter eingerichtet (Healthchecks.io, AP-158).
- Offen, nicht blockierend: Antwort der Steuerberaterin zum Rhythmus (Q87); AVV mit OVHcloud bestätigen (Q90).

## Ergebnis

Gebaut (Scheiben S0–S6): Sicherungs-Container `apps/backup` mit Zeitplan `serve`/`once`, Advisory-Sperre, Abzug mit Rolle `fluvo_backup`, Verschließen mit `age` und Probe im selben Datenstrom, S3-Adapter (nur neu anlegen, Sperre, Prüfsumme), Lebenszeichen, Aufräumen; Rolle per `docker/postgres/init/30-fluvo-backup-role.sh` (lokal einmal `pnpm db:backup-role`); Image-Ziel `backup`; Prüfregeln für `apps/backup`; Wegwerf-Datenbank und CI legen die Rolle an. Prüf-SQL aus `tools/pilot-db` zog nach `apps/backup/src/database/sql`.

Abweichungen und Funde:
- Scheitert das Ablegen, wird die Zwischendatei verworfen (statt verschlüsselt liegen zu lassen): nur ein abgelegter Abzug zählt, der nächste Versuch kommt nach einer Stunde.
- Sperre am zweiten Ort standardmäßig COMPLIANCE (nicht aufhebbar, auch nicht mit dem Server-Schlüssel); einstellbar.
- Fehler-Adresse des Lebenszeichens ist Pflicht, sobald es eingeschaltet ist.
- `age` kommt als Debian-Paket `1.0.0~rc1` (Basis-Image ist Debian 11); die Paketquelle von PostgreSQL für Debian 11 gibt es nicht mehr.
- `pnpm check:backup` als festes Werkzeug fehlt noch; der Docker-Durchlauf lief von Hand.

**Speicher am zweiten Ort (2026-11-17):** OVHcloud Object Storage, Speicher `flovu-backup-test`, Region `de` (Frankfurt), Endpunkt `https://s3.de.io.cloud.ovh.net`; Versionen an, Standard-Sperre COMPLIANCE 14 Tage, Verschlüsselung beim Anbieter an. Eigener Zugang nur zum Anlegen per Nutzer-Richtlinie [`deploy/server/backup/ovh-backup-user-policy.json`](../../deploy/server/backup/ovh-backup-user-policy.json): erlaubt Anlegen, Sperrfrist setzen, Sperr-Einstellung lesen; ausdrücklich verboten Löschen, Lesen, Auflisten und jede Änderung von Versionen, Sperre, Ablaufregeln und Speicher — bei OVHcloud greift für den Eigentümer kein stilles Verbot. Probelauf mit dem S3-SDK grün: Sperr-Einstellung lesbar (COMPLIANCE/14), Anlegen mit Prüfsumme SHA-256, `IfNoneMatch: *` und Sperre ok, zweites Anlegen → 412, Löschen (auch einer Version), Lesen, Auflisten → 403. Damit sind „`IfNoneMatch` beim Anbieter“ und „Schlüssel nur zum Anlegen“ aus ADR 0062 geklärt.

**Stand 2026-11-19:** S8.1–S8.4 gemergt (#218 `decrypt`, #220 `fetch`, #221 `check:restore`, #223 Richtlinien nach OVH-Katalog, #225 Anleitung). Übungen auf dem Testserver: (1) beide Richtlinien bei OVH eingespielt — der erste Import scheiterte an AWS-Aktionen, die OVH nicht kennt; jetzt regelt jede Richtlinie alle 49 OVH-Aktionen ausdrücklich; (2) `fetch --latest` mit dem Lese-Zugang aus KeePassXC und `decrypt` mit dem echten Schlüssel gelungen. **Fund:** Der Schlüssel-Anhang in KeePassXC war UTF-16 (mit `>` geschrieben) und wäre im Ernstfall abgelehnt worden — bereinigt. Tresor von OneDrive in einen nicht synchronisierten Ordner verschoben (Sirat), zweite Kopie offline. Ernstfall-Übung auf eigenem Server zurückgestellt (Sirat 2026-11-19), keine Voraussetzung für den Pilot (ADR 0059, Nachtrag).

**Stand 2026-11-18:** Auf dem Testserver mit `FLOVU_BACKUP_STORAGE=s3` und Lebenszeichen an Healthchecks.io; erste Sicherung bei OVH abgelegt. Offen nur S8 (Ernstfall-Übung, braucht Lese-Zugang bei Sirat und Anleitung zum Rückspielen auf dem Server).

**Stand 2026-11-17: blockiert** bis Testserver und Wächter laufen. S0–S6 gemergt (#180) und bestätigt, S7 mit AP-155 erledigt, Speicher steht. Es fehlen der echte Lauf vom Server, der Alarm an Sirat, der Schlüssel bei Sirat und die Ernstfall-Übung (S8). Belegt keinen WIP-Platz.

**Weiter geht es, sobald:**
- der Testserver mit dem ersten Deployment steht ([AP-156](AP-156-deploy-befehl.md)) → erster Lauf zum Speicher, Kriterien „Speicher mit Versionen und Sperre“ und „Schlüssel bei Sirat“;
- der Wächter läuft ([AP-158](AP-158-waechter-von-aussen.md)) → Kriterium „Fehlschlag erzeugt Nachricht“;
- beides steht → S8 Ernstfall-Übung mit Stoppuhr.

**Rest im Paket (S8 und Kleinteile):** Rückspielen im Ernstfall und Übung; `pnpm check:backup` als festes Werkzeug; Plausibilität des Abzugs (eine leere Datenbank gälte heute als Erfolg) und leere Fehler-Zuhörer an `stdin` in `apps/backup/src/pipeline.ts` (Funde aus dem Review von AP-155). Sicherungs-Image in der CI → Nachzug zu AP-155 (Schritt 8). Schritte nach Rückspielen → [AP-165](AP-165-nach-dem-rueckspielen.md); Löschregister → [AP-088](AP-088-loeschweg-betroffenenrechte.md).

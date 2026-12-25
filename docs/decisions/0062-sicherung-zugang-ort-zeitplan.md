# 0062 · Automatische Sicherung: Zugang, Ort des Codes, Zeitplan

- **Status:** angenommen — Abschnitt A am 2026-11-15 mit der Freigabe des Plans für [AP-157](../arbeitspakete/AP-157-sicherung-automatisch.md), D3 bis D6 und die vier ausdrücklich zu bestätigenden Punkte am 2026-11-16.
- **Datum:** 2026-11-16 (Abschnitt A: 2026-11-15)
- **Stufe:** [STACK] — setzt [ADR 0059](0059-pilot-betrieb-server-auslieferung-sicherung.md) Frage 8 für den Bau um. Berührt die Auslegung der [FEST]-Regeln 1 und 6 (Proben-Instanz, Rolle ohne Zeilen-Sicherheit); keine wird geändert.
- **Entschieden von:** Sirat

## Anlass

Der freigegebene Plan für AP-157 lässt drei Architekturfragen offen: mit welchem Zugang abgezogen und probeweise zurückgespielt wird (D3), wo der Code liegt (D4) und wo der Zeitplan läuft (D5). Dazu gehören das Basis-Image des Sicherungs-Containers und die Einordnung eines System-Ereignisses nach einem Rückspielen. Heute sichert `pnpm db:backup` (`tools/pilot-db`) von Hand per `docker compose exec` als Superuser `postgres` auf dieselbe Platte; ADR 0059 verlangt einen eigenen Container ohne Zugriff auf Docker, Verschlüsseln schon beim Schreiben und „Superuser nur im Datenbank-Container selbst“ (Fragen 2, 7, 8).

## Entscheidung

Ein eigener **Sicherungs-Container** aus `apps/backup` zieht die Datenbank mit einer **nur lesenden Rolle `fluvo_backup`** ab, verschließt den Datenstrom mit `age` und spielt denselben Strom zur Probe in eine **leere Wegwerf-Instanz im Arbeitsspeicher** zurück. Der Zeitplan läuft **im Container selbst** (`serve`), die Sicherung vor einem Deploy ist der Befehl `once`. Abgelegt wird verschlüsselt am zweiten Ort, der Server darf dort nur neu anlegen. Im Ernstfall öffnet der Sicherungs-Container den Strom, zurückgespielt wird im Datenbank-Container; der Superuser verlässt ihn nie.

## Überblick

| # | Frage | Vorschlag |
|---|---|---|
| D3 | Zugang für Abzug und Probe | Rolle `fluvo_backup` (lesen, `BYPASSRLS`), Probe in zweiter Wegwerf-Instanz; Ernstfall: öffnen im Sicherungs-, zurückspielen im Datenbank-Container |
| D4 | Ort des Codes | `apps/backup`, eigenes Ziel `backup` im Dockerfile, eigene Importregel |
| D5 | Zeitplan | im Container (`serve`, `once`), Sperre per Advisory Lock, Stand aus den Dateinamen |
| D6 | Basis-Image | dasselbe gepinnte Datenbank-Image wie der Datenbank-Container, Node hineinkopiert |
| D7 | System-Ereignis nach Rückspielen | nur eingeordnet, offen für das Folge-Paket |

---

## A · Von Sirat entschieden (2026-11-15)

| Punkt | Entscheidung | Begründung |
|---|---|---|
| Verschlüsseln | Programm `age` mit Schlüsselpaar. Der Server kennt nur den öffentlichen Schlüssel (zum Verschließen). Je ein eigenes Paar für Test und Produktion. Der Öffnungsschlüssel liegt bei Sirat an zwei Orten (ADR 0059 Frage 8). Neues Programm im Sicherungs-Container. | Ein übernommener Server kann alte Sicherungen nicht lesen. `age` ist ein kleines Einzelprogramm ohne Schlüsselverwaltung, verschließt im Datenstrom. |
| Hochladen | offizielle S3-Bibliothek `@aws-sdk/client-s3`, nur im Adapter des Sicherungs-Containers. Neue Abhängigkeit. | Die S3-Schnittstelle bieten die meisten Speicher-Anbieter; Wechsel des Anbieters ohne Umbau (Regel 10). |
| Wächter-Hook | `.claude/hooks/lib.mjs` sperrt auch die Dateinamen verschlüsselter Sicherungen samt Zwischennamen (der Hook wird strenger). | Das heutige Muster `DUMP_FILE` erkennt `.dump` nur als letzte Endung; ein Name wie `….dump.age` fiele durch. |
| Fristen | **Startwerte**, bis Anwalt und Steuerberaterin antworten: 14 Tage Sperre gegen Löschen, 30 Tage Aufbewahrung. Beides Einstellungen. Regel beim Start: Sperrdauer < Aufbewahrung ≤ Höchstdauer (Q10). | Ohne Antwort aus Q10/Q87 keine festen Werte; die Regel verhindert, dass die Sperre länger hält, als Daten liegen dürfen. |
| Löschregister | gehört ganz zu [AP-088](../arbeitspakete/AP-088-loeschweg-betroffenenrechte.md) — es muss beim Löschen sofort weggeschrieben werden. AP-157 sieht nur den Schritt in der Notfall-Anleitung vor. **Ohne Register keine echten Kundendaten.** | Ein Register, das erst mit der nächtlichen Sicherung wandert, verlöre die Löschungen des Tages. |
| Schritte nach einem Rückspielen | System-Ereignis mit der Lücke, Nummernsprung (Q69), Vorfall-Protokoll werden ein **eigenes Paket, Pflicht vor dem Start beim Piloten**; bis dahin Handgriffe in der Anleitung. | Berührt Regel 7 und GoBD; gehört nicht in den Sicherungslauf. |
| „Probe nie auf dem Testserver“ | heißt: Auf dem Testserver wird **nie eine Produktions-Sicherung geöffnet**. Der Testserver sichert und probt seine eigenen Testdaten mit eigenem Schlüssel. **Bestätigt 2026-11-16.** | ADR 0059 Frage 4: auf dem Testserver nie echte Daten. Probt der Testserver nicht, zeigt sich ein Fehler im Sicherungslauf zuerst in Produktion. |

---

## D3 · Zugang für Abzug, Probe und Ernstfall

`pg_dump` liest jede Tabelle ganz. Weil alle fluvo-Tabellen `FORCE ROW LEVEL SECURITY` tragen, bricht der Abzug mit jeder Rolle ab, die die Zeilen-Sicherheit nicht umgehen darf; mit `--enable-row-security` sähe sie nur die Zeilen, die ihre Policies zeigen — für eine Sicherung wertlos. Eine Sicherung ist deshalb immer ein Zugriff über alle Restaurants hinweg; heute macht ihn der Superuser.

| Weg | Folgen |
|---|---|
| A · Sicherungsrolle mit Umbau-Rechten in der Produktions-Instanz (Datenbanken anlegen, Eigentum setzen, für die Probe) | Probe wie heute in derselben Instanz. Ein Einbruch in den Sicherungs-Container könnte Produktion umbauen. **Verworfen.** |
| B · Superuser über den lokalen Socket, in den Sicherungs-Container geteilt | kein neues Rollenmodell. Widerspricht „Superuser nur im Datenbank-Container selbst“ (ADR 0059 Frage 2 Bedingung 3, Frage 7). **Verworfen.** |
| **C · nur lesende Rolle `fluvo_backup` für den Abzug, Probe in einer zweiten, leeren Wegwerf-Instanz** | Produktion ist vom Sicherungs-Container aus nur lesbar. Ein Container mehr (Probe), braucht Arbeitsspeicher in Größe der Datenbank. |
| D · Policy „alles lesen“ für `fluvo_backup` auf jeder Tabelle statt `BYPASSRLS` | jede Migration müsste die Policy mitbringen. Die bestehenden Policies werfen ohne Restaurant-Kontext absichtlich einen Fehler (`tenant_context_required`); ob eine zweite, erlaubende Policy das zuverlässig überdeckt, hängt an der Auswertungsreihenfolge. Brüchig. **Verworfen.** |
| E · Abzug im Datenbank-Container per `docker exec` (wie heute) | braucht Zugriff auf Docker (gleich Vollzugriff auf den Server). ADR 0059 Frage 8 verbietet das. **Verworfen.** |

**Empfehlung: C, wie im Plan.**

**Die Rolle.** `fluvo_backup`: `LOGIN`, `NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`, **`BYPASSRLS`**, Mitglied nur von `pg_read_all_data` (eingebaute Rolle: liest alle Tabellen und Sequenzen, schreibt nichts), dazu `CONNECT` auf die fluvo-Datenbank. Mitglied keiner fluvo-Rolle, Eigentümer von nichts. Zusätzlich als Gürtel: Verbindungsgrenze klein, `default_transaction_read_only` an. Weil `pg_read_all_data` auch künftige Tabellen abdeckt, braucht keine Migration ein Recht für die Rolle.

**Verträgt sich das mit Regel 6?** Regel 6 sichert die Wege, auf denen das Programm Daten liest und schreibt: `tenant_id`, Middleware und RLS mit `SET LOCAL`. Das bleibt unverändert — Programm nur mit `fluvo_app`, RLS auf jeder Tabelle, die Probe prüft beides weiter. Die Sicherung ist kein Weg des Programms; sie liest heute schon alles, nur als Superuser. `fluvo_backup` ersetzt diesen Superuser durch eine schwächere Rolle. **Neu ist aber**, dass ein Zugang, der alle Restaurants sieht, sich über das Netz anmelden kann. Begrenzt wird er so:

- nur lesend (kein Schreibrecht, kein DDL, keine Rolle, keine Datenbank anlegen);
- Anmeldung nur per `scram-sha-256` und nur aus dem **Sicherungs-Netz**, in dem außer Datenbank und Sicherungs-Container niemand hängt — das Programm nicht, der Türsteher nicht (Regel in `pg_hba`, AP-155);
- Passwort nur in der Geheimnis-Datei des Sicherungs-Containers (ADR 0059 Frage 7), in keinem anderen Container, nie auf Sirats Rechner;
- der Sicherungs-Container öffnet keinen Port und hat keine Route; aus dem Internet und aus dem Programm ist er nicht erreichbar;
- der Sicherungs-Container prüft beim Start seine eigene Rolle (genau diese Attribute, kein Schreibrecht auf irgendeine Tabelle) und bricht sonst ab; die Probe prüft zusätzlich, dass `fluvo_app` in Produktion weder Superuser ist noch RLS umgehen darf.

Das ist mit Regel 6 vereinbar, berührt sie aber in ihrem Sinn. Ebenso braucht `.claude/rules/security.md` („DB-Zugriff nur über `withTenant`“) eine ausdrückliche Ausnahme für den Sicherungs-Container. **Deshalb Sirats ausdrückliches Ja.**

**Wie die Rolle in die Datenbank kommt.** Eine Migration geht nicht: Rollen gelten für die ganze Instanz, der Umbau-Zugang `fluvo_migrator` darf keine Rollen anlegen, `BYPASSRLS` vergibt nur ein Superuser, und Passwörter gehören nicht in eingecheckte Migrationen.

| Weg | Folgen |
|---|---|
| a · Migration | unmöglich ohne `CREATEROLE` und mehr für den Umbau-Zugang. Verworfen. |
| **b · Einrichtungs-Skript im Datenbank-Container, einmalig** | ein wiederholbares Skript neben `docker/postgres/init/20-fluvo-roles.sh` (legt an, falls fehlend, setzt die Attribute sonst genau so). Bei leerem Datenverzeichnis läuft es von selbst; für bestehende Instanzen (lokal, Testserver) startet Sirat es einmal als Betreiber-Befehl im Datenbank-Container. Der Superuser bleibt in seinem Container. |
| c · von Hand per SQL | nicht geprüft, nicht wiederholbar. Verworfen. |

**Empfehlung: b**, mit Datenbank-Test (Attribute, keine Schreibrechte, Anmeldung aus fremdem Netz abgelehnt — Letzteres auf dem Testserver).

**Die Rückspiel-Probe.** Der Server kann seine Sicherungen nicht öffnen (A). Geprüft wird deshalb **derselbe Strom**, der verschlossen wird: `pg_dump` → aufgeteilt → ein Zweig in `age` und in die Datei, der andere in `pg_restore` gegen die Proben-Instanz. Danach dieselben Prüfungen wie heute `pnpm db:restore-check` (RLS erzwungen, `fluvo_app` ohne Sonderrechte, `order_events` nur lesen und anfügen, Lesen ohne Restaurant-Kontext scheitert, Besitz und Rechte gleich wie in Produktion) und der Abgleich, dass die Datei vollständig am zweiten Ort angekommen ist (Prüfsumme). Das Öffnen der abgelegten Datei prüft die Ernstfall-Übung.

**Die Proben-Instanz** (`backup-probe-db`): gleiches gepinntes Image wie die Datenbank, Datenverzeichnis nur im Arbeitsspeicher, mit Speichergrenze, in einem **eigenen Netz nur mit dem Sicherungs-Container**. Die Rollen `fluvo_app`/`fluvo_migrator` legt dort dasselbe Einrichtungs-Skript mit Wegwerf-Passwörtern an. Ihr eigener Superuser ist dem Sicherungs-Container bekannt und wird übers Netz benutzt — das ist eine **Klarstellung zu ADR 0059 Frage 2 Bedingung 3**: Die gilt für die Datenbank der Anwendung. Die Proben-Instanz hält nie dauerhaft Daten, sieht Produktion nicht und gibt einem Angreifer im Sicherungs-Container nichts, was er mit `fluvo_backup` nicht schon lesen könnte. Nach jeder Probe wird die Proben-Datenbank verworfen, ein Neustart der Instanz leert sie ganz.

**Rückspielen im Ernstfall** (S8, Anleitung): Sirat startet auf dem Ziel-Server in seiner SSH-Sitzung `docker compose run --rm backup decrypt …` und leitet die Ausgabe in `docker compose exec -T db pg_restore …`. Den Docker-Befehl gibt der Mensch, kein Container bekommt Zugriff auf Docker. Der Sicherungs-Container öffnet im Strom; den Öffnungsschlüssel reicht Sirat nur für diesen Lauf herein, nie in die Geheimnis-Datei des Containers (wie genau: Plan S8). `pg_restore` läuft als Superuser im Datenbank-Container. Klartext gibt es nur in der Leitung, nie auf der Platte. Danach, vor dem Start von fluvo: Löschregister anwenden (AP-088) und die Schritte nach einem Rückspielen (eigenes Paket, A). Die Datenbank wird nie automatisch zurückgespielt (ADR 0059 Frage 3).

## D4 · Ort des Codes

| Weg | Folgen |
|---|---|
| **a · `apps/backup`** | ein ausgeliefertes Programm mit eigenem Image-Ziel, TypeScript strict, Zod-Prüfung der Umgebung beim Start, Tests wie im Rest. Passt zu Briefing §5.1: unter `apps/` liegt, was läuft. |
| b · `tools/backup` | `tools/` ist Werkzeug für Entwicklung und Betreiber am eigenen Rechner (`tools/pilot-db` ist `.mjs`, ohne strenge Typen) und wird aus allen Images gelöscht (`rm -rf tools` im Dockerfile). Ein Produktionsprozess mit Kundendaten gehört nicht dorthin. |
| c · `packages/backup` | `packages/` sind Bibliotheken, die andere einbinden. Niemand bindet die Sicherung ein. |

**Empfehlung: a, wie im Plan.**

**Regel 1.** Der Sicherungs-Container ist Betrieb, kein zweiter fluvo-Dienst: Er nimmt keine Anfragen an, hat keine Route, besitzt keine eigenen Daten und keine eigene Datenbank und wird mit derselben Compose-Datei und demselben Deploy-Befehl ausgeliefert (ADR 0059: „Türsteher und Zeitplan sind Betrieb“). Die Proben-Instanz ist ein Prüfgerät ohne dauerhafte Daten, wie heute die Wegwerf-Datenbank von `db:restore-check`; die Anwendung verbindet sich nie mit ihr. **Eine Datenbank der Anwendung bleibt.** Weil das eine Auslegung von [FEST] Regel 1 ist, steht es unter „Was Sirat entscheidet“.

**Regel 2 und Importregeln.** `apps/backup` importiert nur npm-Pakete und Node-Bausteine, höchstens `@fluvo/schemas`; nie `apps/api`, `packages/core`, `packages/db` oder ein Modul. Heute passt das nicht zu `.dependency-cruiser.cjs`:

- `app-allowed-deps` und `app-src-no-node-builtins` behandeln jedes `apps/*` außer `apps/api` als Oberfläche im Browser — `apps/backup` dürfte dann weder `node:child_process` noch `node:fs` nutzen. Ausnahme für `apps/backup` plus eine eigene Regel `backup-allowed-deps` (wie oben).
- `no-direct-pg` erlaubt den Treiber `pg` nur in `packages/db`, weil der einzige Datenzugang des Programms `withTenant` ist. Die Sicherung braucht `pg` für Sperre, Selbstprüfung der Rolle und Prüf-Abfragen — ohne Restaurant-Kontext. Vorschlag: enge Ausnahme nur für einen Adapter-Ordner in `apps/backup`; ebenso `@aws-sdk/client-s3` nur im Speicher-Adapter (neue Regel). Beides mit Gegenprobe-Test wie die bestehenden Regeln. Die Lockerung von `no-direct-pg` steht unter „Was Sirat entscheidet“.

Der Lader `apps/api/demo/enable-ts.mjs` gehört zu `apps/api`; `apps/backup` sollte ohne ihn laufen (nur eigene Dateien und npm-Pakete) — im Plan S1 prüfen.

**Dockerfile und Prüfkette.** Eigenes Ziel `backup`: nur die Laufzeit-Abhängigkeiten von `@fluvo/backup`, keine Tablet-App, keine Migrationen, ohne Root, ohne Port, ohne Paketmanager, keine Schlüssel im Image (auch der öffentliche Schlüssel kommt je Umgebung aus der Umgebung). `apps/backup/package.json` in die Liste der Manifeste (`tools/image-check` meldet sonst die Lücke). `pnpm check:backup` mit Wegwerf-Containern ist ein eigener Schritt; ob er in `pnpm check` und die CI gehört, klärt der Plan S2 (er braucht Docker).

## D5 · Zeitplan

| Weg | Folgen |
|---|---|
| **a · im Sicherungs-Container (`serve`)** | eine Steuerung: Compose startet ihn, Docker startet ihn nach einem Absturz neu. Uhr hereingereicht, testbar. Hängt er, fällt das über das ausbleibende Lebenszeichen beim Wächter auf. |
| b · Zeitgeber des Betriebssystems (cron, systemd) | zweite Steuerung neben Compose; ADR 0059 Frage 9 Weg C hat das verworfen. Zeitplan stünde außerhalb des Repos. |
| c · Job im Programm (pg-boss in `apps/api`) | das Programm bräuchte den Sicherungs-Zugang; ADR 0059 Frage 7 verbietet das. Verworfen. |
| d · Zeitplan in der Datenbank (Erweiterung wie `pg_cron`) | kann `pg_dump` nicht starten, neue Erweiterung. Verworfen. |

**Empfehlung: a, wie im Plan.** Einzelheiten:

- Rhythmus ist eine Einstellung (Q87), Startwert täglich (ADR 0059).
- **Versäumte Läufe:** Nach einem Neustart läuft genau ein Abzug, wenn der letzte erfolgreiche älter ist als der Abstand — nicht einer je versäumtem Termin.
- **Stand des letzten Laufs:** aus den Zeitstempeln in den Namen der verschlüsselten Dateien im Ordner des Containers. Keine Tabelle: Sie bräuchte `tenant_id` (Regel 6), und `fluvo_backup` darf nicht schreiben.
- **`once`** (Sicherung vor einem Deploy, AP-156): läuft als kurzlebiger Container aus demselben Image, macht immer einen frischen Abzug samt Probe und endet mit Exit-Code ungleich 0, wenn etwas fehlschlägt — dann bricht der Deploy ab.
- **Doppelläufe:** Sperre per Advisory Lock (eine Sperre in Postgres, die an der Verbindung hängt und ohne Tabelle und ohne Schreibrecht auskommt; reißt die Verbindung ab, ist sie frei). `serve` überspringt einen Lauf, wenn die Sperre belegt ist; `once` wartet mit Zeitgrenze und macht danach seinen eigenen.
- **Lebenszeichen:** jeder erfolgreiche Lauf meldet sich beim Wächter über die Melde-Adresse „Sicherung“ ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md) Abschnitt 1), nur Status und Zeit; ein Fehlschlag meldet „gescheitert“. Die Adresse kennt nur der Sicherungs-Container.

*Nachtrag 2026-12-24 (AP-261, kein Fehlalarm nach einem Neustart):* Nach einem Neustart des Servers achtet Docker nicht auf die Reihenfolge, in der die Container starten.

- **Warten:** `serve` wartet beim Start bis zu 5 Minuten auf Datenbank und Speicher, jeder Lauf ebenso lange auf die Prüf-Datenbank. Erst danach meldet er „gescheitert“. Falsche Rechte, eine falsche Rolle oder ein ungeschützter Speicher alarmieren weiter sofort; lehnt die Datenbank schon die Anmeldung ab, kommt der Alarm nach den 5 Minuten. `once` wartet nur auf die Prüf-Datenbank, nicht auf Datenbank und Speicher. Wird ein Lauf beim Warten auf die Prüf-Datenbank beendet, ist das kein Alarm (`run_aborted`); `once` endet trotzdem mit Exit-Code 1.
- **„Gut“ beim Start:** Ist die letzte Sicherung noch nicht wieder fällig, meldet `serve` beim Start „gut“. Sonst bliebe ein Alarm bis zum nächsten Lauf stehen.
- **Ein echter Fehlschlag bleibt rot:** Ein gescheiterter Lauf, auch ein `once` mit gescheiterter Startprüfung, hinterlässt die Datei `last-run.failed` im Sicherungsordner. Solange sie da ist, meldet der Start kein „gut“; erst ein erfolgreicher Lauf entfernt sie. Lässt sich die Datei nicht lesen, meldet der Start ebenfalls kein „gut“.
- **Grenzen:** „Gut“ beim Start stützt sich auf den Dateinamen der letzten Sicherung und auf `last-run.failed`. Lässt sich die Datei nicht schreiben (`failure_mark_write_failed`), vergisst ein Neustart den Fehlschlag. Das „Gut“ stellt außerdem die Uhr des Wächters neu: Bleibt der nächste Lauf danach ganz stumm, kommt der Alarm bis zu einen Tag später. Ein Lauf, der scheitert, alarmiert weiter sofort. Das Hochladen hat keine Zeitgrenze; hängt es, fällt das erst dem Wächter auf.

*Nachtrag 2026-12-25 (AP-286, Status: vorgeschlagen — wartet auf Sirats Ja):* Ein Lebenszeichen gilt nur als angekommen, wenn der Wächter es bestätigt.

- **Regel:** Es zählt allein ein 2xx mit genau „OK“ als Antwort. Bei einem gelöschten Eintrag oder zu vielen Rufen antwortet der Wächter ebenfalls mit 200 und sagt es nur im Text. Alles andere, auch eine leere Antwort oder eine Umleitung, steht als `heartbeat_failed` im Protokoll; `watcher` nennt den Eintrag (`backup` oder `register`), `reason: not_counted` heißt „geantwortet, aber nicht gezählt“. Adresse und Antworttext erscheinen nie.
- **Strenger als der Server** ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md), Nachtrag 2026-12-24): Dort löste ein Irrtum einen Fehlalarm aus. Bei Sicherung und Register kostet er nur eine Protokollzeile, bei der Plattenwarnung einen gescheiterten Lauf.
- **Gilt für** Sicherung, Löschregister und Plattenwarnung. Am Ergebnis einer Sicherung ändert eine gescheiterte Meldung nichts; die Plattenwarnung endet dann mit Fehler.
- **Grenzen:** Einen gelöschten Eintrag sieht nur, wer ins Protokoll schaut; der Wächter selbst schweigt dann. Wie er auf Rufe an einen pausierten Eintrag antwortet, ist nicht geprüft.

## D6 · Basis-Image des Sicherungs-Containers

`pg_dump` und `pg_restore` müssen zur Hauptversion des Servers passen (heute PostgreSQL 17, Image in `docker-compose.yml` nach Digest gepinnt). Das Node-Image (`node:24-bookworm-slim`) bringt kein `pg_dump` 17 mit.

| Weg | Folgen |
|---|---|
| **a · dasselbe gepinnte Datenbank-Image als Basis, Node aus dem gepinnten Node-Image hineinkopiert** | Werkzeuge genau in der Version des Servers und der Proben-Instanz; ein Update der Datenbank zieht sie automatisch mit. Größeres Image, enthält auch die Server-Programme (laufen dort nicht). |
| b · Node-Image plus Client-Pakete aus der Paketquelle von PostgreSQL | schlankes Image; eine fremde Paketquelle samt Schlüssel im Bau, Unterversion muss eigens festgeschrieben werden, kann vom Server abweichen. |
| c · offizielles Postgres-Image ohne PostGIS | wie a, aber ein zweites Image, das eigens im Gleichschritt gehalten werden muss. |

**Vorschlag: a.** Ein Prüfschritt stellt sicher, dass Datenbank-, Proben- und Sicherungs-Image denselben Digest nennen. `age` kommt aus den Paketquellen der Basis mit festgeschriebener Version oder als offizielle Release-Datei mit geprüfter Prüfsumme — Wahl im Plan S2.

## D7 · System-Ereignis nach einem Rückspielen (nur eingeordnet)

Regel 7 verlangt: nichts ändern, nur anfügen. `order_events` erlaubt schon heute Ereignisse ohne Bestellung (`order_id` und `seq` leer, z. B. Anmelde-Ereignisse), aber jedes trägt eine `tenant_id`. Ein Ereignis „Lücke von … bis …“ wäre also eines je Restaurant. Offen für das Folge-Paket:

1. Wo es liegt: als Ereignis ohne Bestellung in `order_events`, in einer eigenen Tabelle mit `tenant_id` und RLS, oder nur im Vorfall-Protokoll außerhalb der Datenbank.
2. Wer es schreibt: ein Betreiber-Befehl mit `fluvo_app` über `withTenant` (nicht der Sicherungs-Container — er darf nicht schreiben).
3. Wie es zum Nummernsprung (Q69) und zur Nacherfassung aus der Lücke (Q87, Steuerberaterin) passt.

---

## Prüfung gegen die zehn Regeln und die Prüfliste

| Punkt | Ergebnis |
|---|---|
| Regel 1 · ein Monolith, eine DB, ein Deployment | eingehalten in der Auslegung oben: Sicherung ist Betrieb; die Proben-Instanz ist ein Prüfgerät ohne dauerhafte Daten. Eine Compose-Datei, ein Deploy. **Auslegung braucht Sirats Ja.** |
| Regel 2 · Modulgrenze | eingehalten — `apps/backup` importiert kein Modul, nicht `apps/api`, nicht `core`/`db`; maschinell geprüft durch eigene Regel. |
| Regel 6 · Mandantentrennung | Programm unverändert nur mit `fluvo_app`, RLS auf jeder Tabelle, Probe prüft beides. `fluvo_backup` umgeht RLS nur lesend, nur aus dem Sicherungs-Netz, Passwort nur im Sicherungs-Container — ersetzt den Superuser von heute. Keine neue Tabelle. **Braucht Sirats Ja.** |
| Regel 7 · Event-Log unveränderlich | nicht berührt: der Abzug liest nur, die Probe schreibt in eine Wegwerf-Kopie, Rückspielen nur von Hand. System-Ereignis nach einem Rückspielen: Folge-Paket (D7). |
| Regel 8 · keine Personendaten in Logs | Klartext nur in Leitungen und im Arbeitsspeicher der Probe. Der Sicherungs-Container protokolliert nur feste Meldungen, Datei- und Rollennamen, Zahlen und SQLSTATE — nie die rohe Fehlerausgabe von `pg_restore`, die Werte enthalten kann (heute kürzt `summarizeToolError` sie). Lebenszeichen nur Status und Zeit. |
| Regel 10 · Anbieter hinter Adaptern | Speicher hinter einem Adapter über die S3-Schnittstelle, SDK nur dort; Wächter über eine Melde-Adresse. Verschließen über `age` hinter einer eigenen Stelle. |
| Prüfliste 7 · Internetausfall | Küche und Bon unberührt. Ohne Netz scheitert nur das Hochladen; die Datei bleibt verschlüsselt im Ordner, der Fehlschlag wird gemeldet. |
| Prüfliste 8 · bewegliche Teile | neu: Sicherungs-Container, Proben-Instanz, zwei interne Netze, Programm `age`, S3-Bibliothek. Weggelassen: Zeitgeber des Betriebssystems, Docker-Zugriff, Sicherungsrolle mit Umbau-Rechten. |

## Neue Abhängigkeiten und Unterauftragsverarbeiter

- **Neu:** Programm `age` (im Image), `@aws-sdk/client-s3` (nur Speicher-Adapter) — beide von Sirat freigegeben (A). `pg` und `zod` sind im Repo schon vorhanden, neu nur in `apps/backup`.
- **Unterauftragsverarbeiter:** kein neuer durch diese ADR. Der zweite Sicherungsort bleibt Q87/Q90 (Sirat wählt Anbieter samt AVV); der Wächter bleibt ADR 0059/0060.

## Folgen

- **Einfacher:** Sicherung ohne Zutun und ohne Docker-Zugriff; die Probe prüft genau die Bytes, die abgelegt werden; der Superuser bleibt in seinem Container.
- **Schwerer:** zwei Container und zwei Netze mehr; eine Rolle, die alle Restaurants lesen kann, muss eng gehalten und geprüft werden; die Proben-Instanz braucht Arbeitsspeicher in Größe der Datenbank; drei Images müssen im Gleichschritt bleiben.

## Nachzuziehen (nur genannt)

- **ADR 0059:** Nachtrag — Frage 2 Bedingung 2: zusätzlich Sicherungs-Netz (Datenbank, Sicherung) und Proben-Netz (Sicherung, Probe); Bedingung 3: Sicherungsrolle nur aus dem Sicherungs-Netz, Superuser-Regel gilt für die Datenbank der Anwendung. Frage 8: Wortlaut „nie auf dem Testserver“ nach A klarstellen; Löschregister bei AP-088. **Erledigt 2026-11-16** (Nachtrag 2026-11-16).
- **AP-157:** Abnahmekriterien nach A (Register zu AP-088, Schritte nach Rückspielen in eigenes Paket **AP-165**); neues Paket dafür anlegen. **AP-155:** Netze, `pg_hba`, Einrichtungs-Skript, Proben-Instanz; Kriterium „zwei Netze“ anpassen. **AP-156:** `once` als Schritt „sichern“. **AP-088:** Register sofort beim Löschen wegschreiben.
- **`.dependency-cruiser.cjs`:** Regeln für `apps/backup` (D4). **`.claude/rules/security.md`:** Ausnahme von „nur über `withTenant`“ für den Sicherungs-Container — **erledigt 2026-11-16**. **Dockerfile:** Ziel `backup`.
- **Briefing §5.1:** `apps/backup` in die Repo-Struktur. **open-questions:** Q87 (Startwerte der Fristen, Probe am Testserver), Q10 (Höchstdauer), Q69/Q87 (Folge-Paket) — **open-questions erledigt 2026-11-16**.
- Verhältnis zu `tools/pilot-db` (lokal weiter nutzen oder auf `apps/backup` umstellen): Plan S2.

## Wann neu bewerten

- Die Datenbank passt nicht mehr bequem in den Arbeitsspeicher der Proben-Instanz → Probe auf Platte (verschlüsselt) oder auf einem eigenen Wegwerf-Server.
- Q87 verlangt kürzere Verlustzeiten → laufende Mitschrift (ADR 0059 Frage 8 Weg B); dann braucht es eine Rolle mit Replikationsrecht, neu zu entscheiden.
- Die Datenbank zieht auf einen eigenen Server oder zu einem verwalteten Dienst → Netze, TLS (Q32) und Rolle neu bewerten.
- PostgreSQL bekommt eine Hauptversion → Images gemeinsam erneuern, Probe zuerst auf dem Testserver.
- Eine zweite Programm-Instanz oder mehrere Server → Sperre und Zeitplan neu prüfen.

## Was nicht geklärt ist

- Ob der gewählte Speicher-Anbieter Sperre gegen Löschen, Versionen und einen Zugang „nur neu anlegen“ so anbietet, und ob die Prüfung der Ankunft ohne Leserecht auskommt (Plan S5, Wahl des Anbieters).
- Ob der Server eine Auslagerungsdatei hat: Arbeitsspeicher der Proben-Instanz könnte sonst unverschlüsselt auf die Platte gelangen (AP-152/AP-155 prüfen).
- Wie genau der Öffnungsschlüssel im Ernstfall hereingereicht und danach entfernt wird (Plan S8).
- Ob `pnpm check:backup` in der CI laufen kann (braucht Docker).
- Die Fragen an Steuerberaterin und Anwalt aus Q87 und Q10 bleiben offen.

## Was Sirat entschieden hat (2026-11-16)

**Ausdrücklich bejaht:**

1. **Rolle `fluvo_backup` mit `BYPASSRLS`** (nur lesend, nur aus dem Sicherungs-Netz, Passwort nur im Sicherungs-Container) und die Ausnahme in `security.md` dafür — **Ja** (D3).
2. **Zweite Postgres-Instanz als Wegwerf-Probe** im Arbeitsspeicher mit eigenem Superuser übers Netz (Auslegung Regel 1, Klarstellung ADR 0059 Frage 2 Bedingung 3) — **Ja** (D3, D4).
3. **Ausnahme von der Prüfregel `no-direct-pg`** für einen Adapter-Ordner in `apps/backup` — **Ja** (D4).
4. **Probe nie auf dem Testserver:** auf dem Testserver wird nie eine Produktions-Sicherung geöffnet; der Testserver sichert und probt seine eigenen Testdaten mit eigenem Schlüssel — **bestätigt** (A).

**Zur Kenntnis genommen** (ohne Widerspruch):

5. Code in `apps/backup`, eigenes Image-Ziel (D4).
6. Zeitplan im Container, `once` vor dem Deploy, Sperre per Advisory Lock (D5).
7. Basis-Image = Datenbank-Image mit hineinkopiertem Node (D6).
8. Rolle per Einrichtungs-Skript im Datenbank-Container, für bestehende Instanzen einmal als Betreiber-Befehl (D3).
9. **Höchstdauer:** Startwert 30 Tage (gleich der Aufbewahrung) bis zur Antwort des Anwalts zu Q10 — **Ja**.

## Nachtrag 2026-11-17 — Anbieter des zweiten Orts

Sirat hat den zweiten Sicherungsort gewählt: **OVHcloud Object Storage, Standort Deutschland**. Der Anbieter bietet, was Plan S5 und „Was nicht geklärt ist“ voraussetzen: Sperre COMPLIANCE mit Versionen, Löschen per ausdrücklichem Deny sperrbar, bedingtes Anlegen (`IfNoneMatch: *`) dokumentiert, DPA in den Vertragsunterlagen. Zu beachten: Für den Eigentümer des Speichers greift kein implizites Deny — das Löschen muss ausdrücklich gesperrt werden. Vor dem ersten Einsatz läuft der S3-Adapter einmal gegen den echten Speicher (Prüfsumme SHA-256 bei `requestChecksumCalculation: "WHEN_REQUIRED"`, Prüfung der Sperre beim Start). Neuer Unterauftragsverarbeiter: AVV und Eintrag in die Liste für Anwalt und Verarbeitungsverzeichnis (Q90). Der Wächter ist weiter offen.

**Ergänzt 2026-11-17 (Probelauf):** Der erste Punkt unter „Was nicht geklärt ist“ ist beantwortet. Bei OVHcloud funktioniert `IfNoneMatch: *` (zweites Anlegen → 412), und ein Zugang nur zum Anlegen ist per Nutzer-Richtlinie mit ausdrücklichem Verbot von Löschen, Lesen und Auflisten möglich (`deploy/server/backup/ovh-backup-user-policy.json`). Die Prüfung der Ankunft kommt ohne Leserecht aus, weil der Speicher die Prüfsumme beim Anlegen prüft.

## Nachtrag 2026-11-21 — Pilot-Start ohne die Schritte nach einem Rückspielen

Sirat startet den Piloten, bevor der Befehl aus Abschnitt A und D7 gebaut ist ([AP-165](../arbeitspakete/AP-165-nach-dem-rueckspielen.md) zurückgestellt). Damit gilt „Pflicht vor dem Pilot-Start“ für diesen Punkt vorerst nicht. Risiko: Nach einem Rückspielen fehlen Bestellungen ohne Spur, und Bestellnummern können doppelt vergeben werden. Ersatzregel bis dahin: Nach einem Rückspielen wird fluvo nicht gestartet, bevor Lücke und Nummern von Hand geklärt sind ([betrieb-live-tag.md](../betrieb-live-tag.md), Abschnitt 10).

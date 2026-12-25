# Ernstfall: flovu auf einem neuen Server aus der Sicherung

Für Sirat als Betreiber, wenn der Produktions-Server (`flovu-prod`, `app.flovu.de`) verloren ist (Hardware, Hoster, Einbruch), und für die Übung dieses Wegs auf einem Wegwerf-Server. Eine Reihenfolge zum Abarbeiten, am Ende ein [Übungs-Blatt](#übungs-blatt) mit Stoppuhr. Grundlage: [ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), [ADR 0062](decisions/0062-sicherung-zugang-ort-zeitplan.md), [Notfallplan](betrieb-notfallplan.md) Fall A und E; die Server-Einrichtung folgt dem [Laufzettel des Live-Tags](betrieb-live-tag.md) (unten „Laufzettel“). Automatisch geprüft sind Öffnen, Zurückspielen und Nachholen (Schritte 5, 6.1 und 6.3, `pnpm check:restore`) sowie Wegwerf-Zertifikat, Start und Wechsel zum echten Zertifikat (6.4, 7 und 8, `pnpm check:deploy`, mit einer Attrappe der Zertifikatsstelle). Das Holen bei OVH (4 und 6.2), ein Zertifikat von Let's Encrypt und die Zeiten prüft erst die Übung oder der Ernstfall.

> **Noch nie geprobt.** Weder Übung noch Ernstfall sind bisher gelaufen. Der Laufzettel schätzt zwei bis vier Stunden für den Server; dein Zielwert ist 60 Minuten. Entschieden 2026-12-02: erst üben, dann über den Zielwert entscheiden.

**Alles selbst eingeben.** Schlüssel, Zugangsdaten, Daten und Protokollzeilen mit Kennungen gehen nie in eine Agenten-Sitzung. Jarvis hilft nur mit dem Ablauf. **Hält ein Schritt nicht, was „Erwartet“ sagt: anhalten**, nicht weitermachen.

**Zwei Fenster.** Im Fenster **PowerShell** auf deinem Rechner laufen die Befehle ohne Geheimnis. Im Fenster **Sitzung** bist du auf dem neuen Server angemeldet; dort laufen alle Schritte mit geheimen Werten. Ein Geheimnis nimmt `read -rs` auf (liest eine Zeile, ohne sie anzuzeigen): Wert in KeePassXC kopieren, im Fenster **Rechtsklick ohne Markierung** (fügt ein), Enter. Der Weg über `keepassxc-cli` und eine PowerShell-Leitung zum Server kam ohne ssh-agent leer an und gilt nicht. Der Produktions-Schlüssel liegt bewusst nicht im ssh-agent: Jede `ssh`- und `scp`-Zeile fragt die Passphrase, und die Firewall bremst bei mehr als etwa sechs Anmeldungen in 30 Sekunden — zwischen den Zeilen kurz warten.

| | Übung | Ernstfall |
|---|---|---|
| Server | eigener Wegwerf-Server, danach löschen | neuer Server, bleibt |
| Kurzname | `flovu-uebung` | `flovu-prod`, siehe Frage 1 |
| Holen der Sicherung (Schritt 4) | aus `flovu-backup-prod` bei OVH, mit dem Lese-Zugang | ebenso |
| Ablage neuer Sicherungen | `local-only` (nichts wird zu OVH hochgeladen) | `s3` mit dem Anlegen-Zugang |
| Lebenszeichen an Healthchecks.io | aus: keine Ping-Adresse auf den Server | an (`sicherung-prod`, `register-prod`, `fehler-prod`, `platte-prod`) |
| Adresse (DNS) | bleibt bei der Produktion, Prüfung per `--resolve` | auf den neuen Server umstellen |
| flovu starten (Schritt 7) | gleich nach Schritt 6 | erst nach der Start-Regel unten |
| Nach einem Einbruch | — | neuer SSH-Schlüssel, neue Zugänge, Sicherung von **vor** dem Einbruch, Löschregister nur bis dahin (6.2; Notfallplan Fall E) |

**Start-Regel nach dem Rückspielen.** **Vor Schritt 7 anhalten.** flovu startet erst, wenn diese drei Punkte in deinem Vorfall-Protokoll stehen:

1. **Lücke:** von der zurückgespielten Sicherung bis zum Ausfall. Meist ist das die letzte (Schritt 0), nach einem Einbruch die gewählte ältere.
2. **Letzte Bestellnummer** aus der Lücke, abgelesen vom letzten Bon im Restaurant. flovu zählt nach dem Start ab der letzten Nummer der Sicherung weiter, vergibt die Nummern aus der Lücke also ein zweites Mal.
3. **Das Restaurant weiß Bescheid:** Nummern kommen doppelt vor; die Bons und Zettel aus der Lücke aufheben, nichts nachtragen.

Dann entscheidest du über den Start. Bis dahin arbeitet das Restaurant auf Papier (Notfallplan Fall A). In der Übung gibt es keine Lücke; dort läuft Schritt 7 direkt.

## Fragen an Sirat

Was das Repo nicht belegt; die Anleitung schreibt dafür Platzhalter in spitzen Klammern.

1. > **Frage an Sirat:** Soll der neue Server im Ernstfall den Kurznamen `flovu-prod` übernehmen (in `.ssh/config` nur `HostName` auf die neue IP; dann stimmen die Befehle im Notfallplan weiter), und unter welchem Namen bleibt der alte Server erreichbar, solange er nicht gelöscht ist?
2. > **Frage an Sirat:** Wie heißen die Produktions-Einträge in KeePassXC genau (age-Schlüssel mit Anhang, OVH Lese-Zugang, OVH Anlegen-Zugang, die vier Ping-Adressen), liegen sie in `Flovu_Keys.kdbx`, und heißt der Anhang weiter `flovu-age.txt`? Im Repo steht nur „mit ‚prod‘ im Namen“. Vorschlag: den öffentlichen Schlüssel und Endpunkt, Region und Präfix des Speichers zusätzlich in die Notizen der Einträge legen; ohne Produktion sind sie sonst nur im OVH-Kundenbereich zu finden.
3. > **Frage an Sirat:** Die Übung spielt echte Kundendaten auf einen zweiten Server. Ist das mit AVV und Verarbeitungsverzeichnis abgedeckt?
4. > **Frage an Sirat:** Wie kommt die Zeile `AGE-SECRET-KEY-1…` (Schritte 5 und 6.3) in die Zwischenablage, ohne dass Windows sie im Verlauf behält? Felder kopiert KeePassXC geschützt, einen Anhang nicht. Vorschlag: die Zeile zusätzlich als Passwort-Feld eines eigenen Eintrags ablegen.
5. > **Frage an Sirat:** Schritt 7a (Zugänge vor dem Umstellen sperren) braucht ein schon angemeldetes Gerät, und dessen Browser hat sich HSTS gemerkt (Vorgabe 1 Tag): Er lässt die Warnung zum Wegwerf-Zertifikat nicht wegklicken. Mit welchem Gerät und Browser machst du diesen Schritt — oder sperrst du erst nach dem Umstellen, mit dem Risiko, dass widerrufene Geräte kurz wieder verbinden?
6. > **Frage an Sirat:** Reichen dir die drei Punkte der Start-Regel, oder soll der Start zusätzlich warten, bis die Steuerberaterin gesagt hat, was mit den Belegen aus der Lücke geschieht (Q87)? Vorschlag: nicht warten, sonst ist die Dauer bis zum Start nicht planbar.

## 0 · Stoppuhr und Zeitpunkt

1. **Stoppuhr starten**, Übungs-Blatt daneben legen.
2. Bei Healthchecks.io (`sicherung-prod`) den **letzten erfolgreichen Ping** notieren. Was danach bestellt wurde, ist nicht in der Sicherung (möglicher Verlust: bis dahin).
3. **Nur Ernstfall:** den alten Server im netcup-Panel ausschalten (nicht löschen, keine Neuinstallation) — sonst sichert und pingt er weiter und verdeckt den neuen. Ist er nicht erreichbar: notieren und vor Schritt 2.7 erneut versuchen.

## 1 · Neuen Server einrichten

1. Server bei netcup bestellen, Abbild „Debian 13 … Minimal“, Einstellungen wie im Laufzettel Abschnitt 3 („Einstellungen im netcup-Assistenten“); Hostname in der Übung `flovu-uebung`, nie `flovu-prod`. IP-Adressen notieren. Vor der ersten Anmeldung den Fingerabdruck aus der Panel-Konsole vergleichen (Laufzettel Abschnitt 3, Schritt 3).
2. **Grundausstattung** (Docker, Firewall, Updates, Zeitabgleich — das Minimal-Abbild bringt sie nicht mit): Laufzettel Abschnitt 3b als root, mit beiden Haltepunkten.
3. [entwicklung.md](entwicklung.md), „Einmalig auf einem neuen Server“, **Schritte 1 bis 7**, mit den Produktions-Abweichungen aus Laufzettel Abschnitt 4: kein `ssh-add`, `useradd -u 1001`, `ufw limit 22/tcp`. Schlüssel: der bestehende `flovu_prod_ed25519`; nach einem Einbruch ein neuer, dazu ein neues ghcr-Token und das alte bei GitHub widerrufen (Notfallplan Fall E). Der Eintrag `flovu-uebung` bekommt dieselben Zeilen wie `flovu-prod`. Als `<rechnername>` in Schritt 4 dort `flovu-uebung` (Ernstfall `flovu-prod`).
4. Kurzname für das PowerShell-Fenster setzen (Ernstfall: `flovu-prod`) und prüfen, dass er auf den neuen Server zeigt:

```powershell
$s = 'flovu-uebung'
ssh $s "hostname; docker ps -q | wc -l"
```

   Erwartet: der neue Rechnername und `0`. Sonst anhalten — der Name zeigt auf einen anderen Server.

## 2 · Fassung, Aufstellung, Sitzung

1. **Fassung wählen:** den letzten Commit auf `main` mit grünem Lauf „Image“ (eine neuere Fassung als die verlorene ist in Ordnung, Umbauten laufen nur vorwärts). Release-Datei wie in [entwicklung.md](entwicklung.md) unter „Ausliefern und zurückrollen“, Schritte 1 und 2, nach `$env:TEMP\<commit>.env`; Archiv der Aufstellung wie unter „Einmalig …“, Schritt 9.
2. **Öffentlichen Sicherungsschlüssel** lesen (kein Geheimnis, nur am eigenen Rechner; Eintrag siehe Frage 2):

```powershell
& "C:\Program Files\KeePassXC\keepassxc-cli.exe" attachment-export --stdout "C:\Users\sirat\Tresor\Flovu_Keys.kdbx" "<age-Eintrag prod>" flovu-age.txt | Select-String "public key"
```

3. **Aufstellung:** `prepare-server.sh` wie in „Einmalig …“, Schritt 9, mit dem Rechnernamen **`app.flovu.de`** (auch in der Übung: Türsteher und Prüfung in Schritt 8 hängen an diesem Namen), dem öffentlichen Schlüssel und als **viertem Argument dem Betreiber-Namen** der Produktion (KeePassXC, Eintrag des Betreiber-Bereichs). Ohne ihn bricht es mit `ABBRUCH: Neuer Server: … FLOVU_OPERATOR_HOST …` ab und ändert nichts — ohne den Namen scheitert jeder `$dc`-Befehl dieser Anleitung. Erwartet: `FLOVU_OPERATOR_HOST=<betreiber-name>` in der Ausgabe, `VORBEREITUNG-FERTIG` am Ende, davor die drei Hinweise „nur Protokoll“, „nur auf dem Server“, „ohne Melde-Adressen“ und **kein** Hinweis zu `FLOVU_OPERATOR_…`. Es erzeugt neue Passwörter und einen neuen Schlüssel des Betreiber-Bereichs; die Rollen der Datenbank entstehen beim ersten Start damit. Den Schlüssel danach wie unter 3a behandeln.
3a. **Schlüssel des Betreiber-Bereichs** (erst nach Schritt 5, in der Sitzung). **Ernstfall:** den alten aus KeePassXC zurückspielen, sonst gehen die Codes der Konten nicht mehr. Der Wert wird verdeckt eingetippt (eingefügt), steht nie im Befehl, im Befehlsverlauf oder in der Prozessliste, und nur in der richtigen Form ersetzt er die Zeile:

```bash
read -rs -p 'Alter Schlüssel (verdeckt): ' k; echo
f=/srv/flovu/secrets/app.env
if [[ "$k" =~ ^[A-Za-z0-9_-]{43}$ ]]; then t="$(mktemp /srv/flovu/secrets/.app.env.XXXXXX)" && { grep -v '^FLOVU_OPERATOR_TOTP_KEY=' "$f" > "$t" || [ $? -eq 1 ]; } && printf 'FLOVU_OPERATOR_TOTP_KEY=%s\n' "$k" >> "$t" && chmod 600 "$t" && mv "$t" "$f" && echo ersetzt; else echo 'Form falsch, nichts geändert'; fi
unset k t
grep -c '^FLOVU_OPERATOR_TOTP_KEY=[A-Za-z0-9_-]\{43\}$' "$f"; ls -l "$f"
```

   Erwartet: `ersetzt`, dann `1` und `-rw-------` für `flovu`. `Form falsch`: den Eintrag in KeePassXC prüfen (43 Zeichen, ohne Leerzeichen) und den Block wiederholen. Fehlt `ersetzt` ohne diese Meldung, ist `app.env` unverändert; eine liegen gebliebene Datei `.app.env.XXXXXX` im Ordner `/srv/flovu/secrets` darf gelöscht werden (`rm /srv/flovu/secrets/.app.env.*`). **Übung:** nichts zurückspielen; den neuen Schlüssel trotzdem wie in [betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md), Schritt 2.4, einmal anzeigen, im Tresor als Übungs-Eintrag ablegen und das Fenster schließen. Ein Server, dessen Schlüssel nur auf dem Server liegt, verliert mit ihm alle Codes.
4. Release-Datei und Hilfsskript hochladen, Abkürzung setzen. `$dc` nimmt hier die Release-Datei selbst, nicht `state/release.env` wie im Notfallplan — die gibt es erst nach Schritt 7:

```powershell
$r = '<commit>.env'
scp $env:TEMP\$r ${s}:/srv/flovu/releases/
scp deploy\server\host\set-secret.sh ${s}:
ssh $s "chmod 700 ~/set-secret.sh"
$dc = "docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/releases/$r"
```

5. **Sitzung öffnen:** zweites PowerShell-Fenster, `ssh flovu-uebung` (Ernstfall `flovu-prod`), dann (`<commit>` wie oben):

```bash
hostname
set -o pipefail
dc="docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/releases/<commit>.env"
tc="env FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env"
```

   Erwartet: `hostname` zeigt den neuen Rechnernamen. **Nach jeder neuen Anmeldung diesen Schritt wiederholen** und ab Schritt 4 auch `n=` neu setzen.

6. **Ort der Sicherungen (Übung und Ernstfall).** `fetch` und `register-fetch` brechen ohne Endpunkt, Region und Speicher ab (`apps/backup/src/config.ts`); `prepare-server.sh` setzt nur `local-only`. Die Werte sind nicht geheim. **Übung:** von der laufenden Produktion ablesen (nur lesen), im PowerShell-Fenster:

```powershell
ssh flovu-prod "grep -E '^FLOVU_BACKUP_S3_(ENDPOINT|REGION|BUCKET|PREFIX)=' /srv/flovu/secrets/backup.env"
```

   **Ernstfall:** aus dem OVH-Kundenbereich (Object Storage, Speicher `flovu-backup-prod`) oder aus KeePassXC (Frage 2). Dann in der Sitzung, je Zeile den Wert eintragen:

```bash
printf '%s\n' local-only | ~/set-secret.sh backup FLOVU_BACKUP_STORAGE
printf '%s\n' '<endpunkt>' | ~/set-secret.sh backup FLOVU_BACKUP_S3_ENDPOINT
printf '%s\n' '<region>' | ~/set-secret.sh backup FLOVU_BACKUP_S3_REGION
printf '%s\n' flovu-backup-prod | ~/set-secret.sh backup FLOVU_BACKUP_S3_BUCKET
```

   Zeigte die Produktion auch `FLOVU_BACKUP_S3_PREFIX`, denselben Wert ebenso setzen — sonst findet `fetch` nichts. Erwartet: zuerst `FLOVU_BACKUP_STORAGE gesetzt (10 Zeichen)` (die Probe), dann je eine Zeile „… gesetzt“. Sonst anhalten.

   **In der Übung nie Zugang, Ping-Adresse oder `s3` setzen** — sonst landen Übungs-Sicherungen gesperrt im Produktions-Speicher, und Pings der Übung verdecken Ausfälle der Produktion. Die Übung springt von hier zu Schritt 3.

7. **Nur Ernstfall — Zugang und Wächter.** Nach einem Einbruch zuerst: bei OVH einen neuen Anlegen-Nutzer mit der Richtlinie `deploy/server/backup/ovh-backup-user-policy.json` anlegen und den alten löschen; die vier Prüfungen bei Healthchecks.io mit neuen Ping-Adressen; alles in KeePassXC ablegen. Dann in der Sitzung — Zugang:

```bash
read -rs v; printf '%s\n' "$v" | ~/set-secret.sh backup FLOVU_BACKUP_S3_ACCESS_KEY_ID; unset v
read -rs v; printf '%s\n' "$v" | ~/set-secret.sh backup FLOVU_BACKUP_S3_SECRET_ACCESS_KEY; unset v
```

   Ping-Adressen je Zeile einmal einfügen, aus dem KeePassXC-Eintrag kopiert, ohne Schrägstrich am Ende: `sicherung-prod`, `register-prod`, `fehler-prod`.

```bash
read -rs v; printf '%s\n' "$v" | ~/set-secret.sh backup FLOVU_BACKUP_HEARTBEAT_URL; printf '%s/fail\n' "$v" | ~/set-secret.sh backup FLOVU_BACKUP_HEARTBEAT_FAIL_URL; unset v
read -rs v; printf '%s\n' "$v" | ~/set-secret.sh backup FLOVU_BACKUP_REGISTER_HEARTBEAT_URL; printf '%s/fail\n' "$v" | ~/set-secret.sh backup FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL; unset v
read -rs v; printf '%s/fail\n' "$v" | ~/set-secret.sh app FLOVU_ERROR_REPORT_URL; printf '%s\n' "$v" | ~/set-secret.sh app FLOVU_ERROR_REPORT_RESET_URL; unset v
printf '%s\n' watcher | ~/set-secret.sh app FLOVU_ERROR_REPORT_MODE
printf '%s\n' s3 | ~/set-secret.sh backup FLOVU_BACKUP_STORAGE
```

   Plattenwarnung (Adresse von `platte-prod`):

```bash
read -rs u; (umask 077; printf 'FLOVU_DISK_WATCH_URL=%s\nFLOVU_DISK_WATCH_FAIL_URL=%s/fail\n' "$u" "$u" > /srv/flovu/secrets/disk-watch.env); unset u
```

   Erwartet: `cut -d= -f1 /srv/flovu/secrets/backup.env /srv/flovu/secrets/app.env /srv/flovu/secrets/disk-watch.env` zeigt alle Namen; `/usr/local/bin/flovu-disk-watch` zeigt „Platte in Ordnung …“.

## 3 · Datenbank leer starten

```powershell
ssh $s "$dc up -d --wait db"
```

Erwartet: `db` ist `Healthy`. Die Einrichtungs-Skripte legen Rollen (auch `fluvo_operator`) und die leere Datenbank `fluvo` an. flovu selbst läuft noch nicht.

## 4 · Sicherung von OVH holen (Sitzung)

Der erste `run` holt die Images `backup` und `ops` von ghcr.io; scheitert das, fehlt die Anmeldung aus Schritt 1.3. Lese-Zugang: erst den Zugangsschlüssel (Benutzername im Eintrag), dann das Geheimnis (Passwort). `--no-deps`, weil die Datenbank schon läuft und die Probe-Instanz nicht gebraucht wird. **Nach einem Einbruch nicht `--latest`:** im OVH-Kundenbereich (Object Storage, `flovu-backup-prod`) den Namen einer Sicherung von **vor** dem Einbruch heraussuchen und statt `--latest` angeben.

```bash
read -rsp 'Zugangsschlüssel: ' u; echo; read -rsp 'Geheimnis: ' p; echo; n=$(printf '%s\n%s\n' "$u" "$p" | $dc run --rm --no-deps -T backup fetch --latest); unset u p; echo "$n"
```

Erwartet: `fetch_succeeded`, darunter der Name der Sicherung (steht jetzt in `n`). `credentials_rejected`: Reihenfolge Benutzername/Passwort prüfen. Nennt die Meldung `FLOVU_BACKUP_S3_…`: Schritt 2.6 fehlt.

## 5 · Öffnen und zurückspielen (Sitzung)

Erst die Auslagerung prüfen: `cat /proc/swaps` zeigt nur die Kopfzeile. Sonst anhalten. Einzufügen ist dann die Zeile `AGE-SECRET-KEY-1…` aus dem Anhang des age-Eintrags (Frage 4). Geöffnet wird nur im Dienst `backup-open`: Er hat kein Netz, und Docker schreibt seine Ausgabe nicht ins Protokoll des Servers. `wrong_service` heißt, dass im Befehl `backup` statt `backup-open` steht.

```bash
set -o pipefail; read -rs k; printf '%s\n' "$k" | $dc run --rm --no-deps -T backup-open decrypt $n | $dc exec -T -e 'PGOPTIONS=-c log_min_messages=panic' db pg_restore -U postgres -d fluvo --single-transaction --exit-on-error; echo Exit=$?; unset k
```

Erwartet: `decrypt_succeeded` und `Exit=0`. Bei jedem anderen Ergebnis ist **nichts** zurückgespielt (alles oder nichts) — anhalten.

Abzüge ab Migration 0055 brauchen die Rolle `fluvo_operator` im Ziel, sonst bricht das Rückspielen ab. Schritt 3 legt sie mit an (Skript 40). Ziel ist eine ältere Datenbank ohne sie: Rolle vor dem Rückspielen anlegen wie in [entwicklung.md](entwicklung.md), „Vor dem Einspielen dieser Fassung …“, Schritte 2 bis 4.

## 6 · Vor dem Start: Löschungen nachholen

Der zurückgespielte Stand enthält Kundendaten, die seit der Sicherung gelöscht wurden. Das Löschregister bei OVH kennt jede dieser Löschungen; die Befehle holen sie nach, bevor flovu startet. Gilt auch in der Übung. Nach einem Einbruch mit Zeitgrenze (Punkt 2).

1. **Umbau** (PowerShell), damit der Befehl in 3 zur Datenbank passt:

```powershell
ssh $s "$dc run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/migrate.ts"
```

   Erwartet: „Umbau fertig: …“.

2. **Register holen** (Sitzung, Lese-Zugang wie in Schritt 4):

```bash
read -rsp 'Zugangsschlüssel: ' u; echo; read -rsp 'Geheimnis: ' p; echo; printf '%s\n%s\n' "$u" "$p" | $dc run --rm --no-deps -T backup register-fetch; unset u p
```

   Erwartet: `register_fetch_succeeded` und darunter eine Zahl (Objekte im Register; `0` heißt: nie etwas gelöscht).

   **Nach einem Einbruch mit Zeitgrenze:** Wer den Server übernommen hatte, konnte Einträge ablegen, die auf dem sauberen Stand echte Daten löschen würden. Zeitpunkt wählen, zu dem der Server sicher noch sauber war, im Zweifel den der gewählten Sicherung, und in UTC umrechnen (PowerShell):

```powershell
([datetime]'<JJJJ-MM-TT hh:mm>').ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
```

   Dann in der Zeile oben `register-fetch` durch `register-fetch --before <UTC-Zeitpunkt>` ersetzen. Es zählt allein, wann OVH den Eintrag abgelegt hat; diese Zeit kann der Server nicht setzen. Ein früherer Lauf ohne Grenze schadet nicht, der Ordner enthält danach genau die Auswahl. Erwartet: zusätzlich `excluded` (so viele blieben draußen). **Zeitpunkt und diese Zahl ins Vorfall-Protokoll:** Auch echte Löschungen danach fehlen jetzt. Nach dem Start beim Restaurant nachfragen, wer seitdem gelöscht werden wollte, und das im Inhaber-Bereich noch einmal tun. Ist `excluded_out_of_order` größer als 0, kann auch eine ältere Löschung darunter sein: weiter zurück nachfragen. `stored_at_missing` oder `replaced_meanwhile`: anhalten, nicht ohne Grenze weitermachen.

3. **Öffnen und nachholen** (Sitzung, Schlüssel und Dienst wie in Schritt 5). Die geöffnete Liste enthält nur Kennungen und fließt direkt in den Befehl:

```bash
set -o pipefail; read -rs k; printf '%s\n' "$k" | $dc run --rm --no-deps -T backup-open register-decrypt | $dc run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/register-apply.ts --file -; echo Exit=$?; unset k
```

   Erwartet: `register_decrypt_succeeded` mit `entries` gleich der Zahl aus Punkt 2, „Nachgeholt: Kundeneinträge …, Bestellungen …, Rückruf-Zettel …“ und `Exit=0`. Fehlt eines davon: anhalten, auch wenn „Nachgeholt: … 0“ dasteht; dann kam nichts an, und Gelöschtes wäre wieder da. Der Befehl darf wiederholt werden; was schon weg ist, überspringt er.

4. **Wegwerf-Zertifikat** (Sitzung). Der Türsteher antwortet nur mit passendem Zertifikat, und ein echtes gibt es erst, wenn die Adresse auf diesen Server zeigt. Bis dahin tut es ein selbst ausgestelltes für beide Rechnernamen ([ADR 0064](decisions/0064-server-aufstellung-und-deploy-befehl.md), Nachtrag 2026-12-24):

```bash
$tc bash /srv/flovu/app/deploy/server/temporary-certificate.sh create
```

   Erwartet: „Fertig: Wegwerf-Zertifikat für beide Rechnernamen liegt bereit.“ Solange es liegt, fragt der Türsteher kein echtes an, auch nicht in der Übung. Ein späterer Lauf von `prepare-server.sh` bricht damit vor dem Tausch ab und nennt die Dateien. Im Ernstfall **muss** es nach dem Umstellen der Adresse weg (Schritt 8).

5. Sitzung schließen: `unset u p k v; exit`.

**Nur Ernstfall:** Zeitraum der Lücke (Schritt 0 bis Ausfall) ins Vorfall-Protokoll (außerhalb des Repos); Belege aus der Lücke: Steuerberaterin (Q87). Dann die **Start-Regel** oben: vor Schritt 7 anhalten.

## 7 · flovu starten

```powershell
ssh $s "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env /srv/flovu/app/deploy/server/deploy.sh /srv/flovu/releases/$r"
```

Erwartet: „Sicherung fertig.“, „Umbau fertig: 0 Migration(en) angewandt.“ und „Fertig: … läuft und antwortet durch den Türsteher“, als letzte Zeile `Stand: Auslieferung …`; sie in deine Notiz auf dem PC übernehmen, nicht ins Repo. Das Skript sichert zuerst die zurückgespielte Datenbank (in der Übung nur auf dem Server) und prüft das Lebenszeichen durch den Türsteher. Meldet es „Erste Fassung nicht gesund; Dienste angehalten“: Meldete Schritt 6.4 „Fertig“? Wenn nicht, nachholen und diesen Befehl wiederholen. Sonst anhalten, das Ergebnis aufs Übungs-Blatt; die Übung endet hier mit Schritt 9.

## 7a · Zugänge nachholen (nur Ernstfall, vor dem Umstellen der Adresse)

Der zurückgespielte Stand kennt Geräte, Personen und PINs, die seit der Sicherung gesperrt wurden, als gültig. Das bleibt Handarbeit und muss fertig sein, **bevor** die Adresse umgestellt wird — danach verbinden sich Tablets und Drucker von selbst. Gerät und Browser: Frage 5.

1. Editor **als Administrator** öffnen, `C:\Windows\System32\drivers\etc\hosts`, Zeile `<IPv4 des neuen Servers> app.flovu.de` anfügen, speichern.
2. Im Browser als Inhaber anmelden und wie in [entwicklung.md](entwicklung.md), „Ernstfall: eine Sicherung in Betrieb nehmen“, Schritt 5, alles erneut sperren. Nach einem Einbruch zusätzlich Notfallplan Fall E, Schritt 3.
3. Die Zeile aus der `hosts`-Datei wieder entfernen, dann in PowerShell `ipconfig /flushdns`.

## 8 · Von außen prüfen

- **Übung** (Adresse zeigt weiter auf die Produktion). Kein Browser, keine Warnung zum Bestätigen: `curl.exe` fragt den neuen Server direkt, `-k` nimmt das Wegwerf-Zertifikat hin.

```powershell
curl.exe -k --resolve app.flovu.de:443:<IPv4 des neuen Servers> https://app.flovu.de/api/health
```

  Erwartet: `{"ok":true}`.
- **Ernstfall:** beim Domain-Anbieter A- und AAAA-Eintrag für `app.flovu.de` auf die neuen Adressen umstellen, am besten gleich auch die des Betreiber-Namens. Erst danach prüfen, und nur mit `Resolve-DnsName app.flovu.de -Server 9.9.9.9` (nicht bei `root-dns.netcup.net`; eine Abfrage vor dem Eintrag merken sich Router und Anbieter über Stunden). Zeigt es beide Adressen: **Pflicht** — in einer Sitzung (Schritt 2.5 wiederholen) das Wegwerf-Zertifikat entfernen; der Türsteher holt dabei ein echtes:

```bash
$tc bash /srv/flovu/app/deploy/server/temporary-certificate.sh remove
```

  Erwartet: „Fertig: Der Türsteher antwortet mit einem Zertifikat der Zertifikatsstelle.“ „Kein echtes Zertifikat“: Einträge und Port 80 prüfen, eine Viertelstunde warten, denselben Befehl wiederholen; Let's Encrypt lässt nur etwa fünf Fehlversuche je Stunde zu. Dann `curl.exe -4 https://app.flovu.de/api/health` und dasselbe mit `-6`, beide `{"ok":true}` ohne `-k`, und updown.io meldet „wieder erreichbar“. Tablets und Drucker verbinden sich von selbst.

**Stoppuhr stoppen.**

## 9 · Danach

- **Übung:** Server und Schnappschüsse bei netcup löschen, den Eintrag `flovu-uebung` aus `$HOME\.ssh\config` entfernen, `ssh-keygen -R <IPv4 des Übungs-Servers>`. An der Produktion ändert sich nichts. Das ausgefüllte Blatt (ohne IP-Adressen und Geheimnisse) Jarvis zeigen; er trägt Dauer und Abweichungen ins Ergebnis von [AP-157](arbeitspakete/AP-157-sicherung-automatisch.md) ein, dann entscheidest du über den Zielwert.
- **Ernstfall:**
  - Sind `sicherung-prod`, `register-prod`, `platte-prod` und `fehler-prod` bei Healthchecks.io grün? Probe-Meldung an den Wächter wie in [entwicklung.md](entwicklung.md) „Probe-Meldung an den Wächter“.
  - Gegenprobe der OVH-Zugänge wie im Laufzettel Abschnitt 8: `fetch --latest` mit dem **Anlegen-Zugang** (Zeile aus Schritt 4) muss mit `fetch_failed` und `denied` scheitern. Ein Erfolg: anhalten, Jarvis Bescheid sagen.
  - Den alten Server **nicht löschen**, solange er Bestellungen enthalten kann, die in der Sicherung fehlen (GoBD, Q87) — ausgeschaltet lassen. Nach einem Einbruch bleibt er außerdem unverändert für die Aufklärung liegen und gilt als nicht mehr vertrauenswürdig (Notfallplan Fall E, Schritt 1). Restaurant informieren (Notfallplan Fall A, „Danach“).
  - Dauer und möglichen Verlust (Schritt 0) ins Vorfall-Protokoll.
  - **Betreiber-Bereich:** Der alte Schlüssel ist seit Schritt 2.3a zurück; fehlte er im Tresor, jedes Konto mit `reset-totp` neu einrichten und den neuen Schlüssel ablegen. A- und AAAA-Eintrag des Betreiber-Namens auf die neuen Adressen umstellen, danach das Zertifikat holen und prüfen wie in [betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md), Schritt 1 („Eintrag erst später?“) und Schritte 3.4 und 3.5.

## 10 · Notweg bei Dauerangriff auf die Betreiber-Anmeldung

Unabhängig von den Schritten oben. Wann: Der Wächter meldet `server.operator_sign_in_cap` immer wieder, und du kommst selbst nicht mehr in den Betreiber-Bereich ([ADR 0071](decisions/0071-betreiber-zugang.md) Punkt 4 und Nachtrag 2026-12-11). Dann lässt der Türsteher **vorübergehend nur deine eigene Adresse** auf den Betreiber-Namen; die Restaurant-Wege bleiben unberührt. **Ein Neustart des Programms ist kein Notweg:** Er leert die Zähler nur kurz, und die Restaurants wären offline.

1. Im Fenster **Sitzung** (`ssh -t <kurzname>`) deine Adresse ablesen, so wie der Server sie sieht: `echo "${SSH_CLIENT%% *}"`. Eine IPv4 trägst du als `/32` ein, eine IPv6 als ihr `/64` (die ersten vier Gruppen, dann `::/64`). Hast du beide, beide eintragen: Der Browser kann den anderen Weg nehmen. IPv4 immer direkt eintragen, nie in IPv6-Schreibweise: Steht `::ffff:` davor, nur die IPv4 dahinter nehmen.
2. **Zeile setzen:** `nano /srv/flovu/server.env`, am Ende genau eine Zeile, ohne Leerzeichen, mehrere Einträge durch Komma getrennt:

   ```text
   FLOVU_OPERATOR_ALLOW=<eigene IPv4>/32,<eigenes IPv6-Netz>::/64
   ```

3. **Prüfen und Türsteher neu erstellen.** Der Befehl prüft die Zeile zuerst und ändert bei einem Fehler nichts. Das Neuerstellen **trennt alle Restaurants für einige Sekunden**; nicht während einer Stoßzeit, wenn es sich vermeiden lässt.

   ```bash
   export FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env
   bash /srv/flovu/app/deploy/server/recreate-proxy.sh
   ```

   Erwartet: die Zahl deiner Einträge, dann `Fertig: Türsteher neu`. `Abbruch: FLOVU_OPERATOR_ALLOW …`: Zeile berichtigen (Platzhalter, Leerzeichen, Präfix vergessen oder zu weit), Befehl wiederholen.
4. **Von einem anderen Anschluss prüfen** (Rechner am Hotspot des Handys, nicht im eigenen WLAN), in PowerShell: `curl.exe -s -o NUL -w "%{http_code}" https://<betreiber-name>/` → **`403`** erwartet. **`200` heißt: Notweg wirkt nicht — anhalten und Rückweg.** Von deinem Rechner → `200`; `curl.exe https://<restaurant-name>/api/health` → `{"ok":true}`.

   **Rückweg**, wenn etwas davon nicht stimmt: Zeile mit `nano` löschen, Befehl aus Schritt 3 wiederholen. Erwartet: `nicht gesetzt, alle Adressen erlaubt` und `Fertig`. Bleibt die Restaurant-Adresse stumm: Jarvis Bescheid sagen, mit den Zeilen aus `$dc logs --no-color --tail 20 proxy` (`dc=…` wie in [betrieb-betreiber-bereich.md](betrieb-betreiber-bereich.md) Schritt 2) ohne Adressen.
5. **Danach wieder herausnehmen**, sobald der Angriff aufgehört hat (der Wächter bleibt ruhig): wie der Rückweg. Prüfen: Der Betreiber-Name antwortet über den anderen Anschluss wieder mit `200`.

Die Zeile bleibt über Einspielen und `prepare-server.sh` hinweg stehen; `deploy.sh`, `rollback.sh` und `prepare-server.sh` prüfen sie ebenso. `deploy.sh` und `rollback.sh` nennen am Ende den Stand der Liste (`nicht gesetzt, alle Adressen erlaubt` bzw. `gesetzt, N Einträge`): nach dem Ein- und Ausschalten des Notwegs die Kontrolle, dass die Zeile wirkt; ein vertippter Feldname zeigt sich als „nicht gesetzt“. Die Skripte verweigern eine leere Zeile, einen ungültigen Eintrag, IPv4 in IPv6-Schreibweise und ein zu weites Präfix (IPv4 unter `/24`, IPv6 unter `/48`); einen Eintrag mit fremden Zeichen, der an ihnen vorbeikäme, schließt der Türsteher selbst, ein zu weiter ginge durch. Teilst du die IPv4 deines Anschlusses mit anderen (Hotel, Mobilfunk), lässt dein Eintrag auch sie herein. Die Erreichbarkeits-Prüfung des Betreiber-Namens bei updown.io meldet während des Notwegs einen Ausfall: erwartet.

**Zugriff auf den Betrieb eines Restaurants:** Der Notweg beendet keinen laufenden Zugriff des Betreibers auf einen Betrieb; er verhindert nur neue ([ADR 0075](decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md), Nachtrag 2026-12-16). Besteht der Verdacht, dass das Betreiber-Konto übernommen ist, schalte es mit `operator-account disable` ab: Ein laufender Zugriff endet dann spätestens nach 30 Sekunden. Jeder Beginn eines Zugriffs meldet sich einzeln beim Wächter (`server.operator_customer_access_started`, Nachtrag 2026-12-18): Kommt diese Meldung, ohne dass du selbst hineingegangen bist, das Konto sofort abschalten.

## Übungs-Blatt

Ausdrucken oder abschreiben. Uhrzeit beim Beginn jedes Schritts eintragen; Dauer ist die Differenz zum nächsten. „Abweichung“: alles, was nicht wie beschrieben lief — Wortlaut der Meldung ohne Werte, Wartezeiten, Rückfragen. Wartezeiten bei netcup zählen mit: Im Ernstfall fallen sie genauso an.

Datum: ________ · Commit: ________ · Sicherung (Name aus Schritt 4): ________

| Schritt | Was | Beginn | Dauer (Min) | Erwartet erreicht? | Abweichung |
|---|---|---|---|---|---|
| 0 | Stoppuhr, letzter Ping | | | ja / nein | |
| 1.1 | Server bestellen bis erste Anmeldung | | | ja / nein | |
| 1.2 | Grundausstattung (Laufzettel 3b) | | | ja / nein | |
| 1.3–1.4 | entwicklung.md Schritte 1–7, Kurzname prüfen | | | ja / nein | |
| 2.1–2.4 | Fassung, Schlüssel, Aufstellung, Hochladen | | | ja / nein | |
| 2.5–2.6 | Sitzung, Ort der Sicherungen | | | ja / nein | |
| 3 | Datenbank leer starten | | | ja / nein | |
| 4 | Sicherung holen | | | ja / nein | |
| 5 | Öffnen und zurückspielen | | | ja / nein | |
| 6.1–6.3 | Umbau, Löschregister | | | ja / nein | |
| 6.4 | Wegwerf-Zertifikat | | | ja / nein | |
| 7 | flovu starten | | | ja / nein | |
| 8 | Von außen prüfen | | | ja / nein | |
| | **Summe Schritt 0 bis 8** | | | | Zielwert: 60 Min |
| 9 | Aufräumen (zählt nicht zur Summe) | | | ja / nein | |

Zum Ankreuzen:

- [ ] Schritt 7 lief mit dem Wegwerf-Zertifikat durch
- [ ] Schritt 8 zeigte `{"ok":true}`
- [ ] Kein Schritt brauchte einen Befehl, der hier nicht steht
- [ ] Größter Zeitfresser: ________

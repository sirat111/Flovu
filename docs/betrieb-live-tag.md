# Live-Tag: vom Testserver zum ersten echten Bon

Laufzettel für Sirat ([AP-159](arbeitspakete/AP-159-produktions-start.md)). Er ordnet die Schritte und nennt die festen Werte; die genauen Befehle der Server-Einrichtung stehen in [entwicklung.md](entwicklung.md) „Einmalig auf einem neuen Server“ (unten kurz **E1 … E11**) und in [betrieb-wechsel-produktion.md](archiv/betrieb-vor-start/betrieb-wechsel-produktion.md) (Abschnitte **A … E**).

> **Der Tag ist gelaufen:** Die Produktion läuft seit 2026-11-21 unter `app.flovu.de`, einen Testserver gibt es nicht mehr. Abschnitte 1 bis 3 (Abbau) und 11 (Aufräumen) sind Geschichte. Gültig bleiben Abschnitt 3 ab den Einstellungen im netcup-Assistenten, 3b, 4, 5 und 8: Nach ihnen baut die [Ernstfall-Anleitung](betrieb-ernstfall.md) einen neuen Server auf. Die Zeitangabe unten ist geschätzt, nicht gemessen; gemessen wird mit dem Übungs-Blatt der Ernstfall-Anleitung.

**Regeln für den ganzen Tag**

- Du führst alles selbst aus. Kein Passwort, Schlüssel, Token, Einladungs-Link und keine Ping-Adresse kommt in eine Agenten-Sitzung. Jarvis prüft nur von außen und hilft bei Fehlermeldungen (Meldung ohne Geheimnisse einfügen).
- Nach Schritt 3 gibt es keinen Testserver mehr und kein Zurück. Steht bei einem Haltepunkt nicht genau das Erwartete da: anhalten, nicht improvisieren.
- Ungeprobt am echten Server: Neuinstallation im Panel, Anmeldung ohne ssh-agent, `useradd -u`, `ufw limit`, zweiter OVH-Speicher, `set-secret.sh`. Dort langsam arbeiten.
- Zeitbedarf: zwei bis vier Stunden für den Server, danach etwa eine Stunde für Restaurant, Drucker und Tablet.

Feste Werte: Adresse `app.flovu.de` · Kurzname `flovu-prod` · Speicher `flovu-backup-prod` · Commit `61f22fb9` (Image-Lauf grün) · Release-Datei `%TEMP%\61f22fb9.env` (liegt bereit, drei Zeilen).

## 0 · Bevor du etwas abbaust

| # | Prüfen | Weiter, wenn … |
|---|---|---|
| 0.1 | Rechtsseite: AVV, Verarbeitungsverzeichnis, DSFA, Rückmeldung von Anwalt und Steuerberaterin; AVV mit Healthchecks.io oder Bestätigung des Anwalts (Q90) | du es für den Start mit echten Kundendaten bestätigst — sonst nur Schritte 1 bis 8, und Schritt 9 mit erfundenen Bestellungen |
| 0.2 | Kunden-Ordner des Piloten liegt vollständig auf deinem Rechner | `pnpm --silent onboard --dir "<Kunden-Ordner>"` meldet keinen Fehler |
| 0.3 | Straßen-Datei liegt außerhalb des Repos | `pnpm --silent streets:import --file <datei>` meldet keinen Fehler |
| 0.4 | Vom Testserver wird nichts mehr gebraucht | alles dort ist erfunden und darf weg |
| 0.5 | Du kommst in die Konsole im netcup-Panel | Anmeldung dort gelingt |
| 0.6 | Zwei-Faktor-Anmeldung bei netcup, Domain-Anbieter, GitHub, OVH, Healthchecks.io, updown.io | überall an |

## 1 · Vorbereiten, während der Testserver noch läuft (Abschnitt A)

1. Healthchecks.io: vier neue Prüfungen `sicherung-prod` (1 Tag, Nachfrist 2 Stunden), `fehler-prod` (wie `fehler-test`), `platte-prod` (1 Stunde, 1 Stunde), `register-prod` (5 Minuten, 10 Minuten). Die alten bleiben.
2. OVH: Speicher `flovu-backup-prod` anlegen, Standort wie der Test-Speicher, **beim Anlegen** Versionen und Sperre einschalten. Name nicht frei: anhalten.
3. KeePassXC: leere Einträge mit „prod“ im Namen für SSH-Passphrase, sudo-Passwort, age-Schlüssel, OVH Anlegen-Zugang, OVH Lese-Zugang, ghcr-Token und je einen Eintrag je Ping-Adresse (Feld URL).

## 2 · Aufstellung packen (am eigenen Rechner, im Repo-Ordner)

```powershell
git archive --format=tar.gz -o $env:TEMP\flovu-deploy.tar.gz 61f22fb9 deploy/server docker/postgres/init
```

## 3 · Abbauen (Abschnitt C) — ab hier kein Zurück

1. Healthchecks.io: die vier Test-Prüfungen pausieren; updown.io: Prüfung pausieren.
2. netcup-Panel: alle Schnappschüsse löschen, dann Betriebssystem neu installieren (dasselbe Abbild, Debian mit Docker). Am besten gleich einen root-Schlüssel hinterlegen.
3. `ssh-keygen -R <ip>`. **Haltepunkt:** Fingerabdruck aus der Panel-Konsole (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) mit dem der ersten Anmeldung vergleichen. Ungleich: abbrechen.
4. OVH: die zwei Nutzer des Test-Speichers löschen. GitHub: altes Token `read:packages` widerrufen.

**Einstellungen im netcup-Assistenten** (Abbild „Debian 13 … Minimal“): eine große Partition · Hostname `flovu-prod` · Sprache `de_DE.UTF-8` (wie der geprüfte Testserver) · Zeitzone `Europe/Berlin` · kein zusätzlicher Benutzer · SSH-Schlüssel `flovu-prod` (vorher im SCP hinterlegen, nicht den Test-Schlüssel) · Passwort-Anmeldung aus · kein Skript · keine E-Mail.

### 3b · Grundausstattung nachinstallieren (als root, vor E2)

Das Minimal-Abbild bringt Docker, Firewall und automatische Updates nicht mit; die Skripte setzen sie voraus. Stand wie auf dem Testserver: Docker aus der Paketquelle von Docker, dazu `ufw`, `unattended-upgrades`, `systemd-timesyncd`. Zeile für Zeile in der root-Sitzung:

```bash
apt-get update && apt-get install -y ca-certificates curl gnupg
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
gpg --show-keys --fingerprint /etc/apt/keyrings/docker.asc
```

**Haltepunkt:** Der Fingerabdruck lautet `9DC8 5822 9FC7 DD38 854A  E2D8 8D81 803C 0EBF CD88`. Anders: abbrechen.

```bash
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian trixie stable" > /etc/apt/sources.list.d/docker.list
apt-get update && apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin ufw unattended-upgrades systemd-timesyncd
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
timedatectl set-ntp true
docker --version; docker compose version; getent group docker; systemctl is-active unattended-upgrades systemd-timesyncd; swapon --show
```

**Haltepunkt:** Docker und Compose nennen eine Version, die Gruppe `docker` gibt es, beide Dienste sind `active`, und `swapon --show` gibt nichts aus. Die Firewall wird erst in E6 eingeschaltet.

## 4 · Server aufbauen (Abschnitt D, Schritte E1 bis E10)

| Schritt | Für die Produktion | Haltepunkt |
|---|---|---|
| E1 Schlüssel | `flovu_prod_ed25519`, **kein** `ssh-add`; in `.ssh/config` zusätzlich `IdentityAgent none`, `IdentitiesOnly yes`, `AddKeysToAgent no`, `ForwardAgent no` | `ssh-add -l` zeigt ihn nicht |
| E2 Nutzer | `useradd -u 1001 -m -s /bin/bash -G sudo,docker flovu` | `ssh -t flovu-prod "id flovu && sudo -v && docker ps"` zeigt `uid=1001` |
| E3 root aussperren | — | aus einem **zweiten Fenster**: `ssh flovu-prod whoami` geht, `ssh root@<ip>` wird abgewiesen |
| E4 Host | Rechnername `flovu-prod` | `HOST-FERTIG` |
| E5 Ports | — | `ssh flovu-prod 'ss -tlnH'` zeigt nur `:22` |
| E6 Firewall | `ufw limit 22/tcp` statt `allow`; danach zwischen Anmeldungen kurz warten | `ufw status verbose`: 22 `LIMIT`, 80, 443, je IPv4 und IPv6 |
| E7 ghcr | neues klassisches Token, nur `read:packages`, mit Ablaufdatum | Anmeldung meldet Erfolg |
| E8 age | **neues** Schlüsselpaar; Sicherungs-Image ist die Zeile `FLOVU_BACKUP_IMAGE` aus der Release-Datei | Anhang liegt in KeePassXC, Datei in `%TEMP%` gelöscht |
| E9 Vorbereitung | Rechnername **`app.flovu.de`**, neuer öffentlicher age-Schlüssel, Archiv aus Schritt 2 | `VORBEREITUNG-FERTIG` |
| E10 Platte | Adresse von `platte-prod` | Prüfung bei Healthchecks.io grün |

## 5 · Zweiter Ort und Wächter (E11)

1. OVH: zwei neue Nutzer (Anlegen, Lesen), je die Richtlinie aus `deploy/server/backup/` importieren, Ablaufregel über den **ganzen** Speicher (auch `deletion-register/`). Lese-Zugang nur in KeePassXC.
2. `set-secret.sh` auf den Server kopieren, `chmod 700`. Geheime Werte in einer angemeldeten Sitzung (`ssh flovu-prod`) unsichtbar einfügen — der Weg über `keepassxc-cli` und die PowerShell-Leitung kam am 2026-11-21 ohne ssh-agent leer an:
   `read -rs v; printf '%s
' "$v" | ~/set-secret.sh backup <NAME>; unset v` (Wert kopieren, Rechtsklick, Enter). Für ein Paar mit `/fail` dieselbe Zeile mit zwei Aufrufen, der zweite mit `printf '%s/fail
' "$v"`.
   **Zuerst die Probe** mit dem getippten Wert `local-only`. Erwartet: `FLOVU_BACKUP_STORAGE gesetzt (10 Zeichen)`. Kommt etwas anderes: anhalten.
3. `backup.env`: `FLOVU_BACKUP_S3_ENDPOINT`, `…_REGION`, `…_BUCKET` (`flovu-backup-prod`), `…_ACCESS_KEY_ID`, `…_SECRET_ACCESS_KEY` (Anlegen-Zugang), `FLOVU_BACKUP_HEARTBEAT_URL` und `…_FAIL_URL` (`sicherung-prod`), `FLOVU_BACKUP_REGISTER_HEARTBEAT_URL` und `…_FAIL_URL` (`register-prod`), **zuletzt** `FLOVU_BACKUP_STORAGE` = `s3`.
4. `app.env`: `FLOVU_ERROR_REPORT_MODE` = `watcher`, `FLOVU_ERROR_REPORT_URL` (`fehler-prod` **mit** `/fail`), `FLOVU_ERROR_REPORT_RESET_URL` (ohne `/fail`).
5. **Haltepunkt:** `ssh flovu-prod "cut -d= -f1 /srv/flovu/secrets/backup.env /srv/flovu/secrets/app.env"` zeigt alle Namen oben.

## 6 · Adresse und Ausliefern

1. DNS: A und AAAA für `app.flovu.de` auf den Server. Host nur `app`, Vorlage sind die Zeilen der Test-Adresse. **Haltepunkt:** `Resolve-DnsName app.flovu.de -Server 1.1.1.1` zeigt beide Adressen — sonst scheitert das Zertifikat. Nicht bei `root-dns.netcup.net` fragen (alter DNS-Dienst, antwortet mit einer Standard-Adresse) und die Adresse nicht abfragen, bevor der Eintrag steht: Router und Anbieter merken sich die Fehlanzeige über Stunden.
2. Release-Datei kopieren:

   ```powershell
   scp $env:TEMP\61f22fb9.env flovu-prod:/srv/flovu/releases/
   ```

3. Ausliefern:

   ```powershell
   ssh flovu-prod "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env /srv/flovu/app/deploy/server/deploy.sh /srv/flovu/releases/61f22fb9.env"
   ```

   Beim ersten Mal meldet die Sicherung „leer“ — das ist richtig. Bricht das Skript ab, läuft nichts Halbes; Meldung an Jarvis.

## 7 · Von außen prüfen

```powershell
curl.exe -4 https://app.flovu.de/api/health
```

```powershell
curl.exe -6 https://app.flovu.de/api/health
```

Beide zeigen `{"ok":true}`. Dazu aus „Ausliefern und zurückrollen“, Schritt 6: Zertifikat von Let's Encrypt, Umleitung von `http`, nur Ports 22, 80, 443 offen. Dann `ssh -t flovu-prod "sudo reboot"`; nach zwei Minuten zeigt `ssh flovu-prod "docker ps"` fünf Dienste: `app`, `db` und `backup-probe` mit `healthy`, `proxy` und `backup` nur mit `Up` (sie haben keine eigene Prüfung). Geht `sicherung-prod` nach dem Neustart auf „down“: [Notfallplan](betrieb-notfallplan.md) Fall B, Schritt 2. Jarvis kann die Prüfungen von außen wiederholen.

## 8 · Haltepunkt vor dem Restaurant

- [ ] Gegenprobe der OVH-Zugänge (`fetch --latest`): mit dem Anlegen-Zugang `fetch_failed` und `denied`, mit dem Lese-Zugang `none_available` oder `exists`. Ein Erfolg mit dem Anlegen-Zugang: nicht weiter.
- [ ] Eine Sicherung liegt in `flovu-backup-prod` (nach dem ersten Lauf des Dienstes).
- [ ] Alle vier Prüfungen bei Healthchecks.io sind grün.
- [ ] Probe-Meldung an den Wächter kam am Handy an (Befehl in entwicklung.md „Probe-Meldung an den Wächter“), Zeile beginnt mit `Probe angenommen und Waechter wieder scharf gestellt`.
- [ ] updown.io prüft `https://app.flovu.de/api/health`.

## 9 · Restaurant, Drucker, Tablet

Abkürzung für die langen Zeilen, einmal je PowerShell-Fenster:

```powershell
$ops = "docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs"
```

1. **Probelauf auf dem Server** (schreibt nichts):

   ```powershell
   pnpm --silent onboard:pack --dir "<Kunden-Ordner>" | ssh flovu-prod "$ops apps/api/ops/onboard.ts --stdin"
   ```

2. **Einrichten** — dieselbe Zeile, hinten `--stdin --apply`. Die Tenant-ID erscheint nur einmal: außerhalb des Repos notieren.
3. **Straßenliste.** Erst die Leitung auf UTF-8 stellen, sonst macht Windows PowerShell aus Umlauten Fragezeichen:

   ```powershell
   $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
   ```

   ```powershell
   (Get-Content <datei> -Raw -Encoding UTF8).TrimEnd() | ssh flovu-prod "$ops apps/api/ops/streets-import.ts --file - --apply --tenant <Tenant-ID>"
   ```

   `.TrimEnd()` entfernt den Zeilenumbruch am Dateiende; PowerShell hängt selbst einen an, und zwei ergeben eine kaputte letzte Zeile. Haltepunkt: Zeilen und PLZ in der Ausgabe stimmen mit dem Probelauf aus 0.3 überein, und in der Annahme erscheint beim Tippen eine Straße mit Umlaut richtig geschrieben. Sonst Jarvis Bescheid sagen; die Annahme läuft auch ohne Vorschläge.

4. **Inhaber einladen** — Zeile aus 1, hinten `--stdin --tenant <Tenant-ID> --invite`. Link sofort einlösen, Nutzer-ID mit notieren.
5. **Drucker anmelden:**

   ```powershell
   ssh flovu-prod "$ops apps/api/ops/register-printer.ts --tenant <Tenant-ID> --label Tresen"
   ```

   Geräte-ID und Schlüssel erscheinen nur einmal. In der Weboberfläche des Druckers unter CloudPRNT: Server-URL `https://app.flovu.de/api/cloudprnt`, Benutzer = Geräte-ID, Passwort = Schlüssel.
6. **Tablet:** Daten der Test-Adresse im Browser löschen, `https://app.flovu.de` öffnen, App neu installieren und wie bei der Vorführung auf dem Testserver anmelden und koppeln.
7. **Probebestellung** am Tablet mit erfundenem Kunden bis zum gedruckten Bon; danach stornieren.
8. **Einmal löschen:** eine Löschung auslösen und bei OVH nachsehen, dass unter `deletion-register/` ein Objekt liegt; `register-prod` bleibt grün.

**Ab dem ersten echten Datensatz nie mehr:** `docker compose down -v`, `docker volume rm`, `docker system prune --volumes`.

## 10 · Der erste Abend

- Der Bon ist die Kontrolle: Nach jeder Bestellung auf ihn achten. Antwortet der Drucker nicht, zeigt es das Tablet unter „Übersicht“ und „Heute“ mit bis zu anderthalb Minuten Verzug. Fehlt der Bon, Bestellung vom Tablet ablesen.
- Fällt das Internet aus: Papier (ADR 0013).
- Handy laut: Alarme von Healthchecks.io und updown.io kommen dort an. Was dann zu tun ist: [betrieb-notfallplan.md](betrieb-notfallplan.md).
- Muss eine Sicherung zurückgespielt werden, **flovu danach nicht sofort starten**: erst die Start-Regel in der [Ernstfall-Anleitung](betrieb-ernstfall.md).

## 11 · Danach aufräumen (Abschnitt E)

DNS-Eintrag der Test-Adresse entfernen · alte Prüfungen bei Healthchecks.io löschen · `ssh-add -D`, Eintrag `Host flovu-test` und Test-Schlüssel löschen · Kalender in 15 Tagen: Test-Speicher bei OVH leeren und löschen, danach Test-age-Schlüssel und TEST-Einträge im Tresor.

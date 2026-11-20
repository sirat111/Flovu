# Ernstfall: fluvo auf einem neuen Server aus der Sicherung

Für Sirat als Betreiber, wenn der Server verloren ist (Hardware, Hoster, Einbruch). Eine Reihenfolge zum Abarbeiten; jeder Befehl in PowerShell auf deinem Rechner. Grundlage: [ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), [ADR 0062](decisions/0062-sicherung-zugang-ort-zeitplan.md), [Notfallplan](betrieb-notfallplan.md) Fall A und E. Geprüft wird der Weg ohne Server von `pnpm check:restore`.

**Alles selbst eingeben.** Schlüssel, Zugangsdaten, Daten und Protokollzeilen mit Kennungen gehen nie in eine Agenten-Sitzung. Jarvis hilft nur mit dem Ablauf. **Hält ein Schritt nicht, was „Erwartet“ sagt: anhalten**, nicht weitermachen.

| | Übung | Ernstfall |
|---|---|---|
| Server | eigener Wegwerf-Server, danach löschen | neuer Server, bleibt |
| Holen der Sicherung (Schritt 4) | von OVH, mit dem Lese-Zugang | von OVH, mit dem Lese-Zugang |
| Ablage neuer Sicherungen | `local-only` (nichts wird zu OVH hochgeladen) | `s3` mit dem Server-Zugang |
| Lebenszeichen an Healthchecks.io | aus | an |
| Adresse (DNS) | bleibt beim alten Server, Prüfung per `--resolve` | auf den neuen Server umstellen |
| Nach einem Einbruch | — | neuer SSH-Schlüssel, neue Zugänge, Sicherung von **vor** dem Einbruch (Notfallplan Fall E) |

**Löschregister (ADR 0066 Abschnitt 7):** Jede Löschung liegt binnen Minuten verschlüsselt bei OVH und wird in Schritt 6 vor dem Start nachgeholt. Echte Kundendaten erst, wenn auf dem Server `s3` und der Wächter des Registers an sind und dieser Weg einmal geübt wurde.

## 0 · Stoppuhr und Zeitpunkt

1. **Stoppuhr starten.**
2. Bei Healthchecks.io (`sicherung-…`) den **letzten erfolgreichen Ping** notieren. Was danach bestellt wurde, ist nicht in der Sicherung (möglicher Verlust: bis dahin).

## 1 · Neuen Server einrichten

1. Server bei netcup bestellen (gleiches Betriebssystem wie bisher), IP-Adressen notieren.
2. [entwicklung.md](entwicklung.md), Abschnitt „Einmalig auf einem neuen Server“, **Schritte 1 bis 7**: SSH-Schlüssel und Nutzer `flovu`, root aussperren, `setup-host.sh`, Ports prüfen, Firewall, Anmeldung bei ghcr.io. Als `<kurzname>` einen neuen Eintrag nehmen (Übung: `flovu-uebung`), als `<rechnername>` einen neuen Namen.
3. Kurzname für dieses Fenster setzen:

```powershell
$s = 'flovu-uebung'
```

## 2 · Fassung und Aufstellung

1. **Fassung wählen:** den letzten Commit auf `main` mit grünem Lauf „Image“ (eine neuere Fassung als die verlorene ist in Ordnung, Umbauten laufen nur vorwärts). Release-Datei und Archiv der Aufstellung wie in [entwicklung.md](entwicklung.md) unter „Ausliefern“, Schritte 1 und 2, und „Einmalig …“, Schritt 9.
2. **Öffentlichen Sicherungsschlüssel** aus KeePassXC lesen (kein Geheimnis):

```powershell
& "C:\Program Files\KeePassXC\keepassxc-cli.exe" attachment-export --stdout "C:\Users\sirat\Tresor\Flovu_Keys.kdbx" "flovu Sicherungs-Schlüssel (age)" flovu-age.txt | Select-String "public key"
```

3. **Aufstellung:** `prepare-server.sh` wie in „Einmalig …“, Schritt 9, mit dem Rechnernamen der Adresse (`test.flovu.de` bzw. der Produktions-Adresse) und dem öffentlichen Schlüssel. Erwartet: `VORBEREITUNG-FERTIG`. Es erzeugt neue Passwörter; die Rollen der Datenbank entstehen beim ersten Start damit.
4. **Ernstfall, nicht in der Übung:** In `/srv/flovu/secrets/backup.env` die S3-Werte, den Server-Zugang (nur anlegen) und die Ping-Adressen setzen, `FLOVU_BACKUP_STORAGE=s3` (Weg wie beim Testserver mit `~/set-secret.sh`, Werte aus KeePassXC; Aufruf und Namen in [entwicklung.md](entwicklung.md) „Einmalig auf einem neuen Server“, Schritt 11). In `app.env` die Adressen des Meldewegs, in `disk-watch.env` die der Plattenwarnung.
5. Release-Datei hochladen und die Abkürzungen setzen. `$dc` nimmt hier die Release-Datei selbst, nicht `state/release.env` wie im Notfallplan — die gibt es erst nach Schritt 7:

```powershell
$r = '<commit>.env'
scp <pfad>\$r ${s}:/srv/flovu/releases/
$dc = "docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/releases/$r"
```

## 3 · Datenbank leer starten

```powershell
ssh $s "$dc up -d --wait db"
```

Erwartet: `db` ist `Healthy`. Die Einrichtungs-Skripte legen Rollen und die leere Datenbank `fluvo` an. fluvo selbst läuft noch nicht.

## 4 · Sicherung von OVH holen

Lese-Zugang direkt aus KeePassXC (Hauptpasswort wird abgefragt). `--no-deps`, weil die Datenbank schon läuft und die Probe-Instanz nicht gebraucht wird. **Nach einem Einbruch nicht `--latest`:** dann im OVH-Kundenbereich (Object Storage, Speicher) den Namen einer Sicherung von **vor** dem Einbruch heraussuchen und statt `--latest` diesen Namen angeben.

```powershell
& "C:\Program Files\KeePassXC\keepassxc-cli.exe" show -a UserName -a Password "C:\Users\sirat\Tresor\Flovu_Keys.kdbx" "flovu-restore-test OVHcloud" | ssh $s "$dc run --rm --no-deps -T backup fetch --latest"
```

Erwartet: `fetch_succeeded` und darunter der Name. Merken:

```powershell
$n = '<name aus der Ausgabe>'
```

## 5 · Öffnen und zurückspielen

```powershell
& "C:\Program Files\KeePassXC\keepassxc-cli.exe" attachment-export --stdout "C:\Users\sirat\Tresor\Flovu_Keys.kdbx" "flovu Sicherungs-Schlüssel (age)" flovu-age.txt | ssh $s "set -o pipefail; $dc run --rm --no-deps -T backup decrypt $n | $dc exec -T db pg_restore -U postgres -d fluvo --single-transaction --exit-on-error; echo Exit=`$?"
```

Erwartet: `decrypt_succeeded` und `Exit=0`. Bei jedem anderen Ergebnis ist **nichts** zurückgespielt (alles oder nichts) — anhalten. Der Klartext fließt nur durch die Leitung; eine Auslagerung (swap) ist seit `setup-host.sh` aus, sonst hätte es abgebrochen.

## 6 · Vor dem Start: Löschungen nachholen

Der zurückgespielte Stand enthält Kundendaten, die seit der Sicherung gelöscht wurden. Das Löschregister bei OVH kennt jede dieser Löschungen; die drei Befehle holen sie nach, bevor fluvo startet. Gilt auch in der Übung.

1. **Umbau**, damit der Befehl in 3 zur Datenbank passt:

```powershell
ssh $s "$dc run --rm ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/migrate.ts"
```

   Erwartet: „Umbau fertig: …“.

2. **Register holen** (Lese-Zugang wie in Schritt 4):

```powershell
& "C:\Program Files\KeePassXC\keepassxc-cli.exe" show -a UserName -a Password "C:\Users\sirat\Tresor\Flovu_Keys.kdbx" "flovu-restore-test OVHcloud" | ssh $s "$dc run --rm --no-deps -T backup register-fetch"
```

   Erwartet: `register_fetch_succeeded` und darunter eine Zahl (Objekte im Register; `0` heißt: nie etwas gelöscht).

3. **Öffnen und nachholen** (Schlüssel wie in Schritt 5). Die geöffnete Liste enthält nur Kennungen und fließt direkt in den Befehl:

```powershell
& "C:\Program Files\KeePassXC\keepassxc-cli.exe" attachment-export --stdout "C:\Users\sirat\Tresor\Flovu_Keys.kdbx" "flovu Sicherungs-Schlüssel (age)" flovu-age.txt | ssh $s "set -o pipefail; $dc run --rm --no-deps -T backup register-decrypt | $dc run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/register-apply.ts --file -; echo Exit=`$?"
```

   Erwartet: `register_decrypt_succeeded`, „Nachgeholt: Kundeneinträge …, Bestellungen …“ und `Exit=0`. Sonst anhalten. Der Befehl darf wiederholt werden; was schon weg ist, überspringt er.

**Lücke festhalten (nur Ernstfall):** von der letzten Sicherung (Schritt 0) bis zum Ausfall fehlen Bestellungen im System; sie stehen auf Bon oder Papier. Zeitraum ins Vorfall-Protokoll (außerhalb des Repos). Die festen Schritte (Ereignis mit der Lücke, Nummernsprung) kommen mit AP-165; Belege aus der Lücke: Steuerberaterin (Q87).

## 7 · fluvo starten

```powershell
ssh $s "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env /srv/flovu/app/deploy/server/deploy.sh /srv/flovu/releases/$r"
```

Erwartet: „Fertig: … läuft und antwortet durch den Türsteher“. Das Skript sichert dabei zuerst die zurückgespielte Datenbank und baut sie wenn nötig um.

## 7a · Zugänge nachholen (nur Ernstfall, vor dem Umstellen der Adresse)

Der zurückgespielte Stand kennt Geräte, Personen und PINs, die seit der Sicherung gesperrt wurden, als gültig. Das bleibt Handarbeit (die Löschungen hat Schritt 6 erledigt) und muss fertig sein, **bevor** die Adresse umgestellt wird — danach verbinden sich Tablets und Drucker von selbst.

1. Auf deinem Rechner die Adresse vorübergehend auf den neuen Server zeigen lassen: Editor **als Administrator** öffnen, `C:\Windows\System32\drivers\etc\hosts`, Zeile `<IPv4 des neuen Servers> <adresse>` anfügen, speichern.
2. Im Browser als Inhaber anmelden (die Zertifikats-Warnung einmal bestätigen, es gibt noch keins) und wie im Abschnitt „Ernstfall: eine Sicherung in Betrieb nehmen“ in [entwicklung.md](entwicklung.md), Schritt 5, alles erneut sperren. Nach einem Einbruch zusätzlich Notfallplan Fall E, Schritt 3.
3. Die Zeile aus der `hosts`-Datei wieder entfernen.

## 8 · Von außen prüfen

- **Übung** (Adresse zeigt weiter auf den alten Server):

```powershell
curl.exe -k --resolve test.flovu.de:443:<IPv4 des neuen Servers> https://test.flovu.de/api/health
```

  Erwartet: `{"status":"ok"}`. `-k`, weil ohne Adresse kein Zertifikat kommt.
- **Ernstfall:** beim Domain-Anbieter A- und AAAA-Eintrag auf die neuen Adressen umstellen. Sobald die Umstellung greift, holt der Türsteher selbst ein Zertifikat; dann `curl.exe https://<adresse>/api/health` und updown.io melden „wieder erreichbar“. Tablets und Drucker verbinden sich von selbst, ihre Zugänge stehen in der Datenbank.

**Stoppuhr stoppen.** Dauer und möglichen Verlust (Schritt 0) ins Ergebnis von AP-157 bzw. ins Vorfall-Protokoll.

## 9 · Danach

- **Übung:** Server und Schnappschüsse bei netcup löschen, den Eintrag `flovu-uebung` aus `$HOME\.ssh\config` entfernen. Am Testserver ändert sich nichts.
- **Ernstfall:** Ist das Lebenszeichen der Sicherung bei Healthchecks wieder grün? Den alten Server **nicht löschen**, solange er Bestellungen enthalten kann, die in der Sicherung fehlen (GoBD, Q87) — nur abschalten. Nach einem Einbruch bleibt er außerdem unverändert für die Aufklärung liegen und gilt als nicht mehr vertrauenswürdig (Notfallplan Fall E, Schritt 1). Restaurant informieren (Notfallplan Fall A, „Danach“).

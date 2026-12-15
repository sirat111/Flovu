# Betreiber-Bereich auf dem Server einschalten

Schritte auf dem Server für den Gründer, einmal je Server. Grundlage: [ADR 0071](decisions/0071-betreiber-zugang.md). Der Betreiber-Bereich bekommt eine **eigene Adresse** mit eigenem Zertifikat; unter der Restaurant-Adresse gibt es ihn nicht. Nach jedem Einspielen einer neuen Fassung meldest du dich neu an (Sitzungen liegen nur im Arbeitsspeicher).

**Alles selbst eingeben.** Kontoname, Passwort, Schlüssel und Codes gehen nie in eine Agenten-Sitzung. **Hält ein Schritt nicht, was „Erwartet“ sagt: anhalten.**

Platzhalter: `<betreiber-name>` ist der neue Rechnername (neutral, unter deiner Domain, verschieden von der Restaurant-Adresse), `<restaurant-name>` die bisherige Adresse, `<kurzname>` der Server in `.ssh/config`, `<konto>` dein Kontoname im Betreiber-Bereich.

**Zeitpunkt:** im Wartungsfenster, **nicht um die tägliche Sicherung herum** (Uhrzeit `FLOVU_BACKUP_AT` in `backup.env`, Vorgabe `01:00` UTC). Schritt 3 erstellt die Datenbank neu, und die neue Fassung ändert die Datenbank so, dass eine Tabelle kurz gesperrt ist; eine laufende Sicherung würde warten oder scheitern.

## 1 · Adresse beim Domain-Anbieter

A-Eintrag (IPv4) und AAAA-Eintrag (IPv6) für `<betreiber-name>` auf dieselben Adressen wie `<restaurant-name>` setzen. Warten, bis es stimmt, in PowerShell:

```powershell
Resolve-DnsName <betreiber-name> -Server 1.1.1.1
```

Erwartet: dieselben beiden Adressen wie bei `Resolve-DnsName <restaurant-name> -Server 1.1.1.1`. Ohne den Eintrag bekommt der Türsteher kein Zertifikat für den Namen.

**Eintrag erst später?** Die Schritte 2 und 3 gehen auch vorher; die Restaurants merken nichts. Der Betreiber-Name antwortet dann nur mit einem Zertifikatsfehler. Sobald `Resolve-DnsName` stimmt, das Zertifikat nachholen, angemeldet wie in Schritt 2 (trennt alle Restaurants für wenige Sekunden, Tablets und Drucker verbinden sich von selbst wieder):

```bash
rp="env FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env bash /srv/flovu/app/deploy/server/recreate-proxy.sh"
$rp
```

Erwartet: `Fertig: Türsteher neu`, nach ein bis zwei Minuten die Prüfung aus Schritt 3.4 mit Let's-Encrypt-Zertifikat. Nicht mehrmals in der Stunde wiederholen: Fehlversuche zählen gegen eine Grenze von Let's Encrypt.

## 2 · Einstellungen setzen

Angemeldet per `ssh -t <kurzname>` als Betriebs-Nutzer, nie mit `sudo`. Für alle folgenden Schritte einmal:

```bash
dc="docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env"
rp="env FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env bash /srv/flovu/app/deploy/server/recreate-proxy.sh"
```

Den Türsteher nur mit `$rp` neu erstellen, nie mit `$dc up … proxy`: Das Skript prüft vorher `FLOVU_OPERATOR_ALLOW` und danach das Lebenszeichen der Restaurants.

1. **Name in die Server-Umgebung** (kein Geheimnis):

   ```bash
   f=/srv/flovu/server.env; grep -q '^FLOVU_OPERATOR_HOST=' "$f" || { [ -z "$(tail -c1 "$f")" ] || echo >> "$f"; echo 'FLOVU_OPERATOR_HOST=<betreiber-name>' >> "$f"; }
   grep '^FLOVU_OPERATOR_HOST=' "$f"
   ```

   Erwartet: genau eine Zeile `FLOVU_OPERATOR_HOST=<betreiber-name>` mit deinem Namen, klein geschrieben, ohne `<` und `>`. Statt dieses Schritts kann `prepare-server.sh` den Namen eintragen (Schritt 3.1, viertes Argument).
2. **Rolle prüfen.** Die Datenbank muss die Rolle `fluvo_operator` schon kennen:

   ```bash
   $dc exec -T db psql -U postgres -d postgres -Atc "select rolcanlogin, rolconnlimit from pg_roles where rolname = 'fluvo_operator'"
   ```

   Erwartet: `t|3`. Leer (Server mit älterer Aufstellung): erst [entwicklung.md](entwicklung.md), „Vor dem Einspielen dieser Fassung auf einen bereits laufenden Server“, Schritte 1 bis 4 — Schritt 1 dort bringt mit `prepare-server.sh` (Betreiber-Name als viertes Argument) die neue Aufstellung samt Rollen-Skript `40-fluvo-operator-role.sh`, das Schritt 3 dort braucht. Die `HINWEIS`-Zeilen zu `FLOVU_OPERATOR_…` am Ende sind dann noch erwartet. Danach diesen Schritt wiederholen (`t|3`) und mit 2.3 weitermachen.
3. **Zugang und Schlüssel in `app.env`**, ohne sie anzuzeigen: das Rollen-Passwort aus `db.env` übernehmen und den Schlüssel des zweiten Faktors frisch erzeugen (32 Byte Zufall). Ein vorhandener Eintrag bleibt unberührt.

   ```bash
   f=/srv/flovu/secrets/app.env
   grep -q '^FLOVU_OPERATOR_PASSWORD=' "$f" || { [ -z "$(tail -c1 "$f")" ] || echo >> "$f"; printf 'FLOVU_OPERATOR_PASSWORD=%s\n' "$(sed -n 's/^FLOVU_OPERATOR_PASSWORD=//p' /srv/flovu/secrets/db.env)" >> "$f"; }
   grep -q '^FLOVU_OPERATOR_TOTP_KEY=' "$f" || { [ -z "$(tail -c1 "$f")" ] || echo >> "$f"; printf 'FLOVU_OPERATOR_TOTP_KEY=%s\n' "$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\r\n')" >> "$f"; }
   ls -l "$f"
   grep -c '^FLOVU_OPERATOR_PASSWORD=[0-9a-f]\{64\}$' "$f"
   grep -c '^FLOVU_OPERATOR_TOTP_KEY=[A-Za-z0-9_-]\{43\}$' "$f"
   [ "$(sed -n 's/^FLOVU_OPERATOR_PASSWORD=//p' "$f")" = "$(sed -n 's/^FLOVU_OPERATOR_PASSWORD=//p' /srv/flovu/secrets/db.env)" ] && echo gleich || echo VERSCHIEDEN
   ```

   Erwartet: `-rw-------` für `flovu`, dann `1`, `1` und `gleich`. Die beiden Zählungen prüfen auch die **Form**: Ein leeres oder abgeschnittenes Passwort oder ein falscher Schlüssel ergibt `0`, eine doppelte Zeile ergibt `0`, weil der Wert dann nicht mehr eindeutig ist (`grep -c '^FLOVU_OPERATOR_' "$f"` muss `2` sein). `0` oder `VERSCHIEDEN`: anhalten. `deploy.sh` prüft dasselbe noch einmal, bevor es etwas holt.
4. **Schlüssel getrennt aufbewahren.** Nur dieser eine Wert erscheint einmal am Bildschirm:

   ```bash
   sed -n 's/^FLOVU_OPERATOR_TOTP_KEY=//p' /srv/flovu/secrets/app.env
   ```

   In KeePassXC als eigenen Eintrag ablegen (nicht neben der Datenbank-Sicherung). Danach **das Fenster schließen** (`exit`, dann das PowerShell-Fenster zu) — `clear` allein lässt den Wert im Rückblättern des Fensters stehen. Für Schritt 3 neu anmelden und `dc=…` von oben wieder setzen. Ohne den Schlüssel lassen sich die Codes nach einem Umzug nicht prüfen; dann braucht jedes Konto `reset-totp`.

## 3 · Einspielen

1. **Neue Aufstellung** wie in [entwicklung.md](entwicklung.md), „Ausliefern“, Schritt 3: `prepare-server.sh` noch einmal laufen lassen; fehlt der Name in `server.env`, als viertes Argument `<betreiber-name>` anhängen. Erwartet: `FLOVU_OPERATOR_HOST=<betreiber-name>` in der Ausgabe, `VORBEREITUNG-FERTIG` am Ende und kein `HINWEIS` zu `FLOVU_OPERATOR_…`. Meldet es `ABBRUCH: FLOVU_OPERATOR_HOST fehlt in server.env`: Schritt 2.1 nachholen; es hat nichts geändert.
2. **Datenbank und Türsteher neu erstellen**, damit sie `pg_hba.conf` und die neuen Wege lesen (alle Restaurants für wenige Sekunden getrennt):

   ```bash
   $dc up -d --force-recreate db
   $rp
   ```

   Vergessen? `deploy.sh` bricht dann vor allem anderen ab mit „pg_hba.conf im laufenden Datenbank-Container ist nicht die ausgelieferte“. Dasselbe gilt später für jede neue Aufstellung, die nur die Wege des Türstehers (`proxy/dynamic/fluvo.yml`) ändert: Nach dem Ordner-Tausch durch `prepare-server.sh` kann der laufende Türsteher noch die alte Datei sehen; die Änderung greift erst nach `$rp` (einige Sekunden Trennung für alle Restaurants).
3. **Ausliefern** wie in [entwicklung.md](entwicklung.md), „Ausliefern“, Schritt 4. Erwartet: „Betreiber-Zugang zur Datenbank: angenommen.“ und „Fertig: … läuft und antwortet durch den Türsteher“. Endet es mit „Fertig mit Warnung“, läuft die neue Fassung für die Restaurants, aber die Datenbank nimmt den Betreiber-Zugang nicht an, oder die Startprobe stand nicht im Protokoll. Die `WARNUNG` darüber nennt den SQLSTATE; weiter mit Schritt 4. Zurückgerollt wird dabei nicht. Bricht es mit `Abbruch:` ab, nennt die Zeile das Feld (etwa `FLOVU_OPERATOR_TOTP_KEY in app.env …`): Schritt 2 dazu wiederholen; es hat nichts geholt, gesichert oder umgebaut.
   - `deploy.sh` prüft vorher: die Compose-Konfiguration (`config -q`, genannt werden nur fehlende Einstellungen), `FLOVU_OPERATOR_HOST` als eigener Rechnername, Passwort und Schlüssel je genau einmal und in der erzeugten Form in `app.env`, das Passwort gleich dem in `db.env`, die Erlaubnisliste `FLOVU_OPERATOR_ALLOW` in `server.env`, falls gesetzt (Notweg, [betrieb-ernstfall.md](betrieb-ernstfall.md) Abschnitt 10), und dass der laufende Datenbank-Container die ausgelieferte `pg_hba.conf` hat. Sie lässt `fluvo_operator` nur aus dem Netz des Programms und nur auf die Datenbank `fluvo` zu.
   - `rollback.sh` bricht vor jedem Schritt ab, wenn der Start der vorigen Fassung scheitern würde: Compose-Konfiguration, Name, Passwort und Schlüssel vorhanden und in Form, `db.env` lesbar. Eine vorige Fassung, die den Betreiber-Bereich schon kennt, startet ohne Passwort und Schlüssel nicht. Die Erlaubnisliste prüft er hart wie `deploy.sh`, denn der Start kann den Türsteher neu erstellen: Zeile berichtigen oder löschen, dann noch einmal; die laufende Fassung bleibt so lange. Nur ein Passwort, das nicht zu `db.env` passt, trifft allein den Betreiber-Bereich: Dort warnt der Rückroll laut, bringt die Restaurants zurück und endet mit „Fertig mit Warnung“.
   - Von Hand gestartete `$dc …`-Befehle scheitern ohne den Namen mit `required variable FLOVU_OPERATOR_HOST is missing a value`: Schritt 2.1.
4. **Datenbank-Zugang des Betreiber-Bereichs**, gleich danach, wenn `deploy.sh` mit „Fertig mit Warnung“ endete. Der Fehlschlag geht außerdem als `server.operator_db_unreachable` an den Fehler-Meldeweg. Von Hand:

   ```bash
   $dc logs --no-color app 2>&1 | grep -o '"event":"server.operator_db_[a-z]*"[^}]*' | tail -1
   ```

   Erwartet: `"event":"server.operator_db_reachable"`. Steht dort `server.operator_db_unreachable`, sagt `sqlstate`, warum (die Restaurants laufen trotzdem weiter):
   - `"28P01"`: falsches Passwort — `app.env` und `db.env` stimmen nicht überein, oder die Rolle wurde mit einem anderen gesetzt (Schritt 2.3, sonst entwicklung.md Schritt 3 dort).
   - `"28000"`: Rolle abgelehnt — `pg_hba.conf` lässt sie nicht zu (Schritt 3.2 nachholen) oder die Rolle fehlt (Schritt 2.2).
   - `"53300"`: alle Verbindungen der Rolle belegt — läuft gerade ein Konto-Befehl doppelt? Später neu einspielen.
   - `null`: die Datenbank antwortete gar nicht; `$dc ps db`.
5. **Von außen prüfen** (PowerShell):
   - `curl.exe -sI https://<betreiber-name>/` → `HTTP/1.1 200`, Zertifikat von Let's Encrypt (`curl.exe -vI https://<betreiber-name>/ 2>&1 | Select-String "issuer|expire"`). Das erste Zertifikat kann eine Minute dauern.
   - `curl.exe -s -o NUL -w "%{http_code}" https://<restaurant-name>/api/operator/session` → `403` (endet am Türsteher); ebenso mit `/API/operator/session`.
   - `curl.exe -4 https://<restaurant-name>/api/health` und mit `-6` → `{"ok":true}`; ein Tablet nimmt wie bisher an.
6. **Außen-Überwachung:** bei updown.io eine zweite Prüfung für `https://<betreiber-name>/` anlegen (wie die der Restaurant-Adresse, erwartet `200`). Sie meldet ein abgelaufenes Zertifikat oder einen fehlenden DNS-Eintrag, bevor du es beim Anmelden merkst.

## 4 · Konto anlegen

```bash
$dc exec app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/operator-account.ts create --login <konto>
```

Passwort zweimal verdeckt tippen. Den gezeigten Schlüssel in die Authenticator-App eintragen und den Code eingeben. Erwartet: „Konto angelegt.“ Danach das Fenster schließen (wie in Schritt 2.4). Ohne `-t` bei `ssh` oder mit `exec -T` lehnt der Befehl ab (braucht ein Terminal).

## 5 · Anmelden, abmelden, Speicher messen

1. Zweites Fenster: `ssh -t <kurzname>`, dort `dc=…` wie oben, dann `docker stats $($dc ps -q app)`. Spalte `MEM USAGE / LIMIT` beobachten.
2. Erstes Fenster: `$dc exec app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/operator-account.ts reset-password --login <konto>` und an der Passwort-Frage **warten lassen**.
3. Im Browser `https://<betreiber-name>/` öffnen, mit Kontoname, Passwort und Code anmelden.
4. Höchsten Wert von `MEM USAGE` notieren (Grenze 512 MiB). Über 400 MiB: Jarvis Bescheid sagen.
5. Im ersten Fenster **Strg+C** (bricht ohne Änderung ab); im zweiten Strg+C.
6. Im Browser abmelden. Erwartet: zurück auf der Anmelde-Seite; Neuladen bleibt dort.

## 6 · Schlüssel nicht im Protokoll

```bash
$dc logs --no-color app 2>&1 | grep -c -e 'Authenticator-App' -e 'Aussteller:' -e 'Konto angelegt'
```

Erwartet: `0`. Die Ausgabe von `exec` geht nicht ins Container-Protokoll; eine Zahl über 0 heißt anhalten und Jarvis Bescheid sagen (ohne die Zeilen zu zeigen).

## 7 · Ergebnis

Zeitpunkt, Speicher-Höchstwert, die Zeile aus Schritt 3.4 (nur `event` und `sqlstate`) und „Schlüssel nicht im Protokoll: ja/nein“ Jarvis nennen (ohne Namen, Adressen, Schlüssel). Notweg bei Dauerangriff: [betrieb-ernstfall.md](betrieb-ernstfall.md), Abschnitt 10.

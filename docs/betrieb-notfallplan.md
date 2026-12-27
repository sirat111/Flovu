# Notfallplan Betrieb

Für Sirat als Betreiber: Was kommt als Nachricht, was tut das Restaurant, was tust du. Befehle in PowerShell auf deinem Rechner, zum Kopieren fertig für den Produktions-Server (`flovu-prod`, `app.flovu.de`); einen Testserver gibt es nicht mehr. Grundlage: [ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (Papier), [ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md), Server-Befehle in [entwicklung.md](entwicklung.md).

Abkürzung für die Befehle unten — einmal je PowerShell-Fenster:

```powershell
$dc = 'docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env'
```

Meldet ein Befehl `command not found` oder `invalid option`, fehlt diese Zeile im Fenster. Jeder `ssh`-Befehl fragt nach der Passphrase (KeePassXC); **Rechtsklick** fügt ein. Nach etwa sechs Anmeldungen in 30 Sekunden weist der Server dich kurz ab: eine halbe Minute warten, das ist kein Ausfall.

## Wer meldet was

| Nachricht | Von | Bedeutet |
|---|---|---|
| „`app.flovu.de` is down“ | updown.io | Tablet und Drucker erreichen flovu nicht → **Fall A** |
| Zertifikat läuft bald ab | updown.io | Noch kein Ausfall, die Erneuerung hakt → **Fall G** |
| `sicherung-…` „down“ | Healthchecks.io | Sicherung gescheitert oder ausgeblieben → **Fall B** |
| `register-…` „down“ | Healthchecks.io | Die Löschliste erreicht den zweiten Speicherort nicht → **Fall B**, letzter Absatz |
| `fehler-…` „down“ | Healthchecks.io | Die App meldet einen Fehler → **Fall C**; steht `server.print_…` oder `server.dispatch_failed` darin, kann ein Bon fehlen → **Fall F**; steht `server.voice_…` darin, geht es um die Telefon-KI → **Fall K** |
| `lebenszeichen-…` „down“, falls eingerichtet | Healthchecks.io | Der Meldeweg für Fehler ist gestört, `fehler-…` schweigt vielleicht nur deshalb, oder die App steht → **Fall C**, letzter Absatz |
| `platte-…` „down“ | Healthchecks.io | Festplatte fast voll → **Fall D** |
| Anruf: „Ich komme nicht mehr hinein“ | Inhaber | Code vergessen oder Handy verloren → **Fall H** |
| Anruf: „Es kommt kein Bon“ | Restaurant | → **Fall F** |
| Anruf: „Bei uns klingelt es nicht“ | Restaurant, Gäste | → **Fall I** |

**Wieder scharf stellen, nur bei `fehler-…`.** Healthchecks.io meldet nur den Wechsel auf „down“. Die App stellt diese Prüfung nach jeder Meldung sofort selbst zurück, wenn die Adresse dafür hinterlegt ist. **Grün heißt hier nur „bereit für die nächste Meldung“, nicht „behoben“.** Steht sie trotzdem noch auf „down“: ihre Ping-Adresse **ohne** `/fail` einmal im Browser öffnen, sonst bleibt der nächste Fehler still. **Nie bei `sicherung-…`, `platte-…`, `register-…` oder `lebenszeichen-…`:** Dort heißt derselbe Aufruf „alles gut“, obwohl nichts gesichert oder gemeldet ist. Sie werden von selbst grün, sobald die Arbeit wieder klappt.

**Nachricht kurz nach 04:00 Uhr?** Nach Sicherheits-Updates startet der Server bei Bedarf um 04:00 Uhr selbst neu. flovu ist dann kurz weg und kommt allein wieder. Prüfen: Fall A, Schritt 2. **Nach jedem Neustart des Servers** wartet die Sicherung bis zu 5 Minuten auf die Datenbank und meldet sich erst dann. Bleibt `sicherung-…` danach auf „down“, ist der letzte Lauf gescheitert, die Sicherung veraltet oder Datenbank oder Speicher fehlt: Fall B. Läuft in Produktion noch eine Fassung ohne AP-261, geht sie nach einem Neustart auch ohne echten Fehler auf „down“: Fall B, Schritt 2.

### Wie schnell kommt welche Nachricht?

| Was passiert | Nachricht nach | Woher der Wert stammt |
|---|---|---|
| flovu nicht erreichbar | rund 2 Minuten | gemessen am 2026-11-18 am früheren Testserver |
| Bon wartet, Drucker holt ihn nicht | rund 2 bis 3 Minuten, plus Versand | aus dem Programm gelesen |
| Anbieter der Telefon-KI antwortet nicht | 10 bis 15 Minuten, plus Versand; nur mit gesetztem Verwaltungs-Schlüssel (Fall K) | aus dem Programm gelesen; an der Attrappe geprüft, nie am echten Anbieter |
| App meldet einen Fehler | schickt sofort | Ankunft auf dem Handy nie gemessen |
| Sicherung scheitert | wenige Sekunden | gemessen am 2026-11-18 am früheren Testserver |
| Sicherung bleibt ganz aus | 26 Stunden nach der letzten guten | so geplant (1 Tag, 2 Stunden Nachfrist) |
| Platte ab 85 % voll | bis gut 1 Stunde | geprüft wird stündlich |
| Löschliste staut sich | gut 15 Minuten | Vorgabe im Programm |
| Zertifikat läuft ab | — | **von Sirat beim Anbieter nachzusehen** |

`fehler-…` kommt nur beim ersten Mal so schnell. Denselben Fehler sammelt die App danach bis zu 30 Minuten: Bleibt der Drucker gleich wieder stehen, schweigt dein Handy so lange.

**Von Sirat beim Anbieter nachzusehen:** ob die Einstellungen in Produktion den geplanten entsprechen (Healthchecks.io: Zeitraum und Nachfrist je Prüfung; updown.io: Prüftakt, Adresse, Tage vor Ablauf des Zertifikats) und ob die Nachricht nachts trotz „Nicht stören“ klingelt.

**Keine Nachricht kommt** bei vollem Arbeitsspeicher (Fall J), gestörter Rufnummer (Fall I), einem stummen Drucker ohne wartenden Bon, Internetausfall im Restaurant und wenn updown.io oder Healthchecks.io selbst ausfallen.

### Welche Fassung läuft?

Verbindlich ist nur der Server, nicht die Unterlagen:

```powershell
ssh flovu-prod "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state /srv/flovu/app/deploy/server/status.sh; $dc exec -T app printenv FLOVU_APP_VERSION"
```

Die Zeile `Stand: …` nennt die laufende Fassung, ob sie per Auslieferung oder Rückweg kam, und seit wann (UTC, im Winter eine Stunde weniger als deine Uhr); sie muss zur letzten Zeile in deiner Notiz passen. Steht „Danach gescheitert“ darüber, ging die letzte Auslieferung schief. Die letzte Zeile ist der Anfang der Commit-Nummer. Eine `WARNUNG`: Jarvis Bescheid sagen. `Stand: offen …`: Eine Auslieferung oder ein Rückweg läuft gerade oder brach mittendrin ab; dann nichts zurückrollen. Steht dort „No such file“, läuft noch eine Fassung ohne diesen Befehl; dann `ssh flovu-prod "tail -n 3 /srv/flovu/state/deploy.log"`, die jüngste Zeile steht unten, mit `ok` oder `fehler`. Ohne Server: In der App steht „Fassung …“ in der Leiste.

## Fall A · flovu ist nicht erreichbar

**Das Restaurant (sofort, ohne auf dich zu warten):**
1. Bestellungen auf Papier aufnehmen, die Küche bekommt einen handgeschriebenen Zettel.
2. Nichts später ins System nachtragen, auch kein Bargeld (ADR 0013).
3. Wartende Bons druckt flovu nach, sobald es wieder läuft. Zeigt das Tablet „Drucken hat nicht geklappt“, unter „Heute“ neu drucken.

**Du (in den ersten 10 Minuten):**
1. Restaurant anrufen: „Wir wissen es, bitte auf Papier.“
2. Prüfen, ob es an uns liegt: `curl.exe https://app.flovu.de/api/health`
   - `{"ok":true}`: flovu läuft, es liegt am Internet im Restaurant.
   - `{"ok":false}`: Die Datenbank antwortet nicht. Erst die Platte prüfen (Fall D, Schritt 1), dann `ssh flovu-prod "$dc restart db"`, eine Minute warten, noch einmal prüfen. Bleibt es dabei: Schritt 3.
   - `Could not resolve host`: Öffnet sich auch keine andere Seite, ist es dein eigenes Internet; Handy-Netz nehmen. Sonst Fall I, Domain. Meldung zum Zertifikat: Fall G.
   - Alles andere: weiter mit Schritt 3.
3. Dienste ansehen: `ssh flovu-prod "docker ps --format '{{.Names}} {{.Status}}'"`. Es müssen fünf sein, sie heißen `fluvo-app-1` und so weiter; für `restart` gilt der kurze Name in der Mitte. `app`, `db` und `backup-probe` zeigen `healthy`; `proxy` (Türsteher) und `backup` zeigen nur `Up …`, sie haben keine eigene Prüfung. Fehlt einer oder steht `Restarting` oder `unhealthy` da, ist er der Fehler.
4. **War in der letzten Stunde ein Update?** Zuerst „Welche Fassung läuft?“ (oben) ansehen. Steht dort „Danach gescheitert“ mit `deploy fehler`, läuft meist schon wieder die alte Fassung: **nicht** zurückrollen, Schritt 5. Ebenso bei `Stand: offen`: Ein Rückweg landete eine Fassung zu weit hinten. Nur bei `Stand: Auslieferung` ohne Fehlschlag danach, und **genau einmal**, zurück auf die vorige Fassung: `ssh flovu-prod "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env /srv/flovu/app/deploy/server/rollback.sh"`. Am Ende stehen „Fertig …“ und `Stand: Rückweg …`. Ein zweiter Lauf brächte die kaputte Fassung zurück. Endet es anders: Schritt 5. Die Datenbank geht dabei nicht zurück.
5. Sonst den Dienst aus Schritt 3 neu starten, im Zweifel die App: `ssh flovu-prod "$dc restart app"` (ebenso `proxy` oder `db`). **Eine Minute warten**, dann Schritt 2. Hilft das nicht, den ganzen Server: `ssh -t flovu-prod "sudo reboot"` (fragt nach dem sudo-Passwort aus KeePassXC), nach zwei Minuten Schritt 2.
6. Kommst du per SSH gar nicht hin: Status-Seite und Kundenbereich von netcup (Server läuft? Netzstörung?), dort neu starten oder den Support anrufen.

**Nach 30 Minuten noch nicht zurück:** Restaurant Bescheid geben, dass der Abend auf Papier läuft. Ist der Server verloren, kommt ein neuer Server aus der letzten Sicherung. Wie, steht Schritt für Schritt in [betrieb-ernstfall.md](betrieb-ernstfall.md). Jarvis hilft nur mit dem Ablauf: Den Rückspiel-Befehl und den Schlüssel zum Öffnen gibst du selbst ein. Schlüssel, Daten und Protokollzeilen mit Kennungen gehen nie in eine Agenten-Sitzung (ADR 0059, ADR 0062).

**Danach:** Restaurant sagen, dass es wieder läuft. Zeit, Ursache und Dauer in dein Vorfall-Protokoll (außerhalb des Repos). Wenn ein Rückspielen nötig war: Bestellungen seit der Sicherung fehlen im System, stehen aber auf Bon oder Papier. flovu startet dann erst nach der Start-Regel in [betrieb-ernstfall.md](betrieb-ernstfall.md).

## Fall B · Sicherung gescheitert oder ausgeblieben

Kein Notfall für das Restaurant. Am selben Tag erledigen.
1. Protokoll ansehen: `ssh flovu-prod "$dc logs --tail 40 backup"` — die Zeile `run_failed` nennt den Schritt. Fehlt sie, zählt die letzte Zeile mit `failed`, `unreachable`, `crashed` oder `invalid`.
2. Platte voll? Dann zuerst Fall D. Sonst einmal von Hand sichern: `ssh flovu-prod "$dc run --rm -T backup once"`. Endet sie mit `run_succeeded`, ist die Prüfung wieder grün. Läuft gerade schon eine, wartet der Befehl bis zu 30 Minuten, ohne etwas zu sagen. Nie die Ping-Adresse von Hand öffnen.
3. Scheitert sie wieder: Jarvis die Protokollzeilen zeigen (sie enthalten keine Schlüssel und keine Personendaten). Vor dem nächsten Update muss die Sicherung laufen — `deploy.sh` bricht sonst ab.

**Löschliste (`register-…`).** Auch kein Notfall. flovu merkt sich an einem zweiten Ort, welche Gäste gelöscht wurden, damit sie nach einem Rückspielen gelöscht bleiben. Der Dienst versucht es jede Minute neu und wird von selbst grün. Am nächsten Morgen noch „down“: Schritt 1, die Zeilen mit `register_` Jarvis zeigen. Bis dahin keine Sicherung zurückspielen.

## Fall C · Die App meldet einen Fehler

1. Die Nachricht enthält nur technische Kennungen, Fassung und Zeit, nie Namen, Adressen oder Bestellinhalte.
2. Bei Healthchecks.io nachsehen, ob die Prüfung wieder scharf ist (siehe „Wieder scharf stellen“). Grün heißt nicht, dass der Fehler weg ist.
3. Restaurant fragen, ob etwas nicht geht. Funktioniert alles: Jarvis am nächsten Tag die Wächter-Nachricht zeigen — nie Zeilen aus dem Server-Protokoll (journald), die tragen Kennungen von Restaurant, Bestellung und Gerät. Geht etwas nicht: wie Fall A.

**Meldeweg (`lebenszeichen-…`).** Kein Notfall, solange `app.flovu.de` erreichbar ist; sonst Fall A. Nachsehen, was hakt: `ssh flovu-prod "$dc logs --since 48h app | grep -E 'error_report_(undelivered|heartbeat|reset)'"`. Bei Healthchecks.io prüfen, ob es `fehler-…` und `lebenszeichen-…` noch gibt und die Adressen stimmen. Dann eine Probe senden (löst bei `fehler-…` einen echten Alarm aus): `ssh flovu-prod "$dc exec -T app node --import ./apps/api/demo/enable-ts.mjs apps/api/src/watcher-probe.ts"`. Klappt der Meldeweg wieder, wird die Prüfung von selbst grün.

## Fall D · Festplatte fast voll

Kein Notfall, aber vor dem Abendgeschäft erledigen: Eine volle Platte stoppt Datenbank und Sicherung. Alte Fassungen von flovu räumt jede gelungene Auslieferung selbst weg; es bleiben die laufende, die vorige und eine davor. Endete die letzte mit einer WARNUNG zum Aufräumen, helfen Schritt 2 und 3.

1. Nachsehen: `ssh flovu-prod "df -h / && df -i / && docker system df"`. In den beiden Zeilen mit `/` am Ende zählt die Prozentzahl; die zweite ist die Zahl der Dateien, auch sie löst die Nachricht aus. **Läuft gerade eine Auslieferung, erst deren Ende abwarten.**
2. **Anzeigen, was weg darf.** Der Befehl nennt alle Fassungen außer der laufenden und der vorigen und löscht noch nichts:

   ```powershell
   ssh flovu-prod "grep -hoE 'fluvo-(app|ops|backup)@sha256:[0-9a-f]{64}' /srv/flovu/state/release.env /srv/flovu/state/release.previous.env > /dev/shm/behalten && docker images -a --digests --format '{{.Repository}}@{{.Digest}}' | grep -E '/fluvo-(app|ops|backup)@sha256:' | grep -vFf /dev/shm/behalten"
   ```

   Kommt eine Fehlermeldung oder gar keine Zeile: hier aufhören, Schritt 5.
3. **Löschen**, derselbe Befehl mit `docker rmi` am Ende:

   ```powershell
   ssh flovu-prod "grep -hoE 'fluvo-(app|ops|backup)@sha256:[0-9a-f]{64}' /srv/flovu/state/release.env /srv/flovu/state/release.previous.env > /dev/shm/behalten && docker images -a --digests --format '{{.Repository}}@{{.Digest}}' | grep -E '/fluvo-(app|ops|backup)@sha256:' | grep -vFf /dev/shm/behalten | xargs -r docker rmi"
   ```

   `conflict … is using` heißt nur: Diese Fassung ist noch in Benutzung und bleibt.
4. Prüfen: `ssh flovu-prod /usr/local/bin/flovu-disk-watch` muss „Platte in Ordnung …“ zeigen; damit wird auch die Prüfung grün. Stand flovu schon still: `ssh flovu-prod "$dc restart db && $dc restart app"`, eine Minute warten, dann Fall A, Schritt 2. Zuletzt Fall B, Schritt 2.
5. Reicht es nicht: nichts weiter löschen, Jarvis die Ausgabe von Schritt 1 zeigen. **Nie:** `docker system prune`, `docker image prune -a`, `docker volume …` oder etwas unter `/srv/flovu`. Das kann die Datenbank, die Sicherungen oder den Rückweg kosten.

## Fall E · Verdacht auf Datenpanne oder Einbruch

Anzeichen: fremde Anmeldungen, unbekannte Geräte im Inhaber-Bereich, Dienste, die du nicht gestartet hast, ein Schlüssel ist in falsche Hände geraten.
1. **Nichts löschen.** Protokolle und Server bleiben, wie sie sind.
2. **Restaurant unverzüglich informieren.** Das Restaurant ist Verantwortlicher und muss eine Datenpanne in der Regel binnen 72 Stunden der Aufsichtsbehörde melden. Frist und Inhalt deiner Meldung stehen im AVV; solange er nicht unterschrieben ist, den Anwalt fragen.
3. **Zugänge widerrufen:** Tablets und Inhaber-Handys im Inhaber-Bereich unter „Mitarbeiter und Geräte“; Drucker über ihre Geräte-ID (Weg in `docs/entwicklung.md`, Abschnitt „Einen Bondrucker anmelden“ — ein bedienbarer Widerruf fehlt noch).
4. **Schlüssel wechseln:** SSH-Schlüssel, Passwörter der Datenbank-Rollen, OVH-Zugang, Ping-Adressen bei Healthchecks.io, Token für die Container-Registry, Betreiber-Konto samt Schlüssel des zweiten Faktors, Retell-Schlüssel (falls gesetzt); Passwort und Zwei-Faktor beim Hoster (netcup) und beim Domain-Anbieter prüfen. Der Schlüssel zum Öffnen der Sicherungen lag nie auf dem Server.
5. **Stand von vor dem Einbruch:** Ein neuer Server mit neuen Geheimnissen aus einer Sicherung, die älter ist als der Einbruch — nicht der befallene Server. Danach Schritt 3 wiederholen: Der ältere Stand kennt die widerrufenen Geräte noch als gültig.
6. **Festhalten:** wann bemerkt, was gesehen, wer informiert, was getan — in deinem Vorfall-Protokoll außerhalb des Repos.

## Fall F · Es kommt kein Bon

Das Tablet zeigt es oben unter „Übersicht“ und „Heute“ an: „Drucker antwortet nicht“, „Papier leer“, „Deckel offen“ oder „Drucker meldet eine Störung“, dazu die Bestellungen, deren Bon fehlt. Wartet ein Bon oder ist er gescheitert, bekommst du zusätzlich `fehler-…`. Schweigt der Drucker, ohne dass ein Bon wartet, kommt keine Nachricht.

**Das Restaurant (sofort):**
1. Die Bestellung am Tablet ablesen und der Küche einen handgeschriebenen Zettel geben. Die Bestellung ist im System, nur der Bon fehlt.
2. Tun, was das Tablet sagt, und am Drucker nachsehen: Papier drin, Klappe zu, Licht an? Papierrolle wechseln, Drucker einmal aus- und einschalten. Er holt sich seine Aufträge selbst über das Internet; der Router muss laufen.
3. Läuft er wieder: In der Annahme unter **„Heute“** die Bestellung antippen, im Abschnitt **„Ausdrucken“** das fehlende Exemplar tippen („Bon drucken“, „Station drucken“ oder „Fahrer/Kunde drucken“). „Kommt gleich aus dem Drucker“ heißt nur: angefordert, nicht gedruckt. Kommt nichts, nicht mehrmals tippen.
4. Vorsicht: Liegen gebliebene Bons laufender Bestellungen druckt der Drucker nach, sobald er wieder erreichbar ist. Diese Bons gegen den Zettel prüfen, nichts doppelt kochen. Bons stornierter, übergebener, gelieferter oder nicht abgeholter Bestellungen kommen nicht mehr von selbst; fehlt also einer, erst am Tablet den Stand der Bestellung ansehen. Ausnahme: „Drucken hat nicht geklappt“ kommt nie von selbst, dort gilt Schritt 3.

**Du:** Erst Fall A Schritt 2 — antwortet flovu nicht, ist es Fall A. Sonst liegt es am Drucker oder am Internet im Restaurant; aus der Ferne lässt sich daran nichts reparieren. Ausnahme: Steht `server.dispatch_failed` in der Nachricht, liegt es an flovu; das Restaurant schreibt den Zettel, den Bon holst du mit Jarvis nach (`docs/entwicklung.md`, Abschnitt „Gescheiterte Zustellung wieder anstoßen“). Meldet der Nachdruck „Kein Drucker eingerichtet“, ist der Drucker nicht angemeldet: Weg in `docs/entwicklung.md`, Abschnitt „Einen Bondrucker anmelden“. Ein neuer Drucker bekommt dabei einen neuen Schlüssel (CloudPRNT-Adresse `https://app.flovu.de/api/cloudprnt`).

## Fall G · Zertifikat wird nicht erneuert

Kein Notfall, solange das alte gilt: Der Türsteher erneuert ein Zertifikat von Let's Encrypt selbst, rund 30 Tage vor Ablauf. Warnt updown.io, hat das nicht geklappt. Läuft es ab, erreichen Tablet und Drucker flovu nicht mehr (Fall A).
1. Ablaufdatum ansehen (gilt auch, wenn es schon abgelaufen ist):

   ```powershell
   curl.exe -s -k -o NUL -w "%{certs}" https://app.flovu.de/ | Select-String Expire | Select-Object -First 1
   ```

   Zeigt er nichts, kam keine Verbindung zustande: Fall A.
2. Zeigt die Adresse noch auf den Server? Fall I, Domain, Schritt 1. Die Prüfung von Let's Encrypt läuft über Port 80: `curl.exe -sI http://app.flovu.de/` muss eine Umleitung auf `https://` zeigen.
3. Meldung des Türstehers lesen: `ssh flovu-prod "$dc logs --tail 50 proxy"` (er schreibt nur Fehler, keine Personendaten; die Zeilen darfst du Jarvis zeigen).
4. Türsteher neu starten, er versucht es dann sofort: `ssh flovu-prod "$dc restart proxy"`, kurze Unterbrechung. Am nächsten Tag Schritt 1 wiederholen.
5. **Nicht** die Datei `/srv/flovu/acme/acme.json` löschen: Jede Neuausstellung zählt bei Let's Encrypt gegen eine Wochen-Grenze. Hilft Schritt 4 nicht, mit Jarvis klären.

## Fall H · Inhaber kommt nicht mehr hinein

Kein Ausfall: Annahme, Küche und Drucker laufen weiter. Der Inhaber hat seinen Code vergessen, sein Handy verloren oder den ersten Link nie bekommen. Mitarbeiter-Codes setzt er selbst neu; für seinen eigenen bist du zuständig.
1. **Sicherstellen, dass wirklich der Inhaber fragt** (Vorschlag): auflegen und ihn unter der Nummer zurückrufen, die du aus dem Vertrag kennst, nicht unter der des Anrufs. Den Link nur an ihn selbst geben, auf dem Weg, den ihr schon benutzt habt. Wer den Link hat, bekommt den Inhaber-Bereich.
2. **Neuen Link ausstellen.** Kunden-Ordner und Tenant-ID wie beim Einrichten; der Befehl zeigt zuerst Tenant-ID und Nutzer-ID des Inhabers, dann den Link:

   ```powershell
   pnpm --silent onboard:pack --dir "<Kunden-Ordner>" | ssh flovu-prod "$dc run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/onboard.ts --stdin --tenant <Tenant-ID> --owner-reset"
   ```

3. **Link weitergeben:** `https://app.flovu.de` davor setzen. Er gilt einmal und 7 Tage und steht nur in dieser Ausgabe; nicht in Chats mit Jarvis kopieren.
4. **Was der Inhaber wissen muss:** Bis er den Link öffnet, gilt sein alter Code. Beim Öffnen wählt er einen neuen Code, das Gerät in seiner Hand wird eingerichtet, und er wird überall abgemeldet. Mitarbeiter arbeiten weiter.
5. **Handy verloren oder gestohlen:** Das alte Gerät bleibt eingerichtet. Der Inhaber sperrt es nach dem Anmelden unter „Mitarbeiter und Geräte“; daran erinnern. Bei Verdacht auf Missbrauch zusätzlich Fall E.
6. Meldet der Befehl „keinen Inhaber“, „passt nicht“ oder „Ausgang unklar“: Er hat nichts geändert und nennt den nächsten Schritt. Einzelheiten in [entwicklung.md](entwicklung.md), Abschnitt „Neuer Link für den Inhaber“.

## Fall I · Rufnummer oder Domain gestört

**Rufnummer.** flovu merkt davon nichts, es kommt keine Nachricht. Zuständig ist der Telefon-Anbieter des Restaurants; die Telefon-KI nimmt noch keine Anrufe echter Gäste an (Störung der KI selbst: Fall K).
1. Von einem anderen Telefon anrufen. Klingelt es nicht, meldet das Restaurant die Störung bei seinem Anbieter.
2. Sobald eine Rufumleitung zu flovu eingerichtet ist, lässt sie sich am Telefon des Restaurants abschalten, dann klingelt es wieder dort: Festnetz meist `#21#`, `#61#` und `#67#`, am Handy `##21#`, `##61#` und `##67#`. **An diesem Anschluss nie erprobt** ([AP-001](arbeitspakete/AP-001-rufumleitung-test.md)).

**Domain.** Die Nachricht sieht aus wie Fall A, aber der Server läuft. Das Restaurant arbeitet auf Papier (Fall A).
1. `Resolve-DnsName app.flovu.de -Server 9.9.9.9` muss zwei Adressen nennen (Zeilen `A` und `AAAA`). Beide müssen in der Ausgabe von `ssh flovu-prod "hostname -I"` vorkommen.
2. Fehlen sie oder stimmen sie nicht: beim Domain-Anbieter anmelden. Ist die Domain bezahlt und aktiv? Stehen A und AAAA für `app` noch da?
3. Nach der Korrektur Schritt 1 wiederholen. Der Router im Restaurant kann sich die alte Antwort noch Stunden merken.

## Fall J · Arbeitsspeicher voll

Keine Nachricht sagt das. Anzeichen: flovu ist immer wieder kurz weg und kommt von selbst zurück. Jeder Dienst hat eine Obergrenze; überschreitet er sie, wird er beendet und startet neu.
1. Belegung: `ssh flovu-prod "docker stats --no-stream; free -h"`. Ein Dienst mit `MEM %` nahe 100 ist der Verdächtige.
2. Neustarts: `ssh flovu-prod "docker ps -q | xargs docker inspect --format '{{.Name}} {{.RestartCount}}'"`. Die Zahl zählt, wie oft ein Dienst von selbst neu gestartet ist. Nach einem Neustart des Servers sind kleine Zahlen bei `app` und `backup` normal; verdächtig ist eine Zahl, die nach zehn Minuten weiter steigt.
3. Den Dienst neu starten, meist `ssh flovu-prod "$dc restart app"` (kurze Unterbrechung), eine Minute warten, dann Fall A, Schritt 2.
4. Kommt es wieder: Jarvis die Ausgaben von Schritt 1 und 2 zeigen. Nichts an den Grenzen ändern.

## Fall K · Telefon-KI fällt aus oder sagt etwas Falsches

Noch nimmt die Telefon-KI keine Anrufe echter Gäste an; der Fall gilt ab dem ersten. **Ziel ist immer, dass wieder ein Mensch abnimmt.** Anzeichen: `fehler-…` mit `server.voice_…`, oder das Restaurant sagt „die KI geht nicht“.

**Das Restaurant (sofort):** In der App die KI-Annahme ausschalten, dann einmal selbst anrufen: Es muss an der Durchstellnummer klingeln. Klingelt es nicht, oder ist der Anbieter ausgefallen (Schritt 2; auch das Durchstellen läuft über ihn), die Rufumleitung am Telefon abschalten (Fall I, Rufnummer, Schritt 2).

**Du:**
1. Antwortet flovu (Fall A, Schritt 2)? Wenn nicht, ist es Fall A.
2. **`server.voice_provider_down`:** flovu erreicht den Anbieter (Retell) seit mindestens 10 Minuten nicht; der Grund steht daneben. Das Restaurant anrufen: Rufumleitung abschalten. `unauthorized` heißt: Der Schlüssel gilt nicht mehr, also neu setzen ([entwicklung.md](entwicklung.md)). Alles andere: auf der Status-Seite des Anbieters nachsehen und warten. Hält es an, erinnert flovu alle 6 Stunden. Eine Entwarnung kommt nicht; im Protokoll steht dann `voice.provider_recovered`.
3. **`server.voice_webhook_fallback` oder `server.voice_inbound_failed`:** Der Anbieter lief, aber flovu hat vor dem Abheben zu spät oder gar nicht geantwortet. Dann stellt der Notfall-Agent durch; ob dort jemand abnahm, weiß flovu nicht. Einmal ist kein Notfall. Steht `agent_unpublished` oder `agent_missing` daneben, fehlt einem Restaurant ein Agent oder seine veröffentlichte Fassung. Welchem, steht nur im Protokoll (`voice.agent_unpublished`, `voice.agent_missing`, dort `tenant_id`; es können mehrere sein): mit Jarvis einrichten. `server.voice_agent_unknown` heißt: Zu dem Anruf kennt flovu kein Restaurant; mit Jarvis die Einrichtung der Rufnummer prüfen.
4. **Die KI sagt seit der letzten Änderung etwas Falsches:** zuerst die KI-Annahme ausschalten lassen, dann mit einem Befehl zurück auf die vorige Fassung; der nächste Anruf bekommt sie:

   ```powershell
   ssh flovu-prod "$dc exec -T -e FLOVU_OPS_CONTEXT=server-container app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/restore-voice-agent.ts --tenant <Tenant-ID>"
   ```

   Nur **einmal** ausführen: Jeder weitere Aufruf geht noch eine Fassung zurück. Danach schaltet flovu nichts von selbst live, bis du mit `--replace-restored` wieder veröffentlichst; bis dahin kommt nach ein bis zwei Tagen und dann täglich `server.voice_config_drift` mit `restored_version_stale`. Das erinnert nur und schaltet nichts ab.

   **Kam die falsche Fassung zusammen mit einem neuen Server** (so wie Vorlage 12): Die KI-Annahme bleibt aus, bis auch der Server zurückgestellt oder eine berichtigte Fassung veröffentlicht ist. Die ältere Vorlage bricht am neuen Server Lieferungen ohne Rufnummer ab und liest große Bestellungen nicht vor. Der Befehl warnt, wenn Vorlage und Server verschieden sind; er sperrt nicht.

   **Bricht der Befehl mit „unklar, welche Fassung gilt“ ab:** KI-Annahme aus lassen und nicht gleich wiederholen. In einer ruhigen Zeit während der Öffnungszeit, mit angemeldetem Tablet, kurz einschalten, selbst anrufen, wieder ausschalten. Die Zeile `voice.call_inbound` im Protokoll nennt die Fassung (`agent_version`); es zählt nur eine mit `decision` `accept_order`.
5. **Prüfen, in einer ruhigen Zeit:** KI-Annahme einschalten, selbst anrufen und eine Bestellung bis zur Zusammenfassung durchspielen, dann Nein sagen. Stimmt etwas nicht, sofort wieder ausschalten.

**Was flovu nicht merkt:** Die Prüfung läuft nur, wenn auf dem Server `FLOVU_RETELL_ADMIN_API_KEY` gesetzt ist. Und geprüft wird nur, ob die Verwaltung des Anbieters antwortet, nicht ob das Telefon klingelt. Eine gestörte Leitung, eine falsche Umleitung oder ein gesperrtes Konto können still bleiben.

## PC weg

Gestohlen, kaputt oder verbrannt: flovu läuft ohne deinen PC weiter, Sicherung und Nachrichten aufs Handy auch. **Diese Reihenfolge ist noch nie geprobt.** Sie braucht dein Handy (Zwei-Faktor-Anmeldung), die Tresor-Kopie, die außerhalb des PCs liegt, und das Master-Passwort. Ist auch das Handy weg, treten die Wiederherstellungs-Codes an seine Stelle.

**1. Tresor öffnen.** An einem Rechner, dem du traust (nicht im Internetcafé): KeePassXC von der Herstellerseite installieren, die Kopie des Tresors öffnen.

**2. PC gestohlen? Dann zuerst aussperren**, in dieser Reihenfolge: E-Mail-Konto, GitHub, Server-Anbieter, Domain-Anbieter, Anbieter des Sicherungs-Speichers, Healthchecks.io und updown.io. Überall Passwort ändern und alle anderen Sitzungen abmelden. Lagen Kundendaten auf dem PC, gilt zusätzlich Fall E, Schritt 2.

**3. Wieder auf den Server kommen.**
1. Liegt die Schlüsseldatei im Tresor und der PC ist nicht gestohlen: in den Ordner `.ssh` deines Benutzerordners speichern. Sonst einen neuen Schlüssel mit Passphrase erzeugen: `mkdir -Force $HOME\.ssh`, dann `ssh-keygen -t ed25519 -a 100 -f $HOME\.ssh\flovu_neu`.
2. Den neuen Schlüssel eintragen: beim Server-Anbieter im Browser die Konsole öffnen, als Betriebs-Nutzer mit dem sudo-Passwort anmelden und die Zeile aus `flovu_neu.pub` in `~/.ssh/authorized_keys` schreiben.
3. In die Datei `$HOME\.ssh\config` (ohne Endung) eintragen:

   ```text
   Host flovu-prod
     HostName <IP-Adresse des Servers>
     User <Betriebs-Nutzer>
     IdentityFile ~/.ssh/<Schlüsseldatei>
     IdentitiesOnly yes
   ```

4. Probe: `ssh flovu-prod "docker ps"`. Beim ersten Mal fragt `ssh`, ob du dem Server traust. Den Fingerabdruck vorher mit dem aus der Konsole vergleichen: `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Ungleich: abbrechen.
5. Erst wenn die Probe klappt, nach einem Diebstahl die alte Zeile in `authorized_keys` löschen.

**4. Neues sichern, bevor du etwas löschst.** Alle neuen Passwörter, die neue Schlüsseldatei und ihre Passphrase in den Tresor eintragen und speichern. Die **geänderte** Tresor-Datei an den sicheren Ort zurücklegen und dort einmal öffnen. Sonst sperrst du dich selbst aus.

**5. Weiterarbeiten.** Alle Fälle hier gehen jetzt, außer Fall H und dem Aufbau eines neuen Servers: Beide brauchen das Repo und Dateien vom eigenen Rechner. Die Anleitungen liest du im Browser im öffentlichen Repo unter `docs/`. Ausliefern erst wieder am eigenen Rechner ([entwicklung.md](entwicklung.md)). Verloren ist, was nur auf dem PC lag: nicht hochgeladene Arbeit und Kunden-Ordner ohne eigene Kopie.

**6. Am fremden Rechner aufräumen,** erst nach Schritt 4: Tresor-Kopie, Schlüsseldatei und den Eintrag in `config` löschen, überall abmelden.

### Der Umschlag für deine Vertrauensperson

Falls du selbst ausfällst. Verschlossen, mit Datum auf der Klebestelle. **Was du einträgst, steht nur auf dem Papier, nie im Repo und nie in einer Agenten-Sitzung.**

- **Deckblatt, erster Handgriff:** `<Restaurant, Ansprechpartner, Nummer>` anrufen: „flovu wird gerade nicht betreut, bei Störung bitte auf Papier arbeiten.“ Danach `<technische Vertretung, Nummer>`. Selbst nichts am Server ändern.
- **Tresor:** `<wo die Kopie liegt>`, `<Master-Passwort>`, falls genutzt `<Schlüsseldatei>`. Die Kopie selbst liegt woanders, sonst öffnet ein einziger Fund alles.
- **Zwei-Faktor:** Wiederherstellungs-Codes für `<E-Mail>`, `<GitHub>`, `<Server-Anbieter>`, `<Domain-Anbieter>`, `<Speicher-Anbieter>`, `<Wächter>`; `<Entsperr-Code des Handys>`.
- **Was weiterlaufen muss:** Rechnungen von `<Server-Anbieter>`, `<Domain-Anbieter>`, `<Speicher-Anbieter>`, bezahlt über `<Zahlungsweg>`.
- **Nummern:** `<Anwalt>`, `<Steuerberaterin>`, `<Support des Server-Anbieters>`.
- **Ausdruck** dieses Plans und von [betrieb-ernstfall.md](betrieb-ernstfall.md), mit Datum.
- **Vollmacht und Verschwiegenheit**, unterschrieben: Wer den Tresor öffnet, kommt an Gästedaten. Vorher mit dem Anwalt klären.

Alle drei Monate und nach jedem Wechsel des Master-Passworts: Umschlag erneuern und die Tresor-Kopie einmal an einem anderen Rechner öffnen.

## Was für diesen Plan noch fehlt

- Einmal durchspielen (Abnahme AP-158): Fall A und Fall B in Ruhe außerhalb der Öffnungszeit; einmal „PC weg“, Schritte 1 und 3.
- Ernstfall-Übung auf einem Wegwerf-Server mit dem Übungs-Blatt aus [betrieb-ernstfall.md](betrieb-ernstfall.md) (AP-157).
- Die echten Alarm-Einstellungen bei beiden Wächtern nachsehen, dann die Tabelle oben berichtigen.
- Umschlag füllen und übergeben.
- Telefonnummern von netcup-Support, Anwalt und Restaurant in KeePassXC, nicht hier.

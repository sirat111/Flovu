# Notfallplan Betrieb

Für Sirat als Betreiber. Eine Seite: Was kommt als Nachricht, was tut das Restaurant, was tust du. Befehle in PowerShell auf deinem Rechner, zum Kopieren fertig für den Produktions-Server (`flovu-prod`, `app.flovu.de`); einen Testserver gibt es nicht mehr. Grundlage: [ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (Papier), [ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md), Server-Befehle in [entwicklung.md](entwicklung.md).

Abkürzung für die Befehle unten — einmal je PowerShell-Fenster:

```powershell
$dc = 'docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env'
```

## Wer meldet was

| Nachricht | Von | Bedeutet |
|---|---|---|
| „`app.flovu.de` is down“ | updown.io | Tablet und Drucker erreichen flovu nicht → **Fall A** |
| Zertifikat läuft bald ab | updown.io | Noch kein Ausfall, die Erneuerung hakt → **Fall G** |
| `sicherung-…` „down“ | Healthchecks.io | Sicherung gescheitert oder ausgeblieben → **Fall B** |
| `fehler-…` „down“ | Healthchecks.io | Die App meldet einen Fehler → **Fall C** |
| `platte-…` „down“ | Healthchecks.io | Festplatte fast voll → **Fall D** |
| Anruf: „Ich komme nicht mehr hinein“ | Inhaber | Code vergessen oder Handy verloren; die App verweist ihn an dich → **Fall H** |
| Anruf: „Es kommt kein Bon“ | Restaurant | Keine Nachricht von außen: Ein Druckerausfall fällt heute nur am fehlenden Bon auf → **Fall F** |

Healthchecks.io meldet nur den Wechsel auf „down“. Nach dem Lesen die Prüfung wieder scharf stellen: Ping-Adresse **ohne** `/fail` einmal im Browser öffnen. Sonst bleibt der nächste Fehler still.

## Fall A · flovu ist nicht erreichbar

**Das Restaurant (sofort, ohne auf dich zu warten):**
1. Bestellungen auf Papier aufnehmen, die Küche bekommt einen handgeschriebenen Zettel.
2. Nichts später ins System nachtragen, auch kein Bargeld (ADR 0013).
3. Bons, die fehlen, druckt flovu nach, sobald es wieder läuft. Kein Bon gilt still als gedruckt.

**Du (in den ersten 10 Minuten):**
1. Restaurant anrufen: „Wir wissen es, bitte auf Papier.“
2. Prüfen, ob es an uns liegt: `curl.exe https://app.flovu.de/api/health` — kommt `{"ok":true}`, liegt es am Internet im Restaurant, nicht an flovu.
3. Server erreichbar? `ssh flovu-prod "docker ps --format '{{.Names}} {{.Status}}'"` — alle Dienste müssen `healthy` sein.
4. **War in der letzten Stunde ein Update?** Dann zurück auf die vorige Fassung: `ssh flovu-prod "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env /srv/flovu/app/deploy/server/rollback.sh"`. Die Datenbank geht dabei nicht zurück.
5. Sonst die App neu starten: `ssh flovu-prod "$dc restart app"` (bei Bedarf ebenso `proxy` oder `db`). Hilft das nicht: `ssh flovu-prod "sudo reboot"`, nach zwei Minuten Schritt 2 wiederholen.
6. Kommst du per SSH gar nicht hin: Status-Seite und Kundenbereich von netcup (Server läuft? Netzstörung?), dort neu starten oder den Support anrufen.

**Nach 30 Minuten noch nicht zurück:** Restaurant Bescheid geben, dass der Abend auf Papier läuft. Ist der Server verloren, kommt ein neuer Server aus der letzten Sicherung. Wie, steht Schritt für Schritt in [betrieb-ernstfall.md](betrieb-ernstfall.md). Jarvis hilft nur mit dem Ablauf: Den Rückspiel-Befehl und den Schlüssel zum Öffnen gibst du selbst ein. Schlüssel, Daten und Protokollzeilen mit Kennungen gehen nie in eine Agenten-Sitzung (ADR 0059, ADR 0062).

**Danach:** Restaurant sagen, dass es wieder läuft. Zeit, Ursache und Dauer in dein Vorfall-Protokoll (außerhalb des Repos). Wenn ein Rückspielen nötig war: Bestellungen seit der Sicherung fehlen im System, stehen aber auf Bon oder Papier. Die Lücke (von wann bis wann) ins Vorfall-Protokoll; bis die festen Schritte (AP-165) gebaut sind, gilt die Start-Regel in [betrieb-ernstfall.md](betrieb-ernstfall.md): flovu erst starten, wenn Lücke und Nummern geklärt sind.

## Fall B · Sicherung gescheitert oder ausgeblieben

Kein Notfall für das Restaurant. Am selben Tag erledigen.
1. Protokoll ansehen: `ssh flovu-prod "$dc logs --tail 40 backup"` — die Zeile `run_failed` nennt den Schritt.
2. Einmal von Hand sichern: `ssh flovu-prod "$dc run --rm -T backup once"`. Endet sie mit `run_succeeded`, ist die Prüfung wieder grün.
3. Scheitert sie wieder: Jarvis die Protokollzeilen zeigen (sie enthalten keine Schlüssel und keine Personendaten). Vor dem nächsten Update muss die Sicherung laufen — `deploy.sh` bricht sonst ab.

## Fall C · Die App meldet einen Fehler

1. Die Nachricht enthält nur technische Kennungen, Fassung und Zeit, nie Namen, Adressen oder Bestellinhalte.
2. Prüfung wieder scharf stellen (siehe oben).
3. Restaurant fragen, ob etwas nicht geht. Funktioniert alles: Jarvis am nächsten Tag die Wächter-Nachricht zeigen — nie Zeilen aus dem Server-Protokoll (journald), die tragen Kennungen von Restaurant, Bestellung und Gerät. Geht etwas nicht: wie Fall A.

## Fall D · Festplatte fast voll

Kein Notfall, aber vor dem Abendgeschäft klären — eine volle Platte stoppt Datenbank und Sicherung.
1. Nachsehen: `ssh flovu-prod "df -h / && docker system df"`.
2. Nichts von Hand löschen, vor allem keine Images (die vorige Fassung braucht das Zurückrollen) und nichts unter `/srv/flovu`. Mit Jarvis klären, was weg darf.

## Fall E · Verdacht auf Datenpanne oder Einbruch

Anzeichen: fremde Anmeldungen, unbekannte Geräte im Inhaber-Bereich, Dienste, die du nicht gestartet hast, ein Schlüssel ist in falsche Hände geraten.
1. **Nichts löschen.** Protokolle und Server bleiben, wie sie sind.
2. **Restaurant unverzüglich informieren.** Das Restaurant ist Verantwortlicher und muss eine Datenpanne in der Regel binnen 72 Stunden der Aufsichtsbehörde melden. Frist und Inhalt deiner Meldung stehen im AVV; solange er nicht unterschrieben ist, den Anwalt fragen.
3. **Zugänge widerrufen:** Tablets und Inhaber-Handys im Inhaber-Bereich unter „Mitarbeiter und Geräte“; Drucker über ihre Geräte-ID (Weg in `docs/entwicklung.md`, Abschnitt „Einen Bondrucker anmelden“ — ein bedienbarer Widerruf fehlt noch).
4. **Schlüssel wechseln:** SSH-Schlüssel, Passwörter der Datenbank-Rollen, OVH-Zugang, Ping-Adressen bei Healthchecks.io, Token für die Container-Registry; Passwort und Zwei-Faktor beim Hoster (netcup) und beim Domain-Anbieter prüfen. Der Schlüssel zum Öffnen der Sicherungen lag nie auf dem Server.
5. **Stand von vor dem Einbruch:** Ein neuer Server mit neuen Geheimnissen aus einer Sicherung, die älter ist als der Einbruch — nicht der befallene Server. Danach Schritt 3 wiederholen: Der ältere Stand kennt die widerrufenen Geräte noch als gültig.
6. **Festhalten:** wann bemerkt, was gesehen, wer informiert, was getan — in deinem Vorfall-Protokoll außerhalb des Repos.

## Fall F · Es kommt kein Bon

Kein Alarm kommt von außen; die Annahme zeigt einen Druckerausfall noch nicht an. Was fehlt, merkt die Küche am fehlenden Bon.

**Das Restaurant (sofort):**
1. Die Bestellung am Tablet ablesen und der Küche einen handgeschriebenen Zettel geben. Die Bestellung ist im System, nur der Bon fehlt.
2. Am Drucker nachsehen: Papier drin, Klappe zu, Licht an? Papierrolle wechseln, Drucker einmal aus- und einschalten. Er holt sich seine Aufträge selbst über das Internet; der Router muss laufen.
3. Läuft er wieder: In der Annahme unter **„Heute“** die Bestellung antippen, im Abschnitt **„Ausdrucken“** das fehlende Exemplar tippen („Bon drucken“, „Station drucken“ oder „Fahrer/Kunde drucken“). „Kommt gleich aus dem Drucker“ heißt nur: angefordert, nicht gedruckt. Kommt nichts, nicht mehrmals tippen.
4. Vorsicht: Aufträge, die liegen geblieben sind, druckt der Drucker alle nach, sobald er wieder erreichbar ist. Diese Bons gegen den Zettel prüfen, nichts doppelt kochen.

**Du:** Erst Fall A Schritt 2 — antwortet flovu nicht, ist es Fall A. Sonst liegt es am Drucker oder am Internet im Restaurant; aus der Ferne lässt sich daran nichts reparieren. Meldet der Nachdruck „Kein Drucker eingerichtet“, ist der Drucker nicht angemeldet: Weg in `docs/entwicklung.md`, Abschnitt „Einen Bondrucker anmelden“. Ein neuer Drucker bekommt dabei einen neuen Schlüssel (CloudPRNT-Adresse `https://app.flovu.de/api/cloudprnt`).

## Fall G · Zertifikat wird nicht erneuert

Kein Notfall, solange das alte gilt: Der Türsteher erneuert ein Zertifikat von Let's Encrypt selbst, rund 30 Tage vor Ablauf. Warnt updown.io, hat das nicht geklappt. Läuft es ab, erreichen Tablet und Drucker flovu nicht mehr (Fall A).
1. Ablaufdatum ansehen: `curl.exe -vI https://app.flovu.de/ 2>&1 | Select-String "expire"`.
2. Zeigt die Adresse noch auf den Server? `Resolve-DnsName app.flovu.de -Server 1.1.1.1` nennt beide Adressen des Servers. Die Prüfung von Let's Encrypt läuft über Port 80: `curl.exe -sI http://app.flovu.de/` muss eine Umleitung auf `https://` zeigen.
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

## Was für diesen Plan noch fehlt

- Einmal durchspielen (Abnahme AP-158): Fall A und Fall B in Ruhe außerhalb der Öffnungszeit.
- Ernstfall-Übung auf einem Wegwerf-Server mit dem Übungs-Blatt aus [betrieb-ernstfall.md](betrieb-ernstfall.md) (AP-157).
- Eine Anzeige in der Annahme, wenn der Drucker sich nicht mehr meldet (AP-086, Scheibe S5).
- Telefonnummern von netcup-Support, Anwalt und Restaurant in KeePassXC, nicht hier.

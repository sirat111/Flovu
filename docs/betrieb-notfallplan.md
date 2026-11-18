# Notfallplan Betrieb

Für Sirat als Betreiber. Eine Seite: Was kommt als Nachricht, was tut das Restaurant, was tust du. Befehle in PowerShell auf deinem Rechner, zum Kopieren fertig für den Testserver (`flovu-test`, `test.flovu.de`); für den Produktions-Server beide Namen ersetzen. Grundlage: [ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (Papier), [ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md), Server-Befehle in [entwicklung.md](entwicklung.md).

Abkürzung für die Befehle unten — einmal je PowerShell-Fenster:

```powershell
$dc = 'docker compose -f /srv/flovu/app/deploy/server/compose.yml --env-file /srv/flovu/server.env --env-file /srv/flovu/state/release.env'
```

## Wer meldet was

| Nachricht | Von | Bedeutet |
|---|---|---|
| „`test.flovu.de` is down“ | updown.io | Tablet und Drucker erreichen fluvo nicht → **Fall A** |
| Zertifikat läuft bald ab | updown.io | Noch kein Ausfall. Türsteher erneuert selbst; kommt die Warnung zweimal, Fall A Schritt 2 prüfen |
| `sicherung-…` „down“ | Healthchecks.io | Sicherung gescheitert oder ausgeblieben → **Fall B** |
| `fehler-…` „down“ | Healthchecks.io | Die App meldet einen Fehler → **Fall C** |
| `platte-…` „down“ | Healthchecks.io | Festplatte fast voll → **Fall D** |

Healthchecks.io meldet nur den Wechsel auf „down“. Nach dem Lesen die Prüfung wieder scharf stellen: Ping-Adresse **ohne** `/fail` einmal im Browser öffnen. Sonst bleibt der nächste Fehler still.

## Fall A · fluvo ist nicht erreichbar

**Das Restaurant (sofort, ohne auf dich zu warten):**
1. Bestellungen auf Papier aufnehmen, die Küche bekommt einen handgeschriebenen Zettel.
2. Nichts später ins System nachtragen, auch kein Bargeld (ADR 0013).
3. Bons, die fehlen, druckt fluvo nach, sobald es wieder läuft. Kein Bon gilt still als gedruckt.

**Du (in den ersten 10 Minuten):**
1. Restaurant anrufen: „Wir wissen es, bitte auf Papier.“
2. Prüfen, ob es an uns liegt: `curl.exe https://test.flovu.de/api/health` — kommt `{"status":"ok"}`, liegt es am Internet im Restaurant, nicht an fluvo.
3. Server erreichbar? `ssh flovu-test "docker ps --format '{{.Names}} {{.Status}}'"` — alle Dienste müssen `healthy` sein.
4. **War in der letzten Stunde ein Update?** Dann zurück auf die vorige Fassung: `ssh flovu-test "FLOVU_DEPLOY_STATE_DIR=/srv/flovu/state FLOVU_DEPLOY_ENV_FILE=/srv/flovu/server.env /srv/flovu/app/deploy/server/rollback.sh"`. Die Datenbank geht dabei nicht zurück.
5. Sonst die App neu starten: `ssh flovu-test "$dc restart app"` (bei Bedarf ebenso `proxy` oder `db`). Hilft das nicht: `ssh flovu-test "sudo reboot"`, nach zwei Minuten Schritt 2 wiederholen.
6. Kommst du per SSH gar nicht hin: Status-Seite und Kundenbereich von netcup (Server läuft? Netzstörung?), dort neu starten oder den Support anrufen.

**Nach 30 Minuten noch nicht zurück:** Restaurant Bescheid geben, dass der Abend auf Papier läuft. Ist der Server verloren, kommt ein neuer Server aus der letzten Sicherung. **Achtung: dieser Weg ist noch nicht geübt** (Ernstfall-Übung AP-157). Bis dahin hilft Jarvis nur mit dem allgemeinen Ablauf: Den Rückspiel-Befehl und den Schlüssel zum Öffnen gibst du selbst ein. Schlüssel, Daten und Protokollzeilen mit Kennungen gehen nie in eine Agenten-Sitzung (ADR 0059, ADR 0062).

**Danach:** Restaurant sagen, dass es wieder läuft. Zeit, Ursache und Dauer in dein Vorfall-Protokoll (außerhalb des Repos). Wenn ein Rückspielen nötig war: Bestellungen seit der Sicherung fehlen im System, stehen aber auf Bon oder Papier. Die Lücke (von wann bis wann) ins Vorfall-Protokoll; bis die festen Schritte (AP-165) gebaut sind, gilt „Ernstfall: eine Sicherung in Betrieb nehmen“ in `docs/entwicklung.md`, besonders „Zugänge nachholen“.

## Fall B · Sicherung gescheitert oder ausgeblieben

Kein Notfall für das Restaurant. Am selben Tag erledigen.
1. Protokoll ansehen: `ssh flovu-test "$dc logs --tail 40 backup"` — die Zeile `run_failed` nennt den Schritt.
2. Einmal von Hand sichern: `ssh flovu-test "$dc run --rm -T backup once"`. Endet sie mit `run_succeeded`, ist die Prüfung wieder grün.
3. Scheitert sie wieder: Jarvis die Protokollzeilen zeigen (sie enthalten keine Schlüssel und keine Personendaten). Vor dem nächsten Update muss die Sicherung laufen — `deploy.sh` bricht sonst ab.

## Fall C · Die App meldet einen Fehler

1. Die Nachricht enthält nur technische Kennungen, Fassung und Zeit, nie Namen, Adressen oder Bestellinhalte.
2. Prüfung wieder scharf stellen (siehe oben).
3. Restaurant fragen, ob etwas nicht geht. Funktioniert alles: Jarvis am nächsten Tag die Wächter-Nachricht zeigen — nie Zeilen aus dem Server-Protokoll (journald), die tragen Kennungen von Restaurant, Bestellung und Gerät. Geht etwas nicht: wie Fall A.

## Fall D · Festplatte fast voll

Kein Notfall, aber vor dem Abendgeschäft klären — eine volle Platte stoppt Datenbank und Sicherung.
1. Nachsehen: `ssh flovu-test "df -h / && docker system df"`.
2. Nichts von Hand löschen, vor allem keine Images (die vorige Fassung braucht das Zurückrollen) und nichts unter `/srv/flovu`. Mit Jarvis klären, was weg darf.

## Fall E · Verdacht auf Datenpanne oder Einbruch

Anzeichen: fremde Anmeldungen, unbekannte Geräte im Inhaber-Bereich, Dienste, die du nicht gestartet hast, ein Schlüssel ist in falsche Hände geraten.
1. **Nichts löschen.** Protokolle und Server bleiben, wie sie sind.
2. **Restaurant unverzüglich informieren.** Das Restaurant ist Verantwortlicher und muss eine Datenpanne in der Regel binnen 72 Stunden der Aufsichtsbehörde melden. Frist und Inhalt deiner Meldung stehen im AVV; solange er nicht unterschrieben ist, den Anwalt fragen.
3. **Zugänge widerrufen:** Tablets und Inhaber-Handys im Inhaber-Bereich unter „Mitarbeiter und Geräte“; Drucker über ihre Geräte-ID (Weg in `docs/entwicklung.md`, Abschnitt „Einen Bondrucker anmelden“ — ein bedienbarer Widerruf fehlt noch).
4. **Schlüssel wechseln:** SSH-Schlüssel, Passwörter der Datenbank-Rollen, OVH-Zugang, Ping-Adressen bei Healthchecks.io, Token für die Container-Registry; Passwort und Zwei-Faktor beim Hoster (netcup) und beim Domain-Anbieter prüfen. Der Schlüssel zum Öffnen der Sicherungen lag nie auf dem Server.
5. **Stand von vor dem Einbruch:** Ein neuer Server mit neuen Geheimnissen aus einer Sicherung, die älter ist als der Einbruch — nicht der befallene Server. Danach Schritt 3 wiederholen: Der ältere Stand kennt die widerrufenen Geräte noch als gültig.
6. **Festhalten:** wann bemerkt, was gesehen, wer informiert, was getan — in deinem Vorfall-Protokoll außerhalb des Repos.

## Was für diesen Plan noch fehlt

- Einmal durchspielen (Abnahme AP-158), am besten Fall A und Fall B auf dem Testserver.
- Rückspielen auf einen neuen Server und Ernstfall-Übung (AP-157).
- Plattenwarnung (AP-158, im Bau).
- Telefonnummern von netcup-Support, Anwalt und Restaurant in KeePassXC, nicht hier.

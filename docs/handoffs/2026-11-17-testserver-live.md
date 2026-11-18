# Übergabe 2026-11-17 · Testserver läuft

## Offen / blockiert

- **Straßenliste im Testrestaurant:** Sirat legt im Inhaber-Bereich die Postleitzahlen als Liefergebiet an. Danach spielt er die Straßen mit `streets:import` über den Betreiber-Container ein (`docs/entwicklung.md`). Ungeprüft: Dieser Weg auf dem Server ist noch nie gelaufen.
- **AP-157 (Sicherung) blockiert:** Die Sicherung auf dem Testserver läuft nur `local-only`. Es fehlen die OVH-Schlüssel auf dem Server, das Lebenszeichen an Healthchecks.io und die Ernstfall-Übung.
- **AP-158:** Wächter (Healthchecks.io, updown.io) mit echten Adressen verbinden, Notfallplan.
- **Vor AP-159:** AVV mit Healthchecks.io oder Bestätigung durch den Anwalt (Q90); AP-088 Löschweg; Rechtstexte.
- **Offene Frage aus AP-153:** Darf ein erneuter CI-Lauf einen Tag in der Registry überschreiben? Empfehlung Jarvis: nein.
- **Ungeprüft:** Bei AP-170 ist nicht belegt, ob die Pilot-Kopie umgestellt ist, und das Zählskript fehlt. Dass die Protokolle keine Adressen enthalten, ist nur laut Sirat geprüft (Zählskript, Ausgabe nicht gesehen).
- **Aufräumen:** 12 APs stehen auf `in Arbeit`, sind aber längst gemergt (AP-117 … AP-160, AP-002).

## Nächster Schritt

AP-158 und AP-157 zusammen angehen:
- Healthchecks-Checks anlegen (Sirat, Ping-URLs nur in KeePassXC).
- OVH-Schlüssel und Ping-URLs mit dem Muster `Get-Clipboard | ssh flovu-test …` in `/srv/flovu/secrets/backup.env` bringen und `FLOVU_BACKUP_STORAGE=s3` setzen.
- Danach eine Sicherung auslösen und die Ernstfall-Übung planen.

Zugang: `ssh flovu-test` als Benutzer `flovu`; der Schlüssel liegt im ssh-agent.

## Entscheidungen

- Testadresse `test.flovu.de`, Produktion später unter derselben Domain (AP-156, ADR 0064).
- Produktions-Server mit neuem Schlüssel und neuen Passwörtern, Betriebs-Nutzer mit einer anderen uid als 1000, `ufw limit 22/tcp` (AP-159).

## Retrospektive

- **Gut:** Der Gang auf den echten Server fand drei Fehler, die alle Tests übersehen hatten: PowerShell-Bash, `swapon` ohne sbin, Wettlauf in der Sicherung.
- **Gebremst:** Zwischenablage und Passwort-Eingabe unter Windows kosteten viele Runden. Ein Einladungs-Link landete im Chat (war verbraucht). Ein Test hing an der Node-Version.
- **Ändern:** Geheimnisse nur noch über das `Get-Clipboard`-Muster oder Dateien. Das WIP-Limit ist auf dem Papier mit 12 APs überschritten. Vorschlag an Sirat als ADR: Phase 6 sofort nach der Vorführung abschließen, nicht gesammelt (zum zweiten Mal genannt).

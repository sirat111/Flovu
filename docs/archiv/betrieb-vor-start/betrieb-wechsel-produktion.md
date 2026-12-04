# Wechsel: Testserver wird Produktions-Server

Einmalige Handgriffe für Sirat ([AP-159](../../arbeitspakete/AP-159-produktions-start.md), ADR 0059 Nachtrag 2026-11-20). Agenten führen nichts davon aus. **Kein Zugang, Schlüssel, Token oder Link gehört in eine Agenten-Sitzung** — alles kommt aus KeePassXC direkt an sein Ziel.

Stand der Prüfung: Diese Liste ist aus Repo und Anbieter-Dokus abgeleitet. Am Server geprobt sind bisher nur die Schritte der Anleitung „Einmalig auf einem neuen Server“ (auf dem Testserver, mit ssh-agent und uid 1000). **Ungeprobt:** Neuinstallation im Panel, Anmeldung ohne ssh-agent, `useradd -u`, `ufw limit`, zweiter OVH-Speicher, `set-secret.sh` und die Zwei-Schritt-Aufrufe aus KeePassXC.

Platzhalter: `<adresse>` = `app.flovu.de` (Sirat 2026-11-20), `flovu-prod` = Kurzname in `.ssh/config`.

## A · Sofort möglich (der Testserver läuft weiter)

1. **Adresse:** `app.flovu.de`, festgelegt. Noch keinen DNS-Eintrag anlegen.
2. **Zwei-Faktor-Anmeldung** prüfen bei netcup, Domain-Anbieter, GitHub, OVH, Healthchecks.io, updown.io.
3. **Healthchecks.io:** vier neue Prüfungen anlegen, die alten noch nicht anfassen. Eine neue Prüfung alarmiert erst nach ihrem ersten Ping.

   | Name | Zeitraum | Nachfrist |
   |---|---|---|
   | `sicherung-prod` | 1 Tag | 2 Stunden |
   | `fehler-prod` | wie `fehler-test` | wie `fehler-test` |
   | `platte-prod` | 1 Stunde | 1 Stunde |
   | `register-prod` | 5 Minuten | 10 Minuten |

   Benachrichtigung wie bei den Test-Prüfungen. Die Ping-Adressen bleiben bei Healthchecks.io stehen, bis Abschnitt D sie abholt — nicht abschreiben, nicht in den Chat.
4. **OVH:** neuen Speicher mit genau dem Namen `flovu-backup-prod` anlegen (so steht er in den Richtlinien im Repo), Standort wie der Test-Speicher, **beim Anlegen** Versionen und Sperre (Object Lock) einschalten — nachträglich geht das nicht. **Anhalten**, wenn der Name nicht verfügbar ist: keinen anderen nehmen, Jarvis Bescheid sagen. Nutzer und Zugänge erst in Abschnitt D.
5. **KeePassXC:** leere Einträge für die Produktion anlegen (SSH-Passphrase, sudo-Passwort, age-Schlüssel, OVH Anlegen-Zugang, OVH Lese-Zugang, ghcr-Token), klar mit „prod“ benannt. Die Test-Einträge erst in Abschnitt E umbenennen — die Befehle in `betrieb-ernstfall.md` nennen ihre heutigen Namen.

## B · Vorher im Repo (Hauptsitzung, nicht Sirat)

- Erledigt mit dem PR `chore/produktion-wechsel`: Speichername `flovu-backup-prod` in `deploy/server/backup/*.json` und der Prüfregel; Hilfsskript `deploy/server/host/set-secret.sh`; in [entwicklung.md](../../entwicklung.md) „Einmalig auf einem neuen Server“ Schlüssel ohne ssh-agent, `useradd -u 1001`, `ufw limit 22/tcp`, age je Umgebung und Schritt 11 (S3- und Wächter-Werte in `backup.env` und `app.env`).
- AP-185 Schritt 1 auf `main`; **Vorführung von AP-185 auf dem Testserver** mit erfundenen Daten. Erst danach Abschnitt C.

## C · Wechsel-Tag: abbauen

Außerhalb jeder Öffnungszeit, zwei bis vier Stunden am Stück einplanen.

1. Bei Healthchecks.io die vier Test-Prüfungen und bei updown.io die Prüfung **pausieren** (sonst Alarm).
2. Im netcup-Panel: Konsole öffnen und prüfen, dass du dort hineinkommst. **Anhalten**, wenn nicht.
3. Im netcup-Panel: alle Schnappschüsse des Servers löschen.
4. Im netcup-Panel: Betriebssystem neu installieren, dasselbe Abbild wie beim ersten Mal (Debian mit Docker). Neues root-Passwort in KeePassXC.
5. Am eigenen Rechner den alten Fingerabdruck vergessen: `ssh-keygen -R <ip>`.
   **Anhalten vor der ersten Anmeldung:** in der Panel-Konsole `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` aufrufen und den Fingerabdruck (`SHA256:…`) mit dem vergleichen, den das erste `ssh root@<ip>` anzeigt. Erst wenn beide gleich sind, `yes` und das root-Passwort eingeben; sonst abbrechen. Einfacher: im Panel bei der Neuinstallation gleich einen root-Schlüssel hinterlegen, dann kommt kein Passwort über die Leitung (den Fingerabdruck trotzdem vergleichen).
6. Bei OVH die beiden Nutzer des Test-Speichers löschen. Der Test-Speicher selbst bleibt, bis die Sperre abgelaufen ist (Abschnitt E).
7. Bei GitHub das alte Token `read:packages` widerrufen.

## D · Wechsel-Tag: aufbauen

Grundlage ist [entwicklung.md](../../entwicklung.md) „Einmalig auf einem neuen Server“, Schritte 1 bis 10, mit `flovu-prod` als Kurzname. Abweichungen und Haltepunkte:

| Schritt | Abweichung | Anhalten, bis … |
|---|---|---|
| 1 Schlüssel | neuer Schlüssel `flovu_prod_ed25519`; **kein `ssh-add`**; Eintrag in `.ssh/config` zusätzlich mit `IdentityAgent none`, `AddKeysToAgent no`, `ForwardAgent no` | `ssh-add -l` zeigt den neuen Schlüssel nicht |
| 2 Nutzer | `useradd -u 1001 -m -s /bin/bash -G sudo,docker flovu` | `ssh -t flovu-prod "id flovu && sudo -v && docker ps"` zeigt `uid=1001` und fragt nach der Passphrase |
| 3 root aussperren | — | `ssh flovu-prod whoami` geht und `ssh root@<ip>` wird abgewiesen, **aus einem zweiten Fenster** |
| 4 Host | Rechnername `flovu-prod` | `HOST-FERTIG` |
| 6 Firewall | `ufw limit 22/tcp` statt `ufw allow 22/tcp`. Die Bremse sperrt kurz, wenn mehr als etwa sechs Anmeldungen in 30 Sekunden kommen — zwischen den Befehlen warten. Nach einer Abweisung volle 30 Sekunden warten, nicht sofort wiederholen (jeder Versuch verlängert die Sperre); Ausweg ist die Panel-Konsole | `ufw status verbose` zeigt 22 `LIMIT`, 80, 443, je für IPv4 und IPv6 |
| 7 ghcr | neues Token | Anmeldung meldet Erfolg |
| 8 age | **neues** Schlüsselpaar, eigener KeePassXC-Eintrag | Anhang liegt im Tresor, Datei in `%TEMP%` gelöscht |
| 9 Vorbereitung | Rechnername `<adresse>`, neuer öffentlicher age-Schlüssel | `VORBEREITUNG-FERTIG` |
| 10 Platte | Adresse von `platte-prod` | Prüfung bei Healthchecks.io ist grün |

Danach:

1. **OVH:** zwei neue Nutzer (Anlegen, Lesen), je die Richtlinie aus `deploy/server/backup/` importieren, Ablaufregel über den ganzen Speicher. Lese-Zugang nur in KeePassXC. Die Gegenprobe der beiden Zugänge folgt nach dem Ausliefern (Schritt 4); vorher fehlen dem Befehl Aufstellung und Speicherort.
2. **`backup.env` und `app.env`:** S3-Werte (Speicher `flovu-backup-prod`), Anlegen-Zugang, `FLOVU_BACKUP_STORAGE=s3`, Ping-Adressen von `sicherung-prod`, `register-prod`, `fehler-prod` (mit und ohne `/fail`). Weg: das Hilfsskript `deploy/server/host/set-secret.sh` (setzt einen Wert aus stdin, zeigt ihn nie an), Aufruf und Namen in [entwicklung.md](../../entwicklung.md) „Einmalig auf einem neuen Server“, Schritt 11. Vorher auf den Server kopieren.
3. **DNS:** A und AAAA für `<adresse>` auf den Server; CAA bleibt. **Anhalten**, bis `Resolve-DnsName <adresse>` beide Adressen zeigt — sonst scheitert das Zertifikat.
4. **Ausliefern** und **von außen prüfen** nach „Ausliefern und zurückrollen“, Schritte 1 bis 4 und 6, einschließlich Neustart des Servers.
   **Anhalten für die Gegenprobe der OVH-Zugänge:** zweimal der Befehl aus [entwicklung.md](../../entwicklung.md) „Zugang hereinreichen“ (`… fetch --latest`, zwei Schritte über `$v`) mit `flovu-prod`. Mit dem **Anlegen-Zugang** muss er mit `fetch_failed` und `denied` scheitern (der Zugang darf nicht auflisten). Mit dem **Lese-Zugang** muss das Auflisten gelingen: `none_available`, solange noch keine Sicherung bei OVH liegt, sonst `exists` mit dem Namen (die Sicherung liegt schon im Ordner des Servers, es wird nichts überschrieben). Ein vollständiges Holen (`fetch_succeeded`) belegt erst die Übung in [betrieb-ernstfall.md](../../betrieb-ernstfall.md). Jedes andere Ergebnis, vor allem ein Erfolg mit dem Anlegen-Zugang: nicht weiter, Jarvis Bescheid sagen.
5. **Anhalten vor dem ersten echten Restaurant**, bis alles stimmt: eine Sicherung liegt im neuen Speicher; alle vier Prüfungen bei Healthchecks.io sind grün; die Probe-Meldung an den Wächter kam an; updown.io prüft `https://<adresse>/api/health`; die Voraussetzungen aus AP-159 liegen vor.

**Ab dem ersten echten Datensatz nie mehr:** `docker compose down -v`, `docker volume rm`, `docker system prune --volumes`.

## E · Danach aufräumen

- DNS-Einträge der Test-Adresse entfernen; alte Prüfungen bei Healthchecks.io löschen.
- Am eigenen Rechner: `ssh-add -D`, Eintrag `Host flovu-test` und den Test-Schlüssel löschen.
- Kalender, 15 Tage später: Test-Speicher bei OVH leeren und löschen, danach den Test-age-Schlüssel und die TEST-Einträge im Tresor.
- Tablet und Drucker: Daten der Test-Adresse löschen, neu koppeln (AP-159).

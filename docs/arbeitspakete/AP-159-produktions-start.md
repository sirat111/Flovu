# AP-159 · Produktions-Server und Pilot-Restaurant

- **Status:** in Arbeit
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.9398 — Notwendigkeit: letzter Schritt bis zum ersten echten Bon beim Piloten
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-21 · **Fertig am:** —

## Ziel

> Als Betreiber will ich das Pilot-Restaurant auf dem Produktions-Server einrichten und mit Tablet und Drucker verbinden, damit der Pilot die erste echte Bestellung aufnehmen kann.

Der Produktions-Server wird nach der Anleitung aus AP-152 aufgesetzt, mit eigenen Geheimnissen. Dann: ausliefern, Restaurant anlegen und Karte importieren, Tablet koppeln, Drucker auf die Server-Adresse einstellen, Probebestellung bis zum Bon.

## Einordnung

- **Berührt:** Regel 6 · getrennte Schlüssel je Umgebung (`rules/security.md`) · [OFFEN] Q10, Q45 (Löschweg vor echten Kundendaten), Q63 (App-Aktualisierung am Pilot-Tablet bestätigen), Q8 (Druck ohne Internet)
- **Business Brain:** Piloten-Seite; nach außen „der Pilot“
- **Nicht Teil dieses Pakets:** Telefon-KI; Schulung des Personals

## Abnahmekriterien

- [ ] Voraussetzungen erfüllt: AP-152 bis AP-158 (ohne die Ernstfall-Übung auf eigenem Server, ADR 0059 Nachtrag 2026-11-19), [AP-129](AP-129-cloudprnt-route.md), [AP-120](AP-120-onboard-befehl.md), [AP-088](AP-088-loeschweg-betroffenenrechte.md), [AP-089](AP-089-fehler-sichtbarkeit.md) fertig; AVV, Verarbeitungsverzeichnis, DSFA und die Prüfung durch Anwalt und Steuerberaterin liegen vor; für Healthchecks.io ein AVV oder die Bestätigung des Anwalts, dass ohne Personendaten keiner nötig ist (AP-158, Q90)
- [x] Produktions-Geheimnisse sind neu erzeugt und kommen auf dem Testserver nicht vor
- [x] Das Pilot-Restaurant ist über den Einrichtungs-Befehl angelegt, ohne Handeinträge in der Datenbank
- [ ] Probebestellung am Pilot-Tablet endet als gedruckter Bon; danach als Test markiert oder storniert
- [x] Sicherung und Wächter laufen auf dem Produktions-Server und haben je einmal gemeldet
- [ ] Gerätedurchgang am Tablet mit Drucker ist abgehakt; Prüfliste für den ersten Abend liegt vor
- [ ] Pilot über den Betreiber-Container angelegt, nicht per Tunnel; Agenten ohne Zugang zur Produktion; Anlage „technische und organisatorische Maßnahmen“ zum AVV liegt vor; Löschregister aktiv (ADR 0059)
- [ ] Betriebssystem im Hoster-Panel neu installiert, alte Schnappschüsse gelöscht; Server nach `docs/entwicklung.md` „Einmalig auf einem neuen Server“ aufgesetzt, mit neuem Schlüssel und neuen Passwörtern; `id flovu` zeigt eine andere uid als 1000 (sonst dieselbe wie der Nutzer in den Containern); `ufw status` zeigt `22/tcp LIMIT` für IPv4 und IPv6
- [ ] Der Produktions-Schlüssel liegt nicht im ssh-agent: `ssh-add -l` zeigt ihn nicht, der Eintrag in `.ssh/config` trägt `IdentityAgent none` und `IdentitiesOnly yes`; der Test-Schlüssel wird vom Server abgewiesen
- [ ] Eigener OVH-Speicher für die Produktion (Versionen, Sperre, Ablaufregel) mit zwei neuen Zugängen und neuem age-Schlüsselpaar; Richtlinien und Prüfregel im Repo nennen seinen Namen; die Zugänge des Test-Speichers sind gelöscht, der Test-Speicher nach Ablauf der Sperre
- [ ] Vier neue Prüfungen bei Healthchecks.io (Sicherung, Fehler, Platte, Löschregister) mit neuen Melde-Adressen, die alten gelöscht; updown.io prüft die Produktions-Adresse; der DNS-Eintrag der Test-Adresse ist entfernt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Ablauf, Prüfliste |
| 2 | `security-reviewer`, `compliance-guard` | Freigabe-Prüfung vor dem Start |
| 3 | `e2e-runner` | Durchstich gegen den Produktions-Server mit Testdaten |

## Braucht von Sirat

- Ansage für Server, Deployment und Einrichtung; Termin im Restaurant; Bestätigung der Rechtsseite.
- Entschieden am 2026-11-20: kein zweiter Server; der Testserver wird neu installiert und als Produktions-Server neu aufgesetzt (ADR 0059, Nachtrag 2026-11-20). „Nur umbenennen“ und „umwidmen ohne Neuinstallation“ sind geprüft und verworfen. Vorher läuft die Vorführung von [AP-185](AP-185-kunden-ordner-auf-dem-server.md) noch auf dem Testserver; danach gibt es keinen Probe-Ort mehr. Reihenfolge der Handgriffe: [betrieb-wechsel-produktion.md](../archiv/betrieb-vor-start/betrieb-wechsel-produktion.md).
- Produktions-Adresse: `app.flovu.de` (Sirat 2026-11-20). Offen: eigenes Windows-Konto für den Betrieb, in dem kein Agent läuft, ja oder nein.
- Rechtsseite (AVV, DSFA, Anwalt) liegt vor — von Sirat bestätigt am 2026-11-21; Unterlagen nicht im Repo, von Jarvis nicht eingesehen.
- Laufzettel für den Tag: [betrieb-live-tag.md](../betrieb-live-tag.md). Start ohne [AP-165](AP-165-nach-dem-rueckspielen.md) (Sirat 2026-11-21, Abkürzung gegenüber ADR 0062; Risiko steht dort).
- Bewusst ohne die Warnung „Bon nicht gedruckt“ (Sirat 2026-11-20): Ein Druckerausfall fällt am Tablet nicht auf; gehört in die Prüfliste für den ersten Abend.

## Ergebnis

**Stand 2026-12-30:** Offen sind die Kriterien oben. Die meisten liegen bei Sirat (Restaurant, Server, Konten); die Prüfliste für den ersten Abend und die Anlage zum AVV kann Jarvis vorbereiten. Im Repo ist seit dem 2026-11-21 nichts davon als erledigt festgehalten. AP-158 ist blockiert. Zu klären: Arbeitet der Pilot schon mit Tablet und Drucker, und kam der erste Bon?

**Stand 2026-11-21 (läuft, Abnahme offen):** Der frühere Testserver ist neu installiert und läuft als Produktion unter `app.flovu.de` (Stand `61f22fb9`, 50 Migrationen). Das Pilot-Restaurant ist über den Betreiber-Container eingerichtet (Karte, Lieferzonen, Öffnungszeiten, Straßenliste), der Inhaber ist eingeladen und angemeldet.

- **Geprüft:** von außen Lebenszeichen über IPv4, Zertifikat von Let's Encrypt, Umleitung, Kopfzeilen, nur Ports 22, 80, 443; Neustart des Servers; erste Sicherung bei OVH; Gegenprobe beider OVH-Zugänge; Probe-Meldung an den Wächter.
- **Von Sirat gemeldet, von Jarvis nicht gesehen:** Schlüssel ohne ssh-agent, uid 1001, Firewall mit `LIMIT`, root ausgesperrt, Test-Zugänge bei OVH gelöscht.
- **Offen:** Drucker, Tablet, Probebestellung bis zum Bon und Löschprobe im Restaurant; Lebenszeichen über IPv6 von außen; updown.io auf die neue Adresse; alte Prüfungen und Test-Speicher aufräumen; Prüfliste für den ersten Abend; Anlage „technische und organisatorische Maßnahmen“.
- **Anders als geplant:** Das Hoster-Abbild ist „Minimal“, Docker, Firewall und Updates kamen von Hand dazu (Laufzettel 3b). Geheime Werte gingen nicht über `keepassxc-cli` und die PowerShell-Leitung, sondern unsichtbar in einer angemeldeten Sitzung. Lieferzonen und Öffnungszeiten lagen im falschen Format vor und wurden umgeschrieben: PLZ ungeprüft, keine Lieferzeit, „Mindestwert ohne Getränke“ und Feiertagszeiten nicht übernommen.
- **Rest:** [betrieb-ernstfall.md](../betrieb-ernstfall.md) nennt noch Namen und Tresor-Einträge des Testservers und den Weg über `keepassxc-cli`; für die Produktion ungeprobt.

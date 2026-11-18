# AP-156 · Deploy-Befehl und erstes Deployment auf dem Testserver

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Sirat 2026-11-16
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 2.9395 — Notwendigkeit: ohne festen Ablauf ist jedes Update Handarbeit mit Fehlergefahr
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-17 · **Fertig am:** 2026-11-17

## Ziel

> Als Betreiber will ich eine neue Fassung mit einem Befehl ausliefern und mit einem Befehl zurücknehmen, damit ein Update außerhalb der Öffnungszeit in Minuten erledigt ist.

Der Befehl führt der Reihe nach aus: sichern, Datenbank umbauen, neue Fassung starten, Lebenszeichen prüfen. Schlägt ein Schritt fehl, bleibt die alte Fassung in Betrieb oder wird wieder gestartet. Eine kurze Unterbrechung ist im Piloten in Ordnung.

**Vorführung:** Sirat sieht ein Deployment auf dem Testserver, bedient die App am Tablet und sieht das Zurückrollen.

## Einordnung

- **Berührt:** [STACK] Auslieferung (Coolify, Kamal oder eigener Befehl — Entscheidung aus AP-149) · Regel 7 (Umbauten ändern nie bestehende Ereignisse) · [ADR 0056](../decisions/0056-ereignis-weg-zu-modulen.md) (kurze Überlappung zweier Prozesse ist abgesichert) · AP-093 (Tablets übernehmen neue Fassungen)
- **Business Brain:** nichts
- **Mitzunehmen aus AP-153:** Betreiber-Image schlanker machen (nur Laufzeit-Pakete plus Umbau-Werkzeug), bevor es den Umbau-Zugang bekommt; Prüfsumme im Feld `packageManager`; entscheiden, ob ein erneuter Lauf desselben Commits den Tag überschreiben darf
- **Mitzunehmen aus AP-154:** ACME-Zertifikat, `Host()`-Regeln und `sniStrict` mit der Domain, Ports ohne Docker-`userland-proxy`; Startwerte der Bremsen am Testserver beobachten (429 zeigt die Tablet-App nur als allgemeinen Fehler)
- **Mitzunehmen aus AP-089:** Startwerte des Meldewegs (Bündel-Fenster, Deckel, Drossel) am Testserver nachstellen
- **Mitzunehmen aus AP-155:** Prüfung von außen, Neustart des Servers, Geheimnis-Dateien auf dem Server, Host-Dateien (Protokoll-Verfall) einspielen
- **Nicht Teil dieses Pakets:** unterbrechungsfreier Wechsel; automatisches Ausliefern bei jedem Merge

## Abnahmekriterien

- [x] Ein Deployment läuft ohne Handgriffe auf dem Server durch — auf dem Wegwerf-„Server“ geprüft (`pnpm check:deploy`: erstes Deployment auf leerer Datenbank, Update, Rückfall, Zurückrollen); auf dem Testserver erstes Deployment geprüft 2026-11-17 (Fassung e747b36; Tablet: Anmelden und Bestellung; Neustart des Servers, alle Container wieder da), damals noch mit `/usr/sbin` vorn im Suchpfad, weil die Swap-Prüfung `swapon` nicht fand (behoben: liest `/proc/swaps`); zweite Fassung d423e69 mit echter Sicherung (ohne Suchpfad-Vorspann), Zurückrollen und erneutes Ausliefern auf dem Testserver geprüft 2026-11-17
- [x] Vor dem Umbau der Datenbank liegt eine frische, geprüfte Sicherung — geprüft: Umbau nur nach Erfolgs-Ereignis der Sicherung, beim ersten Deployment „Datenbank noch ohne Umbau“
- [x] Antwortet die neue Fassung nicht auf `/api/health`, endet der Befehl mit Fehler und die alte Fassung läuft — geprüft (kaputte Fassung C scheitert, B läuft weiter)
- [x] Zurückrollen auf die vorige Fassung ist geübt und beschrieben, samt der Grenze bei umgebauter Datenbank — geprüft auf dem Wegwerf-„Server“, beschrieben in `docs/entwicklung.md`; Warnung bei umgebauter oder unbekannter Datenbank (Unit-Tests)
- [x] Der Ablauf steht in `docs/entwicklung.md`; keine Geheimnisse in Ausgabe oder Protokoll — geprüft (Ausgaben und Zustandsdateien ohne Werte, Unit- und Integrationslauf)
- [x] Ausgeliefert wird nach Digest; „zurück“ startet nur die vorige Fassung, die Datenbank wird nie automatisch zurückgespielt; der Umbau-Zugang lebt nur im Umbau-Schritt (ADR 0059) — geprüft
- [x] Der Befehl prüft vor dem Start die Umgebung, aus der Compose liest (Umgebungsdatei und Shell), mit der Sperrliste aus `tools/legacy-env` auf alte Namen `FLUVO_…` und bricht mit den Namen ab (ADR 0063). Grund: Türsteher-Werte wie `FLOVU_HSTS_SECONDS` und die öffentlichen Ports liest nur Compose und Traefik. Dort greift keine Startsperre, ein alter Name fiele still auf die Vorgabe (HSTS 1 Tag) zurück (AP-170) — geprüft (Sperrliste `deploy/server/legacy-env-names.txt`, gleich gehalten per Test)
- [x] Test und Produktion liegen unter derselben Domain (Testserver `test.flovu.de`, Produktion später z. B. `app.flovu.de`; Sirat 2026-11-17), für den Browser also dieselbe Site: Der Rechnername ist eine Einstellung (`FLOVU_PUBLIC_HOST`), nirgends fest eingetragen; das Programm nimmt nur Anfragen an genau diesen Namen an; das Sitzungs-Cookie ist host-only (`__Host-`-Präfix, kein `Domain`); ein Origin von der Nachbar-Adresse wird abgewiesen — je per Test belegt — geprüft (Tests zu Rechnername, 421, Cookie `__Host-fluvo_session`, Nachbar-Origin, Türsteher-Bindung)
- [x] Prüfung von außen durch den echten Türsteher (aus AP-154, ADR 0061): echte Absender-Adresse für IPv4 und IPv6, echtes Zertifikat, Umleitung und Ablehnung auf Port 80, keine Absender-Adresse in den Protokollen auf dem Server — von außen über IPv4 und IPv6 geprüft 2026-11-17; Protokolle von Türsteher, Programm und Sicherung ohne Absender-Adressen (Zählskript, laut Sirat 0)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Umsetzung | Befehl, erstes Deployment |
| 3 | `code-reviewer`, `silent-failure-hunter`, `security-reviewer` | Prüfen |
| 4 | `e2e-runner` | Abläufe gegen den Testserver |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-16 (Q32 Weg A mit sieben Auflagen, Q66 Weg A mit 5 s Sperrfrist, Protokoll-Frist 14 Tage als Startwert, Startprüfung der Migrationen in AP-155, Deploy als Bash-Skript)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Deploy/Rollback (52, Skript fehlt), Sperrliste, schlankes ops-Image, packageManager, Domain (Rechnername, fremder Host, Cookie `__Host-`, Domain-Bindung)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch code-reviewer, security-reviewer, silent-failure-hunter (zweimal), tenant-isolation-guard (ohne Vorwissen), Blocker: keine; daraus: Sicherung zählt nur mit Erfolgs-Ereignis, Umbau-Zähler nie still 0, erste Sicherung auf leerer Datenbank
- [x] 5 · Verifizieren — `pnpm check`, `check:deploy`, `check:server`, CI grün (#193, #196)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-17 (Probelauf lokal, dann echter Testserver: Deployment, Tablet, Zurückrollen)

## Braucht von Sirat

- Erledigt 2026-11-17: Vorführung auf `test.flovu.de`.

## Ergebnis

- Deploy-Befehl `deploy/server/deploy.sh` und `rollback.sh` (Bash, nur Docker auf dem Server): Vorprüfung (Sperre, Release-Datei, alte Namen, Swap) → Images nach Digest → Sicherung (`backup once`, nur mit Erfolgs-Ereignis) → Umbau (5 s Sperrfrist, Zahl im `deploy.log`) → Start → Lebenszeichen durch den Türsteher → bei Fehler vorige Fassung; Datenbank nie zurück. Integrationslauf `pnpm check:deploy`, Ablauf in `docs/entwicklung.md`, Form in ADR 0064 (Nachtrag 2026-11-17).
- Domain (Sirat 2026-11-17, Test unter `test.flovu.de`): Rechnername `FLOVU_PUBLIC_HOST` an Programm (fremder Name → 421) und Türsteher (Host-Regeln, `sniStrict`, TLS ≥ 1.2); Cookie `__Host-fluvo_session` — alle Geräte melden sich nach dem Update einmal neu an, ein altes Cookie führt zur Anmeldung statt zu einem Fehler (vorher 500).
- Mitgenommen: ops-Image ohne Entwicklungswerkzeuge, `packageManager` mit Prüfsumme, Sicherung meldet auf einer Datenbank ohne Umbau „nichts zu sichern“.
- Testserver (2026-11-17): erstes Deployment, Tablet, Prüfung von außen über IPv4/IPv6 und Neustart bestanden. Nachgezogen: Swap-Prüfung ohne `sbin` im Suchpfad, Vorbereitungs-Skript `deploy/server/host/prepare-server.sh`, Server-Schritte in `docs/entwicklung.md`.
- Testserver (2026-11-17, später): zweite Fassung mit echter Sicherung, Zurückrollen, erneut ausgeliefert; läuft auf d423e69.
- Offen, nicht dieses Paket: Frage aus AP-153, ob ein erneuter CI-Lauf denselben Tag überschreiben darf (Empfehlung: nein).

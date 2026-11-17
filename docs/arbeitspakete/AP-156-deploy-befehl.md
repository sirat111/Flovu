# AP-156 · Deploy-Befehl und erstes Deployment auf dem Testserver

- **Status:** freigegeben
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Sirat 2026-11-16
- **Phase:** 1 · Planen
- **Rang:** 2.9395 — Notwendigkeit: ohne festen Ablauf ist jedes Update Handarbeit mit Fehlergefahr
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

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

- [ ] Ein Deployment läuft ohne Handgriffe auf dem Server durch
- [ ] Vor dem Umbau der Datenbank liegt eine frische, geprüfte Sicherung
- [ ] Antwortet die neue Fassung nicht auf `/api/health`, endet der Befehl mit Fehler und die alte Fassung läuft
- [ ] Zurückrollen auf die vorige Fassung ist geübt und beschrieben, samt der Grenze bei umgebauter Datenbank
- [ ] Der Ablauf steht in `docs/entwicklung.md`; keine Geheimnisse in Ausgabe oder Protokoll
- [ ] Ausgeliefert wird nach Digest; „zurück“ startet nur die vorige Fassung, die Datenbank wird nie automatisch zurückgespielt; der Umbau-Zugang lebt nur im Umbau-Schritt (ADR 0059)
- [ ] Der Befehl prüft vor dem Start die Umgebung, aus der Compose liest (Umgebungsdatei und Shell), mit der Sperrliste aus `tools/legacy-env` auf alte Namen `FLUVO_…` und bricht mit den Namen ab (ADR 0063). Grund: Türsteher-Werte wie `FLOVU_HSTS_SECONDS` und die öffentlichen Ports liest nur Compose und Traefik. Dort greift keine Startsperre, ein alter Name fiele still auf die Vorgabe (HSTS 1 Tag) zurück (AP-170)
- [ ] Prüfung von außen durch den echten Türsteher (aus AP-154, ADR 0061): echte Absender-Adresse für IPv4 und IPv6, echtes Zertifikat, Umleitung und Ablehnung auf Port 80, keine Absender-Adresse in den Protokollen auf dem Server

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Umsetzung | Befehl, erstes Deployment |
| 3 | `code-reviewer`, `silent-failure-hunter`, `security-reviewer` | Prüfen |
| 4 | `e2e-runner` | Abläufe gegen den Testserver |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-16 (Q32 Weg A mit sieben Auflagen, Q66 Weg A mit 5 s Sperrfrist, Protokoll-Frist 14 Tage als Startwert, Startprüfung der Migrationen in AP-155, Deploy als Bash-Skript)
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage liegt vor (2026-11-16). Wartet auf AP-170 (Umbenennung der Umgebungsvariablen), dann Start; Ansage für das erste Deployment (externer Server wird berührt) und Domain stehen aus.

## Ergebnis

—

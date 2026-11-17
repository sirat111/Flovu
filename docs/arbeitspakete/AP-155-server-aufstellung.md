# AP-155 · Aufstellung für den Server und Datenbank im Betrieb

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Sirat 2026-11-16
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 2.9394 — Notwendigkeit: beschreibt, was auf dem Server läuft und wie es verbunden ist
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-16 · **Fertig am:** 2026-11-17

## Ziel

> Als Betreiber will ich eine einzige Beschreibung dessen, was auf dem Server läuft, damit Test- und Produktions-Server gleich aufgebaut sind und nach einem Absturz von selbst wieder starten.

Drei Container: Proxy, fluvo-Programm, Datenbank. Nur der Proxy ist von außen erreichbar. Die Datenbank bekommt die zwei Zugänge (Betrieb, Umbauten) wie lokal.

**Vorführung:** Sirat sieht auf dem Testserver alle drei Container laufen; nach einem erzwungenen Neustart des Servers sind sie ohne Zutun wieder da.

## Einordnung

- **Berührt:** Regel 1 · Regel 6 (Laufzeitrolle `fluvo_app`, Umbauten nur mit der Migrator-Rolle) · [OFFEN] Q32 (Verschlüsselung zur Datenbank), Q66 (Umbauten sperren Schreibzugriffe) · Entscheidung aus AP-149 (Datenbank auf demselben Server oder verwaltet)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Deploy-Ablauf (AP-156), Sicherung (AP-157)

## Abnahmekriterien

- [x] Datenbank und fluvo-Programm sind von außen nicht erreichbar (von außen geprüft) — lokal geprüft (nur der Türsteher veröffentlicht Ports, `check:server` + `check:server-stack`); von außen auf dem Testserver geprüft 2026-11-17 (IPv4 nur 22/80/443, Docker leitet über IPv4 und IPv6 nur 80/443 weiter)
- [x] Das Programm läuft mit der Laufzeitrolle, nie mit Eigentümer- oder Migrator-Rolle — geprüft (Verbindungen im Integrationslauf; Umbau-Rolle nur aus Netz `migrate`)
- [x] Geheimnisse liegen nur in Dateien auf dem Server, mit engen Rechten, nicht im Repo — im Repo geprüft (nur Namen in `secrets.example`); auf dem Testserver frisch erzeugt, Rechte 600, nur `flovu` (2026-11-17)
- [x] Q32 ist entschieden und umgesetzt: TLS zur Datenbank oder begründeter Verzicht bei rein internem Netz, gegengelesen vom `security-reviewer` — geprüft (ADR 0064, sieben Auflagen umgesetzt)
- [x] Q66 hat einen festgelegten Weg (Wartungsfenster oder Index ohne Sperre) — geprüft (Wartungsfenster, Umbau-Läufer mit 5 s Sperrfrist, DB-Test)
- [x] Alle Container starten nach Absturz und Neustart des Servers von selbst — Absturz und Neustart des Docker-Dienstes geprüft (lokal bzw. CI); Neustart des Testservers geprüft 2026-11-17, alle Dienste von selbst wieder da
- [x] Zwei Netze, der Türsteher hängt nie im Datenbank-Netz; Geheimnisse je Container, das Programm kennt weder Superuser- noch Umbau-Zugang; Superuser nur im Datenbank-Container selbst (ADR 0059) — geprüft (sieben Netze, Anmeldungen aus falschem Netz abgewiesen)
- [x] Container ohne Root, mit geringsten Rechten und Speichergrenzen, ohne Zugriff auf Docker; die CI prüft, dass nur der Türsteher Ports öffnet; Docker-Protokolle begrenzt — geprüft (`check:server`, Workflow `server.yml`)
- [x] Betreiber-Befehle laufen im kurzlebigen Container auf dem Server (Code-Änderung an der Schranke der Betreiber-Skripte, mit Tests); Betreiber-Schlüssel in Produktion ungesetzt — geprüft (Umbau im ops-Container im Integrationslauf; Programm ohne Betreiber-Schlüssel)
- [x] Protokolle des Programm-Containers verfallen zusätzlich nach Zeit (Frist nach Q10, Einstellung); Docker begrenzt sie sonst nur nach Größe (ADR 0060 Abschnitt 7) — Host-Dateien (journald, 14 Tage) gebaut und statisch geprüft; auf dem Testserver eingespielt 2026-11-17 (`setup-host.sh`)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Q32, Q66 vorbereiten |
| 2 | Umsetzung | Aufstellung, Rollen-Einrichtung |
| 3 | `database-reviewer`, `security-reviewer`, `tenant-isolation-guard` | Prüfen |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-16 (Q32 Weg A mit sieben Auflagen, Q66 Weg A mit 5 s Sperrfrist, Protokoll-Frist 14 Tage als Startwert, Startprüfung der Migrationen in AP-155, Deploy als Bash-Skript)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Prüfer der Aufstellung (289 rot, Prüfer fehlt), TLS, Betreiber-Schranke, Umbau-Läufer, Startprüfung (78 Unit + 8 DB rot, Funktionen fehlen)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch code-reviewer (zweimal), database-reviewer, tenant-isolation-guard, security-reviewer, silent-failure-hunter, compliance-guard (ohne Vorwissen), Blocker: keine; daraus eigenes Netz `migrate` für die Umbau-Rolle, Swap und Firewall in der Anleitung
- [x] 5 · Verifizieren — `/verify`: `check:throwaway` grün (10.091 Unit, 3.628 DB), `check:server`, `check:server-stack` (11 Punkte), `check:proxy` grün, `pnpm audit --prod` ohne Befund
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-11-17 bestätigt, dass die echte Aufstellung auf dem Testserver die Vorführung mit `pnpm server:serve` ersetzt; Plan-Schritt 8 als #187

## Braucht von Sirat

- Erledigt: Code-Ansage, Q32 und Q66 (2026-11-16).
- Erledigt 2026-11-17: Vorführung durch die echte Aufstellung auf dem Testserver.

## Ergebnis

- Aufstellung `deploy/server/` (sieben Netze, Härtung, `pg_hba`, Host-Dateien) mit Prüfer `pnpm check:server` und Integrationslauf `pnpm check:server-stack` / `pnpm server:serve`; Einrichtung in `docs/entwicklung.md`, Entscheidungen in [ADR 0064](../decisions/0064-server-aufstellung-und-deploy-befehl.md).
- Code: TLS-Einstellung an allen DB-Zugängen (Standard aus), Startprüfung der Migrationen (Migration 0040), Umbau-Läufer `apps/api/ops/migrate.ts`, Betreiber-Schranke `FLUVO_OPS_CONTEXT` (Nachtrag ADR 0026).
- Offen: Prüfung von außen, Neustart des Servers und Geheimnisse auf dem Server mit dem ersten Deployment (AP-156). Neustart des Docker-Dienstes und Absender von außerhalb von Docker (IPv4/IPv6) sind in der CI grün.
- Plan-Schritt 8 (CI baut, prüft und lädt das Sicherungs-Image nach Digest hoch) fehlte im ersten Pull Request und kommt mit einem eigenen nach.
- Folgepunkte aus der Prüfung (Sicherung, nicht dieses Paket): Plausibilität des Abzugs (leere Datenbank gälte als Erfolg), leere Fehler-Zuhörer an `stdin` in `apps/backup/src/pipeline.ts`.
- **Stand 2026-11-16:** Gemergt als #183 vor der Vorführung und vor Plan-Schritt 8 (Sicherungs-Image in der CI bauen); Schritt 8 kommt als eigener Pull Request. Status bleibt `in Arbeit`, bis Sirat die Vorführung bestätigt hat und Schritt 8 auf `main` liegt.

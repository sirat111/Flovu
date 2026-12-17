# AP-209 · Betreiber-Bereich S2c: eigene Adresse auf dem Server

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-09 · **Zuletzt geändert:** 2026-12-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat rückwirkend freigegeben am 2026-12-11
- **Phase:** Sichern
- **Rang:** 5.55 — Notwendigkeit: ohne diesen Schritt läuft der Bereich nur lokal
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-11 · **Fertig am:** 2026-12-16

## Ziel

> Als Betreiber will ich den Bereich unter einer eigenen Adresse mit gültigem Zertifikat erreichen, damit er vom Weg der Restaurants getrennt ist.

Danach ist der Betreiber-Bereich auf dem Server unter seiner eigenen Adresse erreichbar, und das Programm hat dort den Betreiber-Zugang zur Datenbank.

**Vorführung:** Sirat öffnet die Betreiber-Adresse im Browser, meldet sich mit einem auf dem Server angelegten Konto an. Unter der Restaurant-Adresse gibt es keine Betreiber-Routen.

## Einordnung

- **Berührt:** [FEST] Regel 8 · [STACK] ADR 0069, ADR 0071 (Nachtrag 2026-12-11: Notweg als Einstellung), ADR 0060 (neue Fehlerart), ADR 0062 (Rollen auf dem Server) · [OFFEN] nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Kundenliste und Vertrag; Zugang für den Wartungs-Container (bleibt verboten)

## Abnahmekriterien

- [x] Das Programm-Image enthält die Betreiber-App und die Konto-Befehle — auf dem Server belegt: Konto-Befehl lief im Programm-Container, die Betreiber-Seite wird ausgeliefert (2026-12-16)
- [x] Der Türsteher leitet nur den Betreiber-Rechnernamen an die Betreiber-Routen; Zertifikat für diesen Namen ist gültig — von außen geprüft am 2026-12-16: `/api/operator` unter der Restaurant-Adresse 403 in beiden Schreibweisen, Betreiber-Adresse 200 mit Let's-Encrypt-Zertifikat, `http` leitet um
- [x] Der Server-Check erlaubt den Betreiber-Zugang nur für das Programm; für Wartung und Sicherung bleibt er verboten, ebenso der Schlüssel für den zweiten Faktor; ein Gegenbeispiel macht die Prüfung rot — Test gegen die echte `compose.yml` in `pnpm test`, dazu `check:server`
- [x] Auf dem Server gemessen: Speicher des Programm-Containers bei gleichzeitigem Konto-Befehl und Anmeldung — Höchstwert 237 MiB von 512 MiB (Sirat, 2026-12-16)
- [x] Die Datenbank lässt die Betreiber-Rolle nur aus dem Netz des Programms zu — `pg_hba.conf` und `check:server`; Gegenprobe rot
- [x] Schrittfolge für das Einspielen steht in `docs/betrieb-betreiber-bereich.md`, verlinkt aus `docs/entwicklung.md`
- [x] Notweg bei Dauerangriff einmal ausprobiert und in `docs/betrieb-ernstfall.md` beschrieben: am Türsteher vorübergehend nur die eigene Adresse zulassen, danach wieder herausnehmen; ein Neustart gilt nicht als Notweg — beschrieben und am Testaufbau belegt; auf dem Server ausprobiert am 2026-12-16 (Sirat): fremder Anschluss abgewiesen, eigener erreichbar, danach wieder herausgenommen und fremder Anschluss wieder erreichbar
- [x] Auf dem Server geprüft: Konto anlegen, anmelden, abmelden; der gezeigte Schlüssel steht nicht im Container-Protokoll — von Sirat durchgeführt, Ergebnis wie erwartet (2026-12-16)
- [x] Die Annahme unter der Restaurant-Adresse läuft unverändert — von außen: Startseite und Lebenszeichen antworten; am Tablet angenommen (Sirat, 2026-12-16)
- [x] `pnpm check` grün; Stack-Prüfungen mit der echten Aufstellung gelaufen — `check:throwaway`, `check:server`, `check:proxy`, `check:server-stack`, `check:deploy`, `check:restore` grün (2026-12-12); `check:image` grün in der CI (2026-12-15)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` (kurz) | Aufstellung gegen ADR 0062 und 0071 gegenlesen |
| 2 | `tdd-guide` | Tests zuerst: Server-Check, Aufstellung |
| 3 | Umsetzung | Image, Türsteher, Aufstellung, Server-Check |
| 4 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Betriebs-Doku, Code-Übersicht |

## Schritte

1. Image: Konto-Befehle ins Programm-Image (`Dockerfile`, `image-check`).
2. Türsteher: eigener Rechnername mit Zertifikat und eigenem Bremstopf; `/api/operator` unter dem Restaurant-Namen endet am Türsteher (`proxy/dynamic/fluvo.yml`, `proxy-check`).
3. Aufstellung: `FLOVU_OPERATOR_HOST` Pflicht, Zugang und Schlüssel nur fürs Programm, `pg_hba.conf` nur Netz des Programms und Datenbank `fluvo` (`compose.yml`, `server-check`).
4. `deploy.sh`, `rollback.sh`, `prepare-server.sh`: Einstellungen und `pg_hba.conf` prüfen, bevor etwas geändert wird (`deploy-check`).
5. Startprobe des Betreiber-Zugangs zur Datenbank, protokolliert nur SQLSTATE (`db-probe.ts`).
6. Notweg als Einstellung `FLOVU_OPERATOR_ALLOW` in `server.env` mit Erlaubnisliste am Betreiber-Weg und `recreate-proxy.sh` (ADR 0071, Nachtrag).
7. Schrittfolge `docs/betrieb-betreiber-bereich.md`, Notweg in `docs/betrieb-ernstfall.md`; Einspielen und Proben auf dem Server durch Sirat.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-11 — rückwirkend freigegeben am 2026-12-11, Code lag bereits vor
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Rot nachträglich per Gegenprobe belegt (2026-12-11): `pg_hba.conf` auf `all` → `server-check.files` rot; Sperre ohne `(?i)` → `server-check.domain` rot; Betreiber-Weg ohne eigenen Bremstopf bzw. ohne `hsts` → `server-check.domain` rot; Startprobe mit Fehlertext bzw. werfend → `operator-db-probe` rot; Schlüssel des zweiten Faktors für `ops` → nur `check:server` rot, kein Vitest-Test (prüft die echte `compose.yml` nicht); je zurückgenommen und wieder grün
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen: am 2026-12-11 ohne Docker grün `typecheck`, `lint`, `check:traces`, `check:docs`, `check:architektur`, `depcruise`, `format:check`, `pnpm test` (Unit), `check:server`; `test:db` und Stack-Prüfungen nicht gelaufen; nach den Nachbesserungen aus Phase 4 je Punkt Test zuerst rot, dann grün (2026-12-11 und 2026-12-12)
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `architect` (Notweg gegen ADR 0071) (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung — `pnpm check` grün (2026-12-13); `security-reviewer` und `compliance-guard` ohne Blocker nach Nachbesserung; Abweichungen: `pnpm audit --prod` meldet 2 mittlere und 1 niedrige Lücke unter `@fastify/static` (schon auf main), `test:coverage` im Arbeitsordner nicht lauffähig, von Hand geprüft
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-16 (Anmelden unter der Betreiber-Adresse auf dem Server); `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Rechnername wählen (neutral, unter der eigenen Domain) und Eintrag beim Domain-Anbieter setzen — vor Phase 3
- Auf dem Server: Einstellungen des Betreiber-Zugangs eintragen, Schrittfolge ausführen — beim Einspielen
- Den Schlüssel für das Geheimnis des zweiten Faktors getrennt von der Datenbank-Sicherung aufbewahren
- Erst mergen, wenn Rechnername, DNS-Eintrag und Einstellungen auf dem Server gesetzt sind — nach dem Merge verlangt jede Auslieferung den eingerichteten Betreiber-Bereich (2026-12-11)

## Ergebnis

Stand 2026-12-16: eingecheckt am 2026-12-15, auf dem Produktions-Server eingerichtet und ausgeliefert am 2026-12-16; Startprobe „Betreiber-Zugang zur Datenbank: angenommen“. Notweg auf dem Server ausprobiert und wieder herausgenommen; die Annahme am Tablet läuft. Offen: IPv6 von außen, zweite Außen-Prüfung für die Betreiber-Adresse.

- **Gebaut über den ersten Stand hinaus:** Sperre von `/api/operator` mit fester Priorität; Startprobe meldet über den Meldeweg, `deploy.sh` endet dann mit „Fertig mit Warnung“; `prepare-server.sh` trägt den Rechnernamen vor dem Tausch ein und bricht bei fremden Dateien im Türsteher-Ordner ab; Notweg als Einstellung mit Mindest-Präfix (IPv4 ab /24, IPv6 ab /48), ohne IPv4 in IPv6-Schreibweise, mit Prüfung je Eintrag in der Türsteher-Datei; die Skripte gleichen den geprüften Wert mit dem ab, den Compose dem Türsteher gäbe; Auslieferung und Rückroll nennen am Ende den Stand der Liste.
- **Geänderte Anforderungen an Tests (für die Commit-Nachricht):** Rückroll verlangt Passwort und Schlüssel des Betreiber-Bereichs; „alle erlaubt“ gibt es nur über die fehlende Zeile; Rückroll warnt bei abweichendem Betreiber-Passwort, bricht aber bei schlechter Liste und fehlender `db.env` ab.
- **Geprüft:** `check:throwaway` grün; `check:server`, `check:proxy`, `check:server-stack`, `check:deploy`, `check:restore` grün; am echten Türsteher: ungültiger, leerer oder mit YAML-Zeichen versehener Wert schließt den Betreiber-Namen, fremde Adresse 403, Restaurants antworten immer; mit echtem Compose: eine Zeile, die Compose verschluckt, führt zum Abbruch.
- **Nicht geprüft:** `test:coverage`; ob die Meldung der Startprobe beim Wächter ankommt; auf dem Server: IPv6 von außen.
- **Offene Reste:** Lücken aus `pnpm audit` als eigenes Paket; Zweck „Zugangssperre“ für die Adresse in `server.env` im Verarbeitungsverzeichnis nachtragen; ein vertippter Eintrag könnte im Fehlerprotokoll des Türstehers stehen (nicht belegt); `server.yml` springt bei Änderungen unter `apps/api/src/operator` nicht an, und ob der Lauf für den Merge Pflicht ist, ist ungeklärt; `recreate-proxy.sh` schreibt keine Zeile in `deploy.log` und nennt bei jedem Abbruch den Rückweg des Notwegs; Anleitung zur IPv6-Adresse im Notweg ungenau; `deploy.sh` erkennt veraltete Türsteher-Wege nicht; die Startprobe kann nach einer Auslieferung ohne Neustart des Programms veraltet sein; Protokollzeile der Startprobe nur an Beispieldaten geprüft; `recreate-proxy.sh` beim Einchecken ausführbar machen; `docs/code-uebersicht.md` nachziehen.

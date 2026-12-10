# AP-209 · Betreiber-Bereich S2c: eigene Adresse auf dem Server

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-09 · **Zuletzt geändert:** 2026-12-09
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** Planen
- **Rang:** 5.55 — Notwendigkeit: ohne diesen Schritt läuft der Bereich nur lokal
- **Epic:** AP-205
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich den Bereich unter einer eigenen Adresse mit gültigem Zertifikat erreichen, damit er vom Weg der Restaurants getrennt ist.

Danach ist der Betreiber-Bereich auf dem Server unter seiner eigenen Adresse erreichbar, und das Programm hat dort den Betreiber-Zugang zur Datenbank.

**Vorführung:** Sirat öffnet die Betreiber-Adresse im Browser, meldet sich mit einem auf dem Server angelegten Konto an. Unter der Restaurant-Adresse gibt es keine Betreiber-Routen.

## Einordnung

- **Berührt:** [FEST] Regel 8 · [STACK] ADR 0069, ADR 0071 (Entwurf), ADR 0062 (Rollen auf dem Server) · [OFFEN] nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Kundenliste und Vertrag; Zugang für den Wartungs-Container (bleibt verboten)

## Abnahmekriterien

- [ ] Das Programm-Image enthält die Betreiber-App und die Konto-Befehle
- [ ] Der Türsteher leitet nur den Betreiber-Rechnernamen an die Betreiber-Routen; Zertifikat für diesen Namen ist gültig
- [ ] Der Server-Check erlaubt den Betreiber-Zugang nur für das Programm; für Wartung und Sicherung bleibt er verboten, ebenso der Schlüssel für den zweiten Faktor; ein Gegenbeispiel macht die Prüfung rot
- [ ] Auf dem Server gemessen: Speicher des Programm-Containers bei gleichzeitigem Konto-Befehl und Anmeldung
- [ ] Die Datenbank lässt die Betreiber-Rolle nur aus dem Netz des Programms zu
- [ ] Schrittfolge für das Einspielen steht in `docs/entwicklung.md`
- [ ] Notweg bei Dauerangriff einmal ausprobiert und in `docs/betrieb-ernstfall.md` beschrieben: am Türsteher vorübergehend nur die eigene Adresse zulassen, danach wieder herausnehmen; ein Neustart gilt nicht als Notweg
- [ ] Auf dem Server geprüft: Konto anlegen, anmelden, abmelden; der gezeigte Schlüssel steht nicht im Container-Protokoll
- [ ] Die Annahme unter der Restaurant-Adresse läuft unverändert
- [ ] `pnpm check` grün; Stack-Prüfungen mit der echten Aufstellung gelaufen

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` (kurz) | Aufstellung gegen ADR 0062 und 0071 gegenlesen |
| 2 | `tdd-guide` | Tests zuerst: Server-Check, Aufstellung |
| 3 | Umsetzung | Image, Türsteher, Aufstellung, Server-Check |
| 4 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Betriebs-Doku, Code-Übersicht |

## Schritte

1. Image um Betreiber-App und Befehle erweitern.
2. Türsteher: eigener Rechnername, Zertifikat.
3. Aufstellung: Einstellungen des Betreiber-Zugangs nur für das Programm; Datenbank-Zugangsregel.
4. Server-Check an die neue Lage anpassen.
5. Schrittfolge für Sirat schreiben; Einspielen und Probe auf dem Server.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Rechnername wählen (neutral, unter der eigenen Domain) und Eintrag beim Domain-Anbieter setzen — vor Phase 3
- Auf dem Server: Einstellungen des Betreiber-Zugangs eintragen, Schrittfolge ausführen — beim Einspielen
- Den Schlüssel für das Geheimnis des zweiten Faktors getrennt von der Datenbank-Sicherung aufbewahren

## Ergebnis

Offen.

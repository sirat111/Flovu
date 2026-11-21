# AP-186 · Auslieferung übersteht eine Netz-Änderung

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-21 · **Zuletzt geändert:** 2026-11-21
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.93977 — Risiko: nach einer Netz-Änderung weist die App jede Anfrage ab, bis jemand von Hand eingreift
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich eine Fassung ausliefern, die eine Netz-Einstellung ändert, damit der Server danach ohne Handgriff wieder erreichbar ist.

Am 2026-11-21 auf dem Testserver: Die neue `compose.yml` änderte das Netz zwischen Türsteher und App. Docker baute das Netz neu auf und schloss den Türsteher ohne seine feste Adresse wieder an. Die App erkannte ihn nicht mehr und wies jede Anfrage mit 403 ab. `deploy.sh` meldete erst die neue, dann die vorige Fassung als nicht gesund, obwohl beide liefen. Behoben von Hand mit `up -d --force-recreate proxy`.

Ein neu aufgesetzter Server ist nicht betroffen, jede spätere Netz-Änderung schon.

**Vorführung:** Auf dem Testserver eine Fassung mit geänderter Netz-Einstellung ausliefern; `deploy.sh` endet mit „Fertig“, der Türsteher steht auf seiner festen Adresse.

## Einordnung

- **Berührt:** [STACK] [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md) (Auslieferung), [ADR 0061](../decisions/0061-betrieb-hinter-dem-tuersteher.md) (Türsteher, feste Adresse)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** eine zweite Aufstellung für das Zurückrollen; Auslieferung ohne Unterbrechung

## Abnahmekriterien

- [ ] Nach einer Auslieferung mit geänderter Netz-Einstellung steht der Türsteher auf seiner festen Adresse, ohne Handgriff
- [ ] Steht er dort nicht, bricht `deploy.sh` mit einer Meldung ab, die genau das nennt, statt beide Fassungen als nicht gesund zu melden
- [ ] `pnpm check:server-stack` deckt den Fall ab (Netz ändern, ausliefern, Lebenszeichen)
- [ ] Die Anleitung für den Blick ins Protokoll nennt Zeiten mit Zeitzone
- [ ] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Weg wählen: Türsteher bei Netz-Änderung neu anlegen oder Adresse nach dem Start prüfen |
| 2 | `tdd-guide` | Fall im Stack-Test zuerst rot |
| 3 | `code-reviewer`, `silent-failure-hunter`, `security-reviewer` | Prüfen ohne Vorwissen |

## Schritte

Offen bis zur Planung.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage und Freigabe des Plans.

## Ergebnis

—

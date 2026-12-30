# AP-206 · Betreiber-Bereich S1: eigener Datenbank-Zugang

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-08 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-08
- **Phase:** Sichern
- **Rang:** 5.52 — Risiko: der Schutz der Gästedaten vor dem Betreiber-Bereich muss stehen, bevor irgendetwas darauf aufbaut
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** 2026-12-08

## Ziel

> Als Betreiber will ich, dass die Datenbank selbst verhindert, dass mein Bereich Gästedaten liest oder Restaurant-Daten schreibt, damit der Schutz nicht an der Sorgfalt im Code hängt.

Danach gibt es den Zugang `fluvo_operator`, die ersten zwei Betreiber-Tabellen (Konto, Protokoll) und einen einzigen Weg im Code, ihn zu benutzen.

**Vorführung:** Sirat sieht lokal: Mit dem Betreiber-Zugang wird eine Abfrage auf Bestellungen abgelehnt; mit dem Restaurant-Zugang eine Abfrage auf das Betreiber-Konto ebenso. Dazu die grünen Tests.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Ausnahme zugestimmt 2026-12-01 und 2026-12-08, ADR 0069), Regel 7 (Protokoll nur anfügen) · [STACK] ADR 0069, ADR 0062 (Muster der Sicherungs-Rolle)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Anmeldung, Oberfläche, Preisliste, Vertrag, Rechnungsdaten

## Abnahmekriterien

- [ ] Die Rolle `fluvo_operator` existiert in jeder Umgebung (lokal, Wegwerf-Datenbank, CI, Server) ohne Sonderrechte und ohne Mitgliedschaften — geprüft: Wegwerf-Datenbank und CI (`operator-access.db.test.ts`), Server am 2026-12-15 (AP-210); nicht belegt: Sirats lokale Datenbank (`pnpm db:operator-role`)
- [x] Test aus dem Datenbank-Katalog: `fluvo_operator` hat auf keine Restaurant-Tabelle irgendein Recht; neue Restaurant-Tabellen fallen automatisch unter den Test
- [x] Test: `fluvo_app` hat kein Recht auf Betreiber-Tabellen
- [x] Test: Das Betreiber-Protokoll lässt sich nicht ändern oder löschen
- [x] `withOperator` ist der einzige Zugang; eine Importregel lässt ihn nur im Betreiber-Code zu, ein Gegenbeispiel macht die Prüfung rot
- [x] Der Umbau-Läufer bricht bei fehlender oder unsicherer Rolle vor der ersten Migration ab, nichts angewandt; der Server-Check prüft nur die Verdrahtung in der Aufstellung (Rollen-Skript eingebunden, Probe ohne Anmeldung, kein Zugang bei `app` und `backup`)
- [x] `security.md` und Skill `fluvo-multi-tenant` tragen die Ausnahme
- [x] `pnpm check` grün — als `pnpm check:throwaway`, 2026-12-08

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` + Skill `fluvo-multi-tenant` | Katalog- und Rechte-Tests zuerst |
| 2 | Umsetzung | Rolle, Migration, Pool, Importregel |
| 3 | `code-reviewer`, `database-reviewer` | Prüfung ohne Vorwissen |
| 4 | `tenant-isolation-guard`, `security-reviewer` | Wächter |
| 5 | `doc-updater`, `code-erklaerer` | Regeln, Skill, Code-Übersicht |

## Schritte

1. Rolle in allen Umgebungen anlegen (Einrichtungs-Skript, CI, Wegwerf-Datenbank, Server-Check, Beispiel-Umgebungsdateien).
2. Migration: Tabellen `operator_accounts` und `operator_audit_log` ohne `tenant_id`, Rechte nur für `fluvo_operator`.
3. Eigener Verbindungs-Pool und `withOperator`, Importregel.
4. Regeln und Skill nachziehen.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner` liegt vor, **Sirat hat freigegeben** am 2026-12-08
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Rolle, Tabellen und `@fluvo/db/operator` fehlen (Lauf gegen Wegwerf-Datenbank, 2026-12-08)
- [x] 3 · Bauen — gezielte Tests grün (37 von 37); fünf Tests auf Sirats Entscheidung vom 2026-12-08 geschärft (Ablehnung ohne und mit Restaurant-Kontext); ganze Kette steht in Phase 5 aus
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer` (ohne Vorwissen, vier Runden), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (2026-12-08, nach dem Einarbeiten von `main` wiederholt) · `security-reviewer` ohne Blocker · `pnpm audit --prod`: drei Meldungen in einer Abhängigkeit der API (zwei mittel, eine niedrig), nicht aus diesem Paket — Sirats Entscheid offen
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-08; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Vor dem Einspielen auf den Server: Schrittfolge in [entwicklung.md](../entwicklung.md), „Vor dem Einspielen dieser Fassung auf einen bereits laufenden Server“ — Passwort nur in `db.env` nachtragen, Rolle anlegen, dann ausliefern
- Lokal `FLOVU_OPERATOR_PASSWORD` in die Umgebungsdatei eintragen, sonst startet `pnpm db:up` nicht; eine bestehende lokale Datenbank einmal mit `pnpm db:operator-role` nachziehen
- Zwei Zeilen `FLOVU_OPERATOR_USER=` und `FLOVU_OPERATOR_PASSWORD=` in `.env.example` eintragen (die Datei ist für Agenten gesperrt)

## Ergebnis

Rolle, zwei Betreiber-Tabellen (Migration 0055) und `withOperator` stehen; Sirat hat die Vorführung am 2026-12-08 bestätigt. Offen für Folge-Scheiben:

- S2: Handlungen im Protokoll als feste Liste statt Namensmuster; Spalte für das handelnde Konto; Einfüge-Rechte auf dem Konto je Spalte; eigener Typ für Betreiber-Transaktionen; Testort für Betreiber-Code außerhalb von `packages/db`
- Vor S3: Restaurant-Regeln der Datenbank ausdrücklich nur für `fluvo_app` gelten lassen (zweite Schicht neben den Rechten)
- Mit `architect`: Rollenprüfung auch nach dem Umbau; Befund zur Betreiber-Rolle in der Sicherungs-Probe
- Nicht gelaufen: CI-Workflows und Stack-Prüfungen mit echter Server-Aufstellung — belegt erst der Lauf im Pull Request

# AP-129 · Drucker holt Bons per CloudPRNT ab (Druck-Modul S6)

- **Status:** in Arbeit
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** Prüfen
- **Rang:** 2.936 — Notwendigkeit: letzter Schritt bis zum echten Bon
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Drucker will ich nur Aufträge meines Restaurants holen und bestätigen, damit der Bon im richtigen Laden aus dem Papier kommt.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [ ] Route für Abfrage, Abholen, Bestätigen hinter `PrintProvider`; Ausweis per HTTP Basic (am Gerät geprüft), Token nie in URL oder Log; Rate-Limit
- [ ] Bon wird beim Abholen gerendert, gedruckt zählt erst nach Bestätigung
- [ ] Zwei-Tenant-Test, Test-Drucker; Vorführung am echten Star TSP143IV
- [ ] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | security-reviewer, tenant-isolation-guard, silent-failure-hunter, compliance-guard, code-reviewer | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan `planner` 2026-11-12, Code freigegeben von Sirat ohne Ansage je Paket
- [ ] 2 · Testen zuerst — Tests geschrieben; rot belegt nur der Unit-Test des Adapters, die Datenbank-Tests liefen nie (`.env` fehlt im Worktree)
- [ ] 3 · Bauen — gebaut; Kette ohne Datenbank grün, Datenbank-Tests offen
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `compliance-guard` (ohne Vorwissen), drei Runden; Blocker: keine offen (zwei behoben), am Code gelesen, ohne Lauf der Datenbank-Tests
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Vorführung gesammelt mit dem ersten echten Bon (AP-129)

## Braucht von Sirat

- `.env` in den Worktree kopieren, sonst laufen weder Datenbank-Tests noch `pnpm check`.
- Vorführung am echten Star TSP143IV.
- Entscheidungen: zieht ein Storno einen offenen Druckauftrag zurück (AP-087 F5); Löschfrist für `print_jobs`; braucht das Stations-Exemplar Rufnummer und Adresse (zu Q20).

## Ergebnis

- Abweichung vom Zyklus: gebaut und geprüft, bevor die Datenbank-Tests laufen konnten; Rot- und Grün-Nachweis werden nachgeholt.
- Bremse auf abgelehnte Ausweise (ADR 0058) als Sperre je Paar aus Adresse und Geräte-ID plus Deckel je Adresse; bewusst keine Sperre je Geräte-ID über alle Adressen, sie ließe Dritte einen Drucker aussperren.
- Kein `jobToken`: bestätigt wird der eine abgeholte Auftrag des Geräts.
- Annahme, am Gerät zu belegen: Bestätigung 4xx bietet den Auftrag wieder an, 5xx setzt ihn auf `failed`. Die Star-Doku war nicht erreichbar.
- Offen für das Warn-Paket: `failed` ist nur im Log sichtbar, Druckerstatus wird nicht ausgewertet, kein Versuchszähler, Aufträge eines widerrufenen Druckers bleiben `queued`, wartende Aufträge drucken nach einer Pause alle nach.
- Offen, am Gerät zu klären: schickt der Drucker den Basic-Ausweis sofort mit oder erst nach einer 401.
- Offen vor dem Betrieb über das Internet: kein Deckel über alle Adressen, die Zähler sind bei sehr vielen Adressen verdrängbar.
- Offen: eigener Index für offene Aufträge je Drucker (Abfrageplan prüfen).

# AP-129 · Drucker holt Bons per CloudPRNT ab (Druck-Modul S6)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** —
- **Rang:** 2.936 — Notwendigkeit: letzter Schritt bis zum echten Bon
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-19

## Ziel

> Als Drucker will ich nur Aufträge meines Restaurants holen und bestätigen, damit der Bon im richtigen Laden aus dem Papier kommt.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [x] Route für Abfrage, Abholen, Bestätigen hinter `PrintProvider`; Ausweis per HTTP Basic (am Gerät geprüft), Token nie in URL oder Log; Rate-Limit
- [x] Bon wird beim Abholen gerendert, gedruckt zählt erst nach Bestätigung
- [x] Zwei-Tenant-Test, Test-Drucker; Vorführung am echten Star TSP143IV — `printing-cloudprnt-tenant-isolation.db.test.ts`; am Drucker vorgeführt 2026-11-19 (Phase 6)
- [x] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | security-reviewer, tenant-isolation-guard, silent-failure-hunter, compliance-guard, code-reviewer | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan `planner` 2026-11-12, Code freigegeben von Sirat ohne Ansage je Paket
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 79 von 84 Datenbank-Tests ohne die Umsetzung (404 statt erwarteter Antwort), nachgeholt am 2026-11-14
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `compliance-guard` (ohne Vorwissen), drei Runden; Blocker: keine offen (zwei behoben), am Code gelesen
- [x] 5 · Verifizieren — `pnpm check` grün gegen eigene Test-Datenbank, `pnpm demo` zeigt beide Bons als gedruckt; Sicherheit durch `security-reviewer`
- [x] 6 · Vorführen und Sichern — Vorführung mit dem echten Bon am Drucker von Sirat bestätigt (2026-11-19); gemergt #167

## Braucht von Sirat

- ~~Vorführung am echten Star TSP143IV~~ — erledigt am 2026-11-19.
- Einzelheiten zur Löschfrist der Druckaufträge.
- Ob die Auslegung der Bremse (je Paar aus Adresse und Geräte-ID) als Nachtrag in ADR 0058 soll.

## Ergebnis

- Abweichung vom Zyklus: gebaut und geprüft, bevor die Datenbank-Tests laufen konnten (`.env` fehlte); Rot und Grün am 2026-11-14 nachgeholt.
- Entschieden von Sirat am 2026-11-14, nicht in diesem Paket gebaut, je eine eigene Scheibe: ein Storno zieht einen noch nicht gedruckten Druckauftrag zurück; das Stations-Exemplar trägt keine Personendaten, Name, Adresse und Rufnummer stehen nur auf dem Fahrer-Exemplar; die Warnung „Bon nicht gedruckt“ mit Nachdruck am Tablet kommt vor dem Start; Personendaten der Druckaufträge nur bis zum Tagesabschluss, die Frist bleibt als Einstellung möglich.
- Bremse auf abgelehnte Ausweise (ADR 0058) als Sperre je Paar aus Adresse und Geräte-ID plus Deckel je Adresse; bewusst keine Sperre je Geräte-ID über alle Adressen, sie ließe Dritte einen Drucker aussperren.
- Kein `jobToken`: bestätigt wird der eine abgeholte Auftrag des Geräts.
- Annahme, am Gerät zu belegen: Bestätigung 4xx bietet den Auftrag wieder an, 5xx setzt ihn auf `failed`. Die Star-Doku war nicht erreichbar.
- Offen für das Warn-Paket: `failed` ist nur im Log sichtbar, Druckerstatus wird nicht ausgewertet, kein Versuchszähler, Aufträge eines widerrufenen Druckers bleiben `queued`, wartende Aufträge drucken nach einer Pause alle nach.
- Offen, am Gerät zu klären: schickt der Drucker den Basic-Ausweis sofort mit oder erst nach einer 401.
- Offen vor dem Betrieb über das Internet: kein Deckel über alle Adressen, die Zähler sind bei sehr vielen Adressen verdrängbar.
- Kein eigener Index nötig: Abfrage und Bestätigung nutzen laut Abfrageplan den Teilindex über offene Aufträge.

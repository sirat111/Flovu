# AP-150 · Ereignis-Weg: gescheiterte Zustellungen auffindbar machen und wieder anstoßen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit, Befund E5-02, Workstream WS-08)
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Pakete vor dem Pilot, Plan freigegeben)
- **Phase:** Planen
- **Rang:** 2.937 — Risiko: scheitert der Druck 50 Sekunden lang, wird für diese Bestellung nie mehr gedruckt, und niemand merkt es
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Betreiber will ich sehen, wenn eine Zustellung an ein Modul scheitert, und sie wieder anstoßen können, damit ein Bon nicht still verloren geht.

**Vorführung:** Ein Handler scheitert im Test absichtlich; Sirat sieht die Logzeile ohne Personendaten und stößt die Zustellung mit dem Betreiber-Befehl wieder an.

## Einordnung

- **Berührt:** [STACK] [ADR 0056](../decisions/0056-ereignis-weg-zu-modulen.md) (Ereignis-Weg, Verteiler, Fehlergrenzen) · Regeln 2, 6, 7, 8 · ADR 0026 (Betreiber-Skript) · Befund E5-02 im [Qualitätsaudit](../quality/AUDIT-2026-11-12.md)
- **Business Brain:** keine Annahme berührt
- **Nicht Teil dieses Pakets:** Alarmierung nach außen (AP-089, Q52); Nachdruck aus „Heute“ (AP-086); Änderungen am Druck-Modul selbst

## Abnahmekriterien

- [ ] Ein Handler-Fehler erzeugt eine Logzeile mit Tenant-ID, Ereignis-ID, Modul und Fehlerklasse, ohne Personendaten und ohne Fehlertext (Test)
- [ ] Die Wartezeit zwischen den Versuchen steigt an; die Gesamtzahl der Versuche bleibt begrenzt (Test mit hereingereichter Uhr)
- [ ] Ein Betreiber-Befehl unter `apps/api/ops/` setzt gescheiterte Zustellungen einer Bestellung wieder auf wartend; nur lokaler Host, Testumgebung abgewiesen, nach dem Muster von `run-create-tenant.ts` (Test)
- [ ] Zwei-Tenant-Test: der Befehl berührt nur Zeilen des genannten Restaurants
- [ ] `order_events` bleibt unverändert; geändert wird nur der Zustell-Status der Outbox
- [ ] Weicht die Umsetzung von ADR 0056 ab, steht ein Nachtrag im ADR
- [ ] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, bei Bedarf `architect` | Schritte, Abgleich mit ADR 0056 |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Bau-Agent, Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Umsetzung gegen die Tests |
| 4 | `code-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard` | Prüfung ohne Vorwissen |

## Schritte

1. ADR 0056 und `packages/core/src/dispatch-pass.ts`, `apps/api/src/dispatch-loop.ts` lesen; Plan mit `planner`.
2. Tests zuerst: Logzeile, ansteigende Wartezeit, Befehl, Zwei-Tenant-Fall.
3. Umsetzung, Prüfung, `pnpm check`.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Verbesserungsplan (WS-08); Sirat hat am 2026-11-13 freigegeben
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

—

## Ergebnis

—

# AP-150 · Ereignis-Weg: gescheiterte Zustellungen auffindbar machen und wieder anstoßen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit, Befund E5-02, Workstream WS-08)
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Pakete vor dem Pilot, Plan freigegeben)
- **Phase:** Vorführen und Sichern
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

- [x] Ein Handler-Fehler erzeugt eine Logzeile mit Tenant-ID, Ereignis-ID, Modul und Fehlerklasse, ohne Personendaten und ohne Fehlertext (Test)
- [x] Die Wartezeit zwischen den Versuchen steigt an; die Gesamtzahl der Versuche bleibt begrenzt (Test mit hereingereichter Uhr)
- [x] Ein Betreiber-Befehl unter `apps/api/ops/` setzt gescheiterte Zustellungen einer Bestellung wieder auf wartend; nur lokaler Host, Testumgebung abgewiesen, nach dem Muster von `run-create-tenant.ts` (Test)
- [x] Zwei-Tenant-Test: der Befehl berührt nur Zeilen des genannten Restaurants
- [x] `order_events` bleibt unverändert; geändert wird nur der Zustell-Status der Outbox
- [x] Weicht die Umsetzung von ADR 0056 ab, steht ein Nachtrag im ADR
- [x] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, bei Bedarf `architect` | Schritte, Abgleich mit ADR 0056 |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Bau-Agent, Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Umsetzung gegen die Tests |
| 4 | `code-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard` | Prüfung ohne Vorwissen |

## Schritte

Plan des `planner` (2026-11-13). Keine Migration nötig: Spalten, Prüfbedingungen und Schreibrecht der Laufzeitrolle auf `event_dispatch` gibt es seit Migration 0035.

1. Kern meldet Fehlschläge ohne Personendaten: `runDispatchPass` gibt je gebuchtem Fehlschlag und je sofort beendeter Zeile einen Eintrag zurück (Tenant, Ereignis, Bestellung, Modul, Fehlerklasse aus fester Menge `database | validation | other`, Versuch, endgültig ja/nein).
2. Der Takt in `apps/api/src/dispatch-loop.ts` schreibt je Eintrag eine Logzeile `dispatch_delivery_failed`; Fehlercodes im Log nur, wenn sie wie ein SQLSTATE aussehen.
3. Ansteigende Wartezeit als reine Funktion im Kern (Verdopplung ab einer Basis, gedeckelt), Versuche begrenzt, Werte als benannte Konstanten.
4. Kern-Befehl `requeueFailedDispatch`: setzt die `failed`-Zeilen einer Bestellung unter dem Tenant auf `pending`, `order_events` unberührt; Zwei-Tenant-Test.
5. Betreiber-Befehl `pnpm dispatch:requeue --tenant <id> --order <id>` unter `apps/api/ops/` nach dem Muster von `run-create-tenant.ts`.
6. Nachtrag in ADR 0056 (Wartezeit, Rückweg aus `failed`, Log-Felder); Vorführ-Skript nachziehen.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Verbesserungsplan (WS-08); Sirat hat am 2026-11-13 freigegeben
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: fehlende Funktionen (`classifyHandlerError`, `dispatchRetryDelayMs`, `requeueFailedDispatch`, Betreiber-Befehl), fehlendes Feld `failures`, ungeprüfte Fehlercodes im Log
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard`, `security-reviewer` (ohne Vorwissen), Blocker: keine (ein Blocker der ersten Runde behoben und erneut geprüft)
- [x] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung — `pnpm check` grün (2026-11-14), `pnpm audit --prod` ohne Befund
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Werte der Wartezeit bestätigen: Start 10 s, Verdopplung, 5 Versuche (endgültig gescheitert nach rund 2,5 Minuten statt 40 Sekunden). In dieser Zeit gibt es noch keinen Druckauftrag, also auch keine Warnung in der Annahme.
- Bestätigen, dass die Logzeile die Bestell-ID tragen darf (eine ID, keine Personendaten) und dass ein endgültiger Fehlschlag als Fehler, ein Zwischenversuch als Warnung geloggt wird.
- Reicht es für den Pilot, dass gescheiterte Ereignisse ohne Bestellung (z. B. Kartenpflege) nicht wieder angestoßen werden können?
- Vorführung (Phase 6): `pnpm demo`, Abschnitt Ereignis-Weg, und einmal `pnpm dispatch:requeue` von Hand.

## Ergebnis

Gebaut und geprüft bis Phase 5; die Vorführung steht aus.

- Je gescheiterter Zustellung eine Logzeile `dispatch_delivery_failed` mit Restaurant, Ereignis, Bestellung, Modul und Fehlerklasse; nie Fehlertext, Name oder Inhalt. Scheitert ein Restaurant als Ganzes, steht es mit seiner ID im Log, und die Zeilen der anderen gehen nicht verloren.
- Wartezeit 10/20/40/80 s, danach endgültig gescheitert (benannte Konstanten im Kern, Uhr hereingereicht).
- `pnpm dispatch:requeue --tenant <id> --order <id>` stößt die gescheiterten Zustellungen einer Bestellung wieder an: nur lokaler Host, Testumgebung abgewiesen, als Laufzeitrolle unter dem Restaurant. `order_events` bleibt unberührt, keine Migration.
- Nachtrag 2026-11-13 in [ADR 0056](../decisions/0056-ereignis-weg-zu-modulen.md), Anleitung in `docs/entwicklung.md`, Vorführ-Skript um das Wiederanstoßen erweitert.

Offene Reste (im ADR-Nachtrag als bekannte Grenzen): ein Millisekunden-Fenster beim Wiederanstoßen während eines laufenden Durchlaufs (zweiter Aufruf behebt es); scheitert das Buchen dauerhaft, greift die Versuchsgrenze nicht (sichtbar im Log); Fehler außerhalb eines Handlers werden je Restaurant geloggt, nicht je Ereignis gezählt. Sichtbar wird alles nur im Server-Log; die Alarmierung bleibt AP-089. Rechtlich zu klären: Speicherdauer der Server-Logs mit Bestell-IDs; Protokollpflicht für nachträglich angestoßene Vorgänge, sobald ein Kassen-Modul über diesen Weg läuft (Q2).

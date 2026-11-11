# AP-116 · Ereignis-Weg zu den Modulen (Druck-Modul S1)

- **Status:** freigegeben
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (Druck bei „Bestellung anlegen“), Scheibe S1 aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-11
- **Phase:** Planen
- **Rang:** 2.93 — Notwendigkeit: ohne diesen Weg erfährt kein Modul von einer Bestellung, also kein Bon
- **Epic:** AP-087
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Druck-Modul will ich jedes Ereignis des Kerns zuverlässig und genau in der Reihenfolge je Bestellung erhalten, damit zu jeder Bestellung der Bon entsteht, auch nach einem Absturz.

Danach schreibt der Kern zu jedem Ereignis einen Outbox-Eintrag, ein Verteiler im Server stellt ihn den angemeldeten Modulen zu, und ein Testmodul weist das nach. Gebaut nach [ADR 0056](../decisions/0056-ereignis-weg-zu-modulen.md).

**Vorführung:** `pnpm demo` legt eine Bestellung an; das Testmodul meldet, dass es das Ereignis bekommen hat. Server neu starten: keine zweite Wirkung. Ein absichtlich scheiternder Handler wird nach den Versuchen sichtbar als „fehlgeschlagen“ geführt.

## Einordnung

- **Berührt:** [FEST] Regel 1, 2, 3, 6, 7, 8 · [STACK] ADR 0056 (angenommen), Briefing §Stack „Outbox“ · Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `new-module`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** `print_jobs`, Drucker als Gerät (S2), Bon-Layout (S3), Auslöser (S4), Zeitgeber-Arbeit des Druck-Moduls (S5), Abfrage-Route (S6). Der Zeitgeber-Takt selbst (`ctx.timers`) nur, wenn der Plan ihn hier für nötig hält.

## Abnahmekriterien

- [ ] Jedes neu aufgezeichnete Ereignis bekommt in derselben Transaktion genau eine Outbox-Zeile; Wiederholungen (`already_recorded`) keine
- [ ] Der Verteiler stellt mindestens einmal zu, nach `seq` je Tenant; ein offenes älteres Ereignis derselben Bestellung hält jüngere zurück
- [ ] Neustart stellt offene Zeilen erneut zu, ohne doppelte Wirkung beim idempotenten Testmodul
- [ ] Zwei Verteiler gleichzeitig verarbeiten keine Zeile doppelt (`SKIP LOCKED`)
- [ ] Handler-Fehler: Zeile bleibt offen, `attempts` und Fehlercode werden in eigener Transaktion gezählt, nach der Grenze `failed` und sichtbar
- [ ] Zwei-Tenant-Test: Scan zeigt nur Schlüssel, Verarbeitung je Tenant unter RLS; kein `BYPASSRLS`
- [ ] Keine Personendaten in Outbox, Logs und Fehlercodes
- [ ] Modulgrenze hält (`pnpm depcruise`), Verdrahtung nur in `apps/api`; `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | S1 in PR-Schritte zerlegen |
| 2 | `tdd-guide` | Tests zuerst (Outbox, Verteiler, Zwei-Tenant) |
| 3 | `code-reviewer`, `database-reviewer` | Prüfung ohne Vorwissen, Migration und Abfragen |
| 4 | `tenant-isolation-guard`, `security-reviewer` | Scan-Policy, Rollen, Grants |
| 5 | `silent-failure-hunter` | Fehlerbuchführung, nichts verschwindet |
| 6 | `doc-updater`, `code-erklaerer` | Skills `new-module`/`fluvo-core-domain`, Code-Übersicht |

## Schritte

Vom `planner`, siehe unten nach Freigabe.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage: erteilt 2026-11-11.
- Planfreigabe: steht aus.
- WIP: AP-097 belegt den Bau-Platz (Teil 3 von 4 offen). Vor dem Bau pausiert eines von beiden.

## Ergebnis

—

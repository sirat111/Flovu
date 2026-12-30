# AP-116 · Ereignis-Weg zu den Modulen (Druck-Modul S1)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat (Druck bei „Bestellung anlegen“), Scheibe S1 aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-11
- **Phase:** —
- **Rang:** 2.93 — Notwendigkeit: ohne diesen Weg erfährt kein Modul von einer Bestellung, also kein Bon
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-11 · **Fertig am:** 2026-11-12

## Ziel

> Als Druck-Modul will ich jedes Ereignis des Kerns zuverlässig und genau in der Reihenfolge je Bestellung erhalten, damit zu jeder Bestellung der Bon entsteht, auch nach einem Absturz.

Danach schreibt der Kern zu jedem Ereignis einen Outbox-Eintrag, ein Verteiler im Server stellt ihn den angemeldeten Modulen zu, und ein Testmodul weist das nach. Gebaut nach [ADR 0056](../decisions/0056-ereignis-weg-zu-modulen.md).

**Vorführung:** `pnpm demo` legt eine Bestellung an; das Testmodul meldet, dass es das Ereignis bekommen hat. Server neu starten: keine zweite Wirkung. Ein absichtlich scheiternder Handler wird nach den Versuchen sichtbar als „fehlgeschlagen“ geführt.

## Einordnung

- **Berührt:** [FEST] Regel 1, 2, 3, 6, 7, 8 · [STACK] ADR 0056 (angenommen), Briefing §Stack „Outbox“ · Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `new-module`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** `print_jobs`, Drucker als Gerät (S2), Bon-Layout (S3), Auslöser (S4), Zeitgeber-Arbeit des Druck-Moduls (S5), Abfrage-Route (S6). Der Zeitgeber-Takt selbst (`ctx.timers`) nur, wenn der Plan ihn hier für nötig hält.

## Abnahmekriterien

- [x] Jedes neu aufgezeichnete Ereignis bekommt in derselben Transaktion genau eine Outbox-Zeile; Wiederholungen (`already_recorded`) keine — `append-order-event-outbox.db.test.ts`
- [x] Der Verteiler stellt mindestens einmal zu, nach `seq` je Tenant; ein offenes älteres Ereignis derselben Bestellung hält jüngere zurück — Reihenfolge je Bestellung geprüft (ADR 0056): `dispatch-pass-order.db.test.ts`, `dispatch-pass-failure.db.test.ts`
- [x] Neustart stellt offene Zeilen erneut zu, ohne doppelte Wirkung beim idempotenten Testmodul — `dispatch-wiring.db.test.ts`, `dispatch-pass-failure.db.test.ts`; geprüft als neuer Durchlauf, nicht als Neustart des Programms
- [x] Zwei Verteiler gleichzeitig verarbeiten keine Zeile doppelt (`SKIP LOCKED`) — `dispatch-pass-skip-locked.db.test.ts`; geprüft mit einer gesperrten Zeile, nicht mit zwei laufenden Verteilern
- [x] Handler-Fehler: Zeile bleibt offen, `attempts` und Fehlercode werden in eigener Transaktion gezählt, nach der Grenze `failed` und sichtbar — `dispatch-pass-failure.db.test.ts`
- [x] Zwei-Tenant-Test: Scan zeigt nur Schlüssel, Verarbeitung je Tenant unter RLS; kein `BYPASSRLS` — `event-dispatch-scan.db.test.ts`, `dispatch-pass-tenant-isolation.db.test.ts`
- [x] Keine Personendaten in Outbox, Logs und Fehlercodes — `dispatch-pass-failure.db.test.ts`, `dispatch-loop.test.ts`
- [x] Modulgrenze hält (`pnpm depcruise`), Verdrahtung nur in `apps/api`; `pnpm check` grün — `dispatch-wiring.test.ts`; CI grün (#129 bis #132)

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

Plan `planner` 2026-11-11, geprüft von Jarvis. Sechs PRs, jeder zuerst rot; DB-Tests als `fluvo_app` gegen echtes Postgres.

| # | PR | Größe | Rote Tests zuerst | Prüfer |
|---|---|---|---|---|
| 1 | Migration `0035`: `event_dispatch` um `attempts`, `last_error_code`, `next_attempt_at`, Zustand `failed`; partieller Index auf offene Zeilen; Nur-Lese-Policy `dispatch_scan` | M | Scan zeigt offene Zeilen beider Tenants, sonst nichts; ohne Scan und Tenant nichts; Grants-Matrix | database-reviewer, tenant-isolation-guard, security-reviewer |
| 2 | `appendOrderEvent` schreibt die Outbox-Zeile in derselben Transaktion | M | genau eine Zeile bei `recorded`, keine bei Wiederholung, Rollback nimmt beide mit | database-reviewer, code-reviewer, tenant-isolation-guard |
| 3 | Scan-Funktion in `packages/db` (wie `auth-resolvers.ts`) | S | listet nur Tenants mit offener Arbeit, setzt nie `app.tenant_id` | database-reviewer, tenant-isolation-guard, security-reviewer |
| 4 | Verteiler `runDispatchPass` und `ModuleContext` im Kern; Uhr hereingereicht | L (ggf. 4a Reihenfolge, 4b Fehler) | mindestens einmal, Reihenfolge je Bestellung, `SKIP LOCKED`, Fehlerzählung überlebt Rollback, `failed` sichtbar, Zwei-Tenant | alle fünf |
| 5 | Skelett `packages/modules/printing` mit `registerPrintingModule` | S | `pnpm depcruise` grün für das echte Modul; Handler kommt in S2 | code-reviewer |
| 6 | Verdrahtung in `apps/api`: Takt nur in `server.ts` (in `buildApp` aus), sauberes Beenden; `pnpm demo` | M | `close()` stoppt die Schleife, kein überlappender Durchlauf, Route → Durchlauf → zugestellt (Zwei-Tenant) | code-reviewer, security-reviewer, tenant-isolation-guard, silent-failure-hunter |

**Festgelegt beim Prüfen (Jarvis):**
- Keine eigene Quittungs-Tabelle nur für den Nachweis (Vorschlag `planner`): Sie wäre Code auf Vorrat und mit S2 wieder weg. Tests und `pnpm demo` melden einen Prüf-Handler an; sichtbar ist die Zustellung am Zustand der Outbox-Zeile.
- Kein `ctx.timers` in S1, kommt mit S5.
- Kein Nachtragen für ältere Ereignisse: der Weg gilt ab dem Einbau.
- Fehlergrenze 5 Versuche, Abstand fest 10 s; danach `failed`.
- Beim Beenden läuft der laufende Durchlauf mit kurzer Frist zu Ende; was offen bleibt, wird nach dem Neustart zugestellt.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, 2026-11-11, Jarvis geprüft), **Sirat hat freigegeben** am 2026-11-11
- [x] 2 · Testen zuerst — `tdd-guide` je Schritt, alle rot aus dem richtigen Grund; ein Testhelfer korrigiert (timestamptz als Text), eine Registry-Prüfung als Schutztest nach dem Code
- [x] 3 · Bauen — Tests grün (zuletzt 7352 Unit, 3057 DB), keine Hook-Blockade
- [x] 4 · Prüfen — je PR `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `silent-failure-hunter` ohne Vorwissen; ein Blocker (stiller Schwanz hinter `failed`) und fehlende Obergrenze behoben und nachgeprüft
- [x] 5 · Verifizieren — `pnpm check` je PR grün, `pnpm audit --prod` ohne Befund, CI grün (#129–#132)
- [x] 6 · Vorführen und Sichern — `pnpm demo` Abschnitt 28 auf `main`, Sirat hat die Vorführung bestätigt am 2026-11-12

## Braucht von Sirat

- Code-Ansage: erteilt 2026-11-11.
- Planfreigabe: erteilt 2026-11-11.
- WIP: AP-097 pausiert für diese Scheibe (Sirat 2026-11-11).
- Mergen: Jarvis mergt grüne, geprüfte PRs dieser Scheibe selbst; Sirat bestätigt am Ende die Vorführung (Sirat 2026-11-11).

## Ergebnis

Gebaut in vier PRs: #129 Outbox-Erweiterung (Migration 0035, Scan-Policy), #130 Outbox-Zeile beim Ereignis und Rundblick, #131 Verteiler im Kern, #132 Takt im Server, Druck-Modul-Gerüst, `pnpm demo` Abschnitt 28. Vorführung von Sirat bestätigt 2026-11-12.

**Offene Reste (aus den Prüfungen, kein Blocker):**
- Eigenes Signal, wenn eine Zeile endgültig `failed` wird; Meldung an Sentry, sobald entschieden (AP-089); Warnung „Bon nicht gedruckt“ in der Annahme mit AP-087 S7.
- Log-Drosselung, solange die Datenbank weg ist; Schutz, falls der Logger selbst wirft.
- Faire Reihenfolge bei Rückstau über 100 Zeilen und Zählung älterer Ereignisse nur für beanspruchte Zeilen.
- Ab Inbetriebnahme werden offene Zeilen ohne Druck-Handler als zugestellt markiert; das Druck-Modul holt ältere Ereignisse nicht nach (gewollt).

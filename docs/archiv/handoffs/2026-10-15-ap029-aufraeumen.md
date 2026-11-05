# Übergabe 2026-10-15 · Codebase-Audit, AP-027 und AP-029 fertig, auf `main` gemergt

Sitzung: Jarvis mit Sirat (13.–15.10.) · Zweig `main`, Stand `5e895c5` (Merge von PR https://github.com/siratjan/Fluvo/pull/1) · Vorgänger: [2026-10-13-ap028-design-framework.md](../../archiv/handoffs/2026-10-13-ap028-design-framework.md)

## Erledigt

**Geprüft (Jarvis selbst: Befehle ausgeführt, Dateien gelesen)**

- **Audit** der Codebase durch fünf unabhängige Prüfer (Kern/Schemas, DB/API, Tests, Doku/Agenten-Setup, Tooling). Befund: Technik solide; Entstehungsgeschichte überall in Code und Doku, viel Kopiertes, Doku widersprüchlich, Sitzungs-Hook kaputt. Stichproben verifiziert.
- **AP-027 fertig (geprüft)** — Vorführung bestätigt 14.10., Commit `df3d0bf`. Vor dem Commit gefunden und behoben: Zeitbombe in den API-Tests (feste Sitzungszeit, 56 Tests rot ab 14.10. 10 Uhr).
- **AP-029 fertig (geprüft)** — neun Code-Schritte, je ein Commit, je ein Review ohne Vorwissen, Blocker: keine. Vorführung bestätigt 15.10. Details und Bilanz im AP.
- **Sicherheitsfund behoben:** RLS-Lookup per Token-Hash konnte innerhalb einer Tenant-Transaktion eine Zeile eines fremden Tenants zeigen → Migration 0010, Test zuerst rot.
- **Stand:** `pnpm check` grün (unit 554, db 823), `pnpm audit --prod` 0, Abdeckung `src` 97,4 %, `pnpm demo` Exit 0.
- **GitHub:** Push, PR #1, CI zweimal grün auf dem PR; Sirat hat gemergt (`5e895c5`). Lokales `main` nachgezogen. 11 Zweige auf GitHub und 15 lokal gelöscht (vorher je geprüft: vollständig in `main`) — es gibt nur noch `main`.
- **Doku nachgezogen:** ADR 0028, Roadmap, Q54/Q55, `rules/testing.md` und `rules/git.md` („`pnpm check` grün"), Code-Übersicht (275 Zeilen) — Berichte gelesen, Stichproben angesehen.

**Ungeprüft**

- CI-Lauf auf `main` nach dem Merge: beim letzten Blick „in progress" (gleicher Inhalt wie die zwei grünen PR-Läufe).
- Zuordnungstabelle alt → neu der Test-Konsolidierung liegt nur im Scratchpad; vom `tenant-isolation-guard` per Stichprobe (> 30 Fälle) bestätigt.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Aufräumen in drei Stufen (Doku/Hooks · Code · Werkzeuge) | Sirat 14.10. | AP-029 |
| typescript-eslint (gezielte Regeln, keine Stilregeln); `as` nur mit Begründungs-Kommentar; `pnpm check` als Gate; GitHub-CI mit DB-Tests | Sirat 14.10. | **0028** |
| HTTP-Feldnamen vereinheitlichen — später, eigenes AP | Sirat 14.10. | 0028 (vertagt) |
| Routenpfade `/users…` statt `/staff…` (Nachtrag) | Code-Stand | 0026 Nachtrag |

## Geänderte Dateien (die wichtigsten)

- `packages/db/migrations/0010_harden_token_lookup.sql` — Sicherheitshärtung
- `eslint.config.mjs`, `.github/workflows/ci.yml`, `.nvmrc`, `package.json` (`lint`, `check`, `demo`)
- `packages/core/src/sql-helpers.ts`, `packages/core/src/deps.ts`, `packages/schemas/src/idempotency-key.ts`
- `apps/api/demo/demo.ts` (ersetzt zehn Vorführ-Skripte), `packages/db/test/helpers/reset-database.ts`
- `packages/db/test/helpers/index.ts` (`@fluvo/db/testing`), `rls-catalogue.db.test.ts`, `grants-matrix.db.test.ts`, `apps/api/test/operator-key.test.ts`
- `.claude/hooks/session-start.mjs`, `statusline.mjs`, `session-end.mjs`
- `docs/roadmap.md`, `docs/arbeitspakete/README.md`, `docs/archiv/`, `docs/open-questions-erledigt.md`, `docs/decisions/0028-qualitaetswerkzeuge-lint-check-ci.md`, `docs/code-uebersicht.md`

## Offen / blockiert

- **AP-030** vorgeschlagen — wartet auf Sirats Freigabe und Code-Ansage.
- **Q54** (18 ungeparste `*ResultSchema`) und **Q55** (ruhende Agenten/Skills) — Sirat, ohne Eile.
- Folge-Scheiben Tests: tabellengetriebene Zwei-Tenant-Tests, `withApp`, Antworten per Zod parsen.
- HTTP-Feldnamen vereinheitlichen — eigenes AP, noch nicht angelegt.
- **Diese Doku-Änderungen sind nicht committet** (Sirats Vorgabe) — Zweig `docs/…` + Commit auf Ansage.

## Nächster Schritt

**AP-030** ([AP-030-createorder-wiederholung.md](../../arbeitspakete/AP-030-createorder-wiederholung.md)), nach Sirats Ansage:
1. Zweig `fix/ap-030-createorder-retry` von `main`.
2. Phase 1: `planner` kurz; Fundstelle `packages/core/src/create-order.ts`, Funktion `findByIdempotencyKey` wirft bei `status !== 'received'`.
3. Phase 2 (`tdd-guide`, Skill `fluvo-core-domain`): DB-Test — Bestellung anlegen, per `advanceOrder`/`cancelOrder` weiterschalten, `createOrder` mit gleichem `idempotency_key` erneut → gleiche `order_id`/`order_number`, aktueller Status, Bestellanzahl 1; dazu Zwei-Tenant-Fall. Muss rot sein (heute: Error).
4. Phase 3: Ergebnis-Schema in `packages/schemas/src/create-order.ts` von Literal `'received'` auf den Status-Typ erweitern, `findByIdempotencyKey` gibt den aktuellen Status zurück; HTTP-Antwort von `POST /orders` prüfen.
5. Phasen 4–6 wie üblich; `pnpm check` muss grün sein.

## Retrospektive

- **Gut:** Kleine Schritte mit je einem unabhängigen Review haben zwei echte Fehler gefunden (Sicherheitslücke, `createOrder`-Wiederholung), ohne Rückschritt. Der maschinelle Nachweis „nur Kommentare geändert" machte einen 132-Dateien-Diff prüfbar.
- **Gebremst:** Parallele Agenten haben sich gestört (Prettier über fremde Dateien, gleichzeitige DB-Läufe → Deadlock); ein Agent nutzte trotz Verbot `git rm`; `gh` fehlt, deshalb PR nur über den Browser und keine CI-Verfolgung in der App.
- **Ändern:** Parallele Umsetzer nur mit strikt getrennten Ordnern; `pnpm test:db`/`pnpm demo` immer nur ein Lauf gleichzeitig. Vorschlag an Sirat: GitHub-CLI `gh` installieren (dann PRs und CI direkt aus der Sitzung). Kein ADR nötig — Arbeitsregel für Jarvis.
- **WIP-Limit:** eingehalten — höchstens 2 APs `in Arbeit` (AP-027 + AP-029 kurz parallel), jetzt 0. **Zeitbox Konzept:** kein Konzeptstück bearbeitet.

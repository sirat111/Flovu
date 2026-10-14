# AP-029 · Codebase aufräumen nach dem Audit vom 2026-10-13

- **Status:** in Arbeit
- **Angelegt:** 2026-10-14 · **Zuletzt geändert:** 2026-10-14
- **Herkunft:** Auftrag Sirat (2026-10-14, „führe die Stufen aus") nach dem Codebase-Audit von fünf unabhängigen Prüfern
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja (Stufe B/C) — von Sirat angesagt am 2026-10-14; Stufe A ohne Code
- **Phase:** Testen zuerst / Bauen (schrittweise, je Schritt ein Commit)
- **Rang:** 4.11 — Notwendigkeit: Ticket-Prosa, Kopien und widersprüchliche Doku verteuern jede weitere Scheibe; ein falscher Sitzungsstand führt zu falschen Entscheidungen
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-14 · **Fertig am:** —

## Ziel

> Als Gründer will ich eine Codebase und Doku, in der jede Information genau einen Ort hat und der Code nur das technische Warum erklärt, damit jede weitere Scheibe schneller und mit weniger Fehlern gebaut wird.

Danach: rund 5.000 Zeilen weniger in Code und Tests ohne Verlust an Prüfung, keine Widersprüche zwischen Roadmap, Übersicht und AP-Dateien, ein korrekter Sitzungsstand, Lint und eine automatische Prüfung bei GitHub.

**Vorführung** (Stufe B/C): `pnpm check` läuft komplett grün (Typen, Lint, Grenzen, Format, Unit- und DB-Tests); Zeilenvergleich vorher/nachher; ein absichtlich vergessenes `await` wird vom Lint gefunden.

## Einordnung

- **Berührt:** [FEST] Regeln 2, 6, 7 (nur Umbau, kein Verhaltenswechsel) · ADR 0020 (Demos brechen db → core) · `rules/typescript.md` („eine Definition je Datenform", keine relativen Pfade in andere Pakete) · neue Abhängigkeit typescript-eslint (Stufe C, von Sirat angesagt)
- **Business Brain:** keine Seite berührt
- **Nicht Teil dieses Pakets:** neue Funktionen; Umstellung auf Drizzle-Abfragen statt rohem SQL (eigene Entscheidung, ggf. ADR); Löschen ruhender Agenten/Skills (Entscheidung Sirat)
- **Voraussetzung für Stufe B/C:** AP-027 ist vorgeführt und committet — Stufe B ändert viele derselben Dateien

## Abnahmekriterien

**Stufe A — Doku und Hooks (ohne Code)**
- [ ] Sitzungs-Hook und Statuszeile erkennen AP-Zeilen mit Rang-Spalte; kein veralteter „Als Nächstes K2"-Hinweis; Roadmap-Zeilen gekappt
- [ ] `_journal.md` nicht mehr im Git; Hook schreibt nach `.claude/state/`
- [ ] Generierte `tools/konzept-html/konzept.html` und überholte `.gitkeep` entfernt
- [ ] Roadmap: ein Satz je AP mit Link, keine doppelten Riesenzeilen, AP-027 und AP-029 bekannt
- [ ] Status-Widersprüche behoben (AP-015, K1, K10, README.md, ADR 0005, konzept/README)
- [ ] Erledigte Arbeitsmaterialien nach `docs/archiv/`, Links nachgezogen; erledigte Fragen aus `open-questions.md` ausgelagert

**Stufe B — Code aufräumen (Arbeitszyklus)**
- [ ] Demo-Skripte `packages/db/demo/ap017–ap024` gelöscht, `apps/api/demo` zu einem Skript zusammengelegt, ein `demo`-Script statt zehn
- [ ] AP-/ADR-/Prüfrunden-Prosa aus `src` und Tests entfernt, nur das technische Warum bleibt; Kommentar-Widerspruch in `confirm-settlement.ts` behoben
- [ ] Gemeinsame Helfer: `core/src/sql-helpers.ts`, `core/src/deps.ts`, `IdempotencyKeySchema`; Test-Helfer als `@fluvo/db/testing` statt relativer Pfade
- [ ] Doppelte Typen/Schemas entfernt (`CreateOrderTypeSchema`, handgeschriebene Result-Typen, `parseOrderType`, `packageName`)
- [ ] Tests konsolidiert: ein Katalog-Test für RLS/Rechte, tabellengetriebene Zwei-Tenant-Tests, API-Helfer `withApp`
- [ ] Paket-Abhängigkeiten korrekt deklariert (`workspace:*`, `zod` als Laufzeit-Abhängigkeit in `db`)
- [ ] Lookup-Policy (`app.auth_token_hash`) per neuer Migration gehärtet, mit Test

**Stufe C — Werkzeuge**
- [ ] typescript-eslint mit `no-floating-promises`, `no-explicit-any`, `consistent-type-assertions`
- [ ] `pnpm check` (typecheck, lint, depcruise, format, unit, db) und GitHub-Workflow mit Postgres
- [ ] `.nvmrc`; tote tsconfig-Optionen entfernt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, `doc-updater` | Stufe A: Hooks, Roadmap, Status, Archiv |
| 2 | `planner` | Stufe B/C in Schritte von PR-Größe zerlegen |
| 3 | `tdd-guide` | Katalog-Test RLS, Test für gehärtete Lookup-Policy zuerst |
| 4 | `build-error-resolver` | wenn Lint/Typen beim Umbau rot werden |
| 5 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 6 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

1. Stufe A (sofort).
2. AP-027 vorführen und committen (Sirat) — erledigt 2026-10-14, `df3d0bf`.
3. Plan B/C durch `planner` (unten), Freigabe Sirat.
4. Arbeitszyklus 2–6 auf Zweig `chore/ap-029-aufraeumen`, je Schritt ein Commit.

### Plan Stufe B/C (`planner`, 2026-10-14)

Reihenfolge: erst das Sicherheitsnetz (Lint, `pnpm check`, CI), dann die Sicherheitshärtung isoliert, dann Umbau vom Rand zum Kern, Tests zuletzt. „Reiner Umbau" heißt: volle Suite vorher und nachher grün, keine Verhaltensänderung.

| # | Schritt | Art | Prüfer | Ersparnis ca. |
|---|---|---|---|---|
| 1 | Paket-Fundament: `workspace:*`-Abhängigkeiten, `zod` als Laufzeit-Abhängigkeit in `db`, `.nvmrc`, tote tsconfig-Optionen | Umbau | `code-reviewer`, `database-reviewer` | — |
| 2 | typescript-eslint, `pnpm lint`, `pnpm check`, GitHub-Workflow mit Postgres; Lint-Funde beheben | Umbau | `code-reviewer`, `security-reviewer` | — |
| 3 | Lookup-Policy härten (neue Migration 0010) | **Test zuerst** | `tenant-isolation-guard`, `database-reviewer`, `security-reviewer` | — |
| 4 | Demo-Skripte löschen/zusammenlegen, ein `demo`-Script, `resetDatabase()`, depcruise-Ausnahme weg | Umbau | `database-reviewer`, `code-reviewer` | 800–1.000 |
| 5 | Schemas entschlacken: Doppel-Typen, `IdempotencyKeySchema`, ungenutzte Exporte, `packageName` | Umbau | `type-design-analyzer`, `code-reviewer` | 300–400 |
| 6 | Kern-Helfer `sql-helpers.ts`, `deps.ts`; ungenutzte Parameter, Durchreich-Dateien | Umbau | `code-reviewer`, `database-reviewer`, `type-design-analyzer` | 300–500 |
| 7 | Ticket-Prosa aus `src`, Kommentar-Widerspruch `confirm-settlement.ts` | Umbau | `code-reviewer` | — |
| 8 | Test-Helfer als `@fluvo/db/testing`, gemeinsame Fixtures, Test-Prosa | Umbau | `code-reviewer`, `database-reviewer` | 1.500–2.000 |
| 9 | RLS-Katalog-Test, tabellengetriebene Zwei-Tenant-Tests, API-Helfer, Mapping alt → neu | **Test zuerst** | `tenant-isolation-guard`, `database-reviewer`, `code-reviewer` | 1.000–1.500 |

Nicht in diesem AP: rohes SQL → Drizzle-Abfragen; vertragsändernde Umbenennung der HTTP-Felder; `CommandOutcome.error`/`reason` zusammenführen (Folge-Fragen).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`), **Sirat hat freigegeben** am 2026-10-14; Entscheidungen: CI mit DB-Tests · `as` erlaubt mit Begründungs-Kommentar · Benennung der HTTP-Felder später als eigenes AP
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- ~~2026-10-14: AP-027 vorführen und Commit ansagen~~ — erledigt 2026-10-14
- ~~2026-10-14: Freigabe des Plans für Stufe B/C~~ — erledigt 2026-10-14
- Folge-AP: HTTP-Feldnamen vereinheitlichen (camelCase/snake_case, `role`/`role_of_caller`)
- offen: ruhende Agenten/Skills (`react-reviewer`, `a11y-architect`, `fluvo-printing`, `fluvo-offline-pwa`) behalten, kennzeichnen oder entfernen?

## Ergebnis

—

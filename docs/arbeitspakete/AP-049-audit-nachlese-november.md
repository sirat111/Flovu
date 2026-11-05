# AP-049 · Audit-Nachlese November: unnötige Doku raus, Doppel-Code weg

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02), Auftrag Sirat 2026-11-05
- **Roadmap-Schritt:** —
- **Entsteht Code?** teils — von Sirat angesagt am 2026-11-05 („ohne meine Ansage“; Commit, Push und PR eingeschlossen, Mergen bleibt bei ihm)
- **Phase:** Sichern
- **Rang:** 1.5 — Auftrag Sirat: erst weniger Doku, dann weiter; jede Scheibe wird billiger
- **Epic:** —
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** 2026-11-05

## Ziel

> Als Betreiber will ich unnötige Doku loswerden und die Aufräumung dauerhaft halten, damit ein Agent in fünf Minuten weiß, was gilt, und ich in zwei Minuten, wo ein Projekt steht.

Die Aufräumung aus AP-047 hat nicht gehalten: Roadmap und Code-Übersicht sind in zwei Wochen wieder aufs Zwei- bis Dreifache gewachsen. Deshalb reicht Kürzen allein nicht; die Agenten dürfen die Verlaufsprosa nicht mehr nachschreiben, und eine Prüfung schlägt an, wenn es doch passiert.

**Vorführung:** Sirat sieht die Wortzahlen vorher und nachher, öffnet Roadmap und Code-Übersicht und findet in zwei Minuten den Stand. `pnpm check` schlägt an, wenn die Roadmap über die Grenze wächst.

## Einordnung

- **Berührt:** [FEST] nichts · [STACK] Vitest (nur Version), Arbeitsweise (Form der Übergabe, Doppelungen in `jarvis.md`/`CLAUDE.md`) · [OFFEN] nichts
- **Business Brain:** keiner — reine Technik- und Doku-Hygiene
- **Quelle:** Audit vom 2026-11-02. Der Bericht bleibt auftragsgemäß lokal (`docs/audits/2026-11-02/`, nicht im Repo); die Befund-Nummern (B…) beziehen sich auf ihn.
- **Eingeplante Reste, nicht Teil dieses Pakets:** Löschweg [AP-088](AP-088-loeschweg-betroffenenrechte.md) · Fehler-Sichtbarkeit [AP-089](AP-089-fehler-sichtbarkeit.md) · Kleinbefunde [AP-090](AP-090-kleinbefunde-pruefung.md) · Vite 8 [AP-091](AP-091-vite-8.md)
- **Ebenfalls nicht Teil:** `docs/archiv/design-2026-10/` löschen (Lizenzhinweise, ADR 0027/0030); `beginShift`-Test (B13-2, gehört zur Reaktivierung der Schicht-Route); TypeScript 7 und `@types/node` 26 (bewusst vertagt); Tablet-E2E zusammenlegen (B8-1) und `NewOrderPage` zerlegen (B7a-1)

## Abnahmekriterien

- [x] `docs/roadmap.md` ≤ 600 Wörter, nur Stufen mit Status, keine Scheiben-Liste (B11a-1)
- [x] `docs/code-uebersicht.md` ≤ 2.700 Wörter, ohne Verlauf und Umsetzungsdetail (B11a-2)
- [x] `docs/open-questions.md` < 10.000 Wörter, je Frage nur der aktuelle Stand; keine offene Frage und keine Entscheidung verloren
- [x] `AP-070` ≤ 4.000 Wörter, Prüfrunden-Prosa raus, Fund-Liste knapp erhalten
- [x] `AP-Übersicht`: Spalte „Warum dieser Rang“ höchstens ein Satz je Zeile
- [x] `jarvis.md` und `CLAUDE.md` führen Arbeitszyklus, Git-Regeln und Ablage je nur einmal, sonst Verweis; kein Inhalt geht verloren (B13-3, B11c-3)
- [x] Übergaben bis auf die letzten drei und das Audit 2026-10-19 liegen unter `docs/archiv/`, Verweise umgehängt
- [x] `/handoff`, `doc-updater` und `code-erklaerer` schreiben keinen Verlauf mehr in Roadmap, Code-Übersicht und offene Fragen; die Übergabe trägt nur noch Offen, Nächster Schritt, Entscheidungen, Retrospektive
- [x] `pnpm check` schlägt an, wenn Roadmap, Code-Übersicht oder offene Fragen über ihre Grenze wachsen
- [x] `vitest` und `@vitest/coverage-v8` auf demselben Stand, keine Versionswarnung im Abdeckungslauf (B9-2)
- [x] `createOrder` und `amendOrder` speichern Bestellung und Positionen über einen gemeinsamen internen Helfer, `options_snapshot` wird an einer Stelle serialisiert; bestehende Tests grün ohne Anpassung (B1-1)
- [x] `pnpm check` grün nach jedem Schritt; jeder Schritt ein eigener Commit
- [x] `.github/dependabot.yml` und `pnpm audit --prod --audit-level=high` in der CI (B9-1, B12-3; Sirat 2026-11-05, PR #79; erster echter Lauf steht aus)
- [ ] Nur wenn Sirat zustimmt: Playwright-E2E als CI-Schritt (B10-1)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `doc-updater` | Roadmap, offene Fragen, AP-070, Übersicht kürzen |
| 2 | `code-erklaerer` | Code-Übersicht neu schneiden |
| 3 | `architect` | Gegenlesen: Geht eine Entscheidung oder offene Frage verloren? |
| 4 | Skill `fluvo-core-domain` + `tdd-guide` | Speicher-Helfer unter bestehenden Tests, vorher Abdeckung beider Wege prüfen |
| 5 | `code-reviewer` + `database-reviewer` + `tenant-isolation-guard` | Prüfung des Umbaus (Schreibweg in die DB) |

## Schritte

Zweig für Doku: `chore/ap-049-audit-nachlese`, baut auf `docs/ap-078-abschluss` auf (PR #75 ändert dieselben Dateien). Nach dessen Merge auf `main` umstellen. Fortschritt steht hier, damit ein Abbruch nur einen Schritt kostet.

1. [x] Roadmap kürzen
2. [x] Code-Übersicht kürzen
3. [x] Offene Fragen verdichten
4. [x] AP-070 und AP-Übersicht kürzen
5. [x] `jarvis.md`/`CLAUDE.md` entschlacken
6. [x] Alte Übergaben und Audit 2026-10-19 archivieren
7. [x] `/handoff`, `doc-updater`, `code-erklaerer` umstellen; Größenprüfung in `pnpm check`
8. [x] Gegenlesen durch `architect` (kein Blocker, 2026-11-05), PR #76, nach `main` über PR #78
9. [x] Code (Zweig `refactor/ap-049-order-insert`): Versionen angleichen, gemeinsamer Speicher-Helfer im Arbeitszyklus, PR #77

## Arbeitszyklus

Gilt für Schritt 9 und die Größenprüfung. Die Doku-Schritte laufen verkürzt: Erarbeiten → Gegenlesen → Sichern.

- [x] 1 · Planen — Plan in diesem AP, **Sirat hat freigegeben** am 2026-11-05
- [x] 2 · Testen zuerst — Größenprüfung: rot, weil die Prüfung fehlte. Speicher-Helfer: kein `amendOrder`-Test prüfte die Extras; neue Tests halten das Verhalten fest, ein eingebauter Fehler machte zwei von drei rot
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; bestehende Tests nicht angepasst
- [x] 4 · Prüfen — Größenprüfung: `code-reviewer`. Speicher-Helfer: `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, alle ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` grün (Zweig Code: 5.240 Unit, 1.845 DB), `pnpm audit --prod` sauber, `security-reviewer` ohne Blocker. Bekannte Grenze: `pnpm test:coverage` misst nur das Unit-Projekt (`entwicklung.md`)
- [x] 6 · Vorführen und Sichern — Sirat hat den Abschluss am 2026-11-05 angesagt, eine eigene Sichtprüfung der Doku hat er nicht gemeldet; `/handoff` gelaufen

## Braucht von Sirat

Nichts mehr. E2E in der CI ist offen und als Q86 geführt.

## Ergebnis

- **Doku (PR #76, nach `main` über PR #78):** Roadmap 1.843 → 503 Wörter, Code-Übersicht 6.976 → 2.558, offene Fragen 19.141 → 9.349, AP-070 14.797 → 2.198. 18 Übergaben und das Audit 2026-10-19 im Archiv. `jarvis.md` und `CLAUDE.md` ohne Doppelungen. Wortgrenzen in `pnpm check`.
- **Code (PR #77):** `order-revision-write.ts` als ein Schreibweg, `vitest` und Abdeckung auf 5.1.0 (Lockfile), Test `amend-order-options.db.test.ts`.
- **Gegenlesen:** kein Blocker; Q22–Q45, Q47–Q50, Q53–Q56, Q59–Q61, Q63–Q81 nur stichprobenartig, dazu ein maschineller Vergleich aller Verweise.
- **Dependabot (PR #79):** eingerichtet, die ersten Läufe sind gestartet; Ergebnis noch nicht gesehen.
- **Nicht erledigt:** E2E in der CI (Kriterium offen, nicht entschieden, Q86).
- **Bewusst belassen:** Das Archiv bleibt im Repo (Verweise aus ADRs). Der Audit-Bericht bleibt lokal. Fertige AP-Dateien außer AP-070 sind nicht gekürzt.

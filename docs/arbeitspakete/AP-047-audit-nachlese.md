# AP-047 · Audit-Nachlese: Prüf-Tore, Rückfälle und Doku-Drift schließen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-20 · **Zuletzt geändert:** 2026-10-20
- **Herkunft:** Auftrag Sirat (2026-10-20, „leg das Aufräum-AP an und fang mit den Sicherheits- und Prüf-Schritten an") nach dem Codebase-Audit vom 2026-10-19
- **Roadmap-Schritt:** Querschnitt (Nachlese wie AP-029)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-20 für die Schritte 1–3; jeder weitere Code-Schritt nur auf eigene Ansage
- **Phase:** —
- **Rang:** 2.1 — Risiko: Geheimnis-Wächter sehen `.claude/` nicht, das Prüf-Tor `/verify` lässt die DB-Tests aus, Prozess-Prosa kommt nach AP-029 zurück
- **Epic:** —
- **In Arbeit seit:** 2026-10-20 · **Fertig am:** 2026-10-20

## Ziel

> Als Gründer will ich, dass die Befunde aus dem Audit vom 2026-10-19 geschlossen und die Rückfälle maschinell verhindert werden, damit ein neuer Agent in fünf Minuten den gültigen Stand kennt und kein Geheimnis unbemerkt nach GitHub gelangt.

Befunde, Belege und die volle Schrittliste: [Audit-Bericht §10](../archiv/audits/2026-10-19-codebase-audit.md). Dieses AP führt nur Status und Ergebnis.

**Vorführung** (Schritte 1–3): Ein Geheimnis in einer `.claude/`-Datei wird beim Schreiben und beim Commit blockiert. `pnpm check` meldet einen absichtlich eingefügten AP-Verweis in einem Kommentar und läuft danach wieder grün.

## Einordnung

- **Berührt:** [STACK] Prüfkette `pnpm check` und CI (ADR 0028) · `rules/typescript.md` (Kommentare nur mit technischem Warum) · `rules/security.md` (keine Geheimnisse im Repo)
- **Business Brain:** keine Seite berührt
- **Nicht Teil dieses Pakets:** die übrigen Schritte aus Bericht §10 (Code 4–12, Doku 19) — eigene Scheiben, jeweils nach Ansage; AP-040 (Kassieren stilllegen), der Löschweg für Personendaten (Q45/Q10), die Fehler-Sichtbarkeit (Q52) — eigene Scheiben

## Abnahmekriterien

- [x] Schritt 1: Die Geheimnis-Wächter prüfen auch `.claude/` (ohne Ausnahme; der Musterkatalog `lib.mjs` trifft sich nachweislich nicht selbst) und bei `git commit -a` auch nicht vorgemerkte Änderungen. Tests belegen Schreiben und Commit.
- [x] Schritt 2: `/verify` und `/durchstich-test` rufen `pnpm check` (inklusive DB-Tests) statt einzelner Teilprüfungen.
- [x] Schritt 3: `pnpm check` bricht bei Prozess-Prosa in Code, Tests, Demo und `tools/osm-streets` ab (AP-Nummern, Prüfrunden, Phasen, Nachbesserungen, Namen, Prüfer-Agenten); die vorhandenen Treffer sind entfernt, das technische Warum bleibt; Regel in `rules/typescript.md`.
- [x] Doku-Schritte 13–18 und 20–23 (Ansage 2026-10-20: „räume so viel wie möglich unnötige Doku auf"): AP-002 ohne Star-Kauf und mit Link aufs Testprotokoll; 9 alte Übergaben im Archiv (2 Links umgehängt); Q58 erledigt; Roadmap 1.092 → 519 Wörter, nur noch Stufen; AP-Übersicht trennt offen/fertig (1.667 → 1.366); AP-015-Kopf stimmt; Briefing §7/§8 zeigen auf Roadmap, ADR 0014 und offene Fragen; `entwicklung.md` ohne Falschaussagen; `code-uebersicht.md` 7.893 → 2.675 ohne Verlauf und AP-Marken (Agent `code-erklaerer` nachgezogen); `konzept/README.md` 2.071 → 1.284. Zusammen −6.900 Wörter in aktiver Doku, dazu 8.600 Wörter Übergaben aus dem aktiven Suchraum.
- [x] Doku-Schritte 24–31 (Ansage 2026-10-20, Workflow mit 8 Schreibern, je ein frischer Prüfer, `architect` für CLAUDE.md und ADR 0026): Runde-N-Historie aus 17 FA-Konzepten (Verweise in `docs/konzept` 1.631 → 108), FA-15/16/19/20 im Text auf ADR 0033; ER-Modell auf `order_collections` (Migration 0007); Datenwörterbuch 10.544 → 3.551 (gebaute Tabellen verweisen auf Schema und Migrationen, Datenklassen bleiben); 16 AP-Dateien eingedampft (AP-003 2.459 → 591); CLAUDE.md 1.032 → 910; ADR 0026 ohne doppelten Entscheidungsblock. Zusammen −35.800 Wörter in Konzept, AP-Dateien, ADR und CLAUDE.md. Prüfer: 7× ok, 1× nachgebessert (Vorbehalt im Datenwörterbuch wiederhergestellt). Linkprüfung außerhalb des Archivs: 0 kaputt. Offen (vorbestehend): FA-06 und FA-11 nennen unterschiedliche Auslöser für „Fahrer-Bon neu drucken?" (Betrag vs. Betrag oder Adresse).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Tests zuerst, Umsetzung Schritte 1–3 |
| 2 | `security-reviewer`, `code-reviewer` | Prüfen ohne Vorwissen |
| 3 | `doc-updater` | Sichern, Audit-Bericht und Übersichten nachziehen |

## Schritte

1. Geheimnis-Wächter auf `.claude/` ausweiten (7B-03).
2. `/verify` und `/durchstich-test` auf `pnpm check` (7B-01).
3. Prosa-Wächter in `pnpm check` und CI, Alt-Treffer entfernen (Rückfall R1).
4. Danach nach Ansage: Lint gegen `Date.now()` im Kern, Tests für `beginShift` und Options-Sortierung, `>= 0`-CHECKs, Helfer für die doppelten Inserts, Doku-Schritte 13–31 (Bericht §10).

## Arbeitszyklus

- [x] 1 · Planen — Plan im Audit-Bericht §10, **Sirat hat freigegeben** am 2026-10-20 (Schritte 1–3)
- [x] 2 · Testen zuerst — `.claude/hooks/test/secret-guards.test.mjs` rot in genau den 6 `.claude/`-Fällen (Gegenproben grün); `tools/process-traces/process-traces.test.mjs` rot (Modul fehlte)
- [x] 3 · Bauen — Tests grün (unit 651/651); Wächter ohne `.claude/`-Ausnahme; `pnpm check:traces` in `pnpm check`; 85 Spuren in 62 Dateien entfernt — 61 Dateien nachweislich nur Kommentare (Transpilat ohne Kommentare identisch), `demo.ts` mit Absicht (Name in einer Ausgabezeile)
- [x] 4 · Prüfen — `security-reviewer` und `code-reviewer` ohne Vorwissen, Blocker: keine. Umgesetzt: `commit -a`-Lücke (bestand schon vorher; Test zuerst rot), nicht lesbarer Diff blockiert statt durchzulassen, `git add -f` im Test, Fixtures ausgenommen, AP-Verweise aus `eslint.config.mjs`/`pnpm-workspace.yaml`, Nachtrag ADR 0028. Offen (Kann): Geheimnisse in Binärdateien, weitere Schreibweisen wie „AP 032"
- [x] 5 · Verifizieren — 2026-10-20: `pnpm check` grün (typecheck · lint · check:traces · depcruise 398 Module 0 · Prettier · unit 654/654 · db 885/885), `pnpm audit --prod` 0; Hook-Tests 14, Prosa-Wächter-Tests 20. Erneut vor dem Commit nach den Doku-Schritten: `pnpm check` grün (unit 654/654 · db 885/885 · depcruise 398 Module 0 · Prozess-Spuren 0), `pnpm audit --prod` 0, Abdeckung unit 42 % Zeilen (Pflichtbereiche nicht berührt, nur Kommentare), `security-reviewer` auf den ganzen Diff: commitbar, Blocker keine; Hinweis: Skill `graphify` installiert beim Aufruf ein PyPI-Paket und kann externe Dienste ansprechen — eigener Commit, Entscheidung Sirat
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-10-20 (Geheimnis in `.claude/` beim Schreiben und bei `git commit -am` blockiert; AP-Verweis im Kommentar macht `pnpm check:traces` rot, danach `pnpm check` grün); über PR #7 auf `main`

## Braucht von Sirat

- 2026-10-20: die Entscheidungen 1–16 aus Bericht §10 (je vor dem betroffenen Schritt)
- Commit auf eigenem Zweig `chore/ap-047-audit-nachlese` nach Phase 5, auf Ansage

## Ergebnis

Schritte 1–3 und die Doku-Schritte 13–18, 20–31 sind umgesetzt und über PR #7 auf `main` (Merge-Commit `e68e0e7`, CI grün). Offen als eigene Scheiben nach Ansage: Code-Schritte 4–12 und Doku-Schritt 19 aus Bericht §10; dazu die Kann-Punkte Geheimnisse in Binärdateien und weitere Schreibweisen wie „AP 032“ im Prosa-Wächter.

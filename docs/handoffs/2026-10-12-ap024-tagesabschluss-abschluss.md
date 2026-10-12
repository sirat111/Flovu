# Übergabe 2026-10-12 · AP-024 (Abschluss je Mitarbeiter und Tagesabschluss) abgeschlossen und committet

Sitzung: Jarvis mit Sirat · Zweig `feat/ap-024-business-day-closing` · Vorgänger: [2026-10-08-ap023-bestellung-aendern.md](2026-10-08-ap023-bestellung-aendern.md)

Kurze Sitzung: Phasen 1–5 von AP-024 lagen seit 2026-10-08 fertig vor (siehe AP-Datei), heute nur Phase 6 — Vorführung, Commit, Doku-Nachzug.

## Erledigt

**Geprüft (von Jarvis selbst: Befehle ausgeführt, Dateien gelesen)**

- **Vorführung AP-024:** Sirat hat `pnpm demo:ap024` am 2026-10-12 bestätigt (zwei Mitarbeiter-Abschlüsse, Tagesabschluss erst abgelehnt wegen offener fälliger Bestellung, dann gelungen, Storno nach Tagesabschluss abgelehnt).
- **Prüfstand vor dem Commit erneut gelaufen:** `pnpm typecheck` 0 Fehler · `pnpm depcruise` 0 Verstöße (268 Module) · `pnpm test` 530/530 · `pnpm test:db` 447/447 · Diff auf Geheimnisse gescannt (keine).
- **AP-024 auf `fertig (geprüft)`**, Fertig am 2026-10-12, Phase 6 abgehakt.
- **Commit Code** `936dcd0` auf `feat/ap-024-business-day-closing` (Sirats Ansage „weiter mit committen"): `package.json` + alles unter `packages/` — Migration `0007_useful_groot`, Tabellen `staff_shifts`/`order_collections`/`cash_settlements`/`cash_settlement_confirmations`, Kern-Befehle `beginShift`/`recordCollection`/`settleShift`/`confirmSettlement`/`closeBusinessDay`, Leseabfragen, Advisory-Lock, abgeleiteter Zahlungsstand in `cancelOrder`/`amendOrder`, Demo, 19 Testdateien.
- **Nicht gepusht.** `main` steht weiter auf dem Stand vor AP-023/AP-024 — Push auf Ansage.

**Ungeprüft (nur per Agentenbericht; Jarvis liest den Diff vor dem Doku-Commit)**

- `doc-updater`: AP-024-Ergebnis und Abnahmekriterien, `docs/arbeitspakete/README.md`, `docs/roadmap.md` (Schritt 1, beide Zeilen), `docs/open-questions.md` (Q2, Q11, Q40, ggf. neue K6-Frage „createOrder nach Tagesabschluss"), K5-Nachtrag zu `order_collections`, Skill `fluvo-fiscal`.
- `code-erklaerer`: `docs/code-uebersicht.md` um Schichten, Kassieren, Abschluss, Tagesabschluss ergänzt.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Keine neuen heute. Grundlage von AP-024 bleibt ADR 0023 (append-only Kassenfakten, Zahlungsstand aus dem Kassen-Fakt abgeleitet, Advisory-Lock je Tenant+Geschäftstag, Schicht gehört zum Geschäftstag ihres Beginns, Schicht ohne Login) | Sirat 2026-10-08 | 0023 |

## Geänderte Dateien (die wichtigsten)

- Code (Commit `936dcd0`): `packages/core/src/{begin-shift,record-collection,settle-shift,confirm-settlement,close-business-day,business-day-reads,settlement-rules,shift-business-date,closing-lock,collection-fact}.ts`, angepasst `cancel-order.ts`/`amend-order.ts`/`cancel-right.ts`/`amend-right.ts`/`order-state-write.ts`; `packages/schemas/src/{shift,business-date,record-collection,settle-shift,confirm-settlement,close-business-day,business-day-reads}.ts`; `packages/db/src/schema/{staff-shifts,order-collections,cash-settlements,cash-settlement-confirmations}.ts`, `packages/db/migrations/0007_useful_groot.sql` (+meta); `packages/db/demo/ap024.ts`; 19 neue Testdateien, 23 angepasste.
- Doku (uncommittet): `docs/arbeitspakete/AP-024-*.md`, `README.md`, `docs/decisions/0023-*.md` (neu, bisher nicht eingecheckt), `docs/roadmap.md`, `docs/open-questions.md`, `docs/code-uebersicht.md`, `.claude/skills/fluvo-fiscal/SKILL.md`, diese Notiz, `_journal.md`.

## Offen / blockiert

- **Doku-Commit und Push** — wartet auf Sirats Ansage. Vorschlag: `docs(os): close AP-024, add ADR 0023, update roadmap/open questions/K5/skill/code overview and handoff`, danach Push des Zweigs und Merge nach `main`.
- **Rollenbindung** (Sollte aus `security-reviewer`): `beginShift`/`recordCollection`/`settleShift` haben im Kern keine Rollenprüfung — „wer darf kassieren" muss die HTTP-/Geräte-Grenze erzwingen (Q11/Q40). Inhaber-Gates für `confirmSettlement`/`closeBusinessDay` sind da.
- **WhatsApp-Widerspruch Repo ↔ Business Brain** (seit 2026-10-08): Vault führt WhatsApp im MVP samt technischem Konzept, Repo kennt es nicht. Klär-AP vorgeschlagen, nicht angelegt — Sirat hat noch nicht entschieden.
- **Steuerberaterin** für Q2/S1–S3 (der Pilot hat keine) — blockiert den Bau nicht, aber den Pilotstart.
- **Pilot-Feedback fällig** (ADR 0018: nach 2–3 Code-Scheiben): seit AP-021 sind drei weitere Scheiben fertig (AP-022/023/024), ohne dass der Pilot einen Stand gesehen hat. Sirats Haltung vom 2026-10-07: „kein Pilot-Stand ohne UI". Das spricht dafür, als Nächstes eine erste Oberfläche oder zumindest die HTTP-Grenze zu bauen.

## Nächster Schritt

1. Sirat: Ansage für Doku-Commit + Push. Jarvis liest vorher `git diff docs .claude` vollständig.
2. Dann „Was steht an?" — Kandidaten für die nächste Scheibe, Rang offen: (a) **HTTP-Grenze mit Rollenbindung** (Fastify, `withTenant`-Middleware, Zwei-Tenant-Route-Tests; schließt den `security-reviewer`-Rest und Q40), (b) **Fahrer-Zuweisung und Fahrer-Kassensturz** (FA-17/FA-18, fehlt im Kern), (c) **WhatsApp-Klär-AP** (`architect` gleicht Vault-Konzept gegen Kern ab), (d) **erste Oberfläche Annahme-Tablet** (Voraussetzung für Pilot-Feedback, braucht (a)). Jarvis legt die APs mit Story-Satz und Rang an, Sirat wählt; Code nur auf Ansage je AP.
3. Einstieg für einen Agenten ohne Vorwissen: `docs/roadmap.md` Schritt 1, `docs/arbeitspakete/README.md` (oben = nächster Rang), `docs/code-uebersicht.md`, Kern-Befehle unter `packages/core/src/`, Tests mit `pnpm test` und `pnpm test:db` (braucht lokales PostgreSQL, siehe `packages/db/test/global-setup.db.ts`).

## Retrospektive (ADR 0018)

- **Gut:** Phasen 1–5 waren am 2026-10-08 sauber im AP dokumentiert — heute reichte die Vorführung, ein frischer Prüflauf und der Commit; kein Suchen, kein Nachbauen. WIP-Limit eingehalten (1 von 2 in Arbeit, jetzt 0). Keine Konzept-Zeitbox berührt (keine Konzeptrunden).
- **Gebremst:** Vier Tage Pause zwischen Phase 5 und Vorführung — der Zweig lag uncommittet mit 81 Dateien, Risiko bei Rechnerproblemen. Und: drei Code-Scheiben ohne Pilot-Feedback, weil es noch keine Oberfläche gibt.
- **Ändern (Vorschlag, kein ADR nötig):** Nach grünem Phase 5 den Code-Commit auf dem Feature-Zweig sofort anbieten, auch wenn die Vorführung noch aussteht — Commit ≠ Merge, die Vorführung bleibt das Tor zu `fertig (geprüft)`. Zweiter Vorschlag an Sirat: nächste Scheibe so wählen, dass ein zeigbarer Stand entsteht (HTTP-Grenze → Tablet-Ansicht), damit die Pilot-Feedback-Regel wieder greift.

# Übergabe 2026-10-21 · Anmeldung am Tablet und Lesewege der Übersicht (AP-063 bis AP-065)

Sitzung: Jarvis mit Sirat (20.–21.10.) · `main` auf `1a4d379` (PR #9) · Zweig `feat/ap-065-uebersicht-leseweg` mit PR #10 offen, CI lief beim Schreiben · Vorgänger: [2026-10-20-ap047-ap062-ein-ordner.md](2026-10-20-ap047-ap062-ein-ordner.md)

## Erledigt

**Geprüft (Befehle ausgeführt, Ergebnis gesehen)**

- **[AP-063](../../arbeitspakete/AP-063-anmelde-leseweg.md) Anmelde-Leseweg fertig (geprüft)** — `POST /api/auth/people`, `GET /api/session`, Anmeldung ohne Schicht, eigene Drossel auf Login und Personenliste ([ADR 0036](../../decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md)). Vorführung `pnpm demo` von Sirat bestätigt.
- **[AP-064](../../arbeitspakete/AP-064-anmelden-oberflaeche.md) Anmelden (Oberfläche) fertig (geprüft)** — Tablet einrichten, „Wer arbeitet jetzt?“, PIN-Feld mit allen Fehlerwegen, angemeldete Hülle, Abmelden; Cookie bis zum Ende der Serverfrist, Herkunftsprüfung, Zod im Browser mit `jitless` ([ADR 0037](../../decisions/0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md)). Zwei Nachbesserungsrunden nach Review (Fehlerwege, Wettläufe, Barrierefreiheit). Von Sirat am Entwicklungsrechner über HTTPS abgenommen.
- **PR #9** (AP-063, AP-064, Abschluss AP-047/AP-062) **auf `main`**, CI grün; PR #8 damit miterledigt.
- **[AP-065](../../arbeitspakete/AP-065-uebersicht-leseweg.md) Übersicht-Leseweg fertig (geprüft)** — `GET /api/orders?view=open|done`, `GET /api/orders/:id`; Artikelnummer in jeder Bestellposition eingefroren (Migration `0014`); „Erledigt heute“ vom Ereignis-Protokoll aus über Teilindex (Migration `0015`), gemessen 0,33 ms statt 185 ms bei einem Jahr Historie. Drei Prüfrunden, Vorführung `pnpm demo` Abschnitt 20 von Sirat bestätigt.
- Letzter Stand vor dem Commit: `pnpm check` grün (842 Unit, 950 DB + 11 übersprungen, Prozess-Spuren 0), `pnpm test:e2e` 11/11, `pnpm demo` grün, `pnpm audit --prod` ohne Befund, Link-Check 0 kaputt.
- Doku nachgezogen: FA-16/K3/K5/Datenwörterbuch (Nachträge), Q52, Q63, Q64, Q65, **Q66** neu, Roadmap, Code-Übersicht.

**Ungeprüft**

- **PR #10 nicht gemergt**, als diese Notiz entstand — die CI lief noch; Auto-Merge ist im Repository abgeschaltet. Merge auf Sirats Ansage, sobald grün.
- **Händischer Barrierefreiheits-Durchgang** für die Anmeldung (nur Tastatur, Vorleser, 200 % Zoom, Sonnenlicht) ist nicht gemacht.
- **Zweites Gerät** (Q64) weiterhin offen.
- Der Vorführ-Server (Startkonfiguration `serve-geraet`, nur lokal in `.claude/launch.json`, nicht im Repo) läuft evtl. noch; seine Testdaten sind durch spätere Testläufe gelöscht — vor der nächsten Vorführung `pnpm seed` und neuen Gerätecode.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Anmeldung öffnet keine Schicht mehr; Drossel im Prozess jetzt statt später | Sirat 20.10. | **0036** |
| Geräte-Token im Browser (Einfügen als Standard, Link mit `#token` optional), Cookie bis Ende der Serverfrist, Herkunftsprüfung nur bei eindeutigem Fremd-Signal | Sirat 20.10. | **0037** |
| Zod im Browser mit `jitless` statt eigener Prüffunktionen (eine Definition je Datenform) | Sirat 20.10. | 0037, Nachtrag |
| Artikelnummer in jeder Bestellposition einfrieren | Sirat 20.10. | — (gedeckt durch 0016) |
| (A) Offene Liste über alle Geschäftstage; (B) keine Postleitzahl in Listen; (C) „Erledigt heute“ = heute beendet; (D) unstimmige Bestellung als „unvollständig“ statt Listenausfall | Sirat 20./21.10. | — (FA-16-Nachtrag) |
| „Erledigt heute“ vom Ereignis-Protokoll aus mit Teilindex (Variante A) | Sirat 21.10. | — (gedeckt durch 0021/0022) |
| Abweichungen akzeptiert: Log je unvollständiger Bestellung, Kürzung behält die ältesten (beides AP-066), Index ohne `CONCURRENTLY` (Q66) | Sirat 21.10. | — |

## Geänderte Dateien (die wichtigsten)

- Server: `apps/api/src/routes/auth.ts`, `session.ts`, `orders.ts`, `throttle.ts`, `plugins/security-headers.ts`; `packages/core/src/session-reads.ts`, `order-reads.ts`, `sign-in.ts`, `business-date.ts`; `packages/schemas/src/http/session-reads.ts`, `order-reads.ts`, `zod.ts`; `packages/db/migrations/0014_complete_ben_parker.sql`, `0015_past_echo.sql`
- App: `apps/web-staff/src/App.tsx`, `api/auth.ts`, `device-token.ts`, `ErrorBoundary.tsx`, `zod-jitless.ts`, `e2e/anmelden.spec.ts`
- Doku: ADR 0036, 0037 (+ Nachträge 0025, 0033, 0035); AP-063, AP-064, AP-065; FA-16, K3, K5, Datenwörterbuch; `open-questions.md`; `roadmap.md`; `code-uebersicht.md`

## Offen / blockiert

- **PR #10 mergen**, sobald die CI grün ist (Sirat hat den Merge angesagt).
- **AP-046** (Prototyp Inhaber · Tagesabschluss) steht weiter auf „in Arbeit“ und wartet auf Sirats Blick.
- **Q65** Inhaber-Seite „Mitarbeiter und Geräte“ und Mail-Versand der Einladung — ohne sie kein echtes Einrichten beim Piloten.
- **Q63** Aktualisierung der App auf Dauer-Geräten — in Chrome real beobachtet; Entscheidung in AP-066.
- **Q66** Index-Migrationen ohne Sperre auf echten Daten — vor dem Produktivbetrieb.
- **Q52** Sentry/Fehler-Sichtbarkeit und Drossel auf Lese-Routen — offen.

## Nächster Schritt

1. CI von PR #10 ansehen (`mcp__ccd_pr__get_status`); grün → `gh pr merge 10 --merge`, lokal `main` nachziehen, Zweig löschen.
2. **AP-066 Übersicht (Oberfläche)** anlegen (Vorlage, Epic [AP-060](../../arbeitspakete/AP-060-annahme-app.md) Zeile 6), dann `/plan` mit `planner` und `architect`. In die Abnahmekriterien gehören ausdrücklich: Bestellungen „unvollständig“ und „gekürzt“ sichtbar; Log je unvollständiger Bestellung nur einmal und auf niedrigerer Stufe; bei Kürzung die neuesten behalten; Entscheidung zu Q63 (Aktualisierung der App); Personen-Kopf aus `GET /api/session`; Vorlage Prototyp `docs/konzept/oberflaechen/prototyp/annahme-uebersicht/`.

## Retrospektive

- **Gut:** Drei Scheiben in zwei Tagen mit konsequentem Test zuerst; die Prüfer haben echte Fehler gefunden, bevor sie in `main` kamen (stumme Spinner, falsche Person nach Login-Wettlauf, unmögliche Schema-Kombinationen, linear wachsende Abfrage mit Messung belegt).
- **Gebremst:** Zweimal sporadisch rote Läufe, weil meine Prüfung parallel zum letzten Lauf des Bau-Agenten auf derselben lokalen Datenbank lief; dazu mehrere Nachbesserungsrunden, weil Fehlerwege und Datenbank-Last erst im Review statt im Plan auftauchten. WIP-Limit eingehalten (je ein Bau-AP plus AP-046), keine Konzept-Zeitbox überschritten.
- **Ändern:** (1) Prüfläufe nie parallel zu anderen Läufen auf der gemeinsamen DB — Vorschlag: als Regel in `.claude/rules/testing.md` aufnehmen; (2) im Plan jeder Scheibe mit Oberfläche oder Liste zwei feste Fragen: „Was sieht das Personal bei Fehler, Zeitlimit und Offline?“ und „Wie wächst die Abfrage mit der Historie?“ (`database-reviewer` schon in Phase 1). Beides als ADR-Vorschlag an Sirat, zusammen mit dem offenen Vorschlag vom 20.10. (Parallel-Sitzungen nur mit eigenem Zweig, am Sitzungsende per PR).

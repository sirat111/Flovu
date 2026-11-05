# Übergabe 2026-10-19 (2) · AP-061 App-Gerüst der Annahme fertig

Sitzung: Jarvis mit Sirat (19.10., Fortsetzung) · Zweig `feat/annahme-app` im Worktree `C:\Users\sirat\Projekte\fluvo-annahme` · Commit `c07f520` (Code), Doku-Commit folgt · nichts gepusht · Vorgänger: [2026-10-19-ap040-annahme-app-start.md](2026-10-19-ap040-annahme-app-start.md)

## Erledigt

**Geprüft (Befehle ausgeführt, Dateien gelesen)**

- **Sirats Entscheidungen** zu Schnitt, Abhängigkeiten, Design-System (direkt aus `docs/`) und HTTPS (`mkcert`) in AP-060 bis AP-062 vermerkt.
- **Plan AP-061** mit `planner`, `architect` und einem Werkzeug-Kritiker; ein Blocker und alle wichtigen Befunde eingearbeitet; von Sirat mit allen Empfehlungen freigegeben.
- **Nunito** einmalig aus `@fontsource/nunito` 5.3.0: Prüfsumme gegen die npm-Registry, Dateiformat und OFL-Lizenz geprüft; im Repo bitgleich, SHA-256 im AP.
- **[AP-061](../../arbeitspakete/AP-061-web-staff-geruest.md) fertig (geprüft)**, Commit `c07f520`:
  - `apps/web-staff` mit React 19, Vite 7 und PWA-Grundgerüst.
  - Design-System per Alias aus `docs/`, Nunito selbst gehostet.
  - `.tsx` in jeder Stufe von `pnpm check`.
  - Importregeln `app-allowed-deps` und `app-src-no-node-builtins`.
  - [ADR 0034](../../decisions/0034-werkzeugkette-web-staff-importregel-oberflaechen.md).
- **Arbeitszyklus:** je Schritt Test zuerst. Ein Test-Kritiker fand Lücken (Build-Ergebnis ungeprüft, zu enge Kopie-Prüfung) → nachgebessert. Zwei Prüfrunden ohne Blocker (`react-reviewer`, `a11y-architect`, `security-reviewer`, `silent-failure-hunter`, `code-reviewer`). `/verify` direkt vor dem Commit grün: 661 Unit- und App-Tests, 878 DB-Tests, Audit, `security-reviewer`.
- **Vorführung:** Erste Runde zeigte nur das Logo („leer"). Auf Sirats Wunsch sichtbare Hülle nach Prototyp ergänzt: Leerzustand-Karte, Navigationsleiste „Bestellungen". Zweite Runde von Sirat bestätigt, „App installieren" in Chrome sichtbar.
- Im eingebauten Browser selbst geprüft: hell, dunkel, 1280 und 390 px, Tippziel 64 × 52 px, keine Konsolenfehler, Nunito nur lokal.

**Ungeprüft**

- Die Service-Worker-Registrierung scheitert im eingebauten Browser der Claude-App („unknown error when fetching the script"), obwohl `sw.js` korrekt ausgeliefert wird. In Chrome hat Sirat sie bestätigt; die Ursache in der eingebetteten Umgebung ist nicht belegt.
- Die Doku-Nachträge von `doc-updater` und `code-erklaerer` (Roadmap, offene Fragen, Code-Übersicht) hat kein zweiter Agent gegengelesen.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Schnitt und Reihenfolge des Epics, Abhängigkeiten für AP-061/062, Design-System direkt aus `docs/`, HTTPS mit `mkcert` | Sirat 19.10. | 0034 (Werkzeuge) |
| `@types/react`, Importregel für alle Oberflächen-Apps, Nunito aus `@fontsource/nunito` kopieren, Platzhalter-Symbole | Sirat 19.10. („ja freigegeben") | 0034 |
| Hülle sichtbar wie im Prototyp (Leerzustand, Navigationsleiste) | Sirat 19.10. | — (AP-061 Nachtrag) |
| Abweichungen akzeptiert: Lint-Plugins ohne offizielle ESLint-10-Angabe; SW-Check in Chrome statt im eingebauten Browser | Sirat 19.10. | 0034 |

## Geänderte Dateien (die wichtigsten)

- Neu: `apps/web-staff/` (App, Tests, Fixtures, Schriften, Symbole), `docs/decisions/0034-…`
- Werkzeuge: `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `.dependency-cruiser.cjs`, `.claude/launch.json` (Startkonfiguration `web-staff`)
- Doku: `docs/arbeitspakete/AP-060…`, `AP-061…`, `AP-062…`, `README.md`; `docs/roadmap.md`; `docs/open-questions.md`; `docs/code-uebersicht.md`

## Offen / blockiert

- **AP-062 (Betriebsschale)** ist als nächste Scheibe dran. Vor dem Plan braucht es von Sirat: welches Tablet (Q53) und ob es im selben WLAN wie der Entwicklungsrechner ist; ob die Anmeldung das Schließen des Browsers überleben soll (Empfehlung: ja, höchstens 24 h); `mkcert` installieren und das Zertifikat einmal am Tablet als vertrauenswürdig einrichten (macht Sirat am Gerät).
- **Vorgemerkt** (steht in AP-061 und AP-062):
  - Content-Security-Policy nur mit eigenen Quellen.
  - Aktualisierung der App auf dauerhaft laufenden Tablets.
  - Lint-Plugins neu bewerten, sobald sie ESLint 10 nennen.
  - Aktive Ansicht nicht nur über Farbe kennzeichnen.
- Zweig `feat/annahme-app` ist nicht gepusht; im Haupt-Checkout arbeitet weiter die Prototyp-Sitzung (AP-046).
- **Beim Zusammenführen mit `docs/design-archiv` prüfen:** neue offene Frage **Q63** (Aktualisierung auf dauerhaft laufenden Tablets) — die parallele Sitzung könnte dieselbe Nummer vergeben; dazu Zeilen in `docs/arbeitspakete/README.md` und `docs/roadmap.md`, die beide Seiten ergänzen.

## Nächster Schritt

1. Sirats Antworten zu den drei AP-062-Punkten oben einholen.
2. Im Worktree `C:\Users\sirat\Projekte\fluvo-annahme` `/plan` für **AP-062** mit `planner` und `architect`:
   - `apps/api/src/server.ts` mit `.listen()` und Zod-Prüfung der Umgebungsvariablen.
   - Logger ohne Personendaten.
   - `@fastify/static` liefert `apps/web-staff/dist` same-origin aus (ADR 0025).
   - Content-Security-Policy im Sicherheits-Header-Plugin.
   - HTTPS über `mkcert`.
   - Testdaten-Kommando auf Basis der Test-Helfer, mit Bestellungen auf dem heutigen Geschäftstag.
   - Playwright mit axe gegen den echten Server.
   Ein Auslieferungs-ADR ist nötig. Jeder Befehl in einem Agenten-Auftrag beginnt mit dem Wechsel in den Worktree.

## Retrospektive (ADR 0018)

- **Gut:** Test zuerst und unabhängige Kritiker haben echte Lücken gefunden (Build-Ergebnis ungeprüft, Logo-Farben, zweite Importregel fehlte im ADR), bevor etwas eingecheckt wurde. Die erste Vorführung hat früh gezeigt, dass eine „leere Hülle" für Sirat zu wenig zeigt.
- **Gebremst:** Das Arbeitsverzeichnis der Sitzung sprang mehrfach in den Haupt-Checkout zurück; ein Bau-Lauf musste sofort gestoppt und mit ausdrücklicher Ordnerregel neu gestartet werden. Ein Prüfer lieferte nur eine Platzhalter-Antwort. Der eingebaute Browser kann keinen Service Worker registrieren.
- **Ändern:** Jeder Agenten-Auftrag in einem Worktree trägt die Ordnerregel; Prüf-Workflows erkennen Platzhalter-Antworten und starten den Prüfer neu; die Vorführung beschreibt vorab genau, was zu sehen ist. Vorschlag an Sirat: diese Worktree-Regel für Parallelsitzungen als kurzen ADR festhalten. WIP-Limit eingehalten (ein Bau-AP in Arbeit); kein Konzeptstück über der Zeitbox.

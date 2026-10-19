# AP-061 · App-Gerüst, Werkzeuge, Design-System eingebunden

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-10-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060); Bau erst nach Freigabe des Plans
- **Phase:** fertig
- **Rang:** 2.2 — Notwendigkeit: Fundament für jede Oberfläche des Epics; bündelt die neuen Abhängigkeiten an einer Stelle
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-19 · **Fertig am:** 2026-10-19

## Ziel

> Als Team will ich ein lauffähiges React-+-Vite-Gerüst für die Annahme mit Werkzeugen, Modulgrenze und eingebundenem Design-System, damit jede weitere Scheibe nur noch Seiten bauen muss.

Danach gibt es `apps/web-staff` mit leerer, gestylter Shell (Seitenaufbau und Platz für die Navigationsleiste), das PWA-Grundgerüst und eine Werkzeugkette, in der `.tsx` in `pnpm check` voll mitläuft. Die App darf nur `@fluvo/schemas` importieren.

**Vorführung:** Sirat öffnet lokal im Browser die leere fluvo-Shell in Markenschrift und Fokus-Farben, einmal hell und einmal dunkel (Graphit), und sieht einen grünen `pnpm check`-Lauf mit dem ersten React-Test.

## Einordnung

- **Berührt:** [STACK] React + Vite als PWA (Briefing §4) · [STACK] Repo-Struktur (Briefing §5.1) · ADR 0017 (Werkzeuge), 0020 (Abhängigkeitsrichtung), 0028 (`pnpm check`), 0032 (Design-System „Fokus") · [FEST] Regel 2 sinngemäß für Apps (nur `@fluvo/schemas`)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Server-Betrieb, HTTPS, Testdaten, Ende-zu-Ende-Tests (AP-062); Anmelden und Übersicht (spätere Scheiben); Schreib-Warteschlange im Service Worker (ADR 0013, später)

## Abnahmekriterien

- [x] `apps/web-staff` baut mit Vite; `pnpm check` läuft mit `.tsx` grün durch (Typen mit DOM, Lint mit React-Hooks und Barrierefreiheit, Modulgrenzen, Format, Unit-Tests); mindestens ein Komponententest war zuerst rot.
- [x] dependency-cruiser erlaubt `apps/web-staff` nur `@fluvo/schemas`; ein Negativtest belegt, dass ein Import von `@fluvo/core` oder `@fluvo/db` scheitert.
- [x] `tokens.css` und `bausteine.css` werden eingebunden, nicht abgeschrieben (Weg nach Sirats Wahl, siehe unten); eine Prüfung belegt, dass es im App-Code keine zweite Kopie gibt.
- [x] Nunito wird aus dem eigenen Build geladen, kein Abruf eines fremden Servers.
- [x] Die Shell folgt der Systemeinstellung hell/dunkel; `kontrast.mjs` bleibt grün; `a11y-architect` ohne Blocker.
- [x] PWA-Grundgerüst: Manifest und Service Worker ohne Schreib-Warteschlange, registriert auf `localhost`. **Bestätigt von Sirat am 2026-10-19:** In Chrome erscheint auf `http://localhost:4173` das Symbol „App installieren". *(Stand 2026-10-19: Manifest, Symbole und Service Worker ohne Schreib-Warteschlange gebaut und getestet; `sw.js` wird im gebauten Stand ausgeliefert. Die Registrierung selbst scheitert im eingebauten Browser der Claude-App mit „unknown error when fetching the script" — vermutlich eine Grenze dieser Umgebung; wird in Sirats Vorführung in Chrome bestätigt.)*
- [x] Keine Personendaten und keine Geheimnisse im Build.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` + Werkzeug-Kritiker | Plan (2026-10-19); ADR 0034 zu Werkzeugen und Importregel |
| 2 | `tdd-guide` | Tests zuerst je Schritt |
| 3 | Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility` | Einbindung, PWA-Grenzen, Barrierefreiheit beim Bauen |
| 4 | `code-reviewer` | Prüfung ohne Vorwissen |
| 5 | `react-reviewer` | Projektaufbau, Shell, PWA-Grundgerüst |
| 6 | `a11y-architect` | Seitenaufbau, Überschriften, Navigationsbereich, Schrift, Kontrast |
| 7 | `security-reviewer` | neue Pakete und Sperrdatei, kein Inline-Skript, nichts Geheimes im Build |
| 8 | `silent-failure-hunter` | Registrierung des Service Workers meldet Fehler, nichts wird verschluckt |

## Schritte

Plan vom `planner` (2026-10-19), geprüft von `architect` und einem Werkzeug-Kritiker gegen die echte Konfiguration; alle ernsten Befunde eingearbeitet (unter anderem Positivliste statt Sperrliste, App-tsconfig deckt `.tsx` und `vite.config.ts` ab, kein Inline-Skript für den Service Worker).

1. **Modulgrenze.** `apps/web-staff` als Workspace-Paket `@fluvo/web-staff`; dependency-cruiser-Regel als **Positivliste**: erlaubt sind nur `@fluvo/schemas` und npm-Pakete, alles andere aus dem Repo fällt auf. *Test zuerst:* `apps/web-staff/test/module-boundary.test.ts` mit einem verbotenen (`@fluvo/core`) und einem erlaubten Fixture (`@fluvo/schemas`), Muster wie `packages/modules`.
2. **Werkzeugkette für `.tsx`.** Eigene App-tsconfig (DOM, JSX, Bundler-Auflösung, Node-Typen; deckt `src`, `test` und `vite.config.ts` ab), Root-`typecheck` mit zwei `tsc`-Läufen, ESLint-Block mit React, Hooks und jsx-a11y nur für die App, drittes Vitest-Projekt `web-staff` mit jsdom und React-Plugin; `unit` und `db` bleiben unverändert. *Test zuerst:* `src/App.test.tsx` rendert die App und erwartet genau einen Hauptbereich.
3. **Shell und Design-System.** Kopf mit Wortmarke, Hauptbereich mit unsichtbarer Hauptüberschrift, leerer Navigationsbereich „Ansichten" unten; `tokens.css` und `bausteine.css` per Alias direkt aus `docs/konzept/oberflaechen/design-system/` (Vite darf nur diesen Ordner zusätzlich lesen), eigenes CSS nur fürs Seitenlayout und nur mit Tokens; hell und dunkel nach Systemeinstellung. *Tests zuerst:* Seitenaufbau und Überschriften, „keine zweite Kopie der Tokens in der App", „keine festen Farbwerte im App-CSS".
4. **Nunito selbst gehostet.** Vier woff2-Dateien (Gewichte 500 bis 800) mit Lizenz unter `apps/web-staff/src/fonts/`, `@font-face` lokal; kein Abruf bei Google. *Test zuerst:* `fonts.test.ts` (keine Google-Adressen, vier Gewichte lokal).
5. **PWA-Grundgerüst.** `vite-plugin-pwa`: Manifest (Name fluvo, Sprache de, eigenständig, Symbole 192 und 512), Service Worker cacht nur die App-Hülle — keine API-Antworten, keine Schreib-Warteschlange (ADR 0013); Registrierung über eine eigene Datei mit Fehlerbehandlung, **kein Inline-Skript** (damit AP-062 eine strenge Content-Security-Policy setzen kann). *Tests zuerst:* Manifest-Form, Service-Worker-Konfiguration ohne API-Cache und ohne Inline-Registrierung, Registrierung mit Fehlerbehandlung.
6. **ADR 0034** „Werkzeugkette für apps/web-staff und Importregel für Apps" (Ergänzung zu ADR 0017, 0020, 0028; Nummer vor dem Schreiben erneut prüfen), dann `/review`, `/verify`, Vorführung, `/handoff`.

**Nachtrag nach der ersten Vorführung (Sirat 2026-10-19):** „Ich sehe oben links nur das Logo mit fluvo, sonst ist alles leer. Bitte mach die Hülle sichtbarer: Leerzustand-Text und die Navigationsleiste unten mit Bestellungen, so wie im Prototyp." Umgesetzt im Arbeitszyklus (Tests zuerst, rot, dann grün): Leerzustand-Karte (`.empty`) mit der Prototyp-Überschrift „Alles im Fluss. Noch keine Bestellung heute." und gekürztem Begleittext (Anmeldung und Live-Meldung gibt es noch nicht), Navigationsleiste (`NavBar`, Baustein `.nav`) mit der einzigen Ansicht „Bestellungen" als aktueller Seite, Kopfabstände wie im Prototyp. Im Browser geprüft: hell, dunkel, 1280 und 390 px, Tippziel 64 × 52 px, kein seitliches Überlaufen, keine Konsolenfehler. Geprüft von `react-reviewer` und `a11y-architect` ohne Vorwissen: beide „einchecken", keine Blocker; Hinweis umgesetzt: im Kopf steht für Vorleser „fluvo, Annahme" wie im Prototyp. Danach `pnpm check` grün (661 Unit- und App-Tests, 878 DB-Tests), Build erneuert. Vorgemerkt für spätere Scheiben: aktive Ansicht in der Leiste nicht nur über Farbe kennzeichnen, sobald es mehrere Ansichten gibt; Wechsel der Ansicht ohne vollständiges Neuladen.

**Annahmen** (Jarvis entscheidet, Sirat kann widersprechen):

- Werkzeug-Pakete liegen im Root, `react` und `react-dom` in `apps/web-staff`; Versionen nach der Mindestalter-Schranke des Repos (`minimumReleaseAge`), keine Ausnahme; `vite` auf 7.x passend zu Vitest.
- Kein `@testing-library/jest-dom` (nicht freigegeben); Prüfungen über Rollen und Vitest-`expect`.
- Hell/dunkel folgt in dieser Scheibe nur der Systemeinstellung; ein Umschalter kommt später.
- Was nur im Browser prüfbar ist (Service Worker im Echtbetrieb, axe), folgt in AP-062.

**Risiken:** Lint mit Typinformationen ist der empfindlichste Punkt (jede `.tsx` muss in genau einer tsconfig liegen); Vite muss rohes TypeScript aus `@fluvo/schemas` übersetzen; Änderungen der parallelen Sitzung an `tokens.css` oder `bausteine.css` wirken direkt auf die App (gewollt, Quelle der Wahrheit); `pnpm check` wird durch das dritte Testprojekt etwas langsamer.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (2026-10-19, `planner`, geprüft von `architect` und Werkzeug-Kritiker), **Sirat hat freigegeben** am 2026-10-19 („ja freigegeben", mit allen Empfehlungen)
- [x] 2 · Testen zuerst — je Schritt Test zuerst (`tdd-guide`, 2026-10-19), rot aus dem richtigen Grund: Modulgrenze (`app-allowed-deps` fehlte), Hauptbereich und Shell-Landmarken fehlten, keine Design-System-Einbindung, Schriftdateien und `@font-face` fehlten, Manifest/Service-Worker-Konfiguration/Registrierung fehlten. Wächter-Tests (keine Kopie, keine festen Farben, kein Google) zusätzlich mit eingeschleuster Verletzung auf Zähne geprüft. Ein unabhängiger Kritiker fand Lücken (Build-Ergebnis ungeprüft, Kopie-Prüfung zu eng) → zurück in Phase 2, nachgebessert.
- [x] 3 · Bauen — Tests grün (2026-10-19): `pnpm check` grün (642 Unit- und App-Tests, 878 DB-Tests, 11 ruhend), App-Build ohne Inline-Skript, ohne Google-Adressen, ohne `docs/`-Pfade; `kontrast.mjs` grün. **Abweichungen vom Plan:** `@vitejs/plugin-react` 5.x und `vite-plugin-pwa` 1.x (passend zu Vite 7); `vite-plugin-pwa` im App-Paket statt im Root; Service Worker über die Browser-API registriert statt `virtual:pwa-register` (sonst zusätzliches Paket `workbox-window`); `eslint-plugin-react` mit fester React-Version, weil seine Auto-Erkennung unter ESLint 10 abstürzt — `eslint-plugin-react` und `eslint-plugin-jsx-a11y` nennen ESLint 10 noch nicht als unterstützt (Warnung beim Installieren, Lint läuft grün). Festgehalten in ADR 0034.
- [x] 4 · Prüfen — `/review` in zwei Runden (2026-10-19), alle Prüfer ohne Vorwissen, ernste Befunde je von einem zweiten Agenten gegengeprüft. Runde 1: `react-reviewer`, `a11y-architect`, `security-reviewer`, `silent-failure-hunter` „einchecken", keine Blocker; der `code-reviewer` lieferte nur eine Platzhalter-Antwort und wurde in Runde 2 neu gestartet. Runde 2: `code-reviewer` (ganzer Stand) und `react-reviewer` (Nachbesserungen) „einchecken"; ein wichtiger Befund (ADR 0034 nannte die zweite Importregel nicht) behoben. Umgesetzte Hinweise: Regel `app-src-no-node-builtins` gegen Node-Bausteine im Browser-Code, Registrierung des Service Workers auch bei schon geladener Seite und nur im gebauten Stand, Farben der Wortmarke über CSS, Prüfung des gebauten Ergebnisses, strengere Prüfungen gegen Token-Kopien und feste Farben, Absicherung leerer Dateilisten. **Blocker: keine.** Offene Hinweise: leerer Navigationsbereich bis AP-064; der Build-Test macht `pnpm test` etwas langsamer; Aktualisierungs-Strategie des Service Workers für dauerhaft laufende Tablets mit AP-062 klären.
- [x] 5 · Verifizieren — `/verify` (2026-10-19): `pnpm check` grün (Typen in zwei Läufen, Lint, Modulgrenzen 425 Module ohne Verstoß, Format, 657 Unit- und App-Tests, 878 DB-Tests, 11 ruhend); App-Build mit Service Worker; `kontrast.mjs` grün; `pnpm audit --prod` ohne bekannte Schwachstellen; `security-reviewer` auf den Endstand: einchecken, keine Blocker. Im Browser selbst geprüft: Shell hell und dunkel, Nunito nur aus der eigenen App, keine Konsolenfehler im Entwicklungsserver, kein Inline-Skript im Build. Nunito-Dateien bitgleich mit `@fontsource/nunito` 5.3.0 (Prüfsumme gegen npm-Registry bestätigt), SHA-256: 500 `23ae3083…a9ff`, 600 `45f437de…6573`, 700 `fa89300b…6846`, 800 `2363d3ed…630a`. Erneut direkt vor dem Commit auf dem Endstand (mit sichtbarer Hülle): alle Standards grün, 661 Unit- und App-Tests, 878 DB-Tests, Audit grün, frischer `security-reviewer`: einchecken. **Benannte Abweichungen, von Sirat am 2026-10-19 akzeptiert:** (1) `eslint-plugin-react` und `eslint-plugin-jsx-a11y` nennen ESLint 10 noch nicht als unterstützt, laufen aber grün (feste React-Version im Lint); (2) Registrierung des Service Workers im eingebauten Browser nicht prüfbar, Bestätigung in Chrome bei der Vorführung.
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-10-19 (zweite Runde nach dem Nachtrag „Hülle sichtbarer"; „App installieren" in Chrome sichtbar, beide Abweichungen akzeptiert); Commit `c07f520`; `/handoff` mit `doc-updater` und `code-erklaerer`

## Braucht von Sirat

- ~~Freigabe der neuen Abhängigkeiten~~ — **freigegeben von Sirat am 2026-10-19:** `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `vite-plugin-pwa`, `@testing-library/react`, `jsdom`, `eslint-plugin-react`, `eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y`, Nunito-Schriftdateien (SIL Open Font License).
- ~~Weg der Einbindung~~ — **entschieden von Sirat am 2026-10-19: direkt** aus `docs/konzept/oberflaechen/design-system/`.

**Entschieden von Sirat am 2026-10-19 („ja freigegeben", mit den Empfehlungen):** Plan frei und Code bauen; `@types/react` und `@types/react-dom` ja; Importregel für alle Oberflächen-Apps; Nunito einmalig aus `@fontsource/nunito` kopieren; Platzhalter-Symbol jetzt. Die Fragen waren:

- Freigabe des Plans und damit „Code bauen" für AP-061.
- `@types/react` und `@types/react-dom` als Entwicklungs-Abhängigkeit (reine Typpakete zu React, ohne sie keine Typprüfung der `.tsx`). Empfehlung: ja.
- Importregel: für **alle** Oberflächen-Apps (auch das spätere `apps/site`) oder **nur** `apps/web-staff`? Empfehlung: alle.
- Herkunft der Nunito-Dateien (Download): einmalig aus dem npm-Paket `@fontsource/nunito` herauskopieren (npm-Registry, die wir ohnehin nutzen; übernommen werden nur vier woff2-Dateien und die Lizenz, das Paket bleibt keine Abhängigkeit) oder aus dem offiziellen Google-Fonts-Repository auf GitHub (dort als TTF, dann Umwandlung nötig). Empfehlung: npm-Paket.
- App-Symbole fürs Manifest: jetzt ein schlichtes Platzhalter-Symbol aus der vorhandenen Wellen-Form, später die echten Markenbilder aus dem Design-System. Empfehlung: Platzhalter jetzt.

## Ergebnis

**Entstanden** (Commit `c07f520`, Zweig `feat/annahme-app`, nicht gepusht): neue App `apps/web-staff` (React 19, Vite 7, `vite-plugin-pwa`) mit Kopf und Wortmarke, Leerzustand-Karte, Navigationsleiste „Bestellungen", Nunito selbst gehostet, Manifest und Service Worker nur für die App-Hülle; Werkzeugkette für `.tsx` in `pnpm check`; Importregeln `app-allowed-deps` und `app-src-no-node-builtins`; ADR 0034. Neue Startkonfiguration `web-staff` in `.claude/launch.json` (Port 5173).

**Geprüft:** je Schritt Test zuerst; zwei Prüfrunden plus Nachtrag-Prüfung ohne Vorwissen, keine Blocker; `pnpm check` grün (661 Unit- und App-Tests, 878 DB-Tests); Build ohne Inline-Skript und ohne fremde Adressen; im Browser hell, dunkel, 1280 und 390 px; Service Worker in Chrome von Sirat bestätigt.

**Offen / vorgemerkt:** Content-Security-Policy und laufender Server mit HTTPS (AP-062); Aktualisierung der App auf dauerhaft laufenden Tablets (Service Worker übernimmt erst nach Schließen aller Fenster, mit AP-062 klären); Lint-Plugins neu bewerten, sobald sie ESLint 10 nennen (ADR 0034); aktive Ansicht in der Leiste nicht nur über Farbe kennzeichnen, sobald es mehrere gibt; Wechsel der Ansicht ohne Neuladen; der Build-Test macht `pnpm test` etwas langsamer.

**Folge-Pakete:** AP-062 (Betriebsschale), danach AP-063 (Anmelde-Leseweg).

# Übergabe 2026-11-01/02 · AP-070 Teil E: E-c2 PR 2 eingestellt, E-d1 PR 1 feste Tablet-Höhe gebaut

## Erledigt

**Geprüft**

- **E-c2 PR 2 „Fokus ins Suchfeld“** — committet (Code + Doku getrennt), [PR #50](https://github.com/sirat111/Fluvo/pull/50), Basis `main`, CI gelaufen, mergefähig. Vorführung von Sirat am 2026-11-01 bestanden (Tastatur öffnet sofort).
- **Befund beim Einstellen:** PR #49 (E-c2 PR 1, Zurück schließt Blätter) war von Sirat in den gestapelten Basis-Zweig `feat/ap-070-e-c1-tipp-schutz` gemergt, nicht nach `main` (wie #44 früher). → [PR #51](https://github.com/sirat111/Fluvo/pull/51) bringt dieselben drei Commits direkt nach `main`; CI grün. **Merge-Reihenfolge: #51, dann #50.** #48 (E-c1) ist in `main`.
- **E-d1 PR 1 „Feste Tablet-Höhe“** — Plan von Sirat freigegeben (F14 ja, F15 ja, F16 = installierte App). Arbeitszyklus vollständig: Tests zuerst (9 rot) → Bau → **drei Prüfrunden ohne Vorwissen** (je `code-reviewer`, `react-reviewer`/`a11y-architect`, `silent-failure-hunter`) mit zwei Nacharbeiten und einer Nachbesserung, jede mit Tests zuerst → `/verify`: **`pnpm check` grün (3616 Unit/Web, 1295 DB), e2e 235/235 in einem Lauf, `pnpm audit --prod` ohne Funde, keine Geheimnisse.** Details und alle Befunde in [AP-070](../../arbeitspakete/AP-070-handannahme-oberflaeche.md), Abschnitt „E-d1 PR 1“.
  - Was es tut: Ab > 1100 px Breite und > 520 px Höhe füllt „Neue Bestellung“ die sichtbare Höhe; nur Karte/Treffer, Positionen (`.ticket__rest`) und Kunden-Schritt scrollen in sich (Untergrenze zwei Zeilen; reicht die Höhe nicht, scrollt die Seite als Ganzes). Rufnummer, Bedienhinweis, Grenz-Hinweis außerhalb des Scrollbereichs. Neue/erhöhte Position und „momentan aus“ rollen nur den eigenen Bereich ins Bild (`reveal-line.ts`). Hüllen-Meldung schwebt unten, Offline-Hinweis steht unter der Eingabespalte — nichts verschiebt mehr den Inhalt beim Tippen (vorher: Fehl-Tipp auf die Zeile darüber möglich). Viewport-Meta `interactive-widget=resizes-content` (app-weit). Straßenvorschläge 2,5 Zeilen, Pfeiltasten rollen nur die Liste.
  - Wichtige Prüfbefunde, die den Bau geändert haben: Scrollbereiche ohne Untergrenze (Blocker, Runde 1); Kompaktstufe aus PR 2 vorgezogen → zurückgenommen; **Pilotmaß 1138×712 passte rechnerisch nie** (doppelter `.panel`-Innenabstand von der Anmeldeseite, 96 px) → behoben; Spezifitätsfehler am Kunden-Reiter; Meldungen verschieben die Seite → behoben; lokale CSS-Variablen gegen die Design-System-Regel → ausgeschrieben.

**Ungeprüft / nicht bestanden**

- **Vorführung E-d1 PR 1 am Tablet (2026-11-02): abgebrochen.** Sirat: Beim Scrollen der Positionen scrollt die ganze Seite. Die neue Fassung **ist** auf dem Gerät (CSS-Hash `index-e1LfMo9Z.css` im Serverlog, enthält `app-shell--fixed-height`) — also kein Service-Worker-Problem. Folgerung: Das Gerät meldet in CSS-Pixeln **< 1100 Breite oder ≤ 520 Höhe**; die Playwright-Vorlage `devices['Galaxy Tab S4']` (1138×712) passt vermutlich nicht zum echten Tablet. Screenshot von Sirat (Tastatur zu, installierte App): keine Browserleisten, Zettel-Fuß unter dem Bildrand, Leiste unten schwebt über der Liste.
- **Messung offen:** Messseite `apps/web-staff/dist/messen.html` (nicht im Repo; `dist/` ignoriert) über https://192.168.178.54:8443/messen.html — zeigt `innerWidth × innerHeight`, `visualViewport`, `devicePixelRatio`, `standalone`, ob die Media-Abfrage greift. Erster Versuch auf Port 8090 scheiterte (Firewall), zweiter lieferte die App aus (`@fastify/static` mit `wildcard: false` kennt nur Dateien, die beim Serverstart da waren) → Server neu gestartet, Seite jetzt erreichbar, Sirat hat sie noch nicht geöffnet. Werte von Sirat (2560×1271, DPR 1) stammten vom PC, nicht vom Tablet.
- Am Gerät noch nicht gesehen: Meldung schwebt unten, Offline-Hinweis unter der Liste, neue Position rollt ins Bild, Heute-Suche/PIN mit Tastatur (Viewport-Meta app-weit), TalkBack in den Scrollbereichen.
- Doku-Nachzug (`doc-updater`, `code-erklaerer`) nicht gegengelesen.

## Entscheidungen

- **Sirat:** E-d1-Plan freigegeben (2026-11-01); F14 Leiste bei Tastatur ausblenden: ja; F15 Zettel im Tastatur-Modus behalten: ja; **F16: installierte App** (2026-11-02, Q78 beantwortet); **„Ja, hinnehmen“** (2026-11-02): bei Lieferung + offline am Pilotmaß darf die Seite scrollbar werden, „Weiter“ nach dem Scrollen erreichbar (offline wird nichts angelegt, [ADR 0013](../../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md)).
- **Jarvis (im AP dokumentiert, [ADR 0047](../../decisions/0047-feste-tablet-hoehe-neue-bestellung.md), vorgeschlagen):** feste Höhe nur bei `(width > 1100px) and (height > 520px)`, Tastatur-Fall → E-d1 PR 2 als Modus `kb-open`; Hüllen-Meldung schwebend unten, Offline-Hinweis unter der Eingabespalte (Prototyp-Abweichungen nach [ADR 0044](../../decisions/0044-prototyp-abgleich-in-jeder-oberflaechen-pruefung.md)); Positionen-Untergrenze eine Zeile ≤ 760 px; keine lokalen CSS-Variablen im App-CSS (Regel bestätigt, nicht gelockert).
- **Prozess:** Bei gestapelten PRs hängt Jarvis den oberen PR selbst auf `main` um, sobald der untere gemergt ist, und nennt die Merge-Reihenfolge im PR-Text — zweimal ging ein PR in den Basis-Zweig (#44, #49).

## Geänderte Dateien (die wichtigsten)

- Committet (PR #50): `apps/web-staff/src/Shell.tsx`, `Shell.search-focus.test.tsx`, `Shell.new-order.test.tsx`, `e2e/fokus-suchfeld.spec.ts`, `e2e/neue-bestellung.spec.ts`; Doku-Commit (AP-070, README, Roadmap, Code-Übersicht, offene Fragen, beide Skills).
- **Uncommittet auf `feat/ap-070-e-d1-hoehe`:** `apps/web-staff/index.html`, `src/Shell.tsx`, `src/styles.css` (Block „feste Höhe“), `src/new-order/NewOrderPage.tsx`, `OrderTicket.tsx`, `StreetField.tsx`, neu `reveal-line.ts` + `reveal-line.test.tsx`, `Shell.fixed-height.test.tsx`, `test/viewport-meta.test.ts`, `NewOrderPage.street-suggestions.test.tsx`; e2e neu `hoehe-tablet.spec.ts`, `hoehe-tablet-zustaende.spec.ts`, `hoehe-tablet-pilot.spec.ts`; Doku: AP-070, `.claude/skills/fluvo-offline-pwa/SKILL.md` (Abschnitt „Feste Höhe“), dazu die Nachzüge von `doc-updater`/`code-erklaerer` (Roadmap, offene Fragen, README, Code-Übersicht, ggf. ADR).
- Nicht im Repo: `apps/web-staff/dist/messen.html` (Messseite), Stash `ap-070-e-b2-doku stale working tree` (kann weg).

## Offen / blockiert

- **E-d1 PR 1 wartet auf die Gerätemessung** (Sirat) — danach Schwellen (`width > 1100px`, `height > 520px`, 760) und das Testmaß `PILOT` in `e2e/hoehe-tablet-pilot.spec.ts` auf das echte Gerät setzen, erneut verifizieren, vorführen. Erst dann Commit (auf Ansage) und PR, gestapelt auf #50 bzw. nach Merge auf `main`.
- #51 und #50 warten auf Sirats Merge (Reihenfolge #51 → #50); danach `main` nachziehen, Zweige `feat/ap-070-e-c1-tipp-schutz`, `feat/ap-070-e-c2-zurueck`, `feat/ap-070-e-c2-fokus` löschen (lokal durch Sirat, Löschung wird Jarvis geblockt), `feat/ap-070-e-d1-hoehe` auf `main` umhängen (rebase).
- F13 (Suchfokus offline bei „+ Neue Bestellung“) weiter offen; Q63 (SW-Update-Strategie) offen — heute war der SW nicht die Ursache; Prüfweg: Asset-Hash im Serverlog. **Q79 neu:** echtes CSS-Pixelmaß des Pilot-Tablets.
- Vorbestehend, nicht Teil von PR 1: zwei offene Eingaben + offline → Kopfleiste bricht um (≈ 75 px Verschiebung); `e2e/lieferung.spec.ts:850` enthält ein Diagnose-`console.log` (fremd); unter der Schwelle bleibt `.panel` weiß mit 24 px (Prototyp-Abweichung, nicht angeglichen); Media-Grenzen in px (bei vergrößerter Systemschrift weniger als zwei Zeilen sichtbar, alles erreichbar).
- AP-078 (Adresse weich) angelegt, Ansage für Code steht aus. Vault-Auftrag „Markteintritt 29.10. → Termin offen“ weiter offen.

## Nächster Schritt

1. Sirat öffnet am Tablet (Chrome, quer, Tastatur zu) **https://192.168.178.54:8443/messen.html** (Server `serve-geraet` muss laufen: `preview_start serve-geraet`; die Datei liegt in `apps/web-staff/dist/`, nach einem neuen Build ggf. neu kopieren aus `C:\Users\sirat\AppData\Local\Temp\claude\C--Users-sirat-Projekte-fluvo\ceff2cc8-a897-4bfc-9461-2ca60d3881c4\scratchpad\messen\index.html` — oder die sechs Zeilen neu schreiben: `innerWidth/innerHeight`, `visualViewport`, `screen`, `devicePixelRatio`, `(display-mode: standalone)`, `matchMedia('(width > 1100px) and (height > 520px)')`) und meldet die Werte — einmal ohne, einmal mit offener Tastatur (dafür reicht die App: Suchfeld tippen, dann in der Messseite den `visualViewport`-Wert nicht messbar → Tastaturhöhe aus dem Screenshot schätzen).
2. Mit den Werten: `PILOT` in `e2e/hoehe-tablet-pilot.spec.ts` und die drei Schwellen in `styles.css` prüfen; Tests zuerst (rot am echten Maß), Bau, `pnpm check` + `FLUVO_E2E_PORT=4179 pnpm test:e2e`, Vorführung mit der Checkliste im AP (Punkte 2–8).
3. Nach Sirats „passt“: Commit (Code, Tests, Doku getrennt), PR auf `main` (wenn #50 drin) mit Merge-Hinweis; AP-Status, dann **E-d1 PR 2 Modus „Tastatur offen“** (`keyboard-open.ts`, Klasse `kb-open`, NavBar aus — F14, Zettel bleibt — F15) mit `tdd-guide`.

## Retrospektive (ADR 0018)

- **Gut:** Die Prüfrunden ohne Vorwissen haben drei Dinge gefangen, die der Bauer selbst für fertig hielt — Scrollbereiche auf 0 px, Pilotmaß passt nicht, Meldung verschiebt die Seite; jede Nacharbeit begann mit roten Tests, keine Testaussage wurde stillschweigend geschwächt.
- **Gebremst:** Wir haben den ganzen Tag gegen ein Gerätemaß gebaut, das aus einer Playwright-Vorlage stammt, nicht vom Tablet — die Vorführung scheiterte an der ersten Zeile. Dazu zwei gestapelte PRs, die in den Basis-Zweig gingen, und vier Prüfrunden mit jeweils vier Agenten (teuer).
- **Ändern:** Vor jeder Layout-Scheibe für das Tablet zuerst die echten Viewport-Werte vom Gerät holen (Messseite als festes Werkzeug unter `tools/`, nicht in `dist/`) und sie als Konstante im Repo führen (`e2e/pilot-device.ts`); Playwright-Vorlagen nur als Zweitmaß. Gestapelte PRs: Jarvis hängt sie nach dem Merge des unteren selbst um. **ADR-Vorschlag:** „Pilotgerät als gemessene Konstante“ — kleiner ADR, sobald die Werte da sind.

WIP-Limit: 2 APs `in Arbeit` (AP-070 Bau, AP-001/AP-025 pausiert/freigegeben) — eingehalten. Zeitbox: kein Konzeptstück betroffen (Code-Scheibe).

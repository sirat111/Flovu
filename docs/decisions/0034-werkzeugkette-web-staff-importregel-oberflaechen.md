# 0034 · Werkzeugkette für `apps/web-staff` und Importregel für Oberflächen-Apps

- **Status:** angenommen (Sirat, 2026-10-19 — Freigabe des Plans von AP-061 samt dieser Werkzeugkette und der Importregel für alle Oberflächen-Apps)
- **Datum:** 2026-10-19
- **Stufe:** [STACK] — Ergänzung zu ADR [0017](0017-werkzeug-grundlagen-monorepo.md) (Werkzeug-Grundlagen), [0020](0020-abhaengigkeitsrichtung-core-db.md) (Schichtregeln in dependency-cruiser) und [0028](0028-qualitaetswerkzeuge-lint-check-ci.md) (`pnpm check`). Keine Stack-Änderung: setzt den Tech-Stack Briefing §4 für die erste Browser-Oberfläche um.
- **Entschieden von:** Sirat, 2026-10-19 (AP-061, Phase 2+3; Folgen und tatsächlicher Bau vom `architect` geprüft)

## Anlass

Mit AP-061 (`docs/arbeitspakete/AP-061-web-staff-geruest.md`) entsteht die erste Browser-Oberfläche `apps/web-staff` (Annahme-PWA). Das Repo war bisher reines Node/TypeScript-Backend: die Root-`tsconfig` prüft mit NodeNext und nur Node-Typen, ESLint trägt eine gezielte TypeScript-Liste ohne React, Vitest kennt nur `unit` und `db`, und `.dependency-cruiser.cjs` sichert Modulgrenze und Schichtung für `packages/*`, aber nicht für Apps. Eine Oberfläche braucht DOM- und JSX-Typen, React-/Barrierefreiheits-Lint, eine jsdom-Testumgebung und eine klare Importgrenze, damit eine Oberflächen-App nie den Kern (`@fluvo/core`/`@fluvo/db`, die `pg` hereinziehen) in das Client-Bundle zieht. Diese Werkzeug- und Grenz-Entscheidungen werden hier festgehalten, weil sie jede weitere Oberflächen-App binden und sonst nur im Arbeitspaket verstreut stünden.

## Entscheidung

1. **Eigene App-`tsconfig`, zwei `tsc`-Läufe in `typecheck`.** `apps/web-staff/tsconfig.json` erbt von `tsconfig.base.json`, setzt aber `lib: ["ES2022","DOM","DOM.Iterable"]`, `jsx: "react-jsx"`, `module: "ESNext"`, `moduleResolution: "bundler"` und `types: ["node","vite/client"]`. Die Root-`tsconfig` **schließt `apps/web-staff/**` aus**; `pnpm typecheck` ruft beide Läufe: `tsc -p tsconfig.json --noEmit && tsc -p apps/web-staff/tsconfig.json --noEmit`. So prüft jede Datei unter ihrer passenden Auflösung (Backend NodeNext/Node, Oberfläche Bundler/DOM).
2. **ESLint: React, Hooks und Barrierefreiheit nur für die App.** `eslint-plugin-react` (flat `recommended` + `jsx-runtime`), `eslint-plugin-react-hooks` (`recommended-latest`) und `eslint-plugin-jsx-a11y` (`recommended`) laufen über ein Datei-Muster **nur auf `apps/web-staff/**/*.{ts,tsx}`**; der Rest des Repos behält die gezielte TypeScript-Liste aus ADR 0028 (jetzt auch auf `.tsx` angewandt). Die React-Version ist **fest auf `19.3` gesetzt** statt `detect`, weil die Auto-Erkennung von `eslint-plugin-react` das in ESLint 10 entfernte `context.getFilename()` ruft und abstürzt.
3. **Drittes Vitest-Projekt `web-staff` mit jsdom.** Neben `unit` und `db` läuft ein Projekt `web-staff` in `environment: 'jsdom'` mit dem React-Plugin über die Komponententests `apps/web-staff/**/*.test.tsx`; `setupFiles` leert nach jedem Test den jsdom-Baum (bewusst ohne `@testing-library/jest-dom`). `pnpm test` fährt `unit` **und** `web-staff` (beide ohne DB), `pnpm test:db` nur `db`. Die übrigen App-Tests (`.test.ts`: Modulgrenze, Design-System, Schriften, PWA) laufen im `unit`-Projekt.
4. **Werkzeug-Pakete im Root, Laufzeit- und App-Werkzeuge im App-Paket.** Im Root liegen die geteilten Werkzeuge: `vite`, `@vitejs/plugin-react`, `jsdom`, `eslint-plugin-react`, `eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y`. `apps/web-staff` deklariert als `dependencies` `react`, `react-dom`, `@fluvo/schemas` und als `devDependencies` `@types/react`, `@types/react-dom`, `@testing-library/react` sowie `vite-plugin-pwa`.
5. **Importregel als Positivliste für Oberflächen-Apps (`app-allowed-deps`).** Neue `.dependency-cruiser.cjs`-Regel: Apps unter `apps/*` **außer `apps/api`** (negatives Lookahead) dürfen nur eigene App-Dateien, `@fluvo/schemas` (Zod/Typen), npm-Pakete und Node-Builtins importieren — **nie `@fluvo/core` oder `@fluvo/db`** und kein anderes Repo-Paket. Das ist Briefing-Regel 2 sinngemäß für Apps; `apps/api` bleibt die Backend-Ausnahme (einziger Ort mit Kern-/DB-Zugang). Der depcruise-Resolver kennt zusätzlich `.tsx`/`.jsx`. **Zweite Regel `app-src-no-node-builtins`:** Browser-Code unter `src/` einer Oberflächen-App darf **keine Node-Builtins** importieren (dort läuft kein Node; ein solcher Import wäre Server-Code im Browser). Ausgenommen sind Testdateien (`*.test.ts`/`*.test.tsx`, auch unter `src/`) und alles außerhalb von `src/` wie `vite.config.ts`. Beide Regeln haben die Schwere `error` und sind mit Fixtures getestet.
6. **Design-System direkt aus `docs/` per Alias, keine Kopie.** `vite.config.ts` setzt den Alias `@fluvo-ds` auf `docs/konzept/oberflaechen/design-system/`; `src/styles.css` importiert `@fluvo-ds/tokens.css` und `@fluvo-ds/bausteine.css` und enthält sonst nur Seitenlayout und Token-Variablen — keine festen Farbwerte, keine zweite Kopie der Tokens (ADR 0032: eine Quelle der Wahrheit). Der Dev-Server (`server.fs.allow`) darf nur App-Wurzel und Design-System-Ordner lesen.
7. **Markenschrift Nunito selbst gehostet.** Vier Gewichte (500/600/700/800) als lokale `woff2` unter `src/fonts/` mit eigenen `@font-face`-Regeln (`font-display: swap`) und der Lizenz `OFL.txt` — **kein Abruf bei Google** (DSGVO).
8. **PWA-Grundgerüst ohne Inline-Skript und ohne Schreib-Warteschlange.** `vite-plugin-pwa` erzeugt Manifest (`name`/`short_name` fluvo, `lang: de`, `display: standalone`, Symbole 192/512 inkl. maskable) und Service Worker. Der SW cacht **nur die statische App-Hülle** (precache über `globPatterns`); **keine `runtimeCaching`-Regel**, also keine API-Antworten im Cache und keine Outbox/Schreib-Warteschlange (ADR [0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md), Papier-Betrieb bei Ausfall). Navigations-Fallback auf `index.html`, aber `/api/*` per Denylist ausgenommen. `injectRegister: false`; die Registrierung passiert in einer **eigenen Datei** (`src/pwa/register.ts`) über die native `navigator.serviceWorker.register('/sw.js')` mit `.catch`/`console.error` — **kein Inline-Skript**, damit AP-062 eine strenge Content-Security-Policy setzen kann. Registriert wird **nur im gebauten Stand** (`import.meta.env.PROD`), weil `sw.js` erst beim Build entsteht; ist die Seite beim Aufruf schon fertig geladen, sofort, sonst einmalig beim `load`-Ereignis.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Eigene App-`tsconfig` + zweiter `tsc`-Lauf** (gewählt) | Backend bleibt NodeNext/Node-only; Oberfläche bekommt DOM/JSX/Bundler, ohne die strengen Grenzen des Repos aufzuweichen | zwei `tsc`-Läufe statt einem; App aus dem Root-Lauf ausgeschlossen |
| Eine gemeinsame `tsconfig` mit DOM + Node für alles | ein Lauf | DOM-Globals leckten in Backend-Code; schwächt die Grenze |
| **React-/a11y-Lint nur auf App-Muster** (gewählt) | kein Rauschen im Backend; Oberfläche bekommt Hooks-/Barrierefreiheits-Prüfung | drei Plugins mehr; Peer-Bereich nennt ESLint 10 noch nicht (siehe Folgen) |
| **Positivliste `app-allowed-deps`** (gewählt) | Oberfläche kann `pg`/Kern gar nicht erst in das Client-Bundle ziehen; spiegelt Regel 2 für Apps | `apps/api` muss als Ausnahme ausgenommen werden |
| App hängt wie `apps/api` an `@fluvo/core` | wiederverwendbare Logik | zieht `pg` und Kern in den Browser; Bruch von Regel 5/10 |
| **Design-System per Alias aus `docs/`** (gewählt) | eine Quelle der Wahrheit (ADR 0032), kein Drift | Build/Dev brauchen Lesezugriff außerhalb des App-Ordners (`server.fs.allow`) |
| Tokens in die App kopieren | einfacher Build | zweite Kopie der Wahrheit — widerspricht ADR 0032 |
| **SW-Registrierung nativ in eigener Datei** (gewählt) | kein Inline-Skript (CSP-fähig), kein zusätzliches Paket im Bundle | `virtual:pwa-register` nicht genutzt; Registrierungslogik selbst gepflegt |
| PWA mit `runtimeCaching`/Outbox | Offline-Weiterarbeit | widerspricht ADR 0013 (Papier bei Ausfall); mehr bewegliche Teile |

## Folgen

- **Einfacher:** jede weitere Oberflächen-App erbt Werkzeugkette und Importgrenze ohne neue Werkzeug-Fragen; die Grenze zum Kern ist maschinell (depcruise) statt nur per Review gesichert; Design-System und Schrift bleiben an einer Stelle.
- **Nachgezogen im Bau:** Root-`package.json` (Skripte `typecheck` mit zwei Läufen, neue devDependencies), `eslint.config.mjs` (App-Block), `vitest.config.ts` (Projekt `web-staff`), Root-`tsconfig.json` (App ausgeschlossen), `.dependency-cruiser.cjs` (Regeln `app-allowed-deps` und `app-src-no-node-builtins`, Resolver um `.tsx`/`.jsx`). Alles bleibt im Gate `pnpm check` (ADR 0028). `pnpm test` wird etwas langsamer, weil ein Test die App wirklich baut und das Ergebnis prüft (kein Inline-Skript, keine Google-Adresse, kein `docs/`-Pfad).
- **Abhängigkeit zu klären (Q für Jarvis/Sirat):** `eslint-plugin-react@7.37.5` und `eslint-plugin-jsx-a11y@6.10.2` nennen ESLint 10 nicht in ihrem Peer-Bereich (nur bis `^9`); sie laufen gegen das einzige installierte ESLint 10.12.0, pnpm warnt. Die feste React-Version (Punkt 2) umgeht den Absturz. Bestätigen, dass dieser Weg akzeptiert ist, oder eines der Plugins zurückstellen.
- **Später (AP-062):** strenge CSP ohne Inline-Skripte (durch `injectRegister: false` vorbereitet), echter Server-/HTTPS-Aufbau und ggf. erweiterte `server.fs.allow`-Pfade.

## Abweichungen zwischen Plan und tatsächlichem Bau

Der ADR beschreibt den tatsächlichen Bau; wo er vom Plan abweicht, gilt der Bau:

1. **`vite-plugin-pwa` liegt im App-Paket, nicht im Root** (Plan: „Werkzeug-Pakete im Root"). Nur die App-Vite-Config nutzt es; im Root war `workbox-window` nicht zum Client-Bundle auflösbar (pnpm). Alle übrigen Werkzeuge liegen wie geplant im Root.
2. **Service-Worker-Registrierung über die native Browser-API** statt `virtual:pwa-register` — letzteres zöge `workbox-window` als weiteres Paket in das Client-Bundle (von Sirat ausgeschlossen). Ergebnis bleibt „kein Inline-Skript". Der zugehörige Test wurde auf die native Registrierung umformuliert (war zuvor echt rot).
3. **Versionen:** `@vitejs/plugin-react@5.2.0` (6.x fordert vite ^8) und `vite-plugin-pwa@1.x` (2.0.0 macht workbox zu reinen Peers) — jeweils die zu vite 7 passende Linie, kein Paketwechsel.
4. **Feste React-Version `19.3` im ESLint-App-Block** statt `detect` (Absturz in ESLint 10, siehe oben) — Konfiguration des freigegebenen Pakets, kein Paketwechsel.
5. **`.dependency-cruiser.cjs`-Resolver um `.tsx`/`.jsx` ergänzt**, sonst blieb `./App` unauflösbar und fiel fälschlich aus der Positivliste.
6. **Nachbesserungen aus der Prüfung (Phase 4):** zweite Regel `app-src-no-node-builtins` (Hinweis `security-reviewer`); Registrierung des Service Workers auch bei schon geladener Seite und nur im gebauten Stand (Hinweise `react-reviewer`, `silent-failure-hunter`); Farben der Wortmarke über CSS statt SVG-Attribute (Hinweis `a11y-architect`); Prüfung des gebauten Ergebnisses und strengere Prüfungen gegen Token-Kopien und feste Farben (Kritiker).

## Wann neu bewerten

- Wenn `eslint-plugin-react`/`-jsx-a11y` ESLint 10 im Peer-Bereich tragen (dann `detect` wieder möglich, Peer-Warnungen weg).
- Wenn `@vitejs/plugin-react` 6.x / `vite-plugin-pwa` 2.x zusammen mit einem vite-8-Umstieg anstehen (Versionen und Workbox-Peers neu bewerten).
- Wenn eine zweite Oberflächen-App andere Bedürfnisse zeigt (dann prüfen, ob Werkzeug-Pakete und Importregel generisch bleiben oder je App geschärft werden).
- Wenn fluvo doch Offline-Weiterarbeit braucht (ADR 0013 neu bewerten — dann erst `runtimeCaching`/Outbox).
- Wenn TypeScript 7 / eine neue dependency-cruiser-Reihe ansteht (gemeinsam mit ADR 0017 Punkt 4).

## Nachtrag 2026-10-23 (AP-072) — Ansichten über den Pfad, ohne Router

Mit der Seite „Heute“ hat die angemeldete Hülle zwei Ansichten. Bleibt bei der Werkzeugkette dieses ADR: **kein Router-Paket**, keine neue Abhängigkeit.

- **Pfad trägt die Ansicht:** `/` = Übersicht, `/heute` = Heute (auch `/heute/`); jeder andere Pfad fällt auf die Übersicht zurück (`apps/web-staff/src/view-url.ts`). Ein Wechsel schreibt den Pfad per `history.pushState` (kein Neuladen), die Zurück-/Vor-Taste wechselt über `popstate` (`Shell.tsx`). Nur die aktive Ansicht ist eingehängt. Links der Leiste sind echte `<a href>`; nur ein gewöhnlicher Klick wird abgefangen, Strg/Cmd/Umschalt/Alt oder eine andere Maustaste bleiben ein normaler Link (`link-click.ts`). Neuladen auf `/heute` funktioniert, weil Server-Rückfall und Service Worker (`navigateFallback`) `index.html` liefern.
- **Blatt-Adresse `?order=<uuid>` auf beiden Ansichten:** Das offene Detailblatt steht als Query in der Adresse (nur die UUID, nie Personendaten). Öffnen legt einen eigenen Verlaufseintrag an, die Zurück-Taste schließt; Neuladen mit der ID öffnet es wieder. „In der Übersicht bearbeiten“ springt per `pushState('/?order=<uuid>')` von „Heute“ in die Übersicht, die ihr Blatt wie bisher aus der Adresse öffnet.
- **Titel und Fokus je Ansicht:** `document.title` nennt die Ansicht („Bestellungen · fluvo“, „Heute · fluvo“; ohne Hülle „fluvo“, WCAG 2.4.2). Nach jedem Wechsel steht der Fokus auf der Hauptüberschrift der neuen Ansicht — außer ein Dialog hält ihn gerade.

**Wann neu bewerten:** sobald eine dritte Ansicht mit eigenen Unteradressen oder Rollen-abhängigen Pfaden kommt (Inhaber-Bereich) — dann prüfen, ob ein Router-Paket weniger bewegliche Teile hat als die eigene Lösung.

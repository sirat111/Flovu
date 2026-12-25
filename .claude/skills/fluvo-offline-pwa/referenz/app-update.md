# Service Worker und Übernahme einer neuen App-Fassung

Pfade meinen `apps/web-staff/src/`. Das Tablet läuft dauerhaft als installierte App; ohne eigenes Zutun bliebe eine alte Fassung beliebig lange aktiv (Q63: gebaut, Test am Pilot-Tablet und Sirats Bestätigung der Strategie stehen aus).

## Service Worker (`pwa/pwa-config.ts`, `vite.config.ts`)

- Erzeugt von `vite-plugin-pwa` (Workbox) beim Build als `sw.js`. **Vorab gecacht wird nur die App-Hülle** (`globPatterns`: js, css, html, Schriften, Icons, Manifest). Keine `runtimeCaching`-Regel: keine API-Antworten im Cache, keine Schreib-Warteschlange (ADR 0013).
- `navigateFallback: 'index.html'`, aber `/api/*` steht auf der Ausschlussliste und wird nie aus dem Cache beantwortet.
- **Kein `clientsClaim`, `skipWaiting` nur auf die Nachricht `SKIP_WAITING`** — abgesichert am gebauten `sw.js` in `test/build-output.test.ts`. Wer die Workbox-Optionen ändert, hält diesen Test grün.
- `injectRegister: false`: das Plugin fügt kein (Inline-)Skript ein. Registriert wird in `pwa/register.ts` über die native Browser-API (kein `workbox-window`), erst nach `load`, und nur im gebauten Stand (`import.meta.env.PROD` in `main.tsx`) — im Entwicklungsserver gibt es kein `sw.js`.
- Der Bau legt neben jede js-, css- und html-Datei eine `.br`- und eine `.gz`-Fassung; der Server gibt sie heraus (ADR 0035, Nachtrag 2026-12-25). Wer `dist` von Hand ändert (Ende-zu-Ende-Tests), entfernt sie mit: `e2e/neue-fassung.ts`.
- Farben im Manifest sind feste Hex-Werte; ihr Gleichlauf mit `tokens.css` ist in `test/pwa.test.ts` abgesichert.
- Strenge CSP (ADR 0035): kein Inline-Skript, kein `eval`. Deshalb stellt `zod-jitless.ts` Zod auf `jitless`, als allererster Import in `main.tsx`.

## Übernahme (`pwa/app-update.ts`, `pwa/browser-app-update.ts`)

Ablauf: `waiting` (neue Fassung installiert) → `activating` (`SKIP_WAITING` geschickt) → `due` (neue Fassung aktiv, Seite noch alt) → `reloading`.

- **Geprüft wird** alle 5 min (`UPDATE_CHECK_MS`) sowie bei Fokus und Rückkehr in den Tab — ein Kiosk-Tablet verliert nie den Fokus, ohne Takt käme nichts an.
- **Erzwungen wird nichts:** kein Zeitlimit, kein Knopf. Aktiviert und neu geladen wird nur, wenn nichts offen ist (`isBusy`) **und** 30 s lang niemand berührt oder getippt hat (`QUIET_BEFORE_UPDATE_MS`). Auch das Neuladen selbst prüft den Leerlauf noch einmal.
- **Was als offen zählt:** jeder gehaltene Merkzettel (`pwa/work-holds.tsx`) und das Absturz-Signal der Eingaben (`new-order/submission-signal.ts` ≠ `none`).
- **Ausnahme:** Steht jemand vor einer Seite, deren Teil fehlt, verlangt sie mit `needNewVersion()` nach der neuen Fassung: sofort fragen, keine Ruhefrist. Gehört die Seite im ersten Lauf noch keinem Service Worker, der aktive hat aber schon alle Teile, lädt sie einmal neu. Offene Arbeit hält auch das auf.
- **Genau ein Neuladen:** `reloading` wird nie wieder verlassen (Schleifenschutz).
- **Wird die Fassung nicht aktiv** (60 s, `ACTIVATION_LIMIT_MS`), versucht die App es höchstens zweimal je Fassung; danach, nach drei gescheiterten Prüfungen und nach drei gescheiterten Installationen in Folge steht `stuck` sichtbar da („Aktualisierung klemmt, bitte melden“), statt nur in der Konsole.

## Nachgeladene Teile (`late/`)

- **Die Startdatei hat eine Größengrenze** (`apps/web-staff/test/start-budget.ts`, geprüft am Bau in `test/build-output.test.ts`). Wird sie gerissen, gehört die neue Seite in einen eigenen Teil, nicht die Grenze nach oben.
- „Neue Bestellung“ und „Ändern“ liegen in `late/order-pages.ts`. `main.tsx` lädt sie gleich nach dem Start; Ansichten nehmen sie nur über `useOrderPages()`. Kein `React.lazy`: Die Seite muss im selben Zug wie der Tipp stehen, sonst öffnet Android die Tastatur nicht. Der Inhaber-Bereich lädt beim Öffnen (`owner/OwnerArea.tsx`).
- Alle Teile stehen im Vorab-Paket des Service Workers und gehen so auch ohne Netz auf (ADR 0013). Fehlen kann einer nur vor dessen erster Installation oder mitten in einer Auslieferung.
- **Eine Stil-Datei für alles** (`cssCodeSplit: false`): Eine gescheiterte Stil-Datei eines Teils fragt der Lader von Vite nie wieder an; die Seite bliebe nach „Erneut versuchen“ ohne Gestaltung.
- Ein Teil gilt nach 15 s als gescheitert (`inTime`); kommt er später doch, steht er da.
- Neu geladen wird über `reloadApp()` (`pwa/reload-app.ts`): von `/neu` aus zur Übersicht, weil die gewählte Bestellart das Neuladen nicht überlebt.
- Kommt ein Teil nicht, zeigt die Ansicht `late/PartMissing.tsx`: Grund, „Erneut versuchen“, was solange von Hand geht, „App neu laden“ nur, wenn nichts offen ist. Solange eine Seite nicht geladen ist, hält sie keinen Merkzettel.
- Tests: Die Seiten sind vorab geladen (`test/setup.ts`); den Zustand davor stellt `test/late-pages-double.ts` her.

## Merkzettel „hier ist etwas offen“ (`pwa/work-holds.tsx`)

- `useWorkHold(aktiv)` in der Komponente oder dem Hook, der die Arbeit hält: offenes Blatt mit Eingabe, laufender Befehl, Bildschirm mit getippten Daten. Layout-Effekt — das Halten gilt ab dem Zeichnen.
- Für Befehle, die das Aushängen der Ansicht überleben: `holds.hold()` und die zurückgegebene Funktion erst am Ende der Anfrage rufen (Vorbild `orders/use-command-lock.ts`).
- Die App sucht nicht im DOM nach offener Arbeit. Ein offenes Blatt, das nur liest (kommt per `?order=` wieder), muss nicht halten; eines mit Eingabe schon. **Neue Blätter, Formulare und Befehle brauchen ihren eigenen Aufruf** — sonst lädt die App mitten in der Eingabe neu.
- Vorbilder: `orders/OrdersView.tsx` (`useLayerHold(layer)`), `owner/OwnerStaff.tsx` (`sheet !== null || busy`), `App.tsx` (Bildschirme vor der Hülle).

## Anzeige (`pwa/AppVersionNote.tsx`)

- Die aktive Fassung steht dezent in der Leiste („Fassung …“); nur sie belegt, was die App wirklich zeigt — der Asset-Hash im Serverlog nicht. Kennung aus `FLOVU_APP_VERSION` oder dem Git-Stand, sonst `dev` (`pwa/app-version-source.ts`; ein unbrauchbarer gesetzter Wert bricht den Bau ab).
- Daneben still sichtbar: Fassung wartet auf das Ende offener Arbeit, App lädt gleich neu, Übernahme klemmt. **Angesagt** wird nur die Ankündigung des Neuladens, höflich und höchstens alle 5 min (ein Vorleser im Lesemodus schickt keine Tastenereignisse; WCAG 2.2.1).
- Bildschirme vor der Hülle haben keine Leiste; dort steht der Stand über `LooseUpdateNote`, nur wenn es etwas zu sagen gibt.

## Tests

- **Einheit:** `pwa/app-update.test.ts` gegen die schmalen Schnittstellen `UpdateContainer`/`UpdateRegistration`/`UpdateWorker`, Takt und Fristen hereingereicht; `App.update-holds.test.tsx` und `App.update-notice.test.tsx` mit `test/update-status-double.ts`; `test/register-sw.test.ts`.
- **Bau:** `test/build-output.test.ts` prüft das gebaute `sw.js`.
- **Ende-zu-Ende:** `e2e/app-fassung.spec.ts`, `e2e/teil-datei-fehlt.spec.ts`.
- Beim lokalen Prüfen eines Neubaus gilt die sichtbare Fassungskennung; Hinweise zum Neuladen stehen in `docs/entwicklung.md`.

# AP-244 · Gemeldete Lücken in Bau- und Prüfwerkzeugen schließen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-18 · **Zuletzt geändert:** 2026-12-23
- **Herkunft:** Vorschlag Jarvis (Nebenfund aus AP-243)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-18 (nur `pnpm-lock.yaml` und eine Regel in `pnpm-workspace.yaml`, kein Produktcode)
- **Phase:** Sichern
- **Rang:** 3.61 — Risiko: bei uns nicht ausnutzbar, aber elf Meldungen (eine „kritisch“) überdecken jede neue, echte; kleiner Eingriff
- **Epic:** —
- **In Arbeit seit:** 2026-12-18 · **Fertig am:** 2026-12-23

## Ziel

> Als Betreiber will ich, dass die Sicherheitsprüfung auch für die Bau- und Prüfwerkzeuge nichts meldet, damit eine neue, echte Lücke sofort auffällt.

Bau- und Prüfwerkzeuge sind Programme, die nur beim Entwickeln laufen (Code prüfen, Tablet-App bauen), nicht im Server. `pnpm audit` ohne `--prod` meldet dort elf Lücken in sechs mitgezogenen Paketen. Keine ist bei uns ausnutzbar; behoben werden sie, damit die Liste leer ist.

**Vorführung:** Sirat sieht `pnpm audit` ohne Meldung, die grüne Prüfkette und die gebaute Tablet-App mit unveränderter Liste der vorab gespeicherten Dateien.

## Einordnung

- **Berührt:** [STACK] nichts — ESLint, Vite und `vite-plugin-pwa` bleiben in ihrer Fassung, es ändern sich nur mitgezogene Pakete · [OFFEN] nichts
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Produktcode, die Produktivkette (AP-243), Vite 8 (AP-091), `vite-plugin-pwa` 2

## Bewertung und Wege

Bewertet auf `main` @ `1477a8b1` am 2026-12-18; gebaut auf `1da2e4a5`, die Sperrdatei ist dort dieselbe. `pnpm audit` zählt zwölf Einträge: elf in Werkzeugen, einer in der Produktivkette (`semver` 7, AP-243 — dieselbe Meldung wie bei `semver` 6, je Linie gezählt).

**Was für alle sechs Pakete gilt.**

- Unser eigener Code benutzt keins der Pakete (Suche im Repo ohne Treffer).
- Nichts davon liegt in einem Laufzeit-Image. Das `Dockerfile` installiert für `app`, `ops` und `backup` mit `--prod` (Stufen `prod-deps`, `backup-deps`); aus den Bau-Stufen kommen nur die fertigen Ordner `apps/web-staff/dist` und `apps/web-operator/dist`. `pnpm audit --prod` meldet außer `semver` 7 nichts. `tools/image-check/image-check.mjs` führt die Liste der Werkzeuge, die in keinem Image liegen dürfen.
- Die Werkzeuge bekommen nur Dateien und Einstellungen aus dem Repo. Auf GitHub laufen sie unter Linux (`ubuntu-24.04`), nur bei `pull_request` (nicht `pull_request_target`), mit Leserecht und ohne hinterlegte Geheimnisse; Läufe von Erst-Beitragenden brauchen eine Freigabe. Ein Pull Request von außen bestimmt in seinem eigenen Lauf ohnehin Skripte und Tests; die Lücken geben ihm nichts dazu. Die Bau-Stufe im `Dockerfile` läuft unter Linux und ohne Netz (`--network=none`).

**Je Paket.**

| Paket | Meldungen | Kommt über | Bei uns ausnutzbar |
|---|---|---|---|
| `cross-spawn` 7.0.6 | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) (kritisch), [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) (hoch), [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) (hoch) | `eslint` 10.16.0; `workbox-build` > `glob` 11 > `foreground-child` | nein |
| `glob` 11.1.0 | [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) (mittel) | `vite-plugin-pwa` > `workbox-build` 7.4.1 | nein |
| `minimatch` 10.2.6 | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) (mittel) | `glob` 11.1.0 | nein |
| `minimatch` 11.0.9 | [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w) (niedrig) | `eslint`, `@eslint/config-array`, `@typescript-eslint/typescript-estree` | nein |
| `semver` 6.3.1 | [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) (mittel) | Babel (über `@vitejs/plugin-react`, `eslint-plugin-react-hooks`, `workbox-build`), `eslint-plugin-react` | nein |
| `serialize-javascript` 7.1.2 | [GHSA-m5mm-p8h7-m29v](https://github.com/advisories/GHSA-m5mm-p8h7-m29v) (niedrig) | `workbox-build` > `@rollup/plugin-terser` | nein |
| `terser` 5.51.2 | [GHSA-6jpm-p5cq-9q44](https://github.com/advisories/GHSA-6jpm-p5cq-9q44) (mittel) | `@rollup/plugin-terser`; `vite` (wahlweise) | nein |

Belege, Pfade jeweils im installierten Paket:

- **`cross-spawn`** startet andere Programme. Die Lücken wirken nur unter Windows und nur, wenn ein fremd bestimmtes Argument an ein Programm geht, das über `cmd.exe` läuft. ESLint ruft `cross-spawn` an vier Stellen auf, jede hinter einem eigenen Schalter: `--init` und `--mcp` (`bin/eslint.js:175`, `:185`) und `--env-info` (`lib/shared/runtime-info.js:53`) mit festen Argumenten, `--inspect-config` (`lib/cli.js:269`) mit dem Pfad der Einstellungsdatei und dem Arbeitsordner. `pnpm lint` setzt keinen dieser Schalter, im Repo kommt keiner vor; Dateinamen aus dem Repo erreichen `cross-spawn` nicht. `glob` 11 bindet `foreground-child` nur in sein Kommandozeilen-Programm ein (`dist/esm/bin.mjs`); `workbox-build` ruft nur die Funktion `globSync` auf (`build/lib/get-file-details.js:23`). Vermutung, nicht nachgestellt: Angreifbar wäre nur, wer von Hand `eslint --inspect-config` in einem Ordner startet, dessen Pfad Zeichen wie `&` oder `%` enthält.
- **`glob` 11.1.0** sucht Dateien nach Muster. Die eine Meldung braucht einen Abbruch-Geber (`signal`) bei der asynchronen Suche, die andere ein absolutes Ausschlussmuster und geschweifte Klammern im Ordnerpfad. `workbox-build` sucht synchron, ohne `signal` und mit Mustern relativ zum Bau-Ordner (`get-file-details.js:23`, `generate-sw.js:69`). Folge wäre höchstens eine falsche Liste vorab gespeicherter Dateien.
- **`minimatch` 10.2.6** braucht ein Muster aus fremder Hand oder den Aufruf von `escape()` mit fremdem Text. Die Muster stehen fest in `apps/web-staff/src/pwa/pwa-config.ts`; `glob` 11 reicht `escape()` nur weiter und ruft es selbst nicht auf (`dist/commonjs/index.js`).
- **`minimatch` 11.0.9** braucht Optionen aus ungeprüftem JSON mit dem Schlüssel `__proto__`. ESLint übergibt feste Konstanten (`lib/eslint/eslint-helpers.js:210`; `@eslint/config-array` `dist/esm/index.js:251`). `typescript-estree` nicht gelesen.
- **`semver` 6.3.1** braucht einen Versionsbereich aus fremder Hand mit rund 16.000 Zeichen; Folge wäre nur ein langsamer Bau. Die Bereiche stehen im Code von Babel und seinen Plugins (`@babel/core` `lib/config/files/module-types.js:47`, `lib/config/helpers/config-api.js:67`) und von `eslint-plugin-react` (`lib/util/version.js:177`). Stichprobe, nicht jede Stelle gelesen.
- **`serialize-javascript` 7.1.2** braucht eine Funktion mit gefälschtem Quelltext, deren Ausgabe in eine HTML-Seite eingebettet wird. `@rollup/plugin-terser` reicht damit nur die festen Einstellungen aus `workbox-build` an einen Arbeits-Thread weiter (`dist/cjs/index.js:144`; `workbox-build` `build/lib/bundle.js:57`).
- **`terser` 5.51.2** verkleinert JavaScript. Die Lücke braucht eine mitgegebene Quellkarte (`sourceMap.content`); Folge wäre Quelltext in der Ausgabe. `@rollup/plugin-terser` gibt keine mit, und Quellkarten sind aus: `vite-plugin-pwa` (`dist/index.js:878`) folgt `build.sourcemap`, das `apps/web-staff/vite.config.ts` nicht setzt. Vite selbst lädt `terser` nur bei `build.minify: 'terser'` (`dist/node/chunks/config.js:33251`), was wir nicht setzen. Der Quelltext ist ohnehin öffentlich.

Nicht nachgestellt: kein Angriff wurde ausprobiert. Die Bewertung beruht auf den Meldungstexten und dem Lesen des installierten Codes.

**Wege.** A und B sind in einer Kopie außerhalb des Repos durchgespielt (nur die Sperrdatei, nichts installiert).

| Weg | Was sich ändert | Behebt | Risiko |
|---|---|---|---|
| **A · Sperrdatei auffrischen (Empfehlung)** | `pnpm --filter fluvo --filter @fluvo/web-staff update cross-spawn semver minimatch serialize-javascript terser --lockfile-only`. Im Probelauf: `cross-spawn` 7.0.6 → 7.1.2, `semver` 6.3.1 → 6.3.2, `serialize-javascript` 7.1.2 → 7.1.5, `terser` 5.51.2 → 5.51.4; `minimatch` 11.0.9 entfällt, ESLint nutzt das vorhandene 11.0.13. Kein weiteres Paket ändert sich, die Produktivkette bleibt unberührt. | 7 von 11, darunter „kritisch“ und beide „hoch“ | Gering. Alle neuen Fassungen liegen in den Bereichen, die die Werkzeuge selbst verlangen. `terser` verkleinert den Service Worker: Bau und Ergebnis vergleichen. |
| **B · Regel für `glob` unter `workbox-build` (Empfehlung, zusammen mit A)** | Eine Zeile in `pnpm-workspace.yaml` neben der Regel für `@fastify/static`: `'workbox-build>glob': '^14.0.6'`. Im Probelauf nutzt `workbox-build` dann `glob` 14.0.9, das schon im Server läuft; acht Pakete entfallen (`glob` 11.1.0, `minimatch` 10.2.6, `foreground-child` und fünf weitere), keins kommt dazu. | die übrigen 4 | Mittel bis gering. `workbox-build` 7.4.1 verlangt `glob` 11; der Sprung auf 14 ist vom Hersteller nicht freigegeben und trifft die Liste der vorab gespeicherten Dateien der Tablet-App. Vorab-Beleg: Auf einem vorhandenen Bau liefern `glob` 11.1.0 und 14.0.9 für unser Muster dieselben 14 Dateien. Dauerregel: entfernen, sobald `workbox-build` selbst `glob` ab 14.0.6 verlangt. |
| C · Werkzeuge heben | ESLint 10.17.0 oder `vite-plugin-pwa` 2.0.0. | nichts | Löst es nicht: ESLint 10.17.0 verlangt weiter `cross-spawn` `^7.0.6`, `vite-plugin-pwa` 2.0.0 weiter `workbox-build` `^7.4.1`. Das ist die neueste Fassung, sie verlangt `glob` `^11.0.1`, und für `glob` 11 gibt es keine behobene Fassung. |
| D · Liegen lassen | Nichts. | nichts | Vertretbar, weil nicht ausnutzbar und kein Tor blockiert. Preis: elf Meldungen, eine davon „kritisch“, in jedem `pnpm audit`; eine neue Lücke fällt daneben nicht auf. |

**Reihenfolge.** AP-243 ändert benachbarte Zeilen in `pnpm-lock.yaml`: Wer als Zweiter mergt, frischt die Sperrdatei auf dem neuen Stand von `main` neu auf.

**Soll die Prüfung auf GitHub auch die Werkzeuge prüfen?** Vorschlag: nicht als Tor. `ci.yml` prüft bewusst nur die Produktivkette ab „hoch“. In den Werkzeugen stecken rund fünfmal so viele Pakete (631 gegen 122). Allein im Dezember kamen dort drei Meldungen „hoch“ oder „kritisch“ dazu, und für `glob` 11 gibt es keine behobene Fassung: Ein Tor hätte jeden Pull Request gesperrt, bis eine Regel geschrieben ist. Stattdessen zwei Hinweise ohne Sperre:

1. `/verify` zeigt zusätzlich `pnpm audit` ohne `--prod`; ab „hoch“ schlägt Jarvis ein Arbeitspaket vor. Eine Zeile in `.claude/commands/verify.md`.
2. Dependabot-Meldungen auf GitHub einschalten (heute aus). Sie melden auch Lücken in mitgezogenen Paketen, die die wöchentlichen Dependabot-Pull-Requests nicht anfassen, kosten keine CI-Minuten und sperren nichts. Einstellung am Repo, Sirats Entscheidung.

## Abnahmekriterien

- [x] `pnpm audit` meldet keine der elf Lücken mehr, auch nicht `semver` 7 aus AP-243 — geprüft am 2026-12-23 auf `main`; ganz leer ist die Liste nicht: Seit 2026-12-22 gibt es eine neue Meldung zu `pnpm` selbst (GHSA-jg5c-8mvg-5wph), sie gehört nicht zu diesem Paket
- [x] Der Diff ändert nur `pnpm-lock.yaml` und eine Regel samt Kommentar in `pnpm-workspace.yaml`; in der Sperrdatei nur die im Probelauf genannten Pakete — geprüft
- [x] `pnpm audit --prod` ohne Meldung aus den Abhängigkeiten; kein Paket der Produktivkette ändert seine Fassung — geprüft; einzige Meldung am 2026-12-23 ist die neue zu `pnpm`
- [x] `pnpm check` grün (im Arbeitsordner: `pnpm check:throwaway`) — geprüft
- [x] Die Tablet-App baut; die Liste der vorab gespeicherten Dateien in `sw.js` ist vor und nach der Änderung gleich — geprüft, der ganze Bau ist bytegleich

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Sperrdatei auffrischen, Regel setzen, Diff, Prüfkette, Bau der Tablet-App |
| 2 | `code-reviewer` | Diff gegenlesen: nur die genannten Pakete, Produktivkette unberührt |
| 3 | `security-reviewer` | Bewertung der Ausnutzbarkeit unabhängig gegenlesen |

## Schritte

1. Zweig `chore/ap-244-werkzeug-luecken` von `main`.
2. Tablet-App bauen und die Liste der vorab gespeicherten Dateien aus `sw.js` festhalten (Vergleichsstand).
3. Weg A, Diff ansehen. Dann Weg B, Diff ansehen.
4. `pnpm audit` und `pnpm audit --prod`.
5. Prüfkette, danach Bau der Tablet-App und Vergleich mit Schritt 2. Schwere Läufe einzeln, nicht neben anderen.
6. Auf Sirats Ansage committen und Pull Request öffnen; den Browser-Lauf fährt die Torprüfung `e2e-gate`.

## Arbeitszyklus

- [x] 1 · Planen — Wege A und B, **Sirat hat freigegeben** am 2026-12-18
- [x] 2 · Testen zuerst — entfällt als neuer Test: kein neues Verhalten; der rote Beleg ist die Meldung von `pnpm audit` vom 2026-12-18
- [x] 3 · Bauen — `pnpm audit` meldet nur noch `semver` 7 (AP-243); Diff wie im Probelauf; Bau der Tablet-App vorher und nachher bytegleich
- [x] 4 · Prüfen — `code-reviewer` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün auf `1da2e4a5` · `security-reviewer`: kein Blocker, Bewertung unabhängig bestätigt · `pnpm audit --prod` meldet nur `semver` 7 (AP-243), unter der Schwelle des Tors · Abweichung: `pnpm test:coverage` nicht gelaufen, weil kein Code geändert ist
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-23

## Braucht von Sirat

- Wahl des Wegs und Ansage, die Abhängigkeiten zu ändern — angefragt 2026-12-18, A und B angesagt am 2026-12-18.
- Entscheidung zu den zwei Hinweisen (`/verify` erweitern, Dependabot-Meldungen einschalten) — angefragt 2026-12-18.
- Ansage für Commit und Pull Request — angefragt 2026-12-18.

## Ergebnis

Gebaut, geprüft und in `main`; die Vorführung hat Sirat am 2026-12-23 bestätigt.

- `pnpm-lock.yaml`: `cross-spawn` 7.1.2, `semver` 6.3.2, `serialize-javascript` 7.1.5, `terser` 5.51.4; ESLint nutzt `minimatch` 11.0.13, `workbox-build` nutzt `glob` 14.0.9; neun Pakete entfallen, keins kommt dazu.
- `pnpm-workspace.yaml`: Regel `'workbox-build>glob': '^14.0.6'` mit Kommentar, wann sie wieder entfällt.
- `pnpm audit` meldet die elf Werkzeug-Lücken nicht mehr. `semver` 7 in der Produktivkette hat AP-243 geschlossen.
- Nicht geprüft: ob die Prüfkette dieselben Tests überspringt wie auf `main`; der Browser-Lauf (fährt die Torprüfung `e2e-gate`).

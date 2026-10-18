# Übergabe 2026-10-18 · Design neu: archiviert, erkundet, „Fokus“ gewählt und gesichert

Sitzung: Jarvis mit Sirat (16.–18.10.) · Zweig `docs/design-archiv` (baut auf `feat/ap-032-artikelnummer-notiz` auf; `main` steht auf `a233e10`) · Commits `76097e9`, `3dd5bec`, `ee6983d`, nicht gepusht · Vorgänger: [2026-10-16-ap032-artikelnummer-notiz.md](2026-10-16-ap032-artikelnummer-notiz.md)

## Erledigt

**Geprüft (Befehle ausgeführt, Dateien gelesen)**

- **Altes Design archiviert** (ADR 0031): Design-Framework, System B/C, AP-012/028/031/036, ADR 0027/0030, Agent `ui-designer`, Befehl `/design`, alte Skills → `docs/archiv/design-2026-10/`. Verweise in CLAUDE.md, Jarvis, Prüf-Agenten, K10, Roadmap, Q53/Q56 nachgezogen.
- **Design-Exploration** für einen Screen (Annahme · Default View = Bestellübersicht, Sirats Wahl): drei Design-Repos (ui-ux-pro-max, impeccable, taste-skill) analysiert und ihre Werkzeuge ausgeführt, 8 Varianten gebaut. Je Variante: taste-Lint 0 Befunde, WCAG-AA-Kontrast (Token-Paare und jeder sichtbare Text), Überlauf und Tippziele bei 1280/800/390/360 px, 5 Zustände (normal, leer, hinweis, offline, Stoßzeit). Echte Fehler gefunden und behoben, unter anderem hängender Hintergrund beim Themenwechsel (1,1:1) und grauer Text auf Rot.
- **Sirat wählt Variante 8 „Fokus“** (18.10., Bewertung 29/30) → **ADR 0032**, **AP-037 fertig (geprüft)**.
- **Design-System als Claude-Design-System „fluvo Fokus“** (privat): Markenbuch, `tokens.json` hell/dunkel (34 Farben), 10 Bausteine mit README und Live-Vorschau, `bundle.css`, Referenz-Screen, Logos aus dem Branding, Titelbild. Sirat: „Das Artifact passt.“
- **Repo enthält nur noch** `docs/konzept/oberflaechen/design-system/tokens.css` + `pruefung/kontrast.mjs` + Kurz-README; `kontrast.mjs` grün (25 Paare × 2 Themen). Tokens Repo ↔ Artifact maschinell abgeglichen: **keine Abweichung**.
- Neuer Skill `fluvo-design-system` (liest das Artifact); lokaler Stand vor dem Artifact archiviert unter `docs/archiv/design-system-fokus-lokal/`.
- **Scan aller Design-Verweise:** veraltete Stellen korrigiert, Tippziele überall einheitlich **52 px / 44 px in Bestellzeilen / 64 px Haupthandlung** (vorher teils 48 px), alle relativen Links geprüft.
- Explorations-Ordner `design-exploration/` und `design-exploration-2/` auf Sirats Wunsch gelöscht (nie committet); Parallelsitzung informiert.

**Ungeprüft**

- Das Artifact habe ich nicht selbst im Browser angesehen (der Artifact-Bereich ist mit dem Browser-Werkzeug nicht erreichbar); gesehen und bestätigt hat es Sirat.
- Ergebnis des `doc-updater` für Roadmap und offene Fragen: siehe Abschnitt „Nachtrag doc-updater“ unten.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Altes Design komplett archivieren, Neuanfang von null | Sirat 16.10. | **0031** |
| Default View der Annahme = Bestellübersicht (nicht die Eingabe von Hand) | Sirat 16.10. | in 0032 (Anlass) |
| Variante 8 „Fokus“ ist Anker für alle Oberflächen | Sirat 18.10. | **0032** |
| Design-System lebt als Claude-Design-System; im Repo nur `tokens.css` + Kontrastprüfung; Werte ändern sich immer an beiden Stellen | Sirat 18.10. | 0032, Nachtrag |
| Ausnahme: Markenfarben, Logo, Tagline aus dem Business Brain dürfen ins private Artifact; sonst nichts Vertrauliches | Sirat 18.10. | 0032, Nachtrag |
| Tippziele 52/44/64 px statt pauschal 48 px | aus „Fokus“, von Sirat mit dem Scan bestätigt 18.10. | 0032, Folgen |

## Geänderte Dateien (die wichtigsten)

- `docs/konzept/oberflaechen/design-system/tokens.css`, `pruefung/kontrast.mjs`, `README.md`
- `.claude/skills/fluvo-design-system/SKILL.md` (neu), `fluvo-accessibility`, `fluvo-offline-pwa`
- `.claude/agents/jarvis.md`, `a11y-architect.md`, `react-reviewer.md`, `code-reviewer.md`; `CLAUDE.md`
- `docs/decisions/0031-…`, `0032-design-system-fokus.md`; `docs/arbeitspakete/AP-037-design-system-fokus.md`, `README.md`
- `docs/konzept/README.md`, `docs/konzept/oberflaechen/README.md`, `docs/roadmap.md`, `docs/open-questions.md`
- Archiv: `docs/archiv/design-2026-10/`, `docs/archiv/design-system-fokus-lokal/`
- Außerhalb des Repos: Artifact „fluvo Fokus“ https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa

## Offen / blockiert

- **Push und PR** von `docs/design-archiv`: wartet auf Sirats Ansage. Der Zweig enthält auch die AP-032-Commits, solange die nicht auf `main` sind.
- **Marke ungeprüft** (Domain, DPMA, EUIPO; Q60) → betrifft nur `--brand-*`-Tokens; wartet auf Sirat.
- **Tablet-Modell beim Piloten** (Q53) und **Druckweg** ohne Handgerät (AP-002).
- **Kein Test mit einer echten Aushilfe** (Q61) — Lesbarkeit, Klickwege, Stoßzeit.
- Beim ersten Oberflächen-Code klären: wohin `bundle.css` im Repo kommt (Q58), Nunito selbst hosten (Q59), Impeccable-Detektor ja/nein (Q56); dazu der Schutz gegen hängende Überblendung bei automatischem Themenwechsel des Geräts.

## Nächster Schritt

Zweiten Screen entwerfen: **„Annahme · Bestellung von Hand“** (FA-05). Vorgehen: neues AP nach `docs/arbeitspakete/_vorlage.md` anlegen (Code: nein), Skill `fluvo-design-system` laden, mit dem Artifact-Werkzeug `project/README.md` und die Bausteine `Button`, `Segmented`, `NowBar`, `Notice`, `Sheet` aus https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa lesen; Inhalt aus `packages/schemas/src/create-order.ts`, `menu.ts`, `delivery-address.ts`, `street.ts` ableiten. Fehlende Bausteine (Suchfeld mit Nummern-Treffern, Warenkorb, Adressfeld mit Straßenvorschlägen, Zeitwahl) **zuerst im Artifact ergänzen** (README + Vorschau + `bundle.css`), neue Farbpaare in `kontrast.mjs` eintragen. Kein Produktionscode ohne Sirats Ansage.

## Retrospektive (ADR 0018)

- **Gut:** Gleiche Daten für alle Varianten und harte Prüfungen (Lint, Kontrast, Überlauf in vier Breiten) machten den Vergleich fair und fanden echte Fehler, bevor Sirat sie sah.
- **Gebremst:** Eine zweite Sitzung arbeitete mit demselben Auftrag im selben Ordner und überschrieb Dateien; außerdem lief die Design-Arbeit über weit mehr als 3 Gesprächsrunden (Archiv → 5 Varianten → Branding → 7/8 → System → Artifact → Scan), also über die Zeitbox. WIP-Limit eingehalten: AP-037 war das einzige AP in Arbeit, jetzt 0 von 2.
- **Ändern:** Vorschlag an Sirat als ADR: Parallele Sitzungen zum selben Auftrag bekommen je einen eigenen Ordner oder Worktree, festgelegt beim Start. Design-Erkundungen bekommen eine eigene Zeitbox, zum Beispiel 2 Runden Erkundung + 1 Runde Wahl, danach ein AP.

## Nachtrag doc-updater (geprüft: Diff angesehen)

- `docs/roadmap.md`: Stand auf 2026-10-18; die K10-Zeile war schon aktuell.
- `docs/open-questions.md`: Stand auf 2026-10-18. **Q56** (Impeccable-Detektor) ist wieder offen, weil es mit ADR 0032 wieder ein Design-System gibt; die Entscheidung fällt im ersten Oberflächen-Code-AP. **Neu:** Q58 (wohin das Bausteine-CSS im Repo kommt), Q59 (Nunito selbst hosten), Q60 (Markenprüfung Domain/DPMA/EUIPO), Q61 (Test mit echter Aushilfe).
- Kein ADR fehlt. Ein Rest ist nicht geändert: Q53 nennt in der Ergänzung vom 15.10. noch die alten Bauteilnamen `ActionBar`/`ItemPicker`; die safe-area-Sorge gilt weiter.

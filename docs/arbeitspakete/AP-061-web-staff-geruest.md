# AP-061 · App-Gerüst, Werkzeuge, Design-System eingebunden

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-10-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060); Bau erst nach Freigabe des Plans
- **Phase:** —
- **Rang:** 2.2 — Notwendigkeit: Fundament für jede Oberfläche des Epics; bündelt die neuen Abhängigkeiten an einer Stelle
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Team will ich ein lauffähiges React-+-Vite-Gerüst für die Annahme mit Werkzeugen, Modulgrenze und eingebundenem Design-System, damit jede weitere Scheibe nur noch Seiten bauen muss.

Danach gibt es `apps/web-staff` mit leerer, gestylter Shell (Seitenaufbau und Platz für die Navigationsleiste), das PWA-Grundgerüst und eine Werkzeugkette, in der `.tsx` in `pnpm check` voll mitläuft. Die App darf nur `@fluvo/schemas` importieren.

**Vorführung:** Sirat öffnet lokal im Browser die leere fluvo-Shell in Markenschrift und Fokus-Farben, einmal hell und einmal dunkel (Graphit), und sieht einen grünen `pnpm check`-Lauf mit dem ersten React-Test.

## Einordnung

- **Berührt:** [STACK] React + Vite als PWA (Briefing §4) · [STACK] Repo-Struktur (Briefing §5.1) · ADR 0017 (Werkzeuge), 0020 (Abhängigkeitsrichtung), 0028 (`pnpm check`), 0032 (Design-System „Fokus") · [FEST] Regel 2 sinngemäß für Apps (nur `@fluvo/schemas`)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Server-Betrieb, HTTPS, Testdaten, Ende-zu-Ende-Tests (AP-062); Anmelden und Übersicht (spätere Scheiben); Schreib-Warteschlange im Service Worker (ADR 0013, später)

## Abnahmekriterien

- [ ] `apps/web-staff` baut mit Vite; `pnpm check` läuft mit `.tsx` grün durch (Typen mit DOM, Lint mit React-Hooks und Barrierefreiheit, Modulgrenzen, Format, Unit-Tests); mindestens ein Komponententest war zuerst rot.
- [ ] dependency-cruiser erlaubt `apps/web-staff` nur `@fluvo/schemas`; ein Negativtest belegt, dass ein Import von `@fluvo/core` oder `@fluvo/db` scheitert.
- [ ] `tokens.css` und `bausteine.css` werden eingebunden, nicht abgeschrieben (Weg nach Sirats Wahl, siehe unten); eine Prüfung belegt, dass es im App-Code keine zweite Kopie gibt.
- [ ] Nunito wird aus dem eigenen Build geladen, kein Abruf eines fremden Servers.
- [ ] Die Shell folgt der Systemeinstellung hell/dunkel; `kontrast.mjs` bleibt grün; `a11y-architect` ohne Blocker.
- [ ] PWA-Grundgerüst: Manifest und Service Worker ohne Schreib-Warteschlange, registriert auf `localhost`.
- [ ] Keine Personendaten und keine Geheimnisse im Build.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; ADR zu Werkzeugen und Importregel für Apps |
| 2 | `tdd-guide` | erster Komponententest und Regeltest für dependency-cruiser zuerst |
| 3 | Skill `fluvo-design-system` | Einbindung der Tokens und Bausteine, Markenregeln |
| 4 | `react-reviewer` | Projektaufbau, PWA-Grundgerüst |
| 5 | `a11y-architect` | Schrift, Kontrast, Tippziele als Grundlage |
| 6 | `security-reviewer` | neue Pakete und Sperrdatei, nichts Geheimes im Build |
| 7 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan mit `planner` und `architect` (Werkzeug-ADR), Sirats Freigabe.
2. Tests zuerst: Komponententest der Shell, Regeltest „nur `@fluvo/schemas`".
3. `apps/web-staff` anlegen; Werkzeugkette erweitern (`tsconfig`, ESLint, Vitest mit `jsdom`, dependency-cruiser); Vite übersetzt das rohe TypeScript aus `@fluvo/schemas`.
4. Design-System einbinden und Nunito lokal ablegen.
5. `/review`, `/verify`, Vorführung, `/handoff`.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch code-reviewer, react-reviewer, a11y-architect, security-reviewer (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-10-19:

- Freigabe der neuen Abhängigkeiten: `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `vite-plugin-pwa`, `@testing-library/react`, `jsdom`, `eslint-plugin-react`, `eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y`, Nunito-Schriftdateien (SIL Open Font License).
- Weg der Einbindung: **direkt** aus `docs/konzept/oberflaechen/design-system/` (wie angesagt; Vite darf dafür den Ordner lesen) **oder** als Workspace-Paket `@fluvo/design-tokens` (Empfehlung der Agenten: `docs/` ist kein Paket; die Dateien würden umziehen und der Prototyp-Ordner wäre betroffen, an dem parallel gearbeitet wird). Empfehlung Jarvis: direkt.

## Ergebnis

Wird beim Abschluss ausgefüllt.

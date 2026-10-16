---
name: fluvo-design-system
description: Design-Tokens von fluvo als eine Quelle — System B nach Impeccable (b-impeccable/DESIGN.md + design.json, ADR 0030); Farbe, Abstand, Typografie, Radius, Schatten als CSS-Variablen, hell und dunkel (-night); Prüfliste für PRs, die Styling berühren; kurzer Audit-Ablauf. Laden, sobald mehr als eine Ansicht existiert oder ein PR Styling berührt.
---

# Design-System: Tokens als eine Quelle

> Abgeleitet aus affaan-m/ECC (MIT), `skills/design-system/SKILL.md`, angepasst für fluvo 2026-09-23; seit 2026-10-16 auf System B umgestellt (ADR 0030).

Wie es **eine** Speisekarte gibt (Regel 9) und **eine** Definition je Datenform (`.claude/rules/typescript.md`), gibt es **eine** Quelle für Gestaltungswerte. Komponenten kennen keine Hex-Werte, keine Pixelzahlen für Abstände, keine eigenen Schriftgrößen — nur Tokens.

## Die eine Quelle

- **Maßgeblich:** `docs/konzept/oberflaechen/varianten/b-impeccable/DESIGN.md` (YAML-Tokens im Kopf + acht Abschnitte mit Named Rules) und `design.json` (Sidecar: Tonrampen, Rollen, was das Token-Schema nicht fasst). Ergänzend `bausteine.md` (Zustände je Baustein) und `pruefverfahren.md` (Prüfung). Herkunft und Lizenz: `HERKUNFT.md`.
- DESIGN.md ist als `PROVISIONAL` markiert: nach dem ersten Bau gilt „Build schlägt Absicht" — DESIGN.md und design.json werden aus dem Gebauten neu abgeglichen. Sobald `tokens.css` existiert, gilt der Code; DESIGN.md wird nachgezogen, nicht umgekehrt.
- Die **gewählte Stimmung** einer Seite (Drei-Stimmungen-Ablauf, `/design`) wird hier zurückgeschrieben; erst dann ist sie Regel.
- **Archiv, nicht mehr maßgeblich:** System A `docs/konzept/oberflaechen/design-system.md` (ADR 0027, AP-028/AP-031: Material-3-Tonstufen, Teal, Archivo). Nur als Referenz lesen.

## Wo die Tokens im Code liegen

- **Ein Paket** für die Staff-PWA: `packages/ui` (falls angelegt) oder `apps/web-staff/src/styles/tokens.css`, solange es nur eine App gibt. Entscheidung beim ersten Styling-PR festhalten; danach nicht wandern lassen.
- Tokens sind **CSS-Custom-Properties** auf `:root`, semantisch nach Rolle benannt wie in DESIGN.md: `--color-counter-ground`, `--color-tile-white`, `--color-ink`, `--color-petrol-deep`, `--color-state-waiting`, `--color-state-waiting-wash` — nicht `--blue-500`.
- Skalen, nicht Einzelwerte: Abstand `--space-xs … --space-3xl` (4/8/12/16/24/32/48 px), Schrift fest in sechs Stufen 14/16/18/20/24/28 px (rem, kein `clamp()`), Radius `--radius-status` 4 · `--radius-mark` 6 · `--radius-control` 8 · `--radius-sheet` 16 · `--radius-count` voll. Was nicht auf der Skala liegt, gibt es nicht.
- Die Website (`apps/site`, Persuade) nutzt dieselben semantischen Namen; je Tenant werden nur Akzent, Logo und Schrift überschrieben — nie das Layout.

```css
:root {
  --color-counter-ground: #eef7f7;
  --color-ink: #081e21;
  --color-petrol-deep: #08464b;
  --color-state-rejected: #a92321;
  --space-sm: 8px;
  --touch-target: 48px;
}
:root[data-theme="dark"] {
  --color-counter-ground: var(--color-counter-ground-night);
  /* jede Rolle auf ihr -night-Geschwister, siehe DESIGN.md „Zuordnung hell zu dunkel" */
}
```

## Hell und dunkel

- Beide Themen sind **vollständig** oder es gibt nur eines. Dunkel ist eine **Neuzuordnung der Rollen** auf die `-night`-Geschwister, keine Invertierung (The Night Remap Rule).
- Umschaltung über `data-theme` auf `:root`, je Gerät. Die **Szene** entscheidet den Ausgangswert, nicht die Kategorie: Annahme und Küche starten hell, Inhaber und Fahrer folgen dem System (The Scene Picks the Theme Rule).
- Jeder Zustands-Token hat in beiden Themen ≥ 3:1 gegen die Fläche, Text ≥ 4,5:1 — gerechnet beim Anlegen (Contrast Evidence in DESIGN.md), nicht später in der Komponente.
- Zustände brauchen zusätzlich Wort und Symbol — Tokens ersetzen keine Beschriftung.

## Beschlossene Regeln (System B, ADR 0030)

Kern, Einzelheiten und Werte in DESIGN.md:

- **Farbstrategie:** Restrained als Boden, ein **Committed-Feld** (Aktionsleiste unten in Petrol-Tiefe mit der Server-Summe). Getönte Neutrale, nie `#000000`/`#FFFFFF`.
- **The Petrol Is a Fill Rule:** Marken-Petrol `#02A7A7` nur als Füllung (Primärknopf, Nummernmarke im Korb) mit Tafel-Tinte darauf; als Schrift Petrol-Tiefe bzw. `petrol-text-night`.
- **The Inverted Band Rule:** nur das Offline-Band ist invertiert (Band-Schiefer).
- **The State Triplet Rule:** neu (Blau) · wartet (Ocker) · abgelehnt (Rot) · Vorbestellung (Violett) · passt (Grün) · storniert (ohne Buntfarbe) — immer Farbe + Wort + Symbol, je als Schrift- und Hauch-Token.
- **Schrift:** eine Familie (derzeit Atkinson Hyperlegible Next, Ziffern in Atkinson Hyperlegible Mono; SIL OFL, selbst gehostet, nur genutzte Schnitte). **The Numbers Are Data Rule**, **The Fixed Scale Rule** (nichts unter 14 px, Felder 16 px). Keine Versalien-Labels, keine Kicker.
- **Tiefe:** flach in Ruhe, Schatten nur für Blatt und Dialog (The Flat-By-Default Rule); keine farbigen Seitenränder, keine Karten in Karten.
- **Formen:** Bedienelemente einheitlich 8 px; Statusmarke 4 px, Nummernmarke 6 px, Blatt/Dialog 16 px.
- **Layout:** 4-px-Raster; Hauptaktion unten (The Thumb Owns the Bottom Rule); ≤ 4 Optionen je Entscheidung (The One Thing at a Time Rule). **Annahme = Tablet quer ≈ 1280 × 800** → Zweispalten-Layout ab 840 px.
- **Signatur:** genau eine je Oberfläche (derzeit die Nummernmarke, The One Marker Rule).
- **Bewegung:** 150–250 ms, Austritt schneller als Eintritt, ein gestalteter Moment, kein Federn; `prefers-reduced-motion` mit bewusster Alternative.
- **Unverändert für jede Stimmung (ADR 0030):** WCAG 2.2 AA, Tippziele ≥ 48 px (Primär 56 px, Abstand ≥ 8 px), alle Zustände inkl. offline und abgelehnt, hell + dunkel, Beträge vom Server (sonst „ca."), keine neue Abhängigkeit ohne Rückfrage, Referenz Android/Chrome. Tenant-Akzent nur auf der Website (AP-031).

## Prüfliste für PRs, die Styling berühren

- [ ] Kein Hex-, `rgb`-, `hsl`- oder `oklch`-Wert außerhalb der Token-Datei.
- [ ] Keine Abstände, Schriftgrößen oder Radien außerhalb der Skala von B (4/8/12/16/24/32/48 · 14/16/18/20/24/28 · 4/6/8/16) — „13px" ist ein Befund.
- [ ] Neue Tokens sind nach Rolle benannt, haben ein `-night`-Geschwister und einen Kontrastnachweis in DESIGN.md.
- [ ] `#02A7A7` nirgends als Schrift- oder Linienfarbe; Band-Schiefer nur im Offline-Band.
- [ ] Tippziele nutzen `--touch-target` (48 px) oder größer; Primärknopf 56 px.
- [ ] Zustände mit Farbe + Wort + Symbol; Beträge ohne Server-Bestätigung mit „ca.".
- [ ] Ähnliche Elemente sehen gleich aus — sonst gehört die Abweichung in den Baustein, nicht in die Ansicht.
- [ ] Lade-, Leer-, Fehler-, Abgelehnt- und Offline-Zustand sind gestaltet.
- [ ] Bewegung nur als Zustandssignal; `prefers-reduced-motion` beachtet.
- [ ] Keine neue Styling-Abhängigkeit (CSS-Framework, Icon-Paket, Schrift, Animationsbibliothek) ohne Rückfrage.
- [ ] Nichts aus dem Verbotskatalog (`pruefverfahren.md` § 3) und keiner der Prüfpunkte F1–F13 (§ 3.4) verletzt.

## Audit-Ablauf (wenn es „irgendwie falsch aussieht")

Kurz, mit Datei:Zeile, ohne Punktetabellen (das ausführliche technische Audit /20 steht in `pruefverfahren.md` § 5):

1. **Token-Streuner finden:** `rg -n "#[0-9a-fA-F]{3,8}|rgb\(|hsl\(|oklch\(" apps packages --glob '!**/tokens.css'` — jeder Treffer ist ein Kandidat.
2. **Skalenbrüche finden:** Abstände und Schriftgrößen außerhalb der Skala (`rg -n "\b(1[0-9]|2[0-9]|3[0-9])px"`), dann prüfen, ob ein Token fehlt oder falsch gewählt ist.
3. **Zustände vergleichen:** dieselbe Bedeutung (wartet, abgelehnt, storniert) in allen Ansichten mit demselben Token, Wort und Symbol?
4. **Dunkel durchklicken:** jede Ansicht einmal im Dunkel-Thema, Zuordnung `-night` und Kontrast prüfen (axe, Skill `fluvo-accessibility`).
5. **Befund je Punkt:** was, wo, welcher Token oder Baustein behebt es. Entscheidungen, die ein Token ändern, gehen nach DESIGN.md/design.json; ein Token wird nicht in einer Komponente „lokal korrigiert".

## Nicht Teil dieses Skills

- Wettbewerber-Recherche und automatisch erzeugte Vorschau-Seiten — nicht nötig; Tokens entstehen aus System B und der gewählten Stimmung.
- Das Impeccable-Detektor-Werkzeug — Download nur auf Sirats Ansage (offene Frage in `HERKUNFT.md`); bis dahin Prüfliste von Hand.
- Konkrete Farbwerte je Tenant der Website — Konfiguration, nicht Code.

## Verwandt

- `fluvo-ui-design` — Richtung, Modus, Drei-Stimmungen-Ablauf
- `fluvo-accessibility` — Kontrast, Zustände ohne Farbe
- Agenten `ui-designer`, `react-reviewer`, `a11y-architect`

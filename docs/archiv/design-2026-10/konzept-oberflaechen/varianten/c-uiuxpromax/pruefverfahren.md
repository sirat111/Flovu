# Prüfverfahren — Design-System C (UI UX Pro Max)

Quelle: `SKILL.md` (Tabelle „Rule Categories by Priority", Query Contract), `references/quick-reference.md` (alle Regeln der 10 Kategorien), `references/pro-rules.md` (kanonische Pre-Delivery-Checklist — dort „the only one"). Version 2.15.0, MIT. Übernommen wie in der Quelle; **angepasst nur, wo die festen fluvo-Rahmenbedingungen es verlangen** — solche Stellen tragen **[fluvo]** und nennen den Grund.

Geltung: jeder Entwurf und jede Umsetzung einer fluvo-Oberfläche nach diesem System (MASTER + `pages/`).

---

## 1. Ablauf einer Prüfung

1. **MASTER lesen, dann `pages/<seite>.md`** — Override-Regeln haben Vorrang (LOGIC-Kopf des MASTER).
2. **Prioritäten 1 → 10 abarbeiten** (Abschnitt 2). Ein Befund in Prio 1–2 (CRITICAL) blockiert die Auslieferung; Prio 3–5 und 9 (HIGH) müssen behoben oder von Sirat ausdrücklich angenommen werden; Prio 6–8 (MEDIUM) und 10 (LOW) werden behoben oder begründet zurückgestellt.
3. **Gezielte Nachsuche** für jede konkrete Frage: ein beobachtbares Ergebnis je Suche (z. B. „focus not obscured", „error summary validation"); bei leerem/unpassendem Ergebnis **einmal** enger wiederholen, sonst „kein geprüfter Treffer, Rückfall auf Regelwerk" vermerken (Query Contract).
4. **Kontrast messen** für jede neu eingeführte Farbe oder Fläche, hell **und** dunkel getrennt (Abschnitt 4).
5. **Pre-Delivery-Checklist** (Abschnitt 3) vollständig abhaken, Ergebnis ehrlich festhalten — auch Rotes.

---

## 2. UX-Regeln nach Priorität

### Prio 1 — Accessibility · CRITICAL

| Regel | Prüfung | fluvo |
|---|---|---|
| `color-contrast` | Text ≥ 4,5:1, große Schrift ≥ 3:1 | **[fluvo]** in hell **und** dunkel, je Token mit Zahl (MASTER „Contrast Proof") |
| `focus-states` | sichtbarer Fokusring 2–4 px | MASTER: 3 px + 2 px Abstand |
| `alt-text`, `aria-labels`, `icon-context` | Bilder mit Alt-Text; Icon-Knöpfe mit Namen; dekorative Icons `aria-hidden` | — |
| `keyboard-nav`, `form-labels`, `heading-hierarchy`, `skip-links` | Reihenfolge = Anzeige; Labels mit `for`; h1→h6 lückenlos; Skip-Link auf der Website | — |
| `color-not-only` | Bedeutung nie nur über Farbe | **[fluvo]** Zustände immer **Farbe + Text + Symbol**; gilt für alle fünf Bestellstatus |
| `dynamic-type`, `reduced-motion` | Systemschrift bis 200 % ohne Bruch; reduzierte Bewegung respektiert | — |
| `escape-routes` | Abbrechen/Zurück in Dialogen und mehrschrittigen Abläufen | — |
| `focus-not-obscured` | Sticky-Leisten/Bänder verdecken den Fokus nicht | Aktionsleiste + Offline-Band: `scroll-padding` |
| `dragging-alternative`, `web-target-size` | Ziehen mit Einzelklick-Alternative; Web-Ziele ≥ 24 × 24 CSS-px | **[fluvo]** Handgerät ≥ 48 px (feste Rahmenbedingung), häufige Ziele 56 px |
| `consistent-help`, `redundant-entry` | Hilfe an gleicher Stelle; bereits erfasste Angaben nicht neu verlangen | Stammkunde: Adresse übernehmen statt neu tippen (nach Bestätigung) |
| `accessible-authentication` | Passwortmanager und Einfügen erlauben | PIN-Login (Gerät) und E-Mail-Link (Inhaber) |
| `auto-rotation-controls` | bewegte Inhalte mit Pause/Stopp | kein Auto-Rotate (HERKUNFT §6) |
| `contextual-live-badge-updates` | Zahl-/Statuswechsel als ganze Phrase ansagen, ohne Fokus zu verschieben | „3 Artikel im Warenkorb", „Bestellung 1042: storniert" |

### Prio 2 — Touch & Interaction · CRITICAL

| Regel | Prüfung | fluvo |
|---|---|---|
| `touch-target-size` | ≥ 44 × 44 pt iOS / ≥ 48 × 48 dp Android, Trefferfläche ggf. größer als Optik | **[fluvo]** Android-Handgerät → **48 px Minimum**; Kiosk-Profil → **56 px** für Hauptaktion, Kacheln, Stepper, Zeitknöpfe |
| `touch-spacing` | ≥ 8 px zwischen Zielen | — |
| `hover-vs-tap`, `press-feedback`, `tap-feedback-speed` | nichts nur per Hover; Druck-Rückmeldung ≤ 100 ms | pro-rules 80–150 ms → `--duration-press` 100 ms |
| `loading-buttons` | Knopf während Async gesperrt + Spinner | gegen Doppelanlage |
| `error-feedback` | Fehler nah am Problem | — |
| `cursor-pointer`, `tap-delay` | `cursor: pointer`; `touch-action: manipulation` | — |
| `gesture-alternative`, `gesture-conflicts`, `swipe-clarity` | keine reinen Gesten; keine waagerechten Wisch-Bereiche im Hauptinhalt | Entfernen/Storno immer als Knopf |
| `safe-area-awareness`, `no-precision-required` | Ziele weg von Gestenleiste/Rändern | Aktionsleiste mit `env(safe-area-inset-bottom)` |
| `drag-threshold`, `haptic-feedback` | Bewegungsschwelle vor Ziehen; Haptik sparsam | Haptik optional bei „angelegt" |

### Prio 3 — Performance · HIGH

| Regel | Prüfung |
|---|---|
| `image-optimization`, `image-dimension`, `lazy-load-below-fold` | WebP/AVIF, Maße/`aspect-ratio`, Lazy Loading (Website) |
| `font-loading`, `font-preload` | `font-display: swap`; nur kritische Schrift vorladen (Personal: eine Inter-Datei) |
| `content-jumping` | Platz für asynchrone Inhalte reservieren, CLS < 0,1 (Summen springen nicht) |
| `virtualize-lists` | ab 50 Einträgen virtualisieren |
| `main-thread-budget`, `input-latency` | < 16 ms je Frame, Eingabelatenz < 100 ms |
| `progressive-loading` | Skelett statt Spinner bei > 1 s; unter 300 ms nichts anzeigen |
| `debounce-throttle` | Suche entprellt (150 ms) |
| `offline-support`, `network-fallback` | Offline-Zustand anzeigen, Grundfunktion als Rückfall — **[fluvo]** Offline-Anzeige **dauerhaft** sichtbar mit Zahl wartender Aktionen |

### Prio 4 — Style Selection · HIGH

| Regel | Prüfung |
|---|---|
| `style-match`, `consistency` | Stil passt zum Produkttyp; derselbe Stil auf allen Seiten (Personal + Inhaber: Minimalism & Swiss; Website: Restaurant-Thema) |
| `no-emoji-icons`, `icon-style-consistent` | SVG statt Emoji; eine Familie, ein Strich — **[fluvo]** Phosphor regular, **inline**, kein Paket zur Laufzeit |
| `color-palette-from-product` | Palette aus dem Produktprofil (colors.csv) |
| `effects-match-style`, `elevation-consistent` | Schatten/Radius/Blur passen zum Stil (hier: keine Schatten, Radius 2–4 px, kein Blur) |
| `dark-mode-pairing` | hell und dunkel gemeinsam entworfen |
| `state-clarity`, `primary-action` | Zustände unterscheidbar; **eine** Hauptaktion je Ansicht |
| `platform-adaptive`, `system-controls` | Android-Gewohnheiten (Zurück-Taste schließt Sheet), native Steuerelemente bevorzugt (Datum/Uhrzeit) |
| `blur-purpose` | Blur nur für Hintergrund-Abdunklung — hier nicht genutzt |

### Prio 5 — Layout & Responsive · HIGH

| Regel | Prüfung | fluvo |
|---|---|---|
| `viewport-meta`, `mobile-first`, `horizontal-scroll` | `width=device-width, initial-scale=1`, Zoom nie sperren; kein Querscrollen | **[fluvo]** ab **360 px** Breite |
| `breakpoint-consistency` | 375 / 768 / 1024 / 1440 | **[fluvo]** + 360 |
| `readable-font-size`, `line-length-control` | Fließtext ≥ 16 px; 35–60 Zeichen mobil | — |
| `spacing-scale`, `touch-density` | 4/8-Raster, nicht gedrängt | — |
| `z-index-management`, `fixed-element-offset`, `scroll-behavior` | dokumentierte z-Skala; Inhalt nie hinter fixen Leisten; keine verschachtelten Scrollbereiche | — |
| `viewport-units`, `orientation-support` | `min-h-dvh`; Querformat bedienbar | — |
| `content-priority`, `visual-hierarchy` | Kerninhalt zuerst; Hierarchie über Größe/Abstand, nicht nur Farbe | — |
| `compact-label-overflow`, `chip-collection-reflow` | Statusmarken/Chips umbrechen statt abschneiden | — |

### Prio 6 — Typography & Color · MEDIUM

`line-height` 1,5–1,75 · `font-scale` (12 14 16 18 24 32) · `weight-hierarchy` (600–700 / 400 / 500) · `color-semantic` (nur Tokens, keine Hex in Komponenten) · `color-dark-mode` (aufgehellte Töne, nicht invertieren, separat messen) · `color-accessible-pairs` · `color-not-decorative-only` · `truncation-strategy` (umbrechen vor abschneiden) · `letter-spacing` · **`number-tabular`** (Preise, Mengen, Zeiten, Nummern) · `whitespace-balance` · `heading-line-balance` · `long-token-wrapping`.
**[fluvo]** Beträge im Format `12,50 €` (de-DE); offline nicht vom Server bestätigte Beträge **immer** mit „ca.".

### Prio 7 — Animation · MEDIUM

`duration-timing` (gemeinsame Tokens: 100 / 150 / 250 / 160 ms) · `transform-performance` (nur `transform`/`opacity`) · `loading-states` · `excessive-motion` (1–2 bewegte Elemente je Ansicht) · `easing` · `motion-meaning` · `state-transition` · `exit-faster-than-enter` (~60–70 %) · `stagger-sequence` (30–50 ms) · `interruptible`, `no-blocking-animation` · `scale-feedback` (0,95–1,05 — **hier nicht genutzt**, weil pro-rules „Stable Interaction States" und Kiosk „no flashy motion" Vorrang haben) · `opacity-threshold` · `modal-motion` · `layout-shift-avoid` · `cancellable-state-transitions` (schnelles Mehrfachtippen auf den Stepper setzt den Endwert explizit).

### Prio 8 — Forms & Feedback · MEDIUM

`input-labels` · `error-placement` (unter dem Feld, `aria-describedby`) · `submit-feedback` · `required-indicators` · `empty-states` · `toast-dismiss` (3–5 s) · `confirmation-dialogs` · `input-helper-text` · `disabled-states` (0,38–0,5 + Attribut) · `progressive-disclosure` · `inline-validation` (beim Verlassen) · `input-type-keyboard` · `autofill-support` · **`undo-support`** · `success-feedback` · `error-recovery` · `multi-step-progress` · `form-autosave` · `sheet-dismiss-confirm` · `error-clarity` (Ursache + Lösung) · `field-grouping` · `read-only-distinction` · **`focus-management`** + `error-summary` (nach abgelehntem Absenden Fokus auf die Zusammenfassung) · `touch-friendly-input` (≥ 44 px; **[fluvo]** 48 px) · `destructive-emphasis` · `toast-accessibility` · `aria-live-errors` · `contrast-feedback` · `timeout-feedback`.
**[fluvo]** „Vom Server abgelehnt" ist ein eigener Zustand: nie lautlos, Grund in Alltagssprache, Ausweg als Knopf, Eingaben bleiben erhalten.

### Prio 9 — Navigation Patterns · HIGH

`bottom-nav-limit` (≤ 5, Symbol + Text) · `back-behavior`, `state-preservation` (Zurück erhält Scroll, Filter, Eingabe) · `deep-linking` · `top-app-bar-android` · `nav-label-icon`, `nav-state-active` · `nav-hierarchy`, `avoid-mixed-patterns` · `modal-escape` · `search-accessible` · `adaptive-navigation` (≥ 1024 Seitenleiste) · `back-stack-integrity` · `navigation-consistency` · `modal-vs-navigation` · `focus-on-route-change` · `persistent-nav` · `destructive-nav-separation` · `empty-nav-state`.

### Prio 10 — Charts & Data · LOW

`chart-type` · `color-guidance` (kein Rot/Grün-Paar allein) · `data-table` (Tabelle als Alternative) · `pattern-texture` (Linienstil/Muster) · `legend-visible` · `tooltip-on-interact`, `tooltip-keyboard` · `axis-labels` · `responsive-chart` · `empty-data-state`, `loading-chart`, `error-state-chart` · `animation-optional` · `number-formatting` (de-DE) · `touch-target-chart` (≥ 44 pt) · `no-pie-overuse` (> 5 Kategorien → Balken) · `contrast-data` (Daten ≥ 3:1, Beschriftung ≥ 4,5:1) · `gridline-subtle` · `screen-reader-summary` · `sortable-table` (`aria-sort`) · `export-option` · `time-scale-clarity`.

---

## 3. Pre-Delivery Checklist (kanonisch, pro-rules)

Vor jeder Auslieferung einer Oberfläche jeden Punkt prüfen. Zuerst die Vorgehensschritte, dann die Bereiche.

### Process
- [ ] Ran only searches relevant to the interface, such as `"keyboard focus modal" --domain ux` for modal keyboard behavior
- [ ] Reviewed `quick-reference.md` §1–§3 (CRITICAL + HIGH) as a final pass
- [ ] Tested on 375px (small phone) and in landscape orientation — **[fluvo] und auf 360 px** (feste Mindestbreite)
- [ ] Verified behavior with **reduced-motion** enabled and **Dynamic Type**/largest system text size
- [ ] Checked dark mode contrast independently (never assume light-mode values carry over)
- [ ] Confirmed all touch targets ≥44pt and no content hidden behind safe areas — **[fluvo] ≥ 48 px am Android-Handgerät, häufige Ziele ≥ 56 px**

### Visual Quality
- [ ] No emojis used as icons (use SVG instead)
- [ ] All icons come from a consistent icon family and style — **[fluvo] Phosphor regular, inline SVG, kein Laufzeit-Paket**
- [ ] Official brand assets are used with correct proportions and clear space — Wortmarke „fluvo" nur auf Personal-/Inhaber-Oberflächen; Website zeigt das Restaurant
- [ ] Pressed-state visuals do not shift layout bounds or cause jitter
- [ ] Semantic theme tokens are used consistently (no ad-hoc per-screen hardcoded colors)

### Interaction
- [ ] All tappable elements provide clear pressed feedback (ripple/opacity/elevation)
- [ ] Touch targets meet minimum size (>=44x44pt iOS, >=48x48dp Android)
- [ ] Micro-interaction timing uses shared, platform-appropriate tokens and remains responsive in context
- [ ] Disabled states are visually clear and non-interactive
- [ ] Screen reader focus order matches visual order, and interactive labels are descriptive
- [ ] Gesture regions avoid nested/conflicting interactions (tap/drag/back-swipe conflicts)

### Light/Dark Mode
- [ ] Primary text contrast >=4.5:1 in both light and dark mode
- [ ] Normal primary and secondary text contrast >=4.5:1 in both light and dark mode
- [ ] Dividers/borders and interaction states are distinguishable in both modes — **[fluvo] UI-Grafik und Zustandsfarben ≥ 3:1, mit Zahl belegt**
- [ ] Modal/drawer scrim is measured against the real background and preserves foreground legibility
- [ ] Both themes are tested before delivery (not inferred from a single theme)

### Layout
- [ ] Safe areas are respected for headers, tab bars, and bottom CTA bars
- [ ] Scroll content is not hidden behind fixed/sticky bars
- [ ] Verified on small phone, large phone, and tablet (portrait + landscape)
- [ ] Horizontal insets/gutters adapt correctly by device size and orientation
- [ ] 4/8dp spacing rhythm is maintained across component, section, and page levels
- [ ] Long-form text measure remains readable on larger devices (no edge-to-edge paragraphs)

### Accessibility
- [ ] Decorative icons beside visible text are hidden from the accessibility tree (`aria-hidden="true"` on web or the native equivalent)
- [ ] Meaningful images/icons without equivalent visible text have a text alternative
- [ ] Icon controls have an accessible name and announce applicable selected/pressed/expanded state
- [ ] Form fields have labels, hints, and clear error messages
- [ ] Color is not the only indicator — **[fluvo] Farbe + Text + Symbol für jeden Zustand**
- [ ] Reduced motion and dynamic text size are supported without layout breakage
- [ ] Sticky UI and overlays do not obscure keyboard focus
- [ ] Dragging and swipe-only interactions have button/keyboard alternatives
- [ ] Authentication allows password managers and paste, with a non-cognitive alternative
- [ ] Auto-rotating content has pause/stop controls and stops on focus or reduced motion
- [ ] Failed forms retain inline field errors; multi-error forms also focus a linked error summary after submit

### fluvo-Zusatz (feste Rahmenbedingungen, für alle drei Systeme gleich)
- [ ] **[fluvo]** Jeder Bildschirm zeigt die Zustände **leer, laden, offline, vom Server abgelehnt, Fehler** — in hell und dunkel
- [ ] **[fluvo]** Offline-Zustand dauerhaft sichtbar, solange offline (z. B. „Offline · 3 Aktionen warten")
- [ ] **[fluvo]** Vom Server abgelehnte Aktion nie lautlos; Grund + Ausweg sichtbar, Eingaben erhalten
- [ ] **[fluvo]** Beträge nur vom Server; offline gezeigte Beträge mit „ca."
- [ ] **[fluvo]** Bestellstatus neu, wartet, abgelehnt, storniert, Vorbestellung je mit Farbe + Text + Symbol; Markenfarbe ≠ Fehler-/Storno-Farbe
- [ ] **[fluvo]** Keine Emojis, keine externen Icon-Pakete/Schriften zur Laufzeit, keine neuen Abhängigkeiten; Schriften OFL/Apache, selbst gehostet
- [ ] **[fluvo]** Nur erkennbar erfundene Beispieldaten (`+49 30 23125 xxx`), kein echter Restaurantname
- [ ] **[fluvo]** Deutsch, Beträge mit Komma (`12,50 €`)

### Generator-Kurzliste (MASTER.md, fest im Generator — zusätzlich abhaken)
- [ ] No emojis used as icons (use SVG instead)
- [ ] All icons from consistent icon set — **[fluvo] Phosphor statt Heroicons/Lucide**
- [ ] `cursor-pointer` on all clickable elements
- [ ] Hover states with smooth transitions (150-300ms)
- [ ] Light mode: text contrast 4.5:1 minimum — **[fluvo] und Dark mode**
- [ ] Focus states visible for keyboard navigation
- [ ] `prefers-reduced-motion` respected
- [ ] Responsive: 375px, 768px, 1024px, 1440px — **[fluvo] + 360px**
- [ ] No content hidden behind fixed navbars
- [ ] No horizontal scroll on mobile

---

## 4. Kontrast messen

- Formel WCAG 2.x (relative Luminanz, sRGB-Linearisierung mit 0,04045 / 12,92 / 2,4; Kontrast `(L1 + 0,05) / (L2 + 0,05)`) — identisch mit `_relative_luminance`/`_contrast_ratio` in `scripts/design_system.py`.
- Prüfpaare: zuerst der Prüfvertrag der Quelle `validate_data.py → COLOR_CONTRAST_PAIRS` (On-Farben auf ihren Flächen, Foreground/Background, Card Foreground/Card, Muted Foreground/Muted, Ring/Background ≥ 3:1), dann: Sekundärtext auf Background **und** Card, Rahmen von Bedienelementen ≥ 3:1, jede Zustandsfarbe auf ihrer Tönung **und** auf Card/Background ≥ 4,5:1, Fokusring auf Card ≥ 3:1, Dialogkante gegen den **gemessenen** Scrim ≥ 3:1.
- Werte abrunden (nie aufrunden) und mit beiden Hex-Werten notieren. Ein Wert unter Ziel ist ein Befund Prio 1, keine Stilfrage.
- Füllflächen mit eigener Beschriftung (z. B. Petrol-Knopf) brauchen keinen 3:1-Abstand zur Umgebung, dürfen dann aber **nie** allein einen Zustand anzeigen.

## 5. Zustände je Bildschirm (Prüfmatrix)

Für jeden Bildschirm eine Zeile; jedes Feld mit „hell ✓ / dunkel ✓" oder Befund.

| Bildschirm | leer | laden | offline | vom Server abgelehnt | Fehler |
|---|---|---|---|---|---|
| Annahme · Bestellung von Hand | | | | | |
| … | | | | | |

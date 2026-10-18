# Inhaber Page Overrides

> **PROJECT:** fluvo
> **Generated:** 2026-10-16 (von Hand nachgebildet; eigener Generator-Lauf `"saas cloud software accessible mobile" --design-system`, Seitenanfrage `--page "inhaber"` mit Kontext „inhaber owner dashboard analytics mobile")
> **Page Type:** Dashboard / Data View

> ⚠️ **IMPORTANT:** Rules in this file **override** the Master file (`MASTER.md`).
> Only deviations from the Master are documented here. For all other rules, refer to the Master.

**Oberflächen:** Inhaber-Bereich am Handy (Hauptfall) und am Rechner — Übersicht/Umsätze, Speisekarte und Preise (FA-12), Zonen (FA-17), Protokoll.

**Generator-Ergebnis dieses Laufs** (Herleitung HERKUNFT §3.2): Kategorie SaaS (General), Regel `if_ux_focused` („accessible") → **Minimalism & Swiss Style** — derselbe Stil wie der MASTER, daher kein Stil-Override. Palette SaaS (General) (colors.csv Z. 2), Schrift „Enterprise SaaS Mobile (Plus Jakarta Sans)" (typography.csv Z. 73), Muster „Hero + Features + CTA" (für die App nicht anwendbar). Seiten-Stilsuche: **Data-Dense Dashboard** (styles.csv Z. 29).

---

## Page-Specific Rules

### Layout Overrides

- **Max Width:** 1400px or full-width (Data-Dense) — gilt ab 1024 px.
- **Grid:** 12-column grid for data flexibility — ab 1024 px; 768–1023 px 8 Spalten; **< 768 px eine Spalte** **[angepasst: Data-Dense „Mobile-Friendly: conditional", Executive Dashboard „not-recommended" — der Inhaber nutzt aber vor allem das Handy; es gilt `mobile-first` + Executive-Regel „Mobile simplified"]**.
- **Übersicht (Handy):** 4–6 Kennzahlen maximal (Executive Dashboard, styles.csv Z. 31) als Kartenstapel: Umsatz heute, Bestellungen heute, davon KI, Ø Bestellwert; darunter ein Trend-Diagramm, darunter das Protokoll. Navigation unten mit max. 4 Zielen (Übersicht · Speisekarte · Zonen · Mehr), Symbol + Text (`bottom-nav-limit`, `nav-label-icon`); ab 1024 px Seitenleiste 240 px (`--sidebar-width`, `adaptive-navigation`).

### Spacing Overrides

- **Content Density:** High — optimize for information display — **nur ab 1024 px mit Maus** (`@media (pointer: fine)`): `--grid-gap: 8px`, `--card-padding: 12px`, Tabellenzeile 36 px. Am Handy und auf Touch bleibt die MASTER-Skala, Tabellenzeilen und Tippziele ≥ 48 px.

### Typography Overrides

- Generator: Plus Jakarta Sans. **Nicht übernommen** — es bleibt Inter. Gründe: `consistency` („Use same style across all pages", Prio 4 HIGH) und eine einzige selbst gehostete Schriftdatei; die Quelle selbst beschreibt das SaaS-Paar als „Modern alternative to Inter" (typography.csv Z. 14). Beides ist OFL.
- Kennzahl 32 px / 700 tabellarisch am Handy, 48 px ab 1024 px (`--kpi-font-size: 48px`). Tabellen 14 px, nie unter 12 px (`--font-size-small: 12px` nur für Achsen).

### Color Overrides

- **Strategy:** MASTER-Palette (Slate + Petrol) **[angepasst: SaaS-Palette Primary `#2563EB` / Accent `#EA580C` nicht als Thema — `consistency`; Orange läge zudem neben „Wartet"-Amber]**. Das SaaS-„Trust blue" geht als **Diagrammreihe 1** ein.
- **Diagrammfarben:** Reihe 1 `#2563EB` hell (5,16:1 auf Card) / `#60A5FA` dunkel (7,31:1); Reihe 2 `--color-accent-text` (5,35:1 / 8,67:1), gestrichelt; Reihe 3 `#B45309` hell (5,02:1) / `#FBBF24` dunkel (11,13:1), gepunktet. Gitterlinien `--color-border` (bewusst schwach, `gridline-subtle`). Nie Farbe allein: Linienstil + direkte Beschriftung (charts.csv Z. 2).

### Component Overrides

- Avoid: Default keyboard for all inputs
- Avoid: Desktop-first causing mobile issues
- Avoid: Enable by default everywhere (Pull-to-Refresh)
- Avoid **(Ergänzung)**: Glassmorphism (Generator-Standard ohne „accessible"; Blur/Transparenz im Sonnenlicht und auf günstigen Geräten)
- Avoid **(Ergänzung)**: Dark mode by default (SaaS-Anti-Pattern, ui-reasoning Z. 2) — Thema folgt dem Gerät
- Avoid **(Ergänzung)**: Count-up-Animationen und „hover lift" der Kennzahlen (Executive-Effekte; `excessive-motion`)

---

## Page-Specific Components

- **Kennzahl-Karte:** Card, 16 px Innenabstand, Titel 14/500 Muted, Wert 32/700 tabellarisch, Vergleich „+12 % zur Vorwoche" mit `trend-up`/`trend-down` + Text (nie nur Pfeilfarbe). Zustände leer („Noch keine Bestellungen heute"), laden (Skelett), offline („Stand 18:02"), Fehler („Nicht geladen · Erneut versuchen").
- **Trend (Umsatz/Bestellungen):** Liniendiagramm (charts.csv Z. 2); unter 4 Datenpunkten Kennzahl-Karte statt Diagramm; Zeitraum umschaltbar Tag/Woche/Monat (`time-scale-clarity`); Datenpunkte per Tippen ≥ 44 pt mit Wert; Datentabelle als Rückfall (`data-table`) und Kurzfazit als Text (`screen-reader-summary`).
- **Vergleich (Top-Artikel):** waagerechter Balken, absteigend sortiert (Z. 3), Werte direkt am Balken.
- **Bestellungen je Stunde × Wochentag:** Heatmap nur ab 1024 px, Zahlen in den Zellen (Z. 6); am Handy als Tabelle.
- **Speisekarten-Liste (FA-12):** Zeilen 56 px: Nummer, Name, Größen/Preise, Schalter „Verfügbar" (`role="switch"`, Text „Momentan aus" sichtbar, wenn aus). **Preis/Allergen/Steuersatz ändern** → Dialog mit deutlicher Warnung (`--status-waiting-*`, `warning`) und ausdrücklicher Bestätigung; Änderung wird protokolliert. **Entfernen = Archivieren** → Toast „Archiviert · Wiederherstellen"; Archiv-Ansicht mit „Wiederherstellen" (ein Tipp). Artikel ohne Preis: Fehlertext „Artikel konnte nicht angelegt werden, weil der Preis fehlt".
- **Datentabelle:** sortierbar mit `aria-sort`, Export CSV (`export-option`); ab 50 Zeilen virtualisiert.

---

## Recommendations

- Effects: Hover tooltips, chart zoom on click, row highlighting on hover, smooth filter animations, data loading spinners — **nur mit Maus**; am Handy Tippen statt Hover (`hover-vs-tap`)
- Forms: Use inputmode attribute (Preise `inputmode="decimal"`, Eingabe „8,50")
- Responsive: Start with mobile styles then add breakpoints
- Touch: Disable where not needed (kein Pull-to-Refresh auf Formularen)
- **(Ergänzung)** Beträge als vom Server gelieferte Werte; Eingaben des Inhabers (Preise) werden vom Server geprüft und erst nach Antwort als gespeichert gezeigt („Gespeichert 18:04"); bei Ablehnung Fehler am Feld

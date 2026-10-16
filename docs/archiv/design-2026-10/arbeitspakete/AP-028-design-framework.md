# AP-028 · Design-Framework: Tokens und Bausteine für alle fluvo-Oberflächen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-13 · **Zuletzt geändert:** 2026-10-13 (abgenommen)
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10 (Vorstufe)
- **Entsteht Code?** nein (Entwurf als Design-System-Artefakt und Textdokument; `tokens.css` folgt mit der ersten Oberflächen-Scheibe auf Ansage)
- **Phase:** —
- **Rang:** 2 — Notwendigkeit: blockiert die erste Oberflächen-Scheibe und AP-012 (Wireframes); ohne Framework entsteht jeder Screen neu
- **Epic:** —
- **In Arbeit seit:** 2026-10-13 · **Fertig am:** 2026-10-13

## Ziel

> Als Gründer will ich ein Framework aus Tokens und Bausteinen, damit jede fluvo-Oberfläche — Annahme, Inhaber-Bereich, Betreiber-Zentrale, Restaurant-Website — aus einer Quelle entsteht und nicht je Screen neu erfunden wird.

Danach gibt es **eine** Quelle für Farbe, Schrift, Abstand, Radius und Zustände (hell und dunkel, zwei Dichten) und zwölf wiederverwendbare Bausteine, sichtbar auf einer Design-Leinwand und als Regeltext im Repo. Jeder spätere Screen läuft über `/design` und benutzt nur diese Quelle.

## Beschlüsse aus dem Kreuzverhör (2026-10-13, Runde 1)

1. **Reihenfolge:** erst Framework, dann Screens. Stufe A (Tokens) + B (Bausteine) jetzt; Stufe C (Muster wie „Liste + Detail") erst nach den ersten echten Screens.
2. **Vorbild:** SaasAble (Phoenixcoded, Material 3). Übernommen wird die **Logik**, nicht die Optik: fünf Tonstufen je Farbe (10/30/40/80/90), neutrale Oberflächen-Treppe statt Schatten, Karten mit 1-px-Rand, Radien 8 px (Bedienelemente) / 16 px (Karten), nur zwei Schriftgewichte. Quelle: das MIT-lizenzierte Repo `phoenixcoded/saasable-ui` (Theme im Klartext) — kein Reverse Engineering (REA) nötig.
3. **Farbe:** Primär = fluvo-Teal `#14B8A6` als Markenfarbe, in Tonstufen aufgefächert; Stufe 40 (abgedunkelt) für Knöpfe und Links, weil das Original-Teal auf Weiß nur ~2,5:1 Kontrast hat. Neutral leicht teal-getönt. Werkzeuge streng, Website weicher (Pillen, leichte Überschriften) — dieselben Tokens.
4. **Schrift:** **Archivo** für alles, mitgeliefert (nie von Google geladen), Gewichte 400/500, 600 nur für große Beträge; Tabellenziffern für Preise und Zeiten. Poppins/Nunito bleibt im Logo. → Vault-Auftrag „Markenseite nachziehen".
5. **Dichte:** zwei Stufen — *kompakt* (Inhaber am Rechner, Betreiber-Zentrale: 14 px Text, 40 px Bedienelemente) und *Touch* (Annahme am Handgerät, Inhaber am Handy: 16 px Text, ≥ 48 px Tippflächen, Hauptknopf 56 px). Funktioniert ab **360 px** Breite.
6. **Referenzgerät:** Android/Chrome — das Pilot-Handgerät (Modell offen) und ein günstiges Samsung-Tablet. iPad: „läuft, ohne lokalen Druck" (Safari ohne Web-Bluetooth/USB, strengere Audio-Regeln, Speicher-Löschung nach 7 Tagen). fluvo verkauft keine Hardware ([FEST 17], Zero-Hardware-Start).
7. **Themen:** hell **und** dunkel vollständig; Standard = Geräteeinstellung; Umschalter je Gerät, nicht je Person. Website nur hell.
8. **Orte:** Design-System-Artefakt in Claude (Entwurf, von jeder Design-Leinwand eingebunden) + `docs/konzept/oberflaechen/design-system.md` (Regeln als Text) jetzt; `tokens.css` später im Code. Je Phase **eine** Quelle der Wahrheit; sobald Code existiert, ist der Code maßgeblich.
9. **Team:** neuer Agent `ui-designer` (lila), Skill `fluvo-design-system` um die Beschlüsse erweitert, neuer Befehl `/design <Oberfläche>` als fester Entwurfs-Workflow (Richtung → Fälle → Entwurf → Prüfen → Vorführen → Sichern).
10. **Bausteine (12):** Knopf (Haupt/Neben/Gefahr/Symbol) · Kachel (Artikel, Rasterzeit, Bestellart) · Listenzeile Bestellung · Statusmarke · Hinweisband (Offline, Mindestbestellwert, Annahmestopp, mit „trotzdem") · Kopfzeile (aktive Person, PIN-Wechsel, Verbindung) · Eingabefeld mit Beschriftung und Fehlertext · Dialog mit Pflichtgrund · Betrag (Cent-Format, Tabellenziffern, groß/klein/vorläufig) · Segment-Schalter · Seitenleiste mit Navigationsgruppe (kompakt) · Karte / Kartengruppe mit Trennlinien.
11. **Zustände mit Farbe (6):** neu (KI, zu quittieren) · wartet (Offline-Warteschlange) · abgelehnt (Server) · storniert · Vorbestellung · Ampel Rot/Gelb/Info. Immer Farbe + Text + Symbol, in beiden Themen geprüft.
12. **Zeitbox (ADR 0018):** Runde 1 war das Kreuzverhör; zwei Gesprächsrunden bleiben für Entwurf und Abnahme.

## Einordnung

- **Berührt:** [FEST] bedienbar ohne Schulung · [FEST 17] BYOD, keine Hardware · [STACK] React + Vite PWA, Astro-Website (MUI wird **nicht** eingeführt; nur die Material-3-Logik als eigene Tokens) · [OFFEN] Gerätemodell des Piloten (AP-002)
- **Business Brain:** `@Branding fluvo` (`draft`: Teal `#14B8A6`, Poppins/Nunito vorgesehen) · `@Logo-Prompt fluvo` (modern-freundlich und seriös, keine KI-Klischees, nicht wie Lieferando/SIDES) · `Zero-Hardware-Start` (A24 `[Validated]`)
- **Nicht Teil dieses Pakets:** Wireframes je Oberfläche (AP-012) · Bon-Layout · Website-Hero und Marketing-Blöcke · Diagramme, sortierbare Tabellen, Datumswähler · Produktionscode (`tokens.css`, Komponenten) · Einführung von MUI

## Abnahmekriterien

- [x] Tokens hell und dunkel als Design-System-Artefakt, jede Text-Kombination ≥ 4,5:1, jeder Zustands-Token ≥ 3:1 gegen seine Fläche — Kontraste von `a11y-architect` nachgerechnet und bestätigt (2026-10-13)
- [x] Alle 12 Bausteine in beiden Dichten (kompakt / Touch) und beiden Themen auf der Leinwand, Tippflächen in Touch ≥ 48 px (Version 3; W2 behoben)
- [x] Alle 6 Zustände mit Farbe **und** Text **und** Symbol (geprüft `a11y-architect`)
- [x] `docs/konzept/oberflaechen/design-system.md` beschreibt Regeln, Token-Tabelle und Begründungen; K10-Landkarte verweist darauf (Entwurf 2026-10-13, 186 Zeilen, 4 Fragen an Sirat in § 9)
- [x] Agent `ui-designer`, Befehl `/design` und erweiterter Skill `fluvo-design-system` liegen in `.claude/` (2026-10-13, geprüft: Dateien vorhanden, Jarvis-Teamtabelle und CLAUDE.md nachgezogen)
- [x] Vault-Auftrag „Markenseite: Archivo statt Poppins/Nunito; Arbeits-Teal-Stufen" ausformuliert und Sirat übergeben (2026-10-13)
- [x] Kreuzverhör (Runde 3: Sonnenlicht-Probe, Ein-Jahr-Probe, Durchsetzung) und Sirats ausdrückliches Ja — 2026-10-13

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | jarvis | Kreuzverhör, Beschlüsse, Agent/Befehl/Skill anlegen, Veröffentlichung auf der Leinwand, Vorführung |
| 2 | fluvo-ui-design · fluvo-design-system · fluvo-accessibility (Skills) | Vorgaben je Oberfläche, Token-Regeln, Kontrast |
| 3 | ui-designer | Tokens herleiten (aus SaasAble-Quelle + fluvo-Teal), Bausteine entwerfen, `design-system.md` schreiben |
| 4 | a11y-architect | Kontraste beider Themen, Zustände ohne reine Farbcodierung, Tippflächen |
| 5 | doc-updater | K10-Landkarte, Roadmap, Skill-Rückfluss |

## Schritte

1. Agent `ui-designer`, Befehl `/design`, Skill-Erweiterung anlegen; AP in Übersicht und Jarvis-Teamtabelle eintragen.
2. `phoenixcoded/saasable-ui` in den Scratch-Ordner klonen; Theme-Quelle (Palette, Typografie, Shape, Komponenten-Vorgaben) lesen und die Regeln herausziehen.
3. `ui-designer`: Token-Satz (Teal-Tonstufen, Neutral-Treppe, Semantik, Zustände, Abstände, Radien, zwei Dichten, zwei Themen) + 12 Bausteine als Artboards + `design-system.md`.
4. Jarvis veröffentlicht als Design-System-Artefakt; Vorführung mit Sirat, **eine** Rückmelderunde (Runde 2).
5. `a11y-architect` prüft; Befunde zurück an `ui-designer`.
6. Kreuzverhör (Runde 3), Sirats Ja → `fertig (geprüft)`; AP-012 setzt darauf auf.

## Braucht von Sirat

- Foto vom Typenschild des Pilot-Handgeräts (Modell, Bildschirmgröße) — angefragt 2026-10-13
- ~~Rückmeldung zum ersten Entwurf (Runde 2)~~ — erhalten 2026-10-13

## Stand 2026-10-13 (nach Runde 1)

- Schritte 1–4 erledigt: Agent/Befehl/Skill angelegt; SaasAble-Quelle (`admin/vite/src/themes`: palette.js, typography.js, custom-shadows, Button/Input/Chip-Overrides) gelesen; Tonstufen aus fluvo-Teal im CIELAB-Raum berechnet und kontrastgeprüft (Skript `scratchpad/tones.mjs`); `ui-designer` hat 64 Farb-Tokens, 2 Typo-Gruppen, 12 Bausteine mit Previews, Cover und Markenbuch entworfen.
- **Veröffentlicht:** Design-System-Artefakt https://claude.ai/artifact/QtipQex76bifoj4w2wMdyB (privat, Version 2). Logos (3 SVG aus `outputs/fluvo/branding/`) als Assets hochgeladen — Markenmaterial, keine Geschäftsdaten.
- Prüfung durch `a11y-architect` läuft (Kontraste beider Themen, Lesart „Zustandsfläche + Kante + Symbol", Live-Regionen).
- **Runde 2 (Vorführung, 2026-10-13): Sirat hat den Erstentwurf gesehen und die vier Vorschläge angenommen:** (1) Zustandsflächen bleiben leise, Erkennbarkeit über 4-px-Kante + Symbol + Wort — vorbehaltlich Bestätigung durch `a11y-architect`; (2) Theme-Umschalter nur in den Geräte-Einstellungen, nicht in der Kopfzeile; (3) Storno-Dialog: Freitext nur bei „Sonstiges"; (4) Archivo-Schriftdateien kommen mit der ersten Oberflächen-Scheibe ins Repo. Vault-Auftrag „Markenseite" an Sirat übergeben.
- **Prüfung `a11y-architect` (2026-10-13):** Token-Nachweise nachgerechnet und bestätigt; Lesart „leise Fläche + 4-px-Kante + Symbol + Wort" ist WCAG-konform (1.4.11/1.4.1); 1 Blocker (Segment-Schalter gewählt 1,06:1), 2 Wichtig (`role="alert"` auf Knopf; Touch-Segment 40 px), 6 Hinweise. **Alle eingearbeitet** durch `ui-designer`, Stichprobe durch Jarvis, veröffentlicht als Version 3. Händischer Durchgang (Tastatur, Screenreader, 200 % Zoom) erst am gecodeten Baustein möglich — vermerkt für die erste Oberflächen-Scheibe.
- **Runde 3 (Kreuzverhör, 2026-10-13), drei Beschlüsse:** (1) „Neu" eine Stufe lauter — einzige Vollfläche (`primary-container`), Zähler bleibt bis quittiert, Ton (FA-01); „wartet"/„abgelehnt"/„storniert"/„Vorbestellung" leise mit Kante; Ampel-Marken bleiben gefüllt (Alarm, FA-22). (2) Website-Stimmung entsteht später als Framework-Varianten (z. B. `Button` „pill"), nie im Screen; Tenant-Akzent über dieselbe Tonstufen-Rechnung, Stufe 40 immer Aktionsfarbe (§ 7a). (3) Drei Zäune: Hook gegen freie Hex-/px-Werte ab dem ersten Oberflächen-Code-AP; sobald `tokens.css` existiert, ist der Code die einzige Quelle und das Artefakt Historie; Farbwahl ist eine Token-Frage. Eingebaut, Version 4 veröffentlicht. **Sirat hat abgenommen.**
- Abweichungen des Entwerfers (zur Entscheidung in Runde 2): Zustandsflächen allein ~1,2:1 gegen Grund → Regel erfüllt über 4-px-Kante + Symbol + Text; Zusatz-Tokens `surface-container-lowest`, `primary-hover`, `inverse-*`, `scrim`, Familien `size`/`stroke`; Touch-Typo um `touch-caption`, `touch-title`, `touch-amount-sm` ergänzt; dunkle Schatten mit höherem Alpha; Archivo in Previews per Google-Fonts-Link, im Code mitgeliefert.

## Ergebnis

**Entstanden:**
- Design-System-Artefakt https://claude.ai/artifact/QtipQex76bifoj4w2wMdyB (privat, Version 4): Markenbuch, 64 Farb-Tokens hell/dunkel mit Kontrastnachweis, Typo „Kompakt"/„Touch", Abstände/Radien/Linien/Schatten/Maße, 12 Bausteine mit Vorschau und Richtlinie, Cover, 3 Logo-Assets.
- `docs/konzept/oberflaechen/design-system.md` (K10, **abgenommen**) — Token-Tabelle, Zustände, Bausteine, Regeln für Screens, § 7a Website/Tenant, offene Frage Gerätemodell.
- `.claude/agents/ui-designer.md`, `.claude/commands/design.md`, Skill `fluvo-design-system` (Abschnitt „Beschlossene Regeln"), Jarvis-Teamtabelle, CLAUDE.md-Befehlszeile.
- Scratch (nicht im Repo): SaasAble-Quelle, `tones.mjs` (Tonstufen-Rechnung) — das Skript wandert mit der Website-Scheibe in den Code.

**Geprüft:** Kontraste beider Themen von `a11y-architect` nachgerechnet; 1 Blocker + 2 Wichtig + 6 Hinweise behoben und stichprobenartig von Jarvis gegengelesen; tokens.json strukturell geprüft; drei Kreuzverhör-Runden mit Sirat. **Nicht geprüft:** händischer Durchgang (Tastatur, Screenreader, 200 % Zoom) — erst am gecodeten Baustein möglich.

**Offen / Folge-Pakete:**
- Gerätemodell des Pilot-Handgeräts (Foto Typenschild) → AP-002, Touch-Dichte ggf. nachjustieren.
- AP-012 (Wireframes) läuft ab jetzt über `/design` und nutzt nur dieses Framework.
- Erstes Oberflächen-Code-AP: `tokens.css` aus tokens.json, Archivo-woff2 (OFL) mitliefern, Token-Hook, Cockpit-Token-Seite.
- Stufe C (Muster) nach den ersten echten Screens.

**Auftrag für den Business Brain (führt Sirat aus):** In `wiki/sources/@Branding fluvo.md` ergänzen: Schrift für alle Oberflächen ist Archivo (Google Fonts, SIL OFL, mitgeliefert), Gewichte 400/500, 600 nur für große Beträge; Poppins/Nunito bleibt im Logo. Teal `#14B8A6` ist Marken- und Flächenfarbe; für Text, Knöpfe und Links gilt die Arbeitsstufe `#0B6A5F` (6,5:1), dunkles Thema `#9CD1C7`. Quelle: fluvo-Repo AP-028 / `docs/konzept/oberflaechen/design-system.md`, 2026-10-13. Seitenstatus `draft` → `confirmed`.

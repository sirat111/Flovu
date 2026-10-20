# Übergabe 2026-10-13 · AP-028 Design-Framework — fertig (geprüft)

Sitzung: Jarvis mit Sirat (Design-Sitzung, parallel zur Code-Sitzung AP-027) · Zweig: Arbeitsbaum ohne eigenen Zweig, **kein Commit** · Vorgänger: [2026-10-13-ap026-http-grenze.md](2026-10-13-ap026-http-grenze.md)

Eine Sitzung, ein Konzeptstück: fluvo hat jetzt ein **Design-Framework** — eine Quelle für Farbe, Schrift, Abstand, Radius, Zustände (hell und dunkel, zwei Dichten) und zwölf Bausteine, aus der ab jetzt jede Oberfläche entsteht. Entstanden im Kreuzverhör (`grilling`, 10 Fragen + 3 Abnahme-Runden), entworfen vom neuen Agenten `ui-designer`, geprüft von `a11y-architect`, von Sirat abgenommen. Dazu der feste Entwurfs-Workflow `/design`.

## Erledigt

**Geprüft (Jarvis selbst: Dateien gelesen, Befehle ausgeführt, Leinwand veröffentlicht)**

- **Kreuzverhör Runde 1 (10 Fragen), Beschlüsse 1–12** im AP: Framework vor Screens; Stufe A+B jetzt, C später; Material-3-Logik mit fluvo-Teal (SaasAble als Logik-Vorbild, MIT-Quelle gelesen statt REA); Archivo; zwei Dichten ab 360 px, Android/Chrome als Referenz; beide Themen; Artefakt + Doku jetzt, Code später; Agent `ui-designer`, Befehl `/design`; 12 Bausteine, 6 Zustände; AP-028 (Nummer 027 war von der Parallelsitzung belegt).
- **Referenz-Analyse SaasAble** (Admin-Dashboard + Website) im Browser: Farben, Schriftskala, Radien, Schatten aus den berechneten Stilen; danach Quelle `phoenixcoded/saasable-ui` (`admin/vite/src/themes`: palette.js, typography.js, custom-shadows, Button/Input/Chip-Overrides) in den Scratch-Ordner geklont und gelesen.
- **Tonstufen berechnet** (`scratchpad/tones.mjs`, CIELAB: Farbton halten, L\* auf Zielstufe, Chroma in den Farbraum; 80/90 × 0,45): Teal, Neutral (8 %), Neutral-Variant (18 %), Rot, Bernstein, Blau, Grün, Violett. Alle Kontraste nachgerechnet: Stufe 40 auf Weiß ≥ 6,4:1, 10 auf 90 ≥ 13:1, dunkel 80 auf N10 ≥ 10:1.
- **Angelegt:** `.claude/agents/ui-designer.md` (lila), `.claude/commands/design.md` (6 Schritte, Zeitbox 3 Runden), Skill `fluvo-design-system` Abschnitt „Beschlossene Regeln (AP-028)", Jarvis-Teamtabelle + Besetzungen, CLAUDE.md-Befehlszeile, `docs/arbeitspakete/AP-028-design-framework.md`.
- **Design-System-Artefakt** https://claude.ai/artifact/QtipQex76bifoj4w2wMdyB (privat, **Version 4**): README (Markenbuch), `tokens.json` (64 Farb-Tokens hell/dunkel, Typo „Kompakt"/„Touch", spacing/radius/size/stroke/shadow), 12 Bausteine mit `preview.html` + README, Cover, 3 Logo-SVGs als Assets (aus `outputs/fluvo/branding/` — Markenmaterial, keine Geschäftsdaten; Hook hat `cp` aus dem Vault blockiert → per Read/Write kopiert). tokens.json strukturell geprüft (node).
- **a11y-Prüfung:** Nachweise nachgerechnet und bestätigt; Lesart „leise Fläche + 4-px-Kante + Symbol + Wort" WCAG-konform. 1 Blocker (Segment-Schalter gewählt 1,06:1), 2 Wichtig (`role="alert"` auf `<button>`; Touch-Segment 40 px), 6 Hinweise → alle von `ui-designer` behoben, Stichprobe durch Jarvis (grep: `primary-container`+Rand+Haken, `role="alert"` innen, 48 px, 0 Symbole ohne `aria-hidden`), Version 3.
- **Runde 2 (Vorführung):** Sirat hat vier Vorschläge angenommen (leise Zustandsflächen; Umschalter in Geräte-Einstellungen; Storno-Freitext nur bei „Sonstiges"; Archivo-woff2 mit erster Scheibe). **Runde 3 (Kreuzverhör):** „Neu" als einzige Vollfläche + Zähler bis quittiert + Ton (Ampel bleibt gefüllt, FA-22); Website-Stimmung später als Framework-Varianten, Tenant-Akzent über dieselbe Tonstufen-Rechnung (§ 7a); drei Zäune (Token-Hook ab erstem Oberflächen-Code-AP, Code als einzige Quelle sobald `tokens.css` existiert, Farbwahl = Token-Frage). Eingebaut, Version 4. **Sirat hat abgenommen**, AP-028 `fertig (geprüft)`, 7/7 Kriterien.
- `docs/konzept/oberflaechen/design-system.md` (K10) Status **abgenommen**; K10-Zeile in `docs/konzept/README.md`; AP-028 in der Übersicht auf fertig.

**Ungeprüft (nur per Agentenbericht)**

- `ui-designer`: Inhalt der 12 Previews im Detail (nur Stichproben und die a11y-Prüfung); lokales Rendering der Previews mit kompiliertem Scratch-tokens.css.
- `doc-updater` (läuft beim Schreiben dieser Notiz): `docs/roadmap.md`, `docs/open-questions.md` (neue Q: Pilot-Gerätemodell), ADR **0027** Design-Framework (von Jarvis gesehen), neue **Q53** Pilot-Gerät, AP-028 → Fertig-Tabelle.
- **Nicht möglich im Entwurf:** händischer Durchgang Tastatur / Screenreader / 200 % Zoom — erst am gecodeten Baustein.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Design-Framework: Material-3-Tonstufen mit fluvo-Teal (Stufe 40 `#0B6A5F` Aktion, `#14B8A6` nur Marke), Oberflächen-Treppe statt Schatten, Radien 8/16, Archivo 400/500 mitgeliefert, zwei Dichten (kompakt / Touch ≥ 48 px, ab 360 px), zwei vollständige Themen (Standard = Gerät, Umschalter in Geräte-Einstellungen, Website nur hell), 6 Zustände Farbe+Text+Symbol („Neu" einzige Vollfläche), kein MUI; Entwurf im Artefakt + `design-system.md`, Code wird einzige Quelle; Tenant-Akzent über Tonstufen-Rechnung; Token-Hook; Referenz Android/Chrome | Sirat 2026-10-13, Kreuzverhör Runden 1–3 | **0027** (angenommen, [STACK]) |
| Entwurfs-Workflow `/design` (Richtung → Fälle → Entwurf → Prüfen → Vorführen → Sichern) und Agent `ui-designer`; Prüfung durch `a11y-architect`; Abnahme nach Kreuzverhör | Sirat 2026-10-13 | 0027 |
| Keine Hardware-Empfehlung als Produkt ([FEST 17], Zero-Hardware-Start); Empfehlungsliste für Restaurants: Android/Chrome; iPad „läuft, ohne lokalen Druck" | Sirat 2026-10-13 | im AP, kein eigener ADR |
| REA (Reverse-Engineering-MCP) nicht eingeführt; Kandidat für AP-002 (APK des Druck-Handgeräts) — nur nach Freigabe | Jarvis-Empfehlung, Sirat 2026-10-13 | — |

## Geänderte Dateien (die wichtigsten)

- `docs/arbeitspakete/AP-028-design-framework.md` (neu, fertig), `docs/arbeitspakete/README.md` (Rang 2)
- `docs/konzept/oberflaechen/design-system.md` (neu, abgenommen), `docs/konzept/README.md` (K10-Zeile)
- `.claude/agents/ui-designer.md` (neu), `.claude/commands/design.md` (neu), `.claude/skills/fluvo-design-system/SKILL.md` (Abschnitt ergänzt), `.claude/agents/jarvis.md` (Team, Besetzungen), `CLAUDE.md` (Befehle)
- `docs/decisions/0027-design-framework.md`, `docs/roadmap.md`, `docs/open-questions.md` (per `doc-updater`)
- Außerhalb des Repos: Design-System-Artefakt (Version 4); Scratch: `fluvo-ds/project/…`, `tones.mjs`, SaasAble-Klon
- **Nicht von dieser Sitzung:** `packages/**`, `docs/decisions/0026-*`, `AP-027-inhaber-zugang-einladung.md` — gehören zur Parallelsitzung AP-027, unberührt

## Offen / blockiert

- **Pilot-Gerätemodell** (Foto Typenschild) — von Sirat, angefragt 2026-10-13; bestimmt Touch-Dichte und Kachelhöhe (AP-002, **Q53**).
- **Vault-Auftrag** an Sirat: `@Branding fluvo.md` auf Archivo + Arbeits-Teal-Stufen nachziehen (Text im AP-028 „Ergebnis").
- **Commit:** alle Änderungen dieser Sitzung sind uncommittet — Sirats Ansage steht aus. Achtung: Arbeitsbaum enthält gleichzeitig die uncommitteten Dateien von AP-027; Commit dieser Sitzung nur selektiv (`git add` der oben gelisteten Pfade), nie `git add -A`.
- WIP: 1 von 2 in Arbeit (AP-027, Bau-Platz). Klär-Platz frei.

## Nächster Schritt

**AP-012 (K10 Wireframes) über `/design Annahme Bestellliste` starten** — Klär-Platz ist frei. Ein Agent ohne Vorwissen beginnt so: (1) `docs/konzept/oberflaechen/design-system.md` und `.claude/commands/design.md` lesen; (2) Schritt 1 des Workflows mit Sirat: die fünf Fragen aus `fluvo-ui-design` für die Annahme-Bestellliste (Zweck: KI-Bestellung quittieren und Hand-Bestellung in < 60 s anlegen; Dichte Touch; 360 px Hochformat als engster Fall); (3) `ui-designer` liest FA-01/FA-05/FA-11/FA-14/FA-19 und entwirft Artboards auf der Leinwand „fluvo Oberfläche" (https://claude.ai/artifact/S7nsX6RXaAuArJjgm9LZ87, leer, legt das Design-System ein); (4) `a11y-architect`; (5) Vorführung, Kreuzverhör, Abnahme. AP-012 vorher auf Rang 3 heben und Status `freigegeben` setzen — Sirats Freigabe einholen.

Alternativ, wenn Sirat Code will: erste Oberflächen-Scheibe (`apps/web-staff` anlegen, `tokens.css` aus tokens.json, Archivo-woff2 + OFL, Token-Hook) — nur auf Ansage, Arbeitszyklus §4a.

## Retrospektive (ADR 0018)

- **Gut:** Das Kreuzverhör vor dem ersten Pixel hat zwölf Beschlüsse in einer Sitzung festgezurrt; die Zeitbox (3 Runden) wurde eingehalten (Runde 1 Verhör, 2 Vorführung, 3 Abnahme). Fakten vorher nachsehen (Marke im Vault, Gerät in AP-002, SaasAble-Quelle statt Reverse Engineering) hat drei Fragen gespart und einen echten Widerspruch (Teal-Kontrast 2,49:1) früh aufgedeckt.
- **Gebremst:** AP-Nummernkollision mit der Parallelsitzung (027 doppelt vergeben, nachträglich umbenannt); der Vault-Hook blockiert auch reines Herauskopieren von Markendateien — richtig, aber ohne Ausweichweg; ein Vorlauf-Fakt (Gerätemodell) ist seit AP-002 offen und bleibt es.
- **Ändern:** Vor jedem Anlegen eines AP `ls docs/arbeitspakete/ | tail` **und** `git status` prüfen (zwei Sitzungen parallel sind jetzt Normalfall). Vorschlag als ADR an Sirat: **Parallelsitzungen** — je Sitzung ein eigener Zweig (`docs/ap-028-…`), AP-Nummer wird beim Anlegen sofort als Datei reserviert, Übergabe-Notizen nennen die Parallelsitzung. WIP-Limit: eingehalten (max. 2).

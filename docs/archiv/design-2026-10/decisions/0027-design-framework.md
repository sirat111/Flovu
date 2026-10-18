# 0027 · Design-Framework für alle fluvo-Oberflächen: Tokens, Bausteine, Prozess

- **Status:** archiviert 2026-10-16 (ADR 0031, Neuanfang von null)
- **Datum:** 2026-10-13
- **Stufe:** [STACK] (setzt [STACK] „React + Vite PWA, Astro-Website" und [FEST] „bedienbar ohne Schulung" / [FEST 17] BYOD konkret um; führt **kein** MUI ein, sondern die Material-3-Logik als eigene Tokens; berührt keine [FEST]-Entscheidung neu)
- **Entschieden von:** Sirat (2026-10-13 — nach Kreuzverhör Runden 1–3 und Prüfung `a11y-architect`, AP-028 abgenommen)

## Anlass

AP-028 (Vorstufe K10) braucht **eine** Quelle für Farbe, Schrift, Abstand, Radius und Zustände, damit jede fluvo-Oberfläche — Annahme, Inhaber-Bereich, Betreiber-Zentrale, Restaurant-Website — aus einem Framework entsteht und nicht je Screen neu erfunden wird. Ohne Framework blockiert AP-012 (Wireframes) und jede erste Oberflächen-Scheibe. Es gab bisher nur die Branding-Notiz im Vault (Teal `#14B8A6`, Poppins/Nunito vorgesehen), kein Oberflächen-System.

## Entscheidung

**Design-Framework für alle fluvo-Oberflächen** nach **Material-3-Tonstufen-Logik** (SaasAble / `phoenixcoded/saasable-ui`, MIT, als **Logik**-Vorbild — nicht die Optik, nicht Indigo):

- **Farbe:** fluvo-Teal in CIELAB-Tonstufen aufgefächert. **Stufe 40 `#0B6A5F`** ist die Aktionsfarbe (Text, Knöpfe, Links, Kanten; 6,48:1 auf Weiß); **`#14B8A6`** bleibt reine Marke (Logo, große Flächen; 2,49:1 — nie Text). Neutrale **Oberflächen-Treppe statt Schatten**, Karten als Fläche + 1-px-Rand.
- **Form:** Radien **8** (Bedienelemente) / **16** (Container); Haarlinien-Schatten, Fokusring 3 px.
- **Schrift:** **Archivo** für alles, **mitgeliefert** (nie zur Laufzeit von Google), Gewichte **400/500** (600 nur große Beträge), Tabellenziffern für Preise/Zeiten. Poppins/Nunito bleibt im Logo.
- **Dichten:** zwei — **kompakt** (Rechner/Zentrale) und **Touch** (≥ **48 px** Tippziele, Hauptknopf 56 px), funktioniert ab **360 px**.
- **Themen:** zwei **vollständige** (hell/dunkel); Standard = Geräteeinstellung; **Umschalter je Gerät in den Geräte-Einstellungen**, nicht in der Kopfzeile. **Website nur hell.**
- **Zustände (6):** immer **Farbe + Text + Symbol**; **„Neu" ist die einzige Vollfläche** (`primary-container`, Aufforderung zu quittieren), die übrigen Bestellzustände leise mit 4-px-Kante + Symbol + Wort; die Ampel bleibt gefüllt (Alarm).
- **Kein MUI** — die Regeln werden als eigene CSS-Variablen umgesetzt.
- **Tenant-Akzent** je Restaurant über **dieselbe Tonstufen-Rechnung** (Stufe 40 immer Aktionsfarbe mit Weiß darauf → Kontrastnachweise für jede Restaurant-Farbe automatisch gewahrt); überschrieben wird nur `primary`, Logo, Schrift — Layout/Abstände/Typografie nie.
- **Orte:** Entwurf im **Design-System-Artefakt** (Claude, Version 4) + `docs/konzept/oberflaechen/design-system.md` (Regeln als Text). **Sobald `tokens.css` im Code existiert, ist der Code die einzige lebende Quelle** und das Artefakt Historie.
- **Durchsetzung:** **Token-Hook** gegen freie Hex-/`rgb()`-/`px`-Werte außerhalb `tokens.css` ab dem ersten Oberflächen-Code-AP; neue Farben entstehen als benannte Tokens mit Kontrastnachweis — **jede Farbwahl ist eine Token-Frage**, nie ein Hex-Wert im Screen.

**Prozess:** neuer Agent **`ui-designer`** (Entwurf) und Befehl **`/design <Oberfläche>`** als fester Workflow (Richtung → Fälle → Entwurf → Prüfen → Vorführen → Sichern), `a11y-architect` prüft Kontraste/Zustände/Tippflächen. **Referenzgerät Android/Chrome** (Pilot-Handgerät, günstiges Samsung-Tablet); iPad „läuft, ohne lokalen Druck". Skill `fluvo-design-system` um die beschlossenen Regeln erweitert.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Material-3-Logik mit fluvo-Teal, eigene Tokens (gewählt)** | eine Quelle, Kontraste beim Anlegen geprüft, kein MUI-Ballast, Tenant-Akzent ohne Prüfung je Tenant | eigene Token-Pflege statt fertiger Bibliothek |
| SaasAble 1:1 übernehmen (Indigo, Poppins/Nunito) | schnellster Start | Marke wäre nicht fluvo; Indigo-Teal-Mix; Quelle ist nur Open-Source-Vorlage |
| Marken-Teal `#14B8A6` direkt als Aktionsfarbe | eine Farbe weniger | nur 2,49:1 auf Weiß → WCAG-Bruch für Text/Bedienelement |
| Poppins/Nunito auch für Oberflächen | Einheit mit Logo | keine Tabellenziffern, schlechter für dichte Tabellen/Beträge |
| MUI einführen | fertige Komponenten | [STACK]-Bruch, großer Ballast für eine schlanke PWA, Optik schwer zu zähmen |
| iPad/Safari als Referenz | verbreitet | Safari ohne Web-Bluetooth/USB (kein lokaler Druck), strengere Regeln |
| Quelle per Reverse Engineering (REA) analysieren | — | unnötig: `saasable-ui` ist MIT, Theme im Klartext |

## Prüfung gegen die zehn Regeln

- **Regel 9 (eine Speisekarte / eine Wahrheit):** sinngemäß auf Tokens übertragen — je Phase genau eine Quelle, ab `tokens.css` der Code; Farbwahl ist Token-Frage.
- **Regel 8 (keine Personendaten):** Regel für Screens — Nummer vor Name, Freitext „ohne Namen".
- **[FEST] bedienbar ohne Schulung / [FEST 17] BYOD:** Touch-Dichte ≥ 48 px ab 360 px, Referenz Android/Chrome, keine Hardware vorausgesetzt.
- **Kontrast (a11y):** jede Text-Kombination ≥ 4,5:1, jeder Zustands-Token ≥ 3:1 — von `a11y-architect` nachgerechnet (2026-10-13), 1 Blocker + 2 Wichtig + 6 Hinweise behoben.

## Folgen

- **Vault-Auftrag Markenseite** (führt Sirat aus): `@Branding fluvo` nachziehen — Archivo statt Poppins/Nunito für Oberflächen, Arbeits-Teal `#0B6A5F` (hell) / `#9CD1C7` (dunkel), `draft` → `confirmed`.
- **AP-012** (Wireframes, Bon-Layout) läuft ab jetzt über `/design` und nutzt nur dieses Framework.
- **Erstes Oberflächen-Code-AP:** `tokens.css` aus `tokens.json`, Archivo-woff2 (SIL OFL) mitliefern, Token-Hook aktivieren, Cockpit-Token-Seite aus `tokens.css` erzeugt.
- **Offen:** Pilot-Handgerät (Modell/Diagonale/Auflösung) → **Q53** / AP-002, Touch-Dichte ggf. nachjustieren; händischer a11y-Durchgang (Tastatur, Screenreader, 200 %) erst am gecodeten Baustein; Stufe C (Muster) nach den ersten echten Screens.

## Nachtrag 2026-10-15 (AP-031)

AP-031 (Verfeinerung des Frameworks für die Bestellannahme) hat vier Festlegungen ergänzt, ohne eine neue ADR-Nummer:

- **Markenton verschoben** von Teal `#14B8A6` (= Tailwind-Standard teal-500, KI-Einheitslook) auf **Petrol `#02A7A7`** (LCh-Farbton 196°); Helligkeiten gleich, Kontraste unverändert. Arbeitsstufe für Text/Knöpfe `#006A69` (6,43:1 auf Weiß), dunkles Thema `#9BD0CF`; Neutrale weniger getönt.
- **Tenant-Akzent nur auf der Website** — die Werkzeuge (Annahme, Inhaber-Bereich, Zentrale) behalten immer die fluvo-Farbe (präzisiert die Tenant-Akzent-Regel oben).
- **Motion-Tokens** verbindlich aufgenommen.
- **Anti-Slop-Kapitel § 7b** und das **Kritik-Verfahren** (zwei unabhängige Prüfungen, Nielsen 0–4, Befunde P0–P3; `a11y-architect` mit UX-Prüfliste) sind in `/design`, `ui-designer` und `a11y-architect` verbindlich.

## Nachtrag 2026-10-16 (ADR 0030)

Die hier beschriebene gestalterische Basis (**System A**, `docs/konzept/oberflaechen/design-system.md`) ist seit **ADR 0030** nicht mehr maßgeblich für neue Oberflächen-Entwürfe; sie bleibt als Archiv/Referenz. Neue Entwürfe laufen über **System B (Impeccable)**, je Seite in drei Stimmungen, Annahme-Gerät ist ein ~11-Zoll-Android-Tablet quer. Tokens, Zustände und a11y-Regeln dieses ADR gelten als Mindestmaß weiter. Siehe `0030-design-system-b-impeccable-stimmungen.md`.

## Wann neu bewerten

Wenn `tokens.css` entsteht (Artefakt wird Historie, Code übernimmt) · wenn das reale Pilot-Handgerät die Touch-Dichte kippt (Q53/AP-002) · wenn die Website dran ist (weichere Varianten als Framework-Erweiterung, nie im Screen) · wenn ein Tenant-Akzent außerhalb der Tonstufen-Rechnung nötig würde.

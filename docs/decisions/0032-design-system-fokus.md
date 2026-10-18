# 0032 · Design-System „Fokus“ als Anker für alle Oberflächen

- **Status:** angenommen (Sirat, 2026-10-18)
- **Datum:** 2026-10-18
- **Stufe:** [STACK]
- **Entschieden von:** Sirat

## Anlass

Nach der Archivierung des bisherigen Designs (ADR 0031) sollten die Oberflächen von null neu entstehen. Zwischen dem 16. und 18.10. wurden acht Designrichtungen für einen Screen (Annahme, Default View) gebaut und geprüft: fünf grundverschiedene Richtungen, dann „Ruhe“ im fluvo-Branding und zwei verbesserte Fassungen davon. Geprüft wurde gegen ui-ux-pro-max, impeccable und taste-skill, WCAG AA und Bedienbarkeit in fünf Zuständen und vier Breiten. Sirat hat Variante 8 „Fokus“ als Anker gewählt.

## Entscheidung

*(Ursprüngliche Fassung; es gilt mit dem Nachtrag darunter.)* Das Design-System „Fokus“ in `docs/konzept/oberflaechen/design-system/` ist die verbindliche Grundlage aller fluvo-Oberflächen. `tokens.css` ist die einzige Quelle für Werte (hell und dunkel), `bausteine.css`/`bausteine.md` die Bausteine, `README.md` die Regeln. Agenten laden dafür den Skill `fluvo-design-system`.

**Nachtrag 2026-10-18 (Sirat):** Das Design-System liegt als Claude-Design-System „fluvo Fokus“ (https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa, privat): Markenbuch, Bausteine mit Live-Vorschau, Referenz-Screen, Logos, `tokens.json`. Im Repo bleiben nur `tokens.css` (Quelle für den Code) und `pruefung/kontrast.mjs`; ein Wert ändert sich immer an beiden Stellen. Der lokale Stand davor liegt in `docs/archiv/design-system-fokus-lokal/`. Ausnahme zur Regel „nichts aus dem Business Brain in Artifacts“: Markenfarben, Logo und Tagline dürfen ins private Artifact (Sirat, 2026-10-18); Vertrauliches (Zahlen, Pilot, Recht) nicht.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **8 Fokus** (gewählt) | eine Sache groß (Jetzt-Leiste), ruhige Zeilen, Stoßzeit beherrschbar, hell **und** dunkel, Marke als Funktion (Wellen-Status); Bewertung 29/30 | mehr Bauteile als eine Tabelle (Seitenblatt, zwei Themen); Positionen erst im Seitenblatt |
| 7 Fluss | Dringendes in jeder Spalte groß, alles auf der Karte; 28/30 | kein dunkles Thema; Spalten werden bei vielen Quittungen hoch |
| 6 Ruhe im fluvo-Branding | Marke, einfache Struktur; 27/30 | Restzeit klein, lange Spalten in der Stoßzeit |
| 1 Werkbank (Tabelle) | billigste Umsetzung, sehr dicht | kaum eigener Charakter, Schrift klein für den Abstand |
| 2 Abfahrtstafel / 5 Signalblock | stark lesbar, eigenständig | nur dunkel bzw. sehr laut; tragen schlecht in Inhaber-Bereich und Website |

## Folgen

- Neuer Skill `fluvo-design-system` (ersetzt den archivierten gleichen Namens); Jarvis, `a11y-architect`, `react-reviewer`, `code-reviewer` sowie die Skills `fluvo-offline-pwa` und `fluvo-accessibility` verweisen darauf (Tippziele einheitlich 52/44/64 px).
- K10 ist nicht mehr leer: Design-System und Referenz-Screen Annahme liegen vor. Weitere Screens entstehen aus den Bausteinen.
- Schrift Nunito muss im Produkt selbst gehostet werden (DSGVO).
- Marke laut Branding noch nicht geprüft (Domain, DPMA, EUIPO). Ändert sie sich, ändern sich nur die `--brand-*`-Tokens und die abgeleiteten Rollen.
- Die Explorations-Ordner `design-exploration/` und `design-exploration-2/` wurden nach der Wahl auf Sirats Wunsch gelöscht (2026-10-18); die gewählte Variante lebt im Artifact und im Archiv `docs/archiv/design-system-fokus-lokal/` weiter.

## Wann neu bewerten

- Nach dem ersten Test mit einer echten Aushilfe beim Piloten (Lesbarkeit, Klickwege, Stoßzeit).
- Wenn Küchen- oder Fahrerzustände dazukommen (Spalten und Wellen-Status erweitern).
- Wenn sich die Marke ändert.

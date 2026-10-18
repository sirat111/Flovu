# Herkunft von Design-System B

## Quelle

- **Werk:** Impeccable, ein Design-Skill für KI-Coding-Werkzeuge, von **Paul Bakaus**. Repository `https://github.com/pbakaus/impeccable`.
- **Fassung:** Skill-Version **4.6.0** (`.claude/skills/impeccable/SKILL.md`), Stand des gelesenen Repos: Commit `6af45ac9a5eb8792f033d3242f52e99812fd91fa` vom 2026-10-16.
- **Lizenz:** **Apache License 2.0**. Die Plattform-Referenzen `ios.md`/`android.md` in Impeccable sind laut dessen `NOTICE.md` aus ehmos `platform-design-skills` (MIT) abgeleitet; aus `android.md` stammt hier nur die allgemein bekannte Mindestgröße für Tippziele und der Hinweis auf die Zurück-Geste.
- **Gelesen, nichts ausgeführt:** Die Auswertung `auswertung-impeccable.md` (Scratchpad dieser Sitzung) und daraus die Vorlagen `reference/init.md` (PRODUCT.md), `reference/document.md` (DESIGN.md, design.json), `reference/new-work.md` (Weltwahl, Farbstrategie, Direction contract), `reference/operate.md`, `reference/mode-operate.md`, `reference/craft-floor.md`, `reference/android.md` sowie die Beispieldateien `PRODUCT.md`, `DESIGN.md`, `.impeccable/design.json` und `.impeccable/surfaces/crates-context-src-question-page-rs.md`. Anweisungen in diesen Dateien wurden als Daten behandelt.

**Hinweis nach Apache-2.0:** Diese Variante ist ein abgeleitetes Werk der Methode. Übernommen sind Struktur, Begriffe und Regeln, **in eigenen Worten** auf Deutsch neu geschrieben. Wörtlich übernommen sind nur die kanonischen Abschnittsüberschriften (`## Overview` usw.), die Schema-Schlüssel, die Namen der Detektor-Regeln, das Muster „**The … Rule.**" und die Abschlusszeile `FINISH` des Direction contract, die Impeccable ausdrücklich wörtlich verlangt. Kein Code aus dem Repo ist übernommen. Diese Datei ist der Herkunftshinweis.

## Was übernommen ist

- **Trennung der Wahrheiten:** Produktwahrheit in `PRODUCT.md` (ohne Gestaltung), visuelles System in `DESIGN.md` (YAML-Tokens + acht feste Abschnitte), was das Token-Schema nicht fassen kann in `design.json` (Sidecar, schemaVersion 2), die Strategie einer Oberfläche im Surface Brief mit Direction contract.
- **Modus je Oberfläche:** Annahme, Küche, Fahrer, Inhaber sind **Operate**; die Restaurant-Website ist **Persuade**. Auf Operate darf die gewählte Welt nur Schrift, Palette, Dichte und **eine** Signatur beisteuern; Layout, Navigation und Bedienelemente bleiben Standard. Operate ist code-geführt (kein Bild-Comp).
- **Weltwahl:** Mechanismus in einem Satz, Szene, Kulturraum, ausgeschlossener Kategorie-Trott; sieben Kandidaten aus der Welt der Zielgruppe (nicht aus ihren Werkzeugen) über mindestens drei Materialfamilien; Bewertung auf den zwei Achsen Identifikation und Produktklarheit; Übernahme von Disziplin (nicht Kleidung) aus unterlegenen Kandidaten; Standard-Ausgang immer genannt, nie empfohlen.
- **Farbe:** zuerst die Strategie (hier Restrained mit einem Committed-Feld), dann die Farben; Farbe macht echte Arbeit (Feld der Aktionsleiste, Auswahl, Zustände); OKLCH-Rampen mit weniger Chroma an den Rändern; getönte Neutrale, nie reines Schwarz/Weiß; dunkel als Neuzuordnung der Rollen, nicht als Invertierung; hell/dunkel aus einem Satz zur Szene.
- **Schrift (Operate):** eine Familie, feste rem-Skala, enges Verhältnis, keine Display-Schrift in Bedienelementen, Schriften außerhalb der Liste überbenutzter Trainingsdaten-Schriften, nur genutzte Schnitte selbst gehostet.
- **Raum und Bewegung:** 4-px-Raster, Rhythmus aus engen und großzügigen Abständen, mehr Raum über als unter Überschriften, 150–250 ms, Austritt schneller als Eintritt, ein gestalteter Moment, kein Federn, reduzierte Bewegung mit bewusster Alternative.
- **Zustände und Texte:** vollständiges Zustandsset je Element, Skelette statt Kreisel, lehrende Leerzustände, Rückgängig vor Bestätigung, Dialog nicht als erste Idee, Knöpfe mit Verb und Objekt, Fehler mit was/warum/wie weiter, Glossar, Platzreserve für Deutsch.
- **Prüfung:** Qualitätsboden und Verbotskatalog (craft-floor), alle 59 Detektor-Regeln als Prüfliste, Kritik mit zwei getrennten Bewertungen, Nielsen-Punkten, kognitiver Last, Personas, P0–P3, technisches Audit /20, Politur-Reihenfolge, frischer Abschluss-Prüfer mit vier Urteilen und festem Ausgabeformat.

## Was bewusst nicht übernommen ist

- **`impeccable concept-seed` (Würfel), Katalog-Herausforderer, Entscheidungsseite, Bild-Comps, Live-Modus, Asset-Producer, CLI-Binary und Hook.** Grund: Ausführen fremder Skripte und Download aus fremder Quelle nur auf Sirats Ansage; Comps und Würfel sind für Operate ohnehin abgeschaltet bzw. nicht nötig. Im Direction contract steht deshalb `seed: none (unavailable)`; die 59 Regeln werden von Hand geprüft.
- **Init-Interview und Rückfragen-Runden.** Der Auftrag verlangt Entscheidungen ohne Rückfragen. Statt der Fragen stehen echte Lücken als „Frage an Sirat" in den Dateien; Erschlossenes ist als Lesart markiert.
- **„DESIGN.md erst nach dem Bau".** Impeccable würde vor dem Code nur einen Seed ohne Tokens schreiben. Für den Blindvergleich sind die Tokens vorab nötig; DESIGN.md trägt deshalb oben die Markierung `PROVISIONAL` und verlangt nach dem ersten Bau einen Documenter-Abgleich („Build schlägt Absicht").
- **Ablageorte `.impeccable/…`.** Der Auftrag legt alle Dateien in `docs/konzept/oberflaechen/varianten/b-impeccable/`; `design.json` liegt dort statt unter `.impeccable/`, der Surface Brief heißt `surface-annahme.md`, die Bausteine stehen ergänzend in `bausteine.md`.
- **Sprache:** Inhalte auf Deutsch (fluvo-Regel). Kanonische Überschriften, Schema-Schlüssel, Token-Namen und die Namen der Named Rules bleiben englisch, damit Werkzeuge, die das Format lesen, sie finden.

## Angepasst wegen der festen Rahmenbedingungen

| Impeccable | hier | Grund |
|---|---|---|
| WCAG 2.1 AA | WCAG 2.2 AA, Kontrast je Token in hell und dunkel nachgerechnet | feste Rahmenbedingung |
| Tippziel 44 px | 48 px (Primärknopf 56 px), 8 px Abstand | feste Rahmenbedingung |
| freie Statusmenge | neu, wartet, abgelehnt, storniert, Vorbestellung; immer Farbe + Wort + Symbol | feste Rahmenbedingung |
| Zustandsset | zusätzlich offline (dauerhaft sichtbar) und vom Server abgelehnt (nie lautlos) | feste Rahmenbedingung |
| Beträge frei | nur vom Server, sonst „ca." | feste Rahmenbedingung |
| Icons aus Bibliothek oder eigenem SVG | nur eigenes SVG, kein Paket, keine Emojis | feste Rahmenbedingung |
| kleinste UI-Schrift 11 px | 14 px | Handgerät im Stress (eigene Entscheidung im Sinne von Impeccables Szenen-Regel) |
| Detektor-Prüfungen | zusätzlich F1–F13 aus den Rahmenbedingungen | feste Rahmenbedingung |

## Entscheidungen dieser Variante (kurz begründet)

- **North Star „Die Leuchttafel über dem Tresen":** das Objekt, das Personal und Gäste in jedem Liefer-Restaurant in Nummern lesen; trägt den Mechanismus „Nummer zuerst". Nicht aus den Werkzeugen der Zielgruppe (Bon, Durchschlag, Kasse), die auf Operate Kostüm wären.
- **Palette:** Restrained mit einem Committed-Feld. Leicht petrolgetönte Neutrale (Tresen-Grund `#EEF7F7`, Kachel-Weiß `#F9FDFD`), Aktionsleiste in Petrol-Tiefe `#08464B`, Marken-Petrol `#02A7A7` nur als Füllung mit Tafel-Tinte `#081E21` (5,81:1). Zustandsfamilie Blau/Ocker/Rot/Grün/Violett; „storniert" bewusst ohne Buntfarbe. Offline als einzige invertierte Fläche (Band-Schiefer).
- **Schrift:** Atkinson Hyperlegible Next für Text, Atkinson Hyperlegible Mono nur für Nummern, Beträge, Uhrzeiten (SIL OFL 1.1, Braille Institute). Begründung aus der Szene (Lesbarkeit für ungeschulte Aushilfen im Stress), nicht aus einem Thema; keine der Schriften steht auf Impeccables Listen.
- **Dichte:** „Tresen-Dichte": eine Spalte am Handgerät, 48/56-px-Ziele, höchstens vier Optionen je Entscheidung; zwei Spalten ab 840 px.
- **Signatur:** die **Nummernmarke** und die Geste „Nummer tippen, Marke füllt sich".

## Offene Fragen aus dieser Variante

> **Frage an Sirat:** Wessen Welt trägt die Restaurant-Website (Persuade)? Nach Impeccable bekäme jedes Restaurant eine eigene Herleitung aus seiner Welt; fluvo würde dann nur Bausteine, Zustände und Prüfverfahren liefern. Diese Variante beschreibt die Website deshalb nicht.

> **Frage an Sirat:** Darf für spätere Prüfungen das Impeccable-Detektor-Werkzeug (Rust-Binary bzw. npm-Paket) heruntergeladen und lokal ausgeführt werden? Bis dahin gilt die Prüfliste von Hand.

**Prüfpunkt vor dem Bau (keine Frage):** Die Schriftdateien von Atkinson Hyperlegible Next und Mono aus der offiziellen Quelle beziehen (Download nur auf Ansage), Lizenzdatei mit ablegen, Umlaute, „ß", „€" und die Unterscheidung 1/l/I und 0/O am Handgerät ansehen. Fällt die Mono-Variante weg, übernimmt Next mit `font-variant-numeric: tabular-nums` die Ziffern, sofern die Schrift das Merkmal führt; das ist vor dem Bau zu prüfen und nicht hier behauptet.

Weitere fachliche Fragen stehen im Surface Brief (`surface-annahme.md`, „Open decisions") und in `bausteine.md` (Offline-Band).

> **Nachtrag (ADR 0030, 2026-10-16):** System B ist jetzt die Basis für alle Entwürfe. Annahme-Gerät ist das Tablet quer (siehe DESIGN.md, Abschnitt „Annahme-Tablet"); Atkinson ist nur noch Ausgangswert, je Stimmung darf eine andere freie Schrift vorgeschlagen werden. Angaben weiter oben zu „zwei Spalten ab 840 px" und „nur Atkinson" sind dadurch überholt.

# Prüfverfahren (Variante B)

Impeccables Qualitätsboden, Verbotskatalog und Kritik-/Audit-Verfahren, in eigenen Worten übertragen auf fluvo. Angepasst nur dort, wo die festen Rahmenbedingungen es verlangen; jede Anpassung ist mit **[fluvo]** markiert. Grundsatz von Impeccable, unverändert: Ein sauberer Prüflauf ist ein Boden, kein Qualitätsbeweis. Ungeprüft und undokumentiert gilt als unfertig.

## 1. Ablauf

| Schritt | Wann | Wer | Ergebnis |
|---|---|---|---|
| Boden lesen | vor jeder Änderung an einer Oberfläche | Bauende | Abschnitt 2 und 3 im Kopf, nicht als Ritual angekündigt |
| Inspektion | nach dem Bau, höchstens **zwei Runden** im Bau-Faden | Bauende | Screenshots aller Zielbreiten und Zustände in einem gebündelten Durchgang, Mängel gesammelt behoben |
| Maschinelle Prüfung | einmal nach der zweiten Runde | Bauende | Prüfliste Abschnitt 3.3 + Kontrastskript; **[fluvo]** das Impeccable-Binary wird nicht heruntergeladen (fremde Quelle, Rückfrage nötig), die 59 Regeln werden von Hand bzw. mit eigenen Prüfungen abgedeckt |
| Abschluss-Prüfung | danach | **frischer** Prüfer ohne Gesprächsverlauf | Urteil `ship` / `fix` / `rebuild` / `recapture` (Abschnitt 6) |
| Dokumentation | nach dem letzten Fix | Documenter | DESIGN.md und design.json aus dem **Gebauten** neu abgeglichen |
| Kritik (UX) | vor jeder Vorführung bei Sirat und auf Anfrage | zwei getrennte Bewertungen A und B | Bericht nach Abschnitt 4 |
| Audit (technisch) | vor Freigabe und bei Verdacht | Prüfer | Punkte /20 nach Abschnitt 5, behebt nichts |
| Politur | nach Kritik | Bauende | Abarbeitung nach Abschnitt 7 |

**[fluvo]** Dieser Ablauf ordnet sich in den fluvo-Arbeitszyklus ein: Inspektion und maschinelle Prüfung gehören zu Phase 3 (Bauen), Abschluss-Prüfung und Kritik zu Phase 4 (`/review`, bei Oberflächen mit `react-reviewer` und `a11y-architect`), Audit zu Phase 5 (`/verify`), Dokumentation zu Phase 6.

## 2. Qualitätsboden (am gebauten Ergebnis prüfen, nicht als Absicht)

- **Kontrast:** Text und Platzhalter ≥ 4,5:1, große Schrift ≥ 3:1, **[fluvo]** UI-Grafik, Fokusring und Zustandsfarben ≥ 3:1, in **hell und dunkel**, gerechnet (Kontrastskript), nie geschätzt. Nebentext auf Farbflächen aus deren Farbton, nie grau.
- **Tiefe:** Schatten mit Versatz und weicher Unschärfe, nur für Blatt und Dialog. Kein farbiger Halo.
- **Abstände:** enge Gruppen, großzügige Trennung, mehr Raum über einer Überschrift als darunter; berechnete Werte lesen.
- **Schrift:** Zeilenlänge in Hinweisen und Dialogen ≤ 65 Zeichen, nur Stufen der Skala, echte deutsche Texte in jeder Breite durchspielen (30 bis 40 % länger als Englisch), nichts abgeschnitten.
- **Bewegung:** ein gestalteter Moment (Nummernmarke füllt sich), sonst nur Zustandswechsel; Inhalt im Ruhezustand sichtbar; reduzierte Bewegung mit bewusster Alternative.
- **Zustände:** hover, Fokus, gedrückt, deaktiviert, lädt, Fehler, leer, gewählt, Erfolg, dazu **[fluvo]** offline (dauerhaft sichtbar), vom Server abgelehnt (nie lautlos), „ca."-Beträge.
- **Browser-Flächen:** Fokusringe, Textauswahl (`::selection` in Petrol-Hauch), Einfügemarke (`caret-color` Petrol-Tiefe), Unterstreichungs-Abstand, Ziffern in Beträgen aus der Palette bzw. dem Mono-Schnitt. **[fluvo]** Keine eigenen Scrollbalken (Operate: keine erfundenen Standard-Bedienelemente).
- **Texte:** Knöpfe nennen ihre Handlung, Fehler nennen Problem und Ausweg, ein Begriff je Sache (Glossar unten).
- **Abdeckung:** jede Anforderung aus dem Surface Brief ist vorhanden und in Sekunden auffindbar.
- **[fluvo] Tippziele:** ≥ 48 × 48 px, 8 px Abstand, Primärknopf 56 px.
- **[fluvo] Breite:** 360 px ohne waagrechtes Scrollen, 200 % Textgröße ohne Verlust.

### Glossar (ein Wort je Sache)

Bestellart (Lieferung, Abholung, Mitnehmen) · Artikel · Größe · Extra · Notiz · Warenkorb · Warenwert · Liefergebühr · Mindestbestellwert · Summe · Liefergebiet · Zone · Lieferzeit / Abholzeit · Vorbestellung · momentan aus · Annahmestopp · angelegt · abgelehnt · storniert · offline · Aktion wartet. Nicht verwenden: „Order", „Cart", „Checkout", „Lieferbereich", „Lieferradius", „ausverkauft" (statt momentan aus), „Fehler 500".

## 3. Verbotskatalog

Impeccable unterscheidet: Die meisten Punkte sind Kategorie-Standards, die der Auftrag zurückverdienen kann; wer bei freier Wahl dazu greift, hat nicht entschieden und schreibt das Element neu, statt es abzuschwächen. **Absolutes Verbot** ohne Ausnahme: Kicker/Augenbrauen-Label über einer Überschrift.

### 3.1 Gerüste und Gewohnheiten

1. Gleich große Karten aus Symbol, Überschrift und Text als Seitenstruktur; Karten in Karten (immer falsch).
2. Die „große Zahl"-Vorlage: riesige Kennzahl, kleines Label, Nebenzahlen, Akzent. **[fluvo]** Im Inhaber-Umsatzbereich besonders wachsam.
3. **Kicker über Überschriften — Verbot.**
4. Abschnittsnummern (01/02/03), außer die Reihenfolge ist selbst Information. **[fluvo]** Bestell- und Artikelnummern sind Inhalt, nicht Dekor, und erlaubt.
5. Dialog für eine Aufgabe, die weder Unterbrechung noch geschützten Fokus braucht.
6. Verlaufsschrift.
7. Glas und Unschärfe als Dekoration.
8. Farbiger Rand links/rechts über 1 px an Karten, Zeilen, Hinweisen, Bändern.
9. Harte Versatzschatten ohne neobrutalistische Welt.
10. Sparklines, Fortschrittsringe, weich beschattete Rechtecke als Inhaltsersatz.
11. Monospace als Technik-Kostüm. **[fluvo]** Mono nur für Nummern, Beträge, Uhrzeiten (The Numbers Are Data Rule).
12. Systemschrift als Display-Stimme einer Seite mit eigener Welt.
13. Unicode-Glyphen oder Emojis als Symbole. **[fluvo]** Auch keine Icon-Pakete; eigene SVG, ein Strich, ein Gewicht.
14. Geometrische Masken als Ersatz für echte Konturen.
15. Hell oder dunkel nach Kategorie statt nach Nutzungsszene.
16. Die vier Kalibrierungs-Looks bei freier Ästhetik: Creme + kontrastreiche Serif + Terrakotta; Fast-Schwarz + ein Neon + Leuchtkanten; Zeitungs-Haarlinien + kursive Serif + gesperrte Mono-Labels; flache Druckfarbe + schwarze Kästen + Versatzschatten + schwere Condensed.
17. Vorlagen-Skelette: geteilter Hero mit Badge-Reihe, zentrierte Überschrift über Kartenreihe.
18. Verläufe, Glas, generische Symbolkacheln oder Polygon-Ausschnitte statt echter Inhalte.
19. Nachgeahmtes Material (Fasen, Prägung, gebürstetes Metall).
20. Operate: dekorative Bewegung; uneinheitliches Bedienvokabular; Display-Schrift in Labels, Knöpfen, Daten; neu erfundene Standard-Bedienelemente; volle Sättigung auf inaktiven Zuständen; Dialog als erste Idee; **Werkzeug-Kostüm**. **[fluvo]** Konkret verboten: Durchschlag-Zettel, Thermobon-Streifen, Kassen-Tastenfeld, Leuchttafel als Seitenlayout (die Tafel liefert nur Schrift, Palette, Dichte und die Nummernmarke).
21. Reines Schwarz oder reines Grau/Weiß; graue Schrift auf Farbe; Federn/Elastik.

### 3.2 Texte

Werbe-Schlagwörter („nahtlos", „revolutionär", „next level", „smart" als Füllwort); wiederholte Kadenz „X. Kein Y."; zu viele Gedankenstriche; „… ist nur Theater"-Rahmung; „OK", „Ja", „Nein", „Absenden" als Knopftext; interne Fehlercodes als Hauptnachricht; versprochene Ursachen, die das System nicht kennt; Witze bei Geld, Fehlern, Datenschutz.

### 3.3 Prüfliste der 59 Detektor-Regeln (von Hand bzw. mit eigenen Prüfungen)

Spalte „Prüfung" sagt, wie ohne das Binary geprüft wird: **Auge** = Screenshot-Durchsicht, **Werte** = berechnete Styles im Browser, **Skript** = Kontrastskript oder ein eigenes kleines Prüfskript im Repo.

**Kategorie „slop" (31)**

| Regel | Kurz | Prüfung | fluvo |
|---|---|---|---|
| side-tab | dicker Farbrand an einer Kartenseite | Werte | |
| border-accent-on-rounded | dicker Akzentrand auf gerundeter Karte | Werte | |
| overused-font | Inter, Roboto, Fraunces, Geist, Plus Jakarta Sans, Space Grotesk | Werte | Liste bleibt verboten. Ausgangswert Atkinson Hyperlegible Next/Mono; jede Stimmung darf eine eigene Schrift vorschlagen: SIL OFL oder Apache-2.0, selbst gehostet, nicht auf der Liste, mit Name, Lizenz und Schnitten in der Begleitnotiz. Nach Sirats Wahl gilt die gewählte Schrift als Regel. Im Entwurf erlaubt, im Produktcode Rückfrage an Sirat (neue Abhängigkeit) (ADR 0030, 2026-10-16) |
| flat-type-hierarchy | Überschrift/Text an keiner Stufe ≥ 1,25× | Werte | Title 20 / Body 16 = 1,25; Tablet-Lesestufe 24 / 18 = 1,33 (ADR 0030, 2026-10-16) |
| gradient-text | Verlauf in Schrift | Werte | |
| ai-color-palette | Lila-Verläufe, Cyan/Neon auf Dunkel | Auge | **[fluvo]** Markenpetrol ist Auftrag; im Dunklen nur als Füllung, ohne Leuchten |
| cream-palette | Creme-Grund als Reflex | Auge | |
| nested-cards | Karten in Karten | Auge | |
| monotonous-spacing | überall gleicher Abstand | Werte | Rhythmus 8 / 24 / 32 |
| bounce-easing | Federn, Elastik | Werte | |
| pulsing-dot | pulsierender Punkt ohne Live-Daten | Auge | **[fluvo]** nur bei wirklich eingehender KI-Bestellung |
| blinking-cursor | Blink-Cursor ohne Feld | Auge | |
| shape-assembled-illustration | Illustration aus Grundformen | Auge | |
| dark-glow | Farbhalo, farbiger Blur-Schatten auf Dunkel | Werte | |
| radial-halo | radialer Glüh-Hintergrund | Werte | |
| radial-spotlight-glow | Spotlight hinter Bereich | Werte | |
| marquee | Laufschrift | Auge | |
| icon-tile-stack | Symbolkachel über Überschrift | Auge | |
| italic-serif-display | übergroße kursive Serif | Auge | |
| hero-eyebrow-chip | Mini-Label/Pille über Überschrift | Auge | |
| kicker-above-heading | gesperrtes Label über Überschrift (Verbot) | Auge | |
| numbered-section-labels | Nummern an Abschnittsköpfen | Auge | Bestell-/Artikelnummern ausgenommen |
| em-dash-overuse | Gedankenstrich-Übersättigung | Skript | |
| marketing-buzzword | SaaS-Phrasen | Skript | deutsche Liste in 3.2 |
| aphoristic-cadence | „X. Kein Y." mehrfach | Auge | |
| oversized-h1 | ganzer Satz in Display-Größe | Werte | höchste Stufe 28 px |
| extreme-negative-tracking | zu enge Laufweite | Werte | keine negative Laufweite |
| gpt-thin-border-wide-shadow | Kartenreihe mit Haarlinie + breitem Schatten | Werte | |
| repeating-stripes-gradient | Streifen als Dekor | Werte | |
| codex-grid-background | Rasterlinien-Hintergrund | Auge | |
| theater-slop-phrase | „… ist nur Theater" | Skript | |

**Kategorie „quality" (28)**

| Regel | Kurz | Prüfung | fluvo |
|---|---|---|---|
| organic-clip-path | Polygon-Ausschnitt als Kontur | Werte | |
| buried-raster | Bild unter fast deckendem Verlauf | Auge | |
| broken-image | leeres oder fehlendes Bild | Auge | |
| script-error | ungefangener Fehler beim Laden | Konsole | |
| content-hidden-at-rest | Text bleibt unsichtbar | Auge | |
| edge-flush-cards | Waagrecht-Scroller ohne Rand | Auge | keine Waagrecht-Scroller auf der Annahme |
| text-occlusion | Text überdeckt | Auge | Aktionsleiste darf nichts verdecken |
| first-viewport-column-overflow | Einstiegsspalte läuft weit unter den Falz | Auge | |
| gray-on-color | graue Schrift auf Farbe | Skript | |
| low-contrast | unter 4,5:1 bzw. 3:1 | Skript | **[fluvo]** auch UI-Grafik und Zustände, hell und dunkel |
| line-length | Zeilen > ~80 Zeichen | Werte | ≤ 65 Zeichen in Hinweisen |
| cramped-padding | Text < 8 px vom Rand | Werte | 12 bis 16 px |
| body-text-viewport-edge | Text < 16 px vom Bildschirmrand (≤ 480 px: 12 px) | Werte | **[fluvo]** 16 px auch auf dem Handgerät |
| tight-leading | Zeilenhöhe < 1,3 | Werte | Text 1,5 |
| skipped-heading | übersprungene Überschriftenebene | Werte | |
| heading-rhythm | Überschrift näher am Vorigen als am Eigenen | Werte | |
| justified-text | Blocksatz ohne Trennung | Werte | |
| tiny-text | Text < 12 px | Werte | **[fluvo]** nichts < 14 px |
| undersized-ui-text | UI-Text < 11 px | Werte | **[fluvo]** nichts < 14 px |
| all-caps-body | Versalien-Passagen | Werte | keine Versalien-Labels |
| wide-tracking | Laufweite > 0,05em im Text | Werte | |
| text-overflow | Inhalt läuft schädlich über | Auge | deutsche Langwörter prüfen |
| repeated-container-text | gleicher Text ≥ 3× in einem Panel | Auge | |
| clipped-overflow-container | Kind wird abgeschnitten | Auge | Blatt und Dialog über `<dialog>`/fixed |
| design-system-font | Schrift nicht in DESIGN.md | Werte | Im Entwurf zählt auch die in der Begleitnotiz der Stimmung genannte Schrift; nach Sirats Wahl wird sie in DESIGN.md eingetragen (ADR 0030, 2026-10-16) |
| design-system-color | Farbe nicht in DESIGN.md/Rampen | Werte | |
| design-system-radius | Radius nicht in der Skala | Werte | 4 / 6 / 8 / 16 / 999 |
| design-system-font-size | Größe nicht auf der Skala (± 0,5 px) | Werte | 14 / 16 / 18 / 20 / 24 / 28 / 32; auf dem Annahme-Tablet die Tablet-Lesestufe aus DESIGN.md, nichts unter 16 px (ADR 0030, 2026-10-16) |

### 3.4 [fluvo] Zusätzliche Prüfpunkte aus den festen Rahmenbedingungen

| ID | Befund | Schwere mindestens |
|---|---|---|
| F1 | Zustand nur über Farbe (ohne Wort und Symbol) | P1 |
| F2 | Tippziel unter 48 × 48 px oder Ziele näher als 8 px | P1 |
| F3 | Bruch, Abschneiden oder Waagrecht-Scrollen bei 360 px oder 200 % Text | P1 |
| F4 | Server-Ablehnung ohne sichtbare, angesagte Meldung oder mit verlorenen Eingaben | P0 |
| F5 | Offline-Zustand nicht dauerhaft sichtbar oder ohne Zahl wartender Aktionen | P1 |
| F6 | Betrag ohne Server-Bestätigung ohne „ca." | P0 |
| F7 | Screen ohne einen der Zustände leer, laden, offline, abgelehnt, Fehler, oder nur in einem Thema | P1 |
| F8 | Emoji, Unicode-Symbol oder Icon-Paket | P2 |
| F9 | Echte oder echt wirkende Personendaten in Beispielen, Personendaten in URL oder Fehlermeldung | P0 |
| F10 | Liefer-/Abholzeit als Freitext | P1 |
| F11 | Primärknopf stumm deaktiviert | P1 |
| F12 | Schrift oder Ressource von fremdem Server geladen; neue Abhängigkeit (Ausnahme: im Entwurf die vorgeschlagene Schrift einer Stimmung, selbst gehostet (ADR 0030, 2026-10-16)) | P1 |
| F13 | Hinterlegte Stammkunden-Adresse ohne Bestätigung eingesetzt | P0 |

## 4. Kritik (UX)

**Zwei getrennte Bewertungen,** die einander nicht sehen: **A** Design-Blick (wie ein Design-Director), **B** Belege (Prüfliste 3.3/3.4, Kontrastskript, Screenshots). A ist fertig, bevor B in die Zusammenführung kommt (Ankereffekt). Läuft beides in einem Kontext, steht in der ersten Zeile: `DEGRADED: single-context (<Grund>)`.

**Berichtsaufbau:** Methodenzeile → Design-Health-Punkte → Urteil zur Eigenständigkeit („für fluvo gemacht oder austauschbar?") → Gesamteindruck → 2 bis 3 Stärken → **3 bis 5 Hauptprobleme** mit P0–P3, Warum, Fix, vorgeschlagenem Befehl (polish, clarify, harden, adapt, distill, quieter, bolder, layout, typeset, colorize) → Persona-Warnzeichen → kleinere Beobachtungen → zugespitzte Fragen → Trendzeile gegen die letzte Kritik → am Ende **2 bis 4 gezielte Fragen** mit konkreten Optionen (oder „Fragen entfallen: <Grund>", nur bei weniger als drei Hauptproblemen).

**Zehn Heuristiken nach Nielsen, je 0 bis 4** (0 = fehlt/verhindert die Aufgabe, 2 = vorhanden mit spürbaren Lücken, 4 = vorbildlich, kein Befund):
1. Sichtbarkeit des Systemstatus (**[fluvo]** offline, „ca.", Liefergebiet prüft, Bon wird gedruckt)
2. Passung zur realen Welt (Nummern, Bestellarten, Raster wie am Tresen)
3. Kontrolle und Freiheit (Rückgängig, Zurück-Geste, Entwurf bleibt)
4. Konsistenz und Standards (eine Nummernmarke, ein Knopfvokabular, Android-Erwartungen)
5. Fehlervermeidung (Pflichtangaben, Raster statt Freitext, kein Doppel-Senden)
6. Wiedererkennen statt Erinnern (Stammkunde, Zonenwert vorausgewählt)
7. Flexibilität und Effizienz (Nummernsuche, Tastatur, Direkt-Hinzufügen)
8. Ästhetik und Minimalismus (eine Sache je Moment, ≤ 4 Optionen)
9. Fehler erkennen und beheben (was, warum, wie weiter; Eingaben bleiben)
10. Hilfe und Dokumentation (lehrende Leerzustände, Hilfetexte, die eine Frage beantworten)

**Bänder (von 40):** 36–40 Exzellent · 28–35 Gut · 20–27 Akzeptabel · 12–19 Schwach · 0–11 Kritisch. Die meisten echten Oberflächen liegen bei 20 bis 32.

**Schwere:** P0 blockiert die Aufgabe · P1 erschwert erheblich oder verletzt **WCAG 2.2 AA** [fluvo statt 2.1], vor Freigabe zu beheben · P2 klein, Umweg existiert · P3 Politur. Faustregel: Würde die Annahme deswegen den Inhaber anrufen, ist es mindestens P1.

**Kognitive Last, 8 Punkte:** ein Fokus je Moment · Gruppen ≤ 4 · Gruppierung nach Bedeutung · klare Hierarchie · eins nach dem anderen · ≤ 4 sichtbare Optionen je Entscheidung · nichts aus dem vorigen Schritt merken müssen · gestaffelte Offenlegung. 0–1 Verstöße gut, 2–3 mittel, ab 4 kritisch. Typische Verstöße: Optionswand, Gedächtnisbrücke, versteckte Navigation, Fachjargon, Rauschboden, uneinheitliches Muster, Mehrfachaufgabe, Kontextwechsel.

**Personas.** Für die Annahme gelten aus Impeccables Satz **Casey** (abgelenkt, mobil, einhändig, Unterbrechungen, schwaches Netz), **Jordan** (Erstnutzer: erste Handlung in 5 Sekunden klar), **Sam** (TalkBack, externe Tastatur, 200 % Zoom), dazu **Riley** (Grenzfälle: Neuladen mitten im Ablauf, Netz weg beim Senden, sehr lange Artikelnamen). **[fluvo]** Dazu zwei eigene, aus dem Kontext der Anwendungsfälle:

- **Aushilfe im Stoßgeschäft „Jana"** — Profil: zweiter Abend im Laden, keine Einweisung, Telefon zwischen Schulter und Ohr, Deutsch als Zweitsprache. Verhalten: tippt Nummern, liest nur Fettes, wartet nicht auf Ladeanzeigen. Warnzeichen: muss suchen, wo „weiter" ist; versteht „Mindestbestellwert unterschritten" nicht als Handlungsangebot; Knopf ohne Reaktion.
- **Stammkraft am Tresen „Deniz"** — Profil: kennt alle Nummern auswendig, nimmt drei Bestellungen in fünf Minuten auf, wechselt zwischen Telefon und Gast. Verhalten: will ohne Blatt direkt hinzufügen, nutzt Stammkunden-Erkennung, ändert Zonenzeit für heute. Warnzeichen: jede Zusatzbestätigung, jede Animation, jeder Schritt, der die Tastatur schließt.

Für den Inhaber-Bereich: **Alex** (Power-User) und **Sam**, dazu „Inhaber unterwegs" (zwischen zwei Lieferungen am Handy, eine Preisänderung in unter 60 Sekunden).

**Ton der Kritik:** direkt und konkret („der Knopf ‚Weiter: Kunde'", nicht „einige Elemente"), Problem und Wirkung auf die Person nennen, kein „man könnte erwägen", rücksichtslos priorisieren. Ablage als datierter Kritik-Schnappschuss mit Gesamtpunktzahl, Höchstpunktzahl, Zahl der P0/P1; die Politur schließt ihn erst, wenn alle Hauptprobleme erledigt sind.

## 5. Audit (technisch, behebt nichts)

Fünf Dimensionen je 0 bis 4, Summe /20:

1. **Barrierefreiheit** — **[fluvo] WCAG 2.2 AA**, zusätzlich zu 2.1 besonders: Fokus nicht verdeckt (2.4.11; Aktionsleiste und Bänder dürfen den Fokus nicht verdecken), Zielgröße (2.5.8; fluvo verlangt 48 px statt 24), Ziehen nicht als einzige Bedienung (2.5.7; kein Wischen ohne Knopf), einheitliche Hilfe (3.2.6), keine doppelte Eingabe (3.3.7; Stammkunde, Entwurf bleibt), zugängliche Anmeldung (3.3.8; PIN ohne Rätsel). Dazu Kontrast hell und dunkel, Namen, Live-Regionen, Fokusreihenfolge, TalkBack.
2. **Leistung** — Start der Annahme bis Fokus im Suchfeld; Suche reagiert sofort auf der geladenen Karte; nur genutzte Schriftschnitte; keine Bewegung an Layout-Eigenschaften.
3. **Thematisierung** — keine fest eingetragenen Farben außerhalb der Tokens; dunkles Thema vollständig über `-night`-Rollen; keine Mischung von Token und Einzelwert.
4. **Responsive** — 360, 412, 600, 840, 1200 px und das Annahme-Tablet 1280 × 800 quer sowie 800 × 1280 hoch (ADR 0030, 2026-10-16); Hoch- und Querformat; Tastatur-Einblendung verdeckt weder Feld noch Aktionsleiste (Tablet quer: Tastatur ≈ halbe Höhe, Regeln in DESIGN.md „Annahme-Tablet" (ADR 0030, 2026-10-16)); Safe-Area; 200 % Text.
5. **Umsetzungstreue** — Prüfliste 3.3/3.4 und ein in sich stimmiges, fluvo-eigenes System („hier anfangen").

**Bänder:** 18–20 Exzellent · 14–17 Gut · 10–13 Akzeptabel · 6–9 Schwach · 0–5 Kritisch. Jeder Befund mit P0–P3, Ort, Kategorie, Wirkung, WCAG-Bezug, Empfehlung, Befehl; dazu wiederkehrende Muster und positive Befunde; wenige P3.

## 6. Abschluss-Prüfung (frischer Prüfer)

Ein Prüfer **ohne Gesprächsverlauf**, nur mit: Auftrag, Surface Brief samt Direction contract, PRODUCT.md, DESIGN.md, bausteine.md, diesem Prüfverfahren und den Screenshots. Reihenfolge, fest:

0. **Belege gültig?** Keine schwarzen oder leeren Flächen, richtige Ausschnitte, Bewegung abgeschaltet, alle verlangten Breiten und beide Themen da.
1. **Bestand:** Wurde gespeichert, was behauptet wird?
2. **Treue:** **[fluvo]** Da Operate code-geführt ist, gibt es kein Bild-Comp; die Elementmatrix prüft gegen FIRST VIEWPORT und die Signatur-Geste des Vertrags: je Element passt / angepasst / fehlt / widersprochen / ungefragt hinzugefügt; Pflichtzeilen SCHRIFT, MATERIAL (Palette), GRUND.
3. **Decke:** Welche Mittel der Welt wurden nicht genutzt (z. B. Nummernmarke fehlt im Warenkorb)?
4. **Vertrag** Block für Block (THESIS bis FINISH).
5. **Wahrheit:** keine erfundenen Aussagen, Beispieldaten erkennbar synthetisch.
6. **Boden:** Abschnitt 2 und 3.

Ausgabe: eine Urteilszeile und genau fünf Abschnitte `persistence`, `fidelity`, `ceiling`, `material_fixes` (höchstens 8, geordnet), `keep`. Kein Lob, keine Zusammenfassung. Urteil abgeleitet, nicht gefühlt: `recapture` (Belege ungültig) · `rebuild` (Treue im Ganzen gescheitert) · `fix` (Liste nicht leer) · `ship` (nichts fehlt oder widerspricht). Höchstens zwei Fix-Runden ohne Sirat; das Urteil wird nie abgeschwächt und nur in der geprüften Reichweite berichtet („drei Fixes behoben" heißt nicht „keine Probleme mehr").

**Pflicht-Belege [fluvo]:** Screenshots bei 360 × 740 (Handgerät), 412 × 915, 840 × 1180 und 1280 × 800 (Annahme-Tablet quer, Hauptfall; dazu 1280 × 800 mit offener Bildschirmtastatur (ADR 0030, 2026-10-16)), jeweils hell und dunkel, dazu 360 px mit 200 % Text; Zustände: leer, Treffer zu „23", momentan aus, Blatt mit Größe/Extras, Warenkorb, Stammkunde erkannt, Liefergebiet gefunden/außerhalb/prüft/offline/nicht eindeutig, unter Mindestbestellwert, Annahmestopp, Vorbestellung, offline mit wartenden Aktionen, vom Server abgelehnt, Fehler, angelegt. Für Gesten angeben, womit belegt (emuliert, Gerät).

## 7. Politur (Reihenfolge)

Abweichungen erst einordnen (fehlendes Token, Einzelumsetzung, Bruch im Konzept, örtlicher Fehler), dann in dieser Reihenfolge:

1. blockierte Aufgabe, Datenverlust, irreführender Zustand, unzugängliche Wege (**[fluvo]** F4, F6, F9, F13 zuerst);
2. fehlende Zustände (laden, leer, Fehler, Erfolg, deaktiviert, Berechtigung, **offline**, **abgelehnt**);
3. Ablauf, Hierarchie, Responsive, Abweichung vom Design-System;
4. visuelle und Bewegungs-Uneinheitlichkeit;
5. Aufräumen.

Keine Ecke perfektionieren, während der Rest unter der Latte bleibt. Politur ist keine versteckte Neugestaltung.

## 8. Abweichungen von Impeccable in diesem Verfahren

| Impeccable | fluvo-Variante B | Grund |
|---|---|---|
| WCAG 2.1 AA | WCAG 2.2 AA | feste Rahmenbedingung |
| Tippziel 44 px | 48 px, Primärknopf 56 px | feste Rahmenbedingung, Stress, eine Hand |
| UI-Text ≥ 11 px, Text ≥ 12 px | nichts < 14 px, Felder 16 px; Annahme-Tablet nichts < 16 px (ADR 0030, 2026-10-16) | Handgerät, halber Blick; Tablet 50–70 cm entfernt |
| Detektor-Binary und Hook | Prüfliste von Hand + Kontrastskript | kein Download aus fremder Quelle ohne Sirats Ansage |
| Statusmenge frei | neu, wartet, abgelehnt, storniert, Vorbestellung fest | feste Rahmenbedingung |
| Zustandsset hover … error | dazu offline (dauerhaft) und vom Server abgelehnt | feste Rahmenbedingung |
| Kontrast 3:1 für UI-Grafik | auch für Zustandsfarben, in beiden Themen | feste Rahmenbedingung |
| Kritik-Ablage unter `.impeccable/critique/` | datierte Datei neben diesem Verfahren | fluvo-Ordnerstruktur |

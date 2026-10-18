> **Archiv, nicht maßgeblich.** Lokaler Stand des Design-Systems „Fokus“ vom 18.10.2026, abgelöst durch das Claude-Design-System „fluvo Fokus“ (https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa). Im Repo gilt nur noch `docs/konzept/oberflaechen/design-system/tokens.css`. Links in dieser Datei können ins Leere zeigen. Die Seiten hier laufen weiter mit der Kopie von tokens.css in diesem Ordner.

# fluvo Design-System „Fokus“

- **Status:** angenommen als Anker (Sirat, 2026-10-18, [ADR 0032](../../../decisions/0032-design-system-fokus.md))
- **Gilt für:** alle Oberflächen von fluvo: Annahme, Inhaber-Bereich, Betreiber-Zentrale, später Küche, Fahrer und Restaurant-Website
- **Herkunft:** Variante 8 „Fokus“ der Design-Exploration vom 16.–18.10.2026 (acht Richtungen, geprüft gegen ui-ux-pro-max, impeccable und taste-skill, Bewertung 29/30)

## Die eine Quelle

| Datei | Inhalt | Regel |
|---|---|---|
| [tokens.css](tokens.css) | Farben (hell + dunkel), Schrift, Größen, Abstände, Radien, Bewegung, Bedienmaße | **Einzige Quelle für Werte.** Kein Hex-Wert, keine Pixelgröße außerhalb dieser Datei. |
| [bausteine.css](bausteine.css) | wiederverwendbare Bausteine (Knopf, Jetzt-Leiste, Spalte, Zeile, Seitenblatt …) | nutzt nur Tokens; Seitenlayouts gehören nicht hinein |
| [bausteine.md](bausteine.md) | Zweck, Aufbau, Zustände und Regeln je Baustein | vor dem Bau einer Oberfläche lesen |
| [referenz/annahme-uebersicht/](referenz/annahme-uebersicht/index.html) | Referenz-Screen: Annahme, Default View, mit allen Zuständen | so sieht „richtig“ aus |
| [index.html](index.html) | lebende Übersicht: Tokens, Bausteine, beide Themen | zum Nachschlagen im Browser |
| [pruefung/](pruefung/) | `kontrast.mjs` (Token-Paare), `audit.mjs` (Browser: Überlauf, Tippziele, Kontrast) | läuft vor jeder Abgabe einer Oberfläche |

Ansehen: Startbefehl „design-system“ in der App oder `node docs/konzept/oberflaechen/design-system/serve.mjs`, dann http://127.0.0.1:4794.

## Haltung

1. **Werkzeug, kein Erlebnis.** Bedien-Screens unter Zeitdruck (impeccable-Modus „Operate“): vertraute Muster vor Ausdruck, jeder Zustand gestaltet.
2. **Eine Sache groß.** Was jetzt zu tun ist, steht oben in der Jetzt-Leiste, genau eine Sache. Alles andere ist ruhig.
3. **Ordnen nach der nächsten Handlung**, nicht nach Datenart: Spalten heißen wie das, was zu tun ist („Quittieren“, „Am Tresen kassieren“, „Lieferungen“).
4. **Ruhe durch Fläche, nicht durch Linien und Schatten.** Tiefe entsteht über Flächentöne; Schatten nur für Schwebendes (Seitenblatt, Meldung); Linien nur in Tabellen.
5. **Die Marke arbeitet mit.** Die Welle mit drei Knoten aus dem Logo zeigt den Stand einer Bestellung (Wellen-Status), sie ist keine Dekoration.
6. **Klartext.** Kurze deutsche Handlungswörter, Zustand immer mit Wort, nie nur Farbe.

## Marke

Aus dem fluvo-Branding (Stand 2026-07-24): Teal `#14B8A6`, Teal dunkel `#0D9488`, Sky `#38BDF8`, Text `#12312E` / `#4B6B68`, Schrift Nunito, Zeichen „Welle mit drei Knoten“ (Anruf → Küche → Fahrer), Tagline „Reibungslos – vom Anruf bis zum Kunden.“

**Pflichtregeln**
- **Auf Teal nie weiße Schrift** (nur 2,5:1). Schrift auf Teal ist `--color-on-primary` (hell: Markentext dunkel, dunkel: Grund-Schwarz).
- Hover auf Teal wird **heller** (`#2DD4BF`), nicht dunkler.
- `--brand-*`-Tokens nur für Logo und Wellen-Status; alles andere nutzt die Rollen `--color-*`.
- **Rot ist nie Marke**, nur Fehler und „über der Zeit“. Orange (warme Markenalternative) heißt immer „Quittieren / Aufmerksamkeit“.
- Logo links im Kopf jeder Oberfläche: Welle + Wortmarke „fluvo“ (Nunito 800, −0,03 em).

## Farbe: Rollen und Bedeutung

| Rolle | Bedeutet | Nie für |
|---|---|---|
| `primary` (Teal) | die Haupthandlung einer Zeile/eines Blatts (Kassieren, Geliefert) | Deko, Überschriften |
| `attention` (Orange) | wartet auf Quittung, unquittiert gedruckt | Fehler |
| `error` (Rot) | Fehler, abgelehnt, über der Zeit, offline | Marke, Storno-Knopf |
| `info` (Blau) | Vorbestellung, neutrale Hinweise | Handlungen |
| `success` | „Alles im Fluss“, erledigt | Hauptknöpfe |
| `accent` (Sky) | gewählt / offen (Rahmen) — **nur zusätzlich** zu Wort oder `aria-pressed`/`aria-expanded` | alleiniger Zustandsträger (2,1:1) |
| `surface`, `surface-2`, `surface-3` | Ebenen: Zeile/Blatt, Spalte, Hover/gewählt | Text |

Jede neue Kombination aus Schrift und Fläche wird vorher in `pruefung/kontrast.mjs` eingetragen.

## Themen: hell und dunkel

- **Hell ist der Ausgang** (heller Tresen). **Dunkel** ist eigens gestaltet (tiefes Teal-Schwarz, Markenhell als Text), nicht invertiert.
- Umschalter **Auto · Hell · Dunkel** im Kopf; Auto folgt dem Gerät. Die Wahl merkt sich nur der Browser (keine Kontoeinstellung).
- Beim Umschalten setzt die Seite für zwei Frames die Klasse `theme-switching` (Überblendungen aus), sonst bleiben Hintergründe im alten Thema hängen (im Audit gefunden: 1,1:1).
- Beide dunklen Blöcke in `tokens.css` müssen gleich sein; `kontrast.mjs` prüft das.

## Schrift

- **Nunito**, eine Familie für alles. Ziffern sind ab Werk gleich breit (Beträge und Uhrzeiten springen nicht).
- Skala: 15 · 17 · 22 · 28 · 48 px. **Nichts Lesbares unter 15 px** (Tablet auf 50–70 cm).
- Gewichte 500 (Text) · 600 · 700 (Knöpfe, Namen) · 800 (Nummern, Überschriften, Logo).
- Die 48 px gibt es pro Ansicht **einmal**: für die eine große Zahl (Restzeit).
- **Im Produkt selbst hosten** (DSGVO). Die Referenz lädt sie nur zur Ansicht von Google.

## Abstand, Radius, Bewegung

- 4er-Raster: 4 · 8 · 12 · 16 · 24 · 32 · 48. Eng innerhalb einer Gruppe (8–12), weit zwischen Gruppen (16–32).
- Radius: 10 (Innenflächen) · 16 (Zeilen, Hinweise) · 24 (Spalten, Jetzt-Leiste) · Pille (Knöpfe, Umschalter, Zähler).
- Bewegung 140–220 ms, nur für Zustandswechsel (Hover, Hintergrund). Keine Lade-Choreografie, kein Bounce, kein Pulsieren. `prefers-reduced-motion` schaltet Übergänge ab.

## Bedienung und Barrierefreiheit

- Tippziele: **52 px** Standard, **44 px** in Zeilen (Minimum), **64 px** für die eine Haupthandlung.
- Fokus immer sichtbar: 3 px Umriss `--color-focus`, 3 px Abstand.
- **Nie stumm deaktivieren:** Geht eine Handlung nicht (offline, keine Schicht), bleibt der Knopf antippbar (`aria-disabled="true"`), sieht gesperrt aus und erklärt beim Antippen den Grund. Der Grund steht zusätzlich als Text daneben.
- Meldungen über eine feste Live-Region (`aria-live="polite"`), Fehler als `role="alert"`.
- Seitenblatt: Fokus springt hinein, Schließen per Knopf, Schleier oder Escape.
- Zustand nie nur über Farbe: immer Wort (und wo sinnvoll Symbol).
- WCAG 2.2 AA in beiden Themen; geprüft mit `pruefung/`.

## Sprache und Inhalt

- Handlungswörter: **Quittieren · Kassieren · Geliefert · Nie abgeholt · Ändern · Stornieren · Ansehen · Schließen**. Knöpfe nennen die Handlung, nicht „OK“.
- Markenton in Ruhe- und Leerzuständen: „Alles im Fluss.“, „Nichts brennt.“, „Niemand wartet am Tresen.“ — ruhig, kurz, kein Werbesprech.
- Formate: Beträge `28,40 €` (vom Server, nie im Client gerechnet), Uhrzeit `19:42`, Dauer „7 Min“, Restzeit `0:40`.
- Keine Personendaten in URLs, Titeln oder Meldungen, die geloggt werden könnten (Regel 8).

## Muster für Seiten

1. **Kopf:** Logo · Ort und Zeit · Schicht · rechts Umschalter und Start-Knöpfe.
2. **Jetzt-Leiste:** das Dringendste (unquittiert → über der Zeit → „Alles im Fluss“). Bleibt beim Scrollen stehen.
3. **Hinweise:** Fehler, offline, abgelehnt — unter der Jetzt-Leiste, mit Ursache und Ausweg.
4. **Inhalt:** Spalten nach nächster Handlung mit kompakten Zeilen; Details im **Seitenblatt**, nicht in einer neuen Seite.
5. **Fuß:** Erledigtes, eingeklappt.

**Dringlichkeit, überall gleich:** unquittiert > über der Zeit > nach Fälligkeit > nach Eingang.
**Breiten:** Tablet quer 1280 (Hauptfall) · Tablet hoch 800 · Handy 390 und 360. Kein horizontales Scrollen.

## Verboten

Weiße Schrift auf Teal · Hex-Werte oder Pixelgrößen außerhalb der Tokens · Schatten auf ruhenden Elementen · Trennlinien außerhalb von Tabellen · farbige Seitenkanten · Verläufe, Glows, Glas-Effekte · Lila/Violett · Creme-Grund · Serifen- oder Display-Schriften in Bedienelementen · Monospace als Stil · Emoji als Symbole · stumm deaktivierte Knöpfe · Zustand nur über Farbe · mehr als eine 48-px-Zahl je Ansicht · Lade-Animationen und Pulsieren · Text unter 15 px · Tippziele unter 44 px.

## Prüfung vor jeder Abgabe einer Oberfläche

1. `node docs/konzept/oberflaechen/design-system/pruefung/kontrast.mjs` — grün.
2. Im Browser: `const { audit } = await import('/pruefung/audit.mjs')` und dann `audit('<pfad>', { theme: 'light' })` und `{ theme: 'dark' }` — keine Befunde.
3. `a11y-architect` und bei React-Code `react-reviewer` (Arbeitszyklus Phase 4).
4. Die Verbotsliste oben einmal von Hand durchgehen.

## Erweitern

- **Neue Oberfläche:** aus den Bausteinen zusammensetzen; eigenes CSS nur für das Seitenlayout. Fehlt ein Baustein, zuerst hier ergänzen.
- **Neuer Baustein:** `bausteine.css` + Abschnitt in `bausteine.md` + neue Farbpaare in `kontrast.mjs` + Beispiel in `index.html`.
- **Token ändern:** nur mit Sirats Ja; Farbe danach durch `kontrast.mjs`. Eine Änderung der Marke (DPMA/EUIPO-Prüfung steht aus) betrifft nur die `--brand-*`-Werte und die abgeleiteten Rollen.

## Offen

- Schrift selbst hosten, sobald es Produktcode gibt (`apps/web-staff`).
- Wechselt das Gerät bei „Auto“ von selbst zwischen hell und dunkel, greift der Schutz gegen hängende Überblendungen noch nicht; im echten Bau mitprüfen.
- Kein Test mit einer echten Aushilfe beim Piloten (Lesbarkeit, Klickwege).
- Tablet-Modell beim Piloten offen (Q53).
- Befehl „Quittieren“ fachlich entschieden (ADR 0010), aber noch nicht gebaut; Wunschzeit für Vorbestellungen speichert das Backend noch nicht.

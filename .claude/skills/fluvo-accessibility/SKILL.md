---
name: fluvo-accessibility
description: Barrierefreiheit als Bauvorgabe für fluvo — WCAG 2.2 AA für Website und Staff-PWA, Tablet-Besonderheiten (Sonnenlicht, Touch, Ampel ohne reine Farbcodierung), die häufigsten React-Fehler als Prüfliste, axe als Werkzeug, Muster für Testszenarien. Laden bei jeder Oberfläche, vor Review und vor jedem Release der Website.
---

# Barrierefreiheit als Bauvorgabe

> Abgeleitet aus affaan-m/ECC (MIT), `skills/accessibility/SKILL.md` und `skills/frontend-a11y/SKILL.md`, angepasst für fluvo 2026-09-23.

Maßstab ist **WCAG 2.2 Level AA** — für die Restaurant-Website (Skill `fluvo-compliance` nennt 2.1 AA als Pflicht; 2.2 schließt das ein) **und** für die Staff-PWA. Die PWA ist ein Arbeitsplatz: Wer dort nicht bedienen kann, kann nicht arbeiten. Barrierefreiheit ist deshalb keine Politur am Ende, sondern gilt ab der ersten Komponente.

## Die vier Grundsätze, auf fluvo gewendet

| Grundsatz | Bedeutet bei fluvo |
|---|---|
| **Wahrnehmbar** | Text 4,5:1 Kontrast, große Schrift und Bedienelemente 3:1; Zustände nie nur durch Farbe; Alternativtexte für Symbole; Layout überlebt 200 % Zoom und Textvergrößerung |
| **Bedienbar** | alles per Tastatur erreichbar, sichtbarer Fokus; Tippziele mind. 24 × 24 px (WCAG 2.5.8) — fluvo-Vorgabe **52 px**, in Bestellzeilen mind. **44 px** (Design-System „Fokus“, Skill `fluvo-design-system`); kein Wischen oder Ziehen ohne Tipp-Alternative; keine Tastaturfalle |
| **Verständlich** | gleiche Elemente an gleicher Stelle; Fehlertexte sagen, was zu tun ist; nichts zweimal abfragen, was schon eingegeben wurde |
| **Robust** | natives HTML vor ARIA; Name, Rolle, Wert für jedes Bedienelement; Statusmeldungen als Live-Region |

## Tablet und Handy im Laden

Die Annahme steht am Tresen, oft neben dem Fenster; das Inhaber-Handy ist irgendwo unterwegs (ADR 0011).

- **Kontrast bei Sonnenlicht:** Mindestwerte sind das Minimum, nicht das Ziel. Hauptaktionen und Beträge deutlich über 4,5:1; graue Schrift auf grau gibt es nicht.
- **Tastatur und Fokus auch am Tablet:** Bluetooth-Tastaturen, Scanner und Switch-Steuerung senden Tastenereignisse. Fokus-Reihenfolge folgt dem Ablauf (Bestellart → Artikel → Angaben → Zeit → Anlegen). Fokus-Ring ist sichtbar, hoher Kontrast, nie `outline: none` ohne Ersatz.
- **Screenreader-Labels** für jedes Symbol-Bedienelement („Bestellung anlegen", „Person wechseln", „Geänderten Bon drucken").
- **Ampel nie nur Farbe** (FA-22, Betreiber-Zentrale; ebenso Zustände in der Bestellliste): Rot/Gelb/Information immer mit Text („Drucker offline") und Symbol. Wer nur Grau sieht, muss dasselbe wissen.
- **Signal „neue Bestellung"** mit Ton **und** sichtbarer, bleibender Markierung **und** Live-Region — jede Person nimmt mindestens einen Kanal wahr.
- **Bewegung:** `prefers-reduced-motion` beachten; nichts blinkt dauerhaft.

## Die häufigsten React-Fehler — Prüfliste

Was in Reviews am häufigsten auffällt, in absteigender Häufigkeit:

- [ ] **Label fehlt:** jedes `<input>`, `<select>`, `<textarea>` hat ein `<label htmlFor>` mit passender `id`. Placeholder ist kein Label.
- [ ] **Fehlertext nicht verbunden:** `aria-describedby` zeigt auf die Fehlermeldung, `aria-invalid` ist gesetzt, die Meldung hat `role="alert"`.
- [ ] **Div als Knopf:** `onClick` auf `<div>`/`<span>` → stattdessen `<button type="button">`. Navigation ist `<a href>`.
- [ ] **Symbol ohne Namen:** Icon-Knopf braucht `aria-label`; das Symbol selbst `aria-hidden="true"`.
- [ ] **ARIA falsch:** `aria-label` auf Elementen ohne Rolle; `role` überschreibt native Semantik; `aria-expanded`/`aria-controls` fehlen bei Auf-/Zuklappen. Falsches ARIA ist schlechter als keins.
- [ ] **Überschriften springen** (h1 → h4).
- [ ] **Dialoge:** `role="dialog"`, `aria-modal="true"`, `aria-labelledby`; Fokus wandert beim Öffnen hinein, bleibt drin (Tab/Shift+Tab kreisen), `Escape` schließt, Fokus kehrt zum Auslöser zurück.
- [ ] **Positiver `tabIndex`** erzeugt unvorhersehbare Reihenfolge — nur `0` oder `-1`.
- [ ] **`aria-hidden` auf fokussierbarem Element** → Tastaturfalle.
- [ ] **Dynamische Inhalte stumm:** neue Bestellung, „Aktion abgelehnt", „Offline — 3 Aktionen warten" landen in einer Live-Region (`role="status"` polite; `role="alert"` nur für Dringendes).
- [ ] **Bilder:** dekorativ `alt=""`; inhaltlich beschreibend, ohne „Bild von".
- [ ] **Farbe allein** trägt Bedeutung (rote Kante = Fehler ohne Text).

## In der Annahme-App bewährt (AP-072, Seite „Heute“)

- **„Gewählt“ und „aktuelle Ansicht“ nie nur über Farbe:** Häkchen + fett + Rahmen mit ≥ 3:1 gegen die Fläche (WCAG 1.4.1/1.4.11), dazu `aria-pressed` bzw. `aria-current`. Die Bausteine `.seg`/`.chips`/`.piece` und die Leiste unterscheiden „gewählt“ heute nur um ~1,1–1,25:1 — das war der Blocker in Scheibe B; auf „Heute“ lokal ausgeglichen, Folgeauftrag ans Design-System offen (`docs/konzept/oberflaechen/design-system/README.md`).
- **Fokus nach Ansichtswechsel auf die `h1`** der neuen Ansicht (`tabIndex={-1}`), damit Vorleser sie ansagen — **außer ein Dialog hält den Fokus gerade** (`document.activeElement.closest('[role="dialog"]')`); sonst nimmt ein Neuladen dem offenen Blatt den Fokus. Nach dem Schließen eines Blatts zurück auf den Knopf der Zeile, fehlt der (Filter, Suche), auf die Hauptüberschrift. Dazu `document.title` je Ansicht (WCAG 2.4.2). **Ausnahme:** Löst die Person selbst eine neue Eingabe aus (Kopfknopf der Bestellart, „+ Neue Bestellung“) und ist die Suche nutzbar (online), geht der Fokus ins Suchfeld, und eine Status-Ansage nennt Seite und Bestellart („Neue Bestellung, Lieferung. Bestellart oben umstellbar.“); offline/gestört bleibt es bei der Überschrift ohne Ansage. Am Tablet muss `focus()` dafür noch im Tipp laufen (`flushSync`), sonst bleibt die Tastatur zu (Skill `fluvo-offline-pwa`, „Bildschirmtastatur“).
- **Fokus-Einschluss nur über das gemeinsame `focus-trap.ts`;** Tab und Umschalt+Tab kreisen, auch von einer Überschrift mit `tabIndex=-1` aus. Hinter dem Blatt sind Kopf und Leiste `inert`.
- **Live-Region der Suche:** Ansage erst nach Ruhe (400 ms nach dem letzten Tastendruck, nicht je Taste) und erst, wenn keine Server-Antwort mehr aussteht; gleiche Ansage wie zuletzt entfällt. **Zahl zuerst** („3 Bestellungen“), Hinweise angehängt (Rufnummer nicht durchsucht, kurz gebremst, Liste gekürzt, Treffer neuer als die Liste, Treffer, die nicht angezeigt werden können – nur als Anzahl, ADR 0041). **Nie den Suchbegriff ansagen** (Personendatum). Text beim Ereignis festhalten, damit ein Neuladen im Hintergrund nichts erneut ansagt; die Bremse nur zu der Eingabe ansagen, deren Anfrage gebremst wurde.
- **forced-colors (Windows-Kontrastdesign):** Dort fallen Farben und Schatten weg. Was an Fläche, Rahmenfarbe oder Schatten hängt, bekommt in `@media (forced-colors: active)` einen Umriss oder Rand in `currentcolor`/`CanvasText` — gewählte Knöpfe (`aria-pressed`), aktuelle Ansicht (`aria-current`), Feldrand der Suche (`apps/web-staff/src/styles.css`), der Rand des Seitenblatts sitzt im Baustein `.sheet` (`bausteine.css`).
- **Tippziele 52 px** auch für Filter und die Knöpfe am Suchfeld (in Zeilen mind. 44 px); die E2E-Tests messen sie, dazu Überlauf bei 320 und 360 px.
- Von Hand noch offen (vor der Pilot-Vorführung): Vorleser-Durchgang (NVDA/VoiceOver), 200 % Zoom, Graustufen am echten Tablet.

### Dazu aus „Neue Bestellung“ (AP-070 Teil A, `apps/web-staff/src/new-order/`)

- **Gewähltes in Umschaltern und Chips** (Bestellart, Kategorie): Häkchen, fette Schrift und Rahmen in Textfarbe — nie nur über die Fläche. Das waren die beiden a11y-Blocker der Prüfung.
- **forced-colors:** die Markierung der Wahl nur bei `:not(:focus-visible)` zeichnen, sonst überdeckt sie den Fokus-Umriss.
- **Live-Regionen** stehen ab dem ersten Rendern im DOM (sonst sagt der Vorleser die erste Meldung nicht an) und sprechen nur bei einem **Zustandswechsel** der Summe, nicht bei jeder neuen Antwort — **nie einen Betrag** (`NewOrderPage.tsx`).
- **Fokus auf ein bleibendes Ziel:** nach „Erneut versuchen“ bzw. „Summe erneut berechnen“ und nach „Entfernen“ einer Position verschwindet der Knopf; der Fokus geht auf ein Ziel, das bleibt (nach „Summe erneut berechnen“ die Überschrift des Zettels), nicht ins Leere.
- **`aria-disabled` statt `disabled`**, damit der Knopf fokussierbar und sein Grund hörbar bleibt; der Klick-Handler muss dann selbst sperren. In Playwright prüft man das mit `toHaveAttribute('aria-disabled', 'true')` und `not.toHaveAttribute('disabled')` — `toBeEnabled` wertet `aria-disabled` mit aus und passt dafür nicht.
- **Fokus-Umriss nie unter einer festen Leiste:** `scroll-padding-bottom` deckt Leistenhöhe **plus** Umriss (3 px Linie + 3 px Abstand aus `bausteine.css`, noch ohne Token — Q81); sonst rollt der Browser das Feld knapp ins Bild und der Umriss liegt unter der Leiste (WCAG 2.4.11). Im Layout ohne Leiste kein Zuschlag.
- **Nach Layoutwechseln das fokussierte Element nachrollen** (Ein-/Ausblenden von Kopf oder Leiste, Modus „Tastatur offen“, feste Höhe): Der Browser rollt nur beim Fokuswechsel, nicht wenn sich das Layout unter einem stehenden Fokus ändert (WCAG 2.4.11). Fokusziele, die im neuen Layout ausgeblendet sind, erst ansteuern, wenn sie wieder da sind — sonst geht der Fokus verloren.
- **Pflichtinhalt nie per `display: none` in kompakten Modi:** Anweisungen ans Personal („Keinen Betrag nennen“), Ablehnungsgründe (`.blocked`), Stand der Summe („wird berechnet“, „nicht verfügbar“) und der Offline-Hinweis bleiben sichtbar; Platz kommt aus Abständen. Ausblenden darf nur, was woanders erreichbar ist (Kopf, Leiste, Bedienhinweise); Feldhinweise mit `aria-describedby` höchstens bis `:focus-within` zurückstellen. Was im Modus wegfällt und später gebraucht wird, per Status-Ansage nennen („Bestellart oben umstellbar, sobald die Tastatur zu ist.“).
- **Höhenabhängige Modi gegen Zoom und Textabstand testen:** Browser-Zoom, vergrößerte Systemanzeige und ein niedriges Fenster verkleinern die Höhe wie eine Tastatur. Prüfen: kein Modus ohne Grund, nichts unerreichbar, Shift+Tab aus dem ersten Feld bleibt im Dokument (bekannte Grenze Q80).
- **`ß` ist in JavaScript-Regex kein Wortzeichen:** `\b` greift vor/nach `ß` nicht (`/\bStraße\b/` findet „Straße“ nicht). In Tests nach Texten mit Umlauten/ß ohne `\b` suchen.

Muster für das Signal „neue Bestellung" (zeigt nur das Prinzip):

```tsx
<div role="status" aria-live="polite" aria-atomic="true">
  {pendingCount > 0 ? `${pendingCount} neue Bestellungen warten auf Quittierung` : ''}
</div>
```

## Werkzeuge

- **axe** (`@axe-core/playwright` bzw. `vitest-axe`) läuft in Komponententests und in den Playwright-Abläufen — steht in `.claude/rules/testing.md`. Kein Release der Website ohne grünen axe-Lauf.
- **ESLint `jsx-a11y`** fängt Label-, Alt- und Rollen-Fehler beim Schreiben. Fehlt das Plugin, ist das ein Befund.
- **Einmal von Hand** (Pflicht vor jedem Website-Release, Skill `fluvo-compliance`): nur Tastatur durch den Bestellablauf; Screenreader (NVDA oder VoiceOver) über Speisekarte, Warenkorb, „zahlungspflichtig bestellen"; 200 % Zoom.
- Werkzeuge finden etwa die Hälfte der Probleme. Fokus-Reihenfolge, sinnvolle Labels und Kontrast bei Sonnenlicht prüft ein Mensch.

## Testszenarien-Muster

Barrierefreiheit wird wie jedes Verhalten getestet — zuerst rot, dann grün (`.claude/rules/testing.md`). Muster je Screen, in die Testtabelle des Anwendungsfalls (Skill `konzept-anwendungsfall`) oder in den Komponententest:

| Szenario | Setup | Erwartet | Darf nicht |
|---|---|---|---|
| A11y-T1 · Nur Tastatur | Ablauf FA-05 ohne Maus/Touch | Bestellung angelegt; Fokus sichtbar an jeder Station | Fokus verschwindet; Element unerreichbar |
| A11y-T2 · Screenreader-Namen | Alle Bedienelemente der Ansicht | Jedes hat einen sinnvollen Namen | Knopf „Button" ohne Text |
| A11y-T3 · axe-Lauf | Ansicht gerendert | 0 Verstöße (impact serious/critical) | Ausnahmen ohne begründeten Kommentar |
| A11y-T4 · Zustand ohne Farbe | Ampel / Bestellliste in Graustufen | Rot, Gelb, „wartet", „storniert" unterscheidbar | Nur Farbton unterscheidet |
| A11y-T5 · Dialog | Warnung „Annahmestopp — trotzdem anlegen?" | Fokus im Dialog, Escape schließt, Fokus zurück | Hintergrund per Tab erreichbar |
| A11y-T6 · Live-Region | Neue KI-Bestellung trifft ein | Screenreader meldet; Zähler sichtbar | Nur Ton, nur Farbe |
| A11y-T7 · Zoom 200 % | Annahme-Ansicht am Tablet | Alles erreichbar, kein horizontales Scrollen für Kernaktionen | Hauptknopf außerhalb des Bildes |

Testdaten sind erfunden (Rufnummern `+49 30 23125 xxx`); keine Personendaten in Snapshots oder Fehlermeldungen.

## Verwandt

- `fluvo-design-system` — Design-System „Fokus“: Kontrastpaare hell/dunkel (`docs/konzept/oberflaechen/design-system/pruefung/kontrast.mjs`), Tippziele, Fokus-Umriss
- `fluvo-compliance` — Website-Pflichten (WCAG, LMIV, Button-Lösung)
- Agent `a11y-architect` (Wächter), `react-reviewer` (Grundcheck im Code-Review)

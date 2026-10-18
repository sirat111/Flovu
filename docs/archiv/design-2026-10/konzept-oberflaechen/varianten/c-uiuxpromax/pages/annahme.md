# Annahme Page Overrides

> **PROJECT:** fluvo
> **Generated:** 2026-10-16 (von Hand nach `format_page_override_md` nachgebildet; Seitenanfrage `--page "annahme"` mit Kontext „annahme order entry form touch")
> **Page Type:** Checkout / Payment (erkannt über das Stichwort „order" in `_detect_page_type`)

> ⚠️ **IMPORTANT:** Rules in this file **override** the Master file (`MASTER.md`).
> Only deviations from the Master are documented here. For all other rules, refer to the Master.

**Bildschirm:** „Bestellung von Hand aufnehmen" (FA-05) am Annahme-Handgerät (Android ca. 6", hochkant, 360–412 px; ab 768 px zweispaltig). Bestellarten Lieferung, Abholung, Mitnehmen. Nutzungslage: Stoßgeschäft, oft Telefon in der einen Hand, Aushilfen ohne Schulung → **einhändig bedienbar, Hauptaktionen im Daumenbereich unten**.

> Hinweis zum Generator-Ergebnis: Die Seiten-Stilsuche ergab **keinen** Treffer (Schwelle `style` 4,3 nicht erreicht), die Muster-Suche ebenfalls (`landing` abgelehnt, Abdeckung < 0,5). Der Generator setzt dann „Max Width 1200px / Responsive grid" und übernimmt drei UX-Treffer (ux-guidelines Z. 24, 62, 23). Diese stehen unten unverändert; alles andere ist nach SKILL.md „Retry once … if that retry fails, state that no verified match was found" **ausdrücklich als fachliche Ergänzung** aus FA-05/FA-12/FA-17/FA-14/FA-02 gekennzeichnet.

---

## Page-Specific Rules

### Layout Overrides

- **Max Width:** 1200px (Generator-Rückfall) — am Handgerät wirkungslos; maßgeblich: volle Breite ab 360 px, Seitenrand 16 px, kein Querscrollen.
- **Layout:** Responsive grid (Generator-Rückfall). Konkret **(Ergänzung):**
  - **< 768 px:** eine Spalte. Oben fester Kopf (56 px): „Abbrechen" (`x`, 48 px, links), Titel „Neue Bestellung", rechts Statusmarke „Vorbestellung", falls gewählt. Darunter **Bestellart** (Pflicht, 56 px). Darunter die Bereichsleiste mit drei Bereichen **Artikel · Kunde · Zeit** (bei Mitnehmen: **Artikel · Zahlung**) als Reiter mit Erledigt-Haken; frei wechselbar, kein erzwungener Assistent (`multi-step-progress` mit freiem Zurück). Unten fest die **Aktionsleiste** (MASTER).
  - **≥ 768 px:** zwei Spalten — links Artikel (Suche, Kategorien, Kacheln), rechts Kunde, Zeit, Warenkorb, Summe; Aktionsleiste unter der rechten Spalte.
- **Sections:** Kopf > Hinweisbänder (Offline, Annahmestopp, Tagesänderung) > Bestellart > Bereich „Artikel" (Suche > Kategorie-Chips > Kacheln) > Bereich „Kunde" (Rufnummer > Stammkunde > Name > Adresse > Liefergebiet-Ergebnis > „Adresse merken?") > Bereich „Zeit" > Warenkorb > Summenblock > Aktionsleiste.
- **Ein Zweck:** Auf diesem Bildschirm gibt es genau **eine** Hauptaktion („Bestellung anlegen"). Alles andere ist sekundär (`primary-action`).
- **Reihenfolge der Eingabe** folgt dem Gespräch, nicht dem Formular: Artikel und Kunde dürfen in beliebiger Reihenfolge erfasst werden; die Prüfung des Liefergebiets startet, sobald PLZ + Straße + Hausnummer da sind.

### Spacing Overrides

- **Content Density:** Standard (MASTER-Skala). Kacheln im Raster mit `--touch-gap` 8 px; Abstand zwischen Bereichen 24 px.
- Alle Tippziele dieses Bildschirms ≥ 48 px, die **häufigen** (Artikel-Kachel, Mengen-Stepper, Zeitknöpfe, Bestellart, Hauptaktion) ≥ **56 px** (Kiosk).

### Typography Overrides

- Artikelname in Kachel und Warenkorb **18 px / 600** (`--text-md`), Preis 16 px tabellarisch, Artikelnummer 12 px / 500 tabellarisch in Muted Foreground.
- Summe in Aktionsleiste und Summenblock **24 px / 700** tabellarisch.
- Zeitknöpfe 18 px / 600 tabellarisch („45 Min", „1 Std 15").

### Color Overrides

- **Strategy:** keine Muster-Farbstrategie (kein Landing-Treffer). Es gelten die MASTER-Tokens. Petrol nur für „Bestellung anlegen", ausgewählte Bestellart, ausgewählte Größe/Zeit (immer mit Rahmen + Haken). Zustände ausschließlich über `--status-*`.

### Component Overrides

- Avoid: Tightly packed clickable elements
- Avoid: No feedback after submit
- Avoid: Treat one unit or minimum as universal across platforms
- Avoid **(Ergänzung)**: Freitext für Liefer-/Abholzeit (FA-05 „kein Freitext")
- Avoid **(Ergänzung)**: still übernommene Stammkunden-Adresse (FA-02 „nie stillschweigend")
- Avoid **(Ergänzung)**: Summe ohne „ca.", solange sie nicht vom Server kommt

---

## Page-Specific Components

Alle Bausteine erben Knopf, Eingabefeld, Suche, Hinweisband, Statusmarke, Dialog, Aktionsleiste, Toast und die fünf Bildschirmzustände aus dem MASTER. Neu hier:

### 1. Bestellart-Wahl

- Segmentierte Auswahl, drei gleich breite Felder **Lieferung** (`moped`) · **Abholung** (`storefront`) · **Mitnehmen** (`shopping-bag`), je 56 px hoch, Symbol 24 px über dem Text 14 px/600. Gewählt: Fläche `--color-accent-subtle`, 2-px-Rahmen `--color-accent-text`, Haken-Symbol; nicht gewählt: Rahmen `--color-border-strong`.
- Pflicht, **keine Vorauswahl** (FA-05: nie ohne gewählte Bestellart). Fehlt sie beim Anlegen → Sprung hierher, Fehlertext „Bestellart wählen".
- Wechsel behält Artikel, Name, Rufnummer; Adresse bleibt gespeichert, wird bei Abholung/Mitnehmen ausgeblendet. Annahmestopp „keine Lieferung mehr" → Feld **Lieferung** zeigt darunter „Lieferstopp aktiv" (Warnung), bleibt wählbar mit Dialog „Trotzdem als Lieferung?".
- ARIA: `role="radiogroup"` mit Label „Bestellart", Felder `role="radio"` + `aria-checked`; Pfeiltasten wechseln.

### 2. Artikel-Kachel

- **Aufbau:** Raster 2 Spalten (< 768), 3–4 Spalten (≥ 768). Mindesthöhe 72 px, Innenabstand 12 px, Fläche Card, Rand `--color-border`, Radius 4. Zeile 1: Nummer „23a" (12 px, Muted). Zeile 2: Name (18/600, bricht um, max. 3 Zeilen, dann Auslassung mit vollem Namen im Accessible Name). Zeile 3: Preis „ab 8,50 €" (Server-Wert, 16 px tabellarisch; „ab" nur bei mehreren Größen).
- **Zustände:**

| Zustand | Darstellung | Verhalten |
|---|---|---|
| verfügbar | wie oben | Tippen: ohne Größe/Extras → sofort hinzufügen + Toast „Cola 0,33 l hinzugefügt · Rückgängig"; sonst Artikel-Auswahl öffnen |
| im Warenkorb | Mengenmarke oben rechts „2" (28 px, `--color-accent-subtle`, Rand `--color-accent-text`), Kachelrand 2 px `--color-accent-text` | wie verfügbar; Accessible Name „Pizza Margherita, 2 im Warenkorb" |
| gedrückt | `--color-state-pressed` ≤ 100 ms | — |
| momentan aus | Fläche Muted, Text Muted Foreground, Zeile „Momentan aus" mit `prohibit` 16 px statt Preis | nicht hinzufügbar; Tippen zeigt Toast „Momentan aus — nicht bestellbar"; `aria-disabled="true"`, Name enthält „momentan aus" (FA-05 2a). Ob „wieder einschalten" hier angeboten wird: nur über das Karten-Menü, nicht auf der Kachel (Fehlbedienung im Stoß vermeiden). |
| laden | Skelett-Kacheln (gleiche Größe) | — |
| offline | normal aus der zuletzt geladenen Karte; Preise mit „ca." | Hinweis im Offline-Band |

- **Barrierefreiheit:** `<button>` je Kachel; Reihenfolge zeilenweise; Fokusring 3 px; Kategorie-Chips oberhalb als `role="tablist"` oder Liste von Sprungknöpfen (48 px), waagerecht **umbrechend**, nicht waagerecht scrollend (`chip-collection-reflow`, `gesture-conflicts`). Ab 50 Artikeln in einer Ansicht virtualisieren (`virtualize-lists`).

### 3. Artikel-Auswahl (Größe, Extras, Menge, Notiz)

Bottom-Sheet (MASTER „Modals", Sheet-Variante), Titel „23a Pizza Margherita".

| Teil | Regel |
|---|---|
| **Größe** | Nur bei > 1 Variante. Auswahlfelder 56 px, je „klein · 8,50 €" (Server-Preis), `role="radiogroup"`, Pflicht. **Keine Vorauswahl** bei mehreren Größen — eine falsche Standardgröße erzeugt genau die Fehlbeträge, die FA-05 beheben soll. Bei genau einer (Standard-)Variante wird die Zeile **nicht** gezeigt (FA-12 Runde 55). |
| **Extras** | Liste von Kontrollkästchen, Zeile 48 px: „+ Zwiebeln" links, Aufpreis „0,50 €" rechts tabellarisch — **Aufpreis der gewählten Größe** vom Server (FA-12: je Variante eigener Wert). Vor der Größenwahl steht statt Preis „je nach Größe". Archivierte Extras erscheinen nicht. |
| **Menge** | Stepper `−` [Zahl] `+`, Knöpfe 56 × 56 px, Zahl 24 px tabellarisch, Bereich 1–99; `−` bei 1 deaktiviert (mit `aria-disabled` und Label „Menge verringern"). Zahl als `role="spinbutton"` mit `aria-valuenow`, direkt antippbar zur Zifferneingabe (`inputmode="numeric"`). |
| **Notiz** | `<textarea>` 2 Zeilen, Label „Notiz für die Küche (optional)", Hilfetext „Keine kostenpflichtigen Wünsche — Extras oben wählen" (FA-05 Nachtrag 51), max. 140 Zeichen mit Zähler. |
| **Fuß** | Hauptaktion 56 px „Hinzufügen · 9,00 €". Betrag ist die Server-Antwort für Größe + Extras + Menge; während der Abfrage „Hinzufügen · …" mit Spinner (Knopf bleibt nutzbar, Betrag folgt); offline „Hinzufügen · ca. 9,00 €". Sekundär: „Abbrechen". |
| **Bearbeiten** | Gleiches Sheet aus der Warenkorbzeile, Titel „Ändern", Hauptaktion „Übernehmen". |

- **Zustände:** Größe fehlt → Hauptaktion bleibt aktiv, Tippen setzt Fokus auf „Größe" mit Fehlertext „Größe wählen" · Artikel wird während des Öffnens „momentan aus" (Server) → Hinweisband Fehler im Sheet „Seit 18:40 momentan aus", Hauptaktion entfällt, „Schließen".
- **Barrierefreiheit:** Sheet = `role="dialog"`, Fokus auf Titel, Gruppen mit `<fieldset>`/`<legend>` (`field-grouping`), Esc/Zurück schließt (mit Rückfrage nur, wenn schon etwas gewählt wurde).

### 4. Warenkorbzeile

- **Aufbau:** Zeile ≥ 56 px, Trennlinie `--color-border`. Links Menge „2×" (18/600 tabellarisch), Mitte „23a Pizza Margherita, groß" (16/600) und darunter Extras „+ Zwiebeln, + Peperoni" und Notiz in Anführungszeichen (14, Muted Foreground, umbrechend), rechts Zeilenpreis vom Server (16 tabellarisch). Unter dem Text zwei Knöpfe 48 px: „Ändern" (`pencil-simple`) und „Entfernen" (`trash`, sekundär, nicht rot — Rot nur für endgültige Handlungen).
- **Entfernen:** sofort, mit Toast „Pizza Margherita entfernt · Rückgängig" (5 s) statt Rückfrage (`undo-support`). Keine Wisch-Geste als einziger Weg.
- **Zustände:** normal · Preis wird aktualisiert (alter Wert bleibt, daneben 16-px-Spinner, kein Springen — CLS) · offline („ca." vor dem Preis) · **vom Server abgelehnt** (Zeile mit 2-px-Rand links `--status-rejected-fg`, Statuszeile „Momentan aus — ersetzen oder entfernen" mit `warning-circle`, Knöpfe „Ersetzen" / „Entfernen") · leer (Warenkorb ohne Zeilen: „Noch keine Artikel. Tippe auf einen Artikel oder suche nach Nummer.").
- **Barrierefreiheit:** Liste `<ul>`, Zeile als `<li>` mit vollständigem Text; Knöpfe mit Kontext im Namen („Pizza Margherita ändern"); Änderung der Artikelzahl als Phrase angesagt („3 Artikel im Warenkorb").

### 5. Summenblock

| Zeile | Inhalt | Regel |
|---|---|---|
| Warenwert | „Warenwert 21,00 €" | Server |
| Liefergebühr | „Liefergebühr (Zone 2) 2,50 €" bzw. „Liefergebühr (von Hand) 4,00 €" | Server; bei Ausnahme die eingegebene Gebühr, vom Server übernommen (FA-05 4a) |
| Mindestbestellwert | „Mindestbestellwert 15,00 € erreicht" (Erfolg, `check-circle`) oder „Noch 3,50 € bis zum Mindestbestellwert (Warenwert)" (Warnung, `warning`) + Knopf „Trotzdem anlegen" | gemessen am **Warenwert ohne Liefergebühr** (FA-05 4b); „Trotzdem anlegen" öffnet Dialog „Unter Mindestbestellwert anlegen? Wird mit deinem Namen protokolliert." — keine Begründung |
| **Summe** | „Summe 23,50 €", 24/700 | Server |
| Zahlung | „Zahlung: nur bar" (Restaurant-Einstellung, nur Anzeige) | FA-05 Nachtrag 51 |
| Großbestellung | Info „Großbestellung: 34 Artikel (Schwelle 30)" | nur Hinweis, keine Sperre |

- **Zustände:** berechnet · wird berechnet (Werte bleiben, Zeile „Wird aktualisiert …" mit Spinner, `aria-busy`) · **offline**: jede Zahl mit „ca.", darunter „Summe legt der Server beim Senden fest." · Fehler: „Summe konnte nicht berechnet werden · Erneut versuchen" (Hauptaktion bleibt möglich, Server rechnet beim Anlegen ohnehin) · leer (kein Artikel): Block ausgeblendet, Leertext im Warenkorb.
- **Barrierefreiheit:** `<dl>` (Begriff/Wert); die **Summe** in einer `role="status"`-Region, angesagt nur nach abgeschlossener Server-Antwort („Summe 23,50 Euro"), nicht bei jedem Zwischenstand.

### 6. Adressfeld mit Liefergebiet-Ergebnis und Stammkunde

**Felder (strukturierte Adresse, FA-05 Nachtrag 51), Reihenfolge am Telefon:**

1. **Rufnummer** (Pflicht bei Lieferung/Abholung) — `type="tel"`, `autocomplete="off"`, Beispiel nur im Hilfetext („z. B. +49 30 23125 201").
2. **Stammkunde erkannt** (nur Lieferung/Abholung, erscheint nach der Rufnummer, Server-Abfrage beim Verlassen des Feldes):
   - Karte mit `user-check`: „Bekannt: Kunde Beispiel · Beispielstraße 12, 99999 Musterstadt-Mitte, 2. OG" — genau **eine** hinterlegte Adresse, nichts weiter (keine früheren Bestellungen, FA-02).
   - Zwei Knöpfe 48 px: **„Adresse übernehmen"** (Hauptweg dieser Karte) · „Andere Adresse". **Nie** automatisch eingesetzt (FA-02 „nicht stillschweigend").
   - Zustände: sucht („Kundendaten werden gesucht …") · nicht gefunden (keine Karte, kein Hinweis nötig) · offline („Kundensuche offline nicht möglich") · Fehler (stiller Rückfall auf manuelle Eingabe + Hinweis „Kundensuche gerade nicht verfügbar").
3. **Name** (Pflicht bei Telefon; bei Mitnehmen nach Restaurant-Einstellung).
4. **Straße** mit Vorschlägen aus der Straßenliste des Liefergebiets (Ausklappliste, Zeilen 48 px, max. 6 Vorschläge, `role="combobox"` + `aria-expanded` + `role="listbox"`), **Hausnummer** (schmal), **PLZ** (`inputmode="numeric"`), **Ort/Ortsteil**, **Stockwerk** (optional). Statt Adresse: Knopf „Bekannter Lieferort" (FA-24) als Liste.
5. **Liefergebiet-Ergebnis** direkt unter der Adresse (eine Fläche, wechselt den Inhalt; `role="status"`):

| Zustand | Symbol / Tokens | Text (Beispiel) | Aktionen |
|---|---|---|---|
| **prüft** | `circle-notch`, neutral (Muted) | „Liefergebiet wird geprüft …" | — |
| **gefunden** | `check-circle`, `--status-success-*` | „Zone 2 · ca. 45 Min · Gebühr 2,50 € · Mindestbestellwert 15,00 €" | — (Zeitwahl springt auf den Zonenwert) |
| **außerhalb** | `map-pin` + `warning`, `--status-waiting-*` | „Außerhalb des Liefergebiets." | **„Als Abholung anlegen"** (Sekundärknopf, wechselt Bestellart, behält alles) · **„Trotzdem liefern"** (Sekundärknopf) → Dialog „Als Ausnahme liefern? Wird mit deinem Namen protokolliert." mit Pflichtfeld **Liefergebühr von Hand** (`inputmode="decimal"`, „€" als Suffix, Server prüft) und Zeitwahl aus dem Raster |
| **mehrdeutig / keine Zone eindeutig** | `warning`, `--status-waiting-*` | „Adresse passt zu mehreren Zonen. Bitte wählen:" | Auswahlliste der vom Server genannten Zonen (48 px je Zeile) · „Trotzdem liefern (Ausnahme)" (FA-05-T23, nichts raten) |
| **Zone ohne Lieferzeit** | `info`, `--status-new-*` | „Zone 3 hat keine Lieferzeit hinterlegt — 1 Std vorgeschlagen." | — (Hinweis Pflicht, FA-17 1a) |
| **offline** | `wifi-slash`, `--status-waiting-*` | „Offline — Liefergebiet nicht prüfbar. Zone, Gebühr und Summe legt der Server beim Senden fest." | — |
| **Fehler** | `warning-circle`, `--status-rejected-*` | „Prüfung fehlgeschlagen." | „Erneut prüfen" |

6. **„Adresse merken? — Kunde gefragt"** (Pflicht bei Telefon, FA-05 Weg B): Auswahl **Ja** / **Nein**, je 48 px, **keine Vorauswahl**; Label als Frage, Hilfetext „Nur bei Ja wird die Adresse für 12 Monate gespeichert." Fehlt sie → Fehlertext „Bitte Kunden fragen und Ja oder Nein wählen" (FA-05-T3).

- **Barrierefreiheit:** Felder mit `autocomplete="off"` für Kundendaten auf geteiltem Gerät (kein Autofill fremder Kunden); Fehler je Feld unter dem Feld; Ergebnisfläche angesagt als ganze Phrase; Ausnahme-Dialog als `alertdialog`.
- **Datensparsamkeit:** In Beispielen, Logs, URLs keine Personendaten; Testwerte `+49 30 23125 2xx`, „Kunde Beispiel", „Beispielstraße".

### 7. Zeitwahl (Liefer-/Abholzeit)

- Knöpfe aus dem **Raster des Restaurants** (Server; Standard Lieferung 15 · 30 · 45 · 1 Std · 1:15 · 1:30 · 1:45 · 2 Std, Abholung 10 · 20 · 30 · 40 · 50 · 60 Min), 56 px, 4 je Zeile bei 360 px, **umbrechend**. Vorausgewählt: **immer der eingestellte Zonenwert** (bzw. Abhol-Zeitwert), markiert mit Zusatz „Zone" unter der Zahl; Umstellen bleibt nicht für die nächste Bestellung hängen (FA-05-T18). **Kein Freitext.**
- Darunter Sekundärknopf **„Uhrzeit wählen (Vorbestellung)"** → Uhrzeit-/Datumsauswahl (native `<input type="time">`/`type="date"`, 48 px) → danach verschwinden die Zeitknöpfe, Kopf zeigt Statusmarke „Vorbestellung 18:30", Hauptaktion heißt „OK · Vorbestellung anlegen" (FA-05 1c: Bestätigung per „OK", Bon sofort, kein zweiter Bon). Server prüft Öffnungszeiten; „geschlossen" → Fehler am Feld „Um 23:30 geschlossen — bitte andere Zeit".
- **Tagesänderung aktiv** (FA-17 Runde 60): Hinweisband Info „Zone 1 heute 60 statt 30 Min" mit Knopf „Zurücksetzen".
- ARIA: `role="radiogroup"` „Lieferzeit", jeder Knopf `role="radio"`, Name „45 Minuten, Wert der Zone".

### 8. Bereich „Zahlung" (nur Mitnehmen)

- Anzeige der Tresen-Zahlarten aus der Einstellung (Pilot: nur **Bar**). Pflichtfeld „Bar erhalten" (Kontrollkästchen 48 px) — ohne Haken kein Anlegen (FA-05: Mitnehmen nie ohne erfasste Sofortzahlung). Die Zahlung wird automatisch der angemeldeten Person zugeordnet; Zeile „Kassiert von: [angemeldete Person]".
- Name optional (Einstellung `require_name_takeaway`); Aufruf über die Bestellnummer.

### Annahme-spezifische Bänder (Ergänzung zum MASTER-Hinweisband)

| Anlass | Art | Text | Aktion |
|---|---|---|---|
| Annahmestopp „gar nichts mehr" | Warnung | „Annahmestopp aktiv — Bestellungen von Hand sind trotzdem möglich." | beim Anlegen Dialog „Trotzdem anlegen? Wird protokolliert." (FA-05 1d) |
| Offline | Offline (dauerhaft) | „Offline · 3 Aktionen warten" | — |
| Vom Server abgelehnt | Fehler, Fokus | „Nicht angelegt: [Grund]. [Ausweg]." | je Grund: „Artikel ersetzen", „Zone wählen", „Erneut senden" |
| Angelegt | Erfolg, 4 s | „Bestellung 1042 angelegt · Bon druckt" | — (Bildschirm leert sich für die nächste Bestellung, Bestellart wieder ohne Vorauswahl) |
| Bon druckt nicht | Fehler, bleibt | „Bestellung 1042 angelegt, Bon nicht gedruckt — Drucker prüfen." | „Erneut drucken" (FA-06/FA-14: nie still „gedruckt") |

> **Frage an Sirat:** Was darf die Annahme am Handgerät **offline** bei einer **neuen** Bestellung tun? FA-14 sagt: im Piloten sofort auf Papier, die Warteschlange ist nur Sicherheitsnetz; FA-14 fragt selbst „was soll sie in diesem Moment sehen/tun dürfen?" (K10). Dieses System hält beides offen: **(a)** „Bestellung anlegen" bleibt offline möglich, landet in der Warteschlange, Aktionsleiste zeigt „Wird gesendet, sobald online" und alle Beträge mit „ca."; **(b)** die Hauptaktion zeigt offline „Auf Papier aufnehmen" mit kurzer Anleitung und legt nichts an. Bitte (a) oder (b) wählen.

---

## Recommendations

- Touch: Minimum 8px gap between touch targets
- Forms: Show loading then success/error state
- Touch: Use 44pt on iOS and 48dp on Android; for web use the separate WCAG Target Size rule
- **(Ergänzung, Kiosk-Constraints)** Single-purpose layout: eine Hauptaktion, nichts Dekoratives; Touch targets ≥ 56 px für häufige Ziele; Offline fallback: laufende Bestellungen und Karte bleiben auf dem Gerät nutzbar
- **(Ergänzung)** Einhändig: alles, was im Stoß oft gebraucht wird (Kacheln, Stepper, Zeitknöpfe, Hauptaktion), liegt in der unteren Bildschirmhälfte erreichbar; Kopf enthält nur Abbrechen und Status
- **(Ergänzung)** Nach dem Anlegen: Fokus auf das Erfolgsband, dann auf „Bestellart" der neuen leeren Bestellung (`focus-on-route-change`)
- **(Ergänzung)** Abbrechen mit Inhalt → Dialog „Bestellung verwerfen? Eingaben gehen verloren." (`sheet-dismiss-confirm`); Entwürfe gehen bei App-Wechsel nicht verloren (`form-autosave`, im Gerät gespeichert, ohne Personendaten länger als nötig)
- CTA Placement **(Ergänzung)**: Hauptaktion rechts in der festen Aktionsleiste unten, 56 px, im Daumenbereich

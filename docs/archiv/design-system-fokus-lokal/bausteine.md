# Bausteine · fluvo Design-System „Fokus“

Jeder Baustein steht in [bausteine.css](bausteine.css) und ist im [Referenz-Screen](referenz/annahme-uebersicht/index.html) im Einsatz. Werte kommen nur aus [tokens.css](tokens.css). Grundregeln stehen in der [README](README.md).

Fehlt für eine neue Oberfläche ein Baustein, wird er **hier zuerst** ergänzt (Abschnitt + CSS + Kontrastpaare + Beispiel in `index.html`). Danach wird er auf der Seite benutzt.

---

## 1. Marke im Kopf · `.brand`

- **Zweck:** zeigt auf jeder Oberfläche, dass es fluvo ist. Links im Kopf.
- **Aufbau:** `.brand` > `svg.brand__mark` (Welle mit drei Knoten, `--brand-teal` / `--brand-teal-dark`) + `.brand__word` („fluvo“, Nunito 800) + versteckt „, Annahme“ bzw. der Bereichsname für Screenreader.
- **Regel:** Das Zeichen ist dekorativ (`aria-hidden`), der Name steht als Text.

## 2. Knopf · `.btn`

| Variante | Klasse | Wofür |
|---|---|---|
| Neben | `.btn` | Ansehen, Ändern, Stornieren, Schließen, Details |
| Haupt | `.btn.btn--primary` | die Haupthandlung: Kassieren, Geliefert |
| Aufmerksamkeit | `.btn.btn--attention` | Quittieren |
| Groß | `+ .btn--big` | die **eine** Haupthandlung in Jetzt-Leiste und Seitenblatt (64 px) |

- **Zustände:** Ruhe · Hover (Hintergrund heller, 140 ms) · Fokus (Umriss) · gesperrt `aria-disabled="true"` (bleibt antippbar und nennt den Grund) · in Zeilen kompakt 44 px.
- **Regeln:** Pillenform. Beschriftung = Handlung („Kassieren 16,00 €“, nicht „OK“). Höchstens **ein** Haupt- oder Aufmerksamkeitsknopf je Zeile, Leiste oder Blatt. Symbol nur vor Quittieren (Haken) und vor „+ Lieferung“ usw.

## 3. Umschalter / Knopfgruppe · `.seg`

- **Zweck:** wenige gleichrangige Optionen nebeneinander (Thema Auto/Hell/Dunkel; Start einer neuen Bestellung: Lieferung/Abholung/Mitnehmen).
- **Aufbau:** `div.seg[role=group][aria-label]` > `.btn` (transparent). Gewählt: `aria-pressed="true"` → `--color-surface-3`.
- **Regeln:** höchstens 4 Optionen. Auf dem Handy verteilen sich die Knöpfe auf die volle Breite (`.seg--new`), Symbole entfallen unter 640 px.

## 4. Jetzt-Leiste · `.now`

- **Zweck:** zeigt **genau eine Sache** groß: die dringendste. Bleibt beim Scrollen oben stehen (`position: sticky`).
- **Varianten:**
  - `.now--ack`: unquittierte KI-Bestellung. Restzeit `0:40` in 48 px, ablaufender Balken `.now__bar`, Knopf „Quittieren“ (`.btn--attention.btn--big`), daneben „Ansehen“. Darunter `.now__more` („+ 1 weitere zu quittieren“).
  - `.now--late`: über der Zeit. „+7“ in 48 px in Fehlerfarbe, Text „Minuten über der Zeit · fällig war 19:35“, Haupthandlung.
  - `.now--calm`: nichts dringend. Welle + „Alles im Fluss. Nichts ist überfällig, nichts wartet aufs Quittieren.“
  - Bei „unquittiert gedruckt“ steht statt der Zahl das Drucker-Symbol und „Nachträglich quittieren“.
- **Aufbau:** `.now__time` · `.now__what` (`.now__label` + Nummer · Art · Betrag + Name · Adresse) · `.now__actions` · optional `.now__bar`, `.now__more`.
- **Regeln:** Die 48-px-Zahl gibt es nur hier. Der Balken ist Zusatz, die Zahl trägt die Information (`aria-hidden` am Balken). Reihenfolge: unquittiert > über der Zeit > ruhig.

## 5. Hinweis · `.notes` > `.note`

- **Zweck:** Fehler und Zustände der ganzen Seite (offline, Kassieren abgelehnt, unquittiert gedruckt).
- **Varianten:** `.note--error` (`role="alert"`), `.note--warning` (`role="status"`).
- **Aufbau:** Symbol + fettgedruckter Titel („Keine Verbindung“) + ein Satz mit Ursache und Ausweg („Neue Bestellungen auf Papier aufnehmen …“).
- **Regel:** Jeder Hinweis nennt, was jetzt zu tun ist. Steht unter der Jetzt-Leiste, nie als Popup.

## 6. Spalte · `.lane`

- **Zweck:** sammelt Bestellungen mit **derselben nächsten Handlung**.
- **Aufbau:** `section.lane[aria-labelledby]` > `.lane__head` (Symbol, `h2`, `.lane__count` mit `aria-label="7 Bestellungen"`) > `ul.rows` oder `.lane__empty`.
- **Leerzustand:** ein Satz im Markenton („Niemand wartet am Tresen.“).
- **Regeln:** Spaltentitel ist die Handlung. Höchstens 3 Spalten nebeneinander (1280), 2 bei 800, 1 auf dem Handy.

## 7. Bestellzeile · `.row`

- **Zweck:** eine Bestellung kompakt (64 px), mit ihrer nächsten Handlung.
- **Aufbau (Raster):** Zeile 1 `.row__no` (22 px, 800) · `.row__who` (Name · Adresse, abgeschnitten mit …) · `.row__sum`; Zeile 2 `.row__sub` (Zustand in Worten) · `.row__act` (ein kompakter Knopf). Die ganze Fläche ist ein unsichtbarer Knopf `.row__open`, der das Seitenblatt öffnet.
- **Zustände:** `.row--ack` (orange Fläche, „KI · noch 0:40“) · `.row--late` (Rahmen in Fehlerfarbe, „7 Min über der Zeit“) · gewählt `data-selected="true"` (Sky-Rahmen, zusätzlich `aria-pressed`) · Vorbestellung als Info-Text.
- **Regeln:** Zustand steht in `.row__sub` als **Wort** in Zustandsfarbe; keine Chips in Zeilen. Der Zeilenknopf liegt unter dem Aktionsknopf; der Aktionsknopf bleibt eigenständig bedienbar.

## 8. Seitenblatt · `.scrim` + `.sheet`

- **Zweck:** alle Details einer Bestellung, ohne die Übersicht zu verlassen.
- **Aufbau:** `.sheet__head` (`h2` „Bestellung 0418“ + „Schließen“) · Wellen-Status `.stages` · Positionen `.lines` · Summen `.sum` · Kontakt `.who` · `.sheet__actions` (gesperrt-Grund `.blocked`, eine `.btn--big`, darunter Nebenknöpfe).
- **Verhalten:** rechts, 420 px (auf dem Handy volle Breite); Fokus springt beim Öffnen hinein; Schließen über Knopf, Schleier oder Escape.
- **Regel:** Schatten nur hier (schwebt). Hinter dem Schleier wird nicht bedient.

## 9. Wellen-Status · `.stages`

- **Zweck:** das Markenzeichen als Statusanzeige. Drei Knoten aus **echten Feldern**:
  1. Eingegangen (`created_at`, Kanal),
  2. Quittiert / Bon gedruckt (`acknowledged`; orange bei „unquittiert gedruckt“, leer solange nicht quittiert),
  3. Übergeben / Geliefert (Endzustand; bei offenen Bestellungen leer).
- **Aufbau:** `ol.stages[aria-label="Stand der Bestellung"]` mit SVG (Welle `.stage-wave`, Knoten `.stage-node` + `.is-done` / `.is-warn`) und drei `li` mit Wort und Zeit.
- **Regel:** Nur Stufen zeigen, die es im Backend gibt. Kommt später ein Küchenzustand dazu, bekommt die Welle einen Knoten mehr, nicht eine neue Grafik.

## 10. Positionen, Summe, Kontakt · `.lines`, `.sum`, `.who`

- `.lines`: Menge · Nummer · Name, Größe · rechts Betrag; Extras und Positionsnotiz als Unterzeile (Notiz in `attention`-Farbe). Trennlinie zwischen Positionen erlaubt (Tabelle).
- `.sum`: Liefergebühr (falls vorhanden), dann **Summe** groß. Beträge kommen vom Server.
- `.who`: Name, Telefon, Adresse, Bestellnotiz (Notiz in `attention`-Farbe). Symbole in `--color-ink-3`.

## 11. Meldung · `.toast`

- **Zweck:** Rückmeldung nach einer Handlung („Bestellung 0418 quittiert. Bon wird gedruckt.“).
- **Regeln:** unten mittig, 4 s, eine Zeile; Ansage über die feste Live-Region (die sichtbare Meldung ist `aria-hidden`). Keine Fehler als Toast — Fehler sind Hinweise (5).

## 12. Leerzustand · `.empty`

- **Zweck:** erklärt, was hier erscheinen wird und wo man anfängt.
- **Aufbau:** Überschrift im Markenton („Alles im Fluss. Noch keine Bestellung heute.“) + ein bis zwei Sätze, wo neue Dinge erscheinen und wo man selbst beginnt.

## 13. Gesperrt-Grund · `.blocked`

- Kurzer Satz in Fehlerfarbe über der Handlung, wenn sie gerade nicht geht („Keine offene Schicht – erst Schicht beginnen“). Gehört zu jedem `aria-disabled`-Knopf.

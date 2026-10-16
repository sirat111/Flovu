# Blind-Kritik „Bestellung von Hand aufnehmen" — Entwürfe X, Y, Z

Grundlage: Rendering (Edge headless, 1200 px breit) und HTML ohne Schrift-Daten. Bewertet nach dem Bogen in `test-auftrag.md`. Systeme unbekannt, nicht geraten.

## Klickzählung Normalablauf (Lieferung voreingestellt, 2 Gerichte 23a groß + 41, bekannter Kunde, 45 Min voreingestellt)

Gezählt: jedes Antippen; Tippen in ein Feld = 1 (Fokus), Tastatureingabe selbst nicht. Extras nicht mitgezählt.

| Entwurf | Ablauf                                                                                                                                                                       | Klicks                                                                      |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| X       | Suche, Treffer +, Größe, Hinzufügen · Suche, Treffer +, Hinzufügen · **Weiter: Kunde** · Rufnummer · **Adresse übernehmen** · **Weiter: Liefergebiet** · Merken Ja · Anlegen | **≈ 13**                                                                    |
| Y       | Suche, Treffer, Größe, Hinzufügen · Suche, Treffer, Hinzufügen · Rufnummer (Adresse vorausgewählt, Name vorbefüllt) · Merken Ja · Anlegen                                    | **≈ 10**                                                                    |
| Z       | Kachel 23a (im Startraster sichtbar), Größe, Hinzufügen · Kachel 41, Hinzufügen · Reiter Kunde · Rufnummer · Merken Ja · Reiter Zeit · Anlegen                               | **≈ 10–11** (9, falls der Hauptknopf zur nächsten fehlenden Angabe springt) |

## Bewertung

| #   | Kriterium                                                     | X       | Y       | Z          |
| --- | ------------------------------------------------------------- | ------- | ------- | ---------- |
| 1   | Klar, was als Nächstes kommt (ein Hauptknopf, stabile Stelle) | 3       | 4       | 3          |
| 2   | Einhändig, Daumenzone, Zielgrößen                             | 2       | 3       | 3          |
| 3   | Klicks im Normalablauf                                        | 2 (≈13) | 3 (≈10) | 3 (≈10–11) |
| 4   | Zustände eindeutig (Farbe + Text + Symbol, nie lautlos)       | 3       | 3       | 4          |
| 5   | Lesbarkeit unter Stress                                       | 3       | 4       | 3          |
| 6   | Verlässliches Arbeitswerkzeug, keine generische KI-Oberfläche | 4       | 3       | 3          |
| 7   | Eigenständiger Charakter, passt zu fluvo                      | 4       | 3       | 2          |
| 8   | Dunkles Thema gleichwertig                                    | 3       | 3       | 3          |
| 9   | Barrierefreiheit (grob; Detail siehe a11y-Prüfung)            | 3       | 3       | 3          |
| 10  | Bauaufwand / eindeutig baubar                                 | 3       | 4       | 3          |
|     | **Summe /40**                                                 | **30**  | **33**  | **30**     |

Kurzbegründung je Kriterium:

- **1:** Y benennt im Hauptknopf immer, was fehlt („Größe wählen", „Merken? beantworten", „Cola entfernen", offline deaktiviert „Anlegen geht offline nicht"). Z hat „Bestellung anlegen" fest an einer Stelle plus Zähler „Noch 5 Angaben" — stabil, aber der Knopf sieht auch mit leerem Warenkorb und nach Ablehnung voll aktiv aus. X wechselt die Beschriftung („Weiter: Kunde", „Weiter: Liefergebiet"), in Zustand 5 widerspricht „Weiter: Liefergebiet" den beiden Auswegen im Band.
- **2:** Alle haben 48–56 px Ziele und den Hauptknopf unten. X verlegt wichtige Alternativen in kleine Textlinks („Trotzdem anlegen", „Andere Adresse", „Mehr Zeiten"). Y und Z haben große Kategorie-/Artikelkacheln (72 px); Z braucht die Reiter oben zum Navigieren.
- **4:** Z am stärksten: Ablehnung dreifach (Band oben mit `role="alert"`, rote Markierung an der Zeile mit Ersetzen/Entfernen, Fußzeile „Nicht angelegt · 1 Artikel aus"). Y nutzt für „außerhalb" und „offline" denselben Orangeton; Ablehnungsband nur `role="status"`. X: Ablehnung gut (mit Kennung), Offline-Band dunkel-neutral statt Warnfarbe, „ca."-Beträge verwirren.
- **5:** Y hat 18 px Grundschrift und hervorgehobene Artikelnummern. X hat sehr gute Nummernplaketten und große Gesamtsumme, aber viel 14 px Grauschrift und Monospace-„ca."-Beträge. Z zeigt die Artikelnummer klein und grau über dem Namen — schwach für eine nummerngetriebene Annahme.
- **6/7:** X wirkt am ehesten wie eine Kasse (petrolfarbene Aktionsleiste, tabellarische Ziffern, Nummernplaketten). Y ist ruhig und sauber, aber austauschbar. Z ist das vollständigste Werkzeug, sieht aber am stärksten nach Standard-SaaS aus (Kacheln, Häkchen-Reiter, Türkis).
- **8:** Alle drei haben ein echtes dunkles Thema mit gleichem Inhalt; keiner fällt ab.
- **10:** Y ist am geradlinigsten aus benannten Rollen-Tokens gebaut. Z hat Überlauf-Fehler im Artboard (Zustand 2: Knopf „123" rechts abgeschnitten; Zustand 5: „Liefergebiet kläre…" abgeschnitten), ein Hinweis, dass das Layout nicht sauber aus dem System folgt.

## Fachliche Prüfung der 9 Zustände

| Zustand         | X                                                                                                                                          | Y                                                                             | Z                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1 Start         | ok (Kategorienliste)                                                                                                                       | ok (Kategoriekacheln; „Salate" erfunden)                                      | ok (Artikelraster, Cola sichtbar als „Momentan aus")                                                    |
| 2 Nummernsuche  | ok, 23/23a/23b                                                                                                                             | ok, Zifferntastatur angedeutet                                                | ok, aber Layout-Überlauf                                                                                |
| 3 Größe fehlt   | ok, Knopf „Größe wählen", 0/140                                                                                                            | ok, Knopf „Größe wählen", 140 Zeichen                                         | ok, „Hinzufügen · Größe fehlt", 0/140                                                                   |
| 4 Kunde erkannt | ok, aber Name leer, Extra-Tipp „Adresse übernehmen"                                                                                        | ok, Adresse vorausgewählt, Name vorbefüllt                                    | ok, Zone sofort sichtbar                                                                                |
| 5 Außerhalb     | 2 Auswege, „Trotzdem" nur als Link; Gebühr von Hand erwähnt                                                                                | 2 gleichwertige Knöpfe; Gebühr von Hand nicht erwähnt                         | 2 gleichwertige Knöpfe, „Ausnahme" benannt                                                              |
| 6 Fertig        | Summen stimmen (13,00 + 9,90 = 22,90 + 2,00 = 24,90), „nur bar"; **Raster unvollständig** (nur 30/45/1 Std/1:15 + „Mehr Zeiten", 15 fehlt) | Summen stimmen, volles Raster + Uhrzeit; Zahlung nur als „Gesamt · bar"       | Summen stimmen, volles Raster, Mindestbestellwert „erreicht", „Zahlung: nur bar"                        |
| 7 Abgelehnt     | laut, mit Kennung; Summen als „ca."                                                                                                        | laut, Hauptknopf „Cola entfernen"; 13,00 + 2,50 = 15,50 + 2,00 = 17,50 stimmt | sehr laut; aber Salami durchgestrichen und Warenwert bleibt 22,90 (nur Hinweis „wird neu berechnet")    |
| 8 Offline       | „Auf Papier aufnehmen", nichts angelegt, Preise nachsehen                                                                                  | Band „Auf Papier aufnehmen", Anlegen deaktiviert, Suche gesperrt              | beste Lösung: 3-Schritte-Anleitung, „Bisher erfasst" zum Abschreiben, Hauptknopf „Auf Papier aufnehmen" |
| 9 Dunkel        | ok                                                                                                                                         | ok                                                                            | ok                                                                                                      |

Alle 9 Zustände sind in allen drei Entwürfen vorhanden. Keiner legt offline an, keiner lehnt lautlos ab.

## Größte Probleme und bestes Detail

### X

- **P1** Lieferzeit-Raster nicht vollständig sichtbar (15 fehlt, Rest hinter „Mehr Zeiten") — widerspricht „Lieferzeit aus dem Raster".
- **P1** Höchste Klickzahl (≈13) durch Zwischenschritte „Weiter: Kunde", „Adresse übernehmen", „Weiter: Liefergebiet"; in Zustand 5 steht ein „Weiter"-Knopf neben den eigentlichen Auswegen.
- **P2** Ausweichhandlungen als kleine Textlinks („Trotzdem anlegen", „Andere Adresse"), Offline-Band nicht in Warnfarbe, „ca."-Beträge verunsichern bei Server-Summen.
- **Am besten gelöst:** Nummernplaketten mit tabellarischen Ziffern und die feste dunkle Aktionsleiste mit großer Summe — wirkt wie ein Kassengerät.

### Y

- **P2** Außerhalb und Offline teilen denselben Orangeton; nur Symbol und Text unterscheiden.
- **P2** Ablehnung nur `role="status"`, „Verstanden" zusätzlich zum Hauptknopf; Zahlungsart nur als „Gesamt · bar" (nicht „Nur bar").
- **P3** Summe in der Aktionsleiste klein (18 px), groß nur im Inhalt; Kategorie „Salate" erfunden; „Liefergebühr von Hand" bei „Trotzdem anlegen" nicht genannt.
- **Am besten gelöst:** Der Hauptknopf sagt in jedem Zustand genau den nächsten Schritt („Merken? beantworten", „Cola entfernen") — ideal für eine ungeschulte Aushilfe.

### Z

- **P1** „Bestellung anlegen" sieht immer aktiv aus, auch bei „Noch 5 Angaben" und nach Ablehnung — verleitet zum Fehltipp.
- **P2** Zustand 7 rechnerisch unklar: abgelehnte Position durchgestrichen, Warenwert unverändert 22,90 €.
- **P2** Artikelnummern klein und grau; Layout-Überläufe in Zustand 2 und 5.
- **Am besten gelöst:** Offline-Zustand mit Schritt-für-Schritt-Anleitung und „Bisher erfasst" zum Abschreiben; dazu die Fortschrittsreiter Artikel/Kunde/Zeit mit Häkchen.

## Rangfolge

1. **Y (33)** · 2. **X (30)** · 2. **Z (30)**, X knapp vor Z.

Y gewinnt, weil es die Kernanforderung des Nutzers am besten trifft: Eine ungeschulte Aushilfe mit einer Hand liest am Hauptknopf jederzeit, was fehlt, kommt mit ≈10 Tipps durch den Normalablauf und hat das vollständige Lieferzeit-Raster. X hat den stärksten eigenen Charakter und wirkt am meisten wie ein Arbeitsgerät, verliert aber durch Zwischenschritte (≈13 Tipps), das versteckte Raster und Textlinks als Auswege. Z löst Fehler- und Offline-Zustände am gründlichsten, wirkt aber am generischsten, lässt den Hauptknopf scheinbar aktiv und zeigt Layout-Brüche. Empfehlung: Y als Basis, X' Nummernplaketten und Aktionsleiste sowie Z' Offline-Anleitung und Ablehnung an der Zeile übernehmen.

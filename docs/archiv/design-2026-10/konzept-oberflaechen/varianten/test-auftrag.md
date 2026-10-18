# Test-Auftrag: „Bestellung von Hand aufnehmen" (AP-036)

Wortgleich für alle drei Design-Systeme. Nur die Zeile **System** wechselt. Wer den Entwurf macht, kennt die anderen Systeme nicht.

## System

`{SYSTEM}`: Das ist der einzige Ordner mit Gestaltungsregeln, den du benutzt.

## Aufgabe

Entwirf den Screen **„Bestellung von Hand aufnehmen"** für das Annahme-Handgerät: Android, ca. 6 Zoll, Chrome-PWA, Breite 360–412 px, Hochformat. Gestaltet wird nur nach dem genannten System.

**Wer nutzt das:** eine Aushilfe ohne Schulung, das Telefon am Ohr oder zwischen Schulter und Kopf, Freitagabend im Stoßgeschäft, eine Hand frei.

## Fachlicher Ablauf (aus FA-05, FA-12, FA-17, FA-14; nicht verhandelbar)

1. Bestellart wählen: **Lieferung**, **Abholung** oder **Mitnehmen**.
2. Gerichte hinzufügen: über die Suche nach Name oder **Artikelnummer** (Eingabe „23" zeigt 23, 23a, 23b), dazu Kategorien zum Antippen. Je Gericht gibt es eine Pflichtwahl der **Größe**, optionale **Extras** mit Aufpreis je Größe, die **Menge** und eine **Notiz zur Position** (höchstens 140 Zeichen). Nicht verfügbare Artikel bleiben sichtbar, sind aber als nicht bestellbar markiert.
3. Kunde (bei Lieferung und Abholung): zuerst die **Rufnummer**. Ist der Kunde bekannt, erscheinen bis zu 3 bekannte Adressen, die zuletzt genutzte ist vorausgewählt. Dann folgen **Name** (Pflicht am Telefon) und die strukturierte Adresse: Straße, Hausnummer, PLZ, Ort, Stockwerk (optional). Pflicht ist außerdem die Angabe **„Adresse merken? Kunde gefragt: Ja / Nein"**.
4. Der Server prüft das Liefergebiet und liefert eines von vier Ergebnissen: **Zone gefunden** (mit Liefergebühr), **außerhalb** (Auswege „Abholung" oder „Trotzdem anlegen", dann Liefergebühr von Hand), **mehrdeutig** (Zone wählen) oder **prüft…**. Liegt der Warenwert unter dem Mindestbestellwert, gibt es einen Hinweis mit „Trotzdem anlegen", keine Sperre.
5. **Lieferzeit** aus dem Raster: 15 · 30 · 45 · 1 Std · 1:15 · 1:30 · 1:45 · 2 Std. Vorausgewählt ist der Zonenwert (z. B. 45). Alternativ gibt es eine **Uhrzeit**, das ist dann eine Vorbestellung. Kein Freitext.
6. Summen kommen **vom Server**: Warenwert, Liefergebühr, Gesamt. Angezeigt wird auch die Zahlungsmöglichkeit des Restaurants (z. B. „Nur bar"). Dann **Bestellung anlegen**. Der Bon druckt sofort.

**Offline (FA-14, ADR 0013):** Im Piloten wird bei Internetausfall auf Papier gearbeitet, ohne Nachtrag ins System. Der Screen zeigt das dauerhaft und unübersehbar und nennt den Ausweg („Auf Papier aufnehmen"). Es wird keine Bestellung angelegt.

## Testdaten (erfunden)

Restaurant „Pizzeria Beispiel". Kunde: Rufnummer +49 30 23125 017, Name „Testkunde", Musterstraße 12, 10115 Berlin. Gerichte: 23 Pizza Margherita (klein 7,50 / groß 10,50 €), 23a Pizza Salami (8,50 / 11,50 €), 23b Pizza Funghi (8,00 / 11,00 €), 41 Döner Teller 9,90 €, 12 Cola 0,33 l 2,50 € (momentan aus). Extra Käse: +1,00 / +1,50 €. Liefergebühr Zone 1: 2,00 €, Mindestbestellwert 15,00 €.

## Zu liefernde Zustände (je ein Artboard)

1. **Start:** Bestellart gewählt (Lieferung), Warenkorb leer, Suche bereit.
2. **Nummernsuche:** „23" eingetippt, Treffer 23/23a/23b.
3. **Artikel-Auswahl:** Pizza Salami geöffnet, Größe noch nicht gewählt, der Knopf nennt, was fehlt.
4. **Kunde erkannt:** Rufnummer eingegeben, 2 bekannte Adressen.
5. **Außerhalb des Liefergebiets:** Auswege sichtbar.
6. **Fertig zum Anlegen:** 2 Positionen, Zone 1, 45 Min vorausgewählt, Summen vom Server, Hauptknopf aktiv.
7. **Server lehnt ab:** z. B. „Artikel inzwischen nicht verfügbar", nicht lautlos.
8. **Offline.**
9. **Dunkel:** Zustand 6 im dunklen Thema.

## Abgabe

- Eine eigenständige HTML-Datei je Entwurf (alle 9 Artboards untereinander oder als Raster, je 360 × 800 px Rahmen). Reines HTML/CSS, Werte nur aus dem System, keine externen Ressourcen. Schriften als lokale `@font-face` mit Rückfall auf Systemschrift, falls nicht vorhanden. Kein JavaScript nötig.
- Dazu eine kurze Begleitnotiz (höchstens 25 Zeilen): Klicks im Normalablauf (Lieferung, 2 Gerichte, bekannter Kunde), welche Bausteine aus dem System benutzt wurden, wo das System nicht ausreichte.
- Die Datei darf den Namen des Systems **nicht** nennen: kein Titel, kein Kommentar, kein Dateiname, damit der Vergleich blind bleibt.

## Bewertungsbogen (für Kritiker und für Sirat, je Entwurf)

| # | Kriterium | 0–4 |
|---|---|---|
| 1 | Auf einen Blick klar, was als Nächstes zu tun ist (ein Hauptknopf, stabile Stelle) | |
| 2 | Mit einer Hand und Telefon am Ohr bedienbar (Daumenzone, Zielgrößen) | |
| 3 | Klicks im Normalablauf (weniger ist besser; Zahl notieren) | |
| 4 | Zustände eindeutig (außerhalb, abgelehnt, offline): Farbe + Text + Symbol, nie lautlos | |
| 5 | Lesbarkeit unter Stress (Schriftgröße, Kontrast, Beträge, Nummern) | |
| 6 | Wirkt wie ein verlässliches Arbeitswerkzeug, nicht wie eine generische KI-Oberfläche | |
| 7 | Eigenständiger Charakter, passt zu fluvo (ruhig, schnell, verlässlich) | |
| 8 | Dunkles Thema gleichwertig | |
| 9 | Barrierefreiheit (Fokus, Labels, Rollen; Befund `a11y-architect`) | |
| 10 | Bauaufwand: wie gut lässt sich das aus dem System eindeutig bauen | |

Summe /40. Dazu frei: die 3 größten Probleme (P0–P3) und was am besten gelöst ist.

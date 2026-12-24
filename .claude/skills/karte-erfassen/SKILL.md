---
name: karte-erfassen
description: Fester Ablauf, wie Jarvis die Speisekarte eines neuen Restaurants aus einer öffentlichen Quelle (Website, Flyer, öffentliches PDF) in die Erfassungsvorlage überträgt — Allergen-Zeichen übersetzen, Zusatzstoffe getrennt, Steuersatz nur als Vorschlag, Lücken gelb, Unmögliches rot, Fragen an den Kunden sammeln, alles im Kunden-Ordner außerhalb des Repos. Laden, wenn Sirat eine Karte, einen Flyer oder eine Website eines neuen Kunden zum Erfassen gibt oder „Karte erfassen“ sagt.
---

# Karte erfassen

Ergebnis: eine ausgefüllte Erfassungsvorlage `erfassung.xlsx` im Kunden-Ordner, jede Lücke gelb, jedes „geht so nicht“ rot, zu beidem eine Frage im Blatt „Offene Fragen“. Den Rest der Einrichtung (Klären, Umwandeln, Probelauf, danach erst die Bestätigung des Kunden, Rechtliches, Einrichten, Übergabe) regelt [docs/onboarding-checkliste.md](../../../docs/onboarding-checkliste.md). Die Bedeutung jeder Spalte steht im Blatt „Anleitung“ der Vorlage; sie ist maßgeblich, nicht dieser Skill.

## Grenzen — vor dem ersten Lesen prüfen

- **Was Jarvis liest, geht an den KI-Anbieter** — ob das ohne Weiteres zulässig ist, klärt [Q100](../../../docs/open-questions.md) (Anwalt). Bis dahin nur **öffentliche Kartenteile**: Speisekarte auf der Website, ausgehängte Karte, Flyer, öffentliches PDF, Kartenteil eines Lieferportals (keine Bewertungen mit Namen). **Nicht lesen:** Impressum-Seite, interne Preislisten, Kassenauszüge, Kundenlisten, Fotos mit Personen, Namen oder Rufnummern von Beschäftigten. Diese Teile trägt Sirat selbst in Excel ein; Adresse und Telefon des Betriebs nennt Sirat oder sie stehen auf Karte bzw. Flyer.
- **Steht trotzdem eine Person in der Quelle** (Inhabername, Handynummer): nicht übernehmen; die Vorlage hat dafür keine Spalte. Ins Feld „Telefon“ kommt nur die Bestellnummer des Betriebs. Sieht sie nach Handy aus (015x, 016x, 017x): gelb, Frage „Ist das die Bestellnummer des Betriebs?“
- **Die Durchstellnummer kommt nie in eine Agenten-Sitzung.** Sie ist Pflicht, kann aber ein privates Handy sein ([Q121](../../../docs/open-questions.md)). Im JSON bleibt die Zelle leer und gelb, mit der Frage unten. Die Antwort trägt Sirat selbst in Excel ein, die Nummer ins Blatt Stammdaten, in die Spalte „Antwort“ nur „eingetragen“. Nennt Sirat sie im Chat: nicht übernehmen, auf Excel verweisen. Steht sie einmal in `erfassung.xlsx`, öffnet Jarvis diese Datei, `restaurant.csv` und die unterschriebene Fassung nicht mehr und führt nie `onboard:pack` aus: Dessen Ausgabe enthält die ganze `restaurant.csv`, nur kodiert, nicht verschlüsselt. Umwandeln und Probelauf darf er: Die Meldungen von `onboard:convert` und `onboard` nennen nur Blatt oder Datei, Zeile, Spalte und Grund.
- **Nur Restaurants in Deutschland.** Der Kern rechnet nur mit 19 % und 7 %. Österreich oder Schweiz: nicht erfassen, Sirat fragen.
- **Kunden-Ordner außerhalb des Repos**, den Sirat nennt, z. B. `C:\Users\sirat\Kunden\kunde-07`. Der Kurzname enthält nicht den Namen des Kunden, denn Pfade landen in Sitzungsverläufen und `.claude/state/events.jsonl`; die Zuordnung führt Sirat außerhalb des Repos. Nie im Repo, nie im Business-Brain-Ordner, nie im Scratchpad. Die Werkzeuge lehnen Pfade im Repo ab.
- **Nichts nach außen.** Name, Preise und Gerichte des Kunden stehen nicht in Git, AP-Dateien, Commits, PRs, Übergaben, Gedächtnis-Dateien, Websuchen oder Artifacts. Im Chat stehen nur Zählungen („42 Gerichte, 6 gelb, 1 rot“) und die offenen Fragen — ohne Preise, ohne Namen des Restaurants, ohne Personen.
- **Nichts erfinden.** Was die Quelle nicht hergibt, bleibt leer und gelb, mit Frage. Kein Raten von Preisen, Größen, Allergenen, Zonen oder Öffnungszeiten.

## Ablauf

1. **Quelle prüfen.** Öffentlich? Personendaten? Aktuell (Datum, Preisstand)? Bei Zweifel Sirat fragen, bevor gelesen wird. Den Stand der Quelle als Frage festhalten („Gilt die Karte vom … noch?“).
2. **Kunden-Ordner** von Sirat nennen lassen. Gibt es dort schon eine `erfassung.xlsx`, nicht überschreiben: Sirat fragen.
3. **Karte lesen und als JSON aufschreiben** — `karte.json` im Kunden-Ordner, Aufbau unten. Blatt für Blatt in der Reihenfolge der Vorlage.
4. **Vorlage erzeugen:**
   `pnpm --silent onboard:fill --json "<Kunden-Ordner>\karte.json" --out "<Kunden-Ordner>\erfassung.xlsx"`
   Meldet er Fehler (Blatt, Zeile, Grund), das JSON korrigieren und neu erzeugen. Jede gelbe oder rote Zelle braucht eine Frage mit genau diesem Blatt und dieser Zeile, sonst lehnt er ab. Eine fertige Vorlage wird nie überschrieben — vorher löschen lassen oder unter neuem Namen schreiben.
5. **Selbst prüfen** mit der Prüfliste unten.
6. **Probe-Umwandlung**, nur um Formatfehler früh zu sehen: `pnpm --silent onboard:convert --file "<Kunden-Ordner>\erfassung.xlsx" --dir "<Kunden-Ordner>"`. Solange Fragen offen sind, schreibt er nichts. Erwartet sind nur „Frage an den Kunden ohne Antwort“ und „Pflichtangabe fehlt“ für genau die Zellen, die gelb oder rot und leer sind (immer dabei: Stammdaten, Durchstellnummer). Fehlt einem Gericht jeder Preis, steht die Meldung immer bei „Preis Größe 1“. „Pflichtangabe fehlt“ an einer anderen Zelle oder „keine wählbare Rufnummer“ heißt: Im JSON ist eine Zelle vergessen oder verrutscht. Das und alle anderen Meldungen (Spalte, Formel, Zeichen) im JSON beheben. Bei sehr vielen gelben Zellen bricht er das Blatt nach 200 Meldungen ab („zu viele Fehler“); spätere Formatfehler zeigen sich dann erst, wenn die Lücken gefüllt sind. Ob Preise, PLZ, Allergene und Zeiten im richtigen Format stehen, prüft der Umwandler nicht; das zeigt erst der Probelauf von `pnpm onboard`, sobald alle Fragen beantwortet sind und bevor der Kunde unterschreibt (Übergabe-Checkliste).
7. **Sirat berichten:** Zählungen je Blatt, Zahl der gelben und roten Zellen, die offenen Fragen als Liste (Regel „Nichts nach außen“). Danach weiter mit der Übergabe-Checkliste; deren Abschnitte 6 und 7 (Einrichten, Einladung, Einweisung) führt Sirat selbst im eigenen Terminal aus, nie Jarvis — der Einladungs-Link kommt nie in eine Agenten-Sitzung.

## Regeln beim Übertragen

- **Kategorien und Größen:** je Kategorie bis zu vier Größen, von links ohne Lücke. Hat eine Kategorie mehr als vier Größen: rot, Frage.
- **Preise** als Text mit Komma (`7,50`), ohne €-Zeichen. Leere Preiszelle = in dieser Größe nicht erhältlich. Steht ein Preis „ab …“ oder „nach Tagespreis“: rot, Frage.
- **Allergene übersetzen.** Karten nutzen Buchstaben oder Ziffern (`a`, `g`, `1`). Die Legende der Karte suchen und jedes Zeichen in die Namen aus dem Blatt „Anleitung“ übersetzen (Gluten, Krebstiere, Eier, …). Fehlt die Legende oder ist ein Zeichen nicht eindeutig: Zelle gelb, Frage. `keine` nur, wenn die Karte für genau dieses Gericht ausdrücklich „ohne Allergene“ sagt. Ein Gericht ohne Zeichen auf einer Karte mit Legende: leer, gelb, Frage „Hat … wirklich keine Allergene?“. „Kann Spuren von … enthalten“: nie als Allergen eintragen und nie weglassen, sondern gelb mit Frage. Feinere Angaben (`a1 Weizen`, `h1 Mandel`) gehen beim Übersetzen in die Gruppe auf; das Detail in die Spalte „Hinweis“ (ob Gruppen genügen: Q17).
- **Zusatzstoffe getrennt.** Die nummerierten Zusatzstoffe („mit Farbstoff“, „mit Konservierungsstoff“) gehören in die Spalte „Zusatzstoffe“, nie zu den Allergenen. Weitere Angaben der Karte („koffeinhaltig“, „chininhaltig“, „vegetarisch“, „scharf“) in die Spalte „Kennzeichnung“. Beides wird erfasst, aber nicht übernommen (Q88).
- **Allergene von Extras und Wahlen** trägt das Gericht, solange das Datenmodell sie nicht kennt (Q88). Unklar, ob ein Extra ein Allergen bringt: gelb, Frage.
- **Steuersatz nur als Vorschlag:** Speisen zur Lieferung meist `7 %`, Getränke `19 %`. Jede Zeile ist ein Vorschlag; prüfen soll ihn die Steuerberatung des Restaurants (Bestätigung Punkt 4, Q17). Unsichere Fälle (Pfand, Gutscheine, Menüs mit Getränk): gelb, Frage.
- **Zutaten** nur, was ein Gast weglassen könnte, kommagetrennt. „Ausgleich“ nur, wenn die Karte einen Nachlass fürs Weglassen nennt.
- **Extras und Pflichtauswahl:** Gruppennamen frei, aber in Gericht und Extra-Zeile gleich geschrieben. Ein Extra braucht einen Aufpreis in jeder Größe, in der ein Gericht der Gruppe einen Preis hat; fehlt einer: gelb.
- **Lieferzonen** nur, wenn die Quelle sie nennt (PLZ, Mindestbestellwert, Liefergebühr). Je Ortsteil eine Zeile mit genau einer PLZ. Sonst leer lassen und fragen — Zonen kann der Inhaber auch selbst pflegen.
- **Öffnungszeiten** als `Mo`…`So` oder Bereich `Di-Fr`, Zeiten `HH:MM`. Liefer- und Abholzeiten verschieden: rot, Frage (flovu kennt eine Zeit je Tag). Feiertage nicht hier.
- **Stammdaten:** Name des Betriebs, Zeitzone `Europe/Berlin`, Tagesgrenze `04:00` als Vorschlag. Adresse und Telefon nur von Karte, Flyer oder von Sirat. Durchstellnummer: immer leer und gelb, siehe Grenzen.
- **Hinweis-Spalte** nie mit `BEISPIEL` beginnen — solche Zeilen lehnt der Umwandler ab.

## Fragen an den Kunden

Je gelber oder roter Zelle eine Zeile im Blatt „Offene Fragen“: Blatt, Excel-Zeile der Zelle (Kopfzeile = 1, erste Datenzeile = 2), Frage in Alltagssprache, Antwort leer. Immer dazu, auch ohne Lücke:

- „Stimmen alle Preise auf dem Stand von heute?“ (Blatt Gerichte)
- „Sind die Allergene je Gericht vollständig und richtig?“ (Blatt Gerichte) — die schriftliche Bestätigung regelt die Übergabe-Checkliste (Q17).
- „Ab welcher Uhrzeit zählt eine Bestellung zum nächsten Geschäftstag?“, falls nicht bekannt (Blatt Stammdaten).
- „Welche zweite Nummer soll klingeln, wenn die Telefon-KI einen Gast durchstellt, auch außerhalb der Öffnungszeit? Bitte Sirat direkt nennen.“ (Blatt Stammdaten, Zeile 2) — deutsche Handy- oder Festnetznummer, nicht das Telefon des Restaurants.

## Aufbau von `karte.json`

Je Blatt eine Liste von Zeilen, je Zeile die Zellen **in der Reihenfolge der Spalten** der Vorlage. Blätter ohne Inhalt weglassen. Eine Zelle ist Text oder ein Objekt mit Markierung.

```json
{
  "Stammdaten": [["Probe-Grill (erfunden)", "Europe/Berlin", "04:00", "Probeweg 1", "00000", "Musterstadt", "+49 30 23125 120", { "text": "", "mark": "gelb" }, ""]],
  "Kategorien": [["1", "Pizza", "26 cm", "32 cm", "", "", ""]],
  "Gerichte": [
    ["Pizza", "1", "Pizza Probe", "", "7,00", "9,00", "", "", { "text": "", "mark": "gelb" }, "7 %", "Käse", "", "", "", "", "", ""]
  ],
  "Offene Fragen": [
    ["Stammdaten", "2", "Welche zweite Nummer soll klingeln, wenn die Telefon-KI einen Gast durchstellt, auch außerhalb der Öffnungszeit? Bitte Sirat direkt nennen.", "", "", ""],
    ["Gerichte", "2", "Welche Allergene hat die Pizza Probe?", "", "", ""]
  ]
}
```

Spalten je Blatt (maßgeblich ist die Kopfzeile der Vorlage):

| Blatt | Spalten |
|---|---|
| Stammdaten | Name · Zeitzone · Tagesgrenze · Straße und Hausnummer · PLZ · Ort · Telefon · Durchstellnummer · Hinweis |
| Kategorien | Reihenfolge · Kategorie · Größe 1 · Größe 2 · Größe 3 · Größe 4 · Hinweis |
| Gerichte | Kategorie · Nr. · Name · Beschreibung · Preis Größe 1–4 · Allergene · Steuersatz · Zutaten · Ausgleich · Pflichtauswahl · Extras-Gruppe · Zusatzstoffe · Kennzeichnung · Hinweis |
| Extras | Extras-Gruppe · Extra · Aufpreis Größe 1–4 · Gilt für · Hinweis |
| Pflichtauswahl | Wahlgruppe · Auswahl · Aufpreis · Gilt für · Hinweis |
| Lieferzonen | Ortsteil · PLZ · Mindestbestellwert · Liefergebühr · Lieferzeit · Hinweis |
| Öffnungszeiten | Tag · Von · Bis · Hinweis |
| Offene Fragen | Blatt · Zeile · Frage an den Kunden · Antwort · Geklärt am · Hinweis |

`"mark": "gelb"` = Lücke oder unsicher, `"mark": "rot"` = flovu kann es so nicht abbilden. Die Farbe ist nur für Menschen; der Umwandler arbeitet erst, wenn jede Frage eine Antwort hat.

## Prüfliste vor dem Bericht

- [ ] Nur öffentliche Kartenteile gelesen (kein Impressum), keine Personendaten übernommen, Stand der Quelle als Frage notiert.
- [ ] Jede Datei liegt im Kunden-Ordner, nichts im Repo oder Scratchpad.
- [ ] Jedes Gericht der Quelle steht in der Vorlage (Anzahl gegengezählt), Nummern wie auf der Karte.
- [ ] Jedes Allergen-Zeichen übersetzt oder gelb; keine Zusatzstoffe bei den Allergenen.
- [ ] Jede gelbe oder rote Zelle hat eine Frage mit richtiger Zeilennummer.
- [ ] Die Pflichtfragen stehen im Blatt „Offene Fragen“, auch die nach der Durchstellnummer; die Zelle selbst ist leer und gelb.
- [ ] Probe-Umwandlung meldet nur „Frage an den Kunden ohne Antwort“ und „Pflichtangabe fehlt“ für gelbe oder rote, leere Zellen, sonst nichts.
- [ ] Bericht an Sirat nur mit Zählungen und Fragen, ohne Preise, Namen des Restaurants oder Personen.

## Nicht Teil

Fotos der Karte im Produkt lesen (Bauschritt 7), Straßenlisten der Liefer-PLZ, Rechtsfragen zu Allergenen (Q17, Q88 → Anwalt). Fehlt der Vorlage eine Spalte, die viele Karten brauchen: als Frage an Sirat, nicht im JSON improvisieren.

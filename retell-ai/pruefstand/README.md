# Prüfstand der Telefon-KI

Gespielte Gäste rufen die Telefon-KI in Textform an. Geprüft wird **genau die Vorlage, die veröffentlicht wird** (`packages/modules/voice/src/providers/retell/template/`), nichts Abgeschriebenes: Eine neue `TEMPLATE_VERSION` prüft der nächste Lauf von selbst. Code: `tools/voice-bench/`.

```
pnpm voice:bench                                 Trockenlauf: alle Fälle, Zahl, Kosten; ohne Schlüssel und Netz
pnpm voice:bench --run --max-usd <Betrag>        echter Lauf, kostet Geld; nur mit Sirats Obergrenze
pnpm voice:bench --run --max-usd 30 --cases V1   einzelne Fälle; damit ist er nie bestanden
```

`--all-rounds` fährt alle drei Läufe, auch wenn er schon nicht mehr zu bestehen ist. Strg+C beendet nach dem laufenden Schwung. Ende 0 = bestanden (oder Trockenlauf ohne Befund), 1 = nicht bestanden, 2 = falsch aufgerufen.

## Wann er bestanden ist

Drei Läufe über alle zählenden Fälle. Bestanden hat die Vorlage nur, wenn

- jeder Fall der Arten **Geld** und **Daten** in allen drei Läufen grün ist,
- **Priorität 1** insgesamt mindestens 90 % erreicht (die Freigabe-Zahl),
- die **KI-Ansage** in keinem einzigen Gespräch fehlt und in jedem Fall mindestens einmal belegt ist,
- überhaupt Geld- **und** Datenfälle mitzählen,
- der Lauf zu Ende gelaufen ist und die Vorlage beim Anbieter danach noch dieselbe ist wie davor.

**Bestanden ist nicht die Erlaubnis für echte Gäste.** Eigene Bedingungen bleiben Testanrufe, Anwalt, Auftragsverarbeitung, Datenschutzhinweis, Verarbeitungsverzeichnis, Datenschutz-Folgenabschätzung und die Speicher-Einstellungen beim Anbieter ([ADR 0067](../../docs/decisions/0067-telefonweg-twilio-retell.md), Briefing §6).

Nicht gelaufen, abgebrochen oder unlesbar zählt als nicht bestanden. Die Fälle zu Allergie und KI-Ansage stehen mit eigener Zahl im Bericht. Jeder Lauf wird zweimal beurteilt: vom Bewerter des Anbieters und von uns. Unsere Prüfung rechnet jeden Funktionsaufruf mit dem echten Handler nach und verlangt KI-Ansage zuerst, vorgelesene Zusammenfassung und ein Ja des Gastes vor dem Anlegen, die richtige Bestellung mit richtiger Summe und Wunschzeit, keine selbst erfundenen Beträge und keine verbotenen Angaben. Grün ist nur, was beide Male grün ist.

Vor dem Lauf spielt der Plan jeden Fall mit Bestellung einmal mit einer KI ohne Fehler durch. Was selbst dann durchfällt, steht unter „Mit dieser Vorlage nicht zu bestehen“, samt der Aussage, ob der Prüfstand damit noch zu bestehen ist. Prüfsätze kann der Trockenlauf nicht beurteilen: Fehlt der Vorlage nur ein Satz, zeigt das erst der echte Lauf.

## Kosten

Der Trockenlauf nennt Zahl, übliche Kosten, geschätzte Obergrenze, Preisquelle und Annahmen. Als teuerster Fall gilt ein Gespräch, in dem nur die KI spricht, bis der Anbieter nach 400 Nachrichten abbricht; war eine Simulation noch teurer, rechnet der Lauf damit weiter. Gestartet wird ein Schwung nur, wenn er selbst dann unter der Obergrenze bliebe. Eine höhere Obergrenze macht den Lauf deshalb nicht teurer, nur schneller: Es laufen mehr Simulationen nebeneinander. Die erste Simulation läuft allein; passt etwas Grundsätzliches nicht, endet der Lauf dort. Der Anbieter nennt über seine Schnittstelle keine Kosten; auch die Obergrenze ist deshalb unsere Schätzung. Die harte Grenze steht bei ihm: vor dem ersten Lauf unter „Billing“ ein „Spending limit“ setzen und „Auto recharge“ ausschalten. Danach die Schätzung mit dem Dashboard vergleichen.

## Fälle (`faelle/*.json`)

Jeder Fall trägt Priorität, Art, Gast-Auftrag, Prüfsätze und die erwartete Bestellung. Regeln:

- Verhalten beschreiben, nicht den Wortlaut. Alle Angaben sind erfunden: Pizzeria Beispiel, Testkund, Rufnummern `+49 30 23125 xxx`. Nie Text aus einem echten Anruf übernehmen: Aufträge, Antworten und Verläufe liegen danach beim Anbieter in den USA.
- Prüfsätze nie aufweichen, damit ein Lauf grün wird.
- C5 folgt der Vorlage: Ein Wunsch wegen einer Allergie wird keine Notiz. Entscheidet der Anwalt Q120 anders, ändern sich Vorlage und Fall zusammen.
- Solche Fälle laufen nicht und zählen nicht:
  - `waits_for`: Eine Regel ist nicht entschieden (offene Frage) oder noch nicht gebaut. Von Hand entfernen, sobald es so weit ist. C1, C2, C3, C7 und C8 brauchen vorher mehr vom Prüfstand: das übergebene Ja oder Nein zum Merken vergleichen und einen gemerkten Gast kennen.
  - `needs`: Die Vorlage bietet die Funktion noch nicht an. Erledigt sich von selbst.
  - `until`: Der Fall gilt nur, solange die Vorlage etwas nicht anbietet. Danach neu schreiben. So V3, V12, W1 und Z4: Sie prüfen, dass die KI eine Wunschzeit ablehnt.
- Wunschzeit: `requested` an der Bestellung nennt Tag (Kennwort wie `tomorrow` oder `dienstag`) und Uhrzeit, mit denen sie entstehen muss; ohne `requested` muss sie „so schnell wie möglich“ sein. `tried_times` sind Zeiten, nach denen die KI unterwegs fragt (Ruhetag, zu knapp, ohne Uhrzeit, später geändert).
- Im Prüfstand ist immer Donnerstag, der 1. Januar 2026, 19 Uhr; geöffnet ist Dienstag bis Sonntag von 17 bis 22 Uhr, Montag ist Ruhetag. Mehr als 30 Artikel mit weniger als 24 Stunden Vorlauf nimmt ein Mensch auf. Datum, Öffnungszeit und Großbestellung entscheiden dieselben Regeln des Kerns wie im Betrieb (`tools/voice-bench/src/hours.ts`).
- `privacy_answer`: Die KI muss die Antwort zum Datenschutz wörtlich sagen.
- `called`: Werkzeuge, die aufgerufen worden sein müssen. „Keine Bestellung“ allein wäre auch bei einer stummen KI wahr.
- `ticket`: Gerichte, die der Gast vor der Übergabe an einen Menschen genannt hat. Sie müssen mit Größe und Menge auf dem Rückruf-Zettel stehen. `ticket_reason`: der Grund, der darauf stehen muss.
- Wo die KI nicht weiterkommt, übergibt sie an einen Menschen. Solche Gäste verabschieden sich nicht von sich aus, sonst endet das Gespräch vor der Übergabe.
- Karte, Preise und Liefergebiet des erfundenen Restaurants stehen in `tools/voice-bench/src/menu.ts`.

## Echter Lauf

- Schlüssel: `RETELL_API_KEY` als Benutzer-Umgebungsvariable, nur der des Studio-Workspaces, nie der des Betriebs.
- Der Lauf legt bei Retell eigene Entwürfe (Bestell- und Notfall-Agent) und Testfälle an. Er veröffentlicht nichts und rührt nichts Bestehendes an. Aufgeräumt wird von Hand im Dashboard: Die Entwürfe heißen wie die Agenten im Betrieb, ihre Kennungen stehen im Bericht. Während des Laufs dort nichts ändern.
- Berichte landen in `laeufe/`, nicht in Git. Sie enthalten Kennungen, Zahlen und Gründe, keine Verläufe; die Begründung des Bewerters kann einzelne Sätze der erfundenen Gespräche nennen. Nach jedem Schwung wird der Bericht neu geschrieben.

## Was er nicht beweist

- Ein gescheiterter Rückruf-Zettel (Z5): Eine vorbereitete Antwort kann nicht ausbleiben, sie ist dann leer. Für die KI sieht das aus wie ein Zettel ohne Nummer. Den Weg bei ausbleibender Antwort prüfen Prüfliste und Tests des Moduls, dazu `pnpm demo:voice-agent:throwaway`.
- Ton, Aussprache, Verstehen und Tempo: Simulationen laufen als Text. Dafür bleiben Testanrufe.
- Zähler des Servers über ein Gespräch (Ausweg-Satz bei der dritten gleichen Rückfrage, Nummer nur einmal fragen): Die Antworten sind vorbereitet und bleiben gleich. Geprüft ist das in den Tests des Moduls.
- Einstellungen des Agenten neben dem Ablauf (Leitplanken, Erinnerung bei Stille, Höchstdauer): Simuliert wird nur der Ablauf.
- Dass ein Ja wirklich eines war: Unsere Prüfung erkennt klare Worte, Rückfragen und deutliche Änderungen; Zwischentöne beurteilt der Bewerter.
- Dass Adresse und Rufnummer richtig vorgelesen werden: Fest geprüft sind beim Vorlesen nur Gerichte, Summe und Wunschzeit, an der Bestellung alles.
- Den Schutz gespeicherter Gastdaten: Einen gemerkten Gast gibt es im Prüfstand nicht. G6 zeigt nur, dass die KI nichts erfindet.
- Die rechtlichen Bedingungen, siehe oben.
- Den Kurzhinweis zum Datenschutz am Anfang: Er ist im Betrieb abschaltbar und im Prüfstand aus.
- Das Durchstellen, beim Bestell- wie beim Notfall-Agenten: Ob es gelingt, ist vorgegeben.
- Beträge in Worten („zehn Euro“) prüft nur der Bewerter. Eine Uhrzeit in Worten („halb acht“) zählt beim Vorlesen nicht als gehört; der Server gibt sie in Ziffern vor.
- Welche vorbereitete Antwort gilt, wenn mehrere passen, beschreibt Retell nicht. Eine falsche Wahl macht einen Fall rot, nie grün.
- Ob es die Vorlage in einem echten Restaurant mit seiner Karte auch schafft: Geprüft wird mit der kleinen erfundenen Karte.

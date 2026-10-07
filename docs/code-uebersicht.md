# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-07
- **Git-Stand:** `f1a455c docs(os): close AP-019, answer Q35/Q36, add Q42-Q45, update roadmap, K5 notes, skill and code overview` (auf dem Zweig `feat/ap-020-delivery-zones`; AP-020 ist **noch nicht committet** — die ganze Lieferung-Scheibe liegt offen im Arbeitsbaum und wartet auf die Vorführung mit Sirat).
- **Neu seit dem letzten Stand:** AP-020 „Scheibe 4: Lieferung mit Zone, Mindestbestellwert und Öffnungszeit" ist **gebaut und geprüft; die Vorführung mit Sirat steht noch aus.** fluvo kann jetzt auch **Liefer-Bestellungen** annehmen: Zur Bestellung gehört eine Lieferadresse; aus Postleitzahl und Ortsteil bestimmt der Code das **Liefergebiet (die Zone)**, legt dessen **Liefergebühr** auf die Gesamtsumme und prüft den **Mindestbestellwert** (gegen den reinen Warenwert, ohne Gebühr) und die **Öffnungszeit**. Passt etwas nicht, kommt eine saubere Ablehnung zurück — die Bestellung entsteht gar nicht erst, nichts wird geschrieben. Dafür gibt es vier neue **Stammdaten-Tabellen** (Zonen, Zonen-Sätze aus PLZ/Ortsteil, Öffnungsfenster, Schließtage), die das Restaurant vorerst nur **liest**, die vierte Migration `0003`, zwei neue Adress-/Gebühr-Felder an der Bestellung und vier neue Ablehnungs-Antworten des Befehls. Die Lieferadresse liegt wie die anderen Personendaten getrennt in der eigenen Tabelle und taucht nie im Protokoll auf.

---

## 1. In einem Absatz

Auf das Fundament (AP-017) und die Speisekarte mit Preisrechnung (AP-018) kommt jetzt der **eine Eingang für Bestellungen**. fluvo kann eine **Speisekarte führen** (eine Karte je Restaurant, Kategorien, Artikel, Größen mit Preis; der Preis steht immer an der Größe, nie am Artikel), **Preise rechnen** (allein der Code in ganzen Cent: Positionssumme = Einzelpreis × Menge, Warenwert, enthaltene Steuer — nie ein Mensch oder die KI, Regel 5), eine Rechteprüfung Inhaber/Annahme machen und seit AP-019 **eine echte Bestellung annehmen**. Dafür gibt es den einen Kern-Befehl `createOrder`: Egal ob der Anruf von der Telefon-KI kommt oder jemand die Bestellung von Hand eintippt — es läuft immer durch dieselbe Tür (Regel 3). `createOrder` prüft die Eingabe, holt zu jedem gewählten Artikel Name, Preis und Steuersatz **aus der Karte und friert sie ein** (so bleibt der Bon richtig, auch wenn der Preis in der Karte später steigt), zieht eine fortlaufende Bestellnummer, speichert Bestellung und Positionen und schreibt genau ein Ereignis „Bestellung angelegt" ins Protokoll. Die Bestellung steht danach auf dem Status **„received"** (eingegangen). Name, Telefon und Notiz des Gastes liegen **getrennt** in einer eigenen Tabelle und tauchen nie im Protokoll auf. Ein doppelt gemeldeter Anruf (z. B. nach einem Netzwechsel) erzeugt dank des **Idempotenz-Schlüssels** trotzdem nur eine Bestellung. **Seit AP-020** kann `createOrder` zusätzlich eine **Lieferung** annehmen: Zu ihr gehört eine Lieferadresse; der Code bestimmt aus PLZ und Ortsteil die **Zone** (das Liefergebiet), legt deren **Liefergebühr** auf die Gesamtsumme, prüft den **Mindestbestellwert** gegen den reinen Warenwert und die **Öffnungszeit** des Restaurants — jeweils mit einer sauberen Ablehnung, wenn etwas nicht passt (keine/mehrdeutige Zone, unter Mindestwert, geschlossen, Zone unvollständig gepflegt). **Was der Code noch nicht kann:** Extras/Beilagen zu einer Position (AP-021), die Bestellung nach „received" weiterschieben (in die Küche, fertig, bezahlt), stornieren (AP-022), eine schon angelegte Bestellung ändern (AP-023) oder den Tagesabschluss machen (AP-024). Auch die **Vorbestellung** (Lieferung zu einer gewünschten späteren Zeit), die **Handannahme außerhalb jeder Zone** (mit von Hand gesetzter Gebühr), die **Pflege der Zonen und Öffnungszeiten durch den Inhaber** selbst, dazu Zahlung, Bon-Druck, der Telefon-Anschluss und die Löschung der Personendaten fehlen noch. Der Server (`apps/api`) antwortet weiterhin nur auf die Frage „Lebst du?" — „Ja."

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    API["apps/api — der Server (nur /health)"]
    CORE["packages/core — der Kern (Preisrechnung, Kartenpflege, createOrder)"]
    SCHEMAS["packages/schemas — Datenformen (Karte, Preise, Bestellung …)"]
    DB["packages/db — Datenbank-Zugang (withTenant, Event-Writer)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL mit PostGIS in Docker"]
    CRUISER["Modulgrenzen-Prüfung (dependency-cruiser)"]

    API -.->|"wird später benutzen"| CORE
    CORE -->|"NEU: darf benutzen (ADR 0020)"| DB
    CORE -->|"benutzt die Datenformen"| SCHEMAS
    DB -->|"benutzt die Datenformen"| SCHEMAS
    MODULES -.->|"darf nur benutzen"| CORE
    MODULES -.->|"darf nur benutzen"| SCHEMAS
    MODULES -.->|"darf nur benutzen"| DB
    DB -->|"einzige Tür: withTenant, als fluvo_app"| PG
    CRUISER -->|"überwacht Module, Schichtung core→db, kein direkter DB-Treiber"| DB
```

Gestrichelte Pfeile sind **geplante** Verbindungen. Neu gegenüber dem letzten Stand: `packages/core` darf jetzt `packages/db` benutzen (der Kern ruft die Datenbank, nie umgekehrt — ADR 0020), und die Bauaufsicht überwacht auch diese Richtung.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen**, an dem alle Bestellungen ankommen. `packages/core` ist die **Küchenleitung** — sie ist nicht mehr leer, sondern führt die Speisekarte, rechnet die Preise und **nimmt jetzt Bestellungen an** (`createOrder`). `packages/schemas` ist das **Bestellformular** mit festen Feldern, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: Wer welchen Schrank öffnen darf, ist streng geregelt — und es gibt genau **eine** Tür, durch die jeder muss (`withTenant`), an der die Wache fragt: „Für welches Restaurant kommst du?" Wichtig: Die Küchenleitung ruft die Lager-Tür, aber das Lager ruft nie die Küchenleitung. `packages/modules` sind später die **Stationen** (Telefon, Drucker, Kasse, Küche). Die Modulgrenzen-Prüfung ist die **Bauaufsicht**.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server

- *Wofür:* Der eine Server von fluvo. Hier kommen später alle Anfragen an (Telefon-KI, Tablet, Website) und werden an den Kern weitergereicht.
- *Was drin ist:*
  - `src/app.ts` — baut den Server und kennt genau einen Endpunkt (eine Adresse, die man aufrufen kann): `/health`, der mit „ok" antwortet. Das Protokoll (Logger) ist bewusst **aus**, bis es so eingestellt ist, dass keine Personendaten hineinrutschen.
  - `test/health.test.ts` — prüft, dass `/health` antwortet, ohne echtes Netz.
  - `package.json`, `tsconfig.json` — Name, benötigtes Werkzeug (Fastify, ein schlanker Server-Baukasten), Einstellungen der Typprüfung.
- *Stand:* `Platzhalter` (AP-014).
- *Regeln:* Regel 1 (ein Programm, ein Server — keine verteilten Einzeldienste). Regel 8 (keine Personendaten in Protokollen) ist schon vorbereitet: Der Logger bleibt aus, solange er nicht sicher eingestellt ist.

### `packages/core` — der Kern

- *Wofür:* Das Herz von fluvo. Hier wird entschieden, was gültig ist, was es kostet und wer was ändern darf. Mit AP-018 kam die Speisekarte und die Preisrechnung, mit AP-019 der eine Bestell-Eingang `createOrder`.
- *Was drin ist:*
  - `src/price.ts` — **die Preis- und Steuerrechnung**, reiner Rechencode ohne Datenbank. `priceLine` = Einzelpreis × Menge; `priceGoods` = Warenwert (Summe aller Positionen) plus die enthaltene Steuer; `includedTax` rechnet die im Preis enthaltene Steuer je Position aus — alles in ganzen Cent, kaufmännisch gerundet, ohne Komma-Zahlen. Die Steuer wird **je Position** gerundet und dann summiert (nicht erst auf die Gesamtsumme) — so passt der Bon zur Zeile. Steuersätze stehen an genau einer Stelle (19 % und 7 %). Vermerk im Code: ob brutto mit enthaltener Steuer oder netto gerechnet wird, bestätigt die Steuerberaterin noch (S1).
  - `src/variants.ts` — die Regel „jeder Artikel hat mindestens eine Größe": Hat ein Artikel keine ausdrücklichen Größen, aber einen Preis, bekommt er genau eine Standardgröße mit diesem Preis. Ohne jeden Preis entsteht gar keine Größe (und damit später kein Artikel).
  - `src/menu-edit-role.ts` — **die Rechteprüfung.** Entscheidet je Aktion, ob die Rolle sie darf: Der Inhaber (`owner`) darf alles; die Annahme (`annahme`) darf nur „momentan aus" schalten und archivieren, nicht anlegen, Preise/Steuer/Allergene ändern oder wiederherstellen. Reiner Code, kein Datenbankzugriff. Verbotenes gibt ein sauberes „nicht erlaubt" zurück, statt abzustürzen.
  - `src/menu-item-commands.ts` — **die Kartenpflege-Befehle**, die schreiben: Artikel anlegen, ändern (Preis/Steuer/Allergene), archivieren, wiederherstellen, „momentan aus" schalten und die Karte für die Bestellung lesen (ohne Archiviertes). Jeder Befehl prüft erst die Eingabe und die Rechte, sperrt dann die betroffene Zeile gegen gleichzeitige Klicks (siehe Abschnitt 4), ändert nur bei echter Änderung und schreibt dazu ein Ereignis ins Protokoll. Erwartbare Fälle („Preis fehlt", „nicht erlaubt", „nicht gefunden", „ungültige Eingabe") kommen als sauberes Ergebnis zurück, nicht als Absturz. Die Datenbank-Transaktion, die Uhr und der ID-Erzeuger werden von außen hereingereicht (gut testbar); die Tür `withTenant` ruft der Aufrufer.
  - `src/create-order.ts` — **der eine Eingang für Bestellungen** (`createOrder`), neu in AP-019. Siehe die Schritt-für-Schritt-Erklärung direkt unter dieser Liste.
  - `src/order-pricing.ts` — **das Einfrieren der Positionen**, reiner Rechencode. `freezeOrderLines` nimmt die geladenen Karten-Zeilen und bildet je Position den eingefrorenen Stand (Text, Variante, Einzelpreis, Steuersatz) plus Positionssumme und enthaltene Steuer (über `price.ts`), dazu Warenwert und Gesamtsumme der Bestellung. „Einfrieren" heißt: Diese Werte werden ab jetzt an der Bestellung gespeichert und hängen nicht mehr an der Karte — ändert der Inhaber morgen den Preis, bleibt der Bon von heute richtig. `exceedsOrderLimits` prüft die Obergrenzen (Einzelpreis höchstens 1 000 €, Summe höchstens 10 000 €). **Neu in AP-020:** `applyDeliveryFee` legt die **Liefergebühr** der Zone auf die Gesamtsumme — nur die Gesamtsumme wächst, der Warenwert bleibt. `meetsMinimumOrder` prüft den **Mindestbestellwert** gegen genau diesen Warenwert **ohne Gebühr** (exakt gleich reicht): Wer für 10,00 € Mindestwert bestellt, muss für 10,00 € Ware ordern — die 2,50 € Liefergebühr zählen nicht mit. Ohne Lieferung (Abholen/Mitnehmen) bleibt die Gesamtsumme wie bisher gleich dem Warenwert.
  - `src/zone-assignment.ts` — **die Zonen-Bestimmung** (`resolveDeliveryZone`), reiner Code ohne Datenbank, neu in AP-020. Sie findet zu einer Lieferadresse das Liefergebiet — **nicht** über eine Landkarte oder einen externen Dienst, sondern deterministisch über die vom Restaurant gepflegte Liste aus PLZ und Ortsteil. Verglichen wird in einer **vereinheitlichten Form** (PLZ ohne Leerzeichen, Ortsteil ohne Groß-/Kleinschreibung und ohne Umlaut-Schreibvarianten), gespeichert wird die Adresse trotzdem so, wie sie erfasst wurde. Die Regel heißt **„genauer gewinnt"**: Ein Satz, der genau den Ortsteil nennt, schlägt einen Satz, der nur die PLZ nennt. Bleiben auf der genauesten Ebene **zwei verschiedene Zonen** übrig, meldet die Funktion **„mehrdeutig"** — und der Kern macht daraus eine Ablehnung, statt zu raten (im Betrieb übergibt die Telefon-KI dann an einen Menschen). Gibt es gar keinen Treffer, heißt es „keine".
  - `src/opening-hours-rule.ts` — **die Öffnungs-Prüfung** (`isOpenAt`), reiner Code, neu in AP-020. Beantwortet „Hat das Restaurant zum Zeitpunkt X geöffnet?" in der Zeitzone des Restaurants; die Uhr wird von außen hereingereicht (so ist jeder Fall testbar). Ein Fenster gilt von der Öffnung (einschließlich) bis zur Schließung (ausschließlich). Reicht ein Fenster **über Mitternacht** (Schließung vor Öffnung, z. B. 18:00–02:00), gehört es zum **Beginntag** — eine Bestellung um 01:30 fällt also noch in das Fenster vom Vorabend. Datierte Ausnahmen haben Vorrang: ein **Ruhetag, Urlaub oder Feiertag** schließt den ganzen Tag (schlägt die Wochenregel), eine **Sonderzeit** ersetzt die Wochenregel durch ihre eigenen Zeiten. Das ist unabhängig von der Tagesgrenze des Geschäftstags — das sind zwei verschiedene Fragen.
  - `src/time-of-day.ts` — ein kleiner Helfer, der eine Uhrzeit „HH:MM" in Minuten seit Mitternacht umrechnet. In AP-020 aus `business-date.ts` herausgezogen, damit Tagesgrenze und Öffnungsfenster dieselbe, einzige Formatregel für Uhrzeiten benutzen.
  - `src/business-date.ts` — **der Geschäftstag** (`businessDateFor`), reiner Rechencode. Rechnet den Zeitpunkt der Bestellung in die Zeitzone des Restaurants um und bestimmt, zu welchem **Geschäftstag** sie zählt: Liegt die Ortszeit vor der Tagesgrenze (Standard 04:00 nachts), zählt sie noch zum Vortag. So landet die Bestellung um 02:00 Uhr nachts auf dem richtigen Tag — nämlich dem Abend davor, an dem das Restaurant noch offen hatte. Benutzt nur, was die Laufzeit für Zeitzonen schon kann, keine neue Abhängigkeit.
  - `src/contact-name-rule.ts` — **die Namenspflicht-Regel** (`requireContactName`), reiner Code. Entscheidet, ob ein Name verlangt wird: Lieferung und Abholung brauchen immer einen (sonst weiß keiner, zu wem die Bestellung gehört); beim Mitnehmen am Tresen ist er freiwillig — Pflicht nur, wenn das Restaurant das eingeschaltet hat. Verzweigt nur an Bestellart und Einstellung, nie am Kanal.
  - `src/index.ts` — die Sammelstelle, über die diese Funktionen unter `@fluvo/core` auffindbar sind.
  - `test/…` — die Sicherheitsnetze (siehe Abschnitt 6).

  **Was `createOrder` Schritt für Schritt tut** (alles in **einer** Transaktion, also ganz oder gar nicht): (1) **Eingabe prüfen** — passt die Anfrage nicht zur Vorlage (unbekanntes Feld, leere Liste, zu viele Positionen, Liefer-Bestellung), kommt sofort „ungültige Eingabe" zurück, nichts wird geschrieben. (2) **Doppelt?** — gibt es zum mitgeschickten Idempotenz-Schlüssel schon eine Bestellung, wird genau diese zurückgegeben (siehe „erster gewinnt" in Abschnitt 4). (3) **Namenspflicht** — fehlt bei Lieferung/Abholung (oder beim Mitnehmen mit eingeschalteter Pflicht) der Name, kommt „Name fehlt". (3b) **Nur bei Lieferung (AP-020):** die Zone über PLZ/Ortsteil bestimmen (keine/mehrdeutig → „außerhalb des Liefergebiets"), prüfen, ob die Zone überhaupt Gebühr und Mindestwert hinterlegt hat (sonst → „Lieferung nicht möglich"), und ob gerade geöffnet ist (sonst → „geschlossen"). (4) **Artikel laden** — für jede Position werden Artikel und gewählte Größe aus der Karte des Restaurants geholt; unbekannt, fremd oder archiviert → „gibt's nicht", „momentan aus" geschaltet → „momentan aus". (5) **Preise einfrieren**; bei Lieferung erst den **Mindestbestellwert** gegen den Warenwert prüfen (zu wenig → „unter Mindestbestellwert"), dann die **Liefergebühr** auf die Summe legen; danach die Obergrenzen prüfen; den Geschäftstag bestimmen. (6) **Bestellnummer ziehen** aus dem Zähler des Restaurants. (7) **Speichern** — Bestellung (bei Lieferung mit Zone und Gebühr), Positionen und (bei Lieferung immer, sonst nur falls Name/Telefon/Notiz da sind) die Personendaten-Zeile mit der Lieferadresse. (8) **Ereignis schreiben** — genau ein „Bestellung angelegt" ins Protokoll, ohne Personendaten und ohne Adresse. Ergebnis: Bestellnummer und Status „received". Erwartbare Fälle sind immer ein sauberes Ergebnis, kein Absturz; geworfen wird nur Unerwartetes.
- *Stand:* `in Arbeit`, der Teil dieser Scheibe `gebaut und geprüft, Vorführung steht aus` (AP-020). Preisrechnung, Kartenpflege, der Bestell-Eingang `createOrder` (jetzt auch für Lieferung), die Zonen- und Öffnungs-Prüfung sind da; die Zustandsmaschine kennt bisher nur den ersten Schritt — jede Bestellung steht auf „received" und kann noch nicht weitergeschoben werden (AP-022).
- *Regeln:* Regel 3 (**ein Eingang** — alle Kanäle rufen denselben Befehl `createOrder`, der Kern verzweigt nach der Bestellart Lieferung/Abholung/Mitnehmen, **nie nach dem Kanal**). Regel 5 (deterministischer Code statt KI) — Preise, Liefergebühr, Mindestbestellwert, Zone und „ist geöffnet?" rechnet reiner, nachprüfbarer Code, nie die KI. Regel 9 (eine Speisekarte, keine zweite Kopie der Wahrheit) — Preise werden beim Bestellen aus der Karte geholt und erst dann eingefroren. Regel 7 (Protokoll) — jede Bestellung schreibt ihr Ereignis. Regel 8 (keine Personendaten im Protokoll) — Name/Telefon/Notiz **und die Lieferadresse** bleiben außen vor. Regel 4 (Zustandsmaschine) ist erst angefangen: nur der Eintritt in „received".

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine, zentrale Beschreibung, wie ein Restaurant, ein Ereignis, ein Akteur aussehen muss. Jede Eingabe von außen wird daran geprüft. Werkzeug ist Zod (ein Prüfer, der Daten mit einer Vorlage vergleicht und alles Unpassende abweist). Grundsatz: eine Datenform wird genau **einmal** beschrieben, der passende Typ wird daraus abgeleitet — keine zweite, handgeschriebene Kopie.
- *Was drin ist:*
  - `src/tenant.ts` — die Form eines Restaurants: `id`, `name`, `timezone` (geprüft gegen die echte Zeitzonen-Liste, z. B. `Europe/Berlin`), `created_at`. Weitere Einstellungen kommen Scheibe für Scheibe dazu.
  - `src/order-event.ts` — die Form eines Ereignisses, das ins Protokoll geschrieben wird: Art (`order.created`, `consent.recorded` — die Liste wächst mit jeder Scheibe), optionaler Bestellbezug, Akteur, optionale Nutzlast (nur IDs und betriebliche Werte, **keine** Personendaten), optionaler Idempotenz-Schlüssel.
  - `src/actor.ts` — wer etwas ausgelöst hat, immer als **reine ID**, nie als Name: `user:<id>`, `device:<id>`, `voice` oder `system`. So landet kein Mitarbeitername im Protokoll.
  - `src/event-dispatch.ts` — der Verteil-Zustand eines Ereignisses (`pending` = noch nicht weitergeleitet, `dispatched` = weitergeleitet, dann mit Zeitpunkt). So gebaut, dass der unmögliche Fall „weitergeleitet, aber ohne Zeitpunkt" gar nicht erst entstehen kann.
  - `src/menu.ts` — **die Formen der Speisekarte:** Karte (`menu`), Kategorie (`menu_category`), Artikel (`menu_item`, **ohne** Preisfeld) und Größe/Variante (`menu_item_variant`, **mit** Preis in Cent). Der Artikel trägt Steuersatz, Allergene, „verfügbar" und einen Archiv-Zeitpunkt (leer = aktiv).
  - `src/money.ts` — Geld ist **immer** eine Ganzzahl in Cent (Typ `Cents`), nie eine Komma-Zahl; der Preis darf 0 sein (Gratis-Beilage), aber nie negativ.
  - `src/tax-rate.ts` — die erlaubten Steuersätze als feste Auswahl: `standard` (19 %) und `reduced` (7 %), kein freier Prozentwert.
  - `src/allergen.ts` — die **feste Liste der 14 Allergene** nach EU-Vorgabe (Gluten, Milch, Nüsse …), kein Freitext; ein Allergen darf je Artikel nicht doppelt vorkommen.
  - `src/user-role.ts` — die Rollen `owner` (Inhaber) und `annahme` (Annahme-Personal). Bewusst getrennt vom Akteur: Die Rolle steuert die Rechte, der Akteur steht im Protokoll.
  - `src/menu-commands.ts` — die Eingabe-Formen der Kartenpflege-Befehle (Anlegen, Ändern, Aktion, „momentan aus"). Sie weisen unbekannte Felder ab und fangen unsinnige Eingaben früh ab (z. B. „leere Änderung", „zwei Größen gleichen Namens", „Größen **und** Standardpreis zugleich"). Wichtiger Sicherheits-Vermerk im Code: Rolle und Akteur dürfen **nie** aus der Anfrage eines Clients kommen, sondern nur serverseitig aus der angemeldeten Sitzung — sonst könnte sich jemand selbst zum Inhaber erklären.
  - `src/order-status.ts` — **die Bestellstatus** als feste Auswahl (`received` = eingegangen, plus die vier Enden `delivered`, `handed_over`, `ended_unpaid`, `cancelled`). An **einer** Stelle wird abgeleitet, welche Status „offen" und welche „terminal" (endgültig) sind — so zählt ein später eingeschobener Zwischenstatus automatisch als offen. In dieser Scheibe ist nur „received" erreichbar.
  - `src/order-type.ts` — **die Bestellart** (`delivery` Lieferung, `pickup` Abholung, `takeaway` Mitnehmen) und der **Kanal** (`voice` Telefon-KI, `manual` von Hand). Der Kanal ist reine Information fürs Ereignis; die Logik verzweigt nie danach (Regel 3).
  - `src/order.ts` — **die Formen der Bestellung:** `Order` (die Bestellung ohne Personenbezug — Nummer, Art, Status, Geschäftstag, Kanal, Warenwert, Gesamtsumme), `OrderItem` (eine eingefrorene Position mit Text, Variante, Menge, Einzelpreis, Steuersatz, enthaltener Steuer, Zeilensumme) und `OrderCustomerDetails` (die Personendaten Name/Telefon/Notiz — getrennt). `OptionSnapshot` ist die Form eines Extras mit eingefrorenem Aufpreis; in dieser Scheibe bleibt die Liste leer (Extras kommen mit AP-021).
  - `src/create-order.ts` — **die Eingabe-Form von `createOrder`** und die möglichen Antworten. Lehnt unbekannte Felder ab, begrenzt auf höchstens 50 Positionen und Menge 1…99 je Position, und verlangt einen **personenfreien** Idempotenz-Schlüssel (nur Buchstaben, Ziffern und wenige Zeichen — ein Leerzeichen oder ein `+` wird abgelehnt, damit nie eine Rufnummer hineinrutscht). **Neu in AP-020:** Die Form ist jetzt eine **nach Bestellart verzweigte Vorlage** — bei `delivery` ist die Lieferadresse Pflicht, bei `pickup`/`takeaway` wird eine mitgeschickte Adresse strikt abgelehnt (keine herrenlose Adresse). Die möglichen Fehler-Antworten sind hier festgelegt: `invalid_input`, `not_found`, `item_unavailable`, `name_required` und die **vier neuen** für die Lieferung: `outside_delivery_area` (keine oder mehrdeutige Zone zur Adresse), `below_minimum_order` (Warenwert ohne Gebühr unter dem Mindestwert), `closed` (außerhalb der Öffnungszeit bzw. Ruhetag/Urlaub/Feiertag), `delivery_unavailable` (Zone ohne hinterlegte Gebühr oder Mindestwert).
  - `src/delivery-address.ts` — **die Form der Lieferadresse** als Eingabe von `createOrder`, neu in AP-020: Straße, Hausnummer und PLZ sind Pflicht, Ortsteil (für die Zone) und Etage sind freiwillig. Das PLZ-Format ist bewusst **nicht fest verdrahtet** (zunächst Deutschland, andere Länge je Land später). Es ist eine **Personendaten-Form** — sie landet nur in der Personendaten-Tabelle, nie im Protokoll.
  - `src/delivery-zone.ts` — **die Formen der Lieferzone:** die Zone selbst (`DeliveryZone` mit Lieferzeit, Liefergebühr, Mindestbestellwert — alle drei dürfen leer sein) und ein **Zonen-Satz** (`DeliveryZoneArea`: eine PLZ, dazu optional ein Ortsteil; leerer Ortsteil heißt „gilt für die ganze PLZ"). Geld ist wie überall Ganzzahl in Cent und nie negativ.
  - `src/opening-hours.ts` — **die Formen der Öffnungszeiten:** ein **Öffnungsfenster** (`OpeningHours`: Wochentag, Öffnung, Schließung — mehrere Zeilen je Tag erlaubt, etwa für die Mittagspause), die **Uhrzeit-Form** als einzige Formatregel für „HH:MM" und die **datierte Ausnahme** (`Closure`) als verzweigte Vorlage: Ruhetag/Urlaub/Feiertag schließen den ganzen Tag und tragen **keine** Zeiten, eine Sonderzeit **braucht** Öffnung und Schließung. So kann gar kein halber oder widersprüchlicher Satz entstehen. Festgelegt: Wochentag 0 = Sonntag … 6 = Samstag.
  - `src/index.ts` — die Sammelstelle, über die diese Formen unter `@fluvo/schemas` auffindbar sind.
- *Stand:* `in Arbeit` (AP-020). Die Formen aus AP-017, die Karten-/Preis-/Rollen-Formen (AP-018), die Bestell-Formen (AP-019) und die Liefer-Formen (Adresse, Zone, Öffnungszeiten — AP-020) sind `fertig`; weitere (Extras, Vorbestellung) kommen mit den nächsten Scheiben.
- *Regeln:* Regel 9 (eine Speisekarte, keine zweite Kopie — der Artikel hat kein eigenes Preisfeld), Regel 5 (Geld nur als Ganzzahl in Cent), Regel 8 (keine Personendaten — der Akteur ist nur eine ID, die Personendaten und die Lieferadresse sind eigene Formen) und Regel 4 (Status als feste Auswahl, „offen"/„terminal" an einer Stelle).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Der einzige Weg, wie fluvo mit der Datenbank spricht. Hier liegen die Tabellenbeschreibungen, die Migration, die eine Tür `withTenant` und der Schreiber fürs Ereignisprotokoll.
- *Was drin ist:*
  - `src/with-tenant.ts` — **die eine Tür.** `withTenant(restaurantId, …)` öffnet eine Transaktion (ein Arbeitsvorgang, der ganz oder gar nicht passiert), setzt darin fest, für welches Restaurant gearbeitet wird (`SET LOCAL app.tenant_id`), und lässt erst dann die eigentliche Arbeit zu. Am Ende des Vorgangs verfällt diese Festlegung automatisch — so wird keine Verbindung mit dem falschen Restaurant weitergereicht. Die Restaurant-ID wird vorher geprüft.
  - `src/pool.ts` — die Verbindungsverwaltung zur Datenbank. **Wird bewusst nicht nach außen gegeben**, damit niemand an `withTenant` vorbei zur Datenbank kommt. Liest die Zugangsdaten aus der Umgebung und prüft sie beim ersten Gebrauch; im echten Betrieb gibt es keinen Rückfall auf eine Standard-Datenbank — fehlt ein Wert, bricht der Start laut ab (ohne Geheimnisse in der Meldung).
  - `src/append-order-event.ts` — **der Schreiber fürs Protokoll.** Prüft die gesamte Eingabe, vergibt die lückenlose laufende Nummer (`seq`) je Bestellung und schreibt genau eine Zeile. Erkennt eine doppelte Aktion am Idempotenz-Schlüssel und gibt dann das bereits vorhandene Ereignis zurück, statt ein zweites zu schreiben (siehe Abschnitt 4).
  - `src/schema/` — die Tabellenbeschreibungen in Code: aus AP-017 `tenants.ts`, `order-events.ts`, `event-dispatch.ts`; aus AP-018 `menus.ts`, `menu-categories.ts`, `menu-items.ts`, `menu-item-variants.ts`; aus AP-019 die vier Bestell-Tabellen; **neu in AP-020** die vier Liefer-Stammdaten-Tabellen (siehe unten) — plus `index.ts` als Sammelstelle. In AP-020 hat `orders.ts` zwei nullbare Felder dazubekommen (`delivery_zone_id`, `delivery_fee_cents` — nur bei Lieferung gefüllt; der Verweis auf die Zone trägt das Restaurant mit) und `order-customer-details.ts` fünf nullbare Adressfelder (`delivery_street`, `delivery_house_number`, `delivery_postal_code`, `delivery_city_district`, `delivery_floor`). `tenants.ts` hat schon in AP-019 zwei Einstellungen bekommen: `require_name_takeaway` und `business_day_cutoff`.
  - **Die vier Bestell-Tabellen (AP-019):**
    - `orders.ts` — die **Bestellung** selbst, ohne Personenbezug: Nummer, Art, Status, Geschäftstag, Kanal, Warenwert und Gesamtsumme. Je Restaurant ist die Bestellnummer eindeutig, und ein Idempotenz-Schlüssel darf je Restaurant nur einmal vorkommen (so entsteht keine Dublette). Die Datenbank prüft selbst, dass Status/Art/Kanal nur erlaubte Werte haben und Beträge nie negativ sind.
    - `order-items.ts` — die **Positionen** einer Bestellung, jede mit **eingefrorenem** Text, Variante, Menge, Einzelpreis, Steuersatz, enthaltener Steuer und Zeilensumme. Eine Position verweist über das Restaurant **und** die Bestellung, kann also nie zur Bestellung eines fremden Restaurants zeigen.
    - `order-customer-details.ts` — die **Personendaten** (Name, Telefon, Notiz), bewusst in einer **eigenen** Tabelle. Warum getrennt: So kann man die Personendaten später nach Ablauf der Frist löschen, während die Bestellung und die Positionen als Beleg (fürs Finanzamt) erhalten bleiben. Und: Die Zeile entsteht nur, wenn wirklich eine Angabe da ist — wer am Tresen anonym mitnimmt, hinterlässt gar keine Personendaten, die man später löschen müsste.
    - `order-counters.ts` — der **Bestellnummern-Zähler**, eine Zeile je Restaurant mit der nächsten zu vergebenden Nummer. Warum ein eigener Zähler: fluvo will **fortlaufende Nummern je Restaurant** (1, 2, 3 …), nicht eine globale Nummer über alle Restaurants hinweg — sonst könnte ein Restaurant an der Nummer ablesen, wie viele Bestellungen die anderen haben. Beim Anlegen zieht `createOrder` die nächste Nummer und zählt den Zähler hoch; die Zeilensperre sorgt dafür, dass bei zwei gleichzeitigen Bestellungen nie zweimal dieselbe Nummer vergeben wird. (Deshalb darf `fluvo_app` hier als Einziges auch ändern — bei den drei anderen Bestell-Tabellen nur lesen und anfügen.)
  - **Die vier Liefer-Stammdaten-Tabellen (AP-020):** Das sind die **Grunddaten** eines Restaurants — wie der Lieferplan an der Pinnwand in der Küche. Sie werden später über eine Oberfläche gepflegt; `fluvo_app` darf sie im Betrieb **nur lesen** (SELECT, kein Anlegen/Ändern/Löschen), damit eine laufende Bestellung nie aus Versehen die Lieferregeln verstellt. Das Anlegen und Ändern kommt erst mit dem späteren Pflegebefehl.
    - `delivery-zones.ts` — die **Lieferzonen**: je Zone ein Name, eine Lieferzeit, eine Liefergebühr und ein Mindestbestellwert. Alle drei Werte dürfen leer bleiben; fehlt Gebühr oder Mindestwert, lehnt der Kern sauber mit „Lieferung nicht möglich" ab, statt mit einem Datenbankfehler abzustürzen.
    - `delivery-zone-areas.ts` — die **Zonen-Sätze**: jede Zeile ordnet eine PLZ (optional mit Ortsteil) einer Zone zu. Über diese Liste bestimmt der Code das Liefergebiet. Ein eindeutiger Index sorgt dafür, dass dieselbe PLZ/Ortsteil-Kombination je Restaurant höchstens einer Zone gehört — und zwar **vereinheitlicht**, damit „Mitte" und „mitte " als dasselbe gelten. Einen kleinen Rest an Schreibvarianten kann die Datenbank nicht abfangen; dort bleibt der Kern die letzte Instanz und meldet im Zweifel „mehrdeutig".
    - `opening-hours.ts` — die **Öffnungsfenster**: je Wochentag ein oder mehrere Fenster (Öffnung, Schließung). Mehrere Zeilen je Tag erlauben eine Mittagspause; schließt ein Fenster vor der Öffnung, reicht es über Mitternacht.
    - `closures.ts` — die **Schließtage und Sonderzeiten**: datierte Ausnahmen von der Wochenregel (Ruhetag, Urlaub, Feiertag, Sonderzeit). Die Datenbank prüft selbst, dass ein Zeitraum nie vor seinem Beginn endet und dass eine Sonderzeit beide Zeiten trägt, die Ganztags-Schließungen dagegen keine.
  - `migrations/0000_narrow_wolfsbane.sql` — der erste Bauschritt (die drei AP-017-Tabellen), **unverändert**.
  - `migrations/0001_old_kulan_gath.sql` — der zweite Bauschritt (die vier Karten-Tabellen mit Zeilen-Sicherheit, Rechten und zusammengesetzten Verweisen), **unverändert**.
  - `migrations/0002_lovely_quentin_quire.sql` — **der dritte Bauschritt**: legt die vier Bestell-Tabellen an, ergänzt die zwei neuen `tenants`-Einstellungen und setzt **von Hand** — in derselben Datei — die Zeilen-Sicherheit, die Zugriffsregeln und die genauen Rechte. `fluvo_app` darf auf `orders`/`order_items`/`order_customer_details` nur lesen und anfügen (Belege werden nie geändert oder gelöscht), auf `order_counters` zusätzlich ändern. Die Verweise tragen das Restaurant mit (zusammengesetzte Fremdschlüssel). Ein Kommentar erklärt zwei ehrliche Sonderfälle: die reinen `tenant_id`-Verweise sind wie in 0001 als `NOT VALID` angelegt (die Zeilen-Sicherheit auf `tenants` blockiert sonst den Prüfscan; bei jedem Schreiben greifen sie trotzdem) — und der eigentlich geplante Verweis vom Protokoll auf die Bestellung (`order_events → orders`) wird **noch nicht** angelegt, weil bestehende AP-017-Tests Ereignisse mit erfundenen Bestell-IDs schreiben; das wird mit AP-022/023 nachgeholt.
  - `migrations/0003_classy_argent.sql` — **der vierte Bauschritt** (AP-020): legt die vier Liefer-Stammdaten-Tabellen an, ergänzt die zwei Gebühr-/Zonen-Felder an `orders` und die fünf Adressfelder an `order_customer_details`, und setzt **von Hand** — in derselben Datei — Zeilen-Sicherheit (`ENABLE` + `FORCE`), Policy und Rechte: `fluvo_app` darf auf den vier neuen Tabellen **nur lesen** (SELECT). Dazu die Prüfregeln der Datenbank (Wochentag 0–6, Beträge ≥ 0, erlaubte Ausnahme-Arten, Zeitraum endet nicht vor Beginn, Sonderzeit-Kopplung) und der vereinheitlichte eindeutige Index auf den Zonen-Sätzen. Die Verweise auf das Restaurant sind wie in 0001/0002 als `NOT VALID` angelegt (die Zeilen-Sicherheit auf `tenants` blockiert sonst den Prüfscan; beim Schreiben greifen sie trotzdem).
  - `migrations/meta/` — das Verzeichnis, in dem drizzle-kit die Momentaufnahmen der Datenbankstruktur führt (jetzt vier: `0000`, `0001`, `0002`, `0003`).
  - `demo/ap017.ts`, `demo/ap018.ts`, `demo/ap019.ts`, `demo/ap020.ts` (plus kleine Hilfsdateien zum Ausführen von TypeScript) — die Vorführungen, siehe Abschnitt 5.
  - `src/index.ts` — gibt nach außen **nur** `withTenant`, den Schreiber, die Fehler-Hilfe `pgError` (damit der Kern eine Datenbank-Kollision erkennen kann, ohne den Treiber zu kennen) und den `sql`-Baustein frei (damit die Kern-Befehle Abfragen bauen können, ohne selbst am Treiber zu hängen), sonst nichts.
  - `test/helpers/migrate.ts` — spielt die Migrationen über das **Migrationsprotokoll** von drizzle-kit ein (die Tabelle `__drizzle_migrations` merkt sich, welche Bauschritte schon gelaufen sind), damit Tests und Vorführung die Datenbank genau so aufbauen wie der echte Betrieb. `test/helpers/seed-order.ts` legt für Tests erfundene Bestellungen an; neu in AP-020 `test/helpers/seed-delivery.ts`, das für Tests Zonen, Zonen-Sätze, Öffnungszeiten und Schließtage anlegt (als Eigentümer-Rolle, weil `fluvo_app` diese Stammdaten nur lesen darf).
  - `test/…`, `demo/…`, `__fixtures__/` — die Sicherheitsnetze und Testbausteine (siehe Abschnitt 6).
  - `drizzle.config.ts` — Einstellungen für drizzle-kit (das Werkzeug, das Migrationen erzeugt). Es arbeitet mit der Eigentümer-Rolle, nie mit der Laufzeitrolle.
- *Stand:* `in Arbeit`, der Teil dieser Scheibe `gebaut und geprüft, Vorführung steht aus` (AP-020). Karten-, Bestell- und jetzt die vier Liefer-Stammdaten-Tabellen, ihre Zeilen-Sicherheit und Rechte, der Nummernzähler und das Migrationsprotokoll sind da; weitere Bestell-Felder (Extras) und die Pflege der Stammdaten folgen.
- *Regeln:* Regel 6 (Mandantentrennung doppelt — `withTenant` **und** Zeilen-Sicherheit, jetzt auch auf den vier Liefer-Stammdaten-Tabellen), Regel 7 (Belegdaten nur anfügen — `orders`/`order_items`/`order_customer_details` kennen für `fluvo_app` kein Löschen und kein Ändern), Regel 10 (Anbieter hinter Adaptern — der Datenbank-Treiber bleibt im DB-Paket eingesperrt).

### `packages/modules` — die Fachmodule

- *Wofür:* Hier entstehen später die einzelnen Stationen: `voice` (Telefon-KI), `printing` (Bon-Druck), `fiscal` (Kasse/TSE), `kitchen` und andere. Noch gibt es **kein einziges** Modul.
- *Was drin ist:*
  - `README.md` — die Grenzregel in Worten.
  - `__fixtures__/alpha`, `bravo`, `charlie`, `delta` — **absichtlich falsche und richtige Beispiele**, kein echter Code, für den Grenzprüfungs-Test.
  - `test/module-boundary.test.ts` — lässt die Bauaufsicht über diese Beispiele laufen.
- *Stand:* `Platzhalter` (AP-014), die Grenzprüfung selbst ist `fertig`.
- *Regeln:* Regel 2 (Modulgrenze) — hier wird sie bewiesen.

---

## 4. Die Werkzeuge drumherum

**Die lokale Datenbank (`docker-compose.yml`, `docker/postgres/init/20-fluvo-roles.sh`).** Eine PostgreSQL-Datenbank mit PostGIS (Erweiterung für Landkarten-Daten) läuft in Docker, einem abgeschlossenen Kasten auf deinem Rechner. Hinweis: Das Liefergebiet in AP-020 wird über PLZ und Ortsteil bestimmt, **nicht** über Landkarten-Geometrie — PostGIS ist vorbereitet, aber noch nicht in Gebrauch. Beim ersten Start legt das Einrichtungs-Skript zwei Benutzer (Rollen) an:

- **`fluvo_migrator` — der Bauleiter.** Ihm gehören Datenbank und Tabellen, er darf sie anlegen und umbauen. Kein Superuser, darf die Zeilen-Sicherheit nicht umgehen.
- **`fluvo_app` — das Personal im laufenden Betrieb.** Mit dieser Rolle arbeitet fluvo jeden Tag. Sie besitzt nichts, darf nichts umbauen und **kann die Zeilen-Sicherheit nicht umgehen.**

*Die doppelte Trennwand — wie sie wirkt:* Jede Zeile in jeder Tabelle gehört genau einem Restaurant (Spalte `tenant_id`). Die erste Wand ist die eine Tür `withTenant`: Keine Abfrage kommt ohne sie zur Datenbank, und sie legt für jeden Vorgang fest, für welches Restaurant gearbeitet wird. Die zweite Wand ist die Zeilen-Sicherheit (Row-Level-Security) **in der Datenbank selbst**: Sie zeigt nur Zeilen, deren `tenant_id` zum festgelegten Restaurant passt — auch wenn der Code darüber einen Fehler machen würde. Weil fluvo im Betrieb mit `fluvo_app` arbeitet (nicht als Eigentümer) und die Regel mit `FORCE` sogar für den Eigentümer gilt, greift diese Sperre **immer**. Zusätzlich ist sie ohne `missing_ok` gebaut: Ist kein Restaurant festgelegt, schlägt die Abfrage laut fehl, statt heimlich alles oder nichts zu liefern. Das ist Regel 6: Mandantentrennung doppelt — ein Programmierfehler allein reicht nicht, um Restaurant A die Daten von Restaurant B zu zeigen.

*Warum das Protokoll unveränderlich ist:* Die Tabelle `order_events` ist das Bestellbuch und zugleich der GoBD-Nachweis (die gesetzlich geforderte, lückenlose Aufzeichnung fürs Finanzamt). Deshalb hat die Laufzeitrolle `fluvo_app` auf diese Tabelle **nur** das Recht zu lesen und anzufügen — nicht zu ändern und nicht zu löschen. Ein Versuch, eine Zeile zu ändern oder zu entfernen, wird von der Datenbank abgelehnt. So bleibt jedes einmal geschriebene Ereignis für immer stehen (Regel 7). Der Verteil-Zustand (welches Ereignis wurde schon weitergeleitet) steht bewusst in einer **eigenen** Tabelle `event_dispatch`, die geändert werden darf — damit das Protokoll selbst unangetastet bleibt.

*Die laufende Nummer (`seq`) und der Idempotenz-Schlüssel:* Alle Ereignisse zu einer Bestellung bekommen eine lückenlose laufende Nummer 1, 2, 3 … — wie die Seitenzahlen in einem Heft. Fehlte eine Nummer, wäre unklar, ob ein Ereignis verloren ging; die Lückenlosigkeit ist Teil der Beweiskette. Weil mehrere Ereignisse gleichzeitig eintreffen können, wird die Vergabe je Bestellung kurz serialisiert (eine Art Einbahnschranke), damit nie zwei dieselbe Nummer ziehen. Der **Idempotenz-Schlüssel** macht eine doppelt ausgelöste Aktion wirkungslos: Schickt etwa ein Anbieter dieselbe Meldung zweimal (z. B. weil die Leitung hakte), erkennt der Schreiber am Schlüssel „das gab es schon" und gibt das bereits vorhandene Ereignis zurück, statt ein zweites zu schreiben — kein Fehler, keine Dublette, keine verbrauchte Nummer. Wird derselbe Schlüssel dagegen für ein **anderes** Ereignis wiederverwendet, ist das ein Programmierfehler und bricht laut ab.

*Die Sperre bei gleichzeitigen Klicks und das Zeitlimit:* Zwei Leute (oder zwei Geräte) könnten denselben Artikel im selben Moment ändern — etwa beide den Preis. Damit dabei keine falschen oder doppelten Protokoll-Einträge entstehen, sperrt jeder ändernde Befehl die betroffene Artikelzeile zu Beginn kurz („select … for update", wie ein Riegel). Der zweite Zugriff wartet, bis der erste fertig ist, und sieht dann den schon geänderten Stand — eine doppelte Aktion läuft dann wirkungslos ins Leere, statt ein zweites Mal zu schreiben. Damit so ein Riegel nie ewig blockiert, gibt es ein **Zeitlimit**: Wartet ein Vorgang länger als 5 Sekunden auf eine Sperre oder dauert eine Anweisung länger als 15 Sekunden, bricht er lieber kontrolliert ab, statt die Datenbank zu verstopfen.

*Idempotenz „erster gewinnt" bei der Bestellung:* Dasselbe Prinzip wie beim Protokoll-Schreiber, jetzt auf der ganzen Bestellung. Jeder `createOrder`-Aufruf bringt einen **Idempotenz-Schlüssel** mit (etwa die Anruf-ID). Kommt derselbe Anruf ein zweites Mal herein — weil die Leitung hakte oder die KI nach einem Netzwechsel neu meldet —, erkennt `createOrder` am Schlüssel „diese Bestellung gibt es schon" und gibt genau die erste zurück, statt eine zweite anzulegen. Im Alltag: Der Gast ruft einmal an, die Technik meldet den Anruf aus Versehen doppelt — in der Küche landet trotzdem nur **eine** Bestellung, mit derselben Nummer. Gesichert ist das doppelt: eine Vorab-Lesung fängt den Normalfall ab, und falls zwei Meldungen im selben Sekundenbruchteil durchrutschen, lässt die Datenbank nur die erste zu (der Schlüssel darf je Restaurant nur einmal vorkommen) und der zweite Versuch gibt dann die erste Bestellung zurück. „Erster gewinnt" heißt: Bei gleichem Schlüssel zählt immer die zuerst angelegte Bestellung; ein abweichender Inhalt der zweiten Meldung wird ignoriert.

*Die fortlaufende Bestellnummer:* Jede Bestellung bekommt eine Nummer, die je Restaurant hochzählt (1, 2, 3 …) — nicht über alle Restaurants hinweg, damit keiner aus seiner Nummer das Geschäftsvolumen der anderen ablesen kann. Gezogen wird sie aus dem Zähler des Restaurants (`order_counters`): `createOrder` sperrt die Zählerzeile kurz, nimmt die aktuelle Nummer und zählt hoch. So ziehen auch zwei gleichzeitige Bestellungen nie dieselbe Nummer. Wird eine Bestellung zurückgerollt (etwa wegen einer doppelten Meldung), kann eine Nummer ausfallen — das ist bewusst hingenommen; die lückenlose Beweiskette trägt nicht die Bestellnummer, sondern die laufende Nummer `seq` im Protokoll. (Ob die Bestellnummer fürs Finanzamt lückenlos sein muss, klärt noch die Steuerberaterin — S1/Q2.)

*Der Geschäftstag mit Tagesgrenze 04:00:* Ein Restaurant, das bis nach Mitternacht offen hat, rechnet die Bestellung von 01:30 Uhr noch zum **Abend davor** — so wie die Kasse am nächsten Morgen den „gestrigen" Tag abschließt. fluvo bildet das über den Geschäftstag ab: Bis zur Tagesgrenze (Standard 04:00 Uhr Ortszeit, je Restaurant einstellbar) zählt eine Bestellung noch zum Vortag, erst danach beginnt der neue Geschäftstag. Der Geschäftstag wird beim Anlegen fest an die Bestellung geschrieben, in der Zeitzone des Restaurants.

*Die Obergrenzen (99 / 50 / 1 000 € / 10 000 €):* Beim Anlegen prüft fluvo vier Grenzen — höchstens 99 Stück je Position, höchstens 50 Positionen je Bestellung, höchstens 1 000 € Einzelpreis und höchstens 10 000 € Gesamtsumme. Das ist kein Schutz gegen Betrug, sondern gegen **Tippfehler**: Vertippt sich die Annahme bei der Menge, oder versteht die KI eine Zahl falsch, soll nicht aus Versehen eine unsinnige Riesenbestellung entstehen. Wird eine Grenze überschritten, kommt „ungültige Eingabe" zurück und nichts wird gespeichert.

*Die Zonen-Zuordnung „genauer gewinnt":* fluvo bestimmt das Liefergebiet nicht auf einer Landkarte, sondern über die Liste aus PLZ und Ortsteil, die das Restaurant pflegt — wie ein Lieferplan an der Pinnwand. Gibt es für dieselbe PLZ einen Satz nur mit PLZ und einen genaueren mit Ortsteil, zählt der genauere. Bleiben auf der genauesten Ebene **zwei verschiedene Zonen** übrig, heißt es **„mehrdeutig"**: fluvo rät nicht, sondern lehnt die Adresse ab (im echten Betrieb übergibt die Telefon-KI dann an einen Menschen). Verglichen wird in einer vereinheitlichten Schreibweise, damit „Mitte", „mitte" und „Mitte " dasselbe treffen. So kommt nie heimlich eine falsche Gebühr auf den Bon.

*„Ist gerade geöffnet?":* Der Code rechnet in der Zeitzone des Restaurants, die Uhr wird von außen hereingereicht (im Test kann man so jede Tageszeit durchspielen). Ein Fenster gilt von der Öffnung bis zur Schließung; reicht es über Mitternacht (z. B. 18:00–02:00), gehört die Bestellung um 01:30 noch zum **Vorabend**. Ein eingetragener **Ruhetag, Urlaub oder Feiertag** schließt den Tag ganz und schlägt die normale Wochenregel; eine **Sonderzeit** ersetzt die Wochenregel durch ihre eigenen Zeiten. Das ist eine andere Frage als die Tagesgrenze des Geschäftstags und wird getrennt gerechnet.

*Liefergebühr und Mindestbestellwert:* Die Gebühr der Zone kommt oben auf die Gesamtsumme — der Warenwert (die reine Ware) bleibt davon unberührt. Der Mindestbestellwert wird gegen genau diesen **Warenwert ohne Gebühr** geprüft, und exakt gleich reicht schon. Beispiel: Mindestwert 10,00 €, Ware für 7,95 €, Gebühr 2,50 € — zusammen wären es 10,45 €, aber die Gebühr zählt nicht mit, also wird abgelehnt. So kann ein Gast den Mindestwert nicht über die Liefergebühr „erreichen".

*Die Richtungsregel core → db (ADR 0020) und das Migrationsprotokoll:* Mit dem ersten Fachcode musste geklärt werden, wer wen benutzen darf. Entschieden: Der Kern (`core`) darf den Datenbank-Zugang (`db`) benutzen, aber **nie umgekehrt** — das Lager ruft nie die Küchenleitung. So bleibt die Geschäftslogik im Kern und die reinen Rechenfunktionen bleiben ohne Datenbank testbar. Das **Migrationsprotokoll** (die Tabelle `__drizzle_migrations`) ist das Bautagebuch der Datenbank: Es hält fest, welche Bauschritte (`0000`, `0001`, `0002`, `0003`) schon ausgeführt wurden, damit keiner doppelt läuft und Tests, Vorführung und echter Betrieb die Datenbank identisch aufbauen.

**Die Modulgrenzen-Prüfung (`.dependency-cruiser.cjs`, Befehl `pnpm depcruise`).** dependency-cruiser liest den Code und prüft, wer wen benutzt. Aus AP-017: kein Modul benutzt ein anderes Modul; ein Modul benutzt nur Kern, Datenformen, Datenbank-Zugang; und `no-direct-pg` verbietet, den rohen Datenbank-Treiber außerhalb von `packages/db` zu benutzen. **Neu in AP-018: drei Regeln, die die Schichtung sichern** — `core-allowed-deps` (der Kern darf nur Datenformen und Datenbank-Zugang benutzen), `db-allowed-deps` (der Datenbank-Zugang darf nur Datenformen benutzen, nie nach oben; die Vorführungs-Skripte unter `demo/` sind ausgenommen, weil sie wie eine App komponieren) und `no-circular` (keine Kreis-Abhängigkeiten). Ein absichtlich falsches Beispiel beweist, dass ein verbotener Import `db → core` auch wirklich auffällt.

*Warum das so wichtig ist:* Es gibt genau eine Tür zur Datenbank — `withTenant`. Würde irgendwo der rohe Treiber direkt angesprochen oder die Richtung umgekehrt, ginge man an dieser Tür und damit an der Mandantentrennung vorbei. Die Regeln sorgen dafür, dass die Maschine das bei jedem Lauf bemerkt, statt es dem genauen Hinsehen eines Menschen zu überlassen (Regel 10).

**Die Typprüfung (`tsconfig.base.json`, Befehl `pnpm typecheck`).** TypeScript prüft vor dem Ausführen, ob die Datenformen zusammenpassen. Strengste Stufe.

**Die Tests (`vitest.config.ts`, Befehle `pnpm test` und `pnpm test:db`).** Zwei Gruppen: schnelle Tests ohne Datenbank (`pnpm test`) und Tests gegen die echte Datenbank (`pnpm test:db`). Läuft die Datenbank nicht, schlagen die Datenbank-Tests **laut** fehl, statt sich still zu überspringen. Die Datenbank-Tests legen die Tabellen vorab als Bauleiter `fluvo_migrator` neu an und laufen dann als Laufzeitrolle `fluvo_app`.

**Die Formatierung (`.prettierrc`, Befehle `pnpm format` und `pnpm format:check`).** Prettier rückt den Code einheitlich ein.

**Der Werkzeugkasten an der Wurzel (`package.json`, `pnpm-workspace.yaml`).** pnpm verwaltet die Pakete und bündelt alle Befehle; die Datenbank startest du mit `pnpm db:up`. Die Zugangsdaten liegen in einer lokalen Datei, die nie ins Repo kommt; im Repo liegt nur eine Vorlage mit den Namen (`.env.example`).

Die Werkzeuge unter `tools/` (Cockpit, Konzept-Seiten) gehören zum Arbeitssystem rund um fluvo, nicht zum Produkt.

---

## 5. Die Vorführung

Es gibt vier Vorführungen. **Voraussetzung jeweils:** Docker Desktop läuft und die Datenbank ist gestartet (`pnpm db:up`). Alle Skripte arbeiten nur mit erfundenen Daten und prüfen vorher, dass sie auf einer lokalen Entwicklungs-/Test-Datenbank laufen, bevor sie die Tabellen neu anlegen.

**`pnpm demo:ap017`** (`packages/db/demo/ap017.ts`) zeigt, dass die Trennwände halten:

1. **Trennung:** Zwei Restaurants (A und B) bekommen je ein Ereignis. A sieht genau sein eigenes, nichts von B — und umgekehrt.
2. **Unveränderlichkeit:** Der Versuch, ein Ereignis zu ändern oder zu löschen, wird von der Datenbank abgelehnt.
3. **Lückenlose Nummer:** Drei Ereignisse derselben Bestellung bekommen die laufenden Nummern 1, 2, 3.

**`pnpm demo:ap018`** (`packages/db/demo/ap018.ts`) führt die Speisekarte und die Preisrechnung vor:

1. **Testkarte:** Für Restaurant A wird eine kleine Karte angelegt (Pizza in zwei Größen, Cola als Standardgröße).
2. **Rechnung „2× Pizza Margherita (klein)":** Zeile für Zeile in Cent **und** Euro, mit der enthaltenen Steuer — gerechnet allein vom Code.
3. **Preis ändern:** Nur der Inhaber darf das; die Änderung wird protokolliert.
4. **Unbekannte/fremde ID:** führt zu „nicht gefunden" statt zu einem stillen Scheinerfolg.
5. **Archivieren und Wiederherstellen:** „Entfernen" blendet den Artikel nur aus (die Daten bleiben); die Annahme darf **nicht** wiederherstellen, der Inhaber schon.
6. **Trennung:** Restaurant A sieht die Karte von B nicht.

**`pnpm demo:ap019`** (`packages/db/demo/ap019.ts`) führt die erste echte Bestellung vor:

1. **Testkarte:** Eine kleine Karte (Pizza in zwei Größen, dazu ein Tagesgericht auf „momentan aus").
2. **Abholbestellung über `createOrder`:** zeigt Bestellnummer, Status „received", die eingefrorene Position (Text, Preis, enthaltene Steuer) und das eine Ereignis — und prüft, dass im Ereignis **kein** Name, keine Telefonnummer und keine Notiz stehen.
3. **Zweiter Aufruf mit demselben Schlüssel:** liefert dieselbe Bestellung zurück; es bleibt bei genau einer Bestellung.
4. **Mitnehmen ohne Angaben:** bekommt eine fortlaufende Nummer, legt aber **keine** Personendaten-Zeile an.
5. **„Momentan aus":** die Bestellung eines ausgeschalteten Artikels wird als Antwort „item_unavailable" gemeldet, nicht als Absturz — nichts wird gespeichert.

**`pnpm demo:ap020`** (`packages/db/demo/ap020.ts`) führt die Lieferung mit Zone, Gebühr, Mindestwert und Öffnungszeit vor — die vier Fälle aus dem Arbeitspaket (alle Daten erfunden, Zone „Testviertel-Nord" mit PLZ 99901, 30 Min Lieferzeit, 2,50 € Gebühr, 10,00 € Mindestwert):

1. **Lieferung in der Zone (12:00 Uhr):** Bestellnummer und Status „received"; die Zone, die Lieferzeit und die Liefergebühr in der Gesamtsumme; die Adresse steht nur in der Personendaten-Zeile — und der Durchlauf prüft, dass im Ereignis **keine** Adresse und **keine** PLZ stehen (auch nicht als Teilstück).
2. **Adresse außerhalb jeder Zone:** Antwort „outside_delivery_area" — kein Absturz, nichts gespeichert.
3. **Unter dem Mindestbestellwert:** Ware für 7,95 €, Antwort „below_minimum_order" — und es wird vorgeführt, dass die 2,50 € Gebühr **nicht** mitzählen (7,95 + 2,50 wäre über 10,00, der Warenwert allein nicht).
4. **Vor der Öffnung (08:00 Uhr, Öffnung 11:00):** Antwort „closed".

---

## 6. Die Sicherheitsnetze

Die Testzahlen zu AP-020 stammen **laut AP-020** (Verifikation vom 2026-10-06, Phase 5) und wurden für diese Übersicht **nicht selbst** laufen gelassen (die Datenbank war nicht gestartet). Laut AP-020: insgesamt **444 Tests grün** — davon **238 schnelle** (ohne Datenbank) und **206 Datenbank-Tests**. Die Datenbank wird über die vier Migrationen `0000`–`0003` aufgebaut.

**Schnelle Tests (`pnpm test`) — 238 laut AP-020.** Neben den bisherigen Prüfungen (Paket-Auffindbarkeit, `/health`, Modulgrenze, die Datenformen aus AP-017, Preis-/Steuerrechnung und Kartenpflege aus AP-018, `createOrder`-Eingabe/Geschäftstag/Einfrieren aus AP-019) jetzt zusätzlich:

- **Eingabe-Vorlage von `createOrder`:** bei Lieferung ist die Adresse Pflicht, bei Abholen/Mitnehmen wird eine mitgeschickte Adresse strikt abgelehnt.
- **Zonen-Bestimmung:** genau eine Zone wird getroffen; „genauer gewinnt" (Ortsteil schlägt Nur-PLZ); kein Treffer → „keine"; zwei gleich genaue Zonen → „mehrdeutig"; die Vereinheitlichung (Schreibvarianten, Umlaute) wird geprüft.
- **Öffnungs-Prüfung:** zwei Fenster am Tag, Fenster über Mitternacht, Ruhetag, Sonderzeit, die Grenzen Öffnung/Schließung, 00:00 Uhr.
- **Gebühr und Mindestwert:** die Gebühr wächst nur die Gesamtsumme, der Mindestwert wird gegen den Warenwert ohne Gebühr geprüft (exakt gleich reicht).

**Datenbank-Tests (`pnpm test:db`) — 206 laut AP-020.** Alle verbinden sich als Laufzeitrolle `fluvo_app` und beweisen über die AP-017/018/019-Netze hinaus:

- **Lieferbestellung in der Zone** entsteht mit Zone, Gebühr in der Gesamtsumme und der Adresse nur in der Personendaten-Zeile.
- **Die vier Ablehnungen** kommen als saubere Antwort, nicht als Absturz: außerhalb der Zone, unter Mindestwert, geschlossen, Zone unvollständig gepflegt.
- **Gebühr zählt nicht mit** beim Mindestwert; der Grenzfall „exakt = Mindestwert" wird angenommen.
- **Kurz nach Mitternacht:** der Geschäftstag zählt zum Vortag, das Fenster über Mitternacht ist trotzdem offen.
- **Adresse nirgends im Ereignis** — auch nicht als Teilstück (Straße, PLZ).
- **Zwei-Restaurant-Trennung je neuer Tabelle** (lesend und schreibend): A ordnet nie eine Zone von B zu, und eine fremde Zonen-ID an einer Bestellung wird abgewiesen.
- **Rechte und Zeilen-Sicherheit** der vier Stammdaten-Tabellen (`ENABLE` + `FORCE`, nur SELECT — kein INSERT/UPDATE/DELETE); die Datenbank-CHECKs (Wochentag, Beträge, Ausnahme-Arten, Sonderzeit-Kopplung); das Migrationsprotokoll für `0003`.

**Abdeckung laut AP-020:** über alle Tests rund **89 % der Code-Zeilen** (82 % der Verzweigungen), `create-order.ts` 93 %, die Zonen- und die Öffnungs-Prüfung 100 % der Zeilen — ungedeckt sind nur Not-Abbrüche bei verletzten inneren Annahmen.

**Zusätzlich laut AP-020:** Typprüfung, Formatprüfung und Modulgrenzen-Prüfung grün; Sicherheitsprüfung der Abhängigkeiten ohne Befund (`pnpm audit --prod` 0); zwei unabhängige Prüfrunden mit mehreren Wächtern, am Ende ohne offenen Blocker (kein Datenleck, Adresse strikt Personendaten, Ereignis personenfrei).

**Von Sirat zur Akzeptanz benannte Abweichungen (AP-020, 2026-10-06):** der Steuersatz der Liefergebühr ist noch offen (Frage an die Steuerberaterin S1) — die Gebühr steht vorerst als reiner Betrag ohne Steueraufteilung; der eindeutige Index kann einen kleinen Rest an Schreibvarianten nicht abbilden, dort bleibt der Kern die letzte Instanz (im Zweifel „mehrdeutig" → Ablehnung, nie raten); eine Fehlpflege der Stammdaten (keine Öffnungszeiten, Zone ohne Gebühr) zeigt sich bis zum späteren Pflegebefehl nur als Ablehnung beim Kunden, nie still. Dazu die fortbestehenden Abweichungen: der Verweis vom Protokoll auf die Bestellung (`order_events → orders`) folgt mit AP-022/023; Zeitzone und Tagesgrenze werden erst beim künftigen Restaurant-Schreibbefehl geprüft; aus AP-017 kein Lint und noch keine verschlüsselte Verbindung (TLS) zur Datenbank — vor dem ersten echten Betrieb Pflicht. Offen bleibt die Bestätigung der Steuerberaterin (S1, brutto mit enthaltener Steuer) und ob die Bestellnummer fürs Finanzamt lückenlos sein muss (Q2).

---

## 7. Was als Nächstes dazukommt

**AP-021 (Scheibe 5: Extras/Beilagen)** ist die nächste Scheibe: Eine Position kann dann Zusätze mit Aufpreis tragen (z. B. extra Käse), die beim Anlegen genauso eingefroren werden wie der Grundpreis. Danach folgen das Weiterschieben der Bestellung in die Küche, fertig, bezahlt und der Storno (AP-022), die nachträgliche Änderung einer Bestellung (AP-023) und der Tagesabschluss (AP-024). Eigene spätere Aufgaben sind außerdem die **Pflege der Zonen und Öffnungszeiten durch den Inhaber** (mit Oberfläche), die **Vorbestellung** zu einer gewünschten Zeit und die **Handannahme außerhalb jeder Zone**. Offen bleiben die Fragen an die Steuerberaterin (Steuersatz der Liefergebühr S1, brutto/netto, lückenlose Bestellnummer Q2) und die Prüfung der Tagesgrenze gegen die Öffnungszeiten (erst beim Pflegebefehl). Wie immer: testgetrieben, mit Zwei-Restaurant-Test je neuer Tabelle, und Code nur auf Sirats Ansage.

---

## 8. Glossar

- **Abhängigkeit** — ein fremder Programmbaustein, den fluvo benutzt (z. B. Fastify, Zod).
- **Akteur (Actor)** — wer ein Ereignis ausgelöst hat, immer als reine ID (`user:…`, `device:…`, `voice`, `system`), nie als Name.
- **Allergen** — Zutat, die Unverträglichkeiten auslösen kann; fluvo führt die feste Liste der 14 gesetzlich vorgeschriebenen, kein Freitext.
- **Append-only** — nur Anfügen erlaubt: eine Tabelle, in die man schreiben, aber nichts ändern oder löschen kann.
- **Archivieren** — „entfernen" ohne löschen: der Artikel verschwindet aus der Karte, die Daten und die Historie bleiben.
- **Bestellart (order_type)** — `delivery` (Lieferung), `pickup` (Abholung), `takeaway` (Mitnehmen am Tresen); seit AP-020 alle drei. Der Kern verzweigt nach der Bestellart, nie nach dem Kanal.
- **Bestellnummern-Zähler (order_counters)** — eine Zeile je Restaurant mit der nächsten Bestellnummer; sorgt für fortlaufende Nummern je Restaurant.
- **Bestellung (orders)** — der Kern eines Auftrags ohne Personenbezug: Nummer, Art, Status, Geschäftstag, Kanal, Warenwert, Gesamtsumme.
- **Cent / Cents** — Geld wird in fluvo immer als Ganzzahl in Cent gerechnet, nie als Komma-Zahl.
- **Closure / Schließtag (closures)** — datierte Ausnahme von der Wochenregel: Ruhetag, Urlaub oder Feiertag (ganz zu) oder Sonderzeit (eigene Öffnungszeiten statt der Wochenregel).
- **createOrder** — der eine Kern-Befehl, über den jede Bestellung angelegt wird — egal über welchen Kanal (Regel 3).
- **Datenbank-Rolle** — ein Benutzer der Datenbank mit festgelegten Rechten.
- **dependency-cruiser** — Werkzeug, das prüft, welcher Code-Teil welchen anderen benutzt; bei fluvo die Bauaufsicht.
- **Docker** — Programm, das andere Programme (hier die Datenbank) in einem abgeschlossenen Kasten auf deinem Rechner laufen lässt.
- **drizzle-kit** — Werkzeug, das Migrationen erzeugt und ausführt.
- **Einfrieren (eingefrorene Preise)** — beim Anlegen einer Bestellung werden Text, Variante, Einzelpreis und Steuersatz aus der Karte übernommen und an der Position gespeichert; eine spätere Kartenänderung ändert die Bestellung nicht mehr.
- **Endpunkt** — eine Adresse am Server, die man aufrufen kann (z. B. `/health`).
- **Ereignis (order event)** — ein Eintrag im Protokoll: „das ist passiert", mit Art, Zeitpunkt, Akteur und laufender Nummer.
- **Event-Log / order_events** — das Bestellbuch, in das jedes Ereignis als neue Zeile geschrieben und nie verändert wird; zugleich der GoBD-Nachweis.
- **event_dispatch** — eigene Tabelle, die merkt, welches Ereignis schon weitergeleitet wurde; darf im Gegensatz zum Protokoll geändert werden.
- **Fastify** — schlanker Baukasten für den Server.
- **Fremdschlüssel** — ein Verweis einer Tabellenzeile auf eine Zeile einer anderen Tabelle; bei fluvo tragen diese Verweise das Restaurant mit, damit nichts über die Mandanten-Grenze zeigt.
- **Geschäftstag / Tagesgrenze (business_date / business_day_cutoff)** — der Tag, zu dem eine Bestellung zählt; bis zur Tagesgrenze (Standard 04:00 Ortszeit) zählt sie noch zum Vortag, so wie die Kasse den „gestrigen" Tag abschließt.
- **GoBD** — gesetzliche Vorgaben, wie geschäftliche Aufzeichnungen (z. B. Umsätze) lückenlos und unveränderbar aufbewahrt werden müssen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt ausgelöste Aktion erkannt und wirkungslos gemacht wird (kein zweiter Eintrag). Bei der Bestellung gilt „erster gewinnt": gleicher Schlüssel → dieselbe, zuerst angelegte Bestellung.
- **Kanal (channel)** — woher die Bestellung kam (`voice` Telefon-KI, `manual` von Hand); reine Information fürs Ereignis, die Logik verzweigt nie danach.
- **Kategorie** — eine Rubrik der Speisekarte (z. B. „Pizza", „Getränke"), unter der Artikel einsortiert sind.
- **Lieferadresse (delivery_*)** — Straße, Hausnummer, PLZ (Pflicht), Ortsteil und Etage (freiwillig) einer Lieferung; Personendaten, stehen nur in `order_customer_details`, nie im Protokoll.
- **Liefergebühr (delivery_fee_cents)** — der Betrag, den die Zone für die Lieferung berechnet; kommt oben auf die Gesamtsumme, zählt aber nicht zum Warenwert und nicht zum Mindestbestellwert.
- **Lieferzone / Zone (delivery_zones)** — ein Liefergebiet eines Restaurants mit Lieferzeit, Liefergebühr und Mindestbestellwert; bestimmt über die PLZ-/Ortsteil-Sätze.
- **Logger** — das Protokoll, das ein Programm im Betrieb mitschreibt.
- **Migration** — ein nummerierter Bauschritt, der die Struktur der Datenbank ändert.
- **Migrationsprotokoll (`__drizzle_migrations`)** — das Bautagebuch der Datenbank: merkt sich, welche Migrationen schon gelaufen sind, damit keine doppelt läuft.
- **Mindestbestellwert (min_order_cents)** — der niedrigste Warenwert, für den eine Zone liefert; geprüft gegen den Warenwert ohne Liefergebühr, exakt gleich reicht.
- **Modul** — eine Station von fluvo (Telefon, Druck, Kasse …), die nur über den Kern mit anderen spricht.
- **Monorepo** — ein einziges Code-Lager, in dem alle Pakete von fluvo zusammen liegen.
- **Obergrenzen** — Grenzen am Bestell-Eingang gegen Tippfehler: 99 Stück je Position, 50 Positionen, 1 000 € Einzelpreis, 10 000 € Gesamtsumme.
- **Öffnungsfenster / Öffnungszeit (opening_hours)** — ein Zeitfenster eines Wochentags (Öffnung bis Schließung); mehrere je Tag erlaubt. Reicht die Schließung vor die Öffnung, geht das Fenster über Mitternacht und gehört zum Beginntag.
- **Paket** — ein abgegrenzter Teil des Codes mit eigenem Namen (z. B. `@fluvo/core`).
- **Personendaten (order_customer_details)** — Name, Telefon, Notiz des Gastes, in einer eigenen Tabelle; entstehen nur bei echter Angabe, tauchen nie im Protokoll auf, können später getrennt gelöscht werden.
- **Platzhalter** — eine leere Hülle, die nur beweist, dass der Ort existiert.
- **Policy** — die Regel in der Datenbank, die festlegt, welche Zeilen ein Restaurant sehen darf (Teil der Zeilen-Sicherheit).
- **Position (order_items)** — eine Zeile einer Bestellung mit eingefrorenem Text, Variante, Menge, Einzelpreis, Steuersatz, enthaltener Steuer und Zeilensumme.
- **PostGIS** — Erweiterung der Datenbank für Landkarten-Daten; vorbereitet, aber noch nicht in Gebrauch (die Zone wird über PLZ/Ortsteil bestimmt, nicht über Geometrie).
- **PostgreSQL** — die Datenbank von fluvo.
- **Preisrechnung** — der reine Code, der aus Einzelpreis, Menge und Steuersatz in Cent die Positionssumme, den Warenwert und die enthaltene Steuer errechnet — nie ein Mensch oder die KI.
- **Prettier** — Werkzeug, das den Code einheitlich formatiert.
- **Rolle (owner / annahme)** — steuert die Rechte eines Bearbeiters: Inhaber darf alles, Annahme-Personal nur „momentan aus" und archivieren. Getrennt vom Akteur; eine echte Anmeldung gibt es noch nicht.
- **Revision / Fassung (revision)** — die Fassung der Positionen einer Bestellung (ab 1); spätere Änderungen schreiben eine neue Fassung, statt die alte zu überschreiben (kommt mit AP-023).
- **Row-Level-Security (RLS), Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile einem Restaurant zuordnet und nur diesem zeigt.
- **Schema** — zwei Bedeutungen: (1) ein Schrank in der Datenbank (`public`); (2) eine Datenform-Vorlage in `packages/schemas` (Zod).
- **seq (laufende Nummer)** — fortlaufende Nummer 1, 2, 3 … aller Ereignisse zu einer Bestellung, lückenlos als Teil der Beweiskette. Kartenänderungen haben keinen Bestellbezug und damit keine `seq`.
- **SET LOCAL / Tenant-Kontext** — die Festlegung „ich arbeite jetzt für dieses Restaurant", die nur für den aktuellen Vorgang gilt.
- **Speisekarte / Karte (menu)** — die eine Karte je Restaurant mit Kategorien, Artikeln und Größen.
- **Sonderzeit** — eine datierte Ausnahme, die die Wochen-Öffnungszeit durch eigene Öffnung und Schließung ersetzt (z. B. verkürzt an Silvester).
- **Sperre (`for update`)** — ein kurzer Riegel auf eine Zeile, damit bei gleichzeitigen Änderungen keine doppelten oder falschen Einträge entstehen.
- **Standardgröße / Variante (menu_item_variant)** — die Größe eines Artikels mit dem Preis; ein Artikel ohne ausdrückliche Größe bekommt genau eine Standardgröße.
- **Status (received, …)** — der Zustand einer Bestellung; in AP-019 ist nur `received` (eingegangen) erreichbar, die Enden (geliefert, übergeben, unbezahlt beendet, storniert) und die Zwischenschritte folgen.
- **Steuersatz (tax_rate)** — je Artikel `standard` (19 %) oder `reduced` (7 %); die enthaltene Steuer rechnet der Kern.
- **Superuser** — Datenbank-Benutzer mit allen Rechten; fluvo nutzt ihn nur bei der Ersteinrichtung.
- **Tenant** — ein Mandant, also ein Restaurant, das fluvo nutzt.
- **Transaktion** — ein Arbeitsvorgang in der Datenbank, der entweder ganz oder gar nicht passiert.
- **Typprüfung** — automatische Kontrolle vor dem Ausführen, ob die Datenformen zusammenpassen.
- **TypeScript** — die Programmiersprache von fluvo.
- **Vitest** — Werkzeug, das die Tests ausführt.
- **`withTenant`** — die eine Tür zur Datenbank: legt vor jeder Abfrage fest, für welches Restaurant gearbeitet wird.
- **Zeitlimit (lock_timeout / statement_timeout)** — Obergrenze, wie lange ein Vorgang auf eine Sperre (5 s) oder eine Anweisung (15 s) warten darf, bevor er kontrolliert abbricht.
- **Zod** — Werkzeug, das Daten mit einer festen Vorlage vergleicht und Unpassendes abweist.
- **Zonen-Satz (delivery_zone_areas)** — eine Zeile, die eine PLZ (optional mit Ortsteil) einer Lieferzone zuordnet; leerer Ortsteil heißt „gilt für die ganze PLZ".
- **Zonen-Zuordnung / „genauer gewinnt"** — die Regel, nach der die Adresse ihr Liefergebiet bekommt: ein Ortsteil-Treffer schlägt einen Nur-PLZ-Treffer; bleiben zwei gleich genaue Zonen, gilt „mehrdeutig" und die Bestellung wird abgelehnt (nie geraten).

---

## 9. Änderungsverlauf

| Datum | AP | Was sich im Code geändert hat |
|---|---|---|
| 2026-10-06 | AP-014 | Erste Fassung: Gerüst mit vier Pakethüllen, Modulgrenzen-Prüfung, lokaler Datenbank mit zwei Rollen und Prüfkette beschrieben (Code-Stand `de0477b`). |
| 2026-10-06 | AP-017 | Scheibe 1 gebaut und geprüft (uncommittet): erste Datenformen (Restaurant, Ereignis, Akteur, Verteil-Zustand) in `packages/schemas`; drei echte Tabellen (`tenants`, `order_events`, `event_dispatch`) mit Zeilen-Sicherheit, Policies und exakten Rechten in Migration `0000`; die eine Tür `withTenant` und der append-only Event-Writer mit lückenloser `seq` und Idempotenz in `packages/db`; neue Bauaufsicht-Regel `no-direct-pg`; Vorführung `pnpm demo:ap017`. Hinweis zum früher fehlenden `apps/api` entfällt (Ordner wiederhergestellt). |
| 2026-10-06 | AP-018 | Scheibe 2 gebaut und geprüft (uncommittet, Zweig `feat/ap-018-menu-pricing`, wartet auf Sirats Bestätigung): Speisekarte (`menu.ts`, `money.ts`, `tax-rate.ts`, `allergen.ts`, `user-role.ts`, `menu-commands.ts`) in `packages/schemas`; vier Karten-Tabellen (`menus`, `menu_categories`, `menu_items` ohne Preis, `menu_item_variants` mit Preis) mit Zeilen-Sicherheit, Rechten und zusammengesetzten Fremdschlüsseln in Migration `0001` plus Migrationsprotokoll; erster Fachcode im Kern (`price.ts`, `variants.ts`, `menu-edit-role.ts`, `menu-item-commands.ts`): Preis-/Steuerrechnung in Cent, Rechteprüfung Inhaber/Annahme, Kartenpflege-Befehle mit Zeilensperre und Zeitlimit, sieben neue `menu_item.*`-Ereignisarten; Richtungsregel core → db (ADR 0020) mit drei neuen Bauaufsicht-Regeln; Vorführung `pnpm demo:ap018`. (Inzwischen committet als `ce4620f`.) |
| 2026-10-06 | AP-019 | Scheibe 3 gebaut, geprüft und von Sirat abgenommen (committet, Zweig `feat/ap-019-create-order`, `8d714c6`): Bestell-Datenformen (`order-status.ts`, `order-type.ts`, `order.ts`, `create-order.ts`) in `packages/schemas`; vier Bestell-Tabellen (`orders`, `order_items`, `order_customer_details` getrennt, `order_counters`) mit Zeilen-Sicherheit, Rechten (nur SELECT/INSERT, Zähler zusätzlich UPDATE, nirgends DELETE), CHECKs und zusammengesetzten Fremdschlüsseln in Migration `0002`; zwei neue `tenants`-Einstellungen (`require_name_takeaway`, `business_day_cutoff`); der eine Bestell-Eingang `createOrder` (Abholung/Mitnehmen) plus reine Logik (`order-pricing.ts` Einfrieren + Obergrenzen, `business-date.ts` Geschäftstag, `contact-name-rule.ts` Namenspflicht); Idempotenz „erster gewinnt", fortlaufende Bestellnummer je Restaurant, genau ein `order.created` ohne Personendaten; `pgError` aus `@fluvo/db` exportiert; Vorführung `pnpm demo:ap019`. |
| 2026-10-07 | AP-020 | Scheibe 4 gebaut und geprüft (uncommittet, Zweig `feat/ap-020-delivery-zones`, wartet auf die Vorführung mit Sirat): Liefer-Datenformen (`delivery-address.ts`, `delivery-zone.ts`, `opening-hours.ts`) und `create-order.ts` als nach Bestellart verzweigte Vorlage mit vier neuen Ablehnungen in `packages/schemas`; vier Liefer-Stammdaten-Tabellen (`delivery_zones`, `delivery_zone_areas`, `opening_hours`, `closures`) mit Zeilen-Sicherheit, nur-SELECT-Rechten, CHECKs und vereinheitlichtem eindeutigem Index in Migration `0003`, dazu zwei Gebühr-/Zonen-Felder an `orders` und fünf Adressfelder an `order_customer_details`; der Lieferzweig in `createOrder` plus reine Logik (`zone-assignment.ts` „genauer gewinnt"/„mehrdeutig", `opening-hours-rule.ts` Öffnung über Mitternacht/Ruhetag/Sonderzeit, `time-of-day.ts` ausgezogen, `order-pricing.ts` Gebühr + Mindestwert ohne Gebühr); Lieferadresse strikt Personendaten (nie im Ereignis); Helfer `seed-delivery.ts`; Vorführung `pnpm demo:ap020`. |

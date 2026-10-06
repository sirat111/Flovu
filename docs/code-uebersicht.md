# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-06
- **Git-Stand:** `8d714c6 feat(core): add createOrder for pickup/takeaway with frozen prices and idempotency (AP-019)` (auf dem Zweig `feat/ap-019-create-order`; AP-018 und AP-019 sind gebaut, geprüft und committet — offen im Arbeitsbaum sind nur die Doku-Dateien dieses Stands).
- **Neu seit dem letzten Stand:** AP-019 „Scheibe 3: `createOrder` — Abholbestellung" ist gebaut, geprüft und von Sirat abgenommen. fluvo kann zum ersten Mal eine **echte Bestellung annehmen**: Aus Artikeln und Mengen der Speisekarte entsteht über **einen einzigen Kern-Befehl** `createOrder` eine Abholbestellung (zum Abholen nach Anruf oder zum Mitnehmen am Tresen). Die Preise werden beim Anlegen aus der Karte **eingefroren**, die Bestellung bekommt eine fortlaufende Nummer je Restaurant, genau ein Ereignis wird protokolliert, und Name/Telefon/Notiz des Gastes landen getrennt in einer eigenen Tabelle. Ein doppelt gemeldeter Anruf erzeugt trotzdem nur **eine** Bestellung. Dafür gibt es vier neue Tabellen (Bestellung, Positionen, Personendaten, Nummernzähler), die dritte Migration und zwei neue Restaurant-Einstellungen (Namenspflicht beim Mitnehmen, Tagesgrenze des Geschäftstags).

---

## 1. In einem Absatz

Auf das Fundament (AP-017) und die Speisekarte mit Preisrechnung (AP-018) kommt jetzt der **eine Eingang für Bestellungen**. fluvo kann eine **Speisekarte führen** (eine Karte je Restaurant, Kategorien, Artikel, Größen mit Preis; der Preis steht immer an der Größe, nie am Artikel), **Preise rechnen** (allein der Code in ganzen Cent: Positionssumme = Einzelpreis × Menge, Warenwert, enthaltene Steuer — nie ein Mensch oder die KI, Regel 5), eine Rechteprüfung Inhaber/Annahme machen und seit AP-019 **eine echte Bestellung annehmen**. Dafür gibt es den einen Kern-Befehl `createOrder`: Egal ob der Anruf von der Telefon-KI kommt oder jemand die Bestellung von Hand eintippt — es läuft immer durch dieselbe Tür (Regel 3). `createOrder` prüft die Eingabe, holt zu jedem gewählten Artikel Name, Preis und Steuersatz **aus der Karte und friert sie ein** (so bleibt der Bon richtig, auch wenn der Preis in der Karte später steigt), zieht eine fortlaufende Bestellnummer, speichert Bestellung und Positionen und schreibt genau ein Ereignis „Bestellung angelegt" ins Protokoll. Die Bestellung steht danach auf dem Status **„received"** (eingegangen). Name, Telefon und Notiz des Gastes liegen **getrennt** in einer eigenen Tabelle und tauchen nie im Protokoll auf. Ein doppelt gemeldeter Anruf (z. B. nach einem Netzwechsel) erzeugt dank des **Idempotenz-Schlüssels** trotzdem nur eine Bestellung. **Was der Code noch nicht kann:** eine Lieferung mit Adresse und Liefergebiet (AP-020), Extras/Beilagen zu einer Position (AP-021), die Bestellung nach „received" weiterschieben (in die Küche, fertig, bezahlt), stornieren (AP-022), eine schon angelegte Bestellung ändern (AP-023) oder den Tagesabschluss machen (AP-024). Auch Zahlung, Bon-Druck, der Telefon-Anschluss und die Löschung der Personendaten fehlen noch. Der Server (`apps/api`) antwortet weiterhin nur auf die Frage „Lebst du?" — „Ja."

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
  - `src/order-pricing.ts` — **das Einfrieren der Positionen**, reiner Rechencode. `freezeOrderLines` nimmt die geladenen Karten-Zeilen und bildet je Position den eingefrorenen Stand (Text, Variante, Einzelpreis, Steuersatz) plus Positionssumme und enthaltene Steuer (über `price.ts`), dazu Warenwert und Gesamtsumme der Bestellung. „Einfrieren" heißt: Diese Werte werden ab jetzt an der Bestellung gespeichert und hängen nicht mehr an der Karte — ändert der Inhaber morgen den Preis, bleibt der Bon von heute richtig. `exceedsOrderLimits` prüft die Obergrenzen (Einzelpreis höchstens 1 000 €, Summe höchstens 10 000 €). In dieser Scheibe gibt es keine Liefergebühr, darum ist die Gesamtsumme gleich dem Warenwert.
  - `src/business-date.ts` — **der Geschäftstag** (`businessDateFor`), reiner Rechencode. Rechnet den Zeitpunkt der Bestellung in die Zeitzone des Restaurants um und bestimmt, zu welchem **Geschäftstag** sie zählt: Liegt die Ortszeit vor der Tagesgrenze (Standard 04:00 nachts), zählt sie noch zum Vortag. So landet die Bestellung um 02:00 Uhr nachts auf dem richtigen Tag — nämlich dem Abend davor, an dem das Restaurant noch offen hatte. Benutzt nur, was die Laufzeit für Zeitzonen schon kann, keine neue Abhängigkeit.
  - `src/contact-name-rule.ts` — **die Namenspflicht-Regel** (`requireContactName`), reiner Code. Entscheidet, ob ein Name verlangt wird: Lieferung und Abholung brauchen immer einen (sonst weiß keiner, zu wem die Bestellung gehört); beim Mitnehmen am Tresen ist er freiwillig — Pflicht nur, wenn das Restaurant das eingeschaltet hat. Verzweigt nur an Bestellart und Einstellung, nie am Kanal.
  - `src/index.ts` — die Sammelstelle, über die diese Funktionen unter `@fluvo/core` auffindbar sind.
  - `test/…` — die Sicherheitsnetze (siehe Abschnitt 6).

  **Was `createOrder` Schritt für Schritt tut** (alles in **einer** Transaktion, also ganz oder gar nicht): (1) **Eingabe prüfen** — passt die Anfrage nicht zur Vorlage (unbekanntes Feld, leere Liste, zu viele Positionen, Liefer-Bestellung), kommt sofort „ungültige Eingabe" zurück, nichts wird geschrieben. (2) **Doppelt?** — gibt es zum mitgeschickten Idempotenz-Schlüssel schon eine Bestellung, wird genau diese zurückgegeben (siehe „erster gewinnt" in Abschnitt 4). (3) **Namenspflicht** — fehlt bei Lieferung/Abholung (oder beim Mitnehmen mit eingeschalteter Pflicht) der Name, kommt „Name fehlt". (4) **Artikel laden** — für jede Position werden Artikel und gewählte Größe aus der Karte des Restaurants geholt; unbekannt, fremd oder archiviert → „gibt's nicht", „momentan aus" geschaltet → „momentan aus". (5) **Preise einfrieren** und Obergrenzen prüfen; den Geschäftstag bestimmen. (6) **Bestellnummer ziehen** aus dem Zähler des Restaurants. (7) **Speichern** — Bestellung, Positionen und (nur falls Name/Telefon/Notiz da sind) die Personendaten-Zeile. (8) **Ereignis schreiben** — genau ein „Bestellung angelegt" ins Protokoll, ohne Personendaten. Ergebnis: Bestellnummer und Status „received". Erwartbare Fälle sind immer ein sauberes Ergebnis, kein Absturz; geworfen wird nur Unerwartetes.
- *Stand:* `in Arbeit`, der Teil dieser Scheibe `fertig (geprüft)` (AP-019). Preisrechnung, Kartenpflege und der Bestell-Eingang `createOrder` sind da; die Zustandsmaschine kennt bisher nur den ersten Schritt — jede Bestellung steht auf „received" und kann noch nicht weitergeschoben werden (AP-022).
- *Regeln:* Regel 3 (**ein Eingang** — alle Kanäle rufen denselben Befehl `createOrder`, der Kern verzweigt nie nach dem Kanal). Regel 5 (Preise rechnet Code, nie die KI) — Preisrechnung und Einfrieren sind reiner, nachprüfbarer Code. Regel 9 (eine Speisekarte, keine zweite Kopie der Wahrheit) — Preise werden beim Bestellen aus der Karte geholt und erst dann eingefroren. Regel 7 (Protokoll) — jede Bestellung schreibt ihr Ereignis. Regel 8 (keine Personendaten im Protokoll) — Name/Telefon/Notiz bleiben außen vor. Regel 4 (Zustandsmaschine) ist erst angefangen: nur der Eintritt in „received".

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
  - `src/create-order.ts` — **die Eingabe-Form von `createOrder`** und die möglichen Antworten. Lehnt unbekannte Felder ab, begrenzt auf höchstens 50 Positionen und Menge 1…99 je Position, und verlangt einen **personenfreien** Idempotenz-Schlüssel (nur Buchstaben, Ziffern und wenige Zeichen — ein Leerzeichen oder ein `+` wird abgelehnt, damit nie eine Rufnummer hineinrutscht). Die möglichen Fehler-Antworten sind hier festgelegt: `invalid_input`, `not_found`, `item_unavailable`, `name_required`.
  - `src/index.ts` — die Sammelstelle, über die diese Formen unter `@fluvo/schemas` auffindbar sind.
- *Stand:* `in Arbeit` (AP-019). Die Formen aus AP-017, die Karten-/Preis-/Rollen-Formen (AP-018) und die Bestell-Formen (AP-019) sind `fertig`; weitere (Lieferung mit Adresse und Zonen, Extras) kommen mit den nächsten Scheiben.
- *Regeln:* Regel 9 (eine Speisekarte, keine zweite Kopie — der Artikel hat kein eigenes Preisfeld), Regel 5 (Geld nur als Ganzzahl in Cent), Regel 8 (keine Personendaten — der Akteur ist nur eine ID, die Personendaten sind eine eigene Form) und Regel 4 (Status als feste Auswahl, „offen"/„terminal" an einer Stelle).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Der einzige Weg, wie fluvo mit der Datenbank spricht. Hier liegen die Tabellenbeschreibungen, die Migration, die eine Tür `withTenant` und der Schreiber fürs Ereignisprotokoll.
- *Was drin ist:*
  - `src/with-tenant.ts` — **die eine Tür.** `withTenant(restaurantId, …)` öffnet eine Transaktion (ein Arbeitsvorgang, der ganz oder gar nicht passiert), setzt darin fest, für welches Restaurant gearbeitet wird (`SET LOCAL app.tenant_id`), und lässt erst dann die eigentliche Arbeit zu. Am Ende des Vorgangs verfällt diese Festlegung automatisch — so wird keine Verbindung mit dem falschen Restaurant weitergereicht. Die Restaurant-ID wird vorher geprüft.
  - `src/pool.ts` — die Verbindungsverwaltung zur Datenbank. **Wird bewusst nicht nach außen gegeben**, damit niemand an `withTenant` vorbei zur Datenbank kommt. Liest die Zugangsdaten aus der Umgebung und prüft sie beim ersten Gebrauch; im echten Betrieb gibt es keinen Rückfall auf eine Standard-Datenbank — fehlt ein Wert, bricht der Start laut ab (ohne Geheimnisse in der Meldung).
  - `src/append-order-event.ts` — **der Schreiber fürs Protokoll.** Prüft die gesamte Eingabe, vergibt die lückenlose laufende Nummer (`seq`) je Bestellung und schreibt genau eine Zeile. Erkennt eine doppelte Aktion am Idempotenz-Schlüssel und gibt dann das bereits vorhandene Ereignis zurück, statt ein zweites zu schreiben (siehe Abschnitt 4).
  - `src/schema/` — die Tabellenbeschreibungen in Code: aus AP-017 `tenants.ts`, `order-events.ts`, `event-dispatch.ts`; aus AP-018 `menus.ts`, `menu-categories.ts`, `menu-items.ts`, `menu-item-variants.ts`; **neu in AP-019** die vier Bestell-Tabellen (siehe gleich) — plus `index.ts` als Sammelstelle. `tenants.ts` hat in AP-019 zwei Einstellungen dazubekommen: `require_name_takeaway` (Name beim Mitnehmen Pflicht? Standard aus) und `business_day_cutoff` (Tagesgrenze, Standard 04:00).
  - **Die vier Bestell-Tabellen (AP-019):**
    - `orders.ts` — die **Bestellung** selbst, ohne Personenbezug: Nummer, Art, Status, Geschäftstag, Kanal, Warenwert und Gesamtsumme. Je Restaurant ist die Bestellnummer eindeutig, und ein Idempotenz-Schlüssel darf je Restaurant nur einmal vorkommen (so entsteht keine Dublette). Die Datenbank prüft selbst, dass Status/Art/Kanal nur erlaubte Werte haben und Beträge nie negativ sind.
    - `order-items.ts` — die **Positionen** einer Bestellung, jede mit **eingefrorenem** Text, Variante, Menge, Einzelpreis, Steuersatz, enthaltener Steuer und Zeilensumme. Eine Position verweist über das Restaurant **und** die Bestellung, kann also nie zur Bestellung eines fremden Restaurants zeigen.
    - `order-customer-details.ts` — die **Personendaten** (Name, Telefon, Notiz), bewusst in einer **eigenen** Tabelle. Warum getrennt: So kann man die Personendaten später nach Ablauf der Frist löschen, während die Bestellung und die Positionen als Beleg (fürs Finanzamt) erhalten bleiben. Und: Die Zeile entsteht nur, wenn wirklich eine Angabe da ist — wer am Tresen anonym mitnimmt, hinterlässt gar keine Personendaten, die man später löschen müsste.
    - `order-counters.ts` — der **Bestellnummern-Zähler**, eine Zeile je Restaurant mit der nächsten zu vergebenden Nummer. Warum ein eigener Zähler: fluvo will **fortlaufende Nummern je Restaurant** (1, 2, 3 …), nicht eine globale Nummer über alle Restaurants hinweg — sonst könnte ein Restaurant an der Nummer ablesen, wie viele Bestellungen die anderen haben. Beim Anlegen zieht `createOrder` die nächste Nummer und zählt den Zähler hoch; die Zeilensperre sorgt dafür, dass bei zwei gleichzeitigen Bestellungen nie zweimal dieselbe Nummer vergeben wird. (Deshalb darf `fluvo_app` hier als Einziges auch ändern — bei den drei anderen Bestell-Tabellen nur lesen und anfügen.)
  - `migrations/0000_narrow_wolfsbane.sql` — der erste Bauschritt (die drei AP-017-Tabellen), **unverändert**.
  - `migrations/0001_old_kulan_gath.sql` — der zweite Bauschritt (die vier Karten-Tabellen mit Zeilen-Sicherheit, Rechten und zusammengesetzten Verweisen), **unverändert**.
  - `migrations/0002_lovely_quentin_quire.sql` — **der dritte Bauschritt**: legt die vier Bestell-Tabellen an, ergänzt die zwei neuen `tenants`-Einstellungen und setzt **von Hand** — in derselben Datei — die Zeilen-Sicherheit, die Zugriffsregeln und die genauen Rechte. `fluvo_app` darf auf `orders`/`order_items`/`order_customer_details` nur lesen und anfügen (Belege werden nie geändert oder gelöscht), auf `order_counters` zusätzlich ändern. Die Verweise tragen das Restaurant mit (zusammengesetzte Fremdschlüssel). Ein Kommentar erklärt zwei ehrliche Sonderfälle: die reinen `tenant_id`-Verweise sind wie in 0001 als `NOT VALID` angelegt (die Zeilen-Sicherheit auf `tenants` blockiert sonst den Prüfscan; bei jedem Schreiben greifen sie trotzdem) — und der eigentlich geplante Verweis vom Protokoll auf die Bestellung (`order_events → orders`) wird **noch nicht** angelegt, weil bestehende AP-017-Tests Ereignisse mit erfundenen Bestell-IDs schreiben; das wird mit AP-022/023 nachgeholt.
  - `migrations/meta/` — das Verzeichnis, in dem drizzle-kit die Momentaufnahmen der Datenbankstruktur führt (jetzt drei: `0000`, `0001`, `0002`).
  - `demo/ap017.ts`, `demo/ap018.ts`, `demo/ap019.ts` (plus kleine Hilfsdateien zum Ausführen von TypeScript) — die Vorführungen, siehe Abschnitt 5.
  - `src/index.ts` — gibt nach außen **nur** `withTenant`, den Schreiber, die Fehler-Hilfe `pgError` (damit der Kern eine Datenbank-Kollision erkennen kann, ohne den Treiber zu kennen) und den `sql`-Baustein frei (damit die Kern-Befehle Abfragen bauen können, ohne selbst am Treiber zu hängen), sonst nichts.
  - `test/helpers/migrate.ts` — spielt die Migrationen über das **Migrationsprotokoll** von drizzle-kit ein (die Tabelle `__drizzle_migrations` merkt sich, welche Bauschritte schon gelaufen sind), damit Tests und Vorführung die Datenbank genau so aufbauen wie der echte Betrieb. `test/helpers/seed-order.ts` ist ein neuer Baustein, der für Tests erfundene Bestellungen anlegt.
  - `test/…`, `demo/…`, `__fixtures__/` — die Sicherheitsnetze und Testbausteine (siehe Abschnitt 6).
  - `drizzle.config.ts` — Einstellungen für drizzle-kit (das Werkzeug, das Migrationen erzeugt). Es arbeitet mit der Eigentümer-Rolle, nie mit der Laufzeitrolle.
- *Stand:* `in Arbeit`, der Teil dieser Scheibe `fertig (geprüft)` (AP-019). Karten- und Bestell-Tabellen, ihre Zeilen-Sicherheit und Rechte, der Nummernzähler und das Migrationsprotokoll sind da; Lieferung (Adresse, Zonen) und weitere Bestell-Felder folgen.
- *Regeln:* Regel 6 (Mandantentrennung doppelt — `withTenant` **und** Zeilen-Sicherheit, jetzt auch auf den vier Bestell-Tabellen), Regel 7 (Belegdaten nur anfügen — `orders`/`order_items`/`order_customer_details` kennen für `fluvo_app` kein Löschen und kein Ändern), Regel 10 (Anbieter hinter Adaptern — der Datenbank-Treiber bleibt im DB-Paket eingesperrt).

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

**Die lokale Datenbank (`docker-compose.yml`, `docker/postgres/init/20-fluvo-roles.sh`).** Eine PostgreSQL-Datenbank mit PostGIS (Erweiterung für Landkarten-Daten, gebraucht für Liefergebiete) läuft in Docker, einem abgeschlossenen Kasten auf deinem Rechner. Beim ersten Start legt das Einrichtungs-Skript zwei Benutzer (Rollen) an:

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

*Die Richtungsregel core → db (ADR 0020) und das Migrationsprotokoll:* Mit dem ersten Fachcode musste geklärt werden, wer wen benutzen darf. Entschieden: Der Kern (`core`) darf den Datenbank-Zugang (`db`) benutzen, aber **nie umgekehrt** — das Lager ruft nie die Küchenleitung. So bleibt die Geschäftslogik im Kern und die reinen Rechenfunktionen bleiben ohne Datenbank testbar. Das **Migrationsprotokoll** (die Tabelle `__drizzle_migrations`) ist das Bautagebuch der Datenbank: Es hält fest, welche Bauschritte (`0000`, `0001`, `0002`) schon ausgeführt wurden, damit keiner doppelt läuft und Tests, Vorführung und echter Betrieb die Datenbank identisch aufbauen.

**Die Modulgrenzen-Prüfung (`.dependency-cruiser.cjs`, Befehl `pnpm depcruise`).** dependency-cruiser liest den Code und prüft, wer wen benutzt. Aus AP-017: kein Modul benutzt ein anderes Modul; ein Modul benutzt nur Kern, Datenformen, Datenbank-Zugang; und `no-direct-pg` verbietet, den rohen Datenbank-Treiber außerhalb von `packages/db` zu benutzen. **Neu in AP-018: drei Regeln, die die Schichtung sichern** — `core-allowed-deps` (der Kern darf nur Datenformen und Datenbank-Zugang benutzen), `db-allowed-deps` (der Datenbank-Zugang darf nur Datenformen benutzen, nie nach oben; die Vorführungs-Skripte unter `demo/` sind ausgenommen, weil sie wie eine App komponieren) und `no-circular` (keine Kreis-Abhängigkeiten). Ein absichtlich falsches Beispiel beweist, dass ein verbotener Import `db → core` auch wirklich auffällt.

*Warum das so wichtig ist:* Es gibt genau eine Tür zur Datenbank — `withTenant`. Würde irgendwo der rohe Treiber direkt angesprochen oder die Richtung umgekehrt, ginge man an dieser Tür und damit an der Mandantentrennung vorbei. Die Regeln sorgen dafür, dass die Maschine das bei jedem Lauf bemerkt, statt es dem genauen Hinsehen eines Menschen zu überlassen (Regel 10).

**Die Typprüfung (`tsconfig.base.json`, Befehl `pnpm typecheck`).** TypeScript prüft vor dem Ausführen, ob die Datenformen zusammenpassen. Strengste Stufe.

**Die Tests (`vitest.config.ts`, Befehle `pnpm test` und `pnpm test:db`).** Zwei Gruppen: schnelle Tests ohne Datenbank (`pnpm test`) und Tests gegen die echte Datenbank (`pnpm test:db`). Läuft die Datenbank nicht, schlagen die Datenbank-Tests **laut** fehl, statt sich still zu überspringen. Die Datenbank-Tests legen die Tabellen vorab als Bauleiter `fluvo_migrator` neu an und laufen dann als Laufzeitrolle `fluvo_app`.

**Die Formatierung (`.prettierrc`, Befehle `pnpm format` und `pnpm format:check`).** Prettier rückt den Code einheitlich ein.

**Der Werkzeugkasten an der Wurzel (`package.json`, `pnpm-workspace.yaml`).** pnpm verwaltet die Pakete und bündelt alle Befehle; die Datenbank startest du mit `pnpm db:up`. Die Zugangsdaten liegen in einer lokalen Datei, die nie ins Repo kommt; im Repo liegt nur eine Vorlage mit den Namen (`.env.example`).

Die Werkzeuge unter `tools/` (Cockpit, Konzept-Seiten) gehören zum Arbeitssystem rund um fluvo, nicht zum Produkt.

---

## 5. Die Vorführung

Es gibt drei Vorführungen. **Voraussetzung jeweils:** Docker Desktop läuft und die Datenbank ist gestartet (`pnpm db:up`). Alle Skripte arbeiten nur mit erfundenen Daten und prüfen vorher, dass sie auf einer lokalen Entwicklungs-/Test-Datenbank laufen, bevor sie die Tabellen neu anlegen.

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

---

## 6. Die Sicherheitsnetze

Die Testzahlen zu AP-019 stammen **laut AP-019** (Verifikation vom 2026-10-06, Phase 5) und wurden für diese Übersicht **nicht selbst** laufen gelassen (die Datenbank war nicht gestartet). Laut AP-019: insgesamt **331 Tests grün** — davon **175 schnelle** (ohne Datenbank) und **156 Datenbank-Tests**, 94 davon neu in dieser Scheibe. Die Datenbank wird über die drei Migrationen `0000`–`0002` aufgebaut.

**Schnelle Tests (`pnpm test`) — 175 laut AP-019.** Neben den bisherigen Prüfungen (Paket-Auffindbarkeit, `/health`, Modulgrenze, die Datenformen aus AP-017, Preis-/Steuerrechnung und Kartenpflege aus AP-018) jetzt zusätzlich:

- **Eingabe von `createOrder`:** unbekannte Felder, leere Positionsliste, die Obergrenzen (99 Stück, 50 Positionen), ein nicht personenfreier Idempotenz-Schlüssel werden abgewiesen.
- **Bestellstatus:** „offen" und „terminal" werden an genau einer Stelle abgeleitet (ein neuer Zwischenstatus zählt automatisch als offen).
- **Geschäftstag:** die Tagesgrenze und die Zeitzone werden geprüft (die Bestellung kurz vor 04:00 zählt zum Vortag).
- **Einfrieren und Obergrenzen:** Positionssumme und enthaltene Steuer je Position; Einzelpreis über 1 000 € bzw. Summe über 10 000 € werden erkannt.

**Datenbank-Tests (`pnpm test:db`) — 156 laut AP-019.** Alle verbinden sich als Laufzeitrolle `fluvo_app` und beweisen über die AP-017/018-Netze hinaus:

- **Abholbestellung** (nach Anruf und von Hand) entsteht mit eingefrorener Position und Status „received".
- **Mitnehmen ohne Namen** legt keine Personendaten-Zeile an; mit eingeschalteter Namenspflicht kommt „Name fehlt".
- **„Momentan aus" und „gibt's nicht"** (unbekannt, fremd, archiviert, Variante passt nicht zum Artikel) kommen als saubere Antwort, nicht als Absturz.
- **Idempotenz und Nebenläufigkeit:** gleicher Schlüssel → genau eine Bestellung; verschiedene Schlüssel → verschiedene Nummern.
- **Eingefrorener Preis:** eine spätere Kartenänderung verändert die schon angelegte Position nicht.
- **Protokoll:** genau ein `order.created` mit `seq`=1, ohne Name/Telefon/Notiz.
- **Zwei-Restaurant-Trennung je neuer Tabelle** (lesend und schreibend) **und über den Befehl**: A sieht und schreibt nie die Bestellungen von B.
- **Rechte und Zeilen-Sicherheit** der vier Bestell-Tabellen (`ENABLE` + `FORCE`, nur SELECT/INSERT, Zähler zusätzlich UPDATE, nirgends DELETE); die Datenbank-CHECKs (Status/Art/Kanal, Beträge ≥ 0, Revision/Position > 0); das Migrationsprotokoll.

**Abdeckung laut AP-019:** über alle Tests rund **89 % der Code-Zeilen** (83 % der Verzweigungen), `create-order.ts` 92 % — ungedeckt sind nur Not-Abbrüche bei verletzten inneren Annahmen.

**Zusätzlich laut AP-019:** Typprüfung, Formatprüfung und Modulgrenzen-Prüfung grün; Sicherheitsprüfung der Abhängigkeiten ohne Befund (`pnpm audit --prod` 0); zwei unabhängige Prüfrunden mit mehreren Wächtern, am Ende ohne offenen Blocker.

**Von Sirat akzeptierte Abweichungen (2026-10-06):** der Verweis vom Protokoll auf die Bestellung (`order_events → orders`) wird erst mit AP-022/023 angelegt; die Längenbegrenzung der Textfelder prüft bisher nur die Eingabe-Form (Zod), nicht die Datenbank selbst (wirksam, solange `createOrder` der einzige Schreibweg ist); Zeitzone und Tagesgrenze werden erst beim künftigen Restaurant-Schreibbefehl geprüft; das Ja/Nein-Feld „quittiert" (`acknowledged`) ist vorerst zweiwertig angelegt. Dazu die fortbestehenden Abweichungen aus AP-017: kein Lint; noch keine verschlüsselte Verbindung (TLS) zur Datenbank — vor dem ersten echten Betrieb Pflicht; der Lösch-Schutz der Vorführung erlaubt die lokale Datenbank. Offen bleibt die Bestätigung der Steuerberaterin (S1), ob brutto mit enthaltener Steuer die richtige Annahme ist und ob die Bestellnummer fürs Finanzamt lückenlos sein muss (Q2).

---

## 7. Was als Nächstes dazukommt

**AP-020 (Scheibe 4: Lieferung)** ist die nächste Scheibe. Dann kann `createOrder` auch Liefer-Bestellungen annehmen: mit Adresse, Liefergebiet (den schon vorbereiteten Landkarten-Daten PostGIS) und Liefergebühr; dazu kommen die Öffnungszeiten. Danach folgen Extras/Beilagen (AP-021), das Weiterschieben der Bestellung in die Küche, fertig, bezahlt und der Storno (AP-022), die nachträgliche Änderung einer Bestellung (AP-023) und der Tagesabschluss (AP-024). Offen bleiben die Fragen an die Steuerberaterin (brutto/netto S1, lückenlose Bestellnummer Q2) und die Validierung der Tagesgrenze gegen die Öffnungszeiten. Wie immer: testgetrieben, mit Zwei-Restaurant-Test je neuer Tabelle, und Code nur auf Sirats Ansage.

---

## 8. Glossar

- **Abhängigkeit** — ein fremder Programmbaustein, den fluvo benutzt (z. B. Fastify, Zod).
- **Akteur (Actor)** — wer ein Ereignis ausgelöst hat, immer als reine ID (`user:…`, `device:…`, `voice`, `system`), nie als Name.
- **Allergen** — Zutat, die Unverträglichkeiten auslösen kann; fluvo führt die feste Liste der 14 gesetzlich vorgeschriebenen, kein Freitext.
- **Append-only** — nur Anfügen erlaubt: eine Tabelle, in die man schreiben, aber nichts ändern oder löschen kann.
- **Archivieren** — „entfernen" ohne löschen: der Artikel verschwindet aus der Karte, die Daten und die Historie bleiben.
- **Bestellart (order_type)** — `delivery` (Lieferung), `pickup` (Abholung), `takeaway` (Mitnehmen am Tresen); in AP-019 nur Abholung und Mitnehmen.
- **Bestellnummern-Zähler (order_counters)** — eine Zeile je Restaurant mit der nächsten Bestellnummer; sorgt für fortlaufende Nummern je Restaurant.
- **Bestellung (orders)** — der Kern eines Auftrags ohne Personenbezug: Nummer, Art, Status, Geschäftstag, Kanal, Warenwert, Gesamtsumme.
- **Cent / Cents** — Geld wird in fluvo immer als Ganzzahl in Cent gerechnet, nie als Komma-Zahl.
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
- **Logger** — das Protokoll, das ein Programm im Betrieb mitschreibt.
- **Migration** — ein nummerierter Bauschritt, der die Struktur der Datenbank ändert.
- **Migrationsprotokoll (`__drizzle_migrations`)** — das Bautagebuch der Datenbank: merkt sich, welche Migrationen schon gelaufen sind, damit keine doppelt läuft.
- **Modul** — eine Station von fluvo (Telefon, Druck, Kasse …), die nur über den Kern mit anderen spricht.
- **Monorepo** — ein einziges Code-Lager, in dem alle Pakete von fluvo zusammen liegen.
- **Obergrenzen** — Grenzen am Bestell-Eingang gegen Tippfehler: 99 Stück je Position, 50 Positionen, 1 000 € Einzelpreis, 10 000 € Gesamtsumme.
- **Paket** — ein abgegrenzter Teil des Codes mit eigenem Namen (z. B. `@fluvo/core`).
- **Personendaten (order_customer_details)** — Name, Telefon, Notiz des Gastes, in einer eigenen Tabelle; entstehen nur bei echter Angabe, tauchen nie im Protokoll auf, können später getrennt gelöscht werden.
- **Platzhalter** — eine leere Hülle, die nur beweist, dass der Ort existiert.
- **Policy** — die Regel in der Datenbank, die festlegt, welche Zeilen ein Restaurant sehen darf (Teil der Zeilen-Sicherheit).
- **Position (order_items)** — eine Zeile einer Bestellung mit eingefrorenem Text, Variante, Menge, Einzelpreis, Steuersatz, enthaltener Steuer und Zeilensumme.
- **PostGIS** — Erweiterung der Datenbank für Landkarten-Daten, gebraucht für Liefergebiete.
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

---

## 9. Änderungsverlauf

| Datum | AP | Was sich im Code geändert hat |
|---|---|---|
| 2026-10-06 | AP-014 | Erste Fassung: Gerüst mit vier Pakethüllen, Modulgrenzen-Prüfung, lokaler Datenbank mit zwei Rollen und Prüfkette beschrieben (Code-Stand `de0477b`). |
| 2026-10-06 | AP-017 | Scheibe 1 gebaut und geprüft (uncommittet): erste Datenformen (Restaurant, Ereignis, Akteur, Verteil-Zustand) in `packages/schemas`; drei echte Tabellen (`tenants`, `order_events`, `event_dispatch`) mit Zeilen-Sicherheit, Policies und exakten Rechten in Migration `0000`; die eine Tür `withTenant` und der append-only Event-Writer mit lückenloser `seq` und Idempotenz in `packages/db`; neue Bauaufsicht-Regel `no-direct-pg`; Vorführung `pnpm demo:ap017`. Hinweis zum früher fehlenden `apps/api` entfällt (Ordner wiederhergestellt). |
| 2026-10-06 | AP-018 | Scheibe 2 gebaut und geprüft (uncommittet, Zweig `feat/ap-018-menu-pricing`, wartet auf Sirats Bestätigung): Speisekarte (`menu.ts`, `money.ts`, `tax-rate.ts`, `allergen.ts`, `user-role.ts`, `menu-commands.ts`) in `packages/schemas`; vier Karten-Tabellen (`menus`, `menu_categories`, `menu_items` ohne Preis, `menu_item_variants` mit Preis) mit Zeilen-Sicherheit, Rechten und zusammengesetzten Fremdschlüsseln in Migration `0001` plus Migrationsprotokoll; erster Fachcode im Kern (`price.ts`, `variants.ts`, `menu-edit-role.ts`, `menu-item-commands.ts`): Preis-/Steuerrechnung in Cent, Rechteprüfung Inhaber/Annahme, Kartenpflege-Befehle mit Zeilensperre und Zeitlimit, sieben neue `menu_item.*`-Ereignisarten; Richtungsregel core → db (ADR 0020) mit drei neuen Bauaufsicht-Regeln; Vorführung `pnpm demo:ap018`. (Inzwischen committet als `ce4620f`.) |
| 2026-10-06 | AP-019 | Scheibe 3 gebaut, geprüft und von Sirat abgenommen (committet, Zweig `feat/ap-019-create-order`, `8d714c6`): Bestell-Datenformen (`order-status.ts`, `order-type.ts`, `order.ts`, `create-order.ts`) in `packages/schemas`; vier Bestell-Tabellen (`orders`, `order_items`, `order_customer_details` getrennt, `order_counters`) mit Zeilen-Sicherheit, Rechten (nur SELECT/INSERT, Zähler zusätzlich UPDATE, nirgends DELETE), CHECKs und zusammengesetzten Fremdschlüsseln in Migration `0002`; zwei neue `tenants`-Einstellungen (`require_name_takeaway`, `business_day_cutoff`); der eine Bestell-Eingang `createOrder` (Abholung/Mitnehmen) plus reine Logik (`order-pricing.ts` Einfrieren + Obergrenzen, `business-date.ts` Geschäftstag, `contact-name-rule.ts` Namenspflicht); Idempotenz „erster gewinnt", fortlaufende Bestellnummer je Restaurant, genau ein `order.created` ohne Personendaten; `pgError` aus `@fluvo/db` exportiert; Vorführung `pnpm demo:ap019`. |

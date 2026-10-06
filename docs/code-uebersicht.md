# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-06
- **Git-Stand:** `bade248 docs(os): close AP-017, add slices AP-023/024, update roadmap, skills and handoff` (die hier beschriebenen Änderungen aus AP-018 liegen auf dem Zweig `feat/ap-018-menu-pricing`, sind gebaut und geprüft, aber noch **nicht committet** — sie warten auf Sirats Bestätigung der Vorführung).
- **Neu seit dem letzten Stand:** AP-018 „Scheibe 2: Speisekarte und Preisrechnung" ist gebaut und geprüft. Der Kern ist zum ersten Mal **kein Platzhalter mehr**: Es gibt eine echte Speisekarte (eine Karte je Restaurant, Kategorien, Artikel, Größen mit Preis), eine Preis- und Steuerrechnung, die allein der Code macht (nie die KI), eine Rechteprüfung (Inhaber darf mehr als die Annahme), und die Kartenpflege ist gegen gleichzeitige Klicks abgesichert. Neu ist auch die Richtungsregel: Der Kern darf jetzt das Datenbank-Paket benutzen, nie umgekehrt. Die zweite Migration und ein Migrationsprotokoll kommen dazu.

---

## 1. In einem Absatz

Auf das Fundament aus AP-017 kommt jetzt die erste echte Fachlogik. fluvo kann eine **Speisekarte führen** und **Preise rechnen**. Jedes Restaurant hat genau **eine** Karte; darin liegen Kategorien (z. B. „Pizza"), Artikel (z. B. „Pizza Margherita") und je Artikel eine oder mehrere **Größen** mit Preis. Der Preis steht immer an der Größe, nie am Artikel selbst — so gibt es keine zweite, widersprüchliche Preis-Wahrheit. Ein Artikel wird nie gelöscht, sondern **archiviert** („entfernt"), und kann „momentan aus" geschaltet werden, ohne aus der Karte zu verschwinden. Allergene sind eine **feste Liste** der 14 gesetzlich vorgeschriebenen, kein Freitext; je Artikel ein Steuersatz (19 % oder 7 %). Die **Preisrechnung** macht allein der Code in ganzen Cent: Positionssumme = Einzelpreis × Menge, Warenwert = Summe der Positionen, und die im Preis enthaltene Steuer je Position — nie rechnet ein Mensch oder die KI (Regel 5). Eine **Rechteprüfung** unterscheidet Inhaber (darf alles) und Annahme-Personal (darf nur „momentan aus" und archivieren) — eine echte Anmeldung gibt es aber noch nicht; die Rolle wird dem Kern nur mitgegeben. **Was der Code noch nicht kann:** eine Bestellung mit echten Artikeln annehmen, einen Status von „angenommen" zu „in der Küche" schieben, einen Bon drucken oder einen Anruf entgegennehmen. Der Server (`apps/api`) antwortet weiterhin nur auf die Frage „Lebst du?" — „Ja."

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    API["apps/api — der Server (nur /health)"]
    CORE["packages/core — der Kern (Preisrechnung, Kartenpflege)"]
    SCHEMAS["packages/schemas — Datenformen (Karte, Preise, Rollen …)"]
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

**Als Restaurant gedacht:** `apps/api` ist der **Tresen**, an dem alle Bestellungen ankommen. `packages/core` ist die **Küchenleitung** — sie ist nicht mehr leer, sondern führt jetzt die Speisekarte und rechnet die Preise. `packages/schemas` ist das **Bestellformular** mit festen Feldern, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: Wer welchen Schrank öffnen darf, ist streng geregelt — und es gibt genau **eine** Tür, durch die jeder muss (`withTenant`), an der die Wache fragt: „Für welches Restaurant kommst du?" Wichtig: Die Küchenleitung ruft die Lager-Tür, aber das Lager ruft nie die Küchenleitung. `packages/modules` sind später die **Stationen** (Telefon, Drucker, Kasse, Küche). Die Modulgrenzen-Prüfung ist die **Bauaufsicht**.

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

- *Wofür:* Das Herz von fluvo. Hier wird entschieden, was gültig ist, was es kostet und wer was ändern darf. Mit AP-018 trägt der Kern zum ersten Mal echte Fachlogik: die Preisrechnung und die Pflege der Speisekarte.
- *Was drin ist:*
  - `src/price.ts` — **die Preis- und Steuerrechnung**, reiner Rechencode ohne Datenbank. `priceLine` = Einzelpreis × Menge; `priceGoods` = Warenwert (Summe aller Positionen) plus die enthaltene Steuer; `includedTax` rechnet die im Preis enthaltene Steuer je Position aus — alles in ganzen Cent, kaufmännisch gerundet, ohne Komma-Zahlen. Die Steuer wird **je Position** gerundet und dann summiert (nicht erst auf die Gesamtsumme) — so passt der Bon zur Zeile. Steuersätze stehen an genau einer Stelle (19 % und 7 %). Vermerk im Code: ob brutto mit enthaltener Steuer oder netto gerechnet wird, bestätigt die Steuerberaterin noch (S1).
  - `src/variants.ts` — die Regel „jeder Artikel hat mindestens eine Größe": Hat ein Artikel keine ausdrücklichen Größen, aber einen Preis, bekommt er genau eine Standardgröße mit diesem Preis. Ohne jeden Preis entsteht gar keine Größe (und damit später kein Artikel).
  - `src/menu-edit-role.ts` — **die Rechteprüfung.** Entscheidet je Aktion, ob die Rolle sie darf: Der Inhaber (`owner`) darf alles; die Annahme (`annahme`) darf nur „momentan aus" schalten und archivieren, nicht anlegen, Preise/Steuer/Allergene ändern oder wiederherstellen. Reiner Code, kein Datenbankzugriff. Verbotenes gibt ein sauberes „nicht erlaubt" zurück, statt abzustürzen.
  - `src/menu-item-commands.ts` — **die Kartenpflege-Befehle**, die schreiben: Artikel anlegen, ändern (Preis/Steuer/Allergene), archivieren, wiederherstellen, „momentan aus" schalten und die Karte für die Bestellung lesen (ohne Archiviertes). Jeder Befehl prüft erst die Eingabe und die Rechte, sperrt dann die betroffene Zeile gegen gleichzeitige Klicks (siehe Abschnitt 4), ändert nur bei echter Änderung und schreibt dazu ein Ereignis ins Protokoll. Erwartbare Fälle („Preis fehlt", „nicht erlaubt", „nicht gefunden", „ungültige Eingabe") kommen als sauberes Ergebnis zurück, nicht als Absturz. Die Datenbank-Transaktion, die Uhr und der ID-Erzeuger werden von außen hereingereicht (gut testbar); die Tür `withTenant` ruft der Aufrufer.
  - `src/index.ts` — die Sammelstelle, über die diese Funktionen unter `@fluvo/core` auffindbar sind.
  - `test/…` — die Sicherheitsnetze (siehe Abschnitt 6).
- *Stand:* `in Arbeit`, der Teil dieser Scheibe `fertig (geprüft, wartet auf Sirats Bestätigung)` (AP-018). Preisrechnung und Kartenpflege sind da; der eigentliche Bestell-Eingang `createOrder` und die Zustandsmaschine folgen mit AP-019.
- *Regeln:* Regel 5 (Preise rechnet Code, nie die KI) — die ganze Preisrechnung ist reiner, nachprüfbarer Code. Regel 9 (eine Speisekarte, keine zweite Kopie der Wahrheit) — der Preis steht nur an der Größe. Regel 7 (Protokoll) — jede Kartenänderung wird als Ereignis festgehalten. Später kommen Regel 3 (ein Eingang `createOrder`) und Regel 4 (Zustandsmaschine) dazu.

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
  - `src/index.ts` — die Sammelstelle, über die diese Formen unter `@fluvo/schemas` auffindbar sind.
- *Stand:* `in Arbeit` (AP-018). Die Formen aus AP-017 und die neuen Karten-/Preis-/Rollen-Formen sind `fertig`; weitere (Bestellung mit Artikeln, Liefergebiete) kommen mit den nächsten Scheiben.
- *Regeln:* Regel 9 (eine Speisekarte, keine zweite Kopie — der Artikel hat kein eigenes Preisfeld), Regel 5 (Geld nur als Ganzzahl in Cent) und Regel 8 (keine Personendaten — der Akteur ist bewusst nur eine ID).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Der einzige Weg, wie fluvo mit der Datenbank spricht. Hier liegen die Tabellenbeschreibungen, die Migration, die eine Tür `withTenant` und der Schreiber fürs Ereignisprotokoll.
- *Was drin ist:*
  - `src/with-tenant.ts` — **die eine Tür.** `withTenant(restaurantId, …)` öffnet eine Transaktion (ein Arbeitsvorgang, der ganz oder gar nicht passiert), setzt darin fest, für welches Restaurant gearbeitet wird (`SET LOCAL app.tenant_id`), und lässt erst dann die eigentliche Arbeit zu. Am Ende des Vorgangs verfällt diese Festlegung automatisch — so wird keine Verbindung mit dem falschen Restaurant weitergereicht. Die Restaurant-ID wird vorher geprüft.
  - `src/pool.ts` — die Verbindungsverwaltung zur Datenbank. **Wird bewusst nicht nach außen gegeben**, damit niemand an `withTenant` vorbei zur Datenbank kommt. Liest die Zugangsdaten aus der Umgebung und prüft sie beim ersten Gebrauch; im echten Betrieb gibt es keinen Rückfall auf eine Standard-Datenbank — fehlt ein Wert, bricht der Start laut ab (ohne Geheimnisse in der Meldung).
  - `src/append-order-event.ts` — **der Schreiber fürs Protokoll.** Prüft die gesamte Eingabe, vergibt die lückenlose laufende Nummer (`seq`) je Bestellung und schreibt genau eine Zeile. Erkennt eine doppelte Aktion am Idempotenz-Schlüssel und gibt dann das bereits vorhandene Ereignis zurück, statt ein zweites zu schreiben (siehe Abschnitt 4).
  - `src/schema/` — die Tabellenbeschreibungen in Code: aus AP-017 `tenants.ts`, `order-events.ts`, `event-dispatch.ts`; **neu in AP-018** `menus.ts` (die eine Karte je Restaurant), `menu-categories.ts`, `menu-items.ts` (Artikel ohne Preis) und `menu-item-variants.ts` (Größen mit Preis) — plus `index.ts` als Sammelstelle.
  - `migrations/0000_narrow_wolfsbane.sql` — der erste Bauschritt (die drei AP-017-Tabellen), **unverändert**.
  - `migrations/0001_old_kulan_gath.sql` — **der zweite Bauschritt**: legt die vier Karten-Tabellen an und ergänzt **von Hand** — in derselben Datei — die Zeilen-Sicherheit, die Zugriffsregeln und die genauen Rechte. `fluvo_app` darf hier lesen, anfügen **und ändern**, aber **nicht löschen** („entfernen" ist archivieren). `menus` hat die Regel „genau eine Karte je Restaurant". Die Verweise zwischen den Tabellen tragen immer das Restaurant mit (zusammengesetzte Fremdschlüssel), damit kein Artikel zur Kategorie eines fremden Restaurants zeigen kann. Ein Kommentar erklärt ehrlich einen technischen Sonderfall: Die reinen `tenant_id`-Verweise auf die Restaurant-Tabelle sind als `NOT VALID` angelegt, weil die Zeilen-Sicherheit auf `tenants` einen Prüfscan bei der Migration blockiert — die eigentliche Mandanten-Wand läuft über die zusammengesetzten Verweise, die voll geprüft sind, und bei jedem künftigen Schreiben greifen auch die `NOT VALID`-Verweise.
  - `migrations/meta/` — das Verzeichnis, in dem drizzle-kit die Momentaufnahmen der Datenbankstruktur führt.
  - `demo/ap017.ts`, `demo/ap018.ts` (plus zwei kleine Hilfsdateien zum Ausführen von TypeScript) — die Vorführungen, siehe Abschnitt 5.
  - `src/index.ts` — gibt nach außen **nur** `withTenant`, den Schreiber und den `sql`-Baustein frei (damit die Kern-Befehle Abfragen bauen können, ohne selbst am Treiber zu hängen), sonst nichts.
  - `test/helpers/migrate.ts` — spielt die Migrationen über das **Migrationsprotokoll** von drizzle-kit ein (die Tabelle `__drizzle_migrations` merkt sich, welche Bauschritte schon gelaufen sind), damit Tests und Vorführung die Datenbank genau so aufbauen wie der echte Betrieb.
  - `test/…`, `demo/…`, `__fixtures__/` — die Sicherheitsnetze und Testbausteine (siehe Abschnitt 6).
  - `drizzle.config.ts` — Einstellungen für drizzle-kit (das Werkzeug, das Migrationen erzeugt). Es arbeitet mit der Eigentümer-Rolle, nie mit der Laufzeitrolle.
- *Stand:* `in Arbeit`, der Teil dieser Scheibe `fertig (geprüft, wartet auf Sirats Bestätigung)` (AP-018). Karten-Tabellen, ihre Zeilen-Sicherheit und Rechte, das Migrationsprotokoll sind da; Bestellungen mit Artikeln folgen.
- *Regeln:* Regel 6 (Mandantentrennung doppelt — `withTenant` **und** Zeilen-Sicherheit, jetzt auch auf den vier Karten-Tabellen), Regel 7 (Event-Log unveränderlich), Regel 10 (Anbieter hinter Adaptern — der Datenbank-Treiber bleibt im DB-Paket eingesperrt).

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

*Die Richtungsregel core → db (ADR 0020) und das Migrationsprotokoll:* Mit dem ersten Fachcode musste geklärt werden, wer wen benutzen darf. Entschieden: Der Kern (`core`) darf den Datenbank-Zugang (`db`) benutzen, aber **nie umgekehrt** — das Lager ruft nie die Küchenleitung. So bleibt die Geschäftslogik im Kern und die reinen Rechenfunktionen bleiben ohne Datenbank testbar. Das **Migrationsprotokoll** (die Tabelle `__drizzle_migrations`) ist das Bautagebuch der Datenbank: Es hält fest, welche Bauschritte (`0000`, `0001`) schon ausgeführt wurden, damit keiner doppelt läuft und Tests, Vorführung und echter Betrieb die Datenbank identisch aufbauen.

**Die Modulgrenzen-Prüfung (`.dependency-cruiser.cjs`, Befehl `pnpm depcruise`).** dependency-cruiser liest den Code und prüft, wer wen benutzt. Aus AP-017: kein Modul benutzt ein anderes Modul; ein Modul benutzt nur Kern, Datenformen, Datenbank-Zugang; und `no-direct-pg` verbietet, den rohen Datenbank-Treiber außerhalb von `packages/db` zu benutzen. **Neu in AP-018: drei Regeln, die die Schichtung sichern** — `core-allowed-deps` (der Kern darf nur Datenformen und Datenbank-Zugang benutzen), `db-allowed-deps` (der Datenbank-Zugang darf nur Datenformen benutzen, nie nach oben; die Vorführungs-Skripte unter `demo/` sind ausgenommen, weil sie wie eine App komponieren) und `no-circular` (keine Kreis-Abhängigkeiten). Ein absichtlich falsches Beispiel beweist, dass ein verbotener Import `db → core` auch wirklich auffällt.

*Warum das so wichtig ist:* Es gibt genau eine Tür zur Datenbank — `withTenant`. Würde irgendwo der rohe Treiber direkt angesprochen oder die Richtung umgekehrt, ginge man an dieser Tür und damit an der Mandantentrennung vorbei. Die Regeln sorgen dafür, dass die Maschine das bei jedem Lauf bemerkt, statt es dem genauen Hinsehen eines Menschen zu überlassen (Regel 10).

**Die Typprüfung (`tsconfig.base.json`, Befehl `pnpm typecheck`).** TypeScript prüft vor dem Ausführen, ob die Datenformen zusammenpassen. Strengste Stufe.

**Die Tests (`vitest.config.ts`, Befehle `pnpm test` und `pnpm test:db`).** Zwei Gruppen: schnelle Tests ohne Datenbank (`pnpm test`) und Tests gegen die echte Datenbank (`pnpm test:db`). Läuft die Datenbank nicht, schlagen die Datenbank-Tests **laut** fehl, statt sich still zu überspringen. Die Datenbank-Tests legen die Tabellen vorab als Bauleiter `fluvo_migrator` neu an und laufen dann als Laufzeitrolle `fluvo_app`.

**Die Formatierung (`.prettierrc`, Befehle `pnpm format` und `pnpm format:check`).** Prettier rückt den Code einheitlich ein.

**Der Werkzeugkasten an der Wurzel (`package.json`, `pnpm-workspace.yaml`).** pnpm verwaltet die Pakete und bündelt alle Befehle; die Datenbank startest du mit `pnpm db:up`. Die Zugangsdaten liegen in einer lokalen Datei, die nie ins Repo kommt; im Repo liegt nur eine Vorlage mit den Namen (`.env.example`).

Die Werkzeuge unter `tools/` (Cockpit, Konzept-Seiten) gehören zum Arbeitssystem rund um fluvo, nicht zum Produkt.

---

## 5. Die Vorführung

Es gibt zwei Vorführungen. **Voraussetzung jeweils:** Docker Desktop läuft und die Datenbank ist gestartet (`pnpm db:up`). Beide Skripte arbeiten nur mit erfundenen Daten und prüfen vorher, dass sie auf einer lokalen Entwicklungs-/Test-Datenbank laufen, bevor sie die Tabellen neu anlegen.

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

---

## 6. Die Sicherheitsnetze

Die Testzahlen zu AP-018 stammen **laut AP-018** (Verifikation vom 2026-10-06, Phase 5) und wurden für diese Übersicht **nicht selbst** laufen gelassen (der Code liegt uncommittet auf dem Zweig `feat/ap-018-menu-pricing`, die Datenbank war nicht gestartet). Laut AP-018: insgesamt **226 von 226 Tests grün** — davon **125 schnelle** (ohne Datenbank) und **101 Datenbank-Tests**.

**Schnelle Tests (`pnpm test`) — 125 laut AP-018.** Neben den bisherigen Prüfungen (Paket-Auffindbarkeit, `/health`, Modulgrenze, die Datenformen aus AP-017) jetzt vor allem:

- **Preis und Steuer:** Positionssumme = Einzelpreis × Menge; die enthaltene Steuer je Position inklusive der kniffligen Halb-Cent-Grenzfälle; und der Nachweis „je Zeile gerundet ≠ auf die Summe gerundet".
- **Standardgröße:** Ein Artikel ohne ausdrückliche Größe bekommt genau eine; ohne jeden Preis entsteht keine.
- **Rechteprüfung:** Der Inhaber darf alles, die Annahme nur „momentan aus" und archivieren; Verbotenes gibt sauber „nicht erlaubt" zurück.
- **Eingabe-Formen:** unbekannte Felder, leere Änderung, doppelte Größen oder Allergene, „Größen und Standardpreis zugleich" werden abgewiesen.

**Datenbank-Tests (`pnpm test:db`) — 101 laut AP-018.** Alle verbinden sich als Laufzeitrolle `fluvo_app` und beweisen über die AP-017-Netze hinaus:

- **Zwei-Restaurant-Trennung je neuer Tabelle** (lesend und schreibend) **und je Kern-Befehl**: A sieht und ändert nie die Karte von B.
- **Rechte und Zeilen-Sicherheit** der vier Karten-Tabellen genau wie gewollt (`ENABLE` + `FORCE`, `fluvo_app` darf lesen/anfügen/ändern, **nicht** löschen).
- **Gleichzeitige Klicks:** parallele Änderungen am selben Artikel erzeugen keine doppelten oder falschen Ereignisse (Sperre greift); das Zeitlimit für Sperren wird eingehalten.
- **Archivieren** erhält die Größen; die Karten-Leseabfrage blendet Archiviertes aus; Wiederherstellen darf nur der Inhaber.
- **Protokoll:** Kartenänderungen schreiben ihre Ereignisse (`menu_item.created`, `.archived`, `.restored`, `.price_changed`, `.allergens_changed`, `.tax_rate_changed`, `.availability_changed`) ohne Bestellbezug.
- **Migrationsprotokoll:** die Bauschritte laufen genau einmal und bauen die Datenbank deterministisch auf.

**Abdeckung laut AP-018:** über alle Tests rund **96 % der Code-Zeilen** (84 % der Verzweigungen).

**Zusätzlich laut AP-018:** Typprüfung, Formatprüfung und Modulgrenzen-Prüfung (mit den neuen Schichtungs-Regeln) grün; Sicherheitsprüfung der Abhängigkeiten ohne Befund; vier unabhängige Prüfrunden, am Ende ohne offenen Blocker.

**Von Sirat zu akzeptierende/akzeptierte Abweichungen (2026-10-06):** keine Obergrenze für Menge/Preis (Überlauf erst bei unrealistischen Werten — eine Obergrenze kommt mit AP-019 an der Bestellgrenze); ein Preis über die Feldgrenze bricht hart ab, statt „ungültige Eingabe" zu melden. Dazu die fortbestehenden Abweichungen aus AP-017: kein Lint; noch keine verschlüsselte Verbindung (TLS) zur Datenbank — vor dem ersten echten Betrieb Pflicht; der Lösch-Schutz der Vorführung erlaubt die lokale Datenbank. Offen bleibt die Bestätigung der Steuerberaterin (S1), ob brutto mit enthaltener Steuer die richtige Annahme ist.

---

## 7. Was als Nächstes dazukommt

**AP-019 (Scheibe 3: `createOrder` — Abholbestellung als dünnster Durchstich)** ist die nächste Scheibe. Darauf setzt fluvo den **einen Eingang** für Bestellungen (Regel 3): Aus den Artikeln und Mengen der Karte entsteht eine echte Bestellung mit dem vom Kern gerechneten Preis, und die Zustandsmaschine (Regel 4) führt sie erstmals vorwärts. Wie immer: testgetrieben, mit Zwei-Restaurant-Test je neuer Tabelle, und Code nur auf Sirats Ansage.

---

## 8. Glossar

- **Abhängigkeit** — ein fremder Programmbaustein, den fluvo benutzt (z. B. Fastify, Zod).
- **Akteur (Actor)** — wer ein Ereignis ausgelöst hat, immer als reine ID (`user:…`, `device:…`, `voice`, `system`), nie als Name.
- **Allergen** — Zutat, die Unverträglichkeiten auslösen kann; fluvo führt die feste Liste der 14 gesetzlich vorgeschriebenen, kein Freitext.
- **Append-only** — nur Anfügen erlaubt: eine Tabelle, in die man schreiben, aber nichts ändern oder löschen kann.
- **Archivieren** — „entfernen" ohne löschen: der Artikel verschwindet aus der Karte, die Daten und die Historie bleiben.
- **Cent / Cents** — Geld wird in fluvo immer als Ganzzahl in Cent gerechnet, nie als Komma-Zahl.
- **Datenbank-Rolle** — ein Benutzer der Datenbank mit festgelegten Rechten.
- **dependency-cruiser** — Werkzeug, das prüft, welcher Code-Teil welchen anderen benutzt; bei fluvo die Bauaufsicht.
- **Docker** — Programm, das andere Programme (hier die Datenbank) in einem abgeschlossenen Kasten auf deinem Rechner laufen lässt.
- **drizzle-kit** — Werkzeug, das Migrationen erzeugt und ausführt.
- **Endpunkt** — eine Adresse am Server, die man aufrufen kann (z. B. `/health`).
- **Ereignis (order event)** — ein Eintrag im Protokoll: „das ist passiert", mit Art, Zeitpunkt, Akteur und laufender Nummer.
- **Event-Log / order_events** — das Bestellbuch, in das jedes Ereignis als neue Zeile geschrieben und nie verändert wird; zugleich der GoBD-Nachweis.
- **event_dispatch** — eigene Tabelle, die merkt, welches Ereignis schon weitergeleitet wurde; darf im Gegensatz zum Protokoll geändert werden.
- **Fastify** — schlanker Baukasten für den Server.
- **Fremdschlüssel** — ein Verweis einer Tabellenzeile auf eine Zeile einer anderen Tabelle; bei fluvo tragen diese Verweise das Restaurant mit, damit nichts über die Mandanten-Grenze zeigt.
- **GoBD** — gesetzliche Vorgaben, wie geschäftliche Aufzeichnungen (z. B. Umsätze) lückenlos und unveränderbar aufbewahrt werden müssen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt ausgelöste Aktion erkannt und wirkungslos gemacht wird (kein zweiter Eintrag).
- **Kategorie** — eine Rubrik der Speisekarte (z. B. „Pizza", „Getränke"), unter der Artikel einsortiert sind.
- **Logger** — das Protokoll, das ein Programm im Betrieb mitschreibt.
- **Migration** — ein nummerierter Bauschritt, der die Struktur der Datenbank ändert.
- **Migrationsprotokoll (`__drizzle_migrations`)** — das Bautagebuch der Datenbank: merkt sich, welche Migrationen schon gelaufen sind, damit keine doppelt läuft.
- **Modul** — eine Station von fluvo (Telefon, Druck, Kasse …), die nur über den Kern mit anderen spricht.
- **Monorepo** — ein einziges Code-Lager, in dem alle Pakete von fluvo zusammen liegen.
- **Paket** — ein abgegrenzter Teil des Codes mit eigenem Namen (z. B. `@fluvo/core`).
- **Platzhalter** — eine leere Hülle, die nur beweist, dass der Ort existiert.
- **Policy** — die Regel in der Datenbank, die festlegt, welche Zeilen ein Restaurant sehen darf (Teil der Zeilen-Sicherheit).
- **PostGIS** — Erweiterung der Datenbank für Landkarten-Daten, gebraucht für Liefergebiete.
- **PostgreSQL** — die Datenbank von fluvo.
- **Preisrechnung** — der reine Code, der aus Einzelpreis, Menge und Steuersatz in Cent die Positionssumme, den Warenwert und die enthaltene Steuer errechnet — nie ein Mensch oder die KI.
- **Prettier** — Werkzeug, das den Code einheitlich formatiert.
- **Rolle (owner / annahme)** — steuert die Rechte eines Bearbeiters: Inhaber darf alles, Annahme-Personal nur „momentan aus" und archivieren. Getrennt vom Akteur; eine echte Anmeldung gibt es noch nicht.
- **Row-Level-Security (RLS), Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile einem Restaurant zuordnet und nur diesem zeigt.
- **Schema** — zwei Bedeutungen: (1) ein Schrank in der Datenbank (`public`); (2) eine Datenform-Vorlage in `packages/schemas` (Zod).
- **seq (laufende Nummer)** — fortlaufende Nummer 1, 2, 3 … aller Ereignisse zu einer Bestellung, lückenlos als Teil der Beweiskette. Kartenänderungen haben keinen Bestellbezug und damit keine `seq`.
- **SET LOCAL / Tenant-Kontext** — die Festlegung „ich arbeite jetzt für dieses Restaurant", die nur für den aktuellen Vorgang gilt.
- **Speisekarte / Karte (menu)** — die eine Karte je Restaurant mit Kategorien, Artikeln und Größen.
- **Sperre (`for update`)** — ein kurzer Riegel auf eine Zeile, damit bei gleichzeitigen Änderungen keine doppelten oder falschen Einträge entstehen.
- **Standardgröße / Variante (menu_item_variant)** — die Größe eines Artikels mit dem Preis; ein Artikel ohne ausdrückliche Größe bekommt genau eine Standardgröße.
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
| 2026-10-06 | AP-018 | Scheibe 2 gebaut und geprüft (uncommittet, Zweig `feat/ap-018-menu-pricing`, wartet auf Sirats Bestätigung): Speisekarte (`menu.ts`, `money.ts`, `tax-rate.ts`, `allergen.ts`, `user-role.ts`, `menu-commands.ts`) in `packages/schemas`; vier Karten-Tabellen (`menus`, `menu_categories`, `menu_items` ohne Preis, `menu_item_variants` mit Preis) mit Zeilen-Sicherheit, Rechten und zusammengesetzten Fremdschlüsseln in Migration `0001` plus Migrationsprotokoll; erster Fachcode im Kern (`price.ts`, `variants.ts`, `menu-edit-role.ts`, `menu-item-commands.ts`): Preis-/Steuerrechnung in Cent, Rechteprüfung Inhaber/Annahme, Kartenpflege-Befehle mit Zeilensperre und Zeitlimit, sieben neue `menu_item.*`-Ereignisarten; Richtungsregel core → db (ADR 0020) mit drei neuen Bauaufsicht-Regeln; Vorführung `pnpm demo:ap018`. |

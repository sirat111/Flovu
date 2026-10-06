# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-06
- **Git-Stand:** `0633ca0 docs(os): close AP-005/AP-007, add AP-023 order amendment slice` (die hier beschriebenen Änderungen aus AP-017 sind gebaut und geprüft, aber noch nicht committet).
- **Neu seit dem letzten Stand:** AP-017 „Scheibe 1" ist fertig und geprüft. Der Kern hat jetzt die ersten echten Tabellen (Restaurants, Ereignisprotokoll, Verteil-Zustand), die doppelte Trennwand zwischen Restaurants funktioniert, das Protokoll lässt sich nicht mehr ändern, und die Bauaufsicht prüft eine neue Regel. Es ist zum ersten Mal echter Inhalt statt Platzhalter.

---

## 1. In einem Absatz

Der Rohbau bekommt sein erstes tragendes Mauerwerk. fluvo kann jetzt in **einer** Datenbank mehrere Restaurants sauber auseinanderhalten und Ereignisse unveränderlich festschreiben — das Fundament für alles Weitere. Konkret gibt es drei echte Tabellen: `tenants` (jedes Restaurant als Stammdatensatz), `order_events` (das Ereignisprotokoll, das Bestellbuch) und `event_dispatch` (merkt sich, welches Ereignis schon weitergeleitet wurde). Der Zugang zur Datenbank läuft nur noch über eine einzige Tür namens `withTenant`, die vor jeder Abfrage festlegt, für welches Restaurant gearbeitet wird. Dazu kommen die zentralen Datenformen (Restaurant, Ereignis, Akteur, Verteil-Zustand) als geprüfte Vorlagen. **Was der Code noch nicht kann:** eine Bestellung inhaltlich annehmen, Preise rechnen, eine Speisekarte führen, einen Status von „angenommen" zu „in der Küche" schieben, einen Bon drucken oder einen Anruf entgegennehmen. Es gibt noch keine Bestellung mit echten Artikeln — nur die Hülle „ein Ereignis ist passiert" mit laufender Nummer. Der Server (`apps/api`) antwortet weiterhin nur auf die Frage „Lebst du?" — „Ja."

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    API["apps/api — der Server (nur /health)"]
    CORE["packages/core — der Kern (Platzhalter)"]
    SCHEMAS["packages/schemas — Datenformen (erste echte)"]
    DB["packages/db — Datenbank-Zugang (withTenant, Event-Writer)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL mit PostGIS in Docker"]
    CRUISER["Modulgrenzen-Prüfung (dependency-cruiser)"]

    API -.->|"wird später benutzen"| CORE
    DB -->|"benutzt die Datenformen"| SCHEMAS
    MODULES -.->|"darf nur benutzen"| CORE
    MODULES -.->|"darf nur benutzen"| SCHEMAS
    MODULES -.->|"darf nur benutzen"| DB
    DB -->|"einzige Tür: withTenant, als fluvo_app"| PG
    CRUISER -->|"überwacht Module + kein direkter DB-Treiber"| DB
```

Gestrichelte Pfeile sind **geplante** Verbindungen. Neu gegenüber dem letzten Stand: `packages/db` benutzt jetzt die Datenformen aus `packages/schemas`, und die Datenbank-Verbindung ist eine echte, benutzte Leitung (nicht mehr nur ein Test).

**Als Restaurant gedacht:** `apps/api` ist der **Tresen**, an dem alle Bestellungen ankommen. `packages/core` ist die **Küchenleitung** (noch leer). `packages/schemas` ist das **Bestellformular** mit festen Feldern, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: Wer welchen Schrank öffnen darf, ist streng geregelt — und es gibt genau **eine** Tür, durch die jeder muss (`withTenant`), an der die Wache fragt: „Für welches Restaurant kommst du?" `packages/modules` sind später die **Stationen** (Telefon, Drucker, Kasse, Küche). Die Modulgrenzen-Prüfung ist die **Bauaufsicht**.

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

- *Wofür:* Das Herz von fluvo. Hier wird später entschieden, ob eine Bestellung gültig ist, was sie kostet und in welchem Zustand sie ist.
- *Was drin ist:*
  - `src/index.ts` — ein einziger Platzhalter-Wert, der nur beweist: Das Paket ist unter seinem Namen `@fluvo/core` auffindbar.
  - `test/index.test.ts` — prüft genau das.
- *Stand:* `Platzhalter` (AP-017 bringt bewusst noch **keinen** Fachcode in den Kern — erst die Datenschicht steht). Echte Entscheidungslogik kommt mit den nächsten Scheiben.
- *Regeln:* Hier werden später Regel 3 (ein Eingang `createOrder`), Regel 4 (Zustandsmaschine nur vorwärts) und Regel 5 (Preise rechnet Code, nie die KI) gelten. Heute ist noch nichts davon gebaut.

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine, zentrale Beschreibung, wie ein Restaurant, ein Ereignis, ein Akteur aussehen muss. Jede Eingabe von außen wird daran geprüft. Werkzeug ist Zod (ein Prüfer, der Daten mit einer Vorlage vergleicht und alles Unpassende abweist). Grundsatz: eine Datenform wird genau **einmal** beschrieben, der passende Typ wird daraus abgeleitet — keine zweite, handgeschriebene Kopie.
- *Was drin ist:*
  - `src/tenant.ts` — die Form eines Restaurants: `id`, `name`, `timezone` (geprüft gegen die echte Zeitzonen-Liste, z. B. `Europe/Berlin`), `created_at`. Weitere Einstellungen kommen Scheibe für Scheibe dazu.
  - `src/order-event.ts` — die Form eines Ereignisses, das ins Protokoll geschrieben wird: Art (`order.created`, `consent.recorded` — die Liste wächst mit jeder Scheibe), optionaler Bestellbezug, Akteur, optionale Nutzlast (nur IDs und betriebliche Werte, **keine** Personendaten), optionaler Idempotenz-Schlüssel.
  - `src/actor.ts` — wer etwas ausgelöst hat, immer als **reine ID**, nie als Name: `user:<id>`, `device:<id>`, `voice` oder `system`. So landet kein Mitarbeitername im Protokoll.
  - `src/event-dispatch.ts` — der Verteil-Zustand eines Ereignisses (`pending` = noch nicht weitergeleitet, `dispatched` = weitergeleitet, dann mit Zeitpunkt). So gebaut, dass der unmögliche Fall „weitergeleitet, aber ohne Zeitpunkt" gar nicht erst entstehen kann.
  - `src/index.ts` — die Sammelstelle, über die diese Formen unter `@fluvo/schemas` auffindbar sind.
- *Stand:* `in Arbeit` (AP-017). Die vier genannten Formen sind `fertig`; weitere (Speisekarte, Bestellung mit Artikeln, Liefergebiete) kommen mit den nächsten Scheiben.
- *Regeln:* Regel 9 im Geist („keine zweite Kopie der Wahrheit") und Regel 8 (keine Personendaten — der Akteur ist bewusst nur eine ID).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Der einzige Weg, wie fluvo mit der Datenbank spricht. Hier liegen die Tabellenbeschreibungen, die Migration, die eine Tür `withTenant` und der Schreiber fürs Ereignisprotokoll.
- *Was drin ist:*
  - `src/with-tenant.ts` — **die eine Tür.** `withTenant(restaurantId, …)` öffnet eine Transaktion (ein Arbeitsvorgang, der ganz oder gar nicht passiert), setzt darin fest, für welches Restaurant gearbeitet wird (`SET LOCAL app.tenant_id`), und lässt erst dann die eigentliche Arbeit zu. Am Ende des Vorgangs verfällt diese Festlegung automatisch — so wird keine Verbindung mit dem falschen Restaurant weitergereicht. Die Restaurant-ID wird vorher geprüft.
  - `src/pool.ts` — die Verbindungsverwaltung zur Datenbank. **Wird bewusst nicht nach außen gegeben**, damit niemand an `withTenant` vorbei zur Datenbank kommt. Liest die Zugangsdaten aus der Umgebung und prüft sie beim ersten Gebrauch; im echten Betrieb gibt es keinen Rückfall auf eine Standard-Datenbank — fehlt ein Wert, bricht der Start laut ab (ohne Geheimnisse in der Meldung).
  - `src/append-order-event.ts` — **der Schreiber fürs Protokoll.** Prüft die gesamte Eingabe, vergibt die lückenlose laufende Nummer (`seq`) je Bestellung und schreibt genau eine Zeile. Erkennt eine doppelte Aktion am Idempotenz-Schlüssel und gibt dann das bereits vorhandene Ereignis zurück, statt ein zweites zu schreiben (siehe Abschnitt 4).
  - `src/schema/` — die Tabellenbeschreibungen in Code: `tenants.ts`, `order-events.ts`, `event-dispatch.ts` (plus `index.ts` als Sammelstelle).
  - `migrations/0000_narrow_wolfsbane.sql` — der erste Bauschritt der Datenbank: legt die drei Tabellen an und ergänzt **von Hand** die Zeilen-Sicherheit, die Zugriffsregeln (Policies) und die genauen Rechte — alles in **derselben** Datei, damit eine Tabelle nie ohne ihre Schutzregeln existiert.
  - `demo/ap017.ts` (plus zwei kleine Hilfsdateien zum Ausführen von TypeScript) — die Vorführung, siehe Abschnitt 5.
  - `src/index.ts` — gibt nach außen **nur** `withTenant` und den Schreiber frei, sonst nichts.
  - `test/…` — die Sicherheitsnetze (siehe Abschnitt 6).
  - `drizzle.config.ts` — Einstellungen für drizzle-kit (das Werkzeug, das Migrationen erzeugt). Es arbeitet mit der Eigentümer-Rolle, nie mit der Laufzeitrolle.
- *Stand:* `in Arbeit`, Kern dieser Scheibe `fertig (geprüft)` (AP-017). Tabellen, Zeilen-Sicherheit, `withTenant`, Event-Writer sind da; Speisekarte, Preise und Bestellungen mit Artikeln folgen.
- *Regeln:* Regel 6 (Mandantentrennung doppelt — Middleware über `withTenant` **und** Zeilen-Sicherheit in der Datenbank), Regel 7 (Event-Log unveränderlich — kein `UPDATE`/`DELETE` auf `order_events`), Regel 10 (Anbieter hinter Adaptern — der Datenbank-Treiber bleibt im DB-Paket eingesperrt).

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

**Die Modulgrenzen-Prüfung (`.dependency-cruiser.cjs`, Befehl `pnpm depcruise`).** dependency-cruiser liest den Code und prüft, wer wen benutzt. Bisher zwei Regeln (kein Modul benutzt ein anderes Modul; ein Modul benutzt nur Kern, Datenformen, Datenbank-Zugang). **Neu in AP-017: die Regel `no-direct-pg`.** Sie verbietet, den rohen Datenbank-Treiber (das Paket `pg` und Verwandte) irgendwo außerhalb von `packages/db` zu benutzen.

*Warum das so wichtig ist:* Es gibt genau eine Tür zur Datenbank — `withTenant`. Würde irgendwo anders der rohe Treiber direkt angesprochen, ginge man an dieser Tür und damit an der Mandantentrennung vorbei. Die neue Regel sorgt dafür, dass die Maschine das bei jedem Lauf bemerkt, statt es dem genauen Hinsehen eines Menschen zu überlassen (Regel 10).

**Die Typprüfung (`tsconfig.base.json`, Befehl `pnpm typecheck`).** TypeScript prüft vor dem Ausführen, ob die Datenformen zusammenpassen. Strengste Stufe.

**Die Tests (`vitest.config.ts`, Befehle `pnpm test` und `pnpm test:db`).** Zwei Gruppen: schnelle Tests ohne Datenbank (`pnpm test`) und Tests gegen die echte Datenbank (`pnpm test:db`). Läuft die Datenbank nicht, schlagen die Datenbank-Tests **laut** fehl, statt sich still zu überspringen. Die Datenbank-Tests legen die Tabellen vorab als Bauleiter `fluvo_migrator` neu an und laufen dann als Laufzeitrolle `fluvo_app`.

**Die Formatierung (`.prettierrc`, Befehle `pnpm format` und `pnpm format:check`).** Prettier rückt den Code einheitlich ein.

**Der Werkzeugkasten an der Wurzel (`package.json`, `pnpm-workspace.yaml`).** pnpm verwaltet die Pakete und bündelt alle Befehle; die Datenbank startest du mit `pnpm db:up`. Die Zugangsdaten liegen in einer lokalen Datei, die nie ins Repo kommt; im Repo liegt nur eine Vorlage mit den Namen (`.env.example`).

Die Werkzeuge unter `tools/` (Cockpit, Konzept-Seiten) gehören zum Arbeitssystem rund um fluvo, nicht zum Produkt.

---

## 5. Die Vorführung

Mit `pnpm demo:ap017` kannst du selbst sehen, dass die Trennwände halten. **Voraussetzung:** Docker Desktop läuft und die Datenbank ist gestartet (`pnpm db:up`). Das Skript (`packages/db/demo/ap017.ts`) arbeitet nur mit erfundenen Daten und zeigt auf der Konsole drei Dinge:

1. **Trennung:** Zwei Restaurants (A und B) bekommen je ein Ereignis. A sieht genau sein eigenes, nichts von B — und umgekehrt.
2. **Unveränderlichkeit:** Der Versuch, ein Ereignis zu ändern oder zu löschen, wird von der Datenbank abgelehnt.
3. **Lückenlose Nummer:** Drei Ereignisse derselben Bestellung bekommen die laufenden Nummern 1, 2, 3.

Zur Sicherheit prüft das Skript vorher, dass es auf einer lokalen Entwicklungs-/Test-Datenbank läuft, bevor es die Tabellen neu anlegt.

---

## 6. Die Sicherheitsnetze

Die **48 schnellen Tests** (`pnpm test`) wurden für diese Übersicht am 2026-10-06 selbst laufen gelassen: **48 von 48 grün.** Die Datenbank-Zahlen stammen **laut AP-017** (Verifikation vom 2026-10-06) und wurden hier **nicht** erneut laufen gelassen (die Datenbank war nicht gestartet).

**Schnelle Tests (`pnpm test`) — 48 von 48 grün (selbst geprüft):** Auffindbarkeit der Pakete, der `/health`-Endpunkt, die Modulgrenze (inklusive der neuen `no-direct-pg`-Regel), und vor allem die vier Datenformen (Restaurant, Ereignis, Akteur, Verteil-Zustand): dass sie Gültiges annehmen, Unpassendes abweisen und keine unbekannten Felder durchlassen. Dazu Prüfungen rund um die Umgebungswerte des Verbindungs-Pools (kein Rückfall auf eine Standard-Datenbank im Betrieb).

**Datenbank-Tests (`pnpm test:db`) — 44 von 44 grün laut AP-017.** Alle verbinden sich als Laufzeitrolle `fluvo_app` und beweisen unter anderem:

- **Zwei-Restaurant-Trennung je Tabelle** (lesend und schreibend): A sieht und schreibt nie in die Zeilen von B.
- **Append-only:** `UPDATE` und `DELETE` auf `order_events` scheitern (Datenbank-Fehlercode 42501, „keine Berechtigung").
- **Kein Zugriff ohne festgelegtes Restaurant:** eine Abfrage ohne gesetzten Tenant schlägt fehl, statt heimlich etwas zu liefern.
- **Lückenlose laufende Nummer** je Bestellung — auch, wenn mehrere Ereignisse gleichzeitig geschrieben werden.
- **Idempotenz:** derselbe Schlüssel schreibt kein zweites Ereignis; ein für etwas anderes wiederverwendeter Schlüssel bricht laut ab.
- **`event_dispatch` darf geändert werden**, `order_events` nicht.
- **Rechte und Zeilen-Sicherheit** sind genau wie gewollt gesetzt (`ENABLE` + `FORCE`, exakte Grants).
- Dazu die zwölf Rollen-Prüfungen aus AP-014 (die Laufzeitrolle hat keine Sonderrechte).

**Abdeckung laut AP-017:** über alle Tests rund **91 % der Code-Zeilen** (75 % der Verzweigungen). (Der Befehl `pnpm test:coverage` misst nur die schnellen Tests — die Gesamtzahl stammt aus einem Lauf über alle Tests.)

**Zusätzlich laut AP-017:** Typprüfung, Formatprüfung und Modulgrenzen-Prüfung grün; Sicherheitsprüfung der Abhängigkeiten ohne Befund; vier unabhängige Prüfrunden ohne offenen Blocker.

**Von Sirat akzeptierte Abweichungen (2026-10-06):** kein Lint (seit AP-014); noch keine verschlüsselte Verbindung (TLS) zur Datenbank — vor dem ersten echten Betrieb Pflicht; der Lösch-Schutz der Vorführung erlaubt die lokale Datenbank `fluvo`.

---

## 7. Was als Nächstes dazukommt

**AP-018 (Speisekarte und Preisrechnung)** ist die nächste Scheibe. Darauf baut fluvo die erste echte Fachlogik: wie eine Speisekarte aufgebaut ist und wie aus Artikeln und Mengen deterministisch — also allein durch Code, nie durch die KI (Regel 5) — eine Summe in Cent entsteht. Erst danach kann eine Bestellung mit echten Artikeln angelegt und bepreist werden. Wie immer: testgetrieben, mit Zwei-Restaurant-Test je neuer Tabelle, und Code nur auf Sirats Ansage.

---

## 8. Glossar

- **Abhängigkeit** — ein fremder Programmbaustein, den fluvo benutzt (z. B. Fastify, Zod).
- **Akteur (Actor)** — wer ein Ereignis ausgelöst hat, immer als reine ID (`user:…`, `device:…`, `voice`, `system`), nie als Name.
- **Append-only** — nur Anfügen erlaubt: eine Tabelle, in die man schreiben, aber nichts ändern oder löschen kann.
- **Datenbank-Rolle** — ein Benutzer der Datenbank mit festgelegten Rechten.
- **dependency-cruiser** — Werkzeug, das prüft, welcher Code-Teil welchen anderen benutzt; bei fluvo die Bauaufsicht.
- **Docker** — Programm, das andere Programme (hier die Datenbank) in einem abgeschlossenen Kasten auf deinem Rechner laufen lässt.
- **drizzle-kit** — Werkzeug, das Migrationen erzeugt und ausführt.
- **Endpunkt** — eine Adresse am Server, die man aufrufen kann (z. B. `/health`).
- **Ereignis (order event)** — ein Eintrag im Protokoll: „das ist passiert", mit Art, Zeitpunkt, Akteur und laufender Nummer.
- **Event-Log / order_events** — das Bestellbuch, in das jedes Ereignis als neue Zeile geschrieben und nie verändert wird; zugleich der GoBD-Nachweis.
- **event_dispatch** — eigene Tabelle, die merkt, welches Ereignis schon weitergeleitet wurde; darf im Gegensatz zum Protokoll geändert werden.
- **Fastify** — schlanker Baukasten für den Server.
- **GoBD** — gesetzliche Vorgaben, wie geschäftliche Aufzeichnungen (z. B. Umsätze) lückenlos und unveränderbar aufbewahrt werden müssen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt ausgelöste Aktion erkannt und wirkungslos gemacht wird (kein zweiter Eintrag).
- **Logger** — das Protokoll, das ein Programm im Betrieb mitschreibt.
- **Migration** — ein nummerierter Bauschritt, der die Struktur der Datenbank ändert.
- **Modul** — eine Station von fluvo (Telefon, Druck, Kasse …), die nur über den Kern mit anderen spricht.
- **Monorepo** — ein einziges Code-Lager, in dem alle Pakete von fluvo zusammen liegen.
- **Paket** — ein abgegrenzter Teil des Codes mit eigenem Namen (z. B. `@fluvo/core`).
- **Platzhalter** — eine leere Hülle, die nur beweist, dass der Ort existiert.
- **Policy** — die Regel in der Datenbank, die festlegt, welche Zeilen ein Restaurant sehen darf (Teil der Zeilen-Sicherheit).
- **PostGIS** — Erweiterung der Datenbank für Landkarten-Daten, gebraucht für Liefergebiete.
- **PostgreSQL** — die Datenbank von fluvo.
- **Prettier** — Werkzeug, das den Code einheitlich formatiert.
- **Row-Level-Security (RLS), Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile einem Restaurant zuordnet und nur diesem zeigt.
- **Schema** — zwei Bedeutungen: (1) ein Schrank in der Datenbank (`public`); (2) eine Datenform-Vorlage in `packages/schemas` (Zod).
- **seq (laufende Nummer)** — fortlaufende Nummer 1, 2, 3 … aller Ereignisse zu einer Bestellung, lückenlos als Teil der Beweiskette.
- **SET LOCAL / Tenant-Kontext** — die Festlegung „ich arbeite jetzt für dieses Restaurant", die nur für den aktuellen Vorgang gilt.
- **Superuser** — Datenbank-Benutzer mit allen Rechten; fluvo nutzt ihn nur bei der Ersteinrichtung.
- **Tenant** — ein Mandant, also ein Restaurant, das fluvo nutzt.
- **Transaktion** — ein Arbeitsvorgang in der Datenbank, der entweder ganz oder gar nicht passiert.
- **Typprüfung** — automatische Kontrolle vor dem Ausführen, ob die Datenformen zusammenpassen.
- **TypeScript** — die Programmiersprache von fluvo.
- **Vitest** — Werkzeug, das die Tests ausführt.
- **`withTenant`** — die eine Tür zur Datenbank: legt vor jeder Abfrage fest, für welches Restaurant gearbeitet wird.
- **Zod** — Werkzeug, das Daten mit einer festen Vorlage vergleicht und Unpassendes abweist.

---

## 9. Änderungsverlauf

| Datum | AP | Was sich im Code geändert hat |
|---|---|---|
| 2026-10-06 | AP-014 | Erste Fassung: Gerüst mit vier Pakethüllen, Modulgrenzen-Prüfung, lokaler Datenbank mit zwei Rollen und Prüfkette beschrieben (Code-Stand `de0477b`). |
| 2026-10-06 | AP-017 | Scheibe 1 gebaut und geprüft (uncommittet): erste Datenformen (Restaurant, Ereignis, Akteur, Verteil-Zustand) in `packages/schemas`; drei echte Tabellen (`tenants`, `order_events`, `event_dispatch`) mit Zeilen-Sicherheit, Policies und exakten Rechten in Migration `0000`; die eine Tür `withTenant` und der append-only Event-Writer mit lückenloser `seq` und Idempotenz in `packages/db`; neue Bauaufsicht-Regel `no-direct-pg`; Vorführung `pnpm demo:ap017`. Hinweis zum früher fehlenden `apps/api` entfällt (Ordner wiederhergestellt). |

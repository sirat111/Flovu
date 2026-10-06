# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-06
- **Git-Stand:** `de0477b docs(konzept): record K3/K5 walkthrough decisions (rounds 53-55), ADR 0017`
- **Neu seit dem letzten Stand:** Erste Fassung dieser Übersicht. Sie beschreibt das Gerüst aus AP-014.
- **Hinweis:** Der Ordner `apps/api` steht so in Git, wie er hier beschrieben ist, fehlt aber gerade in deinem lokalen Arbeitsordner (gelöscht, nicht gesichert, Ursache unklar).

---

## 1. In einem Absatz

Heute ist der Code ein **Rohbau**: Fundament gegossen, Leitungen verlegt, Bauaufsicht bestellt, aber noch keine Möbel. Es gibt die vier Pakete, in die fluvo später hineinwächst (Server, Kern, Datenformen, Datenbank-Zugang). Jedes ist eine leere Hülle mit einem Platzhalter. Dazu kommen eine lokale Datenbank mit zwei sauber getrennten Benutzern und eine Prüfkette, die Regelverstöße automatisch findet. **Was der Code noch nicht kann:** eine Bestellung annehmen, Preise rechnen, Status führen, irgendetwas speichern. Es gibt keine Tabelle, keine Speisekarte, keinen Anruf, keinen Bon. Der Server antwortet bisher auf genau eine Frage: „Lebst du?" — „Ja."

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    API["apps/api — der Server (nur /health)"]
    CORE["packages/core — der Kern (Platzhalter)"]
    SCHEMAS["packages/schemas — Datenformen (Platzhalter)"]
    DB["packages/db — Datenbank-Zugang (Platzhalter)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL mit PostGIS in Docker"]
    CRUISER["Modulgrenzen-Prüfung (dependency-cruiser)"]

    API -.->|"wird später benutzen"| CORE
    MODULES -.->|"darf nur benutzen"| CORE
    MODULES -.->|"darf nur benutzen"| SCHEMAS
    MODULES -.->|"darf nur benutzen"| DB
    DB -->|"verbindet sich als fluvo_app"| PG
    CRUISER -->|"überwacht"| MODULES
```

Gestrichelte Pfeile sind **geplante** Verbindungen: Heute benutzt noch kein Paket ein anderes. Die einzige echte Verbindung ist die zur Datenbank — und die nutzt bisher nur ein Test.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen**, an dem alle Bestellungen ankommen — egal ob per Telefon, Website oder von Hand. `packages/core` ist die **Küchenleitung**, die entscheidet, was mit einer Bestellung passiert. `packages/schemas` ist das **Bestellformular** mit festen Feldern, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: Wer welchen Schrank öffnen darf, ist streng geregelt. `packages/modules` sind später die **Stationen** (Telefon, Drucker, Kasse, Küche), die nie direkt miteinander reden, sondern nur über die Küchenleitung. Die Modulgrenzen-Prüfung ist die **Bauaufsicht**, die bei jedem Durchgang kontrolliert, ob jemand eine Tür eingebaut hat, wo keine hingehört.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server

- *Wofür:* Der eine Server von fluvo. Hier kommen später alle Anfragen an (Telefon-KI, Tablet, Website) und werden an den Kern weitergereicht.
- *Was drin ist:*
  - `src/app.ts` — baut den Server und kennt genau einen Endpunkt (eine Adresse, die man aufrufen kann): `/health`, der mit „ok" antwortet. Das Protokoll (Logger) ist bewusst **aus**, bis es so eingestellt ist, dass keine Personendaten hineinrutschen.
  - `test/health.test.ts` — prüft, dass `/health` antwortet, ohne echtes Netz.
  - `package.json`, `tsconfig.json` — Name, benötigtes Werkzeug (Fastify, ein schlanker Server-Baukasten), Einstellungen der Typprüfung.
- *Stand:* `Platzhalter` (AP-014). Fehlt aktuell im lokalen Arbeitsordner, ist aber in Git vorhanden.
- *Regeln:* Regel 1 (ein Programm, ein Server — keine verteilten Einzeldienste). Regel 8 (keine Personendaten in Protokollen) ist schon vorbereitet: Der Logger bleibt aus, solange er nicht sicher eingestellt ist.

### `packages/core` — der Kern

- *Wofür:* Das Herz von fluvo. Hier wird später entschieden, ob eine Bestellung gültig ist, was sie kostet und in welchem Zustand sie ist.
- *Was drin ist:*
  - `src/index.ts` — ein einziger Platzhalter-Wert, der nur beweist: Das Paket ist unter seinem Namen `@fluvo/core` auffindbar.
  - `test/index.test.ts` — prüft genau das.
- *Stand:* `Platzhalter` (AP-014). Echter Inhalt kommt mit AP-015.
- *Regeln:* Hier werden später Regel 3 (ein Eingang `createOrder`), Regel 4 (Zustandsmaschine nur vorwärts) und Regel 5 (Preise rechnet Code, nie die KI) gelten. Heute ist noch nichts davon gebaut.

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine, zentrale Beschreibung, wie eine Bestellung, ein Artikel, eine Adresse aussehen muss. Jede Eingabe von außen wird später daran geprüft. Werkzeug ist Zod (ein Prüfer, der Daten mit einer Vorlage vergleicht und alles Unpassende abweist).
- *Was drin ist:* `src/index.ts` (Platzhalter), `test/index.test.ts` (prüft die Auffindbarkeit). Zod ist schon als Abhängigkeit eingetragen.
- *Stand:* `Platzhalter` (AP-014).
- *Regeln:* Regel 9 im Geist („keine zweite Kopie der Wahrheit"): Jede Datenform gibt es genau einmal, hier.

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Der einzige Weg, wie fluvo später mit der Datenbank spricht. Hier entstehen später die Tabellen und die Migrationen (Migration = ein nummerierter Bauschritt, der die Struktur der Datenbank ändert).
- *Was drin ist:*
  - `src/index.ts` — Platzhalter.
  - `drizzle.config.ts` — Einstellungen für drizzle-kit (das Werkzeug, das Migrationen ausführt). Es arbeitet mit der **Eigentümer-Rolle**, nie mit der Laufzeitrolle, und prüft beim Start, ob alle Zugangswerte vorhanden sind. Die Ordner, auf die es zeigt (`src/schema`, `migrations`), gibt es noch nicht.
  - `test/roles.db.test.ts` — der wichtigste Test im Gerüst: 12 Prüfungen gegen die echte Datenbank, ob die Laufzeitrolle wirklich so beschränkt ist wie gewollt (siehe Abschnitt 5).
  - `test/load-env.ts` — lädt vor den Datenbank-Tests die lokale Datei mit den Zugangsdaten und bricht laut ab, wenn sie fehlt.
  - `test/index.test.ts` — prüft die Auffindbarkeit des Pakets.
- *Stand:* Zugang `Platzhalter`, Rollenprüfung `fertig` (AP-014). Tabellen, Zeilen-Sicherheit und `withTenant` kommen mit AP-015.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) — das Fundament dafür liegt hier: eine Laufzeitrolle, die die Zeilen-Sicherheit nicht umgehen kann. Regel 7 (Event-Log unveränderlich) wird hier später über Rechte erzwungen.

### `packages/modules` — die Fachmodule

- *Wofür:* Hier entstehen später die einzelnen Stationen: `voice` (Telefon-KI), `printing` (Bon-Druck), `fiscal` (Kasse/TSE), `kitchen` und andere. Noch gibt es **kein einziges** Modul.
- *Was drin ist:*
  - `README.md` — die Grenzregel in Worten.
  - `__fixtures__/alpha`, `bravo`, `charlie`, `delta` — **absichtlich falsche und richtige Beispiele**, kein echter Code. `alpha` benutzt `bravo` (verboten: Modul greift auf Modul zu), `delta` greift auf eine Datei außerhalb der erlaubten Pakete zu (verboten), `charlie` benutzt den Kern (erlaubt).
  - `test/module-boundary.test.ts` — lässt die Bauaufsicht über diese Beispiele laufen und erwartet: zwei Verstöße erkannt, beim erlaubten Beispiel keiner.
- *Stand:* `Platzhalter` (AP-014), die Grenzprüfung selbst ist `fertig`.
- *Regeln:* Regel 2 (Modulgrenze) — hier wird sie bewiesen. Warum das so wichtig ist, steht in Abschnitt 4.

---

## 4. Die Werkzeuge drumherum

**Die lokale Datenbank (`docker-compose.yml`, `docker/postgres/init/20-fluvo-roles.sh`).** Eine PostgreSQL-Datenbank mit PostGIS (Erweiterung für Landkarten-Daten, gebraucht für Liefergebiete) läuft in Docker, einem abgeschlossenen Kasten auf deinem Rechner. Sie ist nur von deinem Rechner aus erreichbar. Beim allerersten Start legt das Einrichtungs-Skript zwei Benutzer (Rollen) an:

- **`fluvo_migrator` — der Bauleiter.** Ihm gehören Datenbank und Schränke, er darf Tabellen anlegen und umbauen. Er ist aber kein Allmächtiger: kein Superuser, darf die Zeilen-Sicherheit nicht umgehen, darf keine neuen Benutzer anlegen.
- **`fluvo_app` — das Personal im laufenden Betrieb.** Mit dieser Rolle arbeitet fluvo später jeden Tag. Sie besitzt nichts, darf nichts umbauen und vor allem: **Sie kann die Zeilen-Sicherheit nicht umgehen.**

*Warum diese Trennung so wichtig ist:* Die Zeilen-Sicherheit (Row-Level-Security, RLS) sorgt dafür, dass jede Zeile in der Datenbank einem Restaurant gehört und nur dieses Restaurant sie sieht. Aber PostgreSQL lässt den **Eigentümer** einer Tabelle standardmäßig an dieser Sperre vorbei. Würde fluvo im Betrieb als Eigentümer arbeiten, wäre die Sperre wie ein Schloss, zu dem jeder Kellner den Generalschlüssel hat. Ein einziger Programmierfehler, und Restaurant A sähe die Bestellungen und Kundennummern von Restaurant B. Mit der getrennten Laufzeitrolle greift die Sperre immer — auch wenn der Code an anderer Stelle einen Fehler macht. Das ist die zweite Hälfte von Regel 6: Mandantentrennung doppelt.

**Die Modulgrenzen-Prüfung (`.dependency-cruiser.cjs`, Befehl `pnpm depcruise`).** dependency-cruiser liest den Code und prüft, wer wen benutzt. Zwei Regeln: Ein Modul darf kein anderes Modul benutzen (`no-cross-module`), und ein Modul darf nur Kern, Datenformen und Datenbank-Zugang benutzen (`module-allowed-deps`).

*Warum das so wichtig ist:* Ohne diese Prüfung wachsen die Stationen mit der Zeit zusammen — die Telefon-KI greift „nur kurz" in den Drucker, der Drucker „nur kurz" in die Kasse. Nach einem Jahr kann man keine Station mehr austauschen, ohne alles andere mitzureißen, und ein Fehler im Drucker legt plötzlich die Kasse lahm. Die Regel zwingt jede Station, nur über die Küchenleitung (den Kern) zu sprechen. Weil ein Mensch so etwas beim Lesen leicht übersieht, prüft es eine Maschine bei jedem Lauf.

**Die Typprüfung (`tsconfig.base.json`, Befehl `pnpm typecheck`).** TypeScript prüft vor dem Ausführen, ob die Datenformen zusammenpassen — etwa, dass niemand einen Text dorthin gibt, wo ein Centbetrag erwartet wird. Sie ist auf die strengste Stufe gestellt.

**Die Tests (`vitest.config.ts`, Befehle `pnpm test` und `pnpm test:db`).** Vitest führt die Tests aus. Es gibt zwei Gruppen: schnelle Tests ohne Datenbank (`pnpm test`) und Tests gegen die echte Datenbank (`pnpm test:db`). Läuft die Datenbank nicht, schlagen die Datenbank-Tests **laut** fehl, statt sich still zu überspringen.

**Die Formatierung (`.prettierrc`, Befehle `pnpm format` und `pnpm format:check`).** Prettier rückt den Code einheitlich ein, damit niemand über Leerzeichen streitet.

**Der Werkzeugkasten an der Wurzel (`package.json`, `pnpm-workspace.yaml`).** pnpm verwaltet die Pakete und bündelt alle Befehle; die Datenbank startest du mit `pnpm db:up`. Wie das im Einzelnen geht, steht in `docs/entwicklung.md`. Die Zugangsdaten liegen in einer lokalen Datei, die nie ins Repo kommt; im Repo liegt nur eine Vorlage mit den Namen (`.env.example`).

Die Werkzeuge unter `tools/` (Cockpit, Konzept-Seiten) gehören zum Arbeitssystem rund um fluvo, nicht zum Produkt, und sind hier nicht beschrieben.

---

## 5. Die Sicherheitsnetze

Die Zahlen stammen **laut AP-014** (Prüfung vom 2026-09-23). Für diese Übersicht wurden die Tests **nicht** erneut laufen gelassen.

**Schnelle Tests (`pnpm test`) — 8 von 8 grün laut AP-014:**

| Test | Was er beweist |
|---|---|
| Kern, Datenformen, Datenbank-Zugang auffindbar (3 Tests) | Jedes Paket ist unter seinem Namen erreichbar — die Leitungen sind verlegt. |
| Server antwortet auf `/health` (1 Test) | Der Server startet und antwortet. |
| Modulgrenze (4 Tests) | Die Prüfregeln existieren, erkennen beide Arten verbotener Zugriffe und lassen den erlaubten Zugriff auf den Kern durch. |

**Datenbank-Tests (`pnpm test:db`) — 12 von 12 grün laut AP-014.** Alle verbinden sich als Laufzeitrolle `fluvo_app` und beweisen:

- Sie hat keine Sonderrechte: kein Superuser, darf die Zeilen-Sicherheit nicht umgehen, keine Benutzer und keine Datenbanken anlegen.
- Sie besitzt weder die Datenbank noch das Schema `public` (Schema = ein Schrank in der Datenbank, in dem die Tabellen stehen).
- Sie kann keine Tabelle und kein Schema anlegen und nicht in die Landkarten-Referenztabelle schreiben.
- Ohne gesetztes Restaurant (`app.tenant_id`) gibt es einen Fehler statt eines stillen Leerwerts — wichtig, damit später keine Abfrage „aus Versehen ohne Restaurant" läuft.
- Der Bauleiter `fluvo_migrator` existiert und ist ebenfalls beschränkt.
- PostGIS ist da, und nur das Nötige davon (keine überflüssigen Zusätze).

**Zusätzlich laut AP-014:** Typprüfung, Formatprüfung und Modulgrenzen-Prüfung grün; Sicherheitsprüfung der Abhängigkeiten ohne Befund; ein frischer Klon des Repos läuft durch.

**Was die Netze noch nicht abdecken:** Es gibt noch keinen Zwei-Restaurant-Test (Restaurant A sieht B nicht), weil es noch keine Tabellen gibt. Es gibt noch keine Messung, wie viel Code die Tests abdecken. Beides ist für AP-015 fest eingeplant.

---

## 6. Was als Nächstes dazukommt

**AP-015 (Kern-Durchstich, vorgeschlagen — wartet auf die Abnahme von Zustandsmodell und Datenmodell-Ausschnitt und auf deine Code-Ansage)** möbliert den Rohbau zum ersten Mal. Geplant ist: die Datenformen für Speisekarte, Liefergebiete, Öffnungszeiten und Bestellungen; die ersten Tabellen mit Zeilen-Sicherheit und dem Zugang `withTenant`; eine Preisrechnung in Cent; die Zustandsmaschine nach ADR 0015; und `createOrder`, das eine Bestellung prüft, anlegt und unveränderlich ins Event-Log schreibt. Alles testgetrieben, mit Zwei-Restaurant-Test je Tabelle. Danach kann die Telefon-KI (Stufe 2) echte Bestellungen anlegen.

---

## 7. Glossar

- **Abhängigkeit** — ein fremder Programmbaustein, den fluvo benutzt (z. B. Fastify, Zod).
- **Datenbank-Rolle** — ein Benutzer der Datenbank mit festgelegten Rechten.
- **dependency-cruiser** — Werkzeug, das prüft, welcher Code-Teil welchen anderen benutzt; bei fluvo die Bauaufsicht für die Modulgrenze.
- **Docker** — Programm, das andere Programme (hier die Datenbank) in einem abgeschlossenen Kasten auf deinem Rechner laufen lässt.
- **drizzle-kit** — Werkzeug, das Migrationen erzeugt und ausführt.
- **Endpunkt** — eine Adresse am Server, die man aufrufen kann (z. B. `/health`).
- **Event-Log** — das Bestellbuch, in das jede Änderung einer Bestellung als neue Zeile geschrieben und nie verändert wird.
- **Fastify** — schlanker Baukasten für den Server.
- **Logger** — das Protokoll, das ein Programm im Betrieb mitschreibt.
- **Migration** — ein nummerierter Bauschritt, der die Struktur der Datenbank ändert.
- **Modul** — eine Station von fluvo (Telefon, Druck, Kasse …), die nur über den Kern mit anderen spricht.
- **Monorepo** — ein einziges Code-Lager, in dem alle Pakete von fluvo zusammen liegen.
- **Paket** — ein abgegrenzter Teil des Codes mit eigenem Namen (z. B. `@fluvo/core`).
- **Platzhalter** — eine leere Hülle, die nur beweist, dass der Ort existiert.
- **PostGIS** — Erweiterung der Datenbank für Landkarten-Daten, gebraucht für Liefergebiete.
- **PostgreSQL** — die Datenbank von fluvo.
- **Prettier** — Werkzeug, das den Code einheitlich formatiert.
- **Row-Level-Security (RLS), Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile einem Restaurant zuordnet und nur diesem zeigt.
- **Schema** — ein Schrank in der Datenbank, in dem Tabellen stehen; bei fluvo heißt er `public`.
- **Superuser** — Datenbank-Benutzer mit allen Rechten; fluvo nutzt ihn nur bei der Ersteinrichtung.
- **Tenant** — ein Mandant, also ein Restaurant, das fluvo nutzt.
- **Typprüfung** — automatische Kontrolle vor dem Ausführen, ob die Datenformen zusammenpassen.
- **TypeScript** — die Programmiersprache von fluvo.
- **Vitest** — Werkzeug, das die Tests ausführt.
- **`withTenant`** — geplanter einziger Zugang zur Datenbank, der vor jeder Abfrage festlegt, für welches Restaurant gearbeitet wird (kommt mit AP-015).
- **Zod** — Werkzeug, das Daten mit einer festen Vorlage vergleicht und Unpassendes abweist.

---

## 8. Änderungsverlauf

| Datum | AP | Was sich im Code geändert hat |
|---|---|---|
| 2026-10-06 | AP-014 | Erste Fassung: Gerüst mit vier Pakethüllen, Modulgrenzen-Prüfung, lokaler Datenbank mit zwei Rollen und Prüfkette beschrieben (Code-Stand `de0477b`). |

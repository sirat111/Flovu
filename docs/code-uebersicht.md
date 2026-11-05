# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-05 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — in zwei Minuten sehen, welche Teile es gibt, wofür sie da sind, wie sie zusammenhängen und was fertig ist.
- Hier steht **kein Verlauf** (wann was dazukam): den findest du in den AP-Dateien und in Git.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen**, **Preise rechnen** (fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen** — egal ob von Telefon-KI oder von Hand (Regel 3), mit Prüfung von Liefergebiet, Mindestwert und Öffnungszeit. Ein **Server mit Anmeldung** (registriertes Tablet + PIN) liefert die **Annahme-App** mit drei Seiten: **Übersicht** (offene Bestellungen quittieren, beenden, stornieren), **„Heute"** (alle Bestellungen des Geschäftstags mit Suche und Verlauf) und **„Neue Bestellung"** (bis zu drei Zettel nebeneinander, Artikelsuche, Extras, Abholung/Mitnehmen/Lieferung). Jede Summe rechnet nur der Server; die Annahme kann einen **Gesamtpreis von Hand** setzen, der berechnete Wert bleibt daneben sichtbar. Fällt Netz oder Server aus, sagt die App **„auf Papier aufnehmen"** und sperrt die Knöpfe. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)). **Noch nicht da:** Bon-Druck, Telefon-Anschluss, Zwischenschritte Küche/unterwegs, eine Oberfläche für Personen und Geräte, ein echter Mail-Dienst und der Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    WEBSTAFF["apps/web-staff — die Annahme-App"]
    API["apps/api — der Server mit Türsteher"]
    CORE["packages/core — der Kern"]
    SCHEMAS["packages/schemas — Datenformen"]
    DB["packages/db — Datenbank-Zugang"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL in Docker"]

    CLIENT -->|"HTTP + Cookie"| API
    WEBSTAFF -->|"same-origin · ruft /api"| API
    WEBSTAFF -->|"darf nur die Datenformen"| SCHEMAS
    API -->|"ruft Kern-Befehle"| CORE
    API -->|"withTenant · Ping"| DB
    CORE -->|"darf benutzen (ADR 0020)"| DB
    CORE --> SCHEMAS
    DB --> SCHEMAS
    MODULES -.->|"geplant"| CORE
    MODULES -.-> SCHEMAS
    MODULES -.-> DB
    DB -->|"einzige Tür, als fluvo_app"| PG
```

Gestrichelte Pfeile sind **geplant**. Der Kern darf die Datenbank benutzen, nie umgekehrt.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — prüft den Ausweis (Sitzung), bremst zu häufige Fragen, reicht die App ans Tablet und klingelt am Lager („seid ihr da?"). `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet, nimmt Bestellungen an, weiß, wohin geliefert wird. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit genau einer Tür** („für welches Restaurant kommst du?"). `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche). `apps/web-staff` ist der **Arbeitsplatz am Tresen**.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- *Wofür:* Die einzige Tür von außen. Er prüft jede Anfrage, nimmt Restaurant, Rolle und Person aus der Sitzung und reicht an den Kern weiter. Fehlte er, gäbe es keinen Weg vom Tablet zu den Daten.
- *Was drin ist:* Server-Start (`pnpm serve`, HTTPS fürs Tablet) und alle Routen unter `/api`; strenge Sicherheits-Regeln an den Browser (CSP, enge CORS-Liste, Herkunftsprüfung) und das ans Gerät gebundene Sitzungs-Cookie (höchstens 24 Stunden); ein Protokoll, das nur IDs und Fehlertyp notiert, nie Inhalte (Regel 8); **Drosseln** gegen zu häufige Anfragen (429 mit Wartezeit, je Serverprozess, kein Redis); die offene **Erreichbarkeitsprüfung** `GET /api/health`, die bei stummer Datenbank „gestört" meldet und das Tablet auf Papier umstellt. Dazu die noch stumme Mail-Steckdose (Regel 10) und die Vorführung `pnpm demo` samt Testdaten `pnpm seed` / `pnpm seed:closed`.
- Restaurant, Rolle und Person kommen immer nur aus der Sitzung; jeder Suchbegriff steht im Körper der Anfrage, nie in der Adresse. Die Kassier-Wege sind bewusst nicht eingehängt (ADR 0033).
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (keine Personendaten in Adressen und Protokoll).

### `apps/web-staff` — die Annahme-App

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was etwas kostet und welcher Stand gilt, entscheidet der Server.
- *Was drin ist:* der Weg vor der Arbeit (Tablet einrichten, PIN, Personenwechsel) und die angemeldete Hülle mit den Knöpfen für neue Bestellungen; die **Drähte zum Server** (10 Sekunden Zeitlimit, jede Antwort mit Zod geprüft, jeder Stolperer ein klares Ergebnis statt Absturz); der **Verbindungszustand** als Ampel (online / wird geprüft / offline / gestört) mit dem Grundsatz „kein Netz → auf Papier", ohne Warteschlange und ohne Nachsenden ([ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md), [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md)).
- *Die drei Seiten:* **Übersicht** — offene Bestellungen in Spalten mit Symbolen, Quittieren/Beenden/Stornieren mit Rückfrage und Pflichtgrund; bei Ausfall sind alle Befehlsknöpfe gesperrt und sagen den Grund. Eine Lieferung ohne Straße/Hausnummer trägt „Adresse nachtragen"; die Adresse trägt man im Detailblatt nach (danach am Tablet nicht mehr korrigierbar). **„Heute"** — alle Bestellungen des Geschäftstags mit Filtern und Suche (Rufnummern-Ende fragt den Server), ohne Tagessumme (ADR 0033), mit Verlaufsblatt ohne Beträge. **„Neue Bestellung"** — bis zu drei Zettel nebeneinander, Artikelsuche, Positionsblatt (Größe, Extras, Notiz; ein Gericht in einzelne Stücke teilbar), Lieferadresse mit Ortsauswahl und Straßenvorschlägen (© OpenStreetMap, ADR 0029). Der Zettel zeigt immer nur Beträge, die der Server gerechnet hat; ohne aktuelle Server-Antwort steht keine Summe da. Der **Gesamtpreis von Hand** ist ein Knopf an der Summe; die App wandelt die Eingabe nur in Cent um, rechnet nie selbst. Ist geschlossen, nennt die Seite, wann wieder geöffnet wird, und sperrt das Anlegen. Am Tablet quer steht die Seite **fest wie eine App**; geht die Tastatur auf, zeigt sie nur noch Suchfeld, Treffer und den kompakten Zettel, damit nichts unter dem Finger verrutscht. Ein **Tipp-Schutz** verhindert, dass der zweite Tipp eines Doppeltipps einen ungesehenen Knopf trifft. Angelegt wird mit **Idempotenz-Schlüssel** je Zettel ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)); Entwürfe liegen nur im Arbeitsspeicher, höchstens bis Tagesende ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)).
- *Starten:* `pnpm --filter @fluvo/web-staff dev`; `pnpm serve` liefert die gebaute App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 4 (nur vorwärts); Regel 5 (der Zettel rechnet nie); Regel 8 (Suchbegriffe und Kundendaten nie in Adresse, Speicher oder Protokoll); Regel 9 (Karte und Orte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin geliefert wird, was zu „heute" gehört. Fehlte er, müsste jede Tür eigene Regeln haben.
- *Was drin ist:* **Preise & Karte** (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen gegen Tippfehler). **Die eine Rechnung** `quoteOrder`, die nur liest, und das Urteil „wird angenommen?" — `createOrder` und die Vorschau nutzen beide genau diese Teile ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)), sonst könnte die Vorschau einen anderen Betrag zeigen als der Beleg. **Zwei Preis-Ausnahmen**, beide nur durch eine angemeldete Person (nie KI, Gerät oder System): Mindestwert-Ausnahme und Gesamtpreis von Hand ([ADR 0048](decisions/0048-preis-ausnahme-merkmal-im-anlege-ereignis.md)); beim gesetzten Preis rechnet der Server trotzdem selbst und hält beide Beträge im Protokoll fest. **Bestellung annehmen** (ein Eingang, Wiederholung mit gleichem Schlüssel gibt dieselbe Bestellung), Zone über PLZ und Ortsteil. **Öffnungszeit** — eine Prüfung für alle Bestellarten, die „offen" und „wann wieder" aus derselben Regel gibt. **Orte und Straßen** als Auswahlhilfe. **Lesewege** für Vorschau, Detail, Übersicht, „Heute" und Verlauf (Verlauf nie mit Beträgen). **Zustand & Ändern** — die Zustandsmaschine an einer Stelle, nur vorwärts. **Adresse nachtragen** bei offener Lieferung (ohne Ort/Zone/Summe zu ändern, ohne die Adresse zu protokollieren). **Ruht** (ADR 0033): Schicht- und Kassensturz; in Betrieb nur der geldfreie Tagesabschluss. Uhr, IDs und Zufall werden hereingereicht, damit alles testbar ist.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung" ein bisschen anders verstehen.
- *Was drin ist:* Grundformen (Geld als `Cents`, das Protokoll-Ereignis, Idempotenz-Schlüssel), Karte und Bestellung samt der Regel „nur eine Person darf den Mindestwert erlassen, einen Preis setzen oder Straße und Hausnummer offen lassen", Öffnungszeiten mit 14-Tage-Vorausblick und die Formen aller Routen — darunter die **eine Definition der Rechnung**, von der der Kern seine Typen bezieht.
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (kein Rufnummern-Feld in Liste oder Suchantwort, keine Beträge im Verlauf).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank. Fehlte sie, könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:* `withTenant` — die eine Tür: Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Der Pool offener Leitungen mit Zeitgrenzen. `ping` — die Mini-Abfrage für die Erreichbarkeitsprüfung (bewusst ohne `withTenant`, da sie keine Tabelle liest). Der Schreiber fürs Ereignis-Log und die Migrationen 0000–0018 (jede Tabelle mit Zeilen-Sicherheit und spaltengenauen Rechten, nirgends Löschen für die Laufzeitrolle). In der Datenbank steht in `total_cents` immer das, was der Kunde zahlt; drei Prüfregeln garantieren, dass eine Summe entweder gekennzeichnet gesetzt oder exakt Warenwert + Liefergebühr ist.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen (Telefon, Druck, Küche). Heute gibt es **noch kein Modul**, nur die Grenzregel mit Beispielen und Test.
- *Regeln:* Regel 2 — ein Modul darf nur `core`, `schemas`, `db` benutzen.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker:** echtes PostgreSQL, gestartet mit `pnpm db:up`. Tests laufen mit der Laufzeitrolle `fluvo_app`, damit die Zeilen-Sicherheit wirklich greift.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright im echten Browser (`pnpm test:e2e`, u. a. als Android-Tablet), axe für Barrierefreiheit. DB- und Browser-Tests nie gleichzeitig — sie teilen sich eine Datenbank.
- **Modulgrenzen-Prüfung** (`pnpm depcruise`) schlägt an, wenn ein Baustein etwas importiert, das er nicht darf. **Prozess-Spuren-Prüfung** (`pnpm check:traces`) hält AP-Nummern und Prüfer-Namen aus dem Code fern. **Prettier** richtet allen Text einheitlich aus.
- **`pnpm check`** fährt alle Prüfungen nacheinander (Typen, Lint, Spuren, Modulgrenzen, Formatierung, Tests, DB-Tests); dieselbe Kette läuft bei GitHub für jeden Pull Request.
- **Vorführung `pnpm demo`** spielt Anmeldung, Bestellen, Beenden, Suchen, Tagesliste, Verlauf, Karte, Orte, Vorschau und den Gesamtpreis von Hand mit erfundenen Daten über die echten Routen durch. **Am Gerät:** `pnpm seed`, dann `pnpm serve`, die App per HTTPS am Tablet öffnen; einen Ausfall probiert man, indem man WLAN abschaltet oder die Datenbank stoppt.

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; jede Tabelle hat Zeilen-Sicherheit. Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung und Drosseln:** PIN-Sperre, Einladung nur einmal, zu viele Versuche enden mit 429.
- **Keine Personendaten nach außen:** Protokoll, Listen und Verlauf ohne Rufnummer, Suchbegriff oder Personen-ID; ein Mitschnitt aller App-Anfragen belegt, dass nichts davon in Adresse oder Browser-Speicher landet.
- **Summe nur vom Server:** Vorschau und angelegte Bestellung rechnen gleich; ohne aktuelle Antwort steht nie ein Betrag da; bei Lieferung ohne Ort nur der Warenwert; nach Ablehnung oder Störung bleibt keine alte Summe stehen.
- **Öffnungszeit:** Ist geschlossen, lehnt der Kern jede Bestellart gleich ab, auch über Mitternacht und Zeitumstellung; die Vorschau nennt „geschlossen" mit der nächsten Öffnung.
- **Gesamtpreis von Hand:** KI, Gerät und System können keinen Preis setzen; die Datenbank weist eine Summe ab, die weder gekennzeichnet gesetzt noch exakt berechnet ist; das Protokoll hält beide Beträge und die Person fest; der Verlauf enthält nie Beträge.
- **Genau einmal anlegen:** derselbe Entwurf ergibt höchstens eine Bestellung, auch bei Wiederholung; nach unklarem Ausgang geht genau derselbe Inhalt erneut hinaus.
- **Adresse nachtragen:** nur eine Person kann ohne Straße/Hausnummer anlegen; bei zwei Geräten gewinnt eines, das andere überschreibt nichts; weder Ereignis noch Verlauf enthalten die Adresse.
- **Tablet-Oberfläche:** Tipp-Schutz und Zurück-Taste verhindern Doppel-Anlagen; am Tablet quer rollen nur Treffer, Positionen und Kunden-Schritt, nichts verschiebt sich unter dem Finger; axe ohne Verstoß.
- **Kein Netz:** die Ampel geht nur nach gelungener Prüfung zurück auf online; offline oder gestört gibt es keine Summe, keine Suche, keine Anlage und keinen Preis-Knopf; nach der Rückkehr wird nichts von selbst gesendet.
- **Zustand und Heute:** nur Vorwärts-Übergänge; Quittieren wirkt einmal; „Heute" stimmt auch an Tagesgrenze und Zeitumstellung.

Bewusst offen (von Sirat akzeptiert): Drosseln nur je Serverprozess (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). **Noch Platzhalter:** Für „ohne Zwiebeln" fehlt ein eigenes Feld (geht über die Notiz); eine getippte Adresse lässt sich noch nicht „merken"; eine nachgetragene Adresse lässt sich am Tablet nicht mehr korrigieren. **Nur geplant:** Bon-Druck, Telefon-Anschluss, Zwischenschritte der Zustandsmaschine (Küche/unterwegs), eine Oberfläche für Stammdaten, Personen und Geräte, ein echter Mail-Dienst, der Löschweg für Personendaten und die Härtung vor dem Internet.

---

## 7. Glossar

- **Adresse nachtragen** — Straße und Hausnummer einer offenen Lieferung nachträglich eintragen; der Ort stand schon fest, darum bleibt die Summe gleich.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **degraded (gestört)** — fluvo antwortet, aber die Datenbank nicht; für die Annahme wie offline.
- **Drossel (Rate-Limit)** — Zählung, die zu viele Anfragen bremst (429 mit Wartezeit).
- **Entwurf** — der Inhalt einer Eingabe am Tablet, ohne berechnete Preise, nur im Arbeitsspeicher.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis und Quelle des Verlaufs.
- **Erreichbarkeitsprüfung (Health)** — kurze Frage des Tablets an den Server „bist du samt Datenbank da?".
- **fluvo_app** — die Laufzeitrolle der Datenbank; sie kann die Zeilen-Sicherheit nicht umgehen.
- **Geschäftstag** — bis zur Tagesgrenze (Standard 04:00) zählt alles zum Vortag; offene Eingaben leben höchstens bis zu seinem Ende.
- **Gesamtpreis von Hand** — ein Betrag, den eine angemeldete Person statt der berechneten Summe setzt; die berechnete bleibt daneben gespeichert.
- **Geschlossen / Öffnungszeit** — ob gerade geöffnet ist; der Kern prüft es für alle Bestellarten gleich und zeigt sonst, wann wieder geöffnet wird.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt geschickte Aktion erkannt und nur einmal ausgeführt wird.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Mindestwert-Ausnahme** — eine Lieferung unter dem Mindestbestellwert, die eine Person bewusst trotzdem anlegt; steht im Protokoll.
- **Preis-Ausnahme** — Oberbegriff für Mindestwert-Ausnahme und Gesamtpreis von Hand: nur eine angemeldete Person darf sie auslösen, und sie steht im Protokoll.
- **PWA / Service Worker** — Web-App, die sich wie installiert öffnet; der Service Worker speichert nur die App-Hülle, nie Bestelldaten.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest; `createOrder` und Vorschau nutzen sie beide.
- **Quittieren** — „gesehen, ich kümmere mich": Häkchen an einer offenen Bestellung, kein neuer Status.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **same-origin** — App und Server von derselben Web-Adresse; das Sitzungs-Cookie geht mit.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; höchstens 24 Stunden.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Tipp-Schutz** — ein Fingertipp zählt nur, wenn er im Blatt oder in der Liste auch aufgesetzt hat; der zweite Tipp eines Doppeltipps zählt nie.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2).
- **Verbindungszustand (Ampel)** — online, wird geprüft, offline oder gestört; bei offline und gestört wird auf Papier gearbeitet.
- **Vorschau** — zeigt vor dem Anlegen Summe, Gebühr, Mindestwert und ob angenommen würde; legt nichts an.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone** — Liefergebiet über PLZ und Ortsteil, mit Gebühr und Mindestwert; die Werte kommen vom Server.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants, der beweist, dass keines die Daten des anderen sieht.

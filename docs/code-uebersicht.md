# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-13 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — in zwei Minuten sehen, welche Teile es gibt, wofür sie da sind, wie sie zusammenhängen und was fertig ist.
- Hier steht **kein Verlauf**: der steht in den AP-Dateien und in Git.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen**, **Preise rechnen** (fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, egal ob von Telefon-KI oder von Hand (Regel 3), mit Prüfung von Zone, Mindestwert, Öffnungszeit, Wunschzeit und Pflicht-Auswahl. Ein Tablet wird über **Link oder Code** eingerichtet; danach wählt man den **Bereich** Annahme oder Inhaber, beide mit Person + PIN. Im **Inhaberbereich** pflegt der Inhaber Karte, Lieferzonen, Öffnungszeiten, Mitarbeiter und Geräte, schließt den Tag ab und liest das Protokoll. Fällt Netz oder Server aus, heißt es **„auf Papier aufnehmen"**. **fluvo kassiert vorerst nicht** (ADR 0033). Jede Bestellung schreibt ihre Ereignisse in ein **Postfach**, das ein **Verteiler** an Fachmodule zustellt; das erste ist der **Bon-Druck**. **Noch nicht da** (§6): der Abhol-Weg des Druckers, Telefon, KI-Schalter, Zwischenschritte Küche/unterwegs, Mail-Dienst, Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    WEBSTAFF["apps/web-staff"]
    API["apps/api — Türsteher"]
    CORE["packages/core — Kern"]
    SCHEMAS["packages/schemas"]
    DB["packages/db"]
    MODULES["packages/modules/printing"]
    PG["PostgreSQL in Docker"]

    CLIENT -.->|"HTTP + Cookie"| API
    WEBSTAFF -->|"ruft /api"| API
    WEBSTAFF --> SCHEMAS
    API -->|"Kern-Befehle · Verteiler-Takt"| CORE
    API --> DB
    CORE -->|"ADR 0020"| DB
    CORE -->|"Ereignisse"| MODULES
    CORE --> SCHEMAS
    DB --> SCHEMAS
    MODULES --> CORE
    MODULES --> SCHEMAS
    MODULES --> DB
    DB -->|"als fluvo_app"| PG
```

Der gestrichelte Client ist **geplant**; der Kern darf die Datenbank benutzen, nie umgekehrt.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher**, der im Takt den **Verteiler** ruft; `packages/core` die **Küchenleitung**; `packages/schemas` das **Formular-Set**; `packages/db` das **Lager mit einer Tür**; `packages/modules` die **Stationen** (gebaut ist der Drucker); `apps/web-staff` der **Arbeitsplatz am Tresen** mit Tür ins **Büro des Inhabers**.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- *Wofür:* Die einzige Tür von außen: prüft jede Anfrage, nimmt Restaurant, Rolle und Person aus der Sitzung und reicht an den Kern weiter. Ohne ihn kein Weg vom Tablet zu den Daten.
- *Was drin ist:* Server-Start (`pnpm serve`, HTTPS fürs Tablet); strenge Browser-Sicherheitsregeln und das gerätegebundene Sitzungs-Cookie (max. 24 Stunden); ein Protokoll nur aus IDs und Fehlertyp (Regel 8); **Drosseln** gegen zu häufige Anfragen (429, je Serverprozess, kein Redis) — vor Anmeldung, Personensuche und Einlösen bremst eine erste Stufe schon je Absender-Adresse, noch vor Datenbank und PIN; abgewiesene Betreiber-Schlüssel zählt er eigens; die **Erreichbarkeitsprüfung** `GET /api/health`. Hier läuft auch der **Verteiler-Takt** (`dispatch-loop.ts`): eine Schleife neben den Routen, kein eigener Dienst, die den Kern-Verteiler aufruft; `modules.ts` meldet das Druck-Modul an.
- *Routen:* `orders.ts` für alles rund um die Bestellung samt Ausfall-Lesestand. `invitations.ts` löst den Einrichtungs-Link ein, setzt den Inhaber-PIN und registriert das Tablet ([ADR 0050](decisions/0050-anmeldung-bereichswahl-geraeteeinrichtung.md)); den Link erzeugt im Piloten der Betreiber. Hinter dem **Inhaber-Türsteher** `requireOwner` (sonst 403) stehen die Routen für Karte, Zonen, Öffnungszeiten, Personen und Geräte, Tageszahlen und Protokoll. „Von der Karte nehmen" darf auch die Annahme. Kassieren fehlt.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (Suchbegriffe und Namen nie in Adresse oder Protokoll).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was kostet und welcher Stand gilt, entscheidet der Server. Sie ist aus kleinen Bausteinen je Bildschirm und Schritt gebaut.
- *Vor der Arbeit:* die **Einrichtungsseite** (`activation/`), die **Bereichswahl** (`area/`, gibt keine Rechte), dann Person + PIN mit sichtbarer PIN-Sperre.
- *Grundausstattung:* jede Server-Antwort mit Zod geprüft; die **Verbindungs-Ampel** „kein Netz → auf Papier", ohne Warteschlange ([ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md)); die **App-Aktualisierung** (`pwa/`) stört nie eine offene Eingabe. Der **Ausfall-Lesestand** (`outage/`, [ADR 0051](decisions/0051-offline-lesestand-annahme-indexeddb.md)) legt offene Bestellungen ohne Name und Rufnummer in den Gerätespeicher: nach Neustart ohne Netz lesbar, nichts tun.
- *Die Annahme:* **Übersicht** (dringendste oben; Quittieren, Beenden, Stornieren, Notiz, Zeit umstellen, Adresse nachtragen); **„Bestellung ändern"** (`amend/`) als neue Fassung, bei der Unverändertes stehen bleibt; **„Heute"** (Filter, Suche, Verlauf ohne Beträge); **„Neue Bestellung"** (bis zu drei Zettel, Positionsblatt, Zone beim Namen, Straßenvorschläge, Dauer oder Vorbestellung). Beträge nur vom Server; angelegt mit **Idempotenz-Schlüssel** ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)); ein **Tipp-Schutz** fängt Doppeltipps ab.
- *Der Inhaberbereich* (`owner/`), erst beim Betreten nachgeladen: **Übersicht** (Tageszahlen, **Summe laut Bons**, offene Vortage); **Tagesabschluss** (Storno und „nicht abgeholt" je Person mit Namen, [ADR 0052](decisions/0052-namen-im-tagesabschluss.md); nichts schließt von selbst); **Speisekarte** (Gerichte, **Kategorien** mit eigenen **Größen** [ADR 0054](decisions/0054-groessen-je-kategorie.md), **Extras**, **Pflicht-Auswahl** [ADR 0055](decisions/0055-pflichtauswahl-am-gericht.md), Zutaten mit Ausgleich, **Umhängen**); **Lieferzonen** ([ADR 0053](decisions/0053-lieferzone-benannter-ortsteil.md)); **Öffnungszeiten** (mehrere Fenster, über Mitternacht, Urlaub); **Mitarbeiter und Geräte**; **Protokoll**.
- *Regeln:* Regel 2 (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 5 (die App rechnet nie); Regel 8 (keine Kundendaten in Adresse/Konsole); Regel 9 (Karte und Orte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin und bis wann geliefert wird, was die Karte enthält. Ohne ihn müsste jede Tür eigene Regeln haben.
- *Rechnen:* Positionen einfrieren, Aufpreise von Extras und Wahl, Liefergebühr, Mindestwert. **„Ohne" mit Ausgleich** ([ADR 0049](decisions/0049-ohne-zutaten-ausgleich.md)): eine weggelassene Zutat gleicht nur zugefügte Extras aus. **Die eine Rechnung** `quoteOrder` nutzen Anlegen, Vorschau und Ändern ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)). Mindestwert-Ausnahme und Gesamtpreis von Hand nur durch Angemeldete.
- *Bestellung:* annehmen (gleicher Schlüssel, dieselbe Bestellung); **Zone zuordnen** über PLZ und Zonennamen, nie geraten; Öffnungszeit für alle Arten gleich; ändern als neue Fassung, bei der unveränderte Positionen eingefroren bleiben und nur neue oder geänderte gegen die aktuelle Karte rechnen; die **Zustandsmaschine**, nur vorwärts.
- *Pflege:* Gerichte, Kategorien, Größen, Extras, Wahlgruppen, Zutaten, Lieferzonen, Öffnungszeiten, Personen und Geräte. Jeder Befehl prüft die Rolle selbst, protokolliert Änderungen nur mit IDs und archiviert statt zu löschen; alte Bestellungen bleiben unberührt, weil sie ihre Werte eingefroren tragen. Ein neuer PIN — beim Einlösen der Einladung oder durch den Inhaber — beendet sofort alle offenen Anmeldungen der Person (Grund `pin_reset`).
- *Karte importieren:* `plan-menu-import.ts` prüft vier CSV-Dateien und ergibt einen geordneten Plan oder alle Fehler auf einmal, ohne Datenbank; `import-menu.ts` schreibt einen geprüften Plan über dieselben Kartenbefehle in eine **leere** Karte ([ADR 0057](decisions/0057-speisekarte-import.md)). Aufgerufen wird beides über `pnpm onboard` (§4).
- *Ereignisse verteilen:* Der Verteiler `dispatch-pass.ts` liest je Restaurant die offenen **Postfach**-Einträge (`event_dispatch`) und gibt sie der Reihe nach an die Module (`entitlement.ts` schaltet frei, heute immer). Scheitert ein Modul, wird nur seine Wirkung zurückgerollt und erneut versucht; nach mehreren Versuchen endet der Eintrag als „failed", der Rest läuft weiter.
- *Lesewege:* Übersicht, „Heute", Verlauf (nie mit Beträgen), Ausfall-Lesestand, Tageszahlen und das **Inhaber-Protokoll**; Personalnamen kommen erst beim Lesen dazu, nur für den Inhaber.
- *Tagesabschluss* nur, wenn nichts Fälliges offen ist; ein abgeschlossener Tag nimmt keine Bestellung mehr an (`day_closed`), ein künftiger lässt sich nicht abschließen (`future_day`). **Ruht** (ADR 0033): Schicht und Kassensturz. Uhr, IDs und Zufall werden hereingereicht (testbar).
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung" anders verstehen.
- *Was drin ist:* Grundformen (Geld als `Cents`, Protokoll-Ereignis, Idempotenz-Schlüssel), Karte, Bestellung (nur die Auswahl, nie ein Betrag), Lieferzonen, Öffnungszeiten, Personen, Geräte und die Formen aller Routen — darunter die **eine Definition der Rechnung**.
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (kein Rufnummern-Feld in Listen, keine Beträge im Verlauf).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank; ohne sie könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:* `withTenant` — Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Der **Pool** wirft eine Leitung nach einem Fehler weg. Der Schreiber fürs Ereignis-Log legt in einem Schritt auch die **Postfach-Zeile** (`event_dispatch`) an, damit der Verteiler nie eines verpasst. Die Migrationen 0000–0038: jede Tabelle mit Zeilen-Sicherheit und spaltengenauen Rechten, nirgends Löschen für die Laufzeitrolle; dazu die **Druckauftrags-Tabelle** `print_jobs` (0037) mit dem Drucker als Gerät der Art `printer` und der Beendigungsgrund `pin_reset` für Anmeldungen (0038). Prüfregeln halten jede Summe gekennzeichnet oder exakt berechnet.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Die Stationen (Telefon, Druck, Küche), angehängt über die Ereignisse des Kerns. Die erste ist der **Bon-Druck** (`printing/`).
- *Druck-Modul:* meldet sich beim Verteiler an und reagiert auf „Bestellung angelegt". Es legt Druckaufträge nur an, wenn die Bestellung **quittiert** ist — das trifft die Handanlage, nicht eine rohe KI-Bestellung (Regel 3: am Merkmal, nicht am Kanal); gedruckt auf dem ältesten Drucker, doppeltes Zustellen schadet nichts. Weitere Teile bauen den Bon als Zeilen, setzen ihn in den einzigen Zeichensatz des Druckers um (Fremdschriften werden „?") und erzeugen die Star-Bondrucker-Befehle.
- *Was noch fehlt:* der Weg, über den der Drucker seine Aufträge **abholt und bestätigt** — dafür gibt es keine Route; sie sammeln sich in der Tabelle. Außerdem nur Erstdruck, kein Nachdruck.
- *Regeln:* Regel 2 (nur `core`, `schemas`, `db`, nie ein anderes Modul); Regel 8 (keine Personendaten in Fehlercodes).

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker:** echtes PostgreSQL (`pnpm db:up`); Tests laufen als `fluvo_app`, damit die Zeilen-Sicherheit greift.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright im Browser (`pnpm test:e2e`), axe für Barrierefreiheit. DB- und Browser-Tests nie gleichzeitig.
- **Wächter:** `pnpm depcruise` meldet verbotene Importe, `pnpm check:traces` hält AP-Nummern aus dem Code, eine **Größenbremse** (`tools/lint-limits/`) deckelt über ESLint Länge und Verschachtelung je Funktion (heutige Ausreißer eingefroren, nur schrumpfend); `pnpm test:coverage` misst die Abdeckung über alle Testprojekte; **Prettier** formatiert einheitlich.
- **Pilot-Werkzeuge:** `tools/db-guard/` bricht `pnpm db:reset` ab, sobald „pilot" im Spiel ist, damit Pilotdaten nie gelöscht werden; `tools/pilot-db/` sichert die Pilot-Datenbank (`pnpm db:backup`) und prüft an einer Kopie das Zurückspielen (`pnpm db:restore-check`); `pnpm tenant:create` legt ein echtes Restaurant mit leerer Karte an und stellt die erste Inhaber-Einladung aus, ohne etwas zu zerstören; `pnpm onboard` richtet ein Restaurant aus einem Kunden-Ordner mit fünf CSV-Dateien ein: prüfen, anlegen, Karte importieren, Inhaber einladen.
- **`pnpm check`** fährt alle Prüfungen; dieselbe Kette läuft bei GitHub je PR.
- **Vorführung:** `pnpm demo` spielt die wichtigsten Wege mit erfundenen Daten durch; am Gerät `pnpm seed`, dann `pnpm serve`.

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung und Rollen:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche enden mit 429, eine Code-Flut aus einer Quelle wird vor der Datenbank gebremst; ein neuer PIN beendet alle Anmeldungen der Person; Nicht-Inhaber bekommen 403; nach dem Inhaberbereich ist niemand still angemeldet.
- **Keine Personendaten nach außen:** Listen, Verlauf und Lesestand ohne Rufnummer; Namen sieht nur der Inhaber, nie ein Log.
- **Summe nur vom Server:** Vorschau, Anlegen und Ändern rechnen gleich; KI und Gerät setzen keinen Preis; die Datenbank weist jede ungekennzeichnete falsche Summe ab.
- **Kartenpflege:** kein Gericht verliert seinen letzten Preis, keine Wahlgruppe ihre letzte Option; Umhängen archiviert nur bestätigte Preise; ohne Pflicht-Wahl oder mit zwei aus einer Gruppe lehnt der Kern ab.
- **Zone und Zeit:** mehrdeutige Zonen nie geraten; geschlossen heißt jede Bestellart abgelehnt, auch über Mitternacht und Zeitumstellung; neue Öffnungszeiten stornieren keine Vorbestellung.
- **Genau einmal:** derselbe Entwurf ergibt höchstens eine Bestellung; bei gleichzeitigem Ändern oder Storno und Abschluss gewinnt genau eine.
- **Tablet und Netz:** keine Doppel-Anlage durch Doppeltipp; offline keine Summe und kein Befehl, danach nichts von selbst gesendet; der Lesestand übersteht einen Neustart, nach Abmelden weg; axe ohne Verstoß.
- **Zustand und Tag:** nur Vorwärts-Übergänge; „Heute" stimmt an Tagesgrenze und Zeitumstellung; der Tag schließt nicht bei Fälligem, ein geschlossener nimmt nichts mehr an (auch im Wettlauf), künftige Tage lassen sich nicht schließen.
- **Ereignisse und Druck:** jedes Ereignis bekommt seine Postfach-Zeile; ein scheiterndes Modul rollt nur seine Wirkung zurück und wird erneut versucht; Druckaufträge nur für quittierte Bestellungen, doppelte Zustellung legt keinen zweiten Bon an.

Bewusst offen (von Sirat akzeptiert): Drosseln nur je Serverprozess (Q52), keine TSE (Q2), Löschfristen und die rechtliche Prüfung von Lesestand und namentlicher Zählung (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). **Noch Platzhalter:** „KI und Annahmestopp" steht im Inhaberbereich nur als Hinweis; eine deaktivierte Person lässt sich nicht wieder aktivieren; der **Bon-Druck** legt Aufträge an, aber der Abhol-Weg fehlt. **Nur geplant:** Telefon, Zwischenschritte Küche/unterwegs, Mail-Dienst, Fehlermeldestelle (Sentry), Löschweg für Personendaten, Härtung vor dem Internet.

---

## 7. Glossar

- **Archivieren** — Entfernen ohne Löschen: die Zeile bleibt für Protokoll und alte Bestellungen, wird aber nicht mehr angeboten.
- **Ausfall-Lesestand** — Kopie der offenen Bestellungen im Gerätespeicher, nur zum Lesen, ohne Name und Rufnummer.
- **Ausgleich** — Betrag, den eine weggelassene Zutat von hinzugefügten Extras abzieht; vom Inhaber festgelegt.
- **Bereichswahl** — Startbildschirm Annahme oder Inhaber; die Rechte entscheidet die Rolle der Person.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **day_closed / future_day** — Abweisung einer Bestellung für einen abgeschlossenen Tag bzw. des Abschließens eines künftigen Tages.
- **Drossel (Rate-Limit)** — bremst zu viele Anfragen (429 mit Wartezeit).
- **Druckauftrag (print_jobs)** — eine Zeile je Bon, die auf den Drucker wartet; angelegt bei quittierter Bestellung.
- **Einrichtungs-Link / Geräte-Code** — richtet ein Tablet für ein Restaurant ein; der Link gilt einmal und läuft ab, der Code wird einmal gezeigt.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis, Quelle von Verlauf und Protokoll.
- **Fassung** — ein Stand der Positionen einer Bestellung; Ändern legt eine neue an, die alte bleibt.
- **fluvo_app** — Laufzeitrolle der Datenbank; umgeht die Zeilen-Sicherheit nicht und löscht nichts.
- **Geschäftstag** — bis zur Tagesgrenze (Standard 04:00) zählt alles zum Vortag.
- **Gesamtpreis von Hand** — Betrag, den eine angemeldete Person statt der Summe setzt; die berechnete bleibt gespeichert.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Größe** — gehört einer Kategorie (z. B. „Klein" bei allen Pizzen); den Preis je Größe hat jedes Gericht selbst.
- **Größenbremse** — Prüfung, die Funktionen nicht zu lang oder verschachtelt werden lässt; heutige Ausnahmen sind eingefroren und dürfen nur schrumpfen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelte Aktion nur einmal wirkt.
- **Inhaber-Protokoll** — Liste, wer wann was geändert hat; aus dem Ereignis-Log gelesen.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Pflicht-Auswahl (Wahlgruppe)** — z. B. „Nudelsorte": genau eine Option muss gewählt werden, mit festem Aufpreis.
- **Pool** — Vorrat offener Leitungen zur Datenbank, die Anfragen sich nacheinander ausleihen.
- **Postfach (event_dispatch) / Verteiler** — zu jedem Ereignis entsteht eine Postfach-Zeile; der Verteiler holt sie im Takt ab und gibt sie den Modulen; scheitert eines, wird erneut versucht.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest.
- **Quittieren** — „gesehen, ich kümmere mich": Häkchen an einer offenen Bestellung, kein neuer Status.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; höchstens 24 Stunden.
- **Summe laut Bons** — Summe der Bestellungen des Tages, nur angezeigt; fluvo kassiert nicht.
- **Tagesabschluss** — der Inhaber schließt den Geschäftstag, sobald nichts Fälliges offen ist; ohne Geld.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2).
- **Umhängen** — ein Gericht wechselt die Kategorie; Preise gleichnamiger Größen wandern mit, wegfallende nur nach Bestätigung.
- **Verbindungs-Ampel** — online, wird geprüft, offline oder gestört (Server da, Datenbank nicht); bei den letzten beiden: auf Papier.
- **Vorbestellung** — Bestellung mit Wunschzeit statt Dauer; der Server prüft, ob die Zeit geht.
- **Vorschau** — zeigt vor dem Anlegen Summe, Gebühr und ob angenommen würde; legt nichts an.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone** — Liefergebiet als benannter Ortsteil mit genau einer PLZ, eigener Gebühr und eigenem Mindestwert.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants; beweist, dass keines die Daten des anderen sieht.

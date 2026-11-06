# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-06 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — in zwei Minuten sehen, welche Teile es gibt, wofür sie da sind, wie sie zusammenhängen und was fertig ist.
- Hier steht **kein Verlauf** (wann was dazukam): den findest du in den AP-Dateien und in Git.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen**, **Preise rechnen** (fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen** — egal ob von Telefon-KI oder von Hand (Regel 3), mit Prüfung von Liefergebiet, Mindestwert, Öffnungszeit und Wunschzeit. Ein Tablet wird über einen **einmaligen Einrichtungs-Link** eingerichtet; danach wählt man den **Bereich** Annahme oder Inhaber, beide mit Person + PIN. Die **Annahme-App** hat drei Seiten: **Übersicht** (quittieren, ändern, Zeit umstellen, beenden, stornieren), **„Heute"** (Geschäftstag mit Suche und Verlauf) und **„Neue Bestellung"** (bis zu drei Zettel, Extras, „ohne"-Zutaten, Dauer oder Vorbestellung). Im **Inhaberbereich** gibt es bisher nur die Zutatenpflege. Jede Summe rechnet der Server. Fällt Netz oder Server aus, heißt es **„auf Papier aufnehmen"**; die offenen Bestellungen bleiben lesbar, auch nach einem Neustart. Neue App-Fassungen kommen von selbst aufs Tablet. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)). **Noch nicht da:** Bon-Druck, Telefon-Anschluss, Zwischenschritte Küche/unterwegs, Pflege von Karte, Personen und Geräten am Bildschirm, ein echter Mail-Dienst, der Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    WEBSTAFF["apps/web-staff — Annahme und Inhaberbereich"]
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

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — prüft den Ausweis (Sitzung), lässt nur den Inhaber ins Büro und bremst zu häufige Fragen. `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet, weiß, wohin und bis wann geliefert wird. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit genau einer Tür** („für welches Restaurant kommst du?"). `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche). `apps/web-staff` ist der **Arbeitsplatz am Tresen** mit einer Tür ins **Büro des Inhabers**.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- *Wofür:* Die einzige Tür von außen. Er prüft jede Anfrage, nimmt Restaurant, Rolle und Person aus der Sitzung und reicht an den Kern weiter. Fehlte er, gäbe es keinen Weg vom Tablet zu den Daten.
- *Was drin ist:* Server-Start (`pnpm serve`, HTTPS fürs Tablet) und alle Routen unter `/api`; strenge Sicherheits-Regeln an den Browser (CSP, enge CORS-Liste, Herkunftsprüfung) und das ans Gerät gebundene Sitzungs-Cookie (höchstens 24 Stunden); ein Protokoll, das nur IDs und Fehlertyp notiert, nie Inhalte (Regel 8); **Drosseln** gegen zu häufige Anfragen (429 mit Wartezeit, je Serverprozess, kein Redis); die offene **Erreichbarkeitsprüfung** `GET /api/health`.
- *Routen:* `routes/orders.ts` für alles rund um die Bestellung, darunter **Zeit lesen und umstellen** (`/api/orders/:id/time`) und der **Ausfall-Lesestand** (`GET /api/orders/outage-snapshot`). Die Inhaber-Routen (`routes/owner-menu.ts`, `routes/staff-admin.ts`) stehen hinter dem **Inhaber-Türsteher** `requireOwner`: alle außer der Rolle Inhaber bekommen 403 („kein Zutritt"). `routes/invitations.ts` löst den Einrichtungs-Link ein: setzt den Inhaber-PIN und registriert das Tablet ([ADR 0050](decisions/0050-anmeldung-bereichswahl-geraeteeinrichtung.md)). Den Link erzeugt im Piloten der Betreiber von Hand; die Mail-Steckdose ist noch stumm (Regel 10). Die Kassier-Wege sind bewusst nicht eingehängt (ADR 0033).
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (Suchbegriffe im Körper der Anfrage, nie in Adresse oder Protokoll).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was etwas kostet und welcher Stand gilt, entscheidet der Server.
- *Vor der Arbeit:* die **Einrichtungsseite** (`activation/`) — der Link steckt in dem Teil der Adresse, der nie zum Server geht; ohne Link steht nur ein ehrlicher Hinweis. Die **Bereichswahl** (`area/`) — Annahme oder Inhaber; die Wahl gibt keine Rechte, das Logo führt immer hierher zurück. Danach Person + PIN mit sichtbarer PIN-Sperre.
- *Grundausstattung:* die **Drähte zum Server** (10 Sekunden Zeitlimit, jede Antwort mit Zod geprüft); die **Verbindungs-Ampel** mit „kein Netz → auf Papier", ohne Warteschlange ([ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md), [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md)); die **App-Aktualisierung** (`pwa/`) — fragt alle fünf Minuten nach einer neuen Fassung und lädt sie erst, wenn nichts offen ist und eine halbe Minute niemand getippt hat; die Fassung steht klein in der Leiste. Der **Ausfall-Lesestand** (`outage/`, [ADR 0051](decisions/0051-offline-lesestand-annahme-indexeddb.md)): Solange Netz da ist, legt die App die offenen Bestellungen in den Gerätespeicher (IndexedDB), ohne Name und Rufnummer, Adresse ohne PLZ. Startet das Tablet ohne Netz neu, kann die Küche sie lesen, aber nichts tun. Gelöscht wird beim Abmelden, Neu-Einrichten und neuen Geschäftstag.
- *Die Annahme:* **Übersicht** — oben die dringendste Bestellung, darunter Spalten mit der Fälligkeit vom Server; Quittieren, Beenden, Stornieren, Notiz, Zeit umstellen, Adresse nachtragen. **„Bestellung ändern"** (`amend/`) — Karte und Zettel wie beim Anlegen; das Ergebnis ist eine neue Fassung, ein gesetzter Gesamtpreis entfällt mit Ansage. **„Heute"** — Filter und Suche, ohne Tagessumme, Verlauf ohne Beträge. **„Neue Bestellung"** — bis zu drei Zettel, Positionsblatt (Größe, Stücke, Extras, „ohne"-Zutaten, Notiz), Straßenvorschläge (© OpenStreetMap, ADR 0029), Zeit als Dauer aus dem Raster oder Vorbestellung. Der Zettel zeigt nur Beträge vom Server; ein **Gesamtpreis von Hand** wird nur in Cent umgewandelt. Angelegt wird mit **Idempotenz-Schlüssel** ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)); Entwürfe liegen nur im Arbeitsspeicher ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)). Ein **Tipp-Schutz** fängt Doppeltipps ab.
- *Der Inhaberbereich* (`owner/`): wird erst beim Betreten nachgeladen. Heute nur „Speisekarte" mit der **Zutatenpflege** je Gericht (Name und Ausgleich). Verlassen über das Logo beendet die Inhaber-Sitzung; Entwürfe der Annahme bleiben erhalten.
- *Starten:* `pnpm --filter @fluvo/web-staff dev`; `pnpm serve` liefert die gebaute App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 5 (die App rechnet nie); Regel 8 (Kundendaten nie in Adresse, Protokoll oder Konsole); Regel 9 (Karte und Orte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin und bis wann geliefert wird, was zu „heute" gehört. Fehlte er, müsste jede Tür eigene Regeln haben.
- *Was drin ist:* **Preise & Karte** (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen gegen Tippfehler). **„Ohne" mit Ausgleich** ([ADR 0049](decisions/0049-ohne-zutaten-ausgleich.md)): Reines Weglassen macht nicht billiger; eine weggelassene Zutat gleicht hinzugefügte Extras aus, höchstens bis zu deren Wert. **Die eine Rechnung** `quoteOrder`, die nur liest — `createOrder`, Vorschau und Ändern nutzen dieselben Teile ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)), sonst zeigte die Vorschau einen anderen Betrag als der Beleg. **Zwei Preis-Ausnahmen**, nur durch eine angemeldete Person: Mindestwert-Ausnahme und Gesamtpreis von Hand ([ADR 0048](decisions/0048-preis-ausnahme-merkmal-im-anlege-ereignis.md)). **Bestellung annehmen** (gleicher Schlüssel, dieselbe Bestellung), Zone über PLZ und Ortsteil, **Öffnungszeit** für alle Bestellarten gleich. **Zeit** (`order-time.ts`): Raster je Bestellart, Fälligkeit und das Urteil über eine Wunschzeit; `reschedule-order.ts` stellt um, nur offen, nur heute, nie rückwärts. **Ändern:** `amendOrder` schreibt eine neue Fassung, `changeOrderNote` nur die Notiz; kein Kundentext gelangt ins Protokoll. **Zustand** — die Zustandsmaschine, nur vorwärts. **Zutatenpflege** (`menu-ingredient-commands.ts`): anlegen, ändern, archivieren, jede Änderung im Protokoll, alte Bestellungen unberührt. **Lesewege** für Vorschau, Detail, Übersicht, „Heute", Verlauf (nie mit Beträgen) und den Ausfall-Lesestand (`outage-orders.ts`, liest Name und Rufnummer gar nicht erst). **Ruht** (ADR 0033): Schicht- und Kassensturz. Uhr, IDs und Zufall werden hereingereicht, damit alles testbar ist.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung" ein bisschen anders verstehen.
- *Was drin ist:* Grundformen (Geld als `Cents`, das Protokoll-Ereignis, Idempotenz-Schlüssel), Karte samt Zutaten, Bestellung samt Wunschzeit und weggelassenen Zutaten (nur die Auswahl, nie ein Betrag), die Regel „nur eine Person darf den Mindestwert erlassen, einen Preis setzen oder Straße und Hausnummer offen lassen", Öffnungszeiten und die Formen aller Routen — darunter die **eine Definition der Rechnung** und die strenge Form des Ausfall-Lesestands.
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (kein Rufnummern-Feld in Liste, Suchantwort oder Ausfall-Lesestand, keine Beträge im Verlauf).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank. Fehlte sie, könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:* `withTenant` — Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Der **Pool** offener Leitungen mit Zeitgrenzen: Geht in einer Transaktion etwas schief (Zeitlimit, Abriss, gescheiterter Start), wird die Leitung weggeworfen statt zurückgelegt — sonst bekäme die nächste Anfrage eine hängende Leitung. `ping` für die Erreichbarkeitsprüfung. Der Schreiber fürs Ereignis-Log und die Migrationen 0000–0023 (jede Tabelle mit Zeilen-Sicherheit und spaltengenauen Rechten, nirgends Löschen für die Laufzeitrolle). Eine Position friert ihre weggelassenen Zutaten und den Ausgleich ein (`removals_snapshot`, `credit_cents`). In `total_cents` steht, was der Kunde zahlt; Prüfregeln halten jede Summe gekennzeichnet oder exakt berechnet und verbieten Dauer und Wunschzeit zugleich.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen (Telefon, Druck, Küche). Heute gibt es **noch kein Modul**, nur die Grenzregel mit Beispielen und Test.
- *Regeln:* Regel 2 — ein Modul darf nur `core`, `schemas`, `db` benutzen.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker:** echtes PostgreSQL, gestartet mit `pnpm db:up`. Tests laufen mit der Laufzeitrolle `fluvo_app`, damit die Zeilen-Sicherheit wirklich greift.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright im echten Browser (`pnpm test:e2e`, u. a. als Android-Tablet), axe für Barrierefreiheit. DB- und Browser-Tests nie gleichzeitig — sie teilen sich eine Datenbank.
- **Modulgrenzen-Prüfung** (`pnpm depcruise`) schlägt an, wenn ein Baustein etwas importiert, das er nicht darf. **Prozess-Spuren-Prüfung** (`pnpm check:traces`) hält AP-Nummern und Prüfer-Namen aus dem Code fern. **Prettier** richtet allen Text einheitlich aus.
- **`pnpm check`** fährt alle Prüfungen nacheinander (Typen, Lint, Spuren, Doku-Wortgrenzen, Modulgrenzen, Formatierung, Tests, DB-Tests); dieselbe Kette läuft bei GitHub für jeden Pull Request.
- **Vorführung `pnpm demo`** spielt die wichtigsten Wege mit erfundenen Daten über die echten Routen durch. **Am Gerät:** `pnpm seed`, dann `pnpm serve`, die App per HTTPS am Tablet öffnen; einen Ausfall probiert man, indem man WLAN abschaltet oder die Datenbank stoppt.

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl. Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung und Bereiche:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche enden mit 429; eine Aushilfe, die „Inhaber" wählt, bekommt auf jeder Inhaber-Route 403; nach Verlassen des Inhaberbereichs ist niemand still angemeldet.
- **Keine Personendaten nach außen:** Protokoll, Listen, Verlauf und Ausfall-Lesestand ohne Rufnummer und Suchbegriff; nichts davon landet in Adresse oder Browser-Speicher.
- **Summe nur vom Server:** Vorschau, Anlegen und Ändern rechnen gleich; ohne aktuelle Antwort steht nie ein Betrag da; der Ausgleich übersteigt nie die Extras; KI, Gerät und System können keinen Preis setzen; die Datenbank weist jede ungekennzeichnete falsche Summe ab.
- **Öffnungszeit und Zeit:** Ist geschlossen, lehnt der Kern jede Bestellart gleich ab, auch über Mitternacht und Zeitumstellung; eine Wunschzeit außerhalb der Öffnung oder in der Vergangenheit wird abgelehnt.
- **Genau einmal:** derselbe Entwurf ergibt höchstens eine Bestellung, auch bei Wiederholung; ändern zwei Geräte gleichzeitig, gewinnt eines und das andere überschreibt nichts.
- **Datenbank-Leitungen:** eine hängende oder gescheiterte Leitung geht nie zurück in den Pool.
- **Tablet-Oberfläche:** keine Doppel-Anlagen durch Doppeltipp oder Zurück-Taste; eine neue App-Fassung lädt nie über eine offene Eingabe; axe ohne Verstoß.
- **Kein Netz:** die Ampel geht nur nach gelungener Prüfung zurück auf online; offline gibt es keine Summe, keine Anlage, keinen Befehl, und danach wird nichts von selbst gesendet; der Lesestand übersteht einen Neustart und ist nach Abmelden oder Tageswechsel weg.
- **Zustand und Heute:** nur Vorwärts-Übergänge; Quittieren wirkt einmal; „Heute" stimmt auch an Tagesgrenze und Zeitumstellung.

Bewusst offen (von Sirat akzeptiert): Drosseln nur je Serverprozess (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen und die rechtliche Prüfung des Lesestands (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). **Noch Platzhalter:** Der Inhaberbereich hat nur die Zutatenpflege; Gerichte, Preise, Personen und Geräte pflegt man noch nicht am Bildschirm. Eine getippte Adresse lässt sich nicht „merken". **Nur geplant:** Bon-Druck, Telefon-Anschluss, Zwischenschritte der Zustandsmaschine (Küche/unterwegs), ein echter Mail-Dienst, eine Fehlermeldestelle (Sentry), der Löschweg für Personendaten und die Härtung vor dem Internet.

---

## 7. Glossar

- **Adresse nachtragen** — Straße und Hausnummer einer offenen Lieferung nachträglich eintragen; der Ort stand schon fest, darum bleibt die Summe gleich.
- **Ausfall-Lesestand** — Kopie der offenen Bestellungen im Gerätespeicher, nur zum Lesen, ohne Name und Rufnummer.
- **Ausgleich** — Betrag, den eine weggelassene Zutat von hinzugefügten Extras abzieht; je Gericht und Zutat vom Inhaber festgelegt.
- **Bereichswahl** — Startbildschirm: Annahme oder Inhaber; die Rechte entscheidet die Rolle der angemeldeten Person.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **degraded (gestört)** — fluvo antwortet, aber die Datenbank nicht; für die Annahme wie offline.
- **Drossel (Rate-Limit)** — Zählung, die zu viele Anfragen bremst (429 mit Wartezeit).
- **Einrichtungs-Link** — einmaliger, ablaufender Link, der ein Tablet für ein Restaurant einrichtet und den Inhaber-PIN setzt.
- **Entwurf** — der Inhalt einer Eingabe am Tablet, ohne berechnete Preise, nur im Arbeitsspeicher.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis und Quelle des Verlaufs.
- **Erreichbarkeitsprüfung (Health)** — kurze Frage des Tablets an den Server „bist du samt Datenbank da?".
- **Fälligkeit** — bis wann eine Bestellung fertig sein soll; rechnet nur der Server aus Dauer oder Wunschzeit.
- **Fassung** — ein Stand der Positionen einer Bestellung; Ändern legt eine neue an, die alte bleibt.
- **fluvo_app** — die Laufzeitrolle der Datenbank; sie kann die Zeilen-Sicherheit nicht umgehen.
- **Geschäftstag** — bis zur Tagesgrenze (Standard 04:00) zählt alles zum Vortag.
- **Gesamtpreis von Hand** — ein Betrag, den eine angemeldete Person statt der berechneten Summe setzt; die berechnete bleibt daneben gespeichert.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt geschickte Aktion erkannt und nur einmal ausgeführt wird.
- **IndexedDB** — Speicher im Browser des Tablets, der einen Neustart übersteht.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Pool** — Vorrat offener Leitungen zur Datenbank, die sich Anfragen nacheinander ausleihen.
- **Preis-Ausnahme** — Mindestwert-Ausnahme oder Gesamtpreis von Hand: nur eine angemeldete Person darf sie auslösen, sie steht im Protokoll.
- **PWA / Service Worker** — Web-App, die sich wie installiert öffnet; der Service Worker hält nur die App-Hülle vorrätig, nie Bestelldaten.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest.
- **Quittieren** — „gesehen, ich kümmere mich": Häkchen an einer offenen Bestellung, kein neuer Status.
- **Raster** — die wählbaren Dauern je Bestellart, eingestellt je Restaurant.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **same-origin** — App und Server von derselben Web-Adresse; das Sitzungs-Cookie geht mit.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; höchstens 24 Stunden, eine je Gerät.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Tipp-Schutz** — der zweite Tipp eines Doppeltipps trifft nie einen ungesehenen Knopf.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2).
- **Verbindungszustand (Ampel)** — online, wird geprüft, offline oder gestört; bei offline und gestört wird auf Papier gearbeitet.
- **Vorbestellung** — Bestellung mit Wunschzeit statt Dauer; der Server prüft, ob die Zeit geht.
- **Vorschau** — zeigt vor dem Anlegen Summe, Gebühr, Mindestwert und ob angenommen würde; legt nichts an.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone** — Liefergebiet über PLZ und Ortsteil, mit Gebühr und Mindestwert.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants, der beweist, dass keines die Daten des anderen sieht.

# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-11 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — in zwei Minuten sehen, welche Teile es gibt, wofür sie da sind, wie sie zusammenhängen und was fertig ist.
- Hier steht **kein Verlauf**: der steht in den AP-Dateien und in Git.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen**, **Preise rechnen** (fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, egal ob von Telefon-KI oder von Hand (Regel 3), mit Prüfung von Lieferzone, Mindestwert, Öffnungszeit, Wunschzeit und Pflicht-Auswahl. Ein Tablet wird über einen **Link oder Code** eingerichtet; danach wählt man den **Bereich** Annahme oder Inhaber, beide mit Person + PIN. Im **Inhaberbereich** pflegt der Inhaber Karte, Lieferzonen, Öffnungszeiten, Mitarbeiter und Geräte, schließt den Tag ab und liest das Protokoll. Fällt Netz oder Server aus, heißt es **„auf Papier aufnehmen"**; die offenen Bestellungen bleiben lesbar. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)). **Noch nicht da:** Bon-Druck, Telefon-Anschluss, KI-Schalter und Annahmestopp, Zwischenschritte Küche/unterwegs, ein echter Mail-Dienst, der Löschweg für Personendaten.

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
- *Was drin ist:* Server-Start (`pnpm serve`, HTTPS fürs Tablet); strenge Sicherheits-Regeln an den Browser und das ans Gerät gebundene Sitzungs-Cookie (höchstens 24 Stunden); ein Protokoll, das nur IDs und Fehlertyp notiert (Regel 8); **Drosseln** gegen zu häufige Anfragen (429, je Serverprozess, kein Redis); die **Erreichbarkeitsprüfung** `GET /api/health`.
- *Routen:* `orders.ts` für alles rund um die Bestellung samt Ausfall-Lesestand. `invitations.ts` löst den Einrichtungs-Link ein, setzt den Inhaber-PIN und registriert das Tablet ([ADR 0050](decisions/0050-anmeldung-bereichswahl-geraeteeinrichtung.md)); den Link erzeugt im Piloten der Betreiber von Hand. Hinter dem **Inhaber-Türsteher** `requireOwner` (alle anderen bekommen 403, „kein Zutritt") stehen `menu-items.ts` (Gerichte, Preise, Umhängen), `owner-menu.ts` (Zutaten, Extras, Kategorien, Größen, Wahlgruppen), `owner-delivery-zones.ts`, `owner-opening-hours.ts`, `staff-admin.ts` (Personen, Geräte), `business-days.ts` (Tageszahlen, Tagesabschluss) und `owner-log.ts` (Protokoll). „Momentan aus" und „von der Karte nehmen" darf auch die Annahme. Kassier-Wege sind nicht eingehängt (ADR 0033).
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (Suchbegriffe und Namen nie in Adresse oder Protokoll).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was etwas kostet und welcher Stand gilt, entscheidet der Server.
- *Vor der Arbeit:* die **Einrichtungsseite** (`activation/`), die **Bereichswahl** (`area/`) — die Wahl gibt keine Rechte, das Logo führt immer hierher zurück —, danach Person + PIN mit sichtbarer PIN-Sperre.
- *Grundausstattung:* jede Server-Antwort mit Zod geprüft; die **Verbindungs-Ampel** mit „kein Netz → auf Papier", ohne Warteschlange ([ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md)); die **App-Aktualisierung** (`pwa/`) lädt eine neue Fassung nie über eine offene Eingabe. Der **Ausfall-Lesestand** (`outage/`, [ADR 0051](decisions/0051-offline-lesestand-annahme-indexeddb.md)) legt die offenen Bestellungen ohne Name und Rufnummer in den Gerätespeicher; nach einem Neustart ohne Netz kann die Küche sie lesen, aber nichts tun.
- *Die Annahme:* **Übersicht** — die dringendste Bestellung oben, Spalten nach Fälligkeit; Quittieren, Beenden, Stornieren, Notiz, Zeit umstellen, Adresse nachtragen; unvollständig gespeicherte Bestellungen nur als Anzahl mit „Inhaber verständigen". **„Bestellung ändern"** (`amend/`) ergibt eine neue Fassung. **„Heute"** — Filter, Suche, Verlauf ohne Beträge. **„Neue Bestellung"** — bis zu drei Zettel, Positionsblatt (Größe, Pflicht-Auswahl, Extras, „ohne"-Zutaten, Notiz), Lieferzone beim Namen, Straßenvorschläge (© OpenStreetMap), Dauer oder Vorbestellung. Beträge kommen nur vom Server; angelegt wird mit **Idempotenz-Schlüssel** ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)), ein **Tipp-Schutz** fängt Doppeltipps ab.
- *Der Inhaberbereich* (`owner/`), erst beim Betreten nachgeladen:
  - **Übersicht** — ob der Betrieb läuft (nur aus den Öffnungszeiten), Tageszahlen mit der **Summe laut Bons**, Hinweise auf unvollständig gespeicherte Bestellungen und offene Vortage.
  - **Tagesabschluss** — offene Bestellungen beenden, Storno und „nicht abgeholt" je Person mit Namen ([ADR 0052](decisions/0052-namen-im-tagesabschluss.md)), dann abschließen; nichts schließt von selbst.
  - **Speisekarte** — Gerichte anlegen und bearbeiten, Allergene und Steuersatz erst nach einer Warnung, von der Karte nehmen und zurückholen. **Kategorien** mit eigenen **Größen** ([ADR 0054](decisions/0054-groessen-je-kategorie.md)), je Gericht Preise je Größe oder ein Einheitspreis; **Extras** mit Aufpreis je Größe; **Pflicht-Auswahl** ([ADR 0055](decisions/0055-pflichtauswahl-am-gericht.md)); Zutaten mit Ausgleich. Beim **Umhängen** fragt das Blatt nach, welche Preise wegfielen; **„Preis eintragen"** holt ein abgenommenes Gericht ohne Preis zurück.
  - **Lieferzonen** — benannter Ortsteil mit genau einer PLZ, Lieferzeit, Gebühr, Mindestwert ([ADR 0053](decisions/0053-lieferzone-benannter-ortsteil.md)); dazu die Abholzeit.
  - **Öffnungszeiten** — mehrere Fenster je Tag, auch über Mitternacht, dazu Urlaub; betroffene Vorbestellungen nennt die Seite und speichert erst nach „Trotzdem".
  - **Mitarbeiter und Geräte** — Personen anlegen, PIN neu setzen, deaktivieren (nie löschen); Geräte per Code einrichten (nur einmal angezeigt) und sperren.
  - **Protokoll** — wer wann was an Karte, Zonen, Zeiten und Personen geändert hat, dazu Stornos, Änderungen und Preise von Hand; Bestellungen nur zum Lesen.
- *Starten:* `pnpm --filter @fluvo/web-staff dev`; `pnpm serve` liefert die gebaute App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 5 (die App rechnet nie); Regel 8 (Kundendaten nie in Adresse oder Konsole); Regel 9 (Karte und Orte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin und bis wann geliefert wird, was die Karte enthält. Fehlte er, müsste jede Tür eigene Regeln haben.
- *Rechnen:* Positionen einfrieren, Aufpreise von Extras und Wahl, Liefergebühr, Mindestwert. **„Ohne" mit Ausgleich** ([ADR 0049](decisions/0049-ohne-zutaten-ausgleich.md)): Eine weggelassene Zutat gleicht nur hinzugefügte Extras aus. **Die eine Rechnung** `quoteOrder` nutzen Anlegen, Vorschau und Ändern ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)), sonst zeigte die Vorschau einen anderen Betrag als der Beleg. Mindestwert-Ausnahme und Gesamtpreis von Hand nur durch eine angemeldete Person.
- *Bestellung:* annehmen (gleicher Schlüssel, dieselbe Bestellung); **Zone zuordnen** (`zone-assignment.ts`) über PLZ und Zonennamen, nie geraten; Öffnungszeit für alle Bestellarten gleich; Zeit (`order-time.ts`); ändern als neue Fassung; die **Zustandsmaschine**, nur vorwärts.
- *Pflege:* Gerichte (`menu-item-commands.ts`, `menu-item-details.ts` samt Umhängen), Kategorien, Größen und Preise (`menu-size-commands.ts`), Extras, Wahlgruppen (`menu-choice-commands.ts`), Zutaten, Lieferzonen, Öffnungszeiten, Personen und Geräte. Jeder Befehl prüft die Rolle selbst, protokolliert echte Änderungen nur mit IDs und archiviert statt zu löschen. Alte Bestellungen bleiben unberührt, weil sie ihre Werte eingefroren tragen.
- *Lesewege:* Übersicht, „Heute", Verlauf (nie mit Beträgen), Ausfall-Lesestand, Tageszahlen und Tagesabschluss (`day-summary.ts`, `business-day-closing.ts`) und das **Inhaber-Protokoll** (`owner-log.ts`); Namen des Personals kommen erst beim Lesen dazu, nur für den Inhaber.
- *Tagesabschluss* (`close-business-day.ts`) nur, wenn nichts Fälliges offen ist. **Ruht** (ADR 0033): Schicht und Kassensturz. Uhr, IDs und Zufall werden hereingereicht, damit alles testbar ist.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung" ein bisschen anders verstehen.
- *Was drin ist:* Grundformen (Geld als `Cents`, Protokoll-Ereignis, Idempotenz-Schlüssel), Karte samt Kategorien, Größen, Extras, Wahlgruppen und Zutaten, Bestellung (nur die Auswahl, nie ein Betrag), Lieferzonen, Öffnungszeiten, Personen, Geräte und die Formen aller Routen — darunter die **eine Definition der Rechnung**.
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (kein Rufnummern-Feld in Liste oder Ausfall-Lesestand, keine Beträge im Verlauf).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank. Fehlte sie, könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:* `withTenant` — Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Der **Pool**: Geht in einer Transaktion etwas schief, wird die Leitung weggeworfen statt zurückgelegt. Der Schreiber fürs Ereignis-Log und die Migrationen 0000–0034: jede Tabelle mit Zeilen-Sicherheit und spaltengenauen Rechten, nirgends Löschen für die Laufzeitrolle. Größen hängen an der Kategorie, Preise am Gericht; eine Position friert weggelassene Zutaten, Ausgleich und gewählte Optionen ein. Prüfregeln halten jede Summe gekennzeichnet oder exakt berechnet.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen (Telefon, Druck, Küche). Heute gibt es **noch kein Modul**, nur die Grenzregel mit Beispielen und Test.
- *Regeln:* Regel 2 — ein Modul darf nur `core`, `schemas`, `db` benutzen.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker:** echtes PostgreSQL (`pnpm db:up`); Tests laufen als `fluvo_app`, damit die Zeilen-Sicherheit greift.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright im echten Browser (`pnpm test:e2e`), axe für Barrierefreiheit. DB- und Browser-Tests nie gleichzeitig — sie teilen sich eine Datenbank.
- **Wächter:** `pnpm depcruise` meldet verbotene Importe, `pnpm check:traces` hält AP-Nummern aus dem Code, **Prettier** formatiert einheitlich.
- **`pnpm check`** fährt alle Prüfungen nacheinander; dieselbe Kette läuft bei GitHub für jeden Pull Request.
- **Vorführung:** `pnpm demo` spielt die wichtigsten Wege mit erfundenen Daten durch; am Gerät `pnpm seed`, dann `pnpm serve`.

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl. Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung und Rollen:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche enden mit 429; wer nicht Inhaber ist, bekommt auf jeder Inhaber-Route 403; nach Verlassen des Inhaberbereichs ist niemand still angemeldet.
- **Keine Personendaten nach außen:** Listen, Verlauf und Lesestand ohne Rufnummer; Namen des Personals sieht nur der Inhaber, nie ein Log.
- **Summe nur vom Server:** Vorschau, Anlegen und Ändern rechnen gleich; ohne aktuelle Antwort steht kein Betrag da; KI, Gerät und System setzen keinen Preis; die Datenbank weist jede ungekennzeichnete falsche Summe ab.
- **Kartenpflege:** Kein Gericht auf der Karte verliert seinen letzten Preis, keine Wahlgruppe ihre letzte Option; Umhängen archiviert nur bestätigte Preise; ohne Pflicht-Wahl oder mit zwei aus einer Gruppe lehnt der Kern ab.
- **Zone und Zeit:** Mehrdeutige Zonen werden nie geraten; ist geschlossen, lehnt der Kern jede Bestellart gleich ab, auch über Mitternacht und Zeitumstellung; neue Öffnungszeiten stornieren keine Vorbestellung.
- **Genau einmal:** derselbe Entwurf ergibt höchstens eine Bestellung; bei zwei gleichzeitigen Änderungen oder Storno und Abschluss zugleich gewinnt genau eine.
- **Tablet und Netz:** keine Doppel-Anlage durch Doppeltipp; offline keine Summe und kein Befehl, danach wird nichts von selbst gesendet; der Lesestand übersteht einen Neustart und ist nach Abmelden weg; axe ohne Verstoß.
- **Zustand und Tag:** nur Vorwärts-Übergänge; „Heute" stimmt an Tagesgrenze und Zeitumstellung; der Tag schließt nicht, solange Fälliges offen ist.

Bewusst offen (von Sirat akzeptiert): Drosseln nur je Serverprozess (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen sowie die rechtliche Prüfung von Lesestand und namentlicher Zählung (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). **Noch Platzhalter:** „KI und Annahmestopp" steht im Inhaberbereich nur als „noch nicht da"; ob der Betrieb läuft, kommt allein aus den Öffnungszeiten. Eine deaktivierte Person lässt sich nicht wieder aktivieren. **Nur geplant:** Bon-Druck, Telefon-Anschluss (die KI muss dann nach der Pflicht-Auswahl fragen), Zwischenschritte Küche/unterwegs, ein echter Mail-Dienst, eine Fehlermeldestelle (Sentry), der Löschweg für Personendaten und die Härtung vor dem Internet.

---

## 7. Glossar

- **Archivieren** — Entfernen ohne Löschen: Die Zeile bleibt für Protokoll und alte Bestellungen, wird aber nicht mehr angeboten.
- **Ausfall-Lesestand** — Kopie der offenen Bestellungen im Gerätespeicher, nur zum Lesen, ohne Name und Rufnummer.
- **Ausgleich** — Betrag, den eine weggelassene Zutat von hinzugefügten Extras abzieht; vom Inhaber festgelegt.
- **Bereichswahl** — Startbildschirm: Annahme oder Inhaber; die Rechte entscheidet die Rolle der Person.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **Drossel (Rate-Limit)** — Zählung, die zu viele Anfragen bremst (429 mit Wartezeit).
- **Einheitspreis** — der eine Preis eines Gerichts ohne Größen.
- **Einrichtungs-Link / Geräte-Code** — Schlüssel, der ein Tablet für ein Restaurant einrichtet; der Link gilt einmal und läuft ab, der Code wird nur einmal angezeigt.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis und Quelle von Verlauf und Protokoll.
- **Erreichbarkeitsprüfung (Health)** — Frage des Tablets an den Server „bist du samt Datenbank da?".
- **Fälligkeit** — bis wann eine Bestellung fertig sein soll; rechnet nur der Server.
- **Fassung** — ein Stand der Positionen einer Bestellung; Ändern legt eine neue an, die alte bleibt.
- **fluvo_app** — die Laufzeitrolle der Datenbank; sie kann die Zeilen-Sicherheit nicht umgehen und nichts löschen.
- **Geschäftstag** — bis zur Tagesgrenze (Standard 04:00) zählt alles zum Vortag.
- **Gesamtpreis von Hand** — Betrag, den eine angemeldete Person statt der berechneten Summe setzt; die berechnete bleibt gespeichert.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Größe** — gehört einer Kategorie (z. B. „Klein" bei allen Pizzen); den Preis je Größe hat jedes Gericht selbst.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt geschickte Aktion nur einmal ausgeführt wird.
- **IndexedDB** — Speicher im Browser des Tablets, der einen Neustart übersteht.
- **Inhaber-Protokoll** — Liste, wer wann was geändert hat; gelesen aus dem Ereignis-Log.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Pflicht-Auswahl (Wahlgruppe)** — z. B. „Nudelsorte": genau eine Option muss gewählt werden, mit festem Aufpreis.
- **Pool** — Vorrat offener Leitungen zur Datenbank, die sich Anfragen nacheinander ausleihen.
- **PWA** — Web-App, die sich wie installiert öffnet; vorrätig hält sie nur die App-Hülle, nie Bestelldaten.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest.
- **Quittieren** — „gesehen, ich kümmere mich": Häkchen an einer offenen Bestellung, kein neuer Status.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **same-origin** — App und Server unter derselben Web-Adresse; das Sitzungs-Cookie geht mit.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; höchstens 24 Stunden.
- **Summe laut Bons** — Summe der Bestellungen des Tages, nur angezeigt; fluvo kassiert nicht.
- **Tagesabschluss** — der Inhaber schließt den Geschäftstag, sobald nichts Fälliges mehr offen ist; ohne Geld.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Tipp-Schutz** — der zweite Tipp eines Doppeltipps trifft nie einen ungesehenen Knopf.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2).
- **Umhängen** — ein Gericht wechselt die Kategorie; Preise gleichnamiger Größen wandern mit, wegfallende nur nach Bestätigung.
- **Unvollständig gespeichert** — Bestellung, deren Daten nicht vollständig lesbar sind; der Inhaber sieht ihre Nummer und beendet sie.
- **Verbindungs-Ampel** — online, wird geprüft, offline oder gestört (Server da, Datenbank nicht); bei den letzten beiden wird auf Papier gearbeitet.
- **Vorbestellung** — Bestellung mit Wunschzeit statt Dauer; der Server prüft, ob die Zeit geht.
- **Vorschau** — zeigt vor dem Anlegen Summe, Gebühr und ob angenommen würde; legt nichts an.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone** — Liefergebiet als benannter Ortsteil mit genau einer PLZ, eigener Gebühr und eigenem Mindestwert.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants, der beweist, dass keines die Daten des anderen sieht.

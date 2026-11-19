# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-19 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — welche Teile es gibt, wofür, wie sie zusammenhängen, was fertig ist.

---

## 1. In einem Absatz

fluvo kann eine **Speisekarte führen**, **Preise rechnen** samt **Tagespreis-Angeboten** (fester Code in Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, von Telefon-KI oder von Hand (Regel 3). Ein Tablet wird per **Link oder Code** eingerichtet; dann Annahme oder Inhaber, beide mit Person + PIN. Der Inhaber pflegt Karte, Angebote, Zonen, Zeiten, Mitarbeiter und Geräte und schließt den Tag ab. Jede quittierte Bestellung erreicht den **Bon-Drucker**, der seine Bons selbst abholt. Fällt Netz oder Server aus, heißt es **„auf Papier aufnehmen"**; **fluvo kassiert nicht** (ADR 0033). Für den Server-Betrieb gibt es **Paket**, **Türsteher**, **Aufstellung**, **Ausliefer-Befehl** mit Zurückrollen, **Meldeweg** mit Wächter und die **automatische Sicherung** samt Weg, sie im Ernstfall zurückzuholen und zu öffnen — erstmals auf einen Testserver (test.flovu.de) ausgeliefert.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    TABLET["apps/web-staff"]
    PRINTER["Bon-Drucker"]
    PROXY["Türsteher (deploy/proxy)"]
    API["apps/api — Server"]
    CORE["packages/core — Kern"]
    SCHEMAS["packages/schemas"]
    DB["packages/db"]
    MODULES["packages/modules/printing"]
    PG["PostgreSQL"]
    BACKUP["apps/backup — Sicherung"]
    SAFE["zweiter Ort (OVH)"]

    CLIENT -.-> PROXY
    TABLET -->|"HTTPS"| PROXY
    PRINTER -->|"holt Bons"| PROXY
    PROXY --> API
    TABLET --> SCHEMAS
    API --> CORE
    API --> MODULES
    API --> DB
    CORE -->|"Ereignisse"| MODULES
    CORE --> DB
    MODULES --> DB
    DB --> SCHEMAS
    DB -->|"fluvo_app"| PG
    BACKUP -->|"nur lesen"| PG
    BACKUP -.->|"verschlüsselt"| SAFE
```

Gestrichelt heißt geplant oder noch nicht angeschlossen.

**Als Restaurant gedacht:** Der **Türsteher** am Eingang lässt nur durch die verschlossene Tür herein. `apps/api` ist der **Tresen**, `packages/core` die **Küchenleitung**, `packages/schemas` das **Formular-Set**, `packages/db` das **Lager mit einer Tür**, `packages/modules` die **Stationen** (gebaut: der Drucker), `apps/web-staff` der **Arbeitsplatz** mit Tür ins **Büro des Inhabers**. `apps/backup` ist der **Nachtdienst**: kopiert das Bestellbuch, prüft die Kopie und bringt sie verschlossen außer Haus.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server

- *Wofür:* Der einzige Weg zu den Daten: prüft jede Anfrage, nimmt Restaurant, Rolle und Person aus der Sitzung und reicht an den Kern weiter.
- *Was drin ist:* Start (`pnpm serve`) mit **Startprüfung**: ohne Datenbank oder mit fehlender Migration kein Start. Zwei Betriebsarten: eigenes HTTPS oder `proxy` hinter dem Türsteher — Klartext nur im inneren Netz. Dazu Sicherheitsregeln für den Browser, das Sitzungs-Cookie (max. 24 Stunden), ein Protokoll nur aus IDs, **Drosseln** (429, vor Datenbank und PIN) und der Verteiler-Takt.
- *Routen:* Bestellungen samt Ausfall-Lesestand; Einrichtungs-Link einlösen; hinter der **Inhaber-Sperre** `requireOwner` (sonst 403) die Pflege-Routen und Tageszahlen. `cloudprnt.ts` ist der **Abhol-Weg** des Druckers; `client-errors.ts` nimmt Tablet-Fehler für den Meldeweg an.
- *Meldeweg* (`error-report/`, [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)): Fehler von Server und Tablet laufen an einen **Meldepunkt**; hinaus geht nur eine feste Liste von Kennungen, nie ein Fehlertext. Nach einem unbehandelten Fehler endet der Prozess, Docker startet ihn neu. Alles steht im Protokoll; dazu geht eine **gebündelte** Nachricht an einen **Wächter** (feste Adresse `hc-ping.com`), und ein Erfolgs-Ping stellt ihn nach jeder Serie wieder scharf. Der Probe-Befehl `watcher-probe.ts` prüft den Weg; beim Start warnt der Server, wenn hinter dem Türsteher nur das Protokoll liefe oder die Scharf-stell-Adresse fehlt.
- *Betreiber-Befehle* (`ops/`): Restaurant anlegen und aus CSV einrichten (`onboard`), Drucker registrieren (zeigt den Schlüssel einmal), gescheiterte Zustellungen neu anstoßen, Straßenliste und Migrationen einspielen.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (keine Namen oder Adressen im Protokoll).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was kostet und welcher Stand gilt, entscheidet der Server.
- *Grundausstattung:* Einrichtungsseite, **Bereichswahl**, Person + PIN; jede Server-Antwort mit Zod geprüft; die **Verbindungs-Ampel**; Aktualisierung ohne Störung; der **Ausfall-Lesestand**.
- *Die Annahme:* **Übersicht** (dringendste oben; Quittieren, Beenden, Stornieren, Notiz, Adresse); **„Bestellung ändern"** als neue Fassung; **„Heute"** mit Filter, Suche und Verlauf; **„Neue Bestellung"** (bis zu drei Zettel, Straßenvorschläge, Vorbestellung), mit **Idempotenz-Schlüssel** gegen Doppeltipps.
- *Der Inhaberbereich* (`owner/`): **Übersicht** (Tageszahlen, Summe laut Bons, offene Vortage); **Tagesabschluss** (Storno und „nicht abgeholt" je Person; nichts schließt von selbst); **Speisekarte** (Gerichte, Kategorien, Extras, Pflicht-Auswahl, Zutaten mit Ausgleich); **Lieferzonen**; **Öffnungszeiten** (auch über Mitternacht, Urlaub); **Angebote** (mit **Feiertagen** als Datum, bis zwei Jahre voraus); **Mitarbeiter und Geräte**; **Protokoll**.
- *Regeln:* Regel 2 (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 5 (die App rechnet nie); Regel 8; Regel 9 (Karte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin und bis wann geliefert wird, was die Karte enthält. Ohne ihn müsste jede Tür eigene Regeln haben.
- *Rechnen:* Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, „Ohne" mit Ausgleich; **die eine Rechnung** `quoteOrder` für Anlegen, Vorschau und Ändern. **Angebote:** Gilt eines am **Geschäftstag** für Gericht und Bestellart, ersetzt es den höheren Kartenpreis; das günstigste gewinnt. Die Position friert Angebotsname und Kartenpreis ein.
- *Bestellung:* annehmen (gleicher Schlüssel, dieselbe Bestellung); Zone über PLZ und Zonennamen, nie geraten; ändern als neue Fassung; die **Zustandsmaschine**, nur vorwärts.
- *Pflege:* Karte, Angebote, Zonen, Zeiten, Personen und Geräte. Jeder Befehl prüft die Rolle, protokolliert mit IDs und archiviert statt zu löschen. Ein neuer PIN beendet alle Anmeldungen der Person. Der **Karten-Import** prüft vier CSV-Dateien und füllt eine leere Karte ([ADR 0057](decisions/0057-speisekarte-import.md)).
- *Ereignisse verteilen:* `dispatch-pass.ts` gibt die offenen **Postfach**-Einträge an die Module. Scheitert eines, wird nur seine Wirkung zurückgerollt und erneut versucht; nach mehreren Versuchen „failed".
- *Lesen und Tag:* Übersicht, „Heute", Verlauf ohne Beträge, Lesestand, Tageszahlen, **Inhaber-Protokoll**; Namen nur für den Inhaber; nach dem Tagesabschluss nimmt der Tag nichts mehr an. **Ruht** (ADR 0033): Schicht und Kassensturz.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung" anders verstehen.
- *Was drin ist:* Grundformen (`Cents`, Idempotenz-Schlüssel), Karte samt Angeboten, Bestellung (nur die Auswahl, nie ein Betrag), Zonen, Zeiten, Personen, Geräte, Druckaufträge und alle Routen; die **Fehlermeldung** mit festen Listen erlaubter Fehlerarten; die **TLS-Einstellung zur Datenbank** (nie ohne Prüfung).
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (keine Rufnummer in Listen, kein Freitext in Fehlermeldungen).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank; ohne sie könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:* `withTenant` — Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Der **Pool** wirft eine Leitung nach einem Fehler weg und spricht auf Wunsch TLS. Wer ins Ereignis-Log schreibt, legt im selben Schritt die Postfach-Zeile an. `maintenance/` spielt Migrationen und Straßenliste als `fluvo_migrator` ein; die Startprüfung kommt von hier. Jede Tabelle hat Zeilen-Sicherheit und spaltengenaue Rechte, nirgends Löschen für die Laufzeitrolle.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Die Stationen (Telefon, Druck, Küche), angehängt über die Ereignisse des Kerns. Gebaut ist der **Bon-Druck** (`printing/`).
- *Druck-Modul:* legt Druckaufträge nur für **quittierte** Bestellungen an — das trifft die Handanlage, nicht eine rohe KI-Bestellung. Beim Abholen entsteht der Bon aus dem heutigen Stand; gedruckt zählt erst nach Bestätigung. Der Hersteller (heute Star) steckt hinter dem Adapter `PrintProvider`.
- *Regeln:* Regel 2 (nie ein anderes Modul); Regel 8; Regel 10 (Drucker austauschbar).

### `apps/backup` — die Sicherung

- *Wofür:* Ein eigener Container, der die Datenbank nach Zeitplan sichert. Ohne ihn gäbe es nur Sicherungen von Hand.
- *Ein Lauf:* Abzug mit der nur lesenden Rolle `fluvo_backup`. Derselbe Datenstrom geht zugleich in `age` (verschlüsselt; der Server kennt nie den Öffnungsschlüssel) und in die **Wegwerf-Probe**, die ihn zurückspielt und Inhalt und Rechte prüft. Nur ein geprüfter, am **zweiten Ort** angekommener Abzug zählt. Dort darf er nur neu anlegen, nie überschreiben oder löschen; im eigenen Ordner räumt er nach Frist auf.
- *Was drin ist:* `serve` (Zeitplan, Verpasstes wird einmal nachgeholt) und `once` (vor einem Update); eine Sperre gegen Doppelläufe; Ablage über **S3** oder „nur lokal"; ein **Lebenszeichen** an den Wächter.
- *Im Ernstfall:* `fetch` holt eine Sicherung mit einem eigenen **Lese-Zugang** vom zweiten Ort und prüft Prüfsumme und Länge; `decrypt` öffnet sie und reicht den Klartext nur durch die Leitung an das Zurückspielen, nie auf die Platte. Schlüssel und Zugang kommen nur über stdin (`secret-input.ts`), nie als Argument, in der Umgebung oder im Protokoll.
- *Regeln:* die einzige Ausnahme von `withTenant`, nur lesend und nur im Adapter-Ordner; die Probe prüft Regel 6 und 7 an der Kopie.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker:** echtes PostgreSQL (`pnpm db:up`); Tests laufen als `fluvo_app`. Ohne Umgebungsdatei fährt `pnpm check:throwaway` alles gegen eine Wegwerf-Datenbank.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright (`pnpm test:e2e`), axe für Barrierefreiheit.
- **Prüfregeln:** `pnpm depcruise` meldet verbotene Importe, `pnpm check:traces` hält AP-Nummern aus dem Code, eine Größenbremse deckelt Funktionen, `pnpm check:docs` die Doku; **Prettier** formatiert.
- **Pilot-Werkzeuge:** `tools/db-guard/` verhindert, dass `pnpm db:reset` Pilotdaten löscht; `tools/pilot-db/` sichert von Hand und prüft das Zurückspielen.
- **Ernstfall-Probe** (`tools/restore-check/`, `pnpm check:restore`): spielt in Wegwerf-Containern eine Sicherung auf einem fabrikneuen Server zurück und vergleicht Zeilen, Rechte und Inhalt vorher gegen nachher. Braucht Docker, nicht Teil von `pnpm check`.
- **Das Paket (Image):** Das `Dockerfile` packt den Umzugskarton in drei Fassungen: `app` (Server samt Tablet-App), `ops` (dazu Migrationen und Betreiber-Befehle) und `backup`. Zugangsdaten kommen erst beim Start dazu; `pnpm check:image` prüft es. GitHub lädt nach jedem Merge auf `main` `app` und `ops` in die **private Registry**.
- **Der Türsteher** (`deploy/proxy/`, Traefik): einziger Eingang von außen. Er beendet die Verschlüsselung, setzt **HSTS**, lenkt unverschlüsselte Aufrufe auf HTTPS (oder weist sie bei `/api` ab), bremst je Absender und protokolliert keine Adressen. `pnpm check:proxy` prüft ihn in Docker.
- **Die Server-Aufstellung** (`deploy/server/compose.yml`): Bauplan des ganzen Servers — Türsteher, Programm, Datenbank, Sicherung mit Probe und ein **Betreiber-Container** auf Abruf. Jeder Dienst hängt nur in den Netzen, die er braucht; jede Datenbank-Rolle meldet sich nur aus ihrem Netz an (`pg_hba.conf`); kein Dienst als Admin; nur der Türsteher öffnet Ports, und seine feste Adresse liegt außerhalb des frei vergebenen Bereichs, damit er nach einem Docker-Neustart wieder hochkommt. `backup/*.json` sind die beiden **OVH**-Zugangsrichtlinien (nur Schreiben bzw. nur Lesen); bei OVH muss jede Aktion ausdrücklich erlaubt oder verboten sein — das prüft `storage-policy-check.mjs`. `secrets.example/` nennt nur die Namen der Zugangsdaten. `pnpm check:server` prüft die Dateien, `pnpm check:server-stack` stellt alles mit Wegwerf-Zugängen auf und prüft es im Betrieb.
- **Ausliefern und Zurück** (`deploy/server/deploy.sh`, `rollback.sh`, `lib.sh`): ein Befehl bringt eine neue Fassung auf den Server, einer geht zurück. Reihenfolge: Prüfen → Images nach Digest holen → Sichern → Datenbank-Umbau → Starten → Lebenszeichen; scheitert ein Schritt, läuft wieder die vorige Fassung, die Datenbank wird nie zurückgerollt (ADR 0064). `host/setup-host.sh` sperrt einen frischen Server einmalig zu (kein Root-Login, nächtlicher Neustart, stündliche Plattenwarnung an den Wächter über `host/disk-watch.sh`); `host/prepare-server.sh` legt vor der ersten Lieferung Ordner, frische Passwörter und Einstellungen an. `pnpm check:deploy` probt beides in Docker.
- **`pnpm check`** fährt die Prüfkette; Paket, Türsteher und Server prüft GitHub bei Bedarf.
- **Vorführung:** `pnpm demo` und Varianten (Meldeweg, Sicherung, Angebote); am Gerät `pnpm seed`, dann `pnpm serve`.

---

## 5. Die Sicherheitsnetze

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; ein Drucker sieht nur seine Aufträge; Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche enden mit 429; Nicht-Inhaber bekommen 403.
- **Keine Personendaten nach außen:** Listen, Verlauf, Lesestand und Fehlermeldungen ohne Rufnummer oder Freitext; Namen sieht nur der Inhaber.
- **Summe nur vom Server:** Vorschau, Anlegen und Ändern rechnen gleich, auch mit Angebot; KI und Gerät setzen keinen Preis.
- **Karte, Zone, Zeit:** kein Gericht ohne Preis, keine fehlende Pflicht-Wahl, keine geratene Zone; geschlossen heißt abgelehnt, auch über Mitternacht.
- **Genau einmal:** ein Entwurf ergibt höchstens eine Bestellung; bei gleichzeitigem Ändern, Storno und Abschluss gewinnt genau eines.
- **Netz und Druck:** offline nichts von selbst gesendet; jedes Ereignis bekommt seine Postfach-Zeile; Bons nur für quittierte Bestellungen, keiner doppelt; axe ohne Verstoß.
- **Betrieb:** kein Start ohne Datenbank oder Migration; hinter dem Türsteher zählt die echte Absender-Adresse, Fremde werden abgewiesen; kein Protokoll trägt eine Adresse.
- **Sicherung:** nur ein geprüfter, abgelegter Abzug zählt; die Datei ist verschlüsselt; `fluvo_backup` kann nicht schreiben, Überschreiben am zweiten Ort scheitert; die Ernstfall-Probe stellt eine Sicherung auf einem frischen Server wieder her.

Bewusst offen (von Sirat akzeptiert): Drosseln im Server nur je Prozess (Q52), keine TSE (Q2), Löschfristen und rechtliche Prüfung von Lesestand und namentlicher Zählung (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). **Noch Platzhalter:** „KI und Annahmestopp" ist nur ein Hinweis; eine deaktivierte Person lässt sich nicht wieder aktivieren; nur Erstdruck. **Angebote:** Angebotspreis in der Speisekarte der Annahme und Kombi fehlen. Wächter (`hc-ping.com`) und zweiter Ort (**OVH**) sind auf dem Testserver angeschlossen; die Produktions-Adresse und das endgültige Konto stehen noch aus, das Sicherungs-Paket wird noch nicht in die Registry geladen. **Nur geplant:** Prüfung von außen, Telefon, Küche/unterwegs, Mail-Dienst, Löschweg für Personendaten.

---

## 7. Glossar

- **Abhol-Weg (CloudPRNT)** — der Drucker fragt selbst nach Bons und bestätigt den Druck.
- **age** — verschließt Dateien mit öffentlichem Schlüssel; öffnen kann nur der private.
- **Aufstellung (Compose)** — welche Container auf dem Server laufen und wie sie verbunden sind.
- **Ausfall-Lesestand** — Kopie der offenen Bestellungen im Gerät, nur lesbar, ohne Namen.
- **Bereichswahl** — Startbildschirm Annahme oder Inhaber; Rechte gibt erst die Rolle der Person.
- **Betreiber-Container** — kurzlebiger Container für Migrationen und Betreiber-Befehle.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **Container / Docker** — abgeschlossene Kiste, in der ein Programm mit allem Nötigen läuft.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, gleich welcher Kanal.
- **Datenbank-Rollen** — `fluvo_app` (Laufzeit, löscht nichts), `fluvo_migrator` (Umbau), `fluvo_backup` (nur lesen).
- **Digest** — Fingerabdruck eines Pakets, legt die Fassung fest.
- **Drossel (Rate-Limit)** — bremst zu viele Anfragen (429).
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis.
- **Fassung** — ein Stand der Positionen einer Bestellung; Ändern legt eine neue an.
- **Geschäftstag** — nach Mitternacht zählt bis zur Tagesgrenze noch der Vortag; bei Vorbestellung der Wunschtag.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **HSTS** — Anweisung an den Browser, die Seite nur verschlüsselt aufzurufen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelte Aktion nur einmal wirkt.
- **Image (Paket)** — fertig gepacktes Programm, überall gleich.
- **Lebenszeichen** — kurze Nachricht „lebt"; bleibt sie aus, alarmiert der Wächter.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Meldeweg / Meldepunkt** — fluvos eigener Weg für Fehlermeldungen; nur feste Kennungen, nie Inhalte.
- **Migration** — nummerierter Umbauschritt an der Datenbank; eingecheckt nie mehr geändert.
- **OVH** — der Anbieter des zweiten Orts (Datei-Speicher) für die Sicherungen.
- **Pool** — Vorrat offener Datenbank-Leitungen.
- **Postfach / Verteiler** — zu jedem Ereignis eine Postfach-Zeile; der Verteiler gibt sie im Takt an die Module.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest.
- **Quittieren** — „gesehen, ich kümmere mich": Häkchen an einer offenen Bestellung.
- **Registry** — Ablage für fertige Pakete.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **S3** — verbreitete Schnittstelle für Datei-Speicher.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist.
- **Startprüfung** — prüft vor dem Start Datenbank und Migrationen.
- **Tagespreis-Angebot** — fester, günstigerer Preis für Gerichte an bestimmten Tagen.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **TLS** — Verschlüsselung einer Verbindung, wie das Schloss im Browser.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung.
- **Türsteher (Reverse-Proxy, Traefik)** — vorgeschaltetes Programm, das Anfragen von außen annimmt und weiterreicht.
- **Verbindungs-Ampel** — online, wird geprüft, offline oder gestört; bei Störung auf Papier.
- **Wächter** — Dienst außerhalb des Servers, der bei Fehlern oder fehlendem Lebenszeichen alarmiert.
- **Wegwerf-Probe** — Datenbank nur im Speicher, in die jede Sicherung probehalber zurückgespielt wird.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone** — Liefergebiet als benannter Ortsteil mit PLZ, Gebühr und Mindestwert.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants; keines sieht die Daten des anderen.
- **Zweiter Ort** — Speicher außerhalb des Servers für die Sicherungen.

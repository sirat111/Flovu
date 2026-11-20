# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-19 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — welche Teile es gibt, wofür, wie sie zusammenhängen, was fertig ist.

---

## 1. In einem Absatz

fluvo kann eine **Speisekarte führen**, **Preise rechnen** samt **Tagespreis-Angeboten** (fester Code in Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, von Telefon-KI oder von Hand (Regel 3). Ein Tablet wird per **Link oder Code** eingerichtet, dann Annahme oder Inhaber mit Person + PIN. Der Inhaber pflegt Karte, Angebote, Zonen, Zeiten, Mitarbeiter und Geräte und schließt den Tag ab. Auf Wunsch des Kunden **merkt** fluvo Rufnummer, Name und Adresse und **schlägt den Stammkunden** bei der nächsten Lieferung vor; ein **Löschweg** und eine tägliche **Löschfrist** entfernen diese Daten wieder, der Beleg bleibt (Regel 7). Jede quittierte Bestellung erreicht den **Bon-Drucker**, der seine Bons selbst abholt. Fällt Netz oder Server aus, heißt es **„auf Papier aufnehmen"**; **fluvo kassiert nicht** (ADR 0033). Für den Server-Betrieb gibt es **Paket**, **Türsteher**, **Aufstellung** mit Ausliefern und Zurückrollen, **Meldeweg** mit Wächter und die **automatische Sicherung** samt Ernstfall-Rückweg — erstmals auf einen Testserver (test.flovu.de) ausgeliefert.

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

**Als Restaurant gedacht:** `apps/api` ist der **Tresen**, `packages/core` die **Küchenleitung**, `packages/schemas` das **Formular-Set**, `packages/db` das **Lager mit einer Tür**, `packages/modules` die **Stationen** (gebaut: der Drucker), `apps/web-staff` der **Arbeitsplatz** mit Tür ins **Büro des Inhabers**, davor der **Türsteher**. `apps/backup` ist der **Nachtdienst**, der das Bestellbuch kopiert, prüft und verschlossen außer Haus bringt.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server

- *Wofür:* Der einzige Weg zu den Daten: prüft jede Anfrage, nimmt Restaurant, Rolle und Person aus der Sitzung und reicht an den Kern weiter.
- *Was drin ist:* Start (`pnpm serve`) mit **Startprüfung**, eigenes HTTPS oder `proxy` hinter dem Türsteher, Sicherheits-Header, Sitzungs-Cookie (max. 24 Stunden), Protokoll nur aus IDs, **Drosseln** (429, vor Datenbank und PIN) und den Verteiler-Takt.
- *Routen:* Bestellungen samt Ausfall-Lesestand; Einrichtungs-Link einlösen; Kundensuche zur Übernahme (`customers.ts`, eng gedrosselt); hinter der **Inhaber-Sperre** `requireOwner` (sonst 403) die Pflege-Routen, Tageszahlen und die Löschfristen (`owner-retention.ts`), die `retention-loop.ts` im Tagestakt vollzieht. `cloudprnt.ts` ist der **Abhol-Weg** des Druckers; `client-errors.ts` nimmt Tablet-Fehler für den Meldeweg an.
- *Meldeweg* (`error-report/`, [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)): Fehler von Server und Tablet laufen an einen **Meldepunkt**; hinaus geht nur eine feste Liste von Kennungen, nie ein Fehlertext; nach einem unbehandelten Fehler startet Docker den Prozess neu. Eine **gebündelte** Nachricht geht an einen **Wächter** (`hc-ping.com`), ein Erfolgs-Ping stellt ihn wieder scharf; `watcher-probe.ts` prüft den Weg.
- *Betreiber-Befehle* (`ops/`): Restaurant anlegen und aus CSV einrichten (`onboard`), Drucker registrieren (Schlüssel einmal sichtbar), gescheiterte Zustellungen neu anstoßen, Löschregister nachspielen (`register:apply`), Straßenliste und Migrationen einspielen.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (keine Namen oder Adressen im Protokoll).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist und was kostet, entscheidet der Server.
- *Grundausstattung:* Einrichtungsseite, **Bereichswahl**, Person + PIN; jede Server-Antwort mit Zod geprüft; die **Verbindungs-Ampel**; der **Ausfall-Lesestand**.
- *Die Annahme:* **Übersicht** (dringendste oben; Quittieren, Beenden, Stornieren, Notiz, Adresse); **„Bestellung ändern"** als neue Fassung; **„Heute"** mit Filter, Suche und Verlauf; **„Neue Bestellung"** (bis zu drei Zettel, Straßenvorschläge, Vorbestellung, **Stammkunden-Vorschlag** und die Frage „Adresse merken?"), mit **Idempotenz-Schlüssel** gegen Doppeltipps.
- *Der Inhaberbereich* (`owner/`): **Übersicht** (Tageszahlen, Summe laut Bons, offene Vortage); **Tagesabschluss** (Storno und „nicht abgeholt" je Person, nichts schließt von selbst); **Speisekarte** (Gerichte, Extras, Pflicht-Auswahl, Zutaten mit Ausgleich); **Lieferzonen**; **Öffnungszeiten** (auch über Mitternacht, Urlaub); **Angebote** (mit **Feiertagen**, bis zwei Jahre voraus); **Löschfristen**; **Mitarbeiter und Geräte**; **Protokoll**.
- *Regeln:* Regel 2 (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 5 (die App rechnet nie); Regel 8; Regel 9 (Karte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin und bis wann geliefert wird. Ohne ihn hätte jede Tür eigene Regeln.
- *Rechnen:* Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, „Ohne" mit Ausgleich; **die eine Rechnung** `quoteOrder` für Anlegen, Vorschau und Ändern. **Angebote:** Gilt eines am **Geschäftstag** für Gericht und Bestellart, ersetzt es den höheren Kartenpreis (das günstigste gewinnt), die Position friert Angebotsname und Kartenpreis ein.
- *Bestellung:* annehmen (gleicher Schlüssel, dieselbe Bestellung); Zone über PLZ und Zonennamen, nie geraten; ändern als neue Fassung; die **Zustandsmaschine**, nur vorwärts.
- *Pflege:* Karte, Angebote, Zonen, Zeiten, Personen und Geräte. Jeder Befehl prüft die Rolle, protokolliert mit IDs, archiviert statt zu löschen. Ein neuer PIN beendet alle Anmeldungen der Person. Der **Karten-Import** füllt eine leere Karte aus vier geprüften CSV-Dateien ([ADR 0057](decisions/0057-speisekarte-import.md)).
- *Stammkunden und Löschen:* Bei „Adresse merken? = Ja" entsteht ein Kundeneintrag (`customers`, `remember-customer.ts`), gefunden über den **Rufnummern-Schlüssel** (`phoneKeyOf`, gleich gebildet beim Merken, Suchen und Löschen); `find-remembered-customer.ts` findet den genauen Treffer. Der **Löschweg** (`erase-customer-data.ts`) entfernt Personendaten, lässt den Beleg stehen und schreibt jede Löschung ins **Löschregister** plus ein Ereignis, an dem die Lesewege „Kundendaten gelöscht" von „kaputt" unterscheiden. Die tägliche **Löschfrist-Durchsicht** (`retention-pass.ts`) löscht Abgelaufenes von selbst, offene Bestellungen bleiben; `replayErasures` holt die Löschungen nach einem Zurückspielen nach.
- *Ereignisse verteilen:* `dispatch-pass.ts` gibt die offenen **Postfach**-Einträge an die Module. Scheitert eines, wird nur seine Wirkung zurückgerollt und erneut versucht; nach mehreren Versuchen „failed".
- *Lesen und Tag:* Übersicht, „Heute", Verlauf ohne Beträge, Lesestand, Tageszahlen, **Inhaber-Protokoll**; Namen nur für den Inhaber; nach dem Tagesabschluss nimmt der Tag nichts mehr an. **Ruht** (ADR 0033): Schicht und Kassensturz.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung" anders verstehen.
- *Was drin ist:* Grundformen (`Cents`, Idempotenz-Schlüssel, der **Rufnummern-Schlüssel** `phone-key.ts`), Karte samt Angeboten, Bestellung (nur die Auswahl, nie ein Betrag), Zonen, Zeiten, Personen, Geräte, Kundensuche, Löschfristen, Druckaufträge und alle Routen; die **Fehlermeldung** mit festen Listen erlaubter Fehlerarten; die **TLS-Einstellung zur Datenbank** (nie ohne Prüfung).
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (keine Rufnummer in Listen, kein Freitext in Fehlermeldungen).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank; ohne sie könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:* `withTenant` — Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Der **Pool** verwirft eine Leitung nach einem Fehler, auf Wunsch per TLS. Wer ins Ereignis-Log schreibt, legt im selben Schritt die Postfach-Zeile an. `maintenance/` spielt Migrationen und Straßenliste als `fluvo_migrator` ein, von hier kommt die Startprüfung. Jede Tabelle hat Zeilen-Sicherheit und spaltengenaue Rechte, nirgends Löschen für die Laufzeitrolle.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Die Stationen (Telefon, Druck, Küche), angehängt über die Ereignisse des Kerns. Gebaut ist der **Bon-Druck** (`printing/`).
- *Druck-Modul:* legt Druckaufträge nur für **quittierte** Bestellungen an, nicht für eine rohe KI-Bestellung. Beim Abholen entsteht der Bon aus dem heutigen Stand, gedruckt zählt erst nach Bestätigung. Der Hersteller (heute Star) steckt hinter dem Adapter `PrintProvider`.
- *Regeln:* Regel 2 (nie ein anderes Modul); Regel 8; Regel 10 (Drucker austauschbar).

### `apps/backup` — die Sicherung

- *Wofür:* Ein eigener Container, der die Datenbank nach Zeitplan sichert. Ohne ihn gäbe es nur Sicherungen von Hand.
- *Ein Lauf:* Abzug mit der nur lesenden Rolle `fluvo_backup`. Derselbe Strom geht zugleich in `age` (verschlüsselt, der Server kennt nie den Öffnungsschlüssel) und in die **Wegwerf-Probe**, die ihn zurückspielt und Inhalt und Rechte prüft. Nur ein geprüfter, am **zweiten Ort** angekommener Abzug zählt; dort nur neu anlegen, nie überschreiben, im eigenen Ordner Aufräumen nach Frist.
- *Was drin ist:* `serve` (Zeitplan, Verpasstes wird einmal nachgeholt) und `once` (vor einem Update); eine Sperre gegen Doppelläufe; Ablage über **S3** oder „nur lokal"; ein **Lebenszeichen** an den Wächter. Daneben legt der **Löschregister-Schieber** (`register/`) jeden neuen `deletion_log`-Eintrag einzeln verschlüsselt am zweiten Ort ab, lückenlos trotz Reihenfolge, mit eigenem Lebenszeichen.
- *Im Ernstfall:* `fetch` holt eine Sicherung mit einem eigenen **Lese-Zugang** vom zweiten Ort und prüft Prüfsumme und Länge; `decrypt` öffnet sie und reicht den Klartext nur durch die Leitung an das Zurückspielen, nie auf die Platte. `register-fetch`/`register-decrypt` tun dasselbe für das Löschregister, das dann `register:apply` wieder einspielt. Schlüssel und Zugang kommen nur über stdin (`secret-input.ts`), nie als Argument oder im Protokoll.
- *Regeln:* die einzige Ausnahme von `withTenant`, nur lesend und nur im Adapter-Ordner; die Probe prüft Regel 6 und 7 an der Kopie.

---

## 4. Die Werkzeuge drumherum

- **Datenbank und Tests:** echtes PostgreSQL in Docker (`pnpm db:up`), Tests laufen als `fluvo_app`; Vitest (`pnpm test`, `pnpm test:db`), Playwright (`pnpm test:e2e`), axe für Barrierefreiheit. Ohne Umgebungsdatei fahren `pnpm check:throwaway`, `test:e2e:throwaway` und `serve:throwaway` alles gegen eine Wegwerf-Datenbank.
- **Prüfregeln:** `pnpm depcruise` meldet verbotene Importe, `pnpm check:traces` hält AP-Nummern aus dem Code, eine Größenbremse deckelt Funktionen, `pnpm check:docs` die Doku; **Prettier** formatiert. `pnpm check` fährt die ganze Kette, Paket/Türsteher/Server prüft GitHub bei Bedarf.
- **Pilot- und Ernstfall-Werkzeuge:** `tools/db-guard/` schützt Pilotdaten vor `pnpm db:reset`, `tools/pilot-db/` sichert von Hand; die **Ernstfall-Probe** (`tools/restore-check/`, `pnpm check:restore`) spielt eine Sicherung in Wegwerf-Containern auf einen frischen Server zurück und vergleicht Zeilen, Rechte und Inhalt (Docker, nicht Teil von `pnpm check`).
- **Das Paket (Image):** Das `Dockerfile` packt drei Fassungen — `app` (Server samt Tablet-App), `ops` (dazu Migrationen und Betreiber-Befehle), `backup`; Zugangsdaten erst beim Start, `pnpm check:image` prüft es. GitHub lädt `app` und `ops` nach jedem Merge auf `main` in die **private Registry**.
- **Der Türsteher** (`deploy/proxy/`, Traefik): einziger Eingang von außen; beendet die Verschlüsselung, setzt **HSTS**, erzwingt HTTPS, bremst je Absender, protokolliert keine Adressen. `pnpm check:proxy` prüft ihn in Docker.
- **Server und Ausliefern** (`deploy/server/`): `compose.yml` ist der Bauplan — Türsteher, Programm, Datenbank, Sicherung mit Probe, **Betreiber-Container** auf Abruf; jeder Dienst nur in seinen Netzen, jede Rolle nur aus ihrem Netz (`pg_hba.conf`), nur der Türsteher öffnet Ports. `backup/*.json` sind die beiden **OVH**-Richtlinien (Schreiben bzw. Lesen). `deploy.sh`/`rollback.sh` bringen eine Fassung hoch oder zurück (Prüfen → Images nach Digest → Sichern → Umbau → Starten → Lebenszeichen; scheitert etwas, läuft die vorige Fassung, die Datenbank nie zurück, ADR 0064); `host/`-Skripte sperren einen frischen Server zu. `pnpm check:server`, `check:server-stack` und `check:deploy` prüfen alles in Docker.
- **Vorführung:** `pnpm demo` und Varianten (Meldeweg, Sicherung, Angebote); am Gerät `pnpm seed`, dann `pnpm serve`.

---

## 5. Die Sicherheitsnetze

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; ein Drucker sieht nur seine Aufträge; Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche enden mit 429, Nicht-Inhaber mit 403.
- **Keine Personendaten nach außen:** Listen, Verlauf, Lesestand und Fehlermeldungen ohne Rufnummer oder Freitext; Namen sieht nur der Inhaber; gemerkte Daten werden nur bei „Ja" gespeichert, Löschweg und Löschfrist entfernen sie wieder, der Beleg bleibt.
- **Server entscheidet:** Vorschau, Anlegen und Ändern rechnen gleich, auch mit Angebot; kein Gericht ohne Preis, keine fehlende Pflicht-Wahl, keine geratene Zone; geschlossen heißt abgelehnt, auch über Mitternacht; KI und Gerät setzen keinen Preis.
- **Genau einmal:** ein Entwurf ergibt höchstens eine Bestellung; bei gleichzeitigem Ändern, Storno und Abschluss gewinnt genau eines.
- **Netz und Druck:** offline nichts gesendet; jedes Ereignis bekommt seine Postfach-Zeile; Bons nur für quittierte Bestellungen, keiner doppelt; axe ohne Verstoß.
- **Betrieb und Sicherung:** kein Start ohne Datenbank oder Migration; hinter dem Türsteher zählt die echte Absender-Adresse, kein Protokoll trägt eine Adresse; nur ein geprüfter, verschlüsselter, abgelegter Abzug zählt, `fluvo_backup` schreibt nicht, Überschreiben am zweiten Ort scheitert, die Ernstfall-Probe stellt auf einem frischen Server wieder her; eine offene Bestellung bleibt vom Löschen verschont, Gelöschtes aufersteht nach einem Zurückspielen nicht.

Bewusst offen (von Sirat akzeptiert): Drosseln im Server nur je Prozess (Q52), keine TSE (Q2), der endgültige Fristauslöser und die rechtliche Prüfung von Lesestand und namentlicher Zählung (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). **Noch Platzhalter:** „KI und Annahmestopp" ist nur ein Hinweis; eine deaktivierte Person lässt sich nicht wieder aktivieren; nur Erstdruck. **Angebote:** Angebotspreis in der Annahme-Speisekarte und Kombis fehlen. Wächter (`hc-ping.com`) und zweiter Ort (**OVH**) laufen auf dem Testserver; Produktions-Adresse und endgültiges Konto stehen aus, das Sicherungs-Paket lädt noch nicht in die Registry. **Nur geplant:** Prüfung von außen, Telefon, Küche/unterwegs, Mail-Dienst.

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
- **Löschfrist** — Monatszahl des Inhabers; abgelaufene Personendaten löscht eine tägliche Durchsicht von selbst.
- **Löschregister (deletion_log)** — anfügendes Verzeichnis jeder Löschung; verschlüsselt am zweiten Ort gespiegelt, um nach einem Zurückspielen erneut zu löschen.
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
- **Rufnummern-Schlüssel** — aus einer Rufnummer gebildete Kennung, gleich beim Merken, Suchen und Löschen, damit `030 …` und `+49 30 …` zusammenfinden.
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

# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-12-09 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — welche Teile es gibt, wofür, wie sie zusammenhängen, was fertig ist.

---

## 1. In einem Absatz

fluvo kann eine **Speisekarte führen**, **Preise rechnen** samt **Tagespreis-Angeboten** und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, für jeden Kanal gleich (Regel 3). Auf Wunsch **merkt** fluvo Kundendaten und **schlägt Stammkunden vor**; **Löschweg** und **Löschfrist** entfernen sie wieder. Der **Bon-Drucker** druckt Quittiertes, auf Wunsch als **Nachdruck**. Die **Telefon-KI** hat einen **Eingang für Retell**, fünf **Prüf-Funktionen**, ein **Anruf-Protokoll** und je Restaurant eine geprüfte **Einrichtung aus der Vorlage**, die fluvo bei Retell anlegt und **abgleicht**. Bestellen kann sie noch nicht; das **Angebot mit Nummer** dafür steht im Kern. Fällt Netz oder Server aus, heißt es **„auf Papier aufnehmen"**; **fluvo kassiert nicht**. Fürs Betreiben gibt es **Paket**, **Türsteher**, Ausliefern, **Meldeweg** und **automatische Sicherung**.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI (Retell) / Website (später)"]
    TABLET["apps/web-staff"]
    PRINTER["Bon-Drucker"]
    PROXY["Türsteher (deploy/proxy)"]
    API["apps/api — Server"]
    CORE["packages/core — Kern"]
    SCHEMAS["packages/schemas"]
    DB["packages/db"]
    MODULES["packages/modules (Druck, Telefon)"]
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
    MODULES -->|"Prüf-Fragen"| CORE
    MODULES -.->|"Einrichtung"| CLIENT
    CORE --> DB
    MODULES --> DB
    DB --> SCHEMAS
    DB -->|"fluvo_app"| PG
    BACKUP -->|"nur lesen"| PG
    BACKUP -.->|"verschlüsselt"| SAFE
```

Gestrichelt heißt geplant oder noch nicht angeschlossen.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen**, `packages/core` die **Küchenleitung**, `packages/schemas` das **Formular-Set**, `packages/db` das **Lager mit einer Tür**, `packages/modules` die **Stationen**, `apps/web-staff` der **Arbeitsplatz** mit Tür ins **Büro des Inhabers**, davor der **Türsteher**. `apps/backup` ist der **Nachtdienst**, der das Bestellbuch verschlossen außer Haus bringt.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server

- *Wofür:* Der einzige Weg zu den Daten: prüft jede Anfrage, nimmt Restaurant und Rolle aus der Sitzung, reicht an den Kern weiter.
- *Was drin ist:* Start (`pnpm serve`) mit **Startprüfung**, HTTPS selbst oder hinter dem Türsteher, Sicherheits-Header, **Drosseln**, Verteiler, **Takte** der Module (`timer-loop.ts`) und ein Takt, der ab dem Start jede Minute abgelaufene Angebote mit Nummer löscht (`quote-cleanup-loop.ts`).
- *Routen:* Bestellungen samt Ausfall-Lesestand; Einrichtungs-Link einlösen; Kundensuche zur Übernahme; hinter der **Inhaber-Sperre** Pflege, Tageszahlen und Löschfristen. `cloudprnt.ts` ist der **Abhol-Weg** des Druckers; dazu **Nachdruck**-Wunsch und Tablet-Fehler für den Meldeweg.
- *Telefon-Eingang* (`routes/voice-retell*.ts`): je eine Tür für **Anruf-Ereignisse** und **Funktionsaufrufe** von Retell, nur für Absender der **Erlaubnisliste** mit gültiger **Signatur**; der **Agent** bestimmt das Restaurant. Antwort kommt immer, nach einer **Frist** notfalls „ich verbinde Sie". Ohne Retell-Schlüssel und Absenderliste ist der Eingang zu.
- *Meldeweg* (`error-report/`, [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)): Fehler von Server und Tablet laufen an einen **Meldepunkt**; hinaus gehen nur feste Kennungen, gebündelt an einen **Wächter**.
- *Betreiber-Befehle* (`ops/`): Restaurant aus CSV einrichten (`onboard`; Excel-Umwandler: `tools/onboard-sheet/`), Drucker registrieren, Zustellungen neu anstoßen, Löschregister nachspielen (`register:apply`), Telefon-KI verwalten (`voice:register-agent`, `voice:revoke-agent`, `voice:sync-agent [--create]`, `voice:publish-agent`, `voice:measure-menu`), Straßenliste und Migrationen einspielen.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (das Protokoll schwärzt Namen, Adressen und Angebots-Entwürfe).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; entscheiden tut der Server.
- *Grundausstattung:* Einrichtungsseite, **Bereichswahl**, Person + PIN; jede Server-Antwort mit Zod geprüft; **Verbindungs-Ampel**; **Ausfall-Lesestand**.
- *Die Annahme:* **Übersicht**; **„Bestellung ändern"** als neue Fassung; **„Heute"** mit Suche und Verlauf; **„Ausdrucken"**; **„Neue Bestellung"** (Straßenvorschläge, Vorbestellung, **Stammkunden-Vorschlag**) mit **Idempotenz-Schlüssel**.
- *Der Inhaberbereich* (`owner/`): **Übersicht** mit Tageszahlen; **Tagesabschluss**; **Speisekarte**, **Lieferzonen**, **Öffnungszeiten**; **Tagespreis-Angebote** (mit **Feiertagen**); **Löschfristen**; **Mitarbeiter und Geräte**; **Protokoll**.
- *Regeln:* Regel 2 (nur `@fluvo/schemas`, nie der Kern); Regel 5 (die App rechnet nie); Regel 8; Regel 9 (Karte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin und bis wann geliefert wird. Fehlte er, hätte jede Tür eigene Regeln.
- *Rechnen:* Aufpreise, Liefergebühr, Mindestwert; **die eine Rechnung** `quoteOrder` für Anlegen, Vorschau und Ändern. **Angebote:** Gilt eines am **Geschäftstag**, ersetzt es den höheren Kartenpreis (das günstigste gewinnt).
- *Bestellung:* annehmen, auf Wunsch gegen eine vorgelesene Summe geprüft (weicht sie ab: `total_changed`); Zone über PLZ und Zonennamen, nie geraten; ändern als neue Fassung; die **Zustandsmaschine**, nur vorwärts. Der **Nachdruck** protokolliert nur den Wunsch; den Auftrag legt das Druck-Modul an.
- *Pflege:* Karte, Angebote, Zonen, Zeiten, Personen und Geräte. Jeder Befehl prüft die Rolle, protokolliert mit IDs, archiviert statt zu löschen. Der **Karten-Import** füllt eine leere Karte aus CSV-Dateien ([ADR 0057](decisions/0057-speisekarte-import.md)).
- *Stammkunden und Löschen:* Bei „Adresse merken? = Ja" entsteht ein Kundeneintrag, gefunden über den **Rufnummern-Schlüssel**. Der **Löschweg** (`erase-customer-data.ts`) entfernt Personendaten, lässt den Beleg stehen und trägt jede Löschung ins **Löschregister** ein; die tägliche **Löschfrist-Durchsicht** (`retention-pass.ts`) löscht Abgelaufenes.
- *Namensliste* (`menu-names.ts`): nur die Namen von Gerichten, Größen, Wahlen, Extras und Kombis, ohne Preise — die **Hörhilfe** der Telefon-KI, auch „gerade aus", ohne Archiviertes.
- *Verteilen und Takte:* `dispatch-pass.ts` gibt offene **Postfach**-Einträge an die Module, Gescheitertes erneut; `timer-pass.ts` lässt die **Takte** der Module je Restaurant getrennt laufen.
- *Prüf-Fragen fürs Gespräch* (`check-*.ts`, `find-known-customer.ts`): die fünf Prüf-Funktionen, Preise über `quoteOrder`. Sie liefern Codes statt Sätzen und sind kanalneutral.
- *Angebot mit Nummer* (`saved-quotes.ts`, [ADR 0070](decisions/0070-angebot-mit-nummer.md)): hält die gerechnete Bestellung eines Gesprächs fest (`order_quotes`), damit nach dem Ja genau das Vorgelesene entsteht; nur das jüngste gilt, höchstens 10 Minuten. Angelegt wird über `createOrder` mit dessen Summe als Prüfwert. Verwerfen am Gesprächsende ist vorbereitet, `order-quote-cleanup.ts` löscht Abgelaufenes. Noch ohne Route und Aufrufer, nur vorgeführt (`demo:voice-order:throwaway`).
- *Lesen und Tag:* Übersicht, „Heute", Verlauf ohne Beträge, Lesestand, Tageszahlen, **Inhaber-Protokoll**; nach dem Tagesabschluss ist der Tag zu. **Ruht** (ADR 0033): Schicht und Kassensturz.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung" anders verstehen.
- *Was drin ist:* Grundformen (`Cents`, Idempotenz-, **Rufnummern-Schlüssel**), Bestellung und Angebot mit Nummer (die Auswahl, ein Betrag nur als Prüfwert), Karte, Pflege, Druck, alle Routen; zur Telefon-KI die Prüf-Fragen samt **nächstem Schritt** (`order-checks.ts`), Anruf-Ereignisse, **Steckbrief**, Retell-Einrichtung und Abgleich (`voice-*.ts`); die **Fehlermeldung** mit festen Fehlerarten; die **TLS-Einstellung zur Datenbank**.
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (keine Rufnummer in Listen, kein Freitext in Fehlermeldungen).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank; ohne sie könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:* `withTenant` — Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Wer ins Ereignis-Log schreibt, legt im selben Schritt die Postfach-Zeile an. `maintenance/` spielt Migrationen und Straßenliste als `fluvo_migrator` ein. `voice-agent-resolver.ts` findet zu einem Anruf über den Agenten das Restaurant, `voice-sync-scan.ts` die fälligen Abgleiche. Jede Tabelle hat Zeilen-Sicherheit und spaltengenaue Rechte, kein Löschen für die Laufzeitrolle.
- *Betreiber-Zugang* (`operator/`, [ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md)): eine zweite Tür, `withOperator` mit der Rolle `fluvo_operator`, ohne Recht auf Restaurant-Tabellen. Dahinter Betreiber-Konto und **Betreiber-Protokoll**, noch leer. Fehlt die Rolle oder darf sie zu viel, bricht der Umbau-Läufer ab.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Die Stationen, angehängt über den Kern. Gebaut sind der **Bon-Druck** (`printing/`) und der erste Teil des **Telefons** (`voice/`).
- *Druck-Modul:* legt Druckaufträge nur für **quittierte** Bestellungen an. Gedruckt zählt erst nach Bestätigung des Druckers; ein **Nachdruck** ist gekennzeichnet. Star steckt hinter dem Adapter `PrintProvider`.
- *Telefon-Modul:* `handle-check-call.ts` nimmt einen **Funktionsaufruf** der KI an, fragt den Kern und antwortet mit kurzem deutschem Satz (`speech/`) und nächstem Schritt. Rufnummer und Name gehen nie an die KI. `call-log.ts` schreibt das **Anruf-Protokoll** (`voice_calls`); `register-agent.ts` ordnet Agent und Restaurant zu (`voice_agents`). Retell-Eigenes liegt in `providers/retell/` hinter den Adaptern `VoiceProvider` und `VoiceAgentAdmin` (Verwaltung, `admin.ts`).
- *Einrichtung der Telefon-KI* ([ADR 0068](decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md)): `agent-spec.ts` baut je Restaurant den **Steckbrief** mit **Fingerabdruck**. Daraus und aus der festen **Vorlage** (`providers/retell/template/`) entsteht die Retell-Einrichtung. Vor jedem Senden hakt eine **Prüfliste** sie ab, etwa KI-Ansage wörtlich, kein Betrag, keine Rufnummer. Version 1 nimmt bis zur Summe auf und sagt dann ehrlich, dass sie nicht abschließt.
- *Abgleich mit Retell* (`sync-*.ts`, `create-agent.ts`, `publish-agent.ts`): Ein geänderter Kartenname markiert den **Abgleich-Stand** (`voice_agent_syncs`), Preis und Verfügbarkeit nicht. Ein **Takt** (alle 30 Sekunden) schreibt nach 2 Minuten Ruhe (höchstens 15) die Einrichtung als **Entwurf** zu Retell, mit **Gegenprobe**. Live geht sie per Befehl, von selbst nur bei reiner Namensänderung und erlaubendem Schalter. Bei Fehlern wartet fluvo immer länger und meldet nach 6 Versuchen.
- *Regeln:* Regel 2 (nie ein anderes Modul); Regel 5 (Preise und Zone nur aus dem Kern); Regel 8; Regel 9 (zu Retell nur Namen, die Karte kommt vom Server); Regel 10 (Anbieter austauschbar).

### `apps/backup` — die Sicherung

- *Wofür:* Ein eigener Container, der die Datenbank nach Zeitplan sichert.
- *Ein Lauf:* Abzug mit der nur lesenden Rolle `fluvo_backup`, zugleich in `age` (der Server kennt den Öffnungsschlüssel nie) und in die **Wegwerf-Probe**, die Inhalt und Rechte prüft.
- *Was drin ist:* `serve` (Zeitplan) und `once` (vor einem Update); Ablage über **S3** oder „nur lokal"; ein **Lebenszeichen** an den Wächter. `register/` legt jeden neuen Löschregister-Eintrag verschlüsselt am zweiten Ort ab.
- *Im Ernstfall:* `fetch` holt eine Sicherung mit eigenem **Lese-Zugang** vom zweiten Ort, `decrypt` entschlüsselt ohne Klartext auf der Platte; ebenso fürs Löschregister.
- *Regeln:* die einzige Ausnahme von `withTenant`, nur lesend und nur im Adapter-Ordner; die Probe prüft Regel 6 und 7 an der Kopie.

---

## 4. Die Werkzeuge drumherum

- **Datenbank und Tests:** echtes PostgreSQL in Docker (`pnpm db:up`), Tests laufen als `fluvo_app`; Vitest (`pnpm test`, `pnpm test:db`), Playwright, axe für Barrierefreiheit. `…:throwaway`-Befehle nutzen eine Wegwerf-Datenbank.
- **Prüfregeln:** `pnpm depcruise` meldet verbotene Importe, trennt auch Betreiber- und Restaurant-Code; `check:traces` hält AP-Nummern aus dem Code, eine Größenbremse deckelt Funktionen, `check:docs` die Doku; **Prettier** formatiert. `pnpm check` fährt die ganze Kette.
- **Pilot- und Ernstfall-Werkzeuge:** `tools/db-guard/` schützt Pilotdaten vor `pnpm db:reset`; die **Ernstfall-Probe** (`pnpm check:restore`) spielt eine Sicherung auf einen frischen Server zurück und vergleicht.
- **Paket (Image):** Das `Dockerfile` packt `app`, `ops` (mit Betreiber-Befehlen) und `backup`, ohne Zugangsdaten; GitHub legt sie nach jedem Merge in die **private Registry**.
- **Der Türsteher** (`deploy/proxy/`, Traefik): einziger Eingang von außen; setzt **HSTS**, erzwingt HTTPS, bremst je Absender.
- **Server und Ausliefern** (`deploy/server/`): `compose.yml` ist der Bauplan aller Container samt **Betreiber-Container** auf Abruf; nur der Türsteher öffnet Ports. `deploy.sh`/`rollback.sh` bringen eine Fassung hoch oder zurück (scheitert etwas, läuft die vorige weiter).
- **Vorführung:** `pnpm demo` und Varianten (Meldeweg, Sicherung, Angebote, Onboarding, viermal Telefon); `pnpm serve:printer:throwaway` zeigt Drucker ohne Gerät.

---

## 5. Die Sicherheitsnetze

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche 429, Nicht-Inhaber 403.
- **Keine Personendaten nach außen:** Listen, Verlauf, Lesestand und Fehlermeldungen ohne Rufnummer oder Freitext; Namen sieht nur der Inhaber; gemerkte Daten nur bei „Ja", Löschen lässt den Beleg stehen.
- **Server entscheidet:** Vorschau, Anlegen und Ändern rechnen gleich, auch mit Tagespreis-Angebot; kein Gericht ohne Preis, keine fehlende Pflicht-Wahl, keine geratene Zone; geschlossen heißt abgelehnt; KI und Gerät setzen keinen Preis; eine abweichende Summe legt nichts an.
- **Angebot mit Nummer:** nur im eigenen Restaurant und Gespräch, nur das jüngste, nie nach 10 Minuten; doppeltes Anlegen ergibt eine Bestellung; Entwurf nie im Protokoll.
- **Telefon-KI:** fremder Absender, falsche Signatur oder unbekannter Agent wird abgewiesen; kein Gesprächstext im Protokoll; die Vorlage besteht die Prüfliste; Umbenennen löst einen Abgleich aus, Preis oder „gerade aus" nicht; von zwei gleichzeitigen Abgleichen schreibt einer; live geht nur Zurückgelesenes.
- **Genau einmal:** derselbe Idempotenz-Schlüssel ergibt höchstens eine Bestellung; bei gleichzeitigem Ändern, Storno und Abschluss gewinnt genau eines.
- **Netz und Druck:** offline nichts gesendet; kein Bon doppelt; axe ohne Verstoß.
- **Betrieb und Sicherung:** kein Start ohne Datenbank oder Migration; kein Protokoll trägt eine Absender-Adresse; nur ein geprüfter, verschlüsselter, abgelegter Abzug zählt; die Ernstfall-Probe stellt wieder her; eine offene Bestellung bleibt verschont, Gelöschtes kehrt nach Zurückspielen nicht zurück.

Bewusst offen: Drosseln je Prozess (Q52), keine TSE (Q2), Rechtsfragen (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand: [Roadmap](roadmap.md) und [AP-Übersicht](arbeitspakete/README.md). **Noch Platzhalter:** „KI und Annahmestopp" ist nur ein Hinweis; Deaktivierte lassen sich nicht reaktivieren. **Nachdruck:** Störungsanzeige, Verlaufseintrag und Probe am echten Drucker fehlen. **Angebote:** Der Angebotspreis fehlt in der Annahme. Wächter und zweiter Ort (**OVH**) laufen auf dem Testserver; die Produktions-Adresse steht aus. **Telefon:** Bestellung anlegen und Durchstellen durch die KI, Notfall-Agent (in Produktion ist der Eingang aus); Löschfrist fürs Anruf-Protokoll; Extras und abgewählte Zutaten in den Prüf-Funktionen. **Betreiber-Bereich:** nur der Datenbank-Zugang; Anmeldung, Oberfläche, Kundenliste, Vertrag, Rechnungsdaten fehlen. **Nur geplant:** Prüfung von außen, Küche/unterwegs, Mail-Dienst.

---

## 7. Glossar

- **Abgleich-Stand (voice_agent_syncs)** — je Agent: was bei Retell stehen soll, was dort steht, was live ist.
- **Abhol-Weg (CloudPRNT)** — der Drucker holt seine Bons selbst.
- **age** — verschließt Dateien mit öffentlichem Schlüssel; öffnen kann nur der private.
- **Agent (Retell)** — die Telefon-KI eines Restaurants bei Retell; zeigt fluvo das Restaurant.
- **Angebot mit Nummer (order_quotes)** — die gerechnete Bestellung, die die KI vorliest; nach dem Ja entsteht genau sie.
- **Anruf-Protokoll (voice_calls)** — je Anruf Beginn, Ende, Dauer, Ergebnis; ohne Rufnummer.
- **Ausfall-Lesestand** — Kopie der offenen Bestellungen im Gerät, ohne Namen.
- **Bereichswahl** — Startbildschirm: Annahme oder Inhaber.
- **Betreiber-Container** — kurzlebiger Container für Betreiber-Befehle.
- **Betreiber-Protokoll** — nur anfügbare Liste aller Betreiber-Handgriffe.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **Container / Docker** — Kiste für ein Programm samt Zubehör.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, gleich welcher Kanal.
- **Datenbank-Rollen** — `fluvo_app` (Laufzeit), `fluvo_migrator` (Umbau), `fluvo_backup` (nur lesen), `fluvo_operator` (Betreiber).
- **Drossel (Rate-Limit)** — bremst zu viele Anfragen (429).
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile.
- **Entwurf (Retell)** — Fassung, die erst durch Veröffentlichen live geht.
- **Erlaubnisliste** — feste Liste erlaubter Absender-Adressen.
- **Fassung** — ein Stand der Positionen einer Bestellung; Ändern legt eine neue an.
- **Geschäftstag** — nach Mitternacht zählt bis zur Tagesgrenze noch der Vortag.
- **Funktionsaufruf** — die KI fragt im Gespräch bei fluvo nach, wie ein Kellner in der Küche.
- **Fingerabdruck** — Prüfsumme über den Steckbrief; ändert sie sich, ist ein Abgleich fällig.
- **Gegenprobe** — Zurücklesen, ob bei Retell steht, was fluvo schickte.
- **Hörhilfe** — Kartennamen, auf die die Spracherkennung besonders achtet.
- **HSTS** — Anweisung an den Browser, die Seite nur verschlüsselt aufzurufen.
- **Idempotenz-Schlüssel** — Kennung, damit eine doppelte Aktion nur einmal wirkt.
- **Lebenszeichen** — Nachricht „lebt"; bleibt sie aus, alarmiert der Wächter.
- **Löschfrist** — Monate, nach denen Personendaten von selbst gelöscht werden.
- **Löschregister (deletion_log)** — Verzeichnis jeder Löschung; am zweiten Ort gespiegelt, damit nach Zurückspielen erneut gelöscht wird.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit.
- **Meldeweg / Meldepunkt** — fluvos eigener Weg für Fehlermeldungen, auch der Takte.
- **Migration** — nummerierter Umbauschritt an der Datenbank.
- **Nachdruck** — erneuter Bon auf Wunsch des Personals; trägt „NACHDRUCK".
- **Nächster Schritt** — fester Code, was die KI als Nächstes tut, etwa nach der Größe fragen.
- **OVH** — Anbieter des zweiten Orts (Datei-Speicher).
- **Postfach / Verteiler** — je Ereignis eine Zeile; der Verteiler gibt sie an die Module.
- **Prüfliste** — feste Regeln, die jede Retell-Einrichtung erfüllen muss.
- **Prüf-Funktion** — Frage der KI an den Kern, die nur liest.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest.
- **Quittieren** — „gesehen, ich kümmere mich": Häkchen an einer Bestellung.
- **Registry** — Ablage für fertige Pakete.
- **Retell** — Anbieter, der das Telefonat führt und die KI sprechen lässt.
- **Row-Level-Security (Zeilen-Sicherheit)** — Datenbank-Sperre, die jede Zeile nur ihrem Restaurant zeigt.
- **Rufnummern-Schlüssel** — Kennung aus der Rufnummer, damit `030 …` und `+49 30 …` zusammenfinden.
- **S3** — verbreitete Schnittstelle für Datei-Speicher.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist.
- **Signatur** — Prüfsumme mit geheimem Schlüssel; beweist den Absender.
- **Startprüfung** — prüft vor dem Start Datenbank und Migrationen.
- **Steckbrief (AgentSpec)** — Name, Namensliste und Vorlagen-Version der Telefon-KI eines Restaurants.
- **Takt** — regelmäßiger Hintergrund-Lauf je Restaurant.
- **Tagespreis-Angebot** — günstigerer Preis für Gerichte an bestimmten Tagen.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **TLS** — Verschlüsselung einer Verbindung, wie das Schloss im Browser.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung.
- **Türsteher (Reverse-Proxy, Traefik)** — nimmt Anfragen von außen an, reicht sie weiter.
- **Verbindungs-Ampel** — zeigt online, offline oder gestört; bei Störung auf Papier.
- **Vorlage** — der für alle Restaurants gleiche, nummerierte Gesprächsablauf.
- **Wächter** — Dienst außerhalb des Servers, der bei Fehlern alarmiert.
- **Wegwerf-Probe** — Datenbank im Speicher, in die jede Sicherung probeweise zurückgeht.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone** — Liefergebiet als Ortsteil mit PLZ, Gebühr und Mindestwert.
- **Zustandsmaschine** — die erlaubten Statuswege, nur vorwärts.
- **Zwei-Restaurant-Test** — zwei erfundene Restaurants, die sich nicht sehen dürfen.
- **Zweiter Ort** — Speicher außerhalb des Servers für die Sicherungen.

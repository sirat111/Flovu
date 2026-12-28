# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-12-28 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — welche Teile es gibt, wofür und wie weit.

---

## 1. In einem Absatz

fluvo führt die **Speisekarte**, rechnet **Preise** samt **Tagespreis-Angeboten** und nimmt über den Kern-Befehl `createOrder` **Bestellungen** an, für jeden Kanal gleich (Regel 3). Auf Wunsch **merkt** es Kundendaten und **schlägt Stammkunden vor**; **Löschweg** und **Löschfrist** entfernen sie wieder. Der **Bon-Drucker** druckt Quittiertes, auch als **Nachdruck**. Die **Telefon-KI** nimmt Anrufe über **Retell** an, entscheidet **vor dem Abheben** und legt nach dem Ja die Bestellung an; je Restaurant **Bestell- und Notfall-Agent** aus einer Vorlage, die fluvo **abgleicht**, dazu der Schalter **„KI-Annahme an/aus“**. Bei Ausfall heißt es **„auf Papier aufnehmen"**; **fluvo kassiert nicht**. Eine öffentliche **Website** zeigt je Restaurant die Karte, bestellen kann sie noch nicht. Fürs Betreiben: **Paket**, **Türsteher**, Ausliefern, **Meldeweg**, **Sicherung** und der beginnende **Betreiber-Bereich** samt Anmeldung und **Zugriff**.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI (Retell)"]
    SITE["apps/site — Website"]
    TABLET["apps/web-staff"]
    OPERATOR["apps/web-operator"]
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
    SITE -.->|"liest Karte"| PROXY
    TABLET -->|"HTTPS"| PROXY
    OPERATOR -->|"HTTPS"| PROXY
    PRINTER -->|"holt Bons"| PROXY
    PROXY --> API
    TABLET --> SCHEMAS
    OPERATOR --> SCHEMAS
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

Gestrichelt: geplant oder nicht angeschlossen.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen**, `packages/core` die **Küchenleitung**, `packages/schemas` das **Formular-Set**, `packages/db` das **Lager mit einer Tür**, `packages/modules` die **Stationen**, `apps/web-staff` der **Arbeitsplatz** samt **Büro des Inhabers**, `apps/web-operator` das **Hinterzimmer des Betreibers**, davor der **Türsteher**. `apps/site` ist das **Schaufenster**, `apps/backup` der **Nachtdienst**.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server

- *Wofür:* Einziger Weg zu den Daten: prüft jede Anfrage, nimmt Restaurant und Rolle aus der Sitzung.
- *Was drin ist:* Start (`pnpm serve`) mit **Startprüfung**, Sicherheits-Header, **Drosseln**, Verteiler, **Takte**.
- *Routen:* Bestellungen samt Ausfall-Lesestand, Einrichtungs-Link, Kundensuche zur Übernahme; hinter der **Inhaber-Sperre** Pflege, Tageszahlen, Löschfristen; `ai-intake.ts` schaltet die **KI-Annahme**; `cloudprnt.ts` ist der **Abhol-Weg** des Druckers, dazu **Nachdruck**-Wunsch und Tablet-Fehler.
- *Telefon-Eingang* (`routes/voice-retell*.ts`): Türen für **Anruf-Ereignisse** und **Funktionsaufrufe** von Retell, nur von der **Erlaubnisliste** mit **Signatur**, der **Agent** bestimmt das Restaurant; ohne Schlüssel und Absenderliste zu. Die Tür **vor dem Abheben** antwortet binnen einer Sekunde, sonst leer; eine **Flut-Bremse** deckelt gleichzeitige KI-Anrufe.
- *Meldeweg* (`error-report/`, [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)): Fehler von Server und Tablet gehen an einen **Meldepunkt**, hinaus nur feste Kennungen, gebündelt an den **Wächter**.
- *Live-Meldung* ([ADR 0076](decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)): sagt dem Tablet „neu laden“. Schweigt das Annahme-Tablet zwei Minuten (`sign-of-life.ts`), pausiert die KI. Das **Server-Log** (`logger.ts`) schwärzt Personendaten und Geheimnisse.
- *Betreiber-Befehle* (`ops/`): Restaurant anlegen (`tenant:create`, `--test` setzt die **Testmarke**) oder aus CSV einrichten, Drucker registrieren, Zustellungen anstoßen, Löschregister nachspielen, Telefon-KI verwalten, Straßen und Migrationen einspielen.
- *Betreiber-Anmeldung* (`src/operator/`, [ADR 0071](decisions/0071-betreiber-zugang.md)): Der **Rechnername** trennt die Apps; Konten verwaltet nur `operator-account`.
- *Betreiber-Zugriff* (`staff-access/`, [ADR 0075](decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md)): Nach erneutem Einmal-Code arbeitet der Betreiber befristet als Inhaber eines Restaurants, ohne Personen, Geräte, Löschen, Kasse; er gilt erst nach Eintrag in beiden Protokollen und geht an den Wächter. In Produktion aus (Q116).
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung, auch für den Betreiber), Regel 8 (Server-Log).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* App im Tablet-Browser: zeigt an, schickt Befehle; entscheiden tut der Server.
- *Grundausstattung:* Einrichtungsseite, **Bereichswahl**, Person + PIN; jede Server-Antwort mit Zod geprüft; **Verbindungs-Ampel**; **Ausfall-Lesestand**.
- *Die Annahme:* **Übersicht** mit **„Zurückrufen“**; **„Bestellung ändern"** als neue Fassung; **„Heute"** mit Suche und Verlauf; **„Ausdrucken"**; **„Neue Bestellung"** (Straßenvorschläge, Vorbestellung, **Stammkunden-Vorschlag**) mit **Idempotenz-Schlüssel**; **KI-Annahme**-Schalter; `live/` **klingelt**.
- *Der Inhaberbereich* (`owner/`): **Übersicht** mit Tageszahlen; **Tagesabschluss**; **Speisekarte**, **Lieferzonen**, **Öffnungszeiten**; **Tagespreis-Angebote** mit **Feiertagen**; **Löschfristen**; **Mitarbeiter und Geräte**; **KI und Annahmestopp** (nur An/Aus); **Protokoll**.
- *Im Betreiber-Zugriff* (`operator/`): mit Hinweisbalken, nichts im Gerät; offen ist nur, was der Server erlaubt.
- *Regeln:* Regel 2 (nur `@fluvo/schemas`, nie der Kern); Regel 5 (rechnet nie); Regel 8; Regel 9 (Karte nur vom Server).

### `apps/web-operator` — der Betreiber-Bereich

- *Wofür:* App des Betreibers.
- *Was drin ist:* Anmelde-Seite, Seitenleiste, Bereiche: Kundenliste mit „In den Betrieb gehen“, **Vertrag** (ausgeschaltet), **Preisliste** (Fassungen „gültig ab“).
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`); der Server entscheidet.

### `apps/site` — die Restaurant-Website

- *Wofür:* Öffentliche Website je Restaurant, die die Speisekarte live aus flovu zeigt. Nur ansehen, kein Bestellen.
- *Was drin ist:* je Restaurant ein eigener **Auftritt** (das Aussehen als eigener Code), gemeinsame **Bausteine** für Karte und Seitenrahmen, zwei erfundene Beispiel-Auftritte; rein server-gezeichnet (Astro). Die **Adresse im Browser** wählt den Auftritt; die Karte kommt über einen öffentlichen, gebremsten, nur lesenden Leseweg der API (`public-menu`), der die Adresse per **`site_hosts`** zuordnet. Unbekannte Adresse → neutrale **Fehlseite** ohne Echo.
- *Offen:* Fertig ist nur das Ansehen. Noch nicht da: Bestellen, Online-Zahlung, eigene Domains, echte Kunden-Auftritte, Inhalt von Impressum und Datenschutz (Platzhalter); in kein Server-Image eingebaut, also nicht ausgeliefert.
- *Regeln:* Regel 2 (nur `@fluvo/schemas`), Regel 5 (rechnet nie), Regel 8, Regel 9 (Karte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen: Preise, erlaubte Zustände, Liefergebiet.
- *Rechnen:* Aufpreise, Liefergebühr, Mindestwert; **die eine Rechnung** `quoteOrder` für Anlegen, Vorschau und Ändern. **Angebote:** Gilt eines am **Geschäftstag**, ersetzt es den höheren Kartenpreis (günstigstes gewinnt).
- *Bestellung:* annehmen, auf Wunsch gegen die vorgelesene Summe geprüft; Zone über PLZ und Zonennamen, nie geraten; ändern als neue Fassung; **Zustandsmaschine** nur vorwärts.
- *Pflege:* Karte, Angebote, Zonen, Zeiten, Personen, Geräte und die **Durchstellnummer** (Pflicht, nie die Hauptnummer, nur der Inhaber ändert sie); jeder Befehl prüft die Rolle, protokolliert mit IDs, archiviert statt zu löschen. Der **Karten-Import** füllt eine leere Karte aus CSV ([ADR 0057](decisions/0057-speisekarte-import.md)).
- *Stammkunden und Löschen:* Bei „Adresse merken? = Ja" entsteht ein Kundeneintrag über den **Rufnummern-Schlüssel**. Der **Löschweg** entfernt Personendaten, lässt den Beleg stehen, trägt ins **Löschregister** ein; die tägliche **Löschfrist-Durchsicht** löscht Abgelaufenes.
- *Namensliste* (`menu-names.ts`): Kartennamen ohne Preise und Archiviertes — die **Hörhilfe** der Telefon-KI.
- *Verteilen und Takte* (`pass-loop.ts`): **Postfach**-Einträge gehen an die Module, **Takte** laufen je Restaurant getrennt.
- *Prüf-Fragen fürs Gespräch* (`check-*.ts`): die fünf Prüf-Funktionen, Preise über `quoteOrder`, Codes statt Sätzen, kanalneutral.
- *Angebot mit Nummer* (`saved-quotes.ts`, [ADR 0070](decisions/0070-angebot-mit-nummer.md)): gerechnete Bestellung eines Gesprächs, damit nach dem Ja genau das Vorgelesene entsteht; höchstens 10 Minuten, **nicht quittiert**.
- *Lesen und Tag:* Übersicht, „Heute", Verlauf ohne Beträge, Lesestand, Tageszahlen, **Inhaber-Protokoll**; nach Tagesabschluss ist der Tag zu. **Ruht** (ADR 0033): Schicht und Kassensturz.
- *Betreiber-Anmeldung* (`operator-auth/`): prüft Passwort und **Einmal-Code**; falsche Versuche pausieren oder sperren; die **Sitzung** lebt nur im Arbeitsspeicher, endet nach 30 Minuten Ruhe.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod), gegen die Server und Apps prüfen.
- *Was drin ist:* Grundformen (`Cents`, Idempotenz-, **Rufnummern-Schlüssel**), Bestellung, Angebot mit Nummer, Karte, Pflege, Druck, Routen, die öffentliche Karten-Antwort der Website; zur Telefon-KI Prüf-Fragen mit **nächstem Schritt**, Anruf-Ereignisse, **Steckbrief**, Einrichtung und Abgleich; **Fehlermeldung** mit festen Fehlerarten; Betreiber-Anmeldung und -Handlungen.
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (keine Personendaten in Listen und Fehlermeldungen).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Einzige Tür zur Datenbank; ohne sie läse Code an der Mandantentrennung vorbei.
- *Was drin ist:* `withTenant` öffnet die Transaktion, legt das Restaurant per `SET LOCAL` fest; Ereignis und Postfach-Zeile entstehen im selben Schritt. `maintenance/` spielt Migrationen und Straßenliste als `fluvo_migrator` ein. Jede Tabelle hat Zeilen-Sicherheit und spaltengenaue Rechte, kein Löschen für die Laufzeitrolle.
- *Betreiber-Zugang* (`operator/`, [ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md)): zweite Tür `withOperator` (Rolle `fluvo_operator`), ohne Recht auf Restaurant-Tabellen; dahinter Betreiber-Konten, **Preisliste**, **Rechnungsdaten**, **Vertrag** (ausgeschaltet) und das **Betreiber-Protokoll**.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Stationen am Kern: **Bon-Druck** (`printing/`) und **Telefon** (`voice/`).
- *Druck-Modul:* KI-Bestellungen drucken beim **Quittieren**, spätestens nach 2 Minuten als **Notdruck**.
- *Telefon-Modul:* beantwortet **Funktionsaufrufe** der KI über den Kern mit Satz und nächstem Schritt; `quote_order` legt das Angebot ab, `create_order` daraus die Bestellung (Annahme „· KI"); Rufnummer und Name bekommt die KI nie. Das **Anruf-Protokoll** (`voice_calls`) hält jeden Anruf, `register-agent.ts` ordnet Agent und Restaurant zu. Retell-Eigenes liegt hinter `VoiceProvider` und `VoiceAgentAdmin`.
- *KI-Annahme:* abgenommen wird nur bei „an“ **und** geöffnet.
- *Vor dem Abheben* (`inbound-decision.ts`): KI aus, zu, Tag abgeschlossen oder zu viele Anrufe → **Notfall-Agent**, der mit festem Satz an die **Durchstellnummer** durchstellt, auch wenn unser Server schweigt; sonst **Bestell-Agent**, in veröffentlichter Fassung.
- *Einrichtung und Abgleich* ([ADR 0068](decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md)): `agent-spec.ts` baut je Restaurant den **Steckbrief** mit **Fingerabdruck**; daraus und aus der festen **Vorlage** entsteht die Retell-Einrichtung, die vor jedem Senden eine **Prüfliste** besteht. Ein geänderter Kartenname markiert den **Abgleich-Stand** (`voice_agent_syncs`), eine neue Durchstellnummer den des Notfall-Agenten; je Agent schreibt ein **Takt** den **Entwurf** zu Retell, mit **Gegenprobe**, live per Befehl oder selbst; die vorige Fassung lässt sich zurückholen. Scheitern meldet flovu.
- *Regeln:* Regel 2 (nie ein anderes Modul); Regel 5 (Preise und Zone nur aus dem Kern); Regel 8; Regel 9 (zu Retell nur Namen); Regel 10 (Anbieter austauschbar).

### `apps/backup` — die Sicherung

- *Wofür:* Eigener Container, der die Datenbank nach Zeitplan sichert.
- *Ein Lauf:* Abzug mit der Leserolle `fluvo_backup`, zugleich in `age` (den Öffnungsschlüssel kennt der Server nie) und in die **Wegwerf-Probe**, die Inhalt und Rechte prüft.
- *Was drin ist:* `serve` (Zeitplan) und `once` (vor einem Update); Ablage über **S3** oder „nur lokal", ein **Lebenszeichen** an den Wächter; `register/` legt Löschregister-Einträge verschlüsselt am zweiten Ort ab. Im Ernstfall holen `fetch` und `decrypt` Sicherung oder Löschregister ohne Klartext auf der Platte.
- *Regeln:* Ausnahme von `withTenant`, nur lesend, nur im Adapter-Ordner; die Probe prüft Regel 6 und 7 an der Kopie.

---

## 4. Die Werkzeuge drumherum

- **Datenbank und Tests:** echtes PostgreSQL in Docker (`pnpm db:up`), Tests als `fluvo_app`; Vitest, Playwright und axe (Barrierefreiheit); `…:throwaway`-Befehle nutzen eine Wegwerf-Datenbank.
- **Prüfregeln:** `depcruise` meldet verbotene Importe, `check:traces` hält AP-Nummern aus dem Code, `check:migrations` lässt Datenbank-Umbauten nur hinzufügen, eine Größenbremse deckelt Funktionen, `check:docs` die Doku, **Prettier** formatiert; `pnpm check` fährt alles.
- **Pilot- und Ernstfall:** `db-guard` schützt Pilotdaten vor `db:reset`; die **Ernstfall-Probe** (`check:restore`) spielt eine Sicherung zurück.
- **Paket und Ausliefern:** das `Dockerfile` packt Server (samt Tablet- und Betreiber-App), Migrationen/Betreiber-Befehle und Sicherung ohne Zugangsdaten; GitHub legt sie nach jedem Merge in die **private Registry**. Der **Türsteher** (`deploy/proxy/`, Traefik) ist der einzige Eingang von außen, setzt **HSTS**, erzwingt HTTPS, bremst je Absender; `deploy/server/` liefert aus und zurück.
- **Vorführung:** `pnpm demo` und Varianten zeigen Annahme, Drucker, Betreiber-App und Website.

---

## 5. Die Sicherheitsnetze

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche und Nicht-Inhaber abgewiesen; die Betreiber-App nur unter ihrem Rechnernamen, der Betreiber-Zugriff einmalig.
- **Keine Personendaten nach außen:** Listen, Verlauf, Lesestand, Fehlermeldungen und öffentliche Karte ohne Rufnummer oder Freitext; Server-Log geschwärzt; Namen sieht nur der Inhaber; gemerkt wird nur bei „Ja".
- **Server entscheidet:** Vorschau, Anlegen und Ändern rechnen gleich; keine geratene Zone; KI und Gerät setzen keinen Preis; abweichende Summe legt nichts an.
- **Angebot mit Nummer:** nur im eigenen Gespräch, nur das jüngste; doppeltes Anlegen ergibt eine Bestellung.
- **Telefon-KI:** fremder Absender, falsche Signatur, unbekannter Agent abgewiesen; kein Gesprächstext im Protokoll; Vorlage besteht die Prüfliste und legt nur nach dem Ja an; KI-Annahme im Zweifel aus.
- **Genau einmal:** ein Idempotenz-Schlüssel, höchstens eine Bestellung; von gleichzeitigem Ändern, Storno und Abschluss gewinnt eines; offline wird nichts gesendet, kein Bon doppelt.
- **Betrieb und Sicherung:** kein Start ohne Datenbank oder Migration; nur ein geprüfter, verschlüsselter Abzug zählt; die Ernstfall-Probe stellt wieder her; Gelöschtes kehrt nicht zurück.

---

## 6. Was fehlt

Stand und Reihenfolge stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md); dort auch die vielen kleinen Lücken. Erst Platzhalter oder Anfang sind der Annahmestopp (nur An/Aus), das Bestellen über die Website, der echte Notfall-Agent bei Retell und der Betreiber-Bereich. Nur geplant: Prüfung von außen, Küche/unterwegs, Mail-Dienst.

---

## 7. Glossar

- **Abgleich-Stand (voice_agent_syncs)** — je Agent: Soll, Stand bei Retell, Live-Fassung.
- **Abhol-Weg (CloudPRNT)** — Drucker holt Bons selbst.
- **age** — verschließt Dateien mit öffentlichem Schlüssel, öffnen nur mit privatem.
- **Agent (Retell)** — Telefon-KI eines Restaurants bei Retell.
- **Angebot mit Nummer (order_quotes)** — gerechnete Bestellung, die die KI vorliest.
- **Anruf-Protokoll (voice_calls)** — je Anruf Beginn, Ende, Dauer, Ergebnis, ohne Rufnummer.
- **Astro** — Werkzeug für Websites, die der Server fertig zeichnet, ohne Skript im Browser.
- **Auftritt** — Aussehen einer Restaurant-Website, je Restaurant eigener Code.
- **Ausfall-Lesestand** — Kopie offener Bestellungen im Gerät, ohne Namen.
- **Bereichswahl** — Startbildschirm: Annahme oder Inhaber.
- **Betreiber-Protokoll** — nur anfügbare Liste der Handgriffe.
- **Betreiber-Zugriff** — Betreiber arbeitet befristet in einem Restaurant.
- **Durchstellnummer (transfer_phone)** — zweite Nummer zum Weiterverbinden.
- **Einmal-Code (TOTP)** — sechs wechselnde Ziffern aus der Authenticator-App.
- **Cents** — Geld als Ganzzahl in Cent.
- **Container** — Kiste für ein Programm samt Zubehör.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, jeder Kanal.
- **Datenbank-Rollen** — `fluvo_app` (Laufzeit), `fluvo_migrator` (Umbau), `fluvo_backup` (nur lesen), `fluvo_operator` (Betreiber).
- **Drossel (Rate-Limit)** — bremst zu viele Anfragen (429).
- **Ereignis-Log (order_events)** — das Bestellbuch: je Ereignis eine nie veränderte Zeile.
- **Entscheidung vor dem Abheben** — fluvo sagt Retell, welcher Agent rangeht oder ob abgelehnt wird.
- **Entwurf (Retell)** — geht erst durch Veröffentlichen live.
- **Erlaubnisliste** — erlaubte Absender-Adressen.
- **Fassung** — Stand der Positionen einer Bestellung; Ändern legt einen neuen an.
- **Funktionsaufruf** — Rückfrage der KI bei fluvo.
- **Geschäftstag** — bis zur Tagesgrenze zählt der Vortag.
- **Fingerabdruck** — Prüfsumme des Steckbriefs; neu heißt Abgleich.
- **Flut-Bremse** — begrenzt gleichzeitige KI-Anrufe.
- **Gegenprobe** — Zurücklesen, ob Retell hat, was fluvo schickte.
- **Hörhilfe** — Kartennamen für die Spracherkennung.
- **HSTS** — Browser ruft nur verschlüsselt auf.
- **Idempotenz-Schlüssel** — doppelte Aktion wirkt nur einmal.
- **KI-Annahme (voice_intake_settings)** — Schalter je Restaurant für die Telefon-KI; ohne Eintrag aus.
- **Lebenszeichen** — „lebt"-Nachricht; bleibt sie aus, alarmiert der Wächter.
- **Löschfrist** — Monate, bis Personendaten von selbst gelöscht werden.
- **Löschregister (deletion_log)** — Verzeichnis jeder Löschung, am zweiten Ort gespiegelt.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit.
- **Meldeweg / Meldepunkt** — fluvos Weg für Fehlermeldungen, auch der Takte.
- **Migration** — nummerierter Umbau der Datenbank.
- **Nachdruck** — erneuter Bon auf Wunsch, mit „NACHDRUCK".
- **Nächster Schritt** — fester Code, was die KI als Nächstes tut.
- **Notfall-Agent** — zweite Telefon-KI je Restaurant, die nur durchstellt.
- **OVH** — Anbieter des zweiten Orts (Datei-Speicher).
- **Postfach / Verteiler** — je Ereignis eine Zeile, die der Verteiler den Modulen bringt.
- **Rückruf-Zettel (callback_tickets)** — wenn die KI nicht weiterkommt („Zurückrufen“).
- **Prüfliste** — feste Regeln für jede Retell-Einrichtung.
- **Prüf-Funktion** — lesende Frage der KI an den Kern.
- **quoteOrder** — die eine Rechnung einer Bestellung, nur lesend.
- **Quittieren** — Häkchen „gesehen, ich kümmere mich".
- **Registry** — Ablage fertiger Pakete.
- **Retell** — Anbieter, der Telefonat und KI-Stimme führt.
- **Row-Level-Security (Zeilen-Sicherheit)** — zeigt jede Zeile nur ihrem Restaurant.
- **Rufnummern-Schlüssel** — Kennung aus der Rufnummer, gleich in jeder Schreibweise.
- **S3** — Schnittstelle für Datei-Speicher.
- **Server-Log** — Tagebuch zur Fehlersuche, ohne Personendaten.
- **Signatur** — Prüfsumme mit geheimem Schlüssel; beweist den Absender.
- **site_hosts** — Tabelle, die eine Browser-Adresse einem Restaurant zuordnet.
- **Startprüfung** — prüft vorab Datenbank und Migrationen.
- **Steckbrief (AgentSpec)** — Name, Namensliste, Vorlagen-Version der Telefon-KI eines Restaurants.
- **Takt** — regelmäßiger Lauf im Hintergrund.
- **Tagespreis-Angebot** — günstigerer Preis an bestimmten Tagen.
- **Tenant** — Restaurant, das fluvo nutzt.
- **Testmarke** — markiert Test-Restaurants und ihre Bestellungen.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung.
- **Türsteher (Reverse-Proxy, Traefik)** — nimmt Anfragen von außen an, reicht sie weiter.
- **Verbindungs-Ampel** — zeigt online, offline oder gestört.
- **Vorlage** — gleicher, nummerierter Gesprächsablauf für alle Restaurants.
- **Wächter** — Dienst außerhalb, alarmiert bei Fehlern.
- **Wegwerf-Probe** — Datenbank im Speicher, in die jede Sicherung probehalber geht.
- **`withTenant`** — die eine Tür zur Datenbank; legt zuerst das Restaurant fest.
- **Zod** — prüft Daten gegen eine feste Vorlage.
- **Zone** — Liefergebiet als Ortsteil mit PLZ, Gebühr und Mindestwert.
- **Zustandsmaschine** — erlaubte Statuswege, nur vorwärts.
- **Zwei-Restaurant-Test** — zwei Restaurants, die sich nie sehen.
- **Zweiter Ort** — Speicher außerhalb des Servers für Sicherungen.

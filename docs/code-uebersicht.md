# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-12-18 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — welche Teile es gibt, wofür und wie weit.

---

## 1. In einem Absatz

fluvo führt die **Speisekarte**, rechnet **Preise** samt **Tagespreis-Angeboten** und nimmt über den Kern-Befehl `createOrder` **Bestellungen** an, für jeden Kanal gleich (Regel 3). Auf Wunsch **merkt** es Kundendaten und **schlägt Stammkunden vor**; **Löschweg** und **Löschfrist** entfernen sie wieder. Der **Bon-Drucker** druckt Quittiertes, auch als **Nachdruck**. Die **Telefon-KI** hat einen **Eingang für Retell**, fünf **Prüf-Funktionen**, ein **Anruf-Protokoll**, je Restaurant **Bestell- und Notfall-Agent** aus der Vorlage, die fluvo **abgleicht**, einen Schalter **„KI-Annahme an/aus“** und die **Entscheidung vor dem Abheben**; nach dem Ja des Anrufers **legt sie die Bestellung an**. Bei Ausfall heißt es **„auf Papier aufnehmen"**; **fluvo kassiert nicht**. Fürs Betreiben: **Paket**, **Türsteher**, Ausliefern, **Meldeweg**, **Sicherung**, Anfang des **Betreiber-Bereichs** samt Anmeldung und **Betreiber-Zugriff**.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI (Retell) / Website (später)"]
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

**Als Restaurant gedacht:** `apps/api` ist der **Tresen**, `packages/core` die **Küchenleitung**, `packages/schemas` das **Formular-Set**, `packages/db` das **Lager mit einer Tür**, `packages/modules` die **Stationen**, `apps/web-staff` der **Arbeitsplatz** mit Tür ins **Büro des Inhabers**, `apps/web-operator` das **Hinterzimmer des Betreibers**, davor der **Türsteher**. `apps/backup` ist der **Nachtdienst**, der das Bestellbuch verschlossen außer Haus bringt.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server

- *Wofür:* Einziger Weg zu den Daten: prüft jede Anfrage, nimmt Restaurant und Rolle aus der Sitzung.
- *Was drin ist:* Start (`pnpm serve`) mit **Startprüfung**, Sicherheits-Header, **Drosseln**, Verteiler, **Takte**.
- *Routen:* Bestellungen samt Ausfall-Lesestand; Einrichtungs-Link; Kundensuche zur Übernahme; hinter der **Inhaber-Sperre** Pflege, Tageszahlen, Löschfristen; `ai-intake.ts` liest und schaltet die **KI-Annahme**. `cloudprnt.ts` ist der **Abhol-Weg** des Druckers; dazu **Nachdruck**-Wunsch und Tablet-Fehler.
- *Telefon-Eingang* (`routes/voice-retell*.ts`): Türen für **Anruf-Ereignisse** und **Funktionsaufrufe** von Retell, nur von der **Erlaubnisliste** mit **Signatur**; der **Agent** bestimmt das Restaurant. Ohne Schlüssel und Absenderliste zu. Die Tür **vor dem Abheben** (`voice-retell-inbound.ts`) antwortet binnen einer Sekunde, sonst leer; eine **Flut-Bremse** lässt höchstens 5 Anrufe zugleich zur KI.
- *Meldeweg* (`error-report/`, [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)): Fehler von Server und Tablet gehen an einen **Meldepunkt**, hinaus nur feste Kennungen, gebündelt an den **Wächter**.
- *Live-Meldung* (`live-lines.ts`, [ADR 0076](decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)): sagt dem Tablet „neu laden“.
- *Server-Log* (`logger.ts`, `log-sanitize.ts`): schwärzt Personendaten, Freitext und Geheimnisse.
- *Betreiber-Befehle* (`ops/`): Restaurant anlegen (`tenant:create`, `--test` setzt die **Testmarke**) oder aus CSV einrichten (`onboard`), Drucker registrieren, Zustellungen anstoßen, Löschregister nachspielen, Telefon-KI verwalten (`voice:…`), Straßen und Migrationen einspielen.
- *Betreiber-Anmeldung* (`src/operator/`, [ADR 0071](decisions/0071-betreiber-zugang.md)): Der **Rechnername** trennt Betreiber- und Restaurant-App. Konten verwaltet nur `operator-account`.
- *Betreiber-Zugriff* (`staff-access/`, [ADR 0075](decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md)): Nach erneutem Einmal-Code arbeitet der Betreiber in einem Restaurant als Inhaber, ohne Personen, Geräte, Löschen, Kasse. Er gilt erst, wenn sein Beginn in beiden Protokollen steht; jeder Beginn geht an den Wächter. Jedes Ende trägt seinen Grund; mit der Betreiber-Anmeldung endet auch er. In Produktion aus (Q116).
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung, auch für den Betreiber), Regel 8 (Server-Log).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* App im Tablet-Browser: zeigt an, schickt Befehle; entscheiden tut der Server.
- *Grundausstattung:* Einrichtungsseite, **Bereichswahl**, Person + PIN; jede Server-Antwort mit Zod geprüft; **Verbindungs-Ampel**; **Ausfall-Lesestand**.
- *Die Annahme:* **Übersicht** mit **„Zurückrufen“** (`callbacks/`); **„Bestellung ändern"** als neue Fassung; **„Heute"** mit Suche und Verlauf; **„Ausdrucken"**; **„Neue Bestellung"** (Straßenvorschläge, Vorbestellung, **Stammkunden-Vorschlag**) mit **Idempotenz-Schlüssel**; **KI-Annahme**-Schalter (`ai-intake/`); `live/` **klingelt**.
- *Der Inhaberbereich* (`owner/`): **Übersicht** mit Tageszahlen; **Tagesabschluss**; **Speisekarte**, **Lieferzonen**, **Öffnungszeiten**; **Tagespreis-Angebote** (mit **Feiertagen**); **Löschfristen**; **Mitarbeiter und Geräte**; **KI und Annahmestopp** (nur An/Aus); **Protokoll**.
- *Im Betreiber-Zugriff* (`operator/`): mit Hinweisbalken, nichts im Gerät; offen ist nur, was der Server erlaubt.
- *Regeln:* Regel 2 (nur `@fluvo/schemas`, nie der Kern); Regel 5 (rechnet nie); Regel 8; Regel 9 (Karte nur vom Server).

### `apps/web-operator` — der Betreiber-Bereich

- *Wofür:* App des Betreibers.
- *Was drin ist:* Anmelde-Seite, Seitenleiste, Bereiche (`areas/`): Kundenliste mit „In den Betrieb gehen“ und **Vertrag** (ausgeschaltet), **Preisliste** (Fassungen „gültig ab“).
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`); der Server entscheidet.

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen: Preise, erlaubte Zustände, Liefergebiet.
- *Rechnen:* Aufpreise, Liefergebühr, Mindestwert; **die eine Rechnung** `quoteOrder` für Anlegen, Vorschau und Ändern. **Angebote:** Gilt eines am **Geschäftstag**, ersetzt es den höheren Kartenpreis (günstigstes gewinnt).
- *Bestellung:* annehmen, auf Wunsch gegen die vorgelesene Summe geprüft; Zone über PLZ und Zonennamen, nie geraten; ändern als neue Fassung; **Zustandsmaschine** nur vorwärts.
- *Pflege:* Karte, Angebote, Zonen, Zeiten, Personen und Geräte. Jeder Befehl prüft die Rolle, protokolliert mit IDs, archiviert statt zu löschen. Der **Karten-Import** füllt eine leere Karte aus CSV-Dateien ([ADR 0057](decisions/0057-speisekarte-import.md)).
- *Durchstellnummer:* Pflicht, deutsch, nie die Hauptnummer; ändert nur der Inhaber.
- *Stammkunden und Löschen:* Bei „Adresse merken? = Ja" entsteht ein Kundeneintrag, gefunden über den **Rufnummern-Schlüssel**. Der **Löschweg** entfernt Personendaten, lässt den Beleg stehen und trägt ins **Löschregister** ein; die tägliche **Löschfrist-Durchsicht** löscht Abgelaufenes.
- *Namensliste* (`menu-names.ts`): Namen der Karte, ohne Preise und Archiviertes — die **Hörhilfe** der Telefon-KI.
- *Verteilen und Takte* (`pass-loop.ts`): **Postfach**-Einträge gehen an die Module; **Takte** laufen je Restaurant getrennt.
- *Prüf-Fragen fürs Gespräch* (`check-*.ts`, `find-known-customer.ts`): die fünf Prüf-Funktionen, Preise über `quoteOrder`; Codes statt Sätzen, kanalneutral.
- *Angebot mit Nummer* (`saved-quotes.ts`, [ADR 0070](decisions/0070-angebot-mit-nummer.md)): gerechnete Bestellung eines Gesprächs, damit nach dem Ja genau das Vorgelesene entsteht; höchstens 10 Minuten. Angelegt über `createOrder` mit seiner Summe als Prüfwert, **nicht quittiert**.
- *Lesen und Tag:* Übersicht, „Heute", Verlauf ohne Beträge, Lesestand, Tageszahlen, **Inhaber-Protokoll**; nach Tagesabschluss ist der Tag zu. **Ruht** (ADR 0033): Schicht und Kassensturz.
- *Betreiber-Anmeldung* (`operator-auth/`): prüft Passwort und **Einmal-Code**. Falsche Versuche pausieren oder sperren. Die **Sitzung** lebt nur im Arbeitsspeicher, endet nach 30 Minuten Ruhe.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod), gegen die Server und Apps prüfen.
- *Was drin ist:* Grundformen (`Cents`, Idempotenz-, **Rufnummern-Schlüssel**), Bestellung, Angebot mit Nummer, Karte, Pflege, Druck, Routen; zur Telefon-KI Prüf-Fragen mit **nächstem Schritt** (`order-checks.ts`), Anruf-Ereignisse, **Steckbrief**, Einrichtung und Abgleich (`voice-*.ts`); **Fehlermeldung** mit festen Fehlerarten; Betreiber-Anmeldung und -Handlungen.
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (keine Personendaten in Listen und Fehlermeldungen).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Einzige Tür zur Datenbank; ohne sie läse Code an der Mandantentrennung vorbei.
- *Was drin ist:* `withTenant` — Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Ereignis und Postfach-Zeile entstehen im selben Schritt. `maintenance/` spielt Migrationen und Straßenliste als `fluvo_migrator` ein. Jede Tabelle hat Zeilen-Sicherheit und spaltengenaue Rechte, kein Löschen für die Laufzeitrolle.
- *Betreiber-Zugang* (`operator/`, [ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md)): zweite Tür: `withOperator` mit Rolle `fluvo_operator`, ohne Recht auf Restaurant-Tabellen. Dahinter Betreiber-Konten, **Preisliste**, **Rechnungsdaten** und **Vertrag** (ausgeschaltet), **Betreiber-Protokoll** (nur feste Handlungen).
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Stationen am Kern: **Bon-Druck** (`printing/`) und **Telefon** (`voice/`).
- *Druck-Modul:* KI-Bestellungen drucken beim **Quittieren**, spätestens nach 2 Minuten als **Notdruck**.
- *Telefon-Modul:* `handle-check-call.ts` beantwortet **Funktionsaufrufe** der KI über den Kern mit Satz (`speech/`) und nächstem Schritt; `quote_order` legt das Angebot ab, `create_order` daraus die Bestellung (in der Annahme „· KI"); Rufnummer und Name bekommt die KI nie. `call-log.ts` schreibt das **Anruf-Protokoll** (`voice_calls`) mit „bestellt" oder „keine Bestellung"; `register-agent.ts` ordnet Agent und Restaurant zu (`voice_agents`). Retell-Eigenes liegt in `providers/retell/` hinter `VoiceProvider` und `VoiceAgentAdmin`.
- *KI-Annahme* (`intake-state.ts`, `set-ai-intake.ts`): abgenommen wird nur bei „an“ **und** geöffnet.
- *Vor dem Abheben* (`inbound-decision.ts`): KI aus, zu, Tag abgeschlossen, zu viele Anrufe → Notfall-Agent; sonst Bestell-Agent, je in der veröffentlichten Fassung.
- *Übergabe* (gebaut, nicht live): Kommt die KI nicht weiter, legt sie den **Rückruf-Zettel** an und stellt durch; Rückruf verspricht sie nur mit Nummer.
- *Notfall-Agent* (`fallback-agent-spec.ts`, `template/fallback-*.ts`): stellt an die **Durchstellnummer** durch, auch wenn unser Server schweigt.
- *Einrichtung der Telefon-KI* ([ADR 0068](decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md)): `agent-spec.ts` baut je Restaurant den **Steckbrief** mit **Fingerabdruck**; daraus und aus der festen **Vorlage** (`providers/retell/template/`) entsteht die Retell-Einrichtung, die vor jedem Senden eine **Prüfliste** besteht (Bestellregeln in `check-order.ts`).
- *Abgleich mit Retell* (`sync-*.ts`, `publish-agent.ts`): Ein geänderter Kartenname markiert den **Abgleich-Stand** (`voice_agent_syncs`), eine neue Durchstellnummer den des Notfall-Agenten. Je Agent schreibt ein **Takt** den **Entwurf** zu Retell, mit **Gegenprobe**; live per Befehl oder auf Wunsch selbst. `restore-agent.ts` holt die vorige Fassung zurück. Scheitern meldet flovu.
- *Regeln:* 2, 5, 8, 9 (zu Retell nur Namen), 10.

### `apps/backup` — die Sicherung

- *Wofür:* Eigener Container, der die Datenbank nach Zeitplan sichert.
- *Ein Lauf:* Abzug mit der Leserolle `fluvo_backup`, zugleich in `age` (den Öffnungsschlüssel kennt der Server nie) und in die **Wegwerf-Probe**, die Inhalt und Rechte prüft.
- *Was drin ist:* `serve` (Zeitplan) und `once` (vor einem Update); Ablage über **S3** oder „nur lokal"; ein **Lebenszeichen** an den Wächter. `register/` legt neue Löschregister-Einträge verschlüsselt am zweiten Ort ab.
- *Im Ernstfall:* `fetch` und `decrypt` holen und entschlüsseln Sicherung oder Löschregister ohne Klartext auf der Platte.
- *Regeln:* Ausnahme von `withTenant`, nur lesend, nur im Adapter-Ordner; die Probe prüft Regel 6 und 7 an der Kopie.

---

## 4. Die Werkzeuge drumherum

- **Datenbank und Tests:** echtes PostgreSQL in Docker (`pnpm db:up`), Tests als `fluvo_app`; Vitest (`pnpm test`, `pnpm test:db`), Playwright, axe (Barrierefreiheit). `…:throwaway`-Befehle nutzen eine Wegwerf-Datenbank.
- **Prüfregeln:** `pnpm depcruise` meldet verbotene Importe; `check:traces` hält AP-Nummern aus dem Code, `check:migrations` lässt Datenbank-Umbauten nur hinzufügen, eine Größenbremse deckelt Funktionen, `check:docs` die Doku; **Prettier** formatiert. `pnpm check` fährt alles.
- **Pilot- und Ernstfall-Werkzeuge:** `tools/db-guard/` schützt Pilotdaten vor `pnpm db:reset`; die **Ernstfall-Probe** (`pnpm check:restore`) spielt eine Sicherung zurück.
- **Paket (Image):** `Dockerfile` packt `app` (Server samt Tablet- und Betreiber-App), `ops` (Migrationen, Betreiber-Befehle) und `backup`, ohne Zugangsdaten; GitHub legt sie nach jedem Merge in die **private Registry**.
- **Der Türsteher** (`deploy/proxy/`, Traefik): einziger Eingang von außen; setzt **HSTS**, erzwingt HTTPS, bremst je Absender.
- **Server und Ausliefern** (`deploy/server/`): `compose.yml`: Bauplan aller Container; Ports öffnet nur der Türsteher. `deploy.sh`/`rollback.sh` liefern aus oder zurück, `status.sh` nennt die laufende Fassung.
- **Vorführung:** `pnpm demo` und Varianten, auch für Drucker, Betreiber-App und (`pnpm demo:voice-inbound:throwaway`) Entscheidung vor dem Abheben.

---

## 5. Die Sicherheitsnetze

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche 429, Nicht-Inhaber 403; die Betreiber-App nur unter ihrem Rechnernamen; Betreiber-Zugriff: Eintritt einmalig, Gesperrtes abgewiesen.
- **Keine Personendaten nach außen:** Listen, Verlauf, Lesestand und Fehlermeldungen ohne Rufnummer oder Freitext; Server-Log geschwärzt; Namen sieht nur der Inhaber; gemerkt wird nur bei „Ja".
- **Server entscheidet:** Vorschau, Anlegen und Ändern rechnen gleich; keine geratene Zone; KI und Gerät setzen keinen Preis; abweichende Summe legt nichts an.
- **Angebot mit Nummer:** nur im eigenen Gespräch, nur das jüngste; doppeltes Anlegen ergibt eine Bestellung, fest an höchstens einem Anruf.
- **Telefon-KI:** fremder Absender, falsche Signatur, unbekannter Agent: abgewiesen; kein Gesprächstext im Protokoll; Vorlage besteht die Prüfliste, legt nur nach dem Ja an; KI-Annahme im Zweifel aus; live geht nur Zurückgelesenes; vor dem Abheben gilt je Anruf die erste Entscheidung.
- **Genau einmal:** ein Idempotenz-Schlüssel, höchstens eine Bestellung; von gleichzeitigem Ändern, Storno und Abschluss gewinnt eines.
- **Netz und Druck:** offline nichts gesendet; kein Bon doppelt.
- **Betrieb und Sicherung:** kein Start ohne Datenbank oder Migration; nur ein geprüfter, verschlüsselter Abzug zählt; die Ernstfall-Probe stellt wieder her; Gelöschtes kehrt nicht zurück.

Bewusst offen: Drosseln je Prozess (Q52), keine TSE (Q2), Rechtsfragen (Q10).

---

## 6. Was fehlt

Stand: [Roadmap](roadmap.md), [AP-Übersicht](arbeitspakete/README.md). **Platzhalter:** „KI und Annahmestopp" kann nur An/Aus; Deaktivierte lassen sich nicht reaktivieren. **Nachdruck:** Verlaufseintrag, Probe am echten Drucker. **Angebote:** Angebotspreis in der Annahme. **Telefon:** „Adresse merken?“ (nur Server), gemerkte Adresse, Sperre bei stummem Tablet, Sperrliste, echter Notfall-Agent bei Retell (in Produktion Eingang aus), Seite für die Durchstellnummer; Löschfrist fürs Anruf-Protokoll; Extras und abgewählte Zutaten beim Prüfen. **Betreiber-Bereich:** Konto-Befehl im Paket, Kundenliste, Vertrag, Rechnungsdaten-Seite. **Nur geplant:** Prüfung von außen, Küche/unterwegs, Mail-Dienst.

---

## 7. Glossar

- **Abgleich-Stand (voice_agent_syncs)** — je Agent: Soll, Stand bei Retell, Live-Fassung.
- **Abhol-Weg (CloudPRNT)** — Drucker holt Bons selbst.
- **age** — verschließt Dateien mit öffentlichem Schlüssel, öffnen nur mit privatem.
- **Agent (Retell)** — Telefon-KI eines Restaurants bei Retell.
- **Angebot mit Nummer (order_quotes)** — gerechnete Bestellung, die die KI vorliest.
- **Anruf-Protokoll (voice_calls)** — je Anruf Beginn, Ende, Dauer, Ergebnis, ohne Rufnummer.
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

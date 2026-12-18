# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-12-17 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — welche Teile es gibt, wofür und wie weit.

---

## 1. In einem Absatz

fluvo führt die **Speisekarte**, rechnet **Preise** samt **Tagespreis-Angeboten** und nimmt über den Kern-Befehl `createOrder` **Bestellungen** an, für jeden Kanal gleich (Regel 3). Auf Wunsch **merkt** es Kundendaten und **schlägt Stammkunden vor**; **Löschweg** und **Löschfrist** entfernen sie wieder. Der **Bon-Drucker** druckt Quittiertes, auch als **Nachdruck**. Die **Telefon-KI** hat einen **Eingang für Retell**, fünf **Prüf-Funktionen**, ein **Anruf-Protokoll**, je Restaurant eine **Einrichtung aus der Vorlage**, die fluvo **abgleicht**, und einen Schalter **„KI-Annahme an/aus“**; nach dem Ja des Anrufers **legt sie die Bestellung an**. Bei Ausfall heißt es **„auf Papier aufnehmen"**; **fluvo kassiert nicht**. Fürs Betreiben: **Paket**, **Türsteher**, Ausliefern, **Meldeweg**, **Sicherung**, Anfang des **Betreiber-Bereichs** samt Anmeldung.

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
- *Telefon-Eingang* (`routes/voice-retell*.ts`): Türen für **Anruf-Ereignisse** und **Funktionsaufrufe** von Retell, nur von der **Erlaubnisliste** mit **Signatur**; der **Agent** bestimmt das Restaurant. Antwortet fluvo zu spät, sagt die KI „ich verbinde Sie" oder „gleich nochmal versuchen". Endet ein Anruf mit gültigem Angebot ohne Bestellung, meldet fluvo. Ohne Schlüssel und Absenderliste zu.
- *Meldeweg* (`error-report/`, [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)): Fehler von Server und Tablet gehen an einen **Meldepunkt**, hinaus nur feste Kennungen, gebündelt an den **Wächter**.
- *Live-Meldung* (`live-lines.ts`, [ADR 0076](decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)): sagt dem Tablet „neu laden“.
- *Server-Log* (`logger.ts`, `log-sanitize.ts`): schwärzt Personendaten, Freitext und Geheimnisse.
- *Betreiber-Befehle* (`ops/`): Restaurant anlegen (`tenant:create`, `--test` für Test-Restaurants) oder aus CSV einrichten (`onboard`), Drucker registrieren, Zustellungen anstoßen, Löschregister nachspielen, Telefon-KI verwalten (`voice:…`), Straßen und Migrationen einspielen.
- *Betreiber-Anmeldung* (`src/operator/`, [ADR 0071](decisions/0071-betreiber-zugang.md)): Der **Rechnername** trennt Betreiber- und Restaurant-App. Konten verwaltet nur `operator-account`. Restaurant **nur ansehen** mit neuem Code (`src/staff-access/`, [ADR 0075](decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md)); ausgeschaltet.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (Server-Log).

### `apps/web-staff` — Annahme und Inhaberbereich

- *Wofür:* App im Tablet-Browser: zeigt an, schickt Befehle; entscheiden tut der Server.
- *Grundausstattung:* Einrichtungsseite, **Bereichswahl**, Person + PIN; jede Server-Antwort mit Zod geprüft; **Verbindungs-Ampel**; **Ausfall-Lesestand**.
- *Die Annahme:* **Übersicht** mit **„Zurückrufen“** (`callbacks/`); **„Bestellung ändern"** als neue Fassung; **„Heute"** mit Suche und Verlauf; **„Ausdrucken"**; **„Neue Bestellung"** (Straßenvorschläge, Vorbestellung, **Stammkunden-Vorschlag**) mit **Idempotenz-Schlüssel**; **KI-Annahme**-Schalter (`ai-intake/`); `live/` **klingelt**.
- *Der Inhaberbereich* (`owner/`): **Übersicht** mit Tageszahlen; **Tagesabschluss**; **Speisekarte**, **Lieferzonen**, **Öffnungszeiten**; **Tagespreis-Angebote** (mit **Feiertagen**); **Löschfristen**; **Mitarbeiter und Geräte**; **KI und Annahmestopp** (nur An/Aus); **Protokoll**.
- *Regeln:* Regel 2 (nur `@fluvo/schemas`, nie der Kern); Regel 5 (rechnet nie); Regel 8; Regel 9 (Karte nur vom Server).

### `apps/web-operator` — der Betreiber-Bereich

- *Wofür:* App des Betreibers.
- *Was drin ist:* Anmelde-Seite, Seitenleiste (`Shell.tsx`), je Bereich ein Ordner (`areas/`): Kundenliste, **Preisliste** (Fassungen mit „gültig ab“). Speichert nichts im Browser, nicht offline.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`); der Server entscheidet.

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen: Preise, erlaubte Zustände, Liefergebiet.
- *Rechnen:* Aufpreise, Liefergebühr, Mindestwert; **die eine Rechnung** `quoteOrder` für Anlegen, Vorschau und Ändern. **Angebote:** Gilt eines am **Geschäftstag**, ersetzt es den höheren Kartenpreis (günstigstes gewinnt).
- *Bestellung:* annehmen, auf Wunsch gegen eine vorgelesene Summe geprüft (sonst `total_changed`); Zone über PLZ und Zonennamen, nie geraten; ändern als neue Fassung; **Zustandsmaschine** nur vorwärts. Bestellungen eines Test-Restaurants tragen die **Testmarke**. Der **Nachdruck** protokolliert nur den Wunsch, den Auftrag legt das Druck-Modul an.
- *Pflege:* Karte, Angebote, Zonen, Zeiten, Personen und Geräte. Jeder Befehl prüft die Rolle, protokolliert mit IDs, archiviert statt zu löschen. Der **Karten-Import** füllt eine leere Karte aus CSV-Dateien ([ADR 0057](decisions/0057-speisekarte-import.md)).
- *Durchstellnummer:* Pflicht, deutsch, nie die Hauptnummer; ändert nur der Inhaber.
- *Stammkunden und Löschen:* Bei „Adresse merken? = Ja" entsteht ein Kundeneintrag, gefunden über den **Rufnummern-Schlüssel**. Der **Löschweg** entfernt Personendaten, lässt den Beleg stehen und trägt ins **Löschregister** ein; die tägliche **Löschfrist-Durchsicht** löscht Abgelaufenes.
- *Namensliste* (`menu-names.ts`): Namen der Karte, ohne Preise und Archiviertes — die **Hörhilfe** der Telefon-KI.
- *Verteilen und Takte:* `dispatch-pass.ts` gibt offene **Postfach**-Einträge an die Module, Gescheitertes erneut; `timer-pass.ts` startet die **Takte** je Restaurant getrennt.
- *Prüf-Fragen fürs Gespräch* (`check-*.ts`, `find-known-customer.ts`): die fünf Prüf-Funktionen, Preise über `quoteOrder`; Codes statt Sätzen, kanalneutral.
- *Angebot mit Nummer* (`saved-quotes.ts`, [ADR 0070](decisions/0070-angebot-mit-nummer.md)): gerechnete Bestellung eines Gesprächs, damit nach dem Ja genau das Vorgelesene entsteht; nur das jüngste gilt, höchstens 10 Minuten. Angelegt über `createOrder` mit seiner Summe als Prüfwert, **nicht quittiert**.
- *Lesen und Tag:* Übersicht, „Heute", Verlauf ohne Beträge, Lesestand, Tageszahlen, **Inhaber-Protokoll**; nach Tagesabschluss ist der Tag zu. **Ruht** (ADR 0033): Schicht und Kassensturz.
- *Betreiber-Anmeldung* (`operator-auth/`): prüft Passwort und **Einmal-Code**, verschließt dessen Geheimnis. Falsche Versuche pausieren oder sperren. Die **Sitzung** lebt nur im Arbeitsspeicher, endet nach 30 Minuten Ruhe.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod), gegen die Server und Apps prüfen. Fehlte sie, verstünde jeder Teil „Bestellung" anders.
- *Was drin ist:* Grundformen (`Cents`, Idempotenz-, **Rufnummern-Schlüssel**), Bestellung, Angebot mit Nummer, Karte, Pflege, Druck, Routen; zur Telefon-KI Prüf-Fragen mit **nächstem Schritt** (`order-checks.ts`), Anruf-Ereignisse, **Steckbrief**, Einrichtung und Abgleich (`voice-*.ts`); **Fehlermeldung** mit festen Fehlerarten; **TLS-Einstellung zur Datenbank**; Betreiber-Anmeldung und -Handlungen.
- *Regeln:* „Eine Definition je Datenform" und Regel 8 (keine Personendaten in Listen und Fehlermeldungen).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Einzige Tür zur Datenbank; ohne sie läse Code an der Mandantentrennung vorbei.
- *Was drin ist:* `withTenant` — Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten. Ereignis und Postfach-Zeile entstehen im selben Schritt. `maintenance/` spielt Migrationen und Straßenliste als `fluvo_migrator` ein. `voice-agent-resolver.ts` findet über den Agenten das Restaurant, `voice-sync-scan.ts` fällige Abgleiche. Jede Tabelle hat Zeilen-Sicherheit und spaltengenaue Rechte, kein Löschen für die Laufzeitrolle.
- *Betreiber-Zugang* (`operator/`, [ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md)): zweite Tür: `withOperator` mit Rolle `fluvo_operator`, ohne Recht auf Restaurant-Tabellen. Dahinter Betreiber-Konten, **Preisliste**, **Rechnungsdaten** je Kunde (ausgeschaltet), **Betreiber-Protokoll** (nur feste Handlungen). Fehlt die Rolle oder darf sie zu viel, bricht der Umbau-Läufer ab.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Stationen am Kern: **Bon-Druck** (`printing/`) und **Telefon** (`voice/`).
- *Druck-Modul:* KI-Bestellungen drucken beim **Quittieren**, spätestens nach 2 Minuten als **Notdruck** mit Balken; ihr Bon zeigt „ca. N Min (KI)". Star steckt hinter `PrintProvider`.
- *Telefon-Modul:* `handle-check-call.ts` beantwortet **Funktionsaufrufe** der KI über den Kern mit Satz (`speech/`) und nächstem Schritt; `quote_order` legt das Angebot ab, `create_order` daraus die Bestellung (in der Annahme „· KI"); Rufnummer und Name bekommt die KI nie. `call-log.ts` schreibt das **Anruf-Protokoll** (`voice_calls`) mit „bestellt" oder „keine Bestellung"; `register-agent.ts` ordnet Agent und Restaurant zu (`voice_agents`). Retell-Eigenes liegt in `providers/retell/` hinter `VoiceProvider` und `VoiceAgentAdmin`.
- *KI-Annahme* (`intake-state.ts`, `set-ai-intake.ts`): Code entscheidet, nicht die KI: abgenommen wird nur bei „an“ **und** geöffnet. Anrufe hält der Schalter noch nicht auf.
- *Einrichtung der Telefon-KI* ([ADR 0068](decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md)): `agent-spec.ts` baut je Restaurant den **Steckbrief** mit **Fingerabdruck**; daraus und aus der festen **Vorlage** (`providers/retell/template/`) entsteht die Retell-Einrichtung, die vor jedem Senden eine **Prüfliste** besteht (Bestellregeln in `check-order.ts`). Version 2: Angebot, Zusammenfassung, nach dem Ja „Bestellung anlegen", danach nur feste Schlusssätze.
- *Abgleich mit Retell* (`sync-*.ts`, `publish-agent.ts`): Ein geänderter Kartenname (nicht Preis oder Verfügbarkeit) markiert den **Abgleich-Stand** (`voice_agent_syncs`). Ein **Takt** schreibt die Einrichtung als **Entwurf** zu Retell, mit **Gegenprobe**; live per Befehl oder auf Wunsch selbst. Scheitert es wiederholt, meldet fluvo.
- *Regeln:* Regel 2 (nie ein anderes Modul); Regel 5 (Preise und Zone nur aus dem Kern); Regel 8; Regel 9 (zu Retell nur Namen); Regel 10 (Anbieter austauschbar).

### `apps/backup` — die Sicherung

- *Wofür:* Eigener Container, der die Datenbank nach Zeitplan sichert.
- *Ein Lauf:* Abzug mit der Leserolle `fluvo_backup`, zugleich in `age` (den Öffnungsschlüssel kennt der Server nie) und in die **Wegwerf-Probe**, die Inhalt und Rechte prüft.
- *Was drin ist:* `serve` (Zeitplan) und `once` (vor einem Update); Ablage über **S3** oder „nur lokal"; ein **Lebenszeichen** an den Wächter. `register/` legt neue Löschregister-Einträge verschlüsselt am zweiten Ort ab.
- *Im Ernstfall:* `fetch` und `decrypt` holen und entschlüsseln Sicherung oder Löschregister ohne Klartext auf der Platte.
- *Regeln:* Ausnahme von `withTenant`, nur lesend, nur im Adapter-Ordner; die Probe prüft Regel 6 und 7 an der Kopie.

---

## 4. Die Werkzeuge drumherum

- **Datenbank und Tests:** echtes PostgreSQL in Docker (`pnpm db:up`), Tests als `fluvo_app`; Vitest (`pnpm test`, `pnpm test:db`), Playwright, axe (Barrierefreiheit). `…:throwaway`-Befehle nutzen eine Wegwerf-Datenbank.
- **Prüfregeln:** `pnpm depcruise` meldet verbotene Importe, trennt auch Betreiber-, Restaurant- und Konto-Befehls-Code; `check:traces` hält AP-Nummern aus dem Code, eine Größenbremse deckelt Funktionen, `check:docs` die Doku; **Prettier** formatiert; ein Hook warnt vor Personenfeldern in Logaufrufen. `pnpm check` fährt alles.
- **Pilot- und Ernstfall-Werkzeuge:** `tools/db-guard/` schützt Pilotdaten vor `pnpm db:reset`; die **Ernstfall-Probe** (`pnpm check:restore`) spielt eine Sicherung auf frischen Server zurück, vergleicht.
- **Paket (Image):** `Dockerfile` packt `app` (Server samt Tablet- und Betreiber-App), `ops` (Migrationen, Betreiber-Befehle) und `backup`, ohne Zugangsdaten; GitHub legt sie nach jedem Merge in die **private Registry**.
- **Der Türsteher** (`deploy/proxy/`, Traefik): einziger Eingang von außen; setzt **HSTS**, erzwingt HTTPS, bremst je Absender.
- **Server und Ausliefern** (`deploy/server/`): `compose.yml`: Bauplan aller Container; Ports öffnet nur der Türsteher. `deploy.sh`/`rollback.sh` bringen eine Fassung hoch oder zurück; scheitert etwas, läuft die vorige weiter.
- **Vorführung:** `pnpm demo` und Varianten je Thema; `pnpm serve:printer:throwaway` zeigt Drucker ohne Gerät, `pnpm serve:betreiber:throwaway` die Betreiber-App.

---

## 5. Die Sicherheitsnetze

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung:** PIN-Sperre, Einrichtungs-Link nur einmal, zu viele Versuche 429, Nicht-Inhaber 403; die Betreiber-App nur unter ihrem Rechnernamen.
- **Keine Personendaten nach außen:** Listen, Verlauf, Lesestand und Fehlermeldungen ohne Rufnummer oder Freitext; Server-Log geschwärzt; Namen sieht nur der Inhaber; gemerkt wird nur bei „Ja".
- **Server entscheidet:** Vorschau, Anlegen und Ändern rechnen gleich; kein Gericht ohne Preis, keine fehlende Pflicht-Wahl, keine geratene Zone; geschlossen heißt abgelehnt; KI und Gerät setzen keinen Preis; abweichende Summe legt nichts an.
- **Angebot mit Nummer:** nur im eigenen Gespräch, nur das jüngste; doppeltes Anlegen ergibt eine Bestellung, fest an höchstens einem Anruf.
- **Telefon-KI:** fremder Absender, falsche Signatur, unbekannter Agent: abgewiesen; kein Gesprächstext im Protokoll; Vorlage besteht die Prüfliste, legt nur nach dem Ja an; KI-Annahme im Zweifel aus; nur Umbenennen löst einen Abgleich aus, nie doppelt; live geht nur Zurückgelesenes.
- **Genau einmal:** ein Idempotenz-Schlüssel, höchstens eine Bestellung; von gleichzeitigem Ändern, Storno und Abschluss gewinnt eines.
- **Netz und Druck:** offline nichts gesendet; kein Bon doppelt; axe ohne Verstoß.
- **Betrieb und Sicherung:** kein Start ohne Datenbank oder Migration; kein Protokoll mit Absender-Adresse; nur ein geprüfter, verschlüsselter, abgelegter Abzug zählt; die Ernstfall-Probe stellt wieder her; offene Bestellungen bleiben verschont, Gelöschtes kehrt nicht zurück.

Bewusst offen: Drosseln je Prozess (Q52), keine TSE (Q2), Rechtsfragen (Q10).

---

## 6. Was fehlt

Stand: [Roadmap](roadmap.md), [AP-Übersicht](arbeitspakete/README.md). **Platzhalter:** „KI und Annahmestopp" kann nur An/Aus; Deaktivierte lassen sich nicht reaktivieren. **Nachdruck:** Störungsanzeige, Verlaufseintrag, Probe am echten Drucker. **Angebote:** Angebotspreis in der Annahme. **Telefon:** Rückruf-Zettel und „Adresse merken?“ (nur Server), gemerkte Adresse, Durchstellen, Notfall-Agent (in Produktion Eingang aus), Seite für die Durchstellnummer; Löschfrist fürs Anruf-Protokoll; Extras und abgewählte Zutaten beim Prüfen. **Betreiber-Bereich:** Konto-Befehl im Paket, Kundenliste, Vertrag, Rechnungsdaten-Seite. **Nur geplant:** Prüfung von außen, Küche/unterwegs, Mail-Dienst.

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
- **Durchstellnummer (transfer_phone)** — zweite Nummer zum Weiterverbinden.
- **Einmal-Code (TOTP)** — sechs wechselnde Ziffern aus der Authenticator-App.
- **Cents** — Geld als Ganzzahl in Cent.
- **Container** — Kiste für ein Programm samt Zubehör.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, jeder Kanal.
- **Datenbank-Rollen** — `fluvo_app` (Laufzeit), `fluvo_migrator` (Umbau), `fluvo_backup` (nur lesen), `fluvo_operator` (Betreiber).
- **Drossel (Rate-Limit)** — bremst zu viele Anfragen (429).
- **Ereignis-Log (order_events)** — das Bestellbuch: je Ereignis eine nie veränderte Zeile.
- **Entwurf (Retell)** — geht erst durch Veröffentlichen live.
- **Erlaubnisliste** — erlaubte Absender-Adressen.
- **Fassung** — Stand der Positionen einer Bestellung; Ändern legt einen neuen an.
- **Geschäftstag** — bis zur Tagesgrenze zählt der Vortag.
- **Funktionsaufruf** — Rückfrage der KI bei fluvo.
- **Fingerabdruck** — Prüfsumme des Steckbriefs; neu heißt Abgleich.
- **Gegenprobe** — Zurücklesen, ob Retell hat, was fluvo schickte.
- **Hörhilfe** — Kartennamen für die Spracherkennung.
- **HSTS** — Browser ruft die Seite nur verschlüsselt auf.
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
- **OVH** — Anbieter des zweiten Orts (Datei-Speicher).
- **Postfach / Verteiler** — je Ereignis eine Zeile, die der Verteiler den Modulen bringt.
- **Rückruf-Zettel (callback_tickets)** — wenn die KI nicht weiterkommt („Zurückrufen“).
- **Prüfliste** — feste Regeln für jede Retell-Einrichtung.
- **Prüf-Funktion** — lesende Frage der KI an den Kern.
- **quoteOrder** — die eine Rechnung einer Bestellung, nur lesend.
- **Quittieren** — Häkchen „gesehen, ich kümmere mich".
- **Rechnername** — Adresse einer Seite, etwa `app.flovu.de`.
- **Registry** — Ablage für fertige Pakete.
- **Retell** — Anbieter, der Telefonat und KI-Stimme führt.
- **Row-Level-Security (Zeilen-Sicherheit)** — zeigt jede Zeile nur ihrem Restaurant.
- **Rufnummern-Schlüssel** — Kennung aus der Rufnummer, gleich in jeder Schreibweise.
- **S3** — Schnittstelle für Datei-Speicher.
- **Sitzung** — Nachweis einer Anmeldung.
- **Server-Log** — Tagebuch zur Fehlersuche, ohne Personendaten.
- **Signatur** — Prüfsumme mit geheimem Schlüssel; beweist den Absender.
- **Startprüfung** — prüft vorab Datenbank und Migrationen.
- **Steckbrief (AgentSpec)** — Name, Namensliste, Vorlagen-Version der Telefon-KI eines Restaurants.
- **Takt** — regelmäßiger Hintergrund-Lauf je Restaurant.
- **Tagespreis-Angebot** — günstigerer Preis an bestimmten Tagen.
- **Tenant** — Restaurant, das fluvo nutzt.
- **Testmarke** — markiert Test-Restaurant und dessen Bestellungen; nur beim Anlegen per Befehl setzbar.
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
- **Zwei-Restaurant-Test** — zwei erfundene Restaurants, die sich nie sehen.
- **Zweiter Ort** — Speicher außerhalb des Servers für Sicherungen.

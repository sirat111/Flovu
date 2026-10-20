# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-20 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — was es gibt, wofür es da ist, wie die Teile zusammenhängen. Wann was entstand, steht in den AP-Dateien und in Git, nicht hier.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (Kategorien, Artikel mit optionaler Artikelnummer, Größen mit Preis, Extras mit Aufpreis je Größe), **Preise rechnen** (nur deterministischer Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen** — egal ob von der Telefon-KI oder von Hand, alles läuft durch dieselbe Tür (Regel 3), für Lieferung, Abholung oder Mitnehmen, mit Zonen-, Mindestwert- und Öffnungszeit-Prüfung. Eine Bestellposition kann eine kurze Notiz tragen („ohne Zwiebeln"). Eine offene Bestellung lässt sich **ändern** (jede Änderung eine neue Fassung) und über die **Zustandsmaschine** nur vorwärts in eines von vier Enden bringen (geliefert, übergeben, ohne Bezahlung beendet, storniert). Es gibt einen **Server mit Anmeldung**: Gerät registrieren, Person meldet sich per PIN am Gerät an; Rolle, Person und Restaurant kommen immer aus der Sitzung. Vor der Anmeldung holt ein registriertes Tablet die **Namensliste seiner Leute**, nach der Anmeldung lässt sich fragen, **wer gerade angemeldet ist**. Das Anmelden öffnet **keine Schicht mehr** ([ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md)); die beiden offenen Anmelde-Wege sind gegen Raten **gedrosselt**. Der **Inhaber** richtet sich per Einladungs-Link ein und verwaltet Mitarbeiter und Geräte selbst. Beim Tippen einer Straße schlägt fluvo Straßen aus den eigenen Liefer-PLZ vor, beim Tippen einer Nummer oder eines Namens passende Artikel — beides nur Vorschläge. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)): Abholung und Mitnehmen werden ohne Geld übergeben, das Bargeld bleibt an der Kasse des Restaurants; die vier Wege zum Kassieren und zur Schicht-Abrechnung sind am Server nicht mehr eingehängt (404), die Kern-Befehle ruhen. Der **Tagesabschluss** ist jetzt geldfrei und gelingt, sobald keine fällige Bestellung mehr offen ist. Ein **echter Server-Einstieg** (geprüfte Umgebung, liefert die App same-origin aus, alle API-Wege unter `/api`, strenge CSP, HTTPS fürs Tablet — [ADR 0035](decisions/0035-betriebsschale-auslieferung-https-csp-logger.md)) trägt die erste **Oberfläche**: die Annahme-App `apps/web-staff` ([ADR 0034](decisions/0034-werkzeugkette-web-staff-importregel-oberflaechen.md)). Sie kann jetzt den ganzen **Anmelde-Weg** am Tablet (Gerät einrichten, „Wer arbeitet jetzt?", PIN, angemeldete Hülle, abmelden) und redet dafür **echt mit dem Server** unter `/api`. Jeder Stolperweg ist sichtbar statt stumm — keine Verbindung, gesperrt, Sitzung abgelaufen, „Etwas ist schiefgelaufen", immer mit „Erneut versuchen" ([ADR 0037](decisions/0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md)). **Was noch fehlt:** die eigentliche Bestell-Ansicht hat noch keine Daten (nur der Leerzustand „Alles im Fluss"); es gibt **keine Oberfläche**, um Personen, PINs oder Geräte anzulegen — das geht heute nur über die Server-Wege. Dazu der Telefon-Anschluss, die Zwischenschritte der Zustandsmaschine (Küche, fertig, unterwegs), die Pflege der Stammdaten durch den Inhaber, die Vorbestellung, ein echter Mail-Dienst, ein über mehrere Server geteilter Rate-Limit und Fehler-Sichtbarkeit, der Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    WEBSTAFF["apps/web-staff — die Annahme-App (PWA; Anmelden fertig, Bestell-Ansicht noch leer)"]
    API["apps/api — der Server mit Türsteher (Einstieg, Routen, Sitzung, Drossel, liefert die App aus)"]
    CORE["packages/core — der Kern (Preise, Karte, createOrder, Verwaltung; Kasse ruht)"]
    SCHEMAS["packages/schemas — Datenformen"]
    DB["packages/db — Datenbank-Zugang (withTenant, Event-Writer, Token→Restaurant)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL in Docker"]

    CLIENT -->|"HTTP + Sitzungs-Cookie / Einladungs-Token"| API
    WEBSTAFF -->|"wird same-origin ausgeliefert · ruft /api (fetch)"| API
    WEBSTAFF -->|"darf nur die Datenformen"| SCHEMAS
    API -->|"ruft Kern-Befehle"| CORE
    API -->|"Mandanten-Tür withTenant"| DB
    CORE -->|"darf benutzen (ADR 0020)"| DB
    CORE -->|"benutzt die Datenformen"| SCHEMAS
    DB -->|"benutzt die Datenformen"| SCHEMAS
    MODULES -.->|"darf nur benutzen"| CORE
    MODULES -.->|"darf nur benutzen"| SCHEMAS
    MODULES -.->|"darf nur benutzen"| DB
    DB -->|"einzige Tür: withTenant, als fluvo_app"| PG
```

Gestrichelte Pfeile sind **geplante** Verbindungen. Der Kern darf die Datenbank benutzen, nie umgekehrt.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — der Türsteher prüft den Ausweis (Sitzung) und sagt erst dann, wer jemand ist; derselbe Tresen reicht auch die fertige Annahme-App an das Tablet heraus. `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet Preise, nimmt Bestellungen an, regelt Anmeldung und Verwaltung; die Kassen-Funktionen sind gebaut, ruhen aber. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: genau **eine** Tür (`withTenant`), an der gefragt wird „Für welches Restaurant kommst du?", daneben eine **winzige Durchreiche**, die nur für „zu welchem Restaurant gehört dieses Token?" eine Zeile lesen darf. `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche). `apps/web-staff` ist der **Gastraum, den das Personal sieht** — die Eingangskontrolle am Tablet steht (anmelden, abmelden, Fehlerhinweise), der eigentliche Gastraum mit den Bestellungen ist noch leer bestuhlt.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- `src/app.ts` — baut den Server (ohne zu lauschen, damit Tests ohne Netz laufen), hängt die Sicherheits-Schicht und den Türsteher ein und registriert alle Routen unter `/api`. Ist der App-Ordner gesetzt, liefert er die App **same-origin** aus; Seitenaufrufe außerhalb `/api` bekommen die App-Hülle, ein unbekannter `/api`-Pfad ein 404. Unerwartetes wird ein „500" ohne Details.
- `src/plugins/security-headers.ts` — die **Sicherheits-Schicht** an jeder Antwort: eine **strenge Content-Security-Policy** (nur eigene Quellen, kein fremdes Skript), eine enge CORS-Liste (Standard leer, weil die App same-origin läuft) und eine **Herkunftsprüfung** gegen fremde Seiten (CSRF-Schutz): eine schreibende Anfrage mit fremdem Herkunfts-Signal wird mit 403 abgewiesen, bevor irgendetwas passiert; fehlt das Signal (Server-zu-Server, Seed), läuft sie durch.
- `src/server.ts` + `src/server-env.ts` + `src/static-dir.ts` — **der echte Einstieg** (`pnpm serve`): prüft erst mit Zod alles, was fehlen könnte (Umgebung, Datenbank-Zugang, gebaute App), und lauscht erst dann; ein Fehlstart endet sofort und laut. Mit TLS-Dateien läuft er über HTTPS (fürs Tablet nötig), sonst nur lokal. Fehlertexte nennen nur Feldnamen, nie Werte.
- `src/logger.ts` — **der Logger ohne Personendaten** (Regel 8): lässt nur Methode, Routen-*Muster* (nie die echte Adresse), Status und Fehlertyp/-code durch; Body, Header, Cookies, IP und Fehlermeldung erreichen ihn nie.
- `src/plugins/auth.ts` — **der Türsteher**: liest das Sitzungs-Cookie, löst die Sitzung auf (24-Stunden-Deckel, Gerätebindung) und legt Restaurant, Rolle und Person **serverseitig** fest. Ohne Cookie: 401. Beim Anmelden setzt `routes/auth.ts` das Cookie als **dauerhaftes** HttpOnly-Cookie mit genau der Sitzungs-Lebensdauer — so übersteht die Anmeldung einen Neustart des Tablets, läuft aber nie länger als die Sitzung selbst.
- `src/http-result.ts` — übersetzt zwischen Kern und HTTP: prüft den Körper mit Zod (Formfehler → 400 mit Feldpfaden, nie mit Werten) und macht aus Kern-Ergebnissen Status-Codes (404 ohne Auskunft, 403, 423 gesperrt, 401, 409 fachlich abgelehnt, 200/201).
- `src/operator-key.ts` — prüft den geheimen Betreiber-Schlüssel (zeitkonstant, nie geloggt); schützt nur `POST /invitations`.
- `src/throttle.ts` — **die Drossel**: eine Zählung im Arbeitsspeicher, die vor den beiden offenen Anmelde-Wegen (Anmelden, Namensliste) zu viele Versuche bremst (429). Schlüssel ist der Fingerabdruck des Geräte-Tokens, nie eine IP und nie das Token. Der Speicher ist gedeckelt (Obergrenze mit Verdrängung, globaler Prozess-Deckel) gegen eine Flut unbekannter Token; beim globalen Deckel fällt genau eine personendatenfreie Warnung. Gilt für genau diesen einen Serverprozess (ADR 0035/0036) — kein Redis (Regel 1).
- `src/mail/null-mail-provider.ts` — die Steckdose für den Versand (`MailProvider`) mit einem Null-Adapter, der nichts verschickt und `manual` meldet; Link und Zeitlimit liegen in `src/routes/invitations.ts` (Regel 10).
- `src/routes/*.ts` — **die Routen**. Jede geschützte Route nimmt Restaurant/Rolle/Person nur aus der Sitzung; ein mitgeschicktes `role`/`actor`/`tenant_id` ist ein Formfehler (400).

  Alle Wege liegen unter `/api` (also `GET /api/health` usw.):

  | Was die Person tun will | Route | Wer darf |
  |---|---|---|
  | „Lebst du?" | `GET /api/health` | offen |
  | Erste Einladung / Inhaber-Reset ausstellen | `POST /api/invitations` | Betreiber (Schlüssel) |
  | Einladung einlösen (Handy + Code einrichten) | `POST /api/invitations/redeem` | offen, Token im Körper |
  | Namensliste des eigenen Restaurants holen | `POST /api/auth/people` | offen, Geräte-Token im Körper (unbekannt/widerrufen → 401) |
  | Anmelden / Abmelden | `POST /api/auth/login` · `/logout` | am registrierten Gerät |
  | „Wer ist gerade angemeldet?" | `GET /api/session` | angemeldet |
  | Bestellung anlegen / weiterschalten / stornieren / ändern | `POST /api/orders` · `/orders/:id/advance` · `/cancel` · `/amend` | angemeldet (Storno aus einem Ende nur Inhaber) |
  | ~~Kassieren, Schicht beginnen/abschließen, Abschluss bestätigen~~ *(stillgelegt, ADR 0033 → 404)* | ~~`/orders/:id/collect` · `/shifts` · `/shifts/:id/settle` · `/settlements/:id/confirm`~~ | nicht mehr eingehängt |
  | Geschäftstag schließen *(geldfrei)* | `POST /api/business-days/close` | nur Inhaber |
  | Mitarbeiter anlegen / PIN setzen / deaktivieren | `POST /api/users` · `/users/:id/pin` · `/users/:id/deactivate` | nur Inhaber |
  | Gerät registrieren / widerrufen | `POST /api/devices` · `/devices/:id/revoke` | nur Inhaber |

  Fremde Bestellungen eines anderen Restaurants sind durch die Zeilen-Sicherheit unsichtbar (404). Die vier **Kassier-Wege sind bewusst nicht mehr registriert** (ADR 0033) und antworten wie eine unbekannte Adresse (404); die Dateien `routes/shifts.ts` und `routes/settlements.ts` bleiben als „STILLGELEGT" liegen, damit das Kassieren später nur wieder eingehängt werden muss. Eine Abholung wird stattdessen über `advance` mit Ziel „übergeben" **ohne Geld** beendet.
- `demo/demo.ts` — die eine Vorführung `pnpm demo` (Abschnitt 5).
- `seed/seed.ts` + `seed/run-seed.ts` — das **Testdaten-Kommando** `pnpm seed` für die Vorführung am Gerät: setzt die lokale Datenbank zurück und legt ein erkennbar erfundenes Restaurant an (Karte, Liefergebiet, Personen mit festen PINs, ein Tablet, Bestellungen in mehreren Zuständen) über die echten Kern-Befehle, damit Preise, Status und Protokoll wie im Betrieb entstehen. Das Geräte-Token erscheint einmal im Klartext, gespeichert ist nur der Hash. Destruktiv — nur lokal.

### `apps/web-staff` — die Annahme-App

- *Wofür:* Die erste **Oberfläche** von fluvo — die App, die das Annahme-Personal im Browser eines Tablets öffnet. Der **Anmelde-Weg** ist fertig und spricht mit dem Server; die Bestell-Ansicht dahinter zeigt noch nur einen Leerzustand.
- *Was drin ist:*
  - `index.html` + `src/main.tsx` + `src/NavBar.tsx` — die Seite ohne Inline-Skript (damit die strenge CSP greift), der Einstieg (hängt die App an und legt das letzte Netz darum) und die untere Leiste mit genau einer Ansicht „Bestellungen".
  - `src/App.tsx` — die Oberfläche als **ein Bildschirm je Lage**: Laden, Verbindungsfehler, **Tablet einrichten**, „neuen Code übernehmen?", „Gerät nicht eingerichtet", **„Wer arbeitet jetzt?"** (Namensliste), **PIN-Ziffernfeld**, die **angemeldete Hülle** mit Name, „Abmelden" und der Leerzustand-Karte „Alles im Fluss". Jeder Fehler (falscher PIN, gesperrt, keine Verbindung, Sitzung abgelaufen) ist ein sichtbarer Hinweis mit „Erneut versuchen" — nie ein ewiger Ladekreis, nie ein toter Knopf. Der ganze Bildschirm ist für Tastatur und Vorleser gebaut.
  - `src/api/auth.ts` — der **Draht zum Server**: ruft `/api` same-origin per `fetch`, gibt jeder Anfrage ein **Zeitlimit** (eine hängende Verbindung blockiert die App nie), prüft jede Antwort mit Zod und macht daraus ein klares Ergebnis (auch „keine Verbindung" vs. „zu lange gedauert"). Geräte-Code und PIN nur im Body, nie in der Adresse (Regel 8).
  - `src/device-token.ts` — merkt sich den **Geräte-Code** im Browser-Speicher (`localStorage`), damit das Tablet einen Neustart übersteht; liest ihn aus dem Einrichtungs-Link (nur im `#`-Teil, der nie in Server-Logs landet) und wirft ihn weg, sobald der Server das Gerät nicht mehr kennt.
  - `src/ErrorBoundary.tsx` + `src/zod-jitless.ts` (+ `packages/schemas/src/zod.ts`) — das **letzte Netz** (statt weißer Seite die Karte „Etwas ist schiefgelaufen" mit „Neu laden", geloggt nur der Fehlertyp) und die **Sonder-Einstellung für Zod im Browser** (`jitless`): unter der strengen CSP darf kein Code „aus dem Nichts" entstehen — die Einstellung wird als Allererstes gesetzt, bevor eine Datenform gebaut wird.
  - `src/styles.css` + `src/fonts/` — binden die Hausschrift **Nunito** (eigene Dateien, **nie bei Google geholt**) und das Design-System „Fokus" ein; eigenes CSS beschreibt nur das Layout, keine zweite Kopie der Farbwerte.
  - `src/pwa/` + `vite.config.ts` — die **PWA** (der **Service Worker** speichert bewusst nur die App-Hülle, nie Bestelldaten — ADR 0013) und die Bau-Einstellungen (React, PWA-Werkzeug, die Abkürzung `@fluvo-ds` auf das Design-System unter `docs/` statt einer Kopie, Regel 9). `__fixtures__/…` prüft die Importregeln.
- *Starten:* `pnpm --filter @fluvo/web-staff dev` im Entwicklungsbetrieb; `pnpm serve` baut und liefert die App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (die App darf nur `@fluvo/schemas` und npm-Pakete benutzen, nie den Kern — maschinell gesichert). Regel 5/10 (keine Preise, keine Rechte im Browser). Regel 8 (kein Geräte-Code, keine PIN in Adresse oder Log; der Service Worker speichert nur die Hülle). Regel 9 (Farben und Bausteine nur aus dem einen Design-System).

### `packages/core` — der Kern

- **Preise & Karte:** `price.ts` (Positionssumme, Warenwert, Steuer je Position in Cent), `variants.ts` (jeder Artikel hat mindestens eine Größe), `order-pricing.ts` (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen), `menu-item-commands.ts` (Kartenpflege; die optionale **Artikelnummer** ist je Restaurant eindeutig, eine Dublette wird als `item_number_taken` abgelehnt), `menu-item-suggestions.ts` (**Artikelsuche**: zuerst Nummern-Treffer, dann Namen am Wortanfang; schlägt nur vor).
- **Bestellung annehmen:** `create-order.ts` (`createOrder` — der eine Eingang; eine Wiederholung mit bekanntem Idempotenz-Schlüssel gibt die vorhandene Bestellung mit ihrem aktuellen Status zurück), `order-lines.ts`, `delivery-terms.ts`, `zone-assignment.ts` („genauer gewinnt", sonst „mehrdeutig"), `opening-hours-rule.ts`, `business-date.ts`, `order-item-notes.ts` (Positionsnotizen schreiben und lesen; der Text landet nie im Ereignis).
- **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine an einer Stelle), `order-state-write.ts` (Status + genau ein Ereignis), `advance-order.ts`, `cancel-order.ts` (Storno als eigener Pfad), `amend-order.ts` (jede Änderung = neue Fassung; bei neuer Positionsliste müssen bestehende Notizen mitgeschickt werden), `record-reprint-decision.ts`.
- **Geld am Tresen** *(ruht, ADR 0033 — getestet, aber ohne Aufrufer)*: `begin-shift.ts`, `record-collection.ts`, `settle-shift.ts`, `confirm-settlement.ts` und ihre Regeln. Weiter **in Betrieb**: `close-business-day.ts` — der jetzt geldfreie Tagesabschluss prüft nur noch „keine fällige Bestellung mehr offen", offene Schichten blockieren nicht mehr.
- **Anmeldung:** `pin-hash.ts` (PIN als Fingerabdruck via `scrypt`), `register-device.ts`, `sign-in.ts` (Sperre vor PIN-Prüfung, 5 Fehlversuche → 5 Minuten Sperre; öffnet **keine Schicht mehr**, ADR 0036 — nur das Ereignis `staff.signed_in` hält die Anmeldung fest), `sign-out.ts`, `session-reads.ts` (die beiden Lesewege der Anmelde-Oberfläche: `listPeopleForDevice` leitet aus dem Geräte-Token das Restaurant ab und liest nur dessen **aktive** Personen, `readSessionHead` liest zur Sitzung Person, Restaurantname, Zeitzone und Geschäftstag).
- **Verwaltung:** `create-invitation.ts`, `redeem-invitation.ts` (Einlösen in einer Transaktion, keine Sitzung aus dem Link), `create-staff-user.ts` (legt nur `annahme` an), `set-staff-pin.ts`, `deactivate-user.ts` (ein Inhaber nie: `last_owner`), `revoke-device.ts`.
- **Straßenvorschläge:** `street-suggestions.ts` (nur Straßen aus den Liefer-PLZ des eigenen Restaurants; mindestens zwei Zeichen, höchstens 50 Treffer; entscheidet nie übers Liefergebiet).
- **Gemeinsam:** `deps.ts` (Uhr, ID-Erzeuger und Zufall werden hereingereicht), `sql-helpers.ts`.

### `packages/schemas` — die Datenformen

Die eine Beschreibung jeder Datenform (Zod); der Typ wird daraus abgeleitet, keine handgeschriebene Kopie. Grundformen (`money.ts` mit `Cents`, `order-event.ts` mit den Ereignisarten, `actor.ts`, `idempotency-key.ts`, `search-normalize.ts` — die eine Such-Vereinheitlichung für Artikel- und Straßensuche), Karte und Bestellung (`menu.ts`, `create-order.ts`, `order-status.ts` …), Ändern und Tresen, Anmeldung und Verwaltung, Straßenliste (`street.ts`, `street-csv.ts`). `src/http/route-bodies.ts` enthält die **engeren Anfrage-Formen** der Routen: ohne die Felder, die der Server aus der Sitzung setzt, und strikt — ein Fremdfeld ist ein Formfehler. `src/http/session-reads.ts` beschreibt die Anmelde-Lesewege — Anfrage *und* Antwort, weil die App sie prüft: eine anzeigbare Person (`PersonForDevice`) trägt nur Name und Rolle, die Sitzungs-Auskunft (`SessionInfo`) Person, Restaurant und Zeit, nie Rufnummer, PIN oder Token. `src/zod.ts` reicht nur die nackte Zod-Instanz nach außen (ohne die Schemas zu bauen), damit die App ihre Browser-Einstellung setzen kann, bevor eine Datenform entsteht.

### `packages/db` — der Datenbank-Zugang

- `src/with-tenant.ts` — **die eine Tür**: Transaktion öffnen, `SET LOCAL app.tenant_id`, dann erst arbeiten.
- `src/pool.ts` — Verbindungsverwaltung, bewusst nicht nach außen gegeben.
- `src/append-order-event.ts` — der Schreiber fürs Protokoll: lückenlose `seq` je Bestellung, Doppel am Idempotenz-Schlüssel erkennen.
- `src/auth-resolvers.ts` — die Durchreiche „Token → Restaurant" über den **Lookup-Modus** (nur lesen, nur ohne gesetztes Restaurant).
- `src/schema/` und `migrations/0000…0013` — Tabellen und ihre Bauschritte. Jede Migration setzt in derselben Datei Zeilen-Sicherheit, Policy und spaltengenaue Rechte; nirgends DELETE für die Laufzeitrolle. Besonderheiten: `orders` ist der veränderliche Kopf neben den unveränderlichen Fassungen (`order_revisions`, `order_items`); Personendaten liegen getrennt in `order_customer_details` und `order_item_notes` (löschbar, Klasse a); `streets` ist die gemeinsame Straßenliste ohne `tenant_id` (dokumentierte Ausnahme, ADR 0029); `users` sichert per Index „genau ein aktiver Inhaber".
- `src/maintenance/` — der Wartungs-Eingang `@fluvo/db/maintenance` (Straßen-Import als Migrator); Laufzeitcode darf ihn nicht importieren.
- `test/helpers/` — als `@fluvo/db/testing` nach außen gegeben (Datenbank zurücksetzen, Seeds); Produktionscode darf sie nicht benutzen.

### `packages/modules` — die Fachmodule

Noch kein Modul. Es gibt nur die Grenzregel (ein Modul importiert nur `core`, `schemas`, `db`) mit absichtlich richtigen und falschen Beispielen und ihrem Test (Regel 2).

---

## 4. Die tragenden Ideen

- **Mandantentrennung doppelt (Regel 6):** jede Zeile gehört einem Restaurant. Erste Wand: `withTenant`. Zweite Wand: die Zeilen-Sicherheit in der Datenbank (mit `FORCE`). Ohne festgelegtes Restaurant schlägt eine Abfrage laut fehl.
- **Event-Log unveränderlich (Regel 7):** `order_events` ist Bestellbuch und GoBD-Nachweis; die Laufzeitrolle darf nur lesen und anfügen.
- **Veränderlicher Kopf, unveränderliche Fassungen (ADR 0021/0022):** `orders` darf nur bestimmte Spalten ändern; jede Änderung legt eine neue Fassung an, alte bleiben.
- **Zustandsmaschine (Regel 4):** nur vorwärts, der Server entscheidet, ein unmöglicher Schritt wird sauber abgelehnt. Gründe sind feste Codes, Freitext nur getrennt bei den Personendaten.
- **Idempotenz:** eine doppelt gemeldete Aktion ist wirkungslos („erster gewinnt"); eine wiederholte Bestellung bekommt die vorhandene zurück, nie eine zweite.
- **Geschäftstag:** bis zur Tagesgrenze (Standard 04:00 Ortszeit) zählt eine Bestellung zum Vortag.
- **Keine Personendaten im Protokoll (Regel 8):** PINs und Token nur als Fingerabdruck; Name, Telefon, Adresse und Notizen getrennt und löschbar.
- **Vorschläge statt Entscheidungen:** Straßen- und Artikelsuche schlagen nur vor; ob geliefert wird, entscheidet die Zonen-Prüfung.

---

## 5. Die Vorführung

`pnpm demo` (Skript `apps/api/demo/demo.ts`) zeigt den ganzen heutigen Ablauf am Stück in 19 Schritten, nur mit erfundenen Daten, prüft jeden Schritt selbst und zeigt nur gekürzte IDs. **Voraussetzung:** Docker läuft (`pnpm db:up`), `.env` ist angelegt. Das Skript **setzt die lokale Test-Datenbank zurück** — nie gleichzeitig mit `pnpm test:db`.

1–3. Der Betreiber stellt die Inhaber-Einladung aus; der Inhaber löst sie ein (Handy registriert, Code gesetzt); ein zweites Einlösen und eine abgelaufene Einladung werden abgelehnt, ohne zu verraten, ob der Link je existierte.
4–6. Der Inhaber meldet sich an, legt einen Mitarbeiter mit PIN an und registriert das Annahme-Tablet.
7–8. Ohne Anmeldung keine Bestellroute (401); ein falscher PIN sperrt nach fünf Versuchen für fünf Minuten.
9. Anmelde-Lesewege: Das Tablet holt vor der Anmeldung nur die aktiven Personen seines Restaurants (ein unbekanntes oder widerrufenes Gerät → 401), meldet sich dann an (ohne Schicht) und fragt, wer angemeldet ist.
10–13. Der Mitarbeiter legt eine Abholbestellung an und **übergibt sie ohne Geld**; ein Zugriff auf ein fremdes Restaurant endet mit 404; storniert wird aus dem Endzustand nur vom Inhaber (der sich dazu am Tablet anmeldet).
14. fluvo kassiert nicht (ADR 0033): Die Kassier-Wege antworten mit 404, und der Tag schließt, sobald keine fällige Bestellung mehr offen ist.
15–17. Der Inhaber widerruft das Tablet, kann sich nicht selbst aussperren, und nach dem Abmelden ist das Cookie wertlos.
18. Straßenvorschläge: nur aus dem eigenen Liefergebiet, ein zweiter Import legt nichts doppelt an.
19. Artikelnummer, Artikelsuche und Positionsnotiz: Nummer eindeutig je Restaurant, Suche nach Nummer und Name, die Notiz bleibt nach einer Änderung erhalten und steht nie im Protokoll.

**Am Gerät:** `pnpm seed` füllt die Datenbank, `pnpm serve` baut die App und startet den echten Server — so lässt sich die leere Hülle über HTTPS auf einem Tablet öffnen.

---

## 6. Die Sicherheitsnetze

`pnpm check` lässt alle Prüfungen nacheinander laufen; dieselbe Kette läuft bei GitHub für jeden Pull Request. Was die Netze beweisen:

- **Mandantentrennung:** ein Zwei-Restaurant-Test je Tabelle, Route und Befehl; ein Katalog-Test prüft **jede** Tabelle automatisch auf Zeilen-Sicherheit mit `FORCE` und `tenant_id` in der Policy; eine Rechte-Matrix schreibt je Tabelle fest, was die Laufzeitrolle darf.
- **Unveränderlichkeit:** Ändern oder Löschen im Protokoll und in den Fassungen scheitert an den Rechten.
- **Anmeldung und Tokens:** Lookup per Token zeigt bei gesetztem Restaurant keine fremde Zeile; PIN-Sperre je Gerät und Person; Einladung nur einmal einlösbar, auch bei gleichzeitigem Doppel-Einlösen; die Namensliste eines Geräts zeigt nur aktive Personen des eigenen Restaurants, ein unbekanntes Gerät bekommt generisch 401.
- **Drossel:** zu viele Anmelde- oder Listen-Versuche je Gerät enden mit 429; der Speicher bleibt auch bei einer Flut unbekannter Token begrenzt (Verdrängung, globaler Deckel), die Deckel-Warnung trägt keine Personendaten.
- **Geld und Preise:** Summen in Cent, Obergrenzen, kein stilles 0 € bei fehlendem Aufpreis.
- **Idempotenz und Wettläufe:** gleichzeitige Wiederholungen erzeugen nie eine zweite Bestellung.
- **Regeln im Code:** Modulgrenzen (auch die neue Oberflächen-Regel: die App darf nie den Kern importieren und keinen Node-Baustein im Browser-Code), kein Test-Code im Produktionscode, kein Wartungs-Eingang zur Laufzeit, keine Prozess-Spuren in Kommentaren.
- **Herkunftsprüfung:** eine schreibende Anfrage von einer fremden Seite wird mit 403 abgewiesen; Server-zu-Server-Aufrufe ohne Herkunfts-Signal laufen durch.
- **Die Oberfläche im echten Browser:** Ende-zu-Ende-Tests (`e2e/`, `playwright.config.ts`, `pnpm test:e2e`) starten den echten Server mit Seed-Daten und prüfen in Chromium, dass die App lädt, die strenge CSP ohne Verstoß trägt, ihren Service Worker anmeldet, nach axe barrierefrei ist und den **ganzen Anmelde-Weg** trägt (einrichten, anmelden, nach dem Neuladen noch angemeldet, abmelden, falscher PIN bis zur Sperre, abgelaufene Sitzung, Ladefehler — auch im dunklen Thema und schmal). Bausteintests prüfen zusätzlich jede Lage und jeden Fehlerweg der App ohne echten Server (richtiges Ergebnis je Antwort, Zeitlimit, kein Doppel-Login, das letzte Netz bei einem Absturz).

Bewusst offen (von Sirat akzeptiert): ein über mehrere Server geteilter Rate-Limit (die Drossel wirkt heute nur je Serverprozess) und die Fehler-Sichtbarkeit (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10).

---

## 7. Was fehlt

Reihenfolge und Stand: [roadmap.md](roadmap.md) und [AP-Übersicht](arbeitspakete/README.md). Inhaltlich fehlt vor allem die **Bestell-Ansicht der Annahme-App** (echte Bestellungen am Tablet — der Anmelde-Weg steht, die Ansicht dahinter ist noch leer) und eine **Oberfläche für die Stammdaten** (Personen, PINs, Geräte legt heute nur der Server an), der Telefon-Anschluss, die Zwischenschritte der Zustandsmaschine, die Pflege der Stammdaten, die Vorbestellung, der Löschweg für Personendaten und die Härtung vor dem Internet (ein über mehrere Server geteilter Rate-Limit, Fehler-Sichtbarkeit).

---

## 8. Glossar

- **Akteur (Actor)** — wer ein Ereignis ausgelöst hat, immer als reine ID, nie als Name.
- **Append-only** — nur Anfügen erlaubt: schreiben ja, ändern oder löschen nein.
- **Artikelnummer (item_number)** — optionale Kennung eines Artikels als Text („23a"), eindeutig je Restaurant ohne Groß/klein.
- **Aufpreis je Größe** — was ein Extra an einer bestimmten Größe kostet; erst Extra × Größe hat einen Preis.
- **axe / Barrierefreiheit** — automatische Prüfung, ob die Oberfläche für Vorleser und Tastatur bedienbar ist (WCAG A/AA).
- **Betreiber-Schlüssel** — geheimer Schlüssel aus der Umgebung; sichert nur die erste Einladung und den Inhaber-Reset.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **CI** — GitHub lässt bei jedem Pull Request und jedem Push auf `main` `pnpm check` gegen eine frische Datenbank laufen.
- **Content-Security-Policy (CSP)** — Regel an den Browser, nur Inhalte aus eigenen Quellen zu laden; sperrt eingeschmuggelten Fremdcode aus.
- **Cookie (HttpOnly)** — Wert, den der Browser automatisch mitschickt; dort liegt das Sitzungs-Token, fremder Seiten-Code kann es nicht lesen.
- **CORS** — welche fremde Web-Herkunft zugreifen darf; bei fluvo eng, Standard leer.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal (Regel 3).
- **CSRF / Herkunftsprüfung (origin check)** — Schutz davor, dass eine fremde Webseite im Hintergrund eine schreibende Anfrage im Namen des angemeldeten Tablets auslöst; der Server lehnt sie bei fremdem Herkunfts-Signal mit 403 ab.
- **Design-System „Fokus"** — die eine Mappe mit Farben und Bausteinen für alle Oberflächen (unter `docs/`); die App liest sie direkt, ohne zweite Kopie (ADR 0032, Regel 9).
- **Drossel (Rate-Limit)** — eine Zählung im Arbeitsspeicher, die zu viele Versuche je Gerät auf den offenen Anmelde-Wegen bremst (429), ohne IP oder Token zu speichern; wirkt heute nur je Serverprozess.
- **Einfrieren** — Text, Preis und Steuersatz werden beim Anlegen an die Position geschrieben; spätere Kartenänderungen ändern den Beleg nicht.
- **Einladung** — einmaliger, 7 Tage gültiger Link, mit dem der Inhaber Handy und Code einrichtet; Token nur als Fingerabdruck, keine Sitzung aus dem Link.
- **Ende-zu-Ende-Test (Playwright)** — Prüfung im echten Browser gegen den echten Server, die den ganzen Weg testet, nicht nur ein Einzelteil.
- **Ereignis / Event-Log (order_events)** — das Bestellbuch, jedes Ereignis eine neue, nie veränderte Zeile; zugleich GoBD-Nachweis.
- **Extra (menu_option)** — Zusatz zu einem Gericht; der Preis hängt an Extra × Größe.
- **Fassung (revision)** — Stand einer Bestellung; jede Änderung schreibt eine neue Fassung.
- **Fingerabdruck (Hash)** — Einwegzahl aus einem Geheimnis: prüfbar, aber nicht zurückrechenbar.
- **fluvo_app / fluvo_migrator** — die Laufzeitrolle (besitzt nichts, kann die Zeilen-Sicherheit nicht umgehen) und der Bauleiter (dem die Tabellen gehören).
- **Geschäftstag / Tagesgrenze** — bis zur Tagesgrenze (Standard 04:00) zählt eine Bestellung zum Vortag.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **HTTPS / TLS** — verschlüsselte Verbindung; Cookie und Service Worker am Tablet verlangen sie. Ohne TLS lauscht der Server nur auf dem eigenen Rechner.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt ausgelöste Aktion erkannt und wirkungslos wird.
- **jitless** — eine Zod-Einstellung, die verhindert, dass Zod im Browser Code „aus dem Nichts" erzeugt; nötig, weil die strenge CSP genau das sperrt.
- **Lint** — Prüfung des Programmtexts auf gefährliche Muster (z. B. ein vergessenes `await`).
- **localStorage / Geräte-Code** — der kleine Browser-Speicher am Tablet, in dem der Geräte-Code liegt, damit das Tablet nach einem Neustart eingerichtet bleibt; der Code allein öffnet keine Sitzung.
- **Lookup-Modus** — die eng umrissene Leseausnahme, mit der ein Token sein Restaurant ableitet; nur ohne gesetztes Restaurant, nie schreibend.
- **MailProvider / Null-Adapter** — die Steckdose für den Versand; der Pilot-Adapter verschickt nichts. Ein echter Dienst ist ein Adaptertausch (Regel 10).
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Programmierfehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Nunito** — die Hausschrift der Annahme-App; liegt als eigene Datei in der App, wird nie bei Google geholt (Datenschutz).
- **Obergrenzen** — gegen Tippfehler: 99 Stück/Position, 50 Positionen, 1 000 € Einzelpreis, 10 000 € Gesamtsumme.
- **OpenStreetMap / Overpass** — freie Weltkarte und ihre Abfrage-Schnittstelle, aus der die Straßenliste stammt (Lizenzfrage Q57).
- **Personendaten (order_customer_details, order_item_notes)** — Name, Telefon, Adresse, Notizen in eigenen Tabellen; nie im Protokoll, später löschbar.
- **PIN** — 4–6 Ziffern für die Anmeldung am registrierten Gerät; nur als Fingerabdruck, Sperre nach 5 Fehlversuchen.
- **`pnpm check`** — der eine Befehl für alle Prüfungen: Typen, Lint, Prozess-Spuren, Modulgrenzen, Formatierung, schnelle Tests, Datenbank-Tests.
- **PWA (Progressive Web App)** — eine Web-App, die sich wie eine installierte App öffnen lässt; mit Symbolen, Steckbrief und Service Worker.
- **React / Vite** — React baut die Oberfläche aus kleinen Bausteinen; Vite erzeugt daraus den auslieferbaren Stand und zeigt ihn im Entwicklungsbetrieb.
- **Rolle (owner / annahme)** — steuert die Rechte, immer aus der Sitzung; genau ein aktiver Inhaber je Restaurant.
- **Route** — Adresse am Server, die eine Aktion auslöst.
- **Row-Level-Security (RLS) / Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile einem Restaurant zuordnet und nur diesem zeigt.
- **same-origin** — App und Server kommen von derselben Web-Herkunft; dann braucht es kein CORS und das Sitzungs-Cookie geht selbstverständlich mit.
- **seq** — lückenlose laufende Nummer der Ereignisse einer Bestellung.
- **Service Worker** — unsichtbarer Helfer im Browser; bei fluvo speichert er nur die App-Hülle zwischen (damit sie auch bei wackligem Netz aufgeht), nie Bestelldaten (ADR 0013).
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; läuft nach spätestens 24 h ab.
- **Storno (cancelOrder)** — Abbrechen einer Bestellung als eigener, protokollierter Weg.
- **Straßenliste (streets)** — gemeinsame Liste öffentlicher Straßen ohne `tenant_id` und ohne Personenbezug; die Suche zeigt nur Straßen aus den eigenen Liefer-PLZ.
- **Such-Vereinheitlichung (normalizeSearchText)** — die eine Regel, die Tippvarianten auf eine Form bringt (Groß/klein, „ß"→„ss"); von Artikel- und Straßensuche geteilt.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Transaktion** — Arbeitsvorgang in der Datenbank, der ganz oder gar nicht passiert.
- **TSE** — gesetzlich geforderte Signatur jeder Kassenbuchung; nicht gebaut (Q2), im Piloten durch ADR 0033 nicht nötig.
- **Türsteher (Auth-Hook)** — prüft vor jeder geschützten Route das Cookie und legt Restaurant, Rolle und Person fest.
- **Variante** — Größe eines Artikels mit Preis; ein Artikel ohne Größe bekommt eine Standardgröße.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone / „genauer gewinnt"** — Liefergebiet über PLZ-/Ortsteil-Liste; zwei gleich genaue Treffer gelten als „mehrdeutig" (Ablehnung).
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern (Regel 4).

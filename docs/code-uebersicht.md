# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-20 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — was es gibt, wofür es da ist, wie die Teile zusammenhängen. Wann was entstand, steht in den AP-Dateien und in Git, nicht hier.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (Kategorien, Artikel mit optionaler Artikelnummer, Größen mit Preis, Extras mit Aufpreis je Größe), **Preise rechnen** (nur deterministischer Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen** — egal ob von der Telefon-KI oder von Hand, alles läuft durch dieselbe Tür (Regel 3), für Lieferung, Abholung oder Mitnehmen, mit Zonen-, Mindestwert- und Öffnungszeit-Prüfung. Eine Bestellposition kann eine kurze Notiz tragen („ohne Zwiebeln"). Eine offene Bestellung lässt sich **ändern** (jede Änderung eine neue Fassung) und über die **Zustandsmaschine** nur vorwärts in eines von vier Enden bringen (geliefert, übergeben, ohne Bezahlung beendet, storniert). Es gibt einen **Server mit Anmeldung**: Gerät registrieren, Person meldet sich per PIN am Gerät an; Rolle, Person und Restaurant kommen immer aus der Sitzung. Der **Inhaber** richtet sich per Einladungs-Link ein und verwaltet Mitarbeiter und Geräte selbst. Beim Tippen einer Straße schlägt fluvo Straßen aus den eigenen Liefer-PLZ vor, beim Tippen einer Nummer oder eines Namens passende Artikel — beides nur Vorschläge. **Kassieren und Abschluss am Tresen** sind gebaut, ruhen aber: fluvo kassiert im Piloten nicht ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)); die Routen werden mit [AP-040](arbeitspakete/AP-040-kassieren-stilllegen.md) stillgelegt. **Was noch fehlt:** jede Oberfläche, der Telefon-Anschluss, die Zwischenschritte der Zustandsmaschine (Küche, fertig, unterwegs), die Pflege der Stammdaten durch den Inhaber, die Vorbestellung, ein echter Mail-Dienst, Rate-Limit und Fehler-Sichtbarkeit, der Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Tablet / Inhaber-Handy / Telefon-KI / Website (später)"]
    API["apps/api — der Server mit Türsteher (Routen, Anmeldung, Sitzung, Einladung)"]
    CORE["packages/core — der Kern (Preise, Karte, createOrder, Anmeldung, Verwaltung)"]
    SCHEMAS["packages/schemas — Datenformen"]
    DB["packages/db — Datenbank-Zugang (withTenant, Event-Writer, Token→Restaurant)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL in Docker"]

    CLIENT -->|"HTTP + Sitzungs-Cookie / Einladungs-Token"| API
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

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — der Türsteher prüft den Ausweis (Sitzung) und sagt erst dann, wer jemand ist. `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet Preise, nimmt Bestellungen an, regelt Anmeldung und Verwaltung. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: genau **eine** Tür (`withTenant`), an der gefragt wird „Für welches Restaurant kommst du?", daneben eine **winzige Durchreiche**, die nur für „zu welchem Restaurant gehört dieses Token?" eine Zeile lesen darf. `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche).

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- `src/app.ts` — baut den Server, setzt Sicherheits-Header und enge CORS-Liste, hängt den Türsteher ein, registriert die Routen. Unerwartetes wird ein nacktes „500" ohne Details; der Logger ist bewusst **aus**, bis sicher keine Personendaten hineinrutschen (Fehler-Sichtbarkeit fehlt noch, Q52).
- `src/plugins/auth.ts` — **der Türsteher**: liest das Sitzungs-Cookie, löst die Sitzung auf (24-Stunden-Deckel, Gerätebindung) und legt Restaurant, Rolle und Person **serverseitig** fest. Ohne Cookie: 401.
- `src/http-result.ts` — übersetzt zwischen Kern und HTTP: prüft den Körper mit Zod (Formfehler → 400 mit Feldpfaden, nie mit Werten) und macht aus Kern-Ergebnissen Status-Codes (404 ohne Auskunft, 403, 423 gesperrt, 401, 409 fachlich abgelehnt, 200/201).
- `src/operator-key.ts` — prüft den geheimen Betreiber-Schlüssel (zeitkonstant, nie geloggt); schützt nur `POST /invitations`.
- `src/mail/null-mail-provider.ts` — die Steckdose für den Versand (`MailProvider`) mit einem Null-Adapter, der nichts verschickt und `manual` meldet; Link und Zeitlimit liegen in `src/routes/invitations.ts` (Regel 10).
- `src/routes/*.ts` — **die Routen**. Jede geschützte Route nimmt Restaurant/Rolle/Person nur aus der Sitzung; ein mitgeschicktes `role`/`actor`/`tenant_id` ist ein Formfehler (400).

  | Was die Person tun will | Route | Wer darf |
  |---|---|---|
  | „Lebst du?" | `GET /health` | offen |
  | Erste Einladung / Inhaber-Reset ausstellen | `POST /invitations` | Betreiber (Schlüssel) |
  | Einladung einlösen (Handy + Code einrichten) | `POST /invitations/redeem` | offen, Token im Körper |
  | Anmelden / Abmelden | `POST /auth/login` · `/auth/logout` | am registrierten Gerät |
  | Bestellung anlegen / weiterschalten / stornieren / ändern | `POST /orders` · `/orders/:id/advance` · `/cancel` · `/amend` | angemeldet (Storno aus einem Ende nur Inhaber) |
  | Kassieren, Schicht, Abschluss, Geschäftstag *(ruhen, ADR 0033)* | `POST /orders/:id/collect` · `/shifts` · `/shifts/:id/settle` · `/settlements/:id/confirm` · `/business-days/close` | angemeldet bzw. Inhaber |
  | Mitarbeiter anlegen / PIN setzen / deaktivieren | `POST /users` · `/users/:id/pin` · `/users/:id/deactivate` | nur Inhaber |
  | Gerät registrieren / widerrufen | `POST /devices` · `/devices/:id/revoke` | nur Inhaber |

  Fremde Bestellungen eines anderen Restaurants sind durch die Zeilen-Sicherheit unsichtbar (404).
- `demo/demo.ts` — die eine Vorführung `pnpm demo` (Abschnitt 5).

### `packages/core` — der Kern

- **Preise & Karte:** `price.ts` (Positionssumme, Warenwert, Steuer je Position in Cent), `variants.ts` (jeder Artikel hat mindestens eine Größe), `order-pricing.ts` (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen), `menu-item-commands.ts` (Kartenpflege; die optionale **Artikelnummer** ist je Restaurant eindeutig, eine Dublette wird als `item_number_taken` abgelehnt), `menu-item-suggestions.ts` (**Artikelsuche**: zuerst Nummern-Treffer, dann Namen am Wortanfang; schlägt nur vor).
- **Bestellung annehmen:** `create-order.ts` (`createOrder` — der eine Eingang; eine Wiederholung mit bekanntem Idempotenz-Schlüssel gibt die vorhandene Bestellung mit ihrem aktuellen Status zurück), `order-lines.ts`, `delivery-terms.ts`, `zone-assignment.ts` („genauer gewinnt", sonst „mehrdeutig"), `opening-hours-rule.ts`, `business-date.ts`, `order-item-notes.ts` (Positionsnotizen schreiben und lesen; der Text landet nie im Ereignis).
- **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine an einer Stelle), `order-state-write.ts` (Status + genau ein Ereignis), `advance-order.ts`, `cancel-order.ts` (Storno als eigener Pfad), `amend-order.ts` (jede Änderung = neue Fassung; bei neuer Positionsliste müssen bestehende Notizen mitgeschickt werden), `record-reprint-decision.ts`.
- **Geld am Tresen** *(ruht, ADR 0033)*: `begin-shift.ts`, `record-collection.ts`, `settle-shift.ts`, `confirm-settlement.ts`, `close-business-day.ts` und ihre Regeln.
- **Anmeldung:** `pin-hash.ts` (PIN als Fingerabdruck via `scrypt`), `register-device.ts`, `sign-in.ts` (Sperre vor PIN-Prüfung, 5 Fehlversuche → 5 Minuten Sperre), `sign-out.ts`.
- **Verwaltung:** `create-invitation.ts`, `redeem-invitation.ts` (Einlösen in einer Transaktion, keine Sitzung aus dem Link), `create-staff-user.ts` (legt nur `annahme` an), `set-staff-pin.ts`, `deactivate-user.ts` (ein Inhaber nie: `last_owner`), `revoke-device.ts`.
- **Straßenvorschläge:** `street-suggestions.ts` (nur Straßen aus den Liefer-PLZ des eigenen Restaurants; mindestens zwei Zeichen, höchstens 50 Treffer; entscheidet nie übers Liefergebiet).
- **Gemeinsam:** `deps.ts` (Uhr, ID-Erzeuger und Zufall werden hereingereicht), `sql-helpers.ts`.

### `packages/schemas` — die Datenformen

Die eine Beschreibung jeder Datenform (Zod); der Typ wird daraus abgeleitet, keine handgeschriebene Kopie. Grundformen (`money.ts` mit `Cents`, `order-event.ts` mit den Ereignisarten, `actor.ts`, `idempotency-key.ts`, `search-normalize.ts` — die eine Such-Vereinheitlichung für Artikel- und Straßensuche), Karte und Bestellung (`menu.ts`, `create-order.ts`, `order-status.ts` …), Ändern und Tresen, Anmeldung und Verwaltung, Straßenliste (`street.ts`, `street-csv.ts`). `src/http/route-bodies.ts` enthält die **engeren Anfrage-Formen** der Routen: ohne die Felder, die der Server aus der Sitzung setzt, und strikt — ein Fremdfeld ist ein Formfehler.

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

`pnpm demo` (Skript `apps/api/demo/demo.ts`) zeigt den ganzen heutigen Ablauf am Stück in 18 Schritten, nur mit erfundenen Daten, prüft jeden Schritt selbst und zeigt nur gekürzte IDs. **Voraussetzung:** Docker läuft (`pnpm db:up`), `.env` ist angelegt. Das Skript **setzt die lokale Test-Datenbank zurück** — nie gleichzeitig mit `pnpm test:db`.

1–3. Der Betreiber stellt die Inhaber-Einladung aus; der Inhaber löst sie ein (Handy registriert, Code gesetzt); ein zweites Einlösen und eine abgelaufene Einladung werden abgelehnt, ohne zu verraten, ob der Link je existierte.
4–6. Der Inhaber meldet sich an, legt einen Mitarbeiter mit PIN an und registriert das Annahme-Tablet.
7–8. Ohne Anmeldung keine Bestellroute (401); ein falscher PIN sperrt nach fünf Versuchen für fünf Minuten.
9–13. Der Mitarbeiter meldet sich an, legt eine Abholbestellung an und kassiert (*ruht künftig, ADR 0033*); ein Zugriff auf ein fremdes Restaurant endet mit 404; storniert wird aus dem Endzustand nur vom Inhaber.
14–16. Der Inhaber widerruft das Tablet, kann sich nicht selbst aussperren, und nach dem Abmelden ist das Cookie wertlos.
17. Straßenvorschläge: nur aus dem eigenen Liefergebiet, ein zweiter Import legt nichts doppelt an.
18. Artikelnummer, Artikelsuche und Positionsnotiz: Nummer eindeutig je Restaurant, Suche nach Nummer und Name, die Notiz bleibt nach einer Änderung erhalten und steht nie im Protokoll.

---

## 6. Die Sicherheitsnetze

`pnpm check` lässt alle Prüfungen nacheinander laufen; dieselbe Kette läuft bei GitHub für jeden Pull Request. Was die Netze beweisen:

- **Mandantentrennung:** ein Zwei-Restaurant-Test je Tabelle, Route und Befehl; ein Katalog-Test prüft **jede** Tabelle automatisch auf Zeilen-Sicherheit mit `FORCE` und `tenant_id` in der Policy; eine Rechte-Matrix schreibt je Tabelle fest, was die Laufzeitrolle darf.
- **Unveränderlichkeit:** Ändern oder Löschen im Protokoll und in den Fassungen scheitert an den Rechten.
- **Anmeldung und Tokens:** Lookup per Token zeigt bei gesetztem Restaurant keine fremde Zeile; PIN-Sperre je Gerät und Person; Einladung nur einmal einlösbar, auch bei gleichzeitigem Doppel-Einlösen.
- **Geld und Preise:** Summen in Cent, Obergrenzen, kein stilles 0 € bei fehlendem Aufpreis.
- **Idempotenz und Wettläufe:** gleichzeitige Wiederholungen erzeugen nie eine zweite Bestellung.
- **Regeln im Code:** Modulgrenzen, kein Test-Code im Produktionscode, kein Wartungs-Eingang zur Laufzeit, keine Prozess-Spuren in Kommentaren.

Bewusst offen (von Sirat akzeptiert): kein Rate-Limit über die PIN-Sperre hinaus und keine Fehler-Sichtbarkeit (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10).

---

## 7. Was fehlt

Reihenfolge und Stand: [roadmap.md](roadmap.md) und [AP-Übersicht](arbeitspakete/README.md). Inhaltlich fehlen vor allem die Oberflächen (Prototyp in Arbeit), der Telefon-Anschluss, die Zwischenschritte der Zustandsmaschine, die Pflege der Stammdaten, die Vorbestellung, der Löschweg für Personendaten, die Härtung vor dem Internet (Rate-Limit, Fehler-Sichtbarkeit) und das Stilllegen des Kassierens (AP-040).

---

## 8. Glossar

- **Akteur (Actor)** — wer ein Ereignis ausgelöst hat, immer als reine ID, nie als Name.
- **Append-only** — nur Anfügen erlaubt: schreiben ja, ändern oder löschen nein.
- **Artikelnummer (item_number)** — optionale Kennung eines Artikels als Text („23a"), eindeutig je Restaurant ohne Groß/klein.
- **Aufpreis je Größe** — was ein Extra an einer bestimmten Größe kostet; erst Extra × Größe hat einen Preis.
- **Betreiber-Schlüssel** — geheimer Schlüssel aus der Umgebung; sichert nur die erste Einladung und den Inhaber-Reset.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **CI** — GitHub lässt bei jedem Pull Request und jedem Push auf `main` `pnpm check` gegen eine frische Datenbank laufen.
- **Cookie (HttpOnly)** — Wert, den der Browser automatisch mitschickt; dort liegt das Sitzungs-Token, fremder Seiten-Code kann es nicht lesen.
- **CORS** — welche fremde Web-Herkunft zugreifen darf; bei fluvo eng, Standard leer.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal (Regel 3).
- **Einfrieren** — Text, Preis und Steuersatz werden beim Anlegen an die Position geschrieben; spätere Kartenänderungen ändern den Beleg nicht.
- **Einladung** — einmaliger, 7 Tage gültiger Link, mit dem der Inhaber Handy und Code einrichtet; Token nur als Fingerabdruck, keine Sitzung aus dem Link.
- **Ereignis / Event-Log (order_events)** — das Bestellbuch, jedes Ereignis eine neue, nie veränderte Zeile; zugleich GoBD-Nachweis.
- **Extra (menu_option)** — Zusatz zu einem Gericht; der Preis hängt an Extra × Größe.
- **Fassung (revision)** — Stand einer Bestellung; jede Änderung schreibt eine neue Fassung.
- **Fingerabdruck (Hash)** — Einwegzahl aus einem Geheimnis: prüfbar, aber nicht zurückrechenbar.
- **fluvo_app / fluvo_migrator** — die Laufzeitrolle (besitzt nichts, kann die Zeilen-Sicherheit nicht umgehen) und der Bauleiter (dem die Tabellen gehören).
- **Geschäftstag / Tagesgrenze** — bis zur Tagesgrenze (Standard 04:00) zählt eine Bestellung zum Vortag.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt ausgelöste Aktion erkannt und wirkungslos wird.
- **Lint** — Prüfung des Programmtexts auf gefährliche Muster (z. B. ein vergessenes `await`).
- **Lookup-Modus** — die eng umrissene Leseausnahme, mit der ein Token sein Restaurant ableitet; nur ohne gesetztes Restaurant, nie schreibend.
- **MailProvider / Null-Adapter** — die Steckdose für den Versand; der Pilot-Adapter verschickt nichts. Ein echter Dienst ist ein Adaptertausch (Regel 10).
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Programmierfehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Obergrenzen** — gegen Tippfehler: 99 Stück/Position, 50 Positionen, 1 000 € Einzelpreis, 10 000 € Gesamtsumme.
- **OpenStreetMap / Overpass** — freie Weltkarte und ihre Abfrage-Schnittstelle, aus der die Straßenliste stammt (Lizenzfrage Q57).
- **Personendaten (order_customer_details, order_item_notes)** — Name, Telefon, Adresse, Notizen in eigenen Tabellen; nie im Protokoll, später löschbar.
- **PIN** — 4–6 Ziffern für die Anmeldung am registrierten Gerät; nur als Fingerabdruck, Sperre nach 5 Fehlversuchen.
- **`pnpm check`** — der eine Befehl für alle Prüfungen: Typen, Lint, Prozess-Spuren, Modulgrenzen, Formatierung, schnelle Tests, Datenbank-Tests.
- **Rolle (owner / annahme)** — steuert die Rechte, immer aus der Sitzung; genau ein aktiver Inhaber je Restaurant.
- **Route** — Adresse am Server, die eine Aktion auslöst.
- **Row-Level-Security (RLS) / Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile einem Restaurant zuordnet und nur diesem zeigt.
- **seq** — lückenlose laufende Nummer der Ereignisse einer Bestellung.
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

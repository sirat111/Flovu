# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-16
- **Git-Stand:** `a233e10 Merge pull request #4 from siratjan/feat/ap-034-strassenliste`, Zweig `feat/ap-032-artikelnummer-notiz`. AP-027, AP-029, AP-030 und AP-034 auf `main`; AP-032 fertig (geprüft), aber **noch nicht committet** — die Dateien liegen im Arbeitsverzeichnis.
- **Neu seit dem letzten Stand:** **AP-032 „Artikelnummer, Suche und Positionsnotiz"** — damit die Annahme eine Telefonbestellung so aufnehmen kann, wie der Kunde sie sagt. Drei Dinge kamen dazu: (1) Jeder Artikel der Speisekarte kann jetzt eine **Artikelnummer** tragen (Text wie „23a" oder „P12", nicht nur Ziffern), optional und je Restaurant eindeutig ohne Groß/klein (Migration 0012). (2) Eine **Artikelsuche** `findMenuItemSuggestions` in einem Feld: Nummern-Treffer zuerst, dann Namen am Wortanfang, tolerant gegen Groß/klein und ß/ss — sie **schlägt nur vor**, wählt nie selbst aus. Sie nutzt dieselbe **Such-Vereinheitlichung** `normalizeSearchText` wie die Straßenliste, jetzt an einer Stelle in `@fluvo/schemas`. (3) Zu jeder Bestellposition kann die Annahme eine kurze **Notiz** schreiben (1–140 Zeichen, z. B. „ohne Zwiebeln"). Wichtig: Diese Notiz steht in einer **eigenen, löschbaren Tabelle** `order_item_notes` (Migration 0013), **nicht** im Ereignis-Protokoll — dort steht nur die Zahl, wie viele Positionen eine Notiz haben. Grund: Die Notiz kann einen Namen enthalten (löschbare Personendaten), das Protokoll muss dagegen unveränderbar bleiben. **Zu beachten:** Ändert jemand die Bestellung, ersetzt die neue Fassung die ganze Positionsliste — die Oberfläche muss bestehende Notizen dabei **mitschicken**, sonst fallen sie weg. **Noch nicht da:** keine HTTP-Route für die Suche (kommt mit der Annahme-Oberfläche), kein Umnummerieren eines Artikels (nur beim Anlegen), keine Anzeige auf dem Bon. **Weiter offen wie bisher:** kein echter Mail-Dienst, kein Rate-Limit (Q52), keine Fehler-Sichtbarkeit (Sentry), keine Oberfläche.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (eine Karte je Restaurant, Kategorien, Artikel, Größen mit Preis an der Größe, Extras mit Aufpreis je Größe), **Preise rechnen** (allein deterministischer Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen** — egal ob von der Telefon-KI oder von Hand, es läuft durch dieselbe Tür (Regel 3), für Lieferung, Abholung oder Mitnehmen, mit Zonen-, Mindestwert- und Öffnungszeit-Prüfung bei Lieferung. Eine offene Bestellung lässt sich **nachträglich ändern** (`amendOrder`, jede Änderung als neue Fassung) und über die **Zustandsmaschine** (`advanceOrder`/`cancelOrder`) nur vorwärts in eines von vier Enden (geliefert, übergeben, ohne Bezahlung beendet, storniert) bringen. Am Tresen kann **kassiert** und je Schicht **abgerechnet** werden, der Inhaber **bestätigt** die Abschlüsse und **schließt den Geschäftstag**. Seit AP-026 gibt es einen echten **Server mit Anmeldung**: Gerät registrieren, Person meldet sich per PIN am Gerät an, bekommt eine Sitzung; Rolle, Person und Restaurant kommen immer aus der Sitzung, nie aus der Anfrage. Seit AP-027 hat auch der **Inhaber seinen regulären Zugang** (Einladungs-Link) und kann Mitarbeiter und Geräte selbst verwalten. Seit AP-034 gibt es eine **gemeinsame Straßenliste** aus OpenStreetMap; die Suche `findStreetSuggestions` schlägt beim Tippen einer Straße nur Treffer aus den Liefer-PLZ des eigenen Restaurants vor (nur ein Tipp-Helfer, nie die Entscheidung übers Liefergebiet). Seit AP-032 kann die Speisekarte je Artikel eine **Artikelnummer** führen, die **Artikelsuche** `findMenuItemSuggestions` findet einen Artikel über Nummer oder Name (schlägt nur vor), und eine Bestellposition kann eine kurze, löschbar gespeicherte **Notiz** tragen („ohne Zwiebeln"), die bewusst nicht ins Ereignis-Protokoll kommt. **Was noch fehlt:** die **Zwischenschritte** der Zustandsmaschine (in die Küche, fertig, unterwegs), die **TSE-Signatur** jeder Kassenbuchung (Steuerberaterin, Q2) und eine echte Zahlart, der **Fahrer-Kassensturz**, die **Pflege der Stammdaten** (Zonen, Öffnungszeiten, Extras) durch den Inhaber, die **Vorbestellung**, ein **echter Mail-Dienst**, ein **Rate-Limit** und die **Fehler-Sichtbarkeit** — und jede **Oberfläche** sowie der Telefon-Anschluss selbst.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Tablet / Inhaber-Handy / Telefon-KI / Website (später)"]
    API["apps/api — der Server mit Türsteher (Routen, Anmeldung, Sitzung, Einladung)"]
    CORE["packages/core — der Kern (Preise, Karte, createOrder, Kasse, Anmeldung, Verwaltung)"]
    SCHEMAS["packages/schemas — Datenformen"]
    DB["packages/db — Datenbank-Zugang (withTenant, Event-Writer, Token→Restaurant)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL mit PostGIS in Docker"]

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

Gestrichelte Pfeile sind **geplante** Verbindungen. Der Kern darf die Datenbank benutzen, nie umgekehrt (ADR 0020).

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — alle Anfragen kommen hier an, der Türsteher prüft den Ausweis (Sitzung) und sagt erst dann, wer jemand ist (Restaurant, Rolle, Person). `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet Preise, nimmt Bestellungen an, führt Kasse und Tagesabrechnung, die Anmeldung und seit AP-027 die Verwaltung von Personen und Geräten. `packages/schemas` ist das **Formular-Set** mit festen Feldern, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: genau **eine** Tür, durch die jeder muss (`withTenant`), an der gefragt wird „Für welches Restaurant kommst du?"; daneben eine **winzige Durchreiche**, die allein für „zu welchem Restaurant gehört dieses Token?" genau eine Zeile lesen darf (nie schreiben). `packages/modules` sind später die **Stationen** (Telefon, Drucker, Kasse, Küche).

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- *Wofür:* Der eine Server von fluvo und die **Tür zum Kern**: Anfragen kommen an, der Türsteher prüft die Anmeldung, dann wird der passende Kern-Befehl ausgeführt.
- *Was drin ist:*
  - `src/app.ts` — **baut den Server**, setzt Sicherheits-Header und enge CORS-Grundlage, hängt den Anmelde-Hook ein, registriert alle Routen. Unerwartetes wird zu einem nackten „500" ohne Details; der Logger ist bewusst **aus**, bis sicher keine Personendaten hineinrutschen.
  - `src/plugins/auth.ts` — **der Türsteher**: liest das Sitzungs-Cookie, löst die Sitzung auf (24-Stunden-Deckel, Gerätebindung) und legt **serverseitig** Restaurant, Rolle und Person fest (`request.auth`). Fehlt das Cookie, kommt 401. Nur das Cookie zählt, nie ein Token aus Körper, Adresse oder Header.
  - `src/plugins/security-headers.ts` — die Schutz-Header und die enge, von Hand gepflegte CORS-Liste (Standard leer).
  - `src/http-result.ts` — die **Übersetzung zwischen Kern und HTTP**: prüft den Körper mit Zod (Formfehler → 400 mit Feldpfaden, nie mit Werten) und übersetzt die typisierten Kern-Ergebnisse in Status-Codes (404 ohne Auskunft, 403, 423 gesperrt, 401 Anmeldung, 409 Fach-Ablehnung, 200/201 Erfolg).
  - `src/operator-key.ts` — **neu in AP-027**: prüft den geheimen Betreiber-Schlüssel (zeitkonstant, nie geloggt); ein leerer Header gilt als nicht gesendet. Schützt heute nur noch `POST /invitations`.
  - `src/mail/null-mail-provider.ts` — **neu in AP-027**: die Steckdose für den Versand (`MailProvider`) mit einem **Null-Adapter**, der nichts verschickt und den Link nur zurückgibt (Regel 10). Mit Zeitlimit, damit ein späterer echter Adapter nie hängen bleibt.
  - `src/routes/*.ts` — **die Routen**. Jede geschützte Route nimmt Restaurant/Rolle/Person nur aus der Sitzung und prüft den Körper gegen eine engere Vorlage **ohne** die Felder `role`/`actor`/`tenant_id` (ein mitgeschicktes „role: owner" ist ein Formfehler → 400). Die Übersicht:

    | Was die Person tun will | Route | Wer darf |
    |---|---|---|
    | „Lebst du?" | `GET /health` | offen |
    | Erste Einladung / Inhaber-Reset ausstellen | `POST /invitations` | Betreiber (Schlüssel) |
    | Einladung einlösen (Handy + Code einrichten) | `POST /invitations/redeem` | offen, Token im Körper |
    | Anmelden / Abmelden | `POST /auth/login` · `/auth/logout` | am registrierten Gerät |
    | Bestellung anlegen / weiterschalten / stornieren / ändern | `POST /orders` · `/orders/:id/advance` · `/cancel` · `/amend` | angemeldet (Storno aus einem Ende nur Inhaber) |
    | Am Tresen kassieren | `POST /orders/:id/collect` | angemeldet |
    | Schicht beginnen / abschließen | `POST /shifts` · `/shifts/:id/settle` | angemeldet |
    | Abschluss bestätigen · Geschäftstag schließen | `POST /settlements/:id/confirm` · `/business-days/close` | nur Inhaber |
    | Mitarbeiter anlegen / PIN setzen / deaktivieren | `POST /users` · `/users/:id/pin` · `/users/:id/deactivate` | nur Inhaber |
    | Gerät registrieren / widerrufen | `POST /devices` · `/devices/:id/revoke` | nur Inhaber |

    Die Inhaber-Routen lehnen eine Annahme-Person schon an der Tür mit 403 ab; der Kern prüft die Rolle danach noch einmal. Fremde Bestellungen eines anderen Restaurants sind durch die Zeilen-Sicherheit unsichtbar (404). `POST /invitations/redeem` braucht keine Sitzung, weil der Inhaber sich gerade erst einrichtet.
  - `demo/demo.ts` — die **eine Vorführung** des Gesamtablaufs `pnpm demo` (siehe Abschnitt 5).
  - `test/…` — die Sicherheitsnetze (siehe Abschnitt 6).
- *Stand:* `in Arbeit`, der AP-027-Teil `fertig (geprüft, verifiziert)`. Es fehlen bewusst ein echter Mail-Dienst, ein Rate-Limit und die Fehler-Sichtbarkeit.
- *Regeln:* Regel 3 (ein Eingang — `POST /orders` setzt den Kanal `manual` selbst). Regel 6 (Middleware setzt den Tenant-Kontext aus der Sitzung, zusätzlich zur Zeilen-Sicherheit). Regel 8 (kein PIN, kein Token in Antworten, Fehlern, URLs oder Logs). „Berechtigungen vom Server" (Regel 5): Rolle/Person/Restaurant nur aus der Sitzung.

### `packages/core` — der Kern

- *Wofür:* Das Herz von fluvo. Hier wird entschieden, was gültig ist, was es kostet und wer was darf.
- *Was drin ist (nach Themen):*
  - **Preise & Karte:** `price.ts` (Positionssumme, Warenwert, enthaltene Steuer je Position in Cent, Steuersätze 19 %/7 %), `variants.ts` (jeder Artikel hat mindestens eine Größe), `order-pricing.ts` (Positionen einfrieren, Extra-Aufpreise, Liefergebühr, Mindestwert, Obergrenzen), `menu-edit-role.ts` (Rechteprüfung Inhaber/Annahme), `menu-item-commands.ts` (Kartenpflege-Befehle mit Zeilensperre; **neu in AP-032** die optionale **Artikelnummer** je Artikel — eine Dublette im selben Restaurant wird am Unique-Index erkannt und als `item_number_taken` abgelehnt, nie still), `menu-item-suggestions.ts` (**neu in AP-032** `findMenuItemSuggestions` — die Artikelsuche für die Annahme).
  - **Artikelsuche (neu in AP-032):** `menu-item-suggestions.ts` (`findMenuItemSuggestions` — sucht in der eigenen Speisekarte: zuerst Artikel, deren **Nummer** mit dem Getippten beginnt, dann solche, deren **Name** am Wortanfang passt („sala" findet „Pizza Salami"); läuft im `withTenant`-Kontext, die Trennung kommt aus der Zeilen-Sicherheit. Bewusst **im Code** gefiltert statt in SQL — eine Karte hat nur wenige hundert Artikel, so gibt es nur **eine** Vereinheitlichungs-Regel und keine zweite in SQL, die abweichen könnte. Standard 10, höchstens 50 Treffer. Schlägt **nur vor**, wählt nie selbst aus; schlägt derzeit auch nicht verfügbare Artikel vor, die Oberfläche soll sie kennzeichnen).
  - **Positionsnotiz (neu in AP-032):** `order-item-notes.ts` (liest und schreibt die kurzen Wünsche je Position und Fassung — `writePositionNotes`/`readPositionNotes`; der Text landet nie in einem Ereignis, Log oder einer Fehlermeldung, das Ereignis trägt nur die Anzahl `positions_with_note`).
  - **Bestellung annehmen:** `create-order.ts` (`createOrder` — der eine Eingang; **neu in AP-032** schreibt er zu den Positionen die optionalen Notizen in `order_item_notes`; eine wiederholte Meldung mit bekanntem Idempotenz-Schlüssel gibt seit AP-030 immer die vorhandene Bestellung mit ihrem aktuellen Status zurück, nie ein Serverfehler), `order-lines.ts` (Positionen/Extras auflösen), `delivery-terms.ts` (Zone/Öffnung/Vollständigkeit), `zone-assignment.ts` („genauer gewinnt"/„mehrdeutig"), `opening-hours-rule.ts`, `business-date.ts`, `contact-name-rule.ts`, `time-of-day.ts`.
  - **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine, nur vorwärts, an einer Stelle), `order-state-write.ts` (gemeinsamer Schreibweg: Status + genau ein Ereignis), `advance-order.ts`, `cancel-order.ts` (Storno als eigener Pfad), `cancel-right.ts`, `end-reason-rule.ts`, `amend-order.ts` (jede Änderung = neue Fassung; **neu in AP-032** trägt die neue Fassung die Notizen aus der Eingabe — bei einer Änderung mit Positionsliste müssen bestehende Notizen also **mitgeschickt** werden, sonst fallen sie weg; wechselt nur die Bestellart, werden sie kopiert), `amend-right.ts`, `record-reprint-decision.ts`.
  - **Geld am Tresen:** `begin-shift.ts`, `record-collection.ts` (kassieren + Übergang nach „übergeben"), `settle-shift.ts` (Soll vom Server, Pflicht-Kommentar bei Abweichung), `confirm-settlement.ts`, `close-business-day.ts`, `business-day-reads.ts`, `settlement-rules.ts`, `business-date.ts` (Geschäftstag einer Schicht), `closing-lock.ts`, `collection-fact.ts` (leitet „schon bezahlt?" aus der Kassenzeile ab). Gemeinsame Bausteine aller Befehle: `deps.ts` (Uhr, ID-Erzeuger, Zufall werden hereingereicht) und `sql-helpers.ts` (Tenant-Bezug im SQL, „genau eine Zeile geändert?", Doppel-Eintrag erkennen).
  - **Anmeldung (AP-026):** `pin-hash.ts` (PIN als Fingerabdruck via `scrypt`), `register-device.ts`, `sign-in.ts` (das Herz des Türstehers: Token→Restaurant, Sperre vor PIN-Prüfung, 5 Fehlversuche → 5 Minuten Sperre, Sitzung mit 24-Stunden-Deckel), `sign-out.ts`.
  - **Verwaltung (neu in AP-027):** `create-invitation.ts` (`createInvitation` — legt bei der ersten Einladung den Inhaber-Satz an, Token einmal im Klartext, Ereignis `invitation.created`; `owner_exists`, wenn schon ein Inhaber da ist), `redeem-invitation.ts` (`redeemInvitation` — löst das Token tenant-agnostisch auf und erledigt in **einer** Transaktion: `used_at` einmal setzen, Gerät `owner_phone` registrieren, Inhaber-Code setzen; keine Sitzung aus dem Link), `create-staff-user.ts` (`createStaffUser` — legt **nur** `annahme` an, Rolle serverseitig fest), `set-staff-pin.ts` (`setStaffPin` — wirkt nur auf `annahme`-Ziele), `deactivate-user.ts` (`deactivateUser` — lehnt einen Inhaber immer mit `last_owner` ab), `revoke-device.ts` (`revokeDevice`).
  - **Straßen-Vorschläge (neu in AP-034):** `street-suggestions.ts` (`findStreetSuggestions` — sucht in der gemeinsamen Straßenliste nur Straßen, deren PLZ in einer Lieferzone des aufrufenden Restaurants liegt und deren Name mit dem Getippten beginnt; läuft im `withTenant`-Kontext, die Mandantentrennung kommt aus der Zeilen-Sicherheit auf den Zonen). Der Präfix muss mindestens zwei Zeichen haben, höchstens 50 Treffer. Schlägt **nur vor**; ob geliefert wird, bleibt Sache der Zonen-Prüfung.
  - `src/index.ts` — die Sammelstelle unter `@fluvo/core`; `test/…` — die Sicherheitsnetze.
- *Stand:* `in Arbeit`, der AP-027-Teil `fertig (geprüft, verifiziert)`, der AP-034- und AP-032-Teil `fertig (geprüft)`. Offen: Zwischenschritte der Zustandsmaschine, TSE-Signatur (Q2), Fahrer-Kassensturz, echter Mail-Dienst, Inhaber-Selbst-Reset, HTTP-Route für die Artikelsuche (kommt mit der Oberfläche).
- *Regeln:* Regel 3 (alle Kanäle rufen `createOrder`, der Kern verzweigt nach Bestellart, nie nach Kanal). Regel 4 (Zustandsmaschine nur vorwärts, Server entscheidet, Übergangstabelle an einer Stelle; Ändern bewegt den Status nicht). Regel 5 (deterministischer Code statt KI; „bezahlt" aus der Kassenzeile, Rolle/Person/Restaurant aus der Sitzung). Regel 6 (jede neue Abfrage unter Tenant-Kontext, Zwei-Restaurant-Test je Befehl). Regel 7 (jede Bestellung/jeder Endschritt/jede Kassenbewegung schreibt ein Ereignis bzw. eine eigene Zeile, nie überschrieben). Regel 8 (keine Personendaten im Protokoll; PINs und Token nur als Fingerabdruck; **neu in AP-032** die Positionsnotiz — die Personendaten enthalten kann — steht nie im Protokoll, dort nur ihre Anzahl). Regel 9 (eine Speisekarte — die Artikelnummer liegt am Artikel, die Suche hat keine zweite Kopie der Wahrheit). **Neu in AP-027:** genau **ein aktiver Inhaber** je Restaurant — kein Weg, über den ein Inhaber einen zweiten anlegt oder dessen Code setzt.

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine, zentrale Beschreibung jeder Datenform (Zod). Jede Eingabe von außen wird daran geprüft; der Typ wird daraus abgeleitet — keine zweite, handgeschriebene Kopie.
- *Was drin ist (nach Themen):*
  - **Grundformen:** `tenant.ts`, `order-event.ts` (die Ereignis-Arten, Liste wächst je Scheibe — Nutzlast nur IDs und betriebliche Werte, nie Personendaten), `actor.ts` (immer reine ID), `event-dispatch.ts`, `money.ts` (`Cents`, nie negativ), `tax-rate.ts`, `allergen.ts` (14 feste), `user-role.ts` (`owner`/`annahme`), `idempotency-key.ts` (`IdempotencyKeySchema` — seit AP-029 **eine** gemeinsame Definition für alle Befehle und das Event-Log statt mehrerer Kopien), `search-normalize.ts` (**neu in AP-032** `normalizeSearchText` — die eine Such-Vereinheitlichung: Groß/klein egal, „ß"→„ss", Leerzeichen zusammengefasst und getrimmt. Liegt hier, weil Artikelsuche **und** Straßensuche/-import sie teilen; weichen zwei Stellen auch nur minimal ab, findet die Suche gespeicherte Werte nicht mehr).
  - **Karte & Bestellung:** `menu.ts` (Karte, Kategorie, Artikel **ohne** Preis, Größe **mit** Preis, Extra ohne Preis, Aufpreis je Größe; **neu in AP-032** `ItemNumberSchema` — die optionale Artikelnummer, Text bis 16 Zeichen), `menu-commands.ts`, `order-status.ts`, `order-type.ts` (Bestellart + Kanal), `order.ts`, `create-order.ts` (nach Bestellart verzweigt, Idempotenz-Schlüssel personenfrei; **neu in AP-032** `CreateOrderItem` trägt eine optionale `note` von 1–140 Zeichen je Position; das Antwort-Formular erlaubt seit AP-030 **jeden** Bestellstatus, damit eine wiederholte Meldung auch eine schon weiter fortgeschrittene Bestellung zurückgeben kann), `delivery-address.ts`, `delivery-zone.ts`, `opening-hours.ts`, `order-end-reason.ts`.
  - **Ändern & Tresen:** `advance-order.ts`, `cancel-order.ts`, `amend-order.ts`, `reprint-decision.ts`, `shift.ts`, `business-date.ts`, `record-collection.ts`, `settle-shift.ts`, `confirm-settlement.ts`, `close-business-day.ts`, `business-day-reads.ts`.
  - **Anmeldung & Verwaltung:** `register-device.ts`, `sign-in.ts`/`sign-out.ts` (Ablehnungen bewusst wenige und ununterscheidbar), `pin.ts` (4–6 Ziffern), **neu in AP-027** `invitation.ts` und `create-invitation.ts`/`redeem-invitation.ts` (die Einladungs-Formen, Zweck `owner_setup`/`owner_reset`), `mail-provider.ts` (der `MailProvider`-Port), `staff-admin.ts` (die Eingabe-Formen für Mitarbeiter/Geräte-Verwaltung). In `order-event.ts` **neu** die sieben personenfreien Ereignisarten `invitation.created`/`invitation.redeemed`, `staff.created`/`staff.deactivated`, `device.registered`/`device.revoked`.
  - **Straßenliste (neu in AP-034):** `street.ts` (`StreetRowSchema` — eine Zeile der Straßenliste: Straße, Ort, Ortsteil, PLZ, **keine** Hausnummern, keine Koordinaten; dieselbe Form dient Import, CSV-Zwischenformat und Such-Treffer. Hier liegen auch die gemeinsamen **Normalisierungs**-Funktionen, die Tippvarianten auf eine Form bringen: die straßen-eigene „str"→„straße"-Abkürzung baut auf der gemeinsamen Grund-Vereinheitlichung auf), `street-csv.ts` (`parseStreetCsv`/`streetRowsToCsv` — das neutrale CSV-Format zwischen Werkzeug und Import; eine kaputte Zeile bricht laut ab, Fehlertexte nennen nur Zeilennummer und Feldnamen, nie Werte).
  - `src/http/route-bodies.ts` — **die Anfrage-Formen der Routen**: jede eine **engere Projektion** der Kern-Eingabe, aus derselben Definition abgeleitet. Die Felder, die der Server aus Sitzung/Adresse setzt (`tenant_id`/`role`/`actor`, IDs), sind herausgenommen; danach **strikt** — ein Fremdfeld ist ein Formfehler (400, Q40).
  - `src/index.ts` — die Sammelstelle unter `@fluvo/schemas`.
- *Stand:* `in Arbeit`, der AP-027-Teil `fertig`, der AP-034- und AP-032-Teil `fertig (geprüft)`.
- *Regeln:* Regel 9 (eine Karte, Artikel ohne Preisfeld; die Artikelnummer liegt am Artikel), Regel 5 (Geld nur in Cent), Regel 8 (Akteur nur als ID; Belegtexte ohne Personenbezug; die Positionsnotiz kann Personendaten tragen und ist deshalb längenbegrenzt und löschbar), Regel 4 (Status/Gründe als feste Auswahl).

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Der einzige Weg zur Datenbank: Tabellenbeschreibungen, Migrationen, die eine Tür `withTenant` und der Schreiber fürs Ereignisprotokoll.
- *Was drin ist:*
  - `src/with-tenant.ts` — **die eine Tür**: öffnet eine Transaktion, setzt darin `SET LOCAL app.tenant_id` und lässt erst dann die Arbeit zu; am Ende verfällt die Festlegung automatisch.
  - `src/pool.ts` — die Verbindungsverwaltung, **bewusst nicht nach außen gegeben**, damit niemand an `withTenant` vorbei zur Datenbank kommt; liest die Zugangsdaten aus der Umgebung, kein Rückfall auf eine Standard-Datenbank.
  - `src/append-order-event.ts` — **der Schreiber fürs Protokoll**: prüft die Eingabe, vergibt die lückenlose `seq` je Bestellung, erkennt Doppel am Idempotenz-Schlüssel.
  - `src/auth-resolvers.ts` — **die winzige Durchreiche „Token → Restaurant"** (`resolveDeviceByToken`, `findSessionByToken`, `resolveSession`, seit AP-027 auch die Einladung): bildet aus dem Klartext-Token den Fingerabdruck und sucht die eine Zeile über den **Lookup-Modus** der Zeilen-Sicherheit (nur Lesen, nie Schreiben, ohne erhöhte Rechte); alles Weitere liest regulär durch `withTenant`. Hier liegt `hashAuthToken`.
  - `src/schema/` — die Tabellenbeschreibungen: `tenants`, `order_events`, `event_dispatch`; die vier Karten-Tabellen; die vier Bestell-Tabellen (`orders` als veränderlicher Ist-Zustand-Kopf, `order_items` je Fassung, `order_customer_details` als getrennte Personendaten, `order_counters`; **neu in AP-032** `order_item_notes` als getrennte, löschbare Positionsnotizen); die vier Liefer-Stammdaten-Tabellen (nur lesbar); die zwei Extra-Tabellen (nur lesbar); `business_day_closings`; `order_revisions` (append-only Fassungs-Stand); die vier Tresen-/Kassen-Tabellen (`staff_shifts`, `order_collections`, `cash_settlements`, `cash_settlement_confirmations` — append-only); die vier Anmelde-Tabellen (`users`, `devices`, `auth_sessions`, `auth_attempts`); `invitations` (AP-027); **neu in AP-034** `streets`.
    - `streets` — die **gemeinsame Straßenliste** aus OpenStreetMap (ADR 0029): Straße, Ort, Ortsteil, PLZ, Herkunft und Stand je Zeile — **ohne `tenant_id`**, die zweite begründete Ausnahme von Regel 6 nach `tenants`, weil die Daten öffentlich, personenfrei und für alle Restaurants gleich sind. Daneben vorberechnete Suchspalten (die Normalisierungen aus `@fluvo/schemas`, weil die Datenbank NFC und die deutsche Kleinschreibung nicht so abbilden kann wie die Suche), ein Präfix-Index je PLZ und ein Unique-Index als Dubletten-Anker. Zeilen-Sicherheit bleibt an (`FORCE`): `fluvo_app` darf **nur lesen**, geschrieben wird allein beim Import durch die Migrator-Rolle; es gibt bewusst keine UPDATE-/DELETE-Policy.
    - `order_item_notes` — die **Positionsnotizen** (neu in AP-032, Datenklasse a nach ADR 0016): je Fassung und Position höchstens eine kurze Notiz (1–140 Zeichen, von der Datenbank selbst geprüft). Bewusst **getrennt** von den sonst nur anfügbaren Positionen, damit sie als ganze Zeile gelöscht werden kann, während der Beleg bleibt. Ein zusammengesetzter Fremdschlüssel bindet sie an die konkrete Position derselben Fassung (keine Notiz ohne Position) und über `tenant_id` zugleich an die Mandanten-Wand. `fluvo_app` darf nur lesen und anfügen (SELECT/INSERT), nie ändern oder löschen; endgültiges Löschen läuft wie bei `order_customer_details` über den Betreiber-Pfad.
    - `invitations` — die **Einladungen**: Token nur als Fingerabdruck (**global eindeutig**, damit es sein Restaurant ableiten kann), Zweck (`owner_setup`/`owner_reset`), Person, Ablauf, `used_at` (von leer auf Zeitstempel, nie zurück — einmalig). `fluvo_app` darf lesen, anfügen und nur `used_at` ändern, nie löschen. Die Policy kennt denselben **Lookup-Modus** wie `devices`/`auth_sessions`.
    - `users` hat **neu in AP-027** einen **teilweisen eindeutigen Index** `(tenant_id) WHERE role='owner' AND active` — er sichert „genau ein aktiver Inhaber je Restaurant".
  - `migrations/0000…0013` — die Bauschritte. Jede legt ihre Tabellen an **und** setzt in derselben Datei Zeilen-Sicherheit, Policy und spaltengenaue Rechte von Hand (nirgends DELETE). `0009_tiresome_wildside` legt `invitations` an und zieht den teilweisen Inhaber-Unique auf `users`. `0010_harden_token_lookup` (AP-029) schärft die Policy für `devices`/`auth_sessions`/`invitations`: Der Lookup per Token-Fingerabdruck greift **nur** ohne Restaurant-Kontext; ist ein Restaurant gesetzt, gilt immer die Mandanten-Bedingung. Vorher konnte ein zusätzlich gesetzter Fingerabdruck innerhalb von `withTenant` die Trennung für eine Zeile aufheben. **Neu in AP-034: `0011_streets`** legt die Straßenliste an und setzt in derselben Datei ihre Sonder-Policy (lesen für alle, schreiben nur für den Importer, kein UPDATE/DELETE). **Neu in AP-032: `0012_menu_item_number`** fügt den Artikeln die Spalte `item_number` hinzu und einen teilweisen eindeutigen Index je Restaurant auf die **kleingeschriebene** Nummer („23A" = „23a"); **`0013_order_item_notes`** legt `order_item_notes` an und setzt in derselben Datei Zeilen-Sicherheit, Policy, die beiden Fremdschlüssel und die genauen Rechte (nur SELECT/INSERT).
  - `src/maintenance/` — **neu in AP-034**: der **Wartungs-Eingang** `@fluvo/db/maintenance`, getrennt vom Betrieb. `import-streets.ts` (`importStreets` — liest das CSV-Zwischenformat, prüft jede Zeile, fügt sie stapelweise an; ein erneuter Lauf erzeugt dank Dubletten-Anker keine Doppel, eine kaputte Zeile bricht den ganzen Lauf laut ab). Läuft bewusst **nicht** über `withTenant`, sondern als Migrator — denn nur die darf in `streets` schreiben. Eine eigene Sperrregel (`no-maintenance-in-runtime`) verbietet, dass Laufzeitcode diesen Eingang überhaupt importiert; bewiesen über `no-maintenance-in-runtime.test.ts`.
  - `test/helpers/…` — Migrations-Einspieler, Seed-Helfer und das Zurücksetzen der lokalen Test-Datenbank (`resetDatabase()`, erfundene Daten). Seit AP-029 **nach außen gegeben als `@fluvo/db/testing`**, sodass Tests und die eine Vorführung (`apps/api/demo/demo.ts`) sie über den Paketnamen laden statt über relative Pfade; Produktionscode darf sie nicht importieren (eigene depcruise-Regel).
  - `src/index.ts` — gibt nach außen **nur** `withTenant`, den Schreiber, die Fehler-Hilfe `pgError`, den `sql`-Baustein, die Token-Resolver und `hashAuthToken` frei.
  - `drizzle.config.ts` — Einstellungen für drizzle-kit (arbeitet als Eigentümer-Rolle, nie als Laufzeitrolle).
- *Stand:* `in Arbeit`, der AP-027-Teil `fertig (geprüft, verifiziert)`, der AP-034- und AP-032-Teil `fertig (geprüft)`. Offen: Pflege der Stammdaten, TSE-Daten, Fahrer-Kassensturz, Löschfristen für Sitzungen/Fehlversuche/Einladungen und jetzt auch für Positionsnotizen (Q10 — die Privacy-Scheibe muss `order_item_notes` mit aufnehmen), fester Fremdschlüssel `staff_shifts → users/devices` (eigene Migration später), die regelmäßige Aktualisierung der Straßenliste (AP-035).
- *Regeln:* Regel 6 (`withTenant` **und** Zeilen-Sicherheit, auch auf `invitations`; der Lookup-Modus ist die eine, eng umrissene Leseausnahme; `streets` ist die zweite dokumentierte Ausnahme ohne `tenant_id` — öffentliche, personenfreie Daten, die Trennung leistet dort der Join auf die Zonen, ADR 0029), Regel 7 (Belegdaten nur anfügen; `used_at` nur einmal vorwärts; die Laufzeitrolle hat nirgends DELETE — `order_item_notes` trennt die löschbare Notiz bewusst vom unveränderlichen Beleg, gelöscht wird nur über den Betreiber-Pfad), Regel 8 (PINs und Token nur als Fingerabdruck; keine Personendaten in `streets`; die Positionsnotiz getrennt und nie im Protokoll), Regel 10 (Datenbank-Treiber bleibt im DB-Paket eingesperrt; die Straßen-Datenquelle liegt hinter dem neutralen CSV-Format).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen `voice`, `printing`, `fiscal`, `kitchen` … Noch gibt es **kein einziges** Modul.
- *Was drin ist:* `README.md` (die Grenzregel), `__fixtures__/alpha…delta` (absichtlich richtige und falsche Beispiele), `test/module-boundary.test.ts`.
- *Stand:* `Platzhalter` (AP-014), die Grenzprüfung selbst ist `fertig`.
- *Regeln:* Regel 2 (Modulgrenze) — hier bewiesen.

---

## 4. Die Werkzeuge drumherum

**Die lokale Datenbank (`docker-compose.yml`, `docker/postgres/init/`).** Ein PostgreSQL mit PostGIS läuft in Docker (das Liefergebiet wird über PLZ/Ortsteil bestimmt, **nicht** über Geometrie — PostGIS ist vorbereitet, nicht in Gebrauch). Das Einrichtungs-Skript legt zwei Rollen an: **`fluvo_migrator`** (der Bauleiter, dem die Tabellen gehören; kein Superuser) und **`fluvo_app`** (das Personal im Betrieb; besitzt nichts, kann die Zeilen-Sicherheit **nicht** umgehen).

**Weitere Werkzeuge:** die Modulgrenzen-Prüfung (`pnpm depcruise`, verbietet u. a. den rohen DB-Treiber außerhalb von `packages/db`, sichert die Richtung core→db und hält Test-Helfer aus dem Produktionscode), die Typprüfung (`pnpm typecheck`, strengste Stufe), **neu in AP-029** die Textprüfung `pnpm lint` (typescript-eslint; findet z. B. ein vergessenes `await`, verbietet `any`), die Tests (`pnpm test` schnell, `pnpm test:db` gegen die echte Datenbank als `fluvo_app`), die Formatierung (`pnpm format`) — und, **neu in AP-029**, `pnpm check`, das alle diese Prüfungen in einem Rutsch laufen lässt. Dieselben Prüfungen laufen seit AP-029 auch bei **GitHub** automatisch (`.github/workflows/ci.yml`) bei jedem Pull Request und jedem Push auf `main`, gegen ein echtes PostgreSQL mit denselben Rollen wie lokal (RLS lässt sich nicht nachstellen); `.nvmrc` legt die Node-Version fest. Der Werkzeugkasten an der Wurzel (pnpm, `pnpm db:up`; Zugangsdaten nur lokal, im Repo nur `.env.example` mit Namen). Die Werkzeuge unter `tools/` gehören zum Arbeitssystem, nicht zum Produkt.

**Neu in AP-034 — das Aufbereitungswerkzeug `tools/osm-streets`.** Es holt für eine Liste von PLZ die Straßen von OpenStreetMap (über die öffentliche Overpass-Schnittstelle) und schreibt sie als CSV, die der Import einliest. Gesendet wird nur die PLZ, nie eine Kundenadresse. Weil die öffentlichen OSM-Server langsam und oft überlastet sind, wiederholt es bei Fehlern mit wachsender Wartezeit und wechselt dabei den Server; die eingelesene Antwort ist auf 64 MiB je PLZ begrenzt, damit eine riesige Antwort nicht den Speicher sprengt. Es läuft selten, getrennt vom Betrieb, und die erzeugte CSV kommt **nicht** ins Repo (Größe, Lizenz).

### Die tragenden Ideen (knapp)

- **Mandantentrennung doppelt (Regel 6):** Jede Zeile gehört genau einem Restaurant (`tenant_id`). Erste Wand: die Tür `withTenant` legt je Vorgang das Restaurant fest. Zweite Wand: die Zeilen-Sicherheit in der Datenbank selbst (mit `FORCE` auch für den Eigentümer), die nur passende Zeilen zeigt — ohne festgelegtes Restaurant schlägt die Abfrage **laut** fehl. Ein Programmierfehler allein reicht nie, um Restaurant A die Daten von B zu zeigen.
- **Event-Log unveränderlich (Regel 7):** `order_events` ist Bestellbuch und GoBD-Nachweis zugleich; `fluvo_app` darf nur lesen und anfügen, nie ändern/löschen. Der Verteil-Zustand steht getrennt in `event_dispatch`.
- **Veränderlicher Kopf neben unveränderlichem Protokoll (ADR 0021/0022):** `orders` darf nur ganz bestimmte Spalten ändern (Status, Projektions-Spalten der gültigen Fassung); die echten Beleg-Spalten bleiben fest. Die Wahrheit steht im Protokoll und in den append-only Fassungen `order_revisions`. Die Übergangsregeln liegen im Kern, nicht in der Datenbank (kein Trigger, Regel 9).
- **Ändern = neue Fassung, nicht überschreiben (Regel 7):** `amendOrder` legt die Positionen der neuen Fassung zusätzlich an und schreibt eine neue Zeile in `order_revisions`; alte Fassungen bleiben. Der Server rechnet Gebühr/Zone/Mindestwert neu. Der Mindestwert ist beim Ändern nur eine **Warnung**.
- **Kassenbuch mit Kugelschreiber (Regel 7, AP-024):** Jede Kassenbewegung ist eine eigene Zeile, nie überschrieben; die Bestätigung des Inhabers ist eine eigene Zeile; das Soll rechnet immer frisch der Server. Weicht der gezählte Bargeld-Betrag vom Soll ab, ist ein Kommentar Pflicht. Die **TSE-Signatur** fehlt noch (Q2). Gegen das Wettrennen Storno ↔ Tagesabschluss nehmen beide dieselbe kurzzeitige Sperre je Restaurant und Tag.
- **Zustandsmaschine (Regel 4):** nur vorwärts; der Server entscheidet; ein Doppelklick ist wirkungslos; ein unmöglicher Schritt wird sauber abgelehnt, nie stillschweigend geschluckt. Jeder Grund kommt als fester **Code** ins Protokoll, Freitext nur bei „Sonstiges" und getrennt bei den Personendaten.
- **Idempotenz & lückenlose Nummer:** jedes Ereignis bekommt eine lückenlose `seq`; ein Idempotenz-Schlüssel macht eine doppelt gemeldete Aktion wirkungslos („erster gewinnt" bei `createOrder`). Kommt dieselbe Bestellung noch einmal, gibt der Kern die vorhandene mit ihrem **aktuellen** Status zurück — gleich, wie weit sie schon ist (auch geliefert, übergeben, beendet oder storniert); eine zweite Bestellung entsteht nie, ein neues Ereignis auch nicht (AP-030). Die Bestellnummer zählt je Restaurant hoch.
- **Geschäftstag:** bis zur Tagesgrenze (Standard 04:00 Ortszeit) zählt eine Bestellung noch zum Vortag; die Schicht zählt zum Geschäftstag ihres Beginns.
- **Zonen & Extras:** die Zone kommt über die PLZ-/Ortsteil-Liste („genauer gewinnt", bei zwei gleich genauen „mehrdeutig" → Ablehnung, nie geraten). Der Extra-Aufpreis hängt an der Kombination Extra × Größe und wird im Beleg eingefroren; fehlt er, kommt `price_missing` statt still 0 €.
- **Anmeldung (AP-026):** PINs und Token nur als Fingerabdruck; `scrypt` für PINs (kurz, deshalb langsam gehasht), ein schneller Hash für Token (256-Bit-Zufall, nicht ratbar). Der Lookup-Modus ist die eine Leseausnahme in der Mandanten-Wand, mit der ein Token sein Restaurant erst ableiten kann.
- **Einladung (AP-027):** Der Einladungs-Token ist ein 256-Bit-Zufall, nur als Fingerabdruck gespeichert, global eindeutig, 7 Tage gültig, einmal einlösbar; eine neue Einladung für eine Person macht die alte sofort ungültig („jüngste gilt"). Das Einlösen läuft als **POST mit Token im Körper**, nie als Adresse — so steht das Geheimnis nie in einer URL oder einem Log. Unbekanntes, abgelaufenes oder benutztes Token → eine generische Ablehnung, keine Existenz-Auskunft. Der Betreiber-Schlüssel ist gehärtet (zeitkonstant verglichen) und öffnet nur noch `POST /invitations`.
- **Straßenliste als reiner Tipp-Helfer (AP-034, ADR 0029):** Eine **einzige** Liste öffentlicher Straßen für alle Restaurants, ohne Personenbezug, deshalb ohne `tenant_id` — keine vervielfachte Kopie je Restaurant. Beim Suchen sieht ein Restaurant trotzdem nur Straßen aus **seinen** Liefer-PLZ, weil die Suche im `withTenant`-Kontext gegen die Zonen des Restaurants (mit deren Zeilen-Sicherheit) abgleicht. Import und Suche benutzen **dieselbe** Normalisierung an einer Stelle — weichen sie ab, findet die Suche gespeicherte Straßen nicht mehr. Die Liste entscheidet **nie** übers Liefergebiet (FA-17); das bleibt die Zonen-Prüfung.

---

## 5. Die Vorführung

Es gibt **eine** Vorführung (`pnpm demo`, Skript `apps/api/demo/demo.ts`). Sie ersetzt die früheren Einzel-Demos je Bauschritt und zeigt stattdessen den **ganzen heutigen Ablauf am Stück** — so, wie es im Betrieb nacheinander passiert. **Voraussetzung:** Docker läuft, die Datenbank ist gestartet (`pnpm db:up`) und die `.env` ist angelegt. Alles arbeitet nur mit erfundenen Daten, prüft jeden Schritt selbst (Abbruch, sobald etwas nicht stimmt) und zeigt nur gekürzte IDs — nie einen PIN, einen Link oder ein vollständiges Token.

> Das Skript **setzt die lokale Test-Datenbank zu Beginn zurück** und baut sie frisch auf; deshalb nicht gleichzeitig mit `pnpm test:db` laufen lassen. Dank des Rücksetzens kannst du die Vorführung beliebig oft hintereinander starten.

In 18 Schritten läuft der Weg vom leeren Restaurant bis zur stornierten Bestellung — die letzten beiden Schritte zeigen die Straßenvorschläge (AP-034) und die Artikelnummer samt Positionsnotiz (AP-032):

1. Der Betreiber stellt die Inhaber-Einladung aus (nur mit dem Betreiber-Schlüssel) und bekommt einen Link.
2. Der Inhaber löst den Link ein: sein Handy wird als Gerät registriert, sein Code gesetzt — angemeldet wird er dabei bewusst noch nicht.
3. Derselbe Link ein zweites Mal und eine abgelaufene Einladung werden abgelehnt — ohne zu verraten, ob der Link je existiert hat.
4. Der Inhaber meldet sich am Handy an (Person + Code am registrierten Gerät).
5. Er legt einen Mitarbeiter mit PIN an — nur der Inhaber darf das, und immer als Annahme-Person (eine Rolle im Körper wird abgelehnt).
6. Er registriert das Annahme-Tablet (Token nur einmal sichtbar).
7. Ohne Anmeldung an eine Bestellroute zu kommen scheitert (401).
8. Ein falscher PIN sperrt die Person nach fünf Fehlversuchen für fünf Minuten; die Sperre läuft per Zeitsprung ab.
9. Der Mitarbeiter meldet sich am Tablet an, eine Schicht wird eröffnet; Personen verwalten darf er nicht.
10. Er legt eine Abholbestellung an; der Server stempelt den Akteur aus der Sitzung in jedes Ereignis.
11. Er kassiert bar (die Bestellung ist damit übergeben); ein Storno aus dem Endzustand bleibt dem Mitarbeiter verwehrt.
12. Ein Zugriff der Sitzung von Restaurant A auf eine Bestellung von Restaurant B endet mit 404 — als gäbe es sie nicht.
13. Der Inhaber meldet sich am Tablet an (die Sitzung des Mitarbeiters endet) und storniert.
14. Der Inhaber widerruft das Tablet: die laufende Sitzung dort endet sofort, eine neue Anmeldung scheitert.
15. Der Inhaber kann sich nicht selbst aussperren (`last_owner`), und es gibt keinen zweiten Inhaber (`owner_exists`).
16. Nach dem Abmelden ist das Cookie wertlos — auch wenn es jemand kopiert hat.
17. **Straßenvorschläge (neu in AP-034):** Zwei Beispiel-Restaurants mit je einer Liefer-PLZ, eine kleine Straßenliste wird eingelesen; getippt „Haupt" zeigt zwei gleichnamige Straßen getrennt nach Ort, eine Straße außerhalb des Liefergebiets erscheint nicht, das zweite Restaurant sieht die Straßen des ersten nicht, und ein zweiter Import legt nichts doppelt an.
18. **Artikelnummer, Artikelsuche und Positionsnotiz (neu in AP-032):** Zwei Beispiel-Restaurants legen Artikel mit Nummern an (dieselbe Nummer in beiden Restaurants ist erlaubt, ein zweites „23A" in demselben wird als `item_number_taken` abgelehnt — „23A" = „23a"); getippt „23" zeigt die Nummern-Treffer zuerst, „sala" findet beide Salami-Pizzen am Wortanfang, „weiss" findet „Weißwein" (ß = ss), und das zweite Restaurant sieht nur seine eigenen Artikel; dann wird eine Abholbestellung mit einer Positionsnotiz angelegt — die Notiz steht an der Position, bleibt auch nach einer Änderung (neue Fassung) erhalten, und das Ereignis-Protokoll trägt nur die Anzahl, nie den Text.

---

## 6. Die Sicherheitsnetze

Die Testzahlen stammen **laut AP-032** und wurden für diese Übersicht **nicht selbst** laufen gelassen (die Datenbank war nicht gestartet). Laut AP-032 (Abschlusslauf 2026-10-16): **620 schnelle Tests** (ohne Datenbank) und **885 Datenbank-Tests** grün, `pnpm audit --prod` 0. Die Datenbank wird über die vierzehn Migrationen `0000`–`0013` aufgebaut. `app.ts` bleibt der bewusst ungetestete 500er-Pfad des Fehlerhandlers (gehört zur noch fehlenden Fehler-Sichtbarkeit).

**Neu in AP-032 — die Netze um Artikelnummer, Suche und Positionsnotiz:**

- **Artikelnummer eindeutig je Restaurant:** ein Zwei-Restaurant-Test beweist, dass dieselbe Nummer in zwei Restaurants erlaubt, aber im selben Restaurant (auch in anderer Groß/klein-Schreibung) abgelehnt wird (`item_number_taken`). Ein Strukturtest sichert den teilweisen Unique-Index auf die kleingeschriebene Nummer.
- **Suche findet richtig und nur die eigene Karte:** Nummern-Präfix zuerst, dann Namen am Wortanfang, ß/ss und Groß/klein egal; archivierte Artikel fallen raus; ein Zwei-Restaurant-Test beweist, dass die Suche nie Artikel eines anderen Restaurants zeigt.
- **Positionsnotiz getrennt und ohne Text im Protokoll:** ein DB-Test beweist, dass die Notiz in `order_item_notes` steht, das Ereignis aber nur die Anzahl `positions_with_note` trägt; das Schema lehnt leere und zu lange (141) Notizen ab; ein Fassungs-Test zeigt, dass die Notiz nach einer Änderung erhalten bleibt bzw. mitgeschickt werden muss.
- **Fremdschlüssel und Rechte:** ein Test beweist, dass keine Notiz ohne die zugehörige Position derselben Fassung entstehen kann; die Rechte-Matrix schreibt fest, dass `fluvo_app` auf `order_item_notes` nur SELECT/INSERT darf; der Katalog-Test führt die Tabelle mit RLS/`FORCE`; dazu ein Zwei-Restaurant-Test für die Trennung.

**Neu in AP-034 — die Netze um die Straßenliste:**

- **Straße nur aus dem eigenen Liefergebiet:** ein Zwei-Restaurant-Test über dieselbe Verbindung beweist, dass Restaurant A keine Straße sieht, die nur in den Zonen von B liegt — obwohl `streets` keine `tenant_id` hat (die Trennung leistet der Join auf die Zonen).
- **Tippvarianten:** „str" ↔ „straße", „ss" ↔ „ß", groß/klein werden gefunden; gleichnamige Straßen erscheinen getrennt mit Ort und PLZ; ein zu kurzer Präfix und ein Restaurant ohne Zonen liefern leer.
- **Import ist wiederholbar:** ein zweiter Lauf legt dank Dubletten-Anker nichts doppelt an; eine kaputte CSV-Zeile bricht laut ab, statt einen halben Bestand zu hinterlassen (auch der Rollback-Pfad ist geprüft).
- **Katalog und Rechte:** `streets` steht als dokumentierte Ausnahme im RLS-Katalog-Test; die Rechte-Matrix schreibt fest, dass `fluvo_app` nur lesen darf. Ein Strukturtest sichert, dass keine Personendaten-Spalte hinzukommt.
- **Sperrregel:** `no-maintenance-in-runtime.test.ts` beweist, dass Laufzeitcode den Wartungs-Eingang `@fluvo/db/maintenance` nicht importieren kann. Das Werkzeug `tools/osm-streets` hat eigene Tests (Overpass-Antwort, `remark`-Erkennung, Antwortgrößen-Grenze, CSV).

**Neu in AP-029 — zwei zusammenfassende Netze:**

- **Katalog-Test** (`rls-catalogue.db.test.ts`): geht **jede** Tabelle durch und beweist automatisch, dass sie Zeilen-Sicherheit mit `FORCE`, eine `tenant_id`-Bedingung in der Policy und keinen Löschrecht-Durchgriff hat — so kann keine künftige Tabelle die Mandantentrennung vergessen. Dazu eine **Rechte-Matrix** (`grants-matrix.db.test.ts`), die für `fluvo_app` je Tabelle genau die erlaubten Rechte festschreibt (append-only bleibt append-only). Beide ersetzen viele verstreute Einzeltests.
- **Token-Lookup-Netz** (`token-lookup-tenant-guard.db.test.ts`): beweist, dass der Lookup per Fingerabdruck bei gesetztem Restaurant **keine** fremde Zeile mehr zeigt (die mit Migration 0010 geschlossene Lücke).

**Aus AP-027 weiter bestehend — die Netze um Einladung und Verwaltung:**

- **Einmal-Link:** ein zweites Einlösen und ein abgelaufenes Token werden abgelehnt — **ohne** Existenz-Auskunft; nebenläufiges Doppel-Einlösen lässt genau einen gewinnen (Fault-Injection/Rollback geprüft).
- **Token nur als Fingerabdruck:** nie im Klartext gespeichert, nie geloggt, nie in einer Antwort außer der einmaligen Rückgabe bei der Erstellung.
- **Genau ein Inhaber:** `createStaffUser` legt nur `annahme` an, `setStaffPin` wirkt nur auf `annahme`, ein Inhaber lässt sich nicht per Route deaktivieren (`last_owner`), eine zweite Erst-Einladung bei vorhandenem Inhaber → `owner_exists`.
- **Rollen-Gate und Q40:** `annahme` auf einer Inhaber-Route → 403; ein im Körper mitgeschicktes `role`/`actor`/`tenant_id` → 400, schreibt nichts.
- **Zwei-Restaurant-Trennung je Route und je neuem Befehl**, auch für den Betreiber-Pfad; der Lookup-Modus liest nur die eine Zeile und schreibt nie.
- **Sofort ungültig:** nach `revokeDevice`/`deactivateUser` ist die Sitzung bzw. die Anmeldung sofort wertlos; doppeltes Widerrufen/Deaktivieren → „geändert: nein".

Die Netze bis AP-026 bleiben bestehen: Rolle kommt vom Server (Q40 je Route), keine Tür ohne Ausweis (401), PIN-Sperre je Gerät und je Person, PIN-Fingerabdruck mit zufälligem Salz, sowie die Kassen- und Tagesabschluss-Netze aus AP-024 (append-only, Soll vom Server, Nebenläufigkeit).

**Zusätzlich laut AP-027:** Typprüfung und Modulgrenzen-Prüfung grün, Prettier sauber, `drizzle-kit check` ohne Drift, `pnpm audit --prod` 0, keine Geheimnisse im Diff; **drei Prüfrunden**, zuletzt **0 Blocker / 0 Sollte**. In Runde 1 fanden drei Reviewer unabhängig die Impersonationslücke (ein Inhaber konnte einen zweiten Inhaber anlegen/dessen Code setzen) — daraufhin Sirats Entscheidung „genau ein Inhaber je Restaurant" (ADR 0026 N1). Vor dem Commit am 2026-10-14 wurde zusätzlich eine Zeitbombe in einem Test-Helfer behoben (eine fest datierte Sitzung lief nach 24 h ab; Standard ist jetzt die echte Uhr).

**Von Sirat zur Akzeptanz benannte Abweichungen:** (a) **kein Rate-Limit** auf `POST /invitations/redeem` und `POST /auth/login` über die PIN-Sperre hinaus (Q52; Schutz heute: der einmalige, ablaufende 256-Bit-Token und die PIN-Sperre); (b) **keine Fehler-Sichtbarkeit** (Sentry, Q52); (c) **kein echter Mail-Dienst** (nur der Null-Adapter); ein echter Dienst wäre ein neuer Unterauftragsverarbeiter (AVV, Rückfrage, Rechtsfrage „Token-in-Transit"). Weiter offen und bewusst nicht Teil dieser Scheiben: die **TSE-Signatur** (Q2), der **Fahrer-Kassensturz**, jede **Oberfläche**, der **Inhaber-Selbst-Reset** ohne Betreiber, die **Löschfristen** für Sitzungen/Fehlversuche/Einladungen (Q10) und die DSGVO-Information des Inhabers, wenn der Betreiber den Account anlegt (Anwalt). Dazu die Fragen an die Steuerberaterin (Steuersatz von Liefergebühr/Aufpreis S1, brutto/netto, lückenlose Bestellnummer Q2).

---

## 7. Was als Nächstes dazukommt

Mit AP-027 hat auch der Inhaber einen regulären Zugang; der Betreiber-Schlüssel ist fast abgelöst. Was danach ansteht, legt Jarvis mit Sirat fest; aus Roadmap und offenen Punkten zeichnen sich ab: die **Oberfläche** (die Mitarbeiter-PWA, die diese Routen endlich sichtbar bedient), die **Härtung vor dem Internet-Deployment** (Rate-Limit, Fehler-Sichtbarkeit, ggf. ein echter Mail-Dienst — Q52), die **Zwischenschritte** der Zustandsmaschine (in die Küche, fertig, unterwegs), die **TSE/Zahlart-Scheibe** (fiskalische Signatur, eine echte Zahlart samt gehosteter Zahlseite — wartet auf die Steuerberaterin, Q2), die **Pflege der Stammdaten** (Zonen, Öffnungszeiten, Extras, eigene Gründe je Restaurant), die **Vorbestellung**, die **Handannahme außerhalb jeder Zone** und der **Fahrer-Kassensturz**. Mit AP-034 steht die Straßenliste im Server; was noch dazugehört: das **Adressfeld in der Oberfläche**, das die Vorschläge beim Tippen zeigt (samt Quellenhinweis „© OpenStreetMap-Mitwirkende"), die **regelmäßige Aktualisierung** der Liste (AP-035 — veraltete Straßen entfernen, Stand je Zeile, Streaming-Import für ganz Deutschland) und die **Klärung der Lizenzfrage** Q57 (ob die ODbL-Weitergabepflicht greift, wenn Restaurant-Personal die Vorschläge sieht — vor der Website-Scheibe mit dem Anwalt). Mit AP-032 kann die Karte Artikelnummern führen und die Annahme per Nummer/Name suchen sowie Positionsnotizen aufnehmen; was noch dazugehört: die **HTTP-Route** für die Suche und das Eingabefeld dafür (beides mit der Annahme-Oberfläche), das **Umnummerieren** eines Artikels (bisher nur beim Anlegen), die Anzeige der Notiz **auf dem Bon** (Druck-AP) und die **Privacy-Scheibe**, die `order_item_notes` in die Löschung über alle Fassungen aufnehmen muss (Q10). Dazu die kleinen, vorgemerkten Reste (fester Fremdschlüssel `staff_shifts → users/devices`, Löschfristen Q10, der Inhaberwechsel als protokollierter Betreiber-Vorgang) und die Tests, die AP-029 bewusst nicht zusammengelegt hat (tabellengetriebene Zwei-Restaurant-Tests, ein API-Helfer). Wie immer: testgetrieben, mit Zwei-Restaurant-Test je neuer Tabelle, und Code nur auf Sirats Ansage.

---

## 8. Glossar

- **Akteur (Actor)** — wer ein Ereignis ausgelöst hat, immer als reine ID (`user:…`, `device:…`, `voice`, `system`), nie als Name.
- **Anmeldung (signIn/signOut)** — eine Person meldet sich am registrierten Gerät mit Person + PIN an und bekommt eine Sitzung als Cookie; `signOut` beendet sie.
- **Append-only** — nur Anfügen erlaubt: schreiben ja, ändern oder löschen nein.
- **Artikelnummer (item_number)** — die optionale Kennung eines Speisekarten-Artikels als Text (z. B. „23a", „P12"), eindeutig je Restaurant ohne Groß/klein; der Kunde nennt sie am Telefon.
- **Artikelsuche (findMenuItemSuggestions)** — die Suche der Annahme über Nummer oder Name in einem Feld: Nummern-Treffer zuerst, dann Namen am Wortanfang; sie schlägt nur vor und wählt nie selbst aus.
- **Aufpreis je Größe** — der Betrag in Cent, den ein Extra an einer bestimmten Größe kostet; erst die Kombination Extra × Größe hat einen Preis.
- **Betreiber-Schlüssel** — der geheime Schlüssel aus der Umgebung, der heute nur noch die erste Einladung und den Inhaber-Reset absichert (`POST /invitations`).
- **Cents** — Geld in fluvo immer als Ganzzahl in Cent, nie als Komma-Zahl.
- **CI (GitHub, ci.yml)** — ein Dienst bei GitHub, der bei jedem Pull Request und jedem Push auf `main` automatisch alle Prüfungen (`pnpm check`) gegen eine frische Test-Datenbank laufen lässt, bevor Code in `main` landet.
- **`@fluvo/db/testing`** — der offizielle Eingang zu den Test-Helfern (Datenbank zurücksetzen, Seed); Tests und Vorführung laden ihn über den Namen, Produktionscode darf ihn nicht benutzen.
- **Cookie (HttpOnly)** — ein Wert, den der Browser automatisch mitschickt; fluvo legt dort das Sitzungs-Token ab. Fremder Seiten-Code kann es nicht auslesen.
- **CORS** — die Regel, von welcher fremden Web-Herkunft ein Browser zugreifen darf; bei fluvo eng, Standard leer.
- **createOrder** — der eine Kern-Befehl, über den jede Bestellung angelegt wird, egal über welchen Kanal (Regel 3).
- **Einfrieren** — beim Anlegen werden Text, Preis und Steuersatz an die Position geschrieben; eine spätere Kartenänderung ändert den Beleg nicht mehr.
- **Einladung (invitations, createInvitation/redeemInvitation)** — der einmalige, 7 Tage gültige Link, mit dem der Inhaber sein Handy registriert und seinen Code setzt; Token nur als Fingerabdruck, einmal einlösbar, keine Sitzung aus dem Link. Zweck `owner_setup` (erste Einrichtung) oder `owner_reset` (Geräteverlust).
- **Ereignis / Event-Log (order_events)** — das Bestellbuch, in das jedes Ereignis als neue Zeile geschrieben und nie verändert wird; zugleich der GoBD-Nachweis.
- **Extra (menu_option)** — ein Zusatz zu einem Gericht; trägt selbst keinen Preis, der Aufpreis hängt an Extra × Größe.
- **Fassung (revision, order_revisions)** — der Stand einer Bestellung ab 1; jede Änderung schreibt eine neue Fassung statt die alte zu überschreiben (GoBD).
- **Fingerabdruck (Hash)** — eine Einwegzahl aus einem Geheimnis (PIN, Token): man kann prüfen, ob etwas passt, aber das Original nicht zurückrechnen. fluvo speichert PINs und Token nur so.
- **fluvo_app / fluvo_migrator** — die Laufzeitrolle (besitzt nichts, kann die Zeilen-Sicherheit nicht umgehen) und der Bauleiter (dem die Tabellen gehören).
- **Geschäftstag / Tagesgrenze** — der Tag, zu dem eine Bestellung zählt; bis zur Tagesgrenze (Standard 04:00 Ortszeit) noch zum Vortag.
- **GoBD** — gesetzliche Vorgaben, wie geschäftliche Aufzeichnungen lückenlos und unveränderbar aufbewahrt werden müssen.
- **Grund (reason_code)** — der feste Code, warum eine Bestellung beendet/storniert wird; steht im Protokoll, nie Freitext.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt ausgelöste Aktion erkannt und wirkungslos gemacht wird; bei der Bestellung gilt „erster gewinnt", und eine Wiederholung bekommt die vorhandene Bestellung mit ihrem aktuellen Status zurück (AP-030).
- **Kassierung (order_collections, recordCollection)** — das Einlösen am Tresen als eigene, unveränderliche Zeile; schiebt die Bestellung auf „übergeben".
- **Lint (pnpm lint)** — eine Prüfung, die den Programmtext auf gefährliche Muster abklopft (z. B. ein vergessenes `await`, das Fehler verschluckt) und sie als Fehler meldet, ohne den Code auszuführen.
- **Lookup-Modus** — die eng umrissene Leseausnahme in der Mandanten-Wand, mit der ein Token sein Restaurant erst ableiten kann: genau die eine Zeile mit diesem Fingerabdruck ist kurz lesbar, nie schreibbar — seit Migration 0010 nur noch, wenn kein Restaurant gesetzt ist.
- **MailProvider / Null-Adapter** — die Steckdose für den Versand; der Pilot-Adapter verschickt nicht, sondern gibt den Link nur zurück. Ein echter Dienst später ist ein reiner Adaptertausch (Regel 10).
- **Mandantentrennung doppelt (Regel 6)** — `withTenant` **und** die Zeilen-Sicherheit in der Datenbank; ein Programmierfehler allein reicht nie, um fremde Daten zu zeigen.
- **Migration** — ein nummerierter Bauschritt an der Datenbankstruktur; einmal eingecheckt nie mehr geändert.
- **Normalisierung (Straßen)** — baut auf der gemeinsamen Such-Vereinheitlichung (siehe dort) auf und ergänzt die straßen-eigene Abkürzung „str"→„straße", damit Import und Suche dieselbe Straße meinen.
- **Obergrenzen** — Grenzen gegen Tippfehler: 99 Stück/Position, 50 Positionen, 1 000 € Einzelpreis, 10 000 € Gesamtsumme.
- **ODbL / OpenStreetMap** — die freie Weltkarte, aus der die Straßenliste stammt; ihre Lizenz (ODbL) verlangt einen Quellenhinweis und regelt die Weitergabe. Ob die Weitergabepflicht fluvo betrifft, ist offen (Q57).
- **Overpass** — die öffentliche Abfrage-Schnittstelle zu OpenStreetMap, über die das Werkzeug `tools/osm-streets` die Straßen je PLZ holt; langsam und oft überlastet, deshalb mit Wiederholung.
- **owner_exists / last_owner** — die Ablehnungen, die „genau ein aktiver Inhaber je Restaurant" durchsetzen (keine zweite Erst-Einladung; ein Inhaber lässt sich nicht per Route deaktivieren).
- **Personendaten (order_customer_details)** — Name, Telefon, Notiz, Adresse des Gastes, in einer eigenen Tabelle; tauchen nie im Protokoll auf, später getrennt löschbar.
- **PIN** — die kurze Geheimzahl (4–6 Ziffern), mit der sich eine Person am registrierten Gerät anmeldet; nur als Fingerabdruck gespeichert, gesperrt nach 5 Fehlversuchen.
- **Platzhalter** — eine leere Hülle, die nur beweist, dass der Ort existiert.
- **Positionsnotiz (order_item_notes)** — ein kurzer Wunsch an einer Bestellposition (1–140 Zeichen, z. B. „ohne Zwiebeln"); liegt in einer eigenen, löschbaren Tabelle (Datenklasse a), nie im Ereignis-Protokoll — dort steht nur, wie viele Positionen eine Notiz haben.
- **`pnpm check`** — der eine Befehl, der alle Prüfungen nacheinander laufen lässt: Typen, Lint, Modulgrenzen, Formatierung, schnelle Tests und Datenbank-Tests.
- **registerDevice / revokeDevice** — ein Gerät anlegen (Token einmal im Klartext, sonst nur Fingerabdruck) bzw. widerrufen (Anmeldung dort sofort ungültig).
- **Rolle (owner / annahme)** — steuert die Rechte; seit AP-026 immer aus der Sitzung, nie aus der Anfrage. Es gibt genau einen aktiven `owner` je Restaurant.
- **Route** — eine Adresse am Server, die eine Aktion auslöst; die geschützten verlangen eine gültige Sitzung.
- **Row-Level-Security (RLS) / Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile einem Restaurant zuordnet und nur diesem zeigt.
- **scrypt** — das in Node eingebaute, bewusst rechenintensive Verfahren für den PIN-Fingerabdruck; für Token genügt ein schnellerer Hash.
- **seq** — die lückenlose laufende Nummer aller Ereignisse zu einer Bestellung, Teil der Beweiskette.
- **Sitzung (auth_sessions)** — der Nachweis, dass eine Person gerade an einem Gerät angemeldet ist; als Cookie beim Client, als Fingerabdruck in der Datenbank; läuft nach spätestens 24 h ab, je Gerät genau eine aktive.
- **Soll (Kassen-Soll)** — der vom Server aus den Kassenzeilen gerechnete erwartete Betrag beim Abschluss; wird nie überschrieben, immer frisch gerechnet.
- **Storno (cancelOrder)** — das Abbrechen einer Bestellung als eigener, protokollierter Weg, getrennt vom Schwund.
- **Straßenliste (streets) / findStreetSuggestions** — eine gemeinsame Liste öffentlicher Straßen (Straße, Ort, Ortsteil, PLZ) aus OpenStreetMap, ohne `tenant_id` und ohne Personenbezug; die Suche schlägt beim Tippen nur Straßen aus den Liefer-PLZ des eigenen Restaurants vor und entscheidet nie übers Liefergebiet.
- **Such-Vereinheitlichung (normalizeSearchText)** — die eine Regel, die Tippvarianten auf eine Form bringt (Groß/klein egal, „ß"→„ss", Leerzeichen zusammengefasst), damit Suche und gespeicherte Werte sich treffen; liegt an einer Stelle in `@fluvo/schemas` und wird von Artikelsuche und Straßensuche gleichermaßen genutzt.
- **Tagesabschluss (closeBusinessDay)** — der bewusste Schritt des Inhabers, einen Geschäftstag zu schließen; gelingt nur ohne offene fällige Bestellung und mit allen Abschlüssen bestätigt.
- **Tenant** — ein Mandant, also ein Restaurant, das fluvo nutzt.
- **Transaktion** — ein Arbeitsvorgang in der Datenbank, der ganz oder gar nicht passiert.
- **TSE** — technische Sicherheitseinrichtung: die gesetzlich geforderte Signatur jeder Kassenbuchung; bei fluvo noch nicht gebaut (Q2).
- **Türsteher (Auth-Hook)** — der Baustein, der vor jeder geschützten Route das Cookie prüft und daraus Restaurant, Rolle und Person festlegt.
- **users (Personen)** — die Personen eines Restaurants (Inhaber oder Annahme), PIN nur als Fingerabdruck; gelöscht wird nicht, deaktiviert. Teilweiser Unique: genau ein aktiver Inhaber.
- **Variante (menu_item_variant)** — die Größe eines Artikels mit dem Preis; ein Artikel ohne Größe bekommt eine Standardgröße.
- **Wartungs-Eingang (`@fluvo/db/maintenance`)** — der getrennte Weg, über den die Straßenliste als Migrator-Rolle befüllt wird (nicht über `withTenant`); eine Sperrregel verhindert, dass Laufzeitcode ihn benutzt.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten mit einer festen Vorlage vergleicht und Unpassendes abweist.
- **Zone (delivery_zones) / „genauer gewinnt"** — ein Liefergebiet über die PLZ-/Ortsteil-Liste; ein Ortsteil-Treffer schlägt einen Nur-PLZ-Treffer, zwei gleich genaue gelten als „mehrdeutig" (Ablehnung, nie geraten).
- **Zustandsmaschine (order-transitions)** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern; der Server entscheidet jeden Schritt (Regel 4).

---

## 9. Änderungsverlauf

- 2026-10-14 · AP-027 · Inhaber-Zugang per Einladungs-Link, Mitarbeiter- und Geräte-Verwaltung; `invitations`, `MailProvider`/Null-Adapter, „genau ein Inhaber je Restaurant".
- 2026-10-15 · AP-029 · Aufräumen: Migration 0010 (Token-Lookup gehärtet), ~4.000 Zeilen Code und 2.900 Zeilen Demos entfernt, zehn Demos → ein `pnpm demo`, gemeinsame Helfer, `@fluvo/db/testing`; neue Werkzeuge `pnpm lint`/`pnpm check` und GitHub-CI; Katalog-Test und Rechte-Matrix. Bug für AP-030 vorgemerkt.
- 2026-10-15 · AP-030 · `createOrder`-Wiederholung: Eine erneut gemeldete Bestellung mit bekanntem Idempotenz-Schlüssel gibt jetzt immer die vorhandene Bestellung mit aktuellem Status zurück (auch aus einem Endzustand) statt eines Serverfehlers; Antwort-Schema erlaubt jeden Status; neuer Test `create-order-replay-after-advance.db.test.ts`.
- 2026-10-16 · AP-034 · Straßenliste: Tabelle `streets` (Migration 0011) ohne `tenant_id` als dokumentierte Ausnahme (ADR 0029); Datenform und Normalisierung in `@fluvo/schemas` (`street.ts`, `street-csv.ts`); Import `@fluvo/db/maintenance` getrennt vom Betrieb mit Sperrregel `no-maintenance-in-runtime`; Suche `findStreetSuggestions` im Kern (nur eigene Liefer-PLZ); Aufbereitungswerkzeug `tools/osm-streets` (Overpass, Wiederholung, 64-MiB-Grenze); Vorführung Abschnitt 17. Testzahlen laut AP-034: unit 600, db 850. (Inzwischen auf `main`.)
- 2026-10-16 · AP-032 · Artikelnummer, Artikelsuche, Positionsnotiz: optionale `item_number` je Artikel, eindeutig je Restaurant ohne Groß/klein (Migration 0012); Artikelsuche `findMenuItemSuggestions` im Kern (Nummer-Präfix zuerst, dann Name am Wortanfang, schlägt nur vor); gemeinsame Such-Vereinheitlichung `normalizeSearchText` in `@fluvo/schemas` (von Artikel- und Straßensuche geteilt); löschbare Positionsnotiz in `order_item_notes` (Migration 0013, Datenklasse a, FK auf die Position, im Protokoll nur `positions_with_note`), `note` in `CreateOrderItem` für `createOrder`/`amendOrder`; Vorführung Abschnitt 18. Testzahlen laut AP-032: unit 620, db 885; Migrationen jetzt 0000–0013. Noch nicht committet.

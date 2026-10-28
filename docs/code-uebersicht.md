# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-28 (Seite „Neue Bestellung“ mit Anlegen, mehreren Eingaben, Suche und Extras) · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — was es gibt, wofür es da ist, wie die Teile zusammenhängen. Wann was entstand, steht in den AP-Dateien und in Git, nicht hier.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (Kategorien, Artikel mit Nummer, Größen mit Preis, Extras mit Aufpreis je Größe), **Preise rechnen** (nur fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, egal ob von der Telefon-KI oder von Hand (Regel 3), mit Prüfung von Liefergebiet, Mindestwert und Öffnungszeit. Eine offene Bestellung lässt sich ändern und nur vorwärts beenden (geliefert, übergeben, ohne Übergabe beendet, storniert). Ein **Server mit Anmeldung** (registriertes Tablet + PIN) liefert die **Annahme-App** aus. Sie hat drei Seiten: die **Übersicht** (offene Bestellungen in drei Spalten, Quittieren, Beenden, Stornieren), **„Heute“** (alle Bestellungen des Geschäftstags mit Filtern, Suche und Verlauf) und **„Neue Bestellung“**: Dort nimmt das Personal bis zu **drei Bestellungen nebeneinander** auf, sucht Artikel nach Nummer oder Name, wählt **Extras und eine Notiz** je Position, trägt Rufnummer, Name und Küchennotiz ein und **legt Abholung und Mitnehmen an**; jede Summe rechnet nur der Server. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)). **Noch nicht da:** Lieferung anlegen (Ort und Adresse fehlen), Stücke einzeln bearbeiten und Größe ändern, Betrieb ohne Netz, Bon-Druck, Telefon-Anschluss, Zwischenschritte Küche/unterwegs, eine Oberfläche für Personen und Geräte, ein echter Mail-Dienst und der Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    WEBSTAFF["apps/web-staff — die Annahme-App (Anmelden, Übersicht, Heute, Neue Bestellung)"]
    API["apps/api — der Server mit Türsteher (Routen, Sitzung, Drosseln, liefert die App aus)"]
    CORE["packages/core — der Kern (Preise, Karte, eine Rechnung, createOrder, Vorschau, Lesewege, Verlauf, Verwaltung)"]
    SCHEMAS["packages/schemas — Datenformen"]
    DB["packages/db — Datenbank-Zugang (withTenant, Event-Writer)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL in Docker"]

    CLIENT -->|"HTTP + Sitzungs-Cookie"| API
    WEBSTAFF -->|"same-origin · ruft /api"| API
    WEBSTAFF -->|"darf nur die Datenformen"| SCHEMAS
    API -->|"ruft Kern-Befehle"| CORE
    API -->|"withTenant"| DB
    CORE -->|"darf benutzen (ADR 0020)"| DB
    CORE --> SCHEMAS
    DB --> SCHEMAS
    MODULES -.->|"darf nur benutzen"| CORE
    MODULES -.-> SCHEMAS
    MODULES -.-> DB
    DB -->|"einzige Tür, als fluvo_app"| PG
```

Gestrichelte Pfeile sind **geplant**. Der Kern darf die Datenbank benutzen, nie umgekehrt.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — prüft den Ausweis (Sitzung), bremst Leute, die zu oft fragen, und reicht die App ans Tablet. `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet, nimmt Bestellungen an und weiß, was heute passiert ist. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit genau einer Tür** („für welches Restaurant kommst du?“). `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche). `apps/web-staff` ist der **Arbeitsplatz am Tresen**: an der Übersicht arbeitet man ab, in „Heute“ blättert man nach, auf „Neue Bestellung“ schreibt man bis zu drei Bestellzettel gleichzeitig — die Summe lässt man sich jedes Mal vom Tresen nennen, statt im Kopf zu rechnen.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- *Wofür:* Die einzige Tür von außen. Er prüft jede Anfrage, nimmt Restaurant, Rolle und Person aus der Sitzung und reicht an den Kern weiter. Fehlte er, gäbe es keinen Weg vom Tablet zu den Daten.
- *Was drin ist:*
  - `src/app.ts`, `server.ts` — bauen und starten den Server (`pnpm serve`, mit HTTPS fürs Tablet), registrieren alle Routen unter `/api` und liefern die App **same-origin** aus.
  - `src/plugins/security-headers.ts`, `plugins/auth.ts` — strenge **CSP**, enge **CORS**-Liste, **Herkunftsprüfung**; **der Türsteher** liest das Sitzungs-Cookie (höchstens 24 Stunden, ans Gerät gebunden).
  - `src/logger.ts` — protokolliert nur Methode, Routen-Muster, Status und Fehlertyp, nie Inhalte (Regel 8).
  - `src/http-result.ts` — prüft Anfragen mit Zod und übersetzt Kern-Ergebnisse in Status-Codes; ein Formfehler kommt als 400 mit Feldnamen und Fehlerart, nie mit dem Wert. Die Form dieser Antwort steht einmal in `packages/schemas`, damit die App sie genauso liest.
  - `src/throttle.ts` — **die Drosseln**: je eine eigene für Anmelden, Rufnummern-Suche, Artikelsuche, Straßensuche und Vorschau, damit eifriges Tippen an einer Stelle die andere nicht blockiert. Wer gebremst wird, bekommt 429 mit Wartezeit. Gilt je Serverprozess, kein Redis (Regel 1).
  - `src/maintenance-notes.ts`, `seen-once.ts`, `operator-key.ts`, `mail/` — ein kaputter Karteneintrag steht nur einmal im Protokoll; Betreiber-Schlüssel für die erste Einladung; Mail-Steckdose, die noch nichts verschickt (Regel 10).
  - `src/routes/*.ts` — **die Routen**. Restaurant, Rolle und Person kommen nur aus der Sitzung; wer sie mitschickt, bekommt 400.

  | Was die Person tun will | Route | Wer darf |
  |---|---|---|
  | Einladung ausstellen / einlösen | `POST /api/invitations` · `/redeem` | Betreiber-Schlüssel · offen mit Token |
  | Namensliste, Anmelden, Abmelden, „wer bin ich?“ | `POST /api/auth/people` · `/login` · `/logout`, `GET /api/session` | am registrierten Gerät, gedrosselt |
  | Übersicht, Tagesliste | `GET /api/orders?view=open\|done\|day` | angemeldet |
  | Suche nach Rufnummern-Ende | `POST /api/orders/search` | angemeldet, gedrosselt |
  | Karte zum Bestellen, Artikelsuche | `GET /api/menu` · `POST /api/menu/search` | angemeldet, Suche gedrosselt |
  | Orte des Liefergebiets, Straßenvorschläge | `GET /api/delivery-places` · `POST /api/streets/search` | angemeldet, Suche gedrosselt |
  | Vorschau („was kostet es, würde es angenommen?“) | `POST /api/orders/preview` | angemeldet, gedrosselt |
  | Detail, Verlauf | `GET /api/orders/:id` · `/history` | angemeldet (fremd → 404) |
  | Anlegen, weiterschalten, stornieren, ändern, quittieren | `POST /api/orders` · `/:id/advance` · `/cancel` · `/amend` · `/acknowledge` | angemeldet (Storno aus einem Ende nur Inhaber) |
  | Geschäftstag schließen (geldfrei), Personen/PIN/Geräte | `POST /api/business-days/close` · `/users…` · `/devices…` | nur Inhaber |

  Jeder **Suchbegriff** steht nur im Körper der Anfrage, nie in der Adresse — sonst stünde ein Stück Rufnummer oder Adresse in jedem Server-Protokoll. Die Rufnummern-Suche antwortet nur mit Bestell-IDs. Die **Vorschau** legt nichts an, bekommt keinen Namen und keine Straße und sagt zusätzlich, ob ein **Name erwartet** wird. Hand-Bestellungen über `POST /api/orders` gelten gleich als quittiert. Die Kassier-Wege sind bewusst nicht eingehängt (ADR 0033); ihre Dateien liegen als „STILLGELEGT“ bereit.
  - `demo/` — die Vorführung `pnpm demo` (Abschnitt 4); `seed/` — Testdaten `pnpm seed` mit erfundenem Restaurant und Bestellungen in allen Zuständen; destruktiv, nur lokal.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung), Regel 8 (keine Personendaten in Adressen und Protokoll).

### `apps/web-staff` — die Annahme-App

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was etwas kostet und welcher Stand gilt, entscheidet der Server.
- *Was drin ist — Rahmen:*
  - `src/App.tsx` — der **Weg vor der Arbeit** (Tablet einrichten, „Wer arbeitet jetzt?“, PIN, Personenwechsel). Sie hält auch die **offenen Eingaben** von „Neue Bestellung“ — an der App, nicht an der Person, deshalb überstehen sie einen Personenwechsel; beim Neu-Einrichten des Tablets wirft sie sie weg.
  - `src/Shell.tsx` — die **angemeldete Hülle**: Kopf mit Restaurant, Geschäftstag und den Knöpfen **„+ Lieferung“, „+ Abholung“, „+ Mitnehmen“** (je eine neue Eingabe), dazu „Offene Eingabe“, wenn eine wartet. Darunter ein **Hinweis-Bereich** für das, was man sonst übersähe: eine Bestellung in einer gerade nicht sichtbaren Eingabe wurde angelegt, abgelehnt oder ist **ungeklärt** (mit „… öffnen“), Eingaben wurden beim Tageswechsel verworfen, das Tablet ist voll. Welche Seite gilt, liest die Hülle aus der Adresse (`view-url.ts`: `/heute`, `/neu`, sonst Übersicht).
  - `src/ErrorBoundary.tsx` + `new-order/submission-signal.ts` — **zwei Netze gegen die weiße Seite.** Das innere liegt *unter* dem Speicher der Eingaben: stürzt eine Seite ab, bleiben die Eingaben, und „Zurück zur Annahme“ baut die Seiten neu auf. Das äußere fängt den Rest mit „Neu laden“. War gerade eine Bestellung unterwegs oder eine Eingabe offen, sagt der Hinweis es — sonst würde sie doppelt aufgenommen oder still verloren.
  - `src/api/*.ts` — die **Drähte zum Server**: 10 Sekunden Zeitlimit, jede Antwort mit Zod geprüft, jeder Stolperer ein klares Ergebnis statt eines Absturzes.
  - Dazu: untere Leiste (`NavBar.tsx`), Fokus-Einschluss für Blätter, Symbole, Geräte-Code im Tablet-Speicher, Hausschrift **Nunito** aus eigenen Dateien, Design-System „Fokus“ und die **PWA** (der Service Worker speichert nur die App-Hülle, nie Bestelldaten).
- *Was drin ist — Übersicht (`src/orders/`):* `OrdersView.tsx` zeigt die offenen Bestellungen in drei Spalten mit **Jetzt-Leiste** (erste unquittierte Bestellung, ohne Name und Preis). Quittieren, Beenden und Stornieren laufen über drei kleine Bausteine (`use-order-commands.ts`, `use-command-lock.ts`, `use-command-focus.ts`): **Idempotenz-Schlüssel**, **Befehlssperre** gegen Doppel-Tipps, Fokus danach. `needs-ack.ts` ist **die eine Regel** „muss quittiert werden“. Vor dem Beenden kommt eine Rückfrage, beim Stornieren ein Pflichtgrund (Regel 4: kein „Rückgängig“).
- *Was drin ist — Heute (`src/today/`):* alle Bestellungen des Geschäftstags, neueste zuerst, mit Filtern (Offen · Erledigt · Storniert · Nicht abgeholt) und **ohne Tagessumme** (ADR 0033). Nummer, Name und Straße sucht das **Tablet selbst** in der geladenen Liste; das **Ende einer Rufnummer** fragt es beim Server, denn die Rufnummer steht nie in der Liste. Ein Blatt zeigt den **Verlauf** (wer nur als Art: KI, Mitarbeiter, Gerät, System).
- *Was drin ist — Neue Bestellung (`src/new-order/`):*
  - `NewOrderPage.tsx` — die Seite einer Eingabe in **zwei Schritten**: **„Artikel“** (Karte links, Bestellzettel rechts) und **„Kunde“** (`CustomerFields.tsx`: Name, Zahlungshinweis „fluvo kassiert nicht“, Notiz für die Küche). Anlegen geht heute für **Abholung und Mitnehmen**; bei **Lieferung** ist der Knopf sichtbar, aber gesperrt mit dem Grund „Ort und Adresse folgen — bis dahin auf Papier aufnehmen“.
  - `DraftsBar.tsx` + `draft-label.ts` — **die Kopfleiste für bis zu drei Eingaben.** Sie ersetzt auf `/neu` den Kopf: „Übersicht“, je Eingabe ein Umschalter, „+ Neue Bestellung“. Beschriftet ist jede Eingabe mit „Bestellart · Stand“ und den **letzten drei Ziffern** der Rufnummer — so findet man bei zwei Anrufen den richtigen; nie ein Name. Eine ungeklärte Eingabe steht in Signalfarbe da. Beim Umschalten wird die Seite neu aufgebaut, damit keine Summe in die falsche Eingabe rutscht.
  - `MenuPanel.tsx` — **die Karte**: Kategorien, Artikel mit Nummer, je Größe ein Knopf mit Preis. Ein Artikel **„momentan aus“** bleibt sichtbar, damit man es dem Gast sagen kann, kommt aber nicht auf den Zettel.
  - `ItemSearch.tsx` + `use-menu-search.ts` — **die Artikelsuche** („Nummer oder Name“). Nach einer kurzen **Tipp-Pause** fragt sie den Server, mit eigener Bremse; späte Antworten auf einen älteren Begriff werden verworfen. Enter springt zur ersten wählbaren Größe. Nach „+ Neue Bestellung“ steht der Cursor gleich hier. Der Begriff landet nie in Adresse oder Browser-Speicher.
  - `OrderTicket.tsx` — **der Bestellzettel**: Rufnummer oben (fehlt bei Mitnehmen), Positionen mit Plus/Minus, Extras und Notiz. Die **Summe steht nur da, wenn der Server sie gerade für genau diesen Zettel geliefert hat**; sonst der Stand („wird berechnet“, „gerade nicht verfügbar“ mit „Summe erneut berechnen“) oder der Ablehnungsgrund. Lieber kein Betrag als ein falscher, den jemand dem Gast nennt. Gerechnet wird über `use-order-preview.ts` (Vorschau nach 0,4 Sekunden Tipp-Pause).
  - `PositionSheet.tsx` — **das Positionsblatt**, per Tipp auf eine Position: die **Extras der gewählten Größe** mit Aufpreis (nur angezeigt) und eine **Positionsnotiz** („ohne Zwiebeln“). Ein Extra, das es nicht mehr gibt, steht markiert zum Abwählen da.
  - `ConfirmSheet.tsx` — Rückfragen: **„Trotzdem anlegen“**, wenn Name oder (bei Abholung) Rufnummer fehlen — ein Hinweis, keine Sperre —, und „Eingabe verwerfen?“.
  - `use-create-order.ts` — **das Anlegen** über `POST /api/orders` mit **Idempotenz-Schlüssel** je Eingabe. Kommt keine sichere Antwort (Netz weg, Zeit abgelaufen), wird die Eingabe **gesperrt** („ungeklärt“): „Erneut versuchen“ schickt **genau denselben Inhalt** noch einmal, sodass der Server eine schon angelegte Bestellung wiedererkennt statt eine zweite anzulegen ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)). Ausweg: in der Übersicht nachsehen oder bewusst verwerfen. Eine **sichere** Ablehnung führt zum betroffenen Feld oder zur Position.
  - `OrderConfirmation.tsx` — **die Bestätigung**: nennt die Summe der angelegten Bestellung vom Server, nicht die der Vorschau, und sagt, wenn beide abweichen. Danach löscht das Tablet Name, Rufnummer und Notiz; nur Nummer, Summe und drei Ziffern bleiben.
  - `order-draft.ts`, `use-drafts-store.ts` — **der Entwurf** (Bestellart, Positionen, Kundenangaben, Stand des Anlegens, **ohne Preise**) und der Speicher der Eingaben, nur im **Arbeitsspeicher** — nie im Browser-Speicher, denn dort lägen bald Namen und Adressen ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)). **Geschäftstag-Regel:** eine Eingabe lebt höchstens bis zum Ende des Geschäftstags, den der Server meldet; eine ungeklärte wird mitgenommen, lässt sich dann aber nur noch klären oder verwerfen. Solange etwas offen ist, warnt der Browser beim Schließen der Seite.
  - **Ansagen für Vorleser** melden Handgriffe („23 Pizza Funghi, groß aufgenommen“), Treffer, Summen-Stand und Ausgang — nie einen Betrag, nie einen Suchbegriff.
- *Starten:* `pnpm --filter @fluvo/web-staff dev`; `pnpm serve` liefert die gebaute App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 4 (nur vorwärts); Regel 5 (der Zettel rechnet nie, Summe nur aus Vorschau und angelegter Bestellung); Regel 8 (Suchbegriffe, Zettel und Kundendaten nie in Adresse, Browser-Speicher oder Protokoll; in der Kopfleiste nur drei Ziffern); Regel 9 (Karte nur vom Server; Farben und Bausteine nur aus dem Design-System).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, was zu „heute“ gehört. Fehlte er, müsste jede Tür eigene Regeln haben.
- *Was drin ist:*
  - **Preise & Karte:** `price.ts`, `variants.ts`, `order-pricing.ts` (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen), `menu-item-commands.ts`; `ordering-menu.ts` liefert die Karte zum Bestellen (Kategorien → Artikel → Größen → Extras mit Aufpreis je Größe; ein kaputter Eintrag fällt einzeln heraus) und die Artikelsuche (höchstens zehn Vorschläge).
  - **Die eine Rechnung:** `order-quote.ts` — `quoteOrder` rechnet eine Bestellung durch und **schreibt nie**; `createOrderVerdict` fällt daraus das Urteil in fester Reihenfolge (Liefergebiet → Positionen → Mindestwert → Obergrenzen). **`createOrder` und die Vorschau (`preview-order.ts`, in einer Nur-lesen-Transaktion) benutzen genau diese zwei Teile** ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)) — sonst könnte die Vorschau „12,50 €“ sagen und der Beleg „13,00 €“.
  - **Name erwartet?** `contact-name-rule.ts` — bei Lieferung und Abholung immer, beim Mitnehmen je Einstellung. **Nur ein Hinweis, keine Sperre** (Q62).
  - **Bestellung annehmen:** `create-order.ts` (der eine Eingang; gleiche Wiederholung mit gleichem Idempotenz-Schlüssel gibt dieselbe Bestellung zurück), `order-lines.ts` (friert Name, Preis, Steuersatz, Nummer ein), `delivery-terms.ts`, `zone-assignment.ts`, `opening-hours-rule.ts`, `business-date.ts` (Geschäftstag, auch über die Zeitumstellung), `order-item-notes.ts`.
  - **Lesewege:** `order-reads.ts` (Übersicht, Detail), `day-orders.ts` (heute angelegt oder beendet), `phone-suffix-search.ts` (nur Ziffern, nur IDs), `order-history.ts` (Verlauf, nur Ereignisarten aus einer Positivliste). Eine kaputte Zeile kippt nie die Liste, sondern wird „Bitte ansehen“.
  - **Orte und Straßen:** `delivery-places.ts`, `street-suggestions.ts` — Auswahlhilfen für die Lieferadresse; die Zone entscheidet beim Anlegen weiter `zone-assignment.ts`.
  - **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine an einer Stelle), Weiterschalten, Stornieren, Ändern, Quittieren (Häkchen, kein Status).
  - **Ruht** (ADR 0033): Schicht- und Kassensturz-Befehle; in Betrieb nur der geldfreie Tagesabschluss. **Anmeldung & Verwaltung:** PIN (Sperre nach 5 Fehlversuchen), Geräte, Einladungen, Personen.
  - `deps.ts` — Uhr, IDs und Zufall werden hereingereicht, damit alles testbar ist.
- *Regeln:* Regel 3 (kennt keine Kanäle), Regel 4 (Zustandsmaschine nur hier), Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung“ ein bisschen anders verstehen.
- *Was drin ist:* Grundformen (`money.ts` mit `Cents`, `order-event.ts`, `idempotency-key.ts`, `search-normalize.ts`), Karte und Bestellung (`create-order.ts` mit den Grenzen: 50 Positionen, 99 Stück, 10 Extras je Position, Längen für Name, Rufnummer und Notizen; Name und Rufnummer werden von Rand-Leerzeichen befreit). Unter `src/http/` die Formen der Routen: Anfragen ohne Felder, die der Server selbst setzt (`route-bodies.ts`), Übersicht, Tagesliste, Verlauf, Vorschau, Karte und Suche, Orte und Straßen. Für das Anlegen: `create-order-receipt.ts` — wie die App die Antwort „angelegt“ liest: **nur Bestell-ID und Nummer zählen**, damit ein später ergänztes Feld eine angelegte Bestellung nie als „ungeklärt“ erscheinen lässt (sie würde sonst wiederholt); `invalid-input.ts` — die eine Form der 400-Antwort (Feldpfad und Fehlerart, nie der Wert), für Server und App. `street.ts` enthält den Pflichthinweis „© OpenStreetMap-Mitwirkende“ (ADR 0029).
- *Regeln:* „Eine Definition je Datenform“ und Regel 8 — die Formen haben schlicht kein Feld für eine Rufnummer in Liste oder Suchantwort.

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank. Fehlte sie, könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:* `with-tenant.ts` (**die eine Tür**: Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten), `pool.ts`, `append-order-event.ts` (Schreiber fürs Ereignis-Log mit lückenloser Nummer je Bestellung), `auth-resolvers.ts` („Token → Restaurant“), `schema/` und `migrations/0000…0016` (jede Tabelle mit Zeilen-Sicherheit und spaltengenauen Rechten, nirgends Löschen für die Laufzeitrolle; Personendaten getrennt in `order_customer_details` und `order_item_notes`, später löschbar; `streets` ohne Restaurant-Bezug). Die Seite „Neue Bestellung“ brauchte keine neue Migration.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen (Telefon, Druck, Küche). Heute gibt es **noch kein Modul**, nur die Grenzregel mit Beispielen und Test.
- *Regeln:* Regel 2 — ein Modul darf nur `core`, `schemas`, `db` benutzen.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker** (`docker-compose.yml`, `docker/postgres`): echtes PostgreSQL, gestartet mit `pnpm db:up`. Tests laufen mit der Laufzeitrolle `fluvo_app`, damit die Zeilen-Sicherheit wirklich greift.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright im echten Browser (`pnpm test:e2e`; Dateien in `e2e/`, u. a. `neue-bestellung.spec.ts`, `mehrere-eingaben.spec.ts`, `suche-extras.spec.ts`), axe für Barrierefreiheit.
- **Modulgrenzen-Prüfung** (`pnpm depcruise`): schlägt an, wenn ein Baustein etwas importiert, das er nicht darf (z. B. die App den Kern).
- **Prozess-Spuren-Prüfung** (`pnpm check:traces`): hält AP-Nummern und Prüfer-Namen aus dem Code fern.
- **Formatierung:** Prettier richtet allen Text einheitlich aus (`pnpm format:check`).
- **`pnpm check`:** alle Prüfungen nacheinander (Typen, Lint, Spuren, Modulgrenzen, Formatierung, Tests, DB-Tests); dieselbe Kette läuft bei GitHub für jeden Pull Request.
- **Vorführung `pnpm demo`** (`apps/api/demo/`): spielt Anmeldung, Bestellen, Beenden, Suchen, Tagesliste, Verlauf, Karte, Orte und Vorschau mit erfundenen Daten über die echten Routen durch. Setzt die lokale Datenbank zurück; braucht Docker und die Datei mit den Zugangsdaten (`.env`).
- **Am Gerät:** `pnpm seed`, dann `pnpm serve` — die App per HTTPS am Tablet öffnen. Vorher den Browser-Zwischenspeicher leeren, sonst liefert der Service Worker womöglich die alte App (Q63).

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; jede Tabelle hat Zeilen-Sicherheit. **Unveränderlichkeit:** Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung und Drosseln:** PIN-Sperre, Einladung nur einmal; zu viele Versuche enden mit 429.
- **Keine Personendaten nach außen:** Protokoll, Listen und Verlauf ohne Rufnummer, Suchbegriff oder Personen-ID; ein Mitschnitt aller Anfragen der App belegt, dass Suchbegriffe und Zettel in keiner Adresse und keinem Browser-Speicher stehen; die Kopfleiste zeigt höchstens drei Ziffern, nie einen Namen.
- **Summe nur vom Server:** Vorschau und angelegte Bestellung rechnen gleich; ohne aktuelle Antwort steht nie ein Betrag da; späte Antworten zu einem älteren Zettel oder Suchbegriff werden verworfen.
- **Genau einmal anlegen:** derselbe Entwurf ergibt höchstens eine Bestellung, auch bei Wiederholung; nach unklarem Ausgang geht genau derselbe Inhalt erneut hinaus; eine späte Antwort überschreibt nie einen neueren Stand.
- **Mehrere Eingaben:** höchstens drei, jede mit eigenem Zettel, Kundendaten und Vorschau; eine ungeklärte blockiert nicht den nächsten Anruf; Eingaben überstehen Personenwechsel und Seitenabsturz, verschwinden beim Neu-Einrichten und beim Tageswechsel (Ausnahme oben).
- **Suche, Extras, Name:** nur Extras der gewählten Größe; „momentan aus“ kommt nie auf den Zettel; ein fehlender Name sperrt nie.
- **Quittieren, Zustand, Heute:** nur Vorwärts-Übergänge; Quittieren wirkt einmal; „Heute“ stimmt auch an Tagesgrenze und Zeitumstellung.
- **Im echten Browser:** alle drei Seiten samt Anlegen, mehreren Eingaben, Suche und Extras; Tastatur, axe ohne Verstoß, schmale Bildschirme.
- **Regeln im Code:** Modulgrenzen, kein Test-Code im Produktionscode, keine Prozess-Spuren.

Bewusst offen (von Sirat akzeptiert): Drosseln nur je Serverprozess (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). Auf „Neue Bestellung“ (AP-070) fehlen noch: **Stücke einzeln bearbeiten und Größe ändern** im Positionsblatt (C2), **Lieferung mit Ort und Adresse** samt Straßenvorschlägen — erst damit lässt sich eine Lieferung anlegen (D) — und der **Betrieb ohne Netz** (E); die Abholzeit folgt mit dem Zeitraster (AP-073). Danach Vorleser-Ansage neuer Bestellungen, Bon-Druck (Weg in ADR 0039 entschieden), Stammdaten-Oberfläche, Telefon-Anschluss, Zwischenschritte der Zustandsmaschine, Löschweg für Personendaten und die Härtung vor dem Internet. Bekannte Reste: einheitliche Rufnummern-Schreibweise (Q70), Obergrenze für Geräte je Restaurant (Q72), Datenbank-Prüfregeln gegen Fehlpflege (ein Artikel mit negativem Preis würde heute noch angenommen), ein gemeinsamer Blatt-Rahmen für Übersicht und Heute.

---

## 7. Glossar

- **Akteur-Art** — wer ein Ereignis ausgelöst hat, nach außen nur als Art: KI, Mitarbeiter, Gerät, System.
- **Arbeitsspeicher** — das Kurzzeitgedächtnis der laufenden App; nach Neuladen weg, nie dauerhaft auf dem Gerät.
- **axe / Barrierefreiheit** — automatische Prüfung, ob die Oberfläche für Vorleser und Tastatur bedienbar ist.
- **Befehlssperre** — solange ein Befehl läuft, sind andere Knöpfe gesperrt; verhindert Doppel-Tipps.
- **„Bitte ansehen“** — ein lückenhaft gespeicherter Beleg erscheint nur mit Nummer als Hinweis, statt die Liste zu kippen.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **CSP / CORS / Herkunftsprüfung** — Regeln an den Browser, nur eigene Inhalte zu laden und fremden Seiten keinen Zugriff zu geben.
- **Cookie (HttpOnly)** — Wert, den der Browser automatisch mitschickt; dort liegt die Sitzung, fremder Code kann es nicht lesen.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **Design-System „Fokus“** — die eine Mappe mit Farben und Bausteinen für alle Oberflächen (ADR 0032).
- **Drossel (Rate-Limit)** — Zählung, die zu viele Anfragen bremst (429 mit Wartezeit).
- **Eingabe** — eine Bestellung, die gerade auf dem Tablet aufgenommen wird; bis zu drei nebeneinander.
- **Entwurf** — der Inhalt einer Eingabe (Art, Positionen, Kundenangaben, Stand des Anlegens), ohne Preise.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis und Quelle des Verlaufs.
- **Extra** — Zusatz zu einem Gericht; der Preis hängt an Extra × Größe.
- **Fehlergrenze (ErrorBoundary)** — Sicherheitsnetz, das bei einem Programmfehler statt einer weißen Seite einen Hinweis zeigt.
- **Fokus-Einschluss** — in einem offenen Blatt kreist die Tab-Taste nur dort.
- **fluvo_app** — die Laufzeitrolle der Datenbank; sie kann die Zeilen-Sicherheit nicht umgehen.
- **Geschäftstag** — bis zur Tagesgrenze (Standard 04:00) zählt alles zum Vortag; offene Eingaben leben höchstens bis zu seinem Ende.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt geschickte Aktion erkannt und nur einmal ausgeführt wird.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Name erwartet** — Hinweis der Vorschau, ob ein Kundenname dazugehört; sperrt nie.
- **Obergrenzen** — gegen Tippfehler: 99 Stück je Position, 50 Positionen, 10 Extras, 1.000 € Einzelpreis, 10.000 € Summe.
- **Personendaten** — Name, Telefon, Adresse, Notizen; in eigenen Tabellen, nie im Log, nie in Adressen.
- **Positivliste** — nur ausdrücklich Erlaubtes kommt durch (beim Verlauf: bestimmte Ereignisarten).
- **PWA / Service Worker** — Web-App, die sich wie installiert öffnet; der Service Worker speichert nur die App-Hülle.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest; `createOrder` und Vorschau nutzen sie beide.
- **Quittieren** — „gesehen, ich kümmere mich“: Häkchen an einer offenen Bestellung, kein neuer Status.
- **Route** — Adresse am Server, die eine Aktion auslöst.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **same-origin** — App und Server von derselben Web-Adresse; das Sitzungs-Cookie geht mit.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; höchstens 24 Stunden.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Tipp-Pause** — kurze Wartezeit nach dem letzten Tipp, bevor die App den Server fragt.
- **Transaktion** — Arbeitsvorgang in der Datenbank, der ganz oder gar nicht passiert.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2).
- **Umschalter** — Knopf, der gedrückt bleibt (Bestellart, Kategorie, Eingabe in der Kopfleiste).
- **ungeklärt** — eine abgeschickte Bestellung ohne sichere Antwort; gesperrt, bis sie erneut gesendet oder bewusst verworfen wird.
- **Vorschau** — zeigt vor dem Anlegen Summe, Gebühr, Mindestwert und ob angenommen würde; legt nichts an.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone** — Liefergebiet über PLZ und Ortsteil, mit Gebühr und Mindestwert.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants, der beweist, dass keines die Daten des anderen sieht.

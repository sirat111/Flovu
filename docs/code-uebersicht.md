# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-21 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — was es gibt, wofür es da ist, wie die Teile zusammenhängen. Wann was entstand, steht in den AP-Dateien und in Git, nicht hier.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (Kategorien, Artikel mit optionaler Artikelnummer, Größen mit Preis, Extras mit Aufpreis je Größe), **Preise rechnen** (nur deterministischer Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen** — ob von der Telefon-KI oder von Hand, alles läuft durch dieselbe Tür (Regel 3), für Lieferung, Abholung oder Mitnehmen, mit Zonen-, Mindestwert- und Öffnungszeit-Prüfung; eine Position kann eine kurze Notiz tragen („ohne Zwiebeln"). Eine offene Bestellung lässt sich **ändern** (jede Änderung eine neue Fassung) und über die **Zustandsmaschine** nur vorwärts in eines von vier Enden bringen (geliefert, übergeben, ohne Bezahlung beendet, storniert). Es gibt einen **Server mit Anmeldung**: Gerät registrieren, Person meldet sich per PIN am Gerät an, Rolle/Person/Restaurant kommen immer aus der Sitzung. Vor der Anmeldung holt ein registriertes Tablet die **Namensliste seiner Leute**, danach lässt sich fragen, **wer angemeldet ist**. Das Anmelden öffnet **keine Schicht** ([ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md)); die beiden offenen Anmelde-Wege sind gegen Raten **gedrosselt**. Der **Inhaber** richtet sich per Einladungs-Link ein und verwaltet Mitarbeiter und Geräte. Beim Tippen schlägt fluvo Straßen aus den eigenen Liefer-PLZ und passende Artikel vor — nur Vorschläge. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)): Abholung und Mitnehmen werden ohne Geld übergeben, das Bargeld bleibt an der Kasse; die vier Kassier- und Abrechnungs-Wege sind am Server nicht mehr eingehängt (404), die Kern-Befehle ruhen. Der **Tagesabschluss** ist geldfrei und gelingt, sobald keine fällige Bestellung mehr offen ist. Ein **echter Server-Einstieg** (geprüfte Umgebung, App same-origin, alle API-Wege unter `/api`, strenge CSP, HTTPS fürs Tablet — [ADR 0035](decisions/0035-betriebsschale-auslieferung-https-csp-logger.md)) trägt die erste **Oberfläche**: die Annahme-App `apps/web-staff` ([ADR 0034](decisions/0034-werkzeugkette-web-staff-importregel-oberflaechen.md)). Sie trägt den ganzen **Anmelde-Weg** am Tablet (Gerät einrichten, „Wer arbeitet jetzt?", PIN, angemeldete Hülle, abmelden) und redet **echt mit dem Server**; jeder Stolperweg ist sichtbar statt stumm (keine Verbindung, gesperrt, Sitzung abgelaufen, „Etwas ist schiefgelaufen"), immer mit „Erneut versuchen" ([ADR 0037](decisions/0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md)). Der Server liefert die **Bestellübersicht**: die **offenen** Bestellungen (alle Tage), die am heutigen Geschäftstag beendeten (aus dem Ereignis-Log) und das **Detail** — Zustände, Beträge und Gründe entscheidet der Server, Personendaten stehen nur im Detail, ein lückenhafter Beleg kippt keine Liste, sondern erscheint als „unvollständig". Darauf steht nun die zweite echte **Seite der App**: nach dem Anmelden sieht das Personal die offenen Bestellungen in **drei Spalten** — zuerst „Quittieren" (alles, was die KI angenommen hat und noch niemand bestätigt hat), dann Lieferungen und Abholung/Mitnehmen —, oben eine **Jetzt-Leiste** mit der ersten noch nicht quittierten Bestellung (Reihenfolge des Servers) und einem echten Quittieren-Knopf, unten der Fuß „Erledigt heute: N". **Quittieren** heißt: „Ich hab's gesehen" — ein Tipp ohne Rückfrage setzt ein **Häkchen** an der Bestellung; es ist **kein neuer Status**, die Bestellung bleibt offen. Bestellungen, die das Personal selbst von Hand aufnimmt, gelten von Anfang an als quittiert. Jede Zeile trägt einen **Statusknopf** (Geliefert / Abgeholt / Übergeben); er beendet die Bestellung nach einer kurzen **Rückfrage** — es gibt kein „Rückgängig" (Regel 4). Ein Tippen öffnet das **Detail-Blatt** mit Positionen, Adresse, Summen und Aktionen zum **Stornieren** oder Beenden als „nie abgeholt / nicht zugestellt" über ein **Grund-Blatt** (Pflichtgrund aus festen Knöpfen, Freitext nur bei „Sonstiges"). Alles, was noch nicht gebaut ist („+ Lieferung/Abholung/Mitnehmen", „Heute"), erscheint als echter Knopf mit der Marke **„Bald"** statt zu fehlen. Über die Leiste unten lässt sich die **Person wechseln** (dort auch Abmelden). **Was noch fehlt:** die eigene Seite **„Heute"** mit Suche (AP-072) und das **Bestellen von Hand** in der App (AP-070); eine **Oberfläche für Personen, PINs und Geräte** gibt es nicht (nur Server-Wege). Dazu der Telefon-Anschluss, die Zwischenschritte der Zustandsmaschine (Küche, fertig, unterwegs), die Stammdatenpflege durch den Inhaber, die Vorbestellung, ein echter Mail-Dienst, ein über mehrere Server geteilter Rate-Limit mit Fehler-Sichtbarkeit und der Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    WEBSTAFF["apps/web-staff — die Annahme-App (PWA; Anmelden und Bestellübersicht)"]
    API["apps/api — der Server mit Türsteher (Einstieg, Routen, Sitzung, Drossel, liefert die App aus)"]
    CORE["packages/core — der Kern (Preise, Karte, createOrder, Quittieren, Übersicht-Lesewege, Verwaltung; Kasse ruht)"]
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

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — prüft den Ausweis (Sitzung), sagt erst dann, wer jemand ist, und reicht auch die Annahme-App ans Tablet heraus. `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet Preise, nimmt Bestellungen an, liest die Übersicht, regelt Anmeldung und Verwaltung; die Kassen-Funktionen ruhen. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: genau **eine** Tür (`withTenant`, „für welches Restaurant kommst du?"), daneben eine **winzige Durchreiche** nur für „zu welchem Restaurant gehört dieses Token?". `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche). `apps/web-staff` ist der **Gastraum, den das Personal sieht** — die Eingangskontrolle am Tablet steht (anmelden, Person wechseln, abmelden, Fehlerhinweise), und der Gastraum ist jetzt eingerichtet: die offenen Bestellungen in drei Spalten, eine Jetzt-Leiste, das Detail-Blatt und die Knöpfe, mit denen die Annahme eine KI-Bestellung quittiert („gesehen, kümmere mich") und eine Bestellung beendet oder storniert.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- `src/app.ts` — baut den Server (ohne zu lauschen, damit Tests ohne Netz laufen), hängt Sicherheits-Schicht und Türsteher ein und registriert alle Routen unter `/api`. Ist der App-Ordner gesetzt, liefert er die App **same-origin** aus; Aufrufe außerhalb `/api` bekommen die App-Hülle, ein unbekannter `/api`-Pfad ein 404. Unerwartetes wird ein „500" ohne Details.
- `src/plugins/security-headers.ts` — die **Sicherheits-Schicht** an jeder Antwort: eine **strenge CSP** (nur eigene Quellen), eine enge CORS-Liste (Standard leer, App same-origin) und eine **Herkunftsprüfung** (CSRF-Schutz): eine schreibende Anfrage mit fremdem Herkunfts-Signal wird mit 403 abgewiesen; fehlt das Signal (Server-zu-Server, Seed), läuft sie durch.
- `src/server.ts` + `src/server-env.ts` + `src/static-dir.ts` — **der echte Einstieg** (`pnpm serve`): prüft erst mit Zod alles, was fehlen könnte (Umgebung, DB-Zugang, gebaute App), lauscht erst dann; ein Fehlstart endet sofort und laut. Mit TLS-Dateien HTTPS (fürs Tablet nötig), sonst nur lokal. Fehlertexte nennen nur Feldnamen.
- `src/logger.ts` — **der Logger ohne Personendaten** (Regel 8): nur Methode, Routen-*Muster* (nie die echte Adresse), Status und Fehlertyp/-code; Body, Header, Cookies, IP und Fehlermeldung erreichen ihn nie.
- `src/plugins/auth.ts` — **der Türsteher**: liest das Sitzungs-Cookie, löst die Sitzung auf (24-Stunden-Deckel, Gerätebindung) und legt Restaurant, Rolle und Person **serverseitig** fest; ohne Cookie 401. Beim Anmelden setzt `routes/auth.ts` ein **dauerhaftes** HttpOnly-Cookie mit genau der Sitzungs-Lebensdauer — übersteht einen Neustart, nie länger als die Sitzung.
- `src/http-result.ts` — übersetzt zwischen Kern und HTTP: prüft den Körper mit Zod (Formfehler → 400 mit Feldpfaden, nie Werten) und macht aus Kern-Ergebnissen Status-Codes (404 ohne Auskunft, 403, 423, 401, 409, 200/201).
- `src/operator-key.ts` — prüft den Betreiber-Schlüssel (zeitkonstant, nie geloggt); schützt nur `POST /invitations`.
- `src/throttle.ts` — **die Drossel**: eine Zählung im Arbeitsspeicher, die vor den beiden offenen Anmelde-Wegen (Anmelden, Namensliste) zu viele Versuche bremst (429). Schlüssel ist der Fingerabdruck des Geräte-Tokens, nie IP, nie Token. Der Speicher ist gedeckelt (Verdrängung, globaler Prozess-Deckel) gegen eine Flut unbekannter Token; beim Deckel fällt genau eine personendatenfreie Warnung. Gilt nur je Serverprozess (ADR 0035/0036) — kein Redis (Regel 1).
- `src/seen-once.ts` — eine kleine **Merkmenge** „schon einmal gemeldet?". Damit protokolliert die Bestellübersicht einen dauerhaft lückenhaften Beleg oder eine dauerhaft gekürzte Liste nur **einmal** je Serverprozess statt bei jedem Abruf (Schlüssel trägt das Restaurant, damit sich keine zwei beeinflussen). Die Menge ist gedeckelt; ist sie voll, verfällt der älteste Schlüssel — ein seltener Doppeleintrag ist billiger als unbegrenzter Speicher.
- `src/mail/null-mail-provider.ts` — die Steckdose für den Versand (`MailProvider`) mit einem Null-Adapter, der nichts verschickt und `manual` meldet; Link und Zeitlimit in `src/routes/invitations.ts` (Regel 10).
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
  | Bestellübersicht holen (offen / erledigt heute) | `GET /api/orders?view=open\|done` | angemeldet (`view` Pflicht, sonst 400) |
  | Bestelldetail holen | `GET /api/orders/:id` | angemeldet (fremd/unbekannt/ungültig → 404) |
  | Bestellung anlegen / weiterschalten / stornieren / ändern | `POST /api/orders` · `/orders/:id/advance` · `/cancel` · `/amend` | angemeldet (Storno aus einem Ende nur Inhaber) |
  | KI-Bestellung quittieren („gesehen") | `POST /api/orders/:id/acknowledge` | angemeldet, Annahme und Inhaber (fremd/unbekannt/ungültig → 404; schon beendet → 409) |
  | ~~Kassieren, Schicht beginnen/abschließen, Abschluss bestätigen~~ *(stillgelegt, ADR 0033 → 404)* | ~~`/orders/:id/collect` · `/shifts` · `/shifts/:id/settle` · `/settlements/:id/confirm`~~ | nicht mehr eingehängt |
  | Geschäftstag schließen *(geldfrei)* | `POST /api/business-days/close` | nur Inhaber |
  | Mitarbeiter anlegen / PIN setzen / deaktivieren | `POST /api/users` · `/users/:id/pin` · `/users/:id/deactivate` | nur Inhaber |
  | Gerät registrieren / widerrufen | `POST /api/devices` · `/devices/:id/revoke` | nur Inhaber |

  Fremde Bestellungen sind durch die Zeilen-Sicherheit unsichtbar (404). Die vier **Kassier-Wege sind bewusst nicht mehr registriert** (ADR 0033) und antworten wie eine unbekannte Adresse (404); die Dateien `routes/shifts.ts` und `routes/settlements.ts` bleiben als „STILLGELEGT" liegen, damit das Kassieren später nur wieder eingehängt werden muss. Eine Abholung wird über `advance` nach „übergeben" **ohne Geld** beendet. Wer eine Bestellung über `POST /api/orders` **von Hand** anlegt, hat sie ja selbst gesehen: die Route schickt dem Kern deshalb „Kanal von Hand, schon quittiert" mit — die Entscheidung trifft also die Eingangstür, nicht der Kern (Regel 3). Schickt jemand „quittiert" selbst im Anfragekörper mit, ist das ein Formfehler (400). Die Quittier-Route ist bewusst wortkarg: eine ungültige ID antwortet genauso 404 wie eine fremde, damit niemand durch Ausprobieren etwas über die Bestellnummern erfährt.
- `demo/demo.ts` — die eine Vorführung `pnpm demo` (Abschnitt 4).
- `seed/seed.ts` + `seed/run-seed.ts` — das **Testdaten-Kommando** `pnpm seed` für die Vorführung am Gerät: setzt die lokale Datenbank zurück und legt ein erfundenes Restaurant an (Karte mit Artikelnummern, Liefergebiet, Personen mit festen PINs, ein Tablet) über die echten Kern-Befehle. Die Bestellungen decken alle Zustände ab: **zwei KI-Bestellungen** vom Telefon (`channel='voice'`, unquittiert — damit die Spalte „Quittieren" und der Hinweis „+ 1 weitere" zu sehen sind), die Hand-Bestellungen wie an der echten Tür schon quittiert, offene Abholung/Mitnehmen, gelieferte, übergebene, stornierte, eine **„nie abgeholt"** (Schwund, Ende mit Pflichtgrund) und eine absichtlich **unvollständige** Lieferung (die Adresse wird nachträglich entfernt), damit die Übersicht den „unvollständig"-Hinweis zeigen kann. Das Geräte-Token erscheint einmal im Klartext, gespeichert ist nur der Hash. Destruktiv — nur lokal.

### `apps/web-staff` — die Annahme-App

- *Wofür:* Die erste **Oberfläche** von fluvo — die App, die das Annahme-Personal im Browser eines Tablets öffnet. Der **Anmelde-Weg** ist fertig, und die **Bestellübersicht** dahinter zeigt jetzt die echten Bestellungen; sie folgt dem Prototyp `annahme-uebersicht`.
- *Was drin ist:*
  - `index.html` + `src/main.tsx` — die Seite ohne Inline-Skript (damit die strenge CSP greift) und der Einstieg (hängt die App an, legt das letzte Netz darum).
  - `src/App.tsx` — der **Weg vor der Übersicht** als ein Bildschirm je Lage: Laden, Verbindungsfehler, **Tablet einrichten**, „neuen Code übernehmen?", „Gerät nicht eingerichtet", **„Wer arbeitet jetzt?"** (Namensliste), **PIN-Ziffernfeld** und die angemeldete Lage, die die Übersicht trägt. Die Anmeldeseite dient bei bestehender Sitzung auch als **Personenwechsel** (wer ist angemeldet, Abmelden, zurück zur Übersicht). Jeder Fehler ist ein sichtbarer Hinweis mit „Erneut versuchen".
  - `src/Shell.tsx` — die **angemeldete Hülle**: Kopf mit Wortmarke, Restaurant · Geschäftstag · Uhrzeit (Stand beim Laden, nicht die Uhr des Geräts) und rechts „+ Lieferung/Abholung/Mitnehmen" als „Bald"; in der Mitte die Übersicht; unten die Navigationsleiste. Liegt ein Blatt oder eine Rückfrage offen, macht die Hülle Kopf und Leiste **inert** (für Tastatur und Vorleser unsichtbar).
  - `src/NavBar.tsx` — die untere Leiste: „Bestellungen", „Heute" (als „Bald") und die **Person** (führt zum Personenwechsel, dort auch Abmelden — der Kopf hat keinen Abmelden-Knopf).
  - `src/ComingSoon.tsx` — ein **echter Knopf für noch nicht Gebautes** mit sichtbarer Marke „Bald"; beim Drücken sagt eine höfliche Vorleser-Ansage „Diese Funktion kommt bald." — statt den Knopf wegzulassen oder tot auszugrauen.
  - `src/orders/OrdersView.tsx` — die **Übersicht als Ganzes** und zugleich die **Befehls-Zentrale**: lädt beim Öffnen, auf Knopfdruck „Neu laden" und wenn die Seite wieder sichtbar wird (kein Dauer-Polling bis zum Live-Kanal). Sie steuert die Ebenen (Blatt → Rückfrage → Grund-Blatt) und wie jeder Befehl (Quittieren, Beenden, Stornieren) abläuft: Solange einer läuft, ist die Bestellung als **„beschäftigt"** markiert („Bitte warten", die anderen Befehlsknöpfe sind gesperrt — so kann niemand doppelt tippen); ein Befehl wirkt nur auf seiner eigenen Ebene; danach wird die Liste **immer neu geladen** (ein noch laufender älterer Abruf wird überholt); dann kommt die kurze Bestätigung (Toast), und der **Fokus** springt nach einem Zeilen-Quittieren auf den nächsten Knopf, damit man flüssig weiterarbeitet. Dazu die Hinweise „gekürzt"/„unvollständig", der Fuß und jeder Fehlerweg; eine abgelaufene Sitzung reicht sie nach oben zur Anmeldung. **Ehrlich:** die Datei ist mit rund 900 Zeilen zu groß geworden; ein Umbau, der die Befehls-Logik in einen eigenen Baustein (Hook `useOrderCommands`) auslagert, ist als Nächstes geplant.
  - `src/orders/needs-ack.ts` — **die eine Regel „muss quittiert werden"**: genau dann, wenn das Häkchen vom Server fehlt — der Kanal spielt keine Rolle. Sie steht nur hier, damit Spalten, Leiste und Blatt nie unterschiedlich urteilen; ein eigener Wächter-Test schlägt an, wenn die Regel anderswo nachgebaut wird.
  - `src/orders/OrderColumns.tsx` — die **drei Spalten**: zuerst „Quittieren" (jede unquittierte Bestellung steht **nur** dort, nicht doppelt, mit eigenem Quittieren-Knopf), dann nach Bestellart Lieferungen sowie Abholung/Mitnehmen (im Piloten gibt es nur einen offenen Zustand); jede Zeile mit Nummer, Name, Summe, Adresszeile, Eingangszeit und dem **Statusknopf** zum Beenden.
  - `src/orders/NowBar.tsx` — die **Jetzt-Leiste**: die erste noch nicht quittierte Bestellung (Reihenfolge des Servers) mit **großer Eingangszeit**, Nummer, Art und Adresszeile — kein Name, kein Preis —, einem echten Knopf **„Quittieren"** (ein Tipp, keine Rückfrage, weil nur ein Häkchen gesetzt wird) und „Ansehen"; warten mehr, steht darunter „+ N weitere zu quittieren"; sonst „Alles im Fluss". Die Leiste klebt beim Scrollen oben und meldet ihre Höhe an die Seite, damit ein per Tastatur angesteuerter Knopf nie darunter verschwindet.
  - `src/orders/OrderDetailSheet.tsx` — das **Detail-Blatt** (modal, Escape, Tipp daneben schließt): Wellen-Status (nach dem Quittieren „Quittiert · Bon noch nicht gedruckt"), Positionen mit Artikelnummer und Notiz, Kunde mit Adresse, Summen und die Aktionen — bei einer unquittierten Bestellung ist **Quittieren die Haupt-Aktion**. Lädt das Detail selbst und zeigt jeden Fehlerweg; nach einem Befehl lädt es sich **still** nach: scheitert dieses Nachladen, bleibt das Gezeigte stehen statt einer Fehlerfläche.
  - `src/orders/ConfirmAdvanceDialog.tsx` — die **Rückfrage** vor dem Beenden („Bestellung 0412 als geliefert beenden?"); Fokus auf der harmlosen Wahl „Abbrechen", kein „Rückgängig" (Regel 4).
  - `src/orders/CancelSheet.tsx` — das **Grund-Blatt** fürs Stornieren und „nie abgeholt / nicht zugestellt": Grund aus festen Knöpfen (Pflicht), Freitext nur bei „Sonstiges" mit dem Hinweis, keine Personendaten einzutragen; der Knopf bleibt gesperrt, bis ein Grund gewählt ist.
  - `src/orders/Toast.tsx` — die kurze Bestätigung nach einem Befehl (ohne „Rückgängig"), die nach wenigen Sekunden verschwindet.
  - `src/api/http.ts` — der **gemeinsame Transport** für beide Drähte: schickt die Anfrage same-origin und stoppt nach einem **Zeitlimit** (10 Sekunden). Das Zeitlimit gilt für die ganze Antwort, auch fürs Lesen ihres Inhalts — vorher konnte ein Server, der nur den Anfang schickt und dann hängt, die App unbegrenzt warten lassen; mit der neuen Befehlssperre hätte das alle Knöpfe blockiert (betraf auch die Anmeldung). Aus jedem Stolperer wird ein klares Ergebnis („Zeit abgelaufen", „keine Verbindung", „Fehler"), geworfen wird nichts.
  - `src/api/orders.ts` — der **Draht zum Server für die Übersicht** (nutzt `http.ts`): `listOrders`, `getOrderDetail` zum Lesen und `acknowledgeOrder`/`advanceOrder`/`cancelOrder` als Befehle, jeweils mit **Idempotenz-Schlüssel**, jede Antwort mit Zod geprüft, je Status ein klares Ergebnis (auch „Konflikt"), nie etwas geworfen. In der Adresse steht höchstens die Bestell-ID (Regel 8).
  - `src/icons.tsx` — die gemeinsamen Symbole und die Wortmarke (alle dekorativ, der Name steht im Text); Farben über CSS statt als Attribut (strenge CSP).
  - `src/orders/end-actions.ts` — welcher Statusknopf zu welcher Art gehört, die Befehlssperre („Bitte warten, ein Befehl läuft.") und die **Rückmeldetexte** je Ergebnis — darunter der ehrliche Satz für den Fall, dass die Antwort ausbleibt: „Unklar, ob die Änderung angekommen ist — die Liste wird neu geladen." (dann werden Liste und Blatt neu geholt, statt Erfolg oder Misserfolg zu behaupten), „war bereits beendet" und ein „Das darfst du nicht" ohne sinnloses „Erneut versuchen".
  - `src/orders/reason-options.ts`, `reason-labels.ts`, `status-labels.ts`, `format.ts`, `order-url.ts` — **reine Zuordnungen und Anzeige-Helfer**: welche Gründe die Annahme anbietet, Grund- und Status-Codes als deutscher Text, Geld/Uhrzeit/Adresse formatiert (nie gerechnet — Regel 5), und die Bestell-ID in der Adresse (`?order=<uuid>`, geprüft gegen das Lese-Schema, damit die Zurück-Taste das Blatt schließt). Die Zuordnungen sind `Record` über die Schema-Unions — fehlt ein Fall, meldet es der Typprüfer; ein Test prüft es zusätzlich.
  - `src/api/auth.ts` — der **Draht zum Server für das Anmelden**: ruft `/api` über den gemeinsamen Transport `http.ts` (mit **Zeitlimit**), prüft jede Antwort mit Zod und macht daraus ein klares Ergebnis. Geräte-Code und PIN nur im Body (Regel 8).
  - `src/device-token.ts` — merkt sich den **Geräte-Code** im `localStorage`; liest ihn aus dem Einrichtungs-Link (nur im `#`-Teil, der nie in Server-Logs landet) und wirft ihn weg, sobald der Server das Gerät nicht mehr kennt.
  - `src/ErrorBoundary.tsx` + `src/zod-jitless.ts` (+ `packages/schemas/src/zod.ts`) — das **letzte Netz** (statt weißer Seite die Karte „Etwas ist schiefgelaufen", geloggt nur der Fehlertyp) und die **Zod-Browser-Einstellung** (`jitless`): unter der strengen CSP darf kein Code „aus dem Nichts" entstehen — als Allererstes gesetzt, bevor eine Datenform entsteht.
  - `src/styles.css` + `src/fonts/` — binden die Hausschrift **Nunito** (eigene Dateien, **nie bei Google geholt**) und das Design-System „Fokus" ein; eigenes CSS nur fürs Layout, keine zweite Kopie der Farbwerte.
  - `src/pwa/` + `vite.config.ts` — die **PWA** (der **Service Worker** speichert nur die App-Hülle, nie Bestelldaten — ADR 0013) und die Bau-Einstellungen (React, PWA-Werkzeug, die Abkürzung `@fluvo-ds` auf das Design-System unter `docs/` statt einer Kopie, Regel 9). `__fixtures__/…` prüft die Importregeln.
- *Starten:* `pnpm --filter @fluvo/web-staff dev` im Entwicklungsbetrieb; `pnpm serve` baut und liefert die App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas` und npm, nie den Kern — maschinell gesichert); Regel 3 und 4 (ob etwas quittiert werden muss, sagt das Häkchen vom Server, nicht der Kanal; die App zeigt Zustände nur an und schaltet nichts zurück); Regel 5/10 (keine Preise, keine Rechte im Browser); Regel 8 (kein Geräte-Code, keine PIN in Adresse oder Log); Regel 9 (Farben und Bausteine nur aus dem Design-System).

### `packages/core` — der Kern

- **Preise & Karte:** `price.ts` (Positionssumme, Warenwert, Steuer je Position in Cent), `variants.ts` (jeder Artikel mindestens eine Größe), `order-pricing.ts` (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen), `menu-item-commands.ts` (Kartenpflege; die optionale **Artikelnummer** ist je Restaurant eindeutig, eine Dublette → `item_number_taken`), `menu-item-suggestions.ts` (**Artikelsuche**: zuerst Nummern, dann Namen am Wortanfang; nur Vorschläge).
- **Bestellung annehmen:** `create-order.ts` (`createOrder` — der eine Eingang; eine Wiederholung mit bekanntem Idempotenz-Schlüssel gibt die vorhandene Bestellung zurück; ob die Bestellung schon als **quittiert** gilt, gibt die Eingangsschicht mit — ohne Angabe ist sie unquittiert —, und das erste Ereignis `order.created` hält es fest, damit es später nachvollziehbar ist), `order-lines.ts` (löst Positionen gegen die Karte auf und **friert** je Position Name, Preis, Steuersatz **und Artikelnummer** ein — in `order_items.item_number_snapshot`), `delivery-terms.ts`, `zone-assignment.ts` („genauer gewinnt", sonst „mehrdeutig"), `opening-hours-rule.ts`, `business-date.ts` (`businessDateFor` bestimmt den Geschäftstag, `businessDayBoundsUtc` die UTC-Grenzen — korrekt auch über die Zeitumstellung), `order-item-notes.ts` (Positionsnotizen; der Text landet nie im Ereignis).
- **Lesewege der Übersicht:** `order-reads.ts` — reine Server-Entscheidung, drei Abfragen: `readTodayOrders('open')` listet alle offenen Bestellungen (ältester Geschäftstag zuerst, über alle Tage), `readTodayOrders('done')` die am heutigen Geschäftstag beendeten („erledigt heute", aus dem Ereignis-Log: zählt, wessen **jüngstes** Endereignis heute liegt), `readOrderDetail` die aktuelle Fassung mit Positionen, Kundendaten und Lieferung. Ein lückenhafter Beleg (Lieferung ohne Adresse, Endzustand ohne Ereignis, Grund passt nicht) kippt die Liste nicht, sondern kommt als personenfreier **„unvollständig"**-Eintrag (nur ID, Nummer, Geschäftstag, Problemart); das Detail bricht dann laut ab. Mehr Treffer als die Obergrenze (`ORDER_LIST_LIMIT`, 500) → Liste **gekappt** (`truncated`); gekappt werden dann die ältesten, die **neuesten** bleiben (die Anzeige reiht sie weiter ältester Tag zuerst). Nur der Grund-Code erscheint, nie der Freitext.
- **Quittieren:** `acknowledge-order.ts` (`acknowledgeOrder`) — setzt das **Häkchen** „gesehen" am Bestellkopf und schreibt genau ein Ereignis `order.acknowledged` (nur wer, keine weiteren Daten). Es ist bewusst **kein Status**: die Bestellung bleibt offen, die Zustandsmaschine bleibt unberührt. Wirkt nur bei **offenen** Bestellungen des **eigenen** Restaurants (eine fremde ist wie unbekannt); ein **zweiter Tipp ist harmlos** — er ändert nichts und schreibt kein zweites Ereignis, auch wenn zwei Personen gleichzeitig tippen (die Bestellung wird dafür kurz gesperrt, wie ein Tisch, an dem gerade jemand schreibt). Eine schon beendete, nie quittierte Bestellung lässt sich nicht mehr quittieren. Der Befehl schaut nie auf den Kanal (Regel 3).
- **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine an einer Stelle), `order-state-write.ts` (Status + genau ein Ereignis), `advance-order.ts`, `cancel-order.ts` (Storno als eigener Pfad), `amend-order.ts` (jede Änderung = neue Fassung; bei neuer Positionsliste müssen bestehende Notizen mitgeschickt werden), `record-reprint-decision.ts`.
- **Geld am Tresen** *(ruht, ADR 0033 — getestet, aber ohne Aufrufer)*: `begin-shift.ts`, `record-collection.ts`, `settle-shift.ts`, `confirm-settlement.ts` und ihre Regeln. Weiter **in Betrieb**: `close-business-day.ts` — der geldfreie Tagesabschluss prüft nur „keine fällige Bestellung mehr offen", offene Schichten blockieren nicht mehr.
- **Anmeldung:** `pin-hash.ts` (PIN als Fingerabdruck via `scrypt`), `register-device.ts`, `sign-in.ts` (Sperre vor PIN-Prüfung, 5 Fehlversuche → 5 Minuten; öffnet **keine Schicht**, ADR 0036 — nur das Ereignis `staff.signed_in`), `sign-out.ts`, `session-reads.ts` (die zwei Anmelde-Lesewege: `listPeopleForDevice` leitet aus dem Geräte-Token das Restaurant ab und liest nur dessen **aktive** Personen, `readSessionHead` liest zur Sitzung Person, Restaurantname, Zeitzone und Geschäftstag).
- **Verwaltung:** `create-invitation.ts`, `redeem-invitation.ts` (Einlösen in einer Transaktion, keine Sitzung aus dem Link), `create-staff-user.ts` (legt nur `annahme` an), `set-staff-pin.ts`, `deactivate-user.ts` (ein Inhaber nie: `last_owner`), `revoke-device.ts`.
- **Straßenvorschläge:** `street-suggestions.ts` (nur Straßen aus den Liefer-PLZ des eigenen Restaurants; mindestens zwei Zeichen, höchstens 50 Treffer; entscheidet nie übers Liefergebiet).
- **Gemeinsam:** `deps.ts` (Uhr, ID-Erzeuger und Zufall werden hereingereicht), `sql-helpers.ts`.

### `packages/schemas` — die Datenformen

Die eine Beschreibung jeder Datenform (Zod); der Typ wird daraus abgeleitet, keine handgeschriebene Kopie. Grundformen (`money.ts` mit `Cents`, `order-event.ts` — die Liste aller Ereignisarten, darunter `order.acknowledged` —, `actor.ts`, `idempotency-key.ts`, `search-normalize.ts` — die eine Such-Vereinheitlichung für Artikel- und Straßensuche), Karte und Bestellung (`menu.ts`, `create-order.ts`, `order-status.ts` …), Quittieren (`acknowledge-order.ts`: Eingabe nur Bestell-ID plus das, was der Server setzt; Antwort „quittiert, geändert ja/nein" oder einer von drei Fehlern — eine Zeitwahl gibt es bewusst noch nicht), Ändern und Tresen, Anmeldung und Verwaltung, Straßenliste (`street.ts`, `street-csv.ts`). `src/http/route-bodies.ts` sind die **engeren Anfrage-Formen** der Routen: ohne die Felder, die der Server aus der Sitzung setzt, und strikt — ein Fremdfeld ist ein Formfehler. `src/http/session-reads.ts` beschreibt die Anmelde-Lesewege (Anfrage *und* Antwort, weil die App sie prüft): `PersonForDevice` trägt nur Name und Rolle, `SessionInfo` Person, Restaurant und Zeit, nie Rufnummer, PIN oder Token. `src/http/order-reads.ts` beschreibt die Bestellübersicht; **Regelchecks** schließen unmögliche Kombinationen aus (Adresse nur bei Lieferung; Endzeit und Grund-Code genau zum Endzustand) — der Server kann keine widersprüchliche Antwort senden, die Listen-Adresse trägt keine PLZ. `src/zod.ts` reicht nur die nackte Zod-Instanz nach außen, damit die App ihre Browser-Einstellung setzen kann, bevor eine Datenform entsteht.

### `packages/db` — der Datenbank-Zugang

- `src/with-tenant.ts` — **die eine Tür**: Transaktion öffnen, `SET LOCAL app.tenant_id`, dann erst arbeiten.
- `src/pool.ts` — Verbindungsverwaltung, bewusst nicht nach außen gegeben.
- `src/append-order-event.ts` — der Schreiber fürs Protokoll: lückenlose `seq` je Bestellung, Doppel am Idempotenz-Schlüssel erkennen.
- `src/auth-resolvers.ts` — die Durchreiche „Token → Restaurant" über den **Lookup-Modus** (nur lesen, nur ohne gesetztes Restaurant).
- `src/schema/` und `migrations/0000…0016` — Tabellen und ihre Bauschritte. Jede Migration setzt in derselben Datei Zeilen-Sicherheit, Policy und spaltengenaue Rechte; nirgends DELETE für die Laufzeitrolle. Die jüngsten Schritte geben `order_items` die eingefrorene Artikelnummer (`item_number_snapshot`), legen einen **Teilindex** auf `order_events` nur für die vier Endereignisse — damit „erledigt heute" schnell bleibt — und erlauben der Laufzeitrolle, in `orders` **genau eine Spalte** zu setzen: das Quittier-Häkchen `acknowledged` (`0016_order_acknowledged_grant.sql`; die Spalte selbst gab es schon). Besonderheiten: `orders` ist der veränderliche Kopf neben den unveränderlichen Fassungen (`order_revisions`, `order_items`); Personendaten getrennt in `order_customer_details` und `order_item_notes` (löschbar, Klasse a); `streets` ist die gemeinsame Straßenliste ohne `tenant_id` (ADR 0029); `users` sichert per Index „genau ein aktiver Inhaber".
- `src/maintenance/` — der Wartungs-Eingang `@fluvo/db/maintenance` (Straßen-Import als Migrator); Laufzeitcode darf ihn nicht importieren.
- `test/helpers/` — als `@fluvo/db/testing` nach außen gegeben (Datenbank zurücksetzen, Seeds); Produktionscode darf sie nicht benutzen.

### `packages/modules` — die Fachmodule

Noch kein Modul. Es gibt nur die Grenzregel (ein Modul importiert nur `core`, `schemas`, `db`) mit absichtlich richtigen und falschen Beispielen und ihrem Test (Regel 2).

---

## 4. Die Vorführung

`pnpm demo` (Skript `apps/api/demo/demo.ts`) zeigt den ganzen heutigen Ablauf am Stück in 21 Schritten, nur mit erfundenen Daten, prüft jeden Schritt selbst und zeigt nur gekürzte IDs. **Voraussetzung:** Docker läuft (`pnpm db:up`), `.env` ist angelegt. Das Skript **setzt die lokale Test-Datenbank zurück** — nie gleichzeitig mit `pnpm test:db`.

1–6. Der Betreiber stellt die Inhaber-Einladung aus; der Inhaber löst sie ein (ein zweites Einlösen und eine abgelaufene Einladung werden abgelehnt, ohne den Link zu verraten), meldet sich an, legt einen Mitarbeiter mit PIN an und registriert das Tablet.
7–9. Ohne Anmeldung keine Bestellroute (401); falscher PIN sperrt nach fünf Versuchen für fünf Minuten; die Anmelde-Lesewege (Namensliste nur aktiver Personen, unbekanntes/widerrufenes Gerät → 401; Anmelden ohne Schicht; „wer ist angemeldet?").
10–14. Der Mitarbeiter legt eine Abholbestellung an und **übergibt sie ohne Geld**; Zugriff auf ein fremdes Restaurant → 404; Storno aus dem Endzustand nur durch den Inhaber; die Kassier-Wege antworten 404, der Tag schließt ohne fällige offene Bestellung.
15–17. Der Inhaber widerruft das Tablet, kann sich nicht selbst aussperren, und nach dem Abmelden ist das Cookie wertlos.
18–19. Straßenvorschläge nur aus dem eigenen Liefergebiet (zweiter Import legt nichts doppelt an); Artikelnummer eindeutig je Restaurant, Suche nach Nummer und Name, die Notiz übersteht eine Änderung und steht nie im Protokoll.
20. Bestellübersicht über die Routen: offene Liste (auch Vortage), „erledigt heute" (Endzustand und Grund als Code), ein Detail; eine fremde Bestellung taucht nie auf, auch nicht über ihre ID; die Ausgabe nennt nur „Adresse vorhanden", nie Name oder Straße.
21. Quittieren: eine KI-Bestellung steht zunächst unquittiert in der Liste; ein Tipp quittiert sie (Status bleibt, genau ein Ereignis), ein zweiter Tipp ist wirkungslos, eine beendete Bestellung lässt sich nicht mehr quittieren, eine fremde ist wie unbekannt (404).

**Am Gerät:** `pnpm seed` füllt die Datenbank, `pnpm serve` baut die App und startet den echten Server — so lässt sich die App über HTTPS auf einem Tablet öffnen: anmelden, die Bestellübersicht mit drei Spalten, Jetzt-Leiste und Detail-Blatt sehen, die beiden KI-Bestellungen quittieren und eine Bestellung über die Statusknöpfe beenden oder stornieren. Vorher den Browser-Zwischenspeicher leeren: der Service Worker liefert sonst womöglich noch die alte App-Fassung aus (offene Frage Q63).

---

## 5. Die Sicherheitsnetze

`pnpm check` lässt alle Prüfungen nacheinander laufen; dieselbe Kette läuft bei GitHub für jeden Pull Request. Was die Netze beweisen:

- **Mandantentrennung:** ein Zwei-Restaurant-Test je Tabelle, Route und Befehl; ein Katalog-Test prüft **jede** Tabelle auf Zeilen-Sicherheit mit `FORCE` und `tenant_id` in der Policy; eine Rechte-Matrix schreibt je Tabelle fest, was die Laufzeitrolle darf.
- **Unveränderlichkeit:** Ändern oder Löschen im Protokoll und in den Fassungen scheitert an den Rechten.
- **Anmeldung und Tokens:** Lookup per Token zeigt bei gesetztem Restaurant keine fremde Zeile; PIN-Sperre je Gerät und Person; Einladung nur einmal einlösbar, auch bei gleichzeitigem Doppel-Einlösen; die Namensliste zeigt nur aktive Personen des eigenen Restaurants, ein unbekanntes Gerät bekommt generisch 401.
- **Drossel:** zu viele Anmelde- oder Listen-Versuche je Gerät enden mit 429; der Speicher bleibt auch bei einer Flut unbekannter Token begrenzt (Verdrängung, globaler Deckel), die Deckel-Warnung trägt keine Personendaten.
- **Bestellübersicht:** die Listen zeigen nur das eigene Restaurant (Zwei-Restaurant-Test), ein fremdes oder unbekanntes Detail gibt dasselbe 404; ein lückenhafter Beleg erscheint als „unvollständig" und kippt die Liste nicht; „erledigt heute" folgt dem jüngsten Endereignis und der Tagesgrenze; die Lese-Schemas weisen jede widersprüchliche Antwort zurück.
- **Quittieren:** Kern-Tests (`packages/core/test/acknowledge-order*.db.test.ts`, `create-order-acknowledged.db.test.ts`) beweisen: Häkchen plus genau ein Ereignis, Status unverändert; zweiter Tipp ohne Wirkung; beendete Bestellung abgelehnt; eine Bestellung des anderen Restaurants lässt sich weder sehen noch quittieren (Zwei-Restaurant-Test); zwei gleichzeitige Tipps ergeben nur ein Ereignis (Nebenläufigkeit); `createOrder` übernimmt das Häkchen nur von der Eingangsschicht. Die Rechte-Matrix in `packages/db/test/` hält fest, dass die Laufzeitrolle in `orders` nur diese eine zusätzliche Spalte setzen darf. Der Routen-Test `apps/api/test/orders-acknowledge.db.test.ts` prüft die Antworten (200, 404 für fremd/unbekannt/ungültig, 409 für beendet, Formfehler); `orders-create.db.test.ts` prüft, dass eine Hand-Bestellung quittiert ankommt und der Körper „quittiert" nicht mitschicken darf. In der App sichern `needs-ack.test.ts` (plus der Wächter `apps/web-staff/test/needs-ack-single-source.test.ts`), `OrderColumns.test.tsx`, `NowBar.test.tsx`, `OrdersView.acknowledge.test.tsx` und `OrdersView.acknowledge-flow.test.tsx` die Spalten, die Leiste, die Sperre während eines Befehls, das Neuladen, den unklaren Ausgang und den Fokus; `api/orders.test.ts` den Quittier-Draht und `api/auth.test.ts` das Zeitlimit auch beim Lesen der Antwort.
- **Geld und Preise:** Summen in Cent, Obergrenzen, kein stilles 0 € bei fehlendem Aufpreis.
- **Idempotenz und Wettläufe:** gleichzeitige Wiederholungen erzeugen nie eine zweite Bestellung.
- **Regeln im Code:** Modulgrenzen (auch die Oberflächen-Regel: App nie den Kern, kein Node-Baustein im Browser-Code), kein Test-Code im Produktionscode, kein Wartungs-Eingang zur Laufzeit, keine Prozess-Spuren in Kommentaren.
- **Herkunftsprüfung:** eine schreibende Anfrage von einer fremden Seite → 403; Server-zu-Server ohne Herkunfts-Signal läuft durch.
- **Die Oberfläche im echten Browser:** Ende-zu-Ende-Tests (`e2e/`, `pnpm test:e2e`) starten den echten Server mit Seed-Daten und prüfen in Chromium, dass die App lädt, die strenge CSP ohne Verstoß trägt, ihren Service Worker anmeldet und nach axe barrierefrei ist. `anmelden.spec.ts` trägt den **ganzen Anmelde-Weg** (einrichten, anmelden, nach Neuladen noch angemeldet, abmelden, falscher PIN bis zur Sperre, abgelaufene Sitzung, Ladefehler). `uebersicht.spec.ts` trägt die **Bestellübersicht**: Kopf, die drei Spalten (unquittierte KI-Bestellungen nur in „Quittieren", Hand-Bestellungen in ihrer Art-Spalte), Jetzt-Leiste mit Quittieren, die klebende Leiste verdeckt keinen Knopf, ein Statusknopf → Rückfrage → Bestätigung → Bestellung verschwindet, das Detail-Blatt mit Wellen-Status und das Stornieren über die Grund-Knöpfe, „Bald" in Fuß und Leiste, in der Adresse nur die UUID — alles auch im hellen und dunklen Thema, bei 360 px ohne seitliches Scrollen und mit großen Tippzielen (Mutationstests laufen gegen einen frischen Seed). Bausteintests prüfen zusätzlich jede Lage und jeden Fehlerweg ohne echten Server (Ergebnis je Antwort, Zeitlimit, kein Doppel-Befehl, verschachtelte Blätter, letztes Netz bei Absturz).

Bewusst offen (von Sirat akzeptiert): ein über mehrere Server geteilter Rate-Limit (die Drossel wirkt heute nur je Serverprozess) und die Fehler-Sichtbarkeit (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand: [roadmap.md](roadmap.md) und [AP-Übersicht](arbeitspakete/README.md). An der Annahme-App steht als Nächstes der Umbau von `OrdersView.tsx` (Befehls-Logik in einen eigenen Hook) an; danach fehlen die Vorleser-Ansage neu eintreffender Bestellungen (AP-067), eine **Zeitwahl** beim Quittieren, die eigene Seite **„Heute"** mit Suche (AP-072) und das **Bestellen von Hand** in der App (AP-070) — dort stehen diese Ziele heute als „Bald". Darüber hinaus fehlt eine **Oberfläche für die Stammdaten** (Personen, PINs, Geräte legt heute nur der Server an), der Telefon-Anschluss, die Zwischenschritte der Zustandsmaschine, die Vorbestellung, der Löschweg für Personendaten und die Härtung vor dem Internet (ein über mehrere Server geteilter Rate-Limit, Fehler-Sichtbarkeit).

---

## 7. Glossar

- **Akteur (Actor)** — wer ein Ereignis ausgelöst hat, immer als reine ID, nie als Name.
- **Append-only** — nur Anfügen erlaubt: schreiben ja, ändern oder löschen nein.
- **Artikelnummer (item_number)** — optionale Kennung eines Artikels als Text („23a"), eindeutig je Restaurant ohne Groß/klein.
- **Aufpreis je Größe** — was ein Extra an einer bestimmten Größe kostet; erst Extra × Größe hat einen Preis.
- **axe / Barrierefreiheit** — automatische Prüfung, ob die Oberfläche für Vorleser und Tastatur bedienbar ist (WCAG A/AA).
- **„Bald" / kommt bald** — ein noch nicht gebautes Ziel wird als echter, bedienbarer Knopf mit der Marke „Bald" gezeigt statt weggelassen; beim Drücken sagt der Vorleser „kommt bald".
- **Befehlssperre (busy)** — solange ein Befehl zu einer Bestellung läuft, ist sie als „beschäftigt" markiert und die anderen Befehlsknöpfe sind gesperrt („Bitte warten"); verhindert Doppel-Tipps.
- **Betreiber-Schlüssel** — geheimer Schlüssel aus der Umgebung; sichert nur die erste Einladung und den Inhaber-Reset.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **CI** — GitHub lässt bei jedem Pull Request und jedem Push auf `main` `pnpm check` gegen eine frische Datenbank laufen.
- **Content-Security-Policy (CSP)** — Regel an den Browser, nur Inhalte aus eigenen Quellen zu laden; sperrt eingeschmuggelten Fremdcode aus.
- **Cookie (HttpOnly)** — Wert, den der Browser automatisch mitschickt; dort liegt das Sitzungs-Token, fremder Seiten-Code kann es nicht lesen.
- **CORS** — welche fremde Web-Herkunft zugreifen darf; bei fluvo eng, Standard leer.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal (Regel 3).
- **CSRF / Herkunftsprüfung (origin check)** — Schutz davor, dass eine fremde Webseite eine schreibende Anfrage im Namen des Tablets auslöst; bei fremdem Herkunfts-Signal 403.
- **Design-System „Fokus"** — die eine Mappe mit Farben und Bausteinen für alle Oberflächen (unter `docs/`); die App liest sie direkt, ohne zweite Kopie (ADR 0032, Regel 9).
- **Drossel (Rate-Limit)** — eine Zählung im Arbeitsspeicher, die zu viele Versuche je Gerät auf den offenen Anmelde-Wegen bremst (429), ohne IP oder Token zu speichern; nur je Serverprozess.
- **Einfrieren / eingefroren** — Name, Preis, Steuersatz und Artikelnummer werden beim Anlegen an die Position geschrieben (`item_number_snapshot`); spätere Kartenänderungen ändern den Beleg nicht.
- **Einladung** — einmaliger, 7 Tage gültiger Link, mit dem der Inhaber Handy und Code einrichtet; Token nur als Fingerabdruck, keine Sitzung aus dem Link.
- **Ende-zu-Ende-Test (Playwright)** — Prüfung im echten Browser gegen den echten Server, die den ganzen Weg testet, nicht nur ein Einzelteil.
- **Ereignis / Event-Log (order_events)** — das Bestellbuch, jedes Ereignis eine neue, nie veränderte Zeile; zugleich GoBD-Nachweis.
- **Extra (menu_option)** — Zusatz zu einem Gericht; der Preis hängt an Extra × Größe.
- **Fassung (revision)** — Stand einer Bestellung; jede Änderung schreibt eine neue Fassung.
- **Fingerabdruck (Hash)** — Einwegzahl aus einem Geheimnis: prüfbar, aber nicht zurückrechenbar.
- **fluvo_app / fluvo_migrator** — die Laufzeitrolle (besitzt nichts, kann die Zeilen-Sicherheit nicht umgehen) und der Bauleiter (dem die Tabellen gehören).
- **Geschäftstag / Tagesgrenze** — bis zur Tagesgrenze (Standard 04:00) zählt eine Bestellung zum Vortag.
- **gekappt (truncated)** — eine Liste war länger als die Obergrenze (500); die Antwort trägt dann `truncated: true`.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Grund-Blatt / Grund-Knöpfe** — das Blatt, auf dem die Annahme beim Stornieren oder Beenden einen Grund aus festen Knöpfen wählt (Pflicht); Freitext nur bei „Sonstiges", ohne Personendaten.
- **HTTPS / TLS** — verschlüsselte Verbindung; Cookie und Service Worker am Tablet verlangen sie; ohne TLS lauscht der Server nur lokal.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt ausgelöste Aktion erkannt und wirkungslos wird.
- **inert** — eine Oberflächen-Ebene wird für Tastatur und Vorleser unsichtbar gemacht, solange ein Blatt oder eine Rückfrage darüber liegt; so wandert der Fokus nicht hinter den Schleier.
- **Hook** — in React ein wiederverwendbarer Baustein für Logik ohne eigenes Aussehen; dorthin soll die Befehls-Logik aus `OrdersView.tsx` umziehen.
- **Jetzt-Leiste (NowBar)** — die klebende Leiste oben in der Übersicht mit der ersten noch nicht quittierten Bestellung und einem Quittieren-Knopf; zeigt die Eingangszeit groß, aber keinen Namen und keinen Preis.
- **jitless** — eine Zod-Einstellung, die verhindert, dass Zod im Browser Code „aus dem Nichts" erzeugt; nötig, weil die strenge CSP genau das sperrt.
- **Lint** — Prüfung des Programmtexts auf gefährliche Muster (z. B. ein vergessenes `await`).
- **Live-Region** — ein unsichtbarer Bereich, dessen neuer Text vom Vorleser angesagt wird (z. B. „kommt bald" oder der Hinweis nach dem Neuladen).
- **localStorage / Geräte-Code** — der Browser-Speicher am Tablet, in dem der Geräte-Code liegt (übersteht einen Neustart); der Code allein öffnet keine Sitzung.
- **Lookup-Modus** — die eng umrissene Leseausnahme, mit der ein Token sein Restaurant ableitet; nur ohne gesetztes Restaurant, nie schreibend.
- **MailProvider / Null-Adapter** — die Steckdose für den Versand; der Pilot-Adapter verschickt nichts, ein echter Dienst wäre ein Adaptertausch (Regel 10).
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Programmierfehler allein zeigt nie fremde Daten.
- **Merkmenge (seen-once)** — eine gedeckelte Liste im Arbeitsspeicher „schon einmal gemeldet?", damit ein dauerhaft lückenhafter Beleg nur einmal je Serverprozess geloggt wird statt bei jedem Abruf.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Nunito** — die Hausschrift der Annahme-App; eigene Datei in der App, nie bei Google geholt (Datenschutz).
- **Obergrenzen** — gegen Tippfehler: 99 Stück/Position, 50 Positionen, 1 000 € Einzelpreis, 10 000 € Gesamtsumme.
- **OpenStreetMap / Overpass** — freie Weltkarte und ihre Abfrage-Schnittstelle, aus der die Straßenliste stammt (Lizenzfrage Q57).
- **Personendaten (order_customer_details, order_item_notes)** — Name, Telefon, Adresse, Notizen in eigenen Tabellen; nie im Protokoll, später löschbar.
- **Personenwechsel** — die Anmeldeseite dient bei bestehender Sitzung auch dazu, die angemeldete Person zu wechseln oder sich abzumelden; sie wird über die Person in der unteren Leiste geöffnet.
- **PIN** — 4–6 Ziffern für die Anmeldung am registrierten Gerät; nur als Fingerabdruck, Sperre nach 5 Fehlversuchen.
- **`pnpm check`** — der eine Befehl für alle Prüfungen: Typen, Lint, Prozess-Spuren, Modulgrenzen, Formatierung, schnelle Tests, Datenbank-Tests.
- **PWA (Progressive Web App)** — eine Web-App, die sich wie eine installierte App öffnen lässt; mit Symbolen, Steckbrief und Service Worker.
- **Quittieren (acknowledge)** — „gesehen, ich kümmere mich": ein Tipp setzt ein Häkchen (`orders.acknowledged`) an einer offenen Bestellung und schreibt das Ereignis `order.acknowledged`; kein Status, keine Rückfrage, ein zweiter Tipp ist harmlos. Hand-Bestellungen gelten von Anfang an als quittiert.
- **React / Vite** — React baut die Oberfläche aus kleinen Bausteinen; Vite erzeugt daraus den auslieferbaren Stand und zeigt ihn im Entwicklungsbetrieb.
- **Rolle (owner / annahme)** — steuert die Rechte, immer aus der Sitzung; genau ein aktiver Inhaber je Restaurant.
- **Route** — Adresse am Server, die eine Aktion auslöst.
- **Row-Level-Security (RLS) / Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile einem Restaurant zuordnet und nur diesem zeigt.
- **Rückfrage (alertdialog)** — die kurze Nachfrage vor dem Beenden einer Bestellung („… als geliefert beenden?"); es gibt kein „Rückgängig", nur Vorwärts (Regel 4).
- **same-origin** — App und Server von derselben Web-Herkunft; dann kein CORS nötig und das Sitzungs-Cookie geht mit.
- **seq** — lückenlose laufende Nummer der Ereignisse einer Bestellung.
- **Service Worker** — unsichtbarer Helfer im Browser; speichert nur die App-Hülle zwischen (für wackliges Netz), nie Bestelldaten (ADR 0013).
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; läuft nach spätestens 24 h ab.
- **Statusknopf** — der Knopf an jeder Zeile und im Blatt, mit dem die Annahme eine offene Bestellung beendet (Geliefert / Abgeholt / Übergeben); er löst immer zuerst die Rückfrage aus.
- **Storno (cancelOrder)** — Abbrechen einer Bestellung als eigener, protokollierter Weg.
- **Straßenliste (streets)** — gemeinsame Liste öffentlicher Straßen ohne `tenant_id` und ohne Personenbezug; die Suche zeigt nur Straßen aus den eigenen Liefer-PLZ.
- **Such-Vereinheitlichung (normalizeSearchText)** — bringt Tippvarianten auf eine Form (Groß/klein, „ß"→„ss"); von Artikel- und Straßensuche geteilt.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Teilindex (partieller Index)** — ein Register der Datenbank nur über bestimmte Zeilen (hier: die vier Endereignisse), damit „erledigt heute" ohne Durchsuchen aller Ereignisse schnell bleibt.
- **Toast** — eine kurze Bestätigung, die nach einem Befehl auftaucht und von selbst wieder verschwindet; ohne „Rückgängig".
- **Transaktion** — Arbeitsvorgang in der Datenbank, der ganz oder gar nicht passiert.
- **TSE** — gesetzlich geforderte Signatur jeder Kassenbuchung; nicht gebaut (Q2), im Piloten durch ADR 0033 nicht nötig.
- **Türsteher (Auth-Hook)** — prüft vor jeder geschützten Route das Cookie und legt Restaurant, Rolle und Person fest.
- **unvollständig (incomplete)** — ein lückenhafter Beleg (z. B. Lieferung ohne Adresse) in einer Liste; erscheint als personenfreier Hinweis (nur ID, Nummer, Geschäftstag, Problemart), ohne die Liste zu kippen.
- **Variante** — Größe eines Artikels mit Preis; ein Artikel ohne Größe bekommt eine Standardgröße.
- **Wellen-Status** — die Stufen-Anzeige im Detail-Blatt (Eingegangen → Quittiert → Übergeben/Geliefert), die zeigt, wie weit eine Bestellung ist; der Bon-Druck fehlt noch, deshalb nach dem Quittieren „Bon noch nicht gedruckt".
- **Zeitlimit (Timeout)** — wie lange die App höchstens auf eine Antwort des Servers wartet (10 Sekunden, inklusive Lesen der Antwort); danach meldet sie „Zeit abgelaufen", statt ewig zu hängen.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone / „genauer gewinnt"** — Liefergebiet über PLZ-/Ortsteil-Liste; zwei gleich genaue Treffer gelten als „mehrdeutig" (Ablehnung).
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern (Regel 4).

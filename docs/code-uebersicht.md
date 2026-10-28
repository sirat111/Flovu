# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-10-28 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — was es gibt, wofür es da ist, wie die Teile zusammenhängen. Wann was entstand, steht in den AP-Dateien und in Git, nicht hier.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (Kategorien, Artikel mit optionaler Artikelnummer, Größen mit Preis, Extras mit Aufpreis je Größe), **Preise rechnen** (nur fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, egal ob von der Telefon-KI oder von Hand (Regel 3) — mit Prüfung von Liefergebiet, Mindestwert und Öffnungszeit. Für das **Bestellen von Hand** liegen die Lesewege am Server bereit: die **Karte zum Bestellen**, eine **Artikelsuche**, die **Orte des Liefergebiets**, **Straßenvorschläge** und eine **Vorschau**, die vor dem Anlegen zeigt, was die Bestellung kostet und ob sie angenommen würde — mit genau derselben Rechnung wie `createOrder`. Eine offene Bestellung lässt sich **ändern** und über die **Zustandsmaschine** nur vorwärts beenden (geliefert, übergeben, ohne Übergabe beendet, storniert). Ein **Server mit Anmeldung** (registriertes Tablet + PIN) liefert die **Annahme-App** fürs Tablet aus. Diese App hat heute drei Seiten: die **Übersicht** mit den offenen Bestellungen in drei Spalten, einer Jetzt-Leiste und den Knöpfen zum **Quittieren** („gesehen"), Beenden und Stornieren — und den Reiter **„Heute"** mit **allen** Bestellungen des Geschäftstags, auch den erledigten und stornierten, mit Filtern, einer **Suche** (Nummer, Name, Straße, Ende der Rufnummer) und einem **Blatt mit Verlauf** („wann ist was passiert") — und die Seite **„Neue Bestellung"**, auf der man Artikel aus der Karte auf einen **Bestellzettel** tippt; die Summe dazu rechnet nur der Server. Anlegen kann diese Seite noch nicht. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)): Abholungen werden ohne Geld übergeben, die Kassier-Wege ruhen. **Noch nicht da:** auf der Seite „Neue Bestellung" das Anlegen selbst, Kundendaten, Artikelsuche, Extras, die Lieferung mit Ortswahl, mehrere Eingaben nebeneinander und der Betrieb ohne Netz; dazu der Bon-Druck, eine Oberfläche für Personen, PINs und Geräte (nur Server-Wege), der Telefon-Anschluss, die Zwischenschritte Küche/fertig/unterwegs, die Zeitwahl beim Quittieren, ein echter Mail-Dienst und der Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    WEBSTAFF["apps/web-staff — die Annahme-App (Anmelden, Übersicht, Heute, Neue Bestellung)"]
    API["apps/api — der Server mit Türsteher (Routen, Sitzung, Drosseln, liefert die App aus)"]
    CORE["packages/core — der Kern (Preise, Karte, eine Rechnung quoteOrder, createOrder, Vorschau, Orte, Quittieren, Lesewege, Suche, Verlauf, Verwaltung; Kasse ruht)"]
    SCHEMAS["packages/schemas — Datenformen"]
    DB["packages/db — Datenbank-Zugang (withTenant, Event-Writer, Token→Restaurant)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL in Docker"]

    CLIENT -->|"HTTP + Sitzungs-Cookie / Einladungs-Token"| API
    WEBSTAFF -->|"wird same-origin ausgeliefert · ruft /api"| API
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

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — prüft den Ausweis (Sitzung), bremst Leute, die zu oft fragen (Drossel), und reicht die Annahme-App ans Tablet heraus. `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet, nimmt Bestellungen an und weiß, was heute passiert ist. Für die Vorschau rechnet sie wie ein Kellner, der dem Gast am Telefon schon mal die Summe nennt — mit demselben Taschenrechner, mit dem später der Beleg entsteht, aber ohne etwas aufzuschreiben. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit Schlüsselverwaltung**: genau eine Tür (`withTenant`, „für welches Restaurant kommst du?"). `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche). `apps/web-staff` ist der **Gastraum fürs Personal**: an der Übersicht arbeitet man die offenen Bestellungen ab, im Reiter „Heute" schlägt man nach — wie das Bestellbuch neben der Kasse, in dem man bei „Wo bleibt meine Pizza?" nachblättert. Auf „Neue Bestellung" schreibt man den Bestellzettel, während der Gast am Telefon ist; die Summe lässt man sich dabei jedes Mal vom Tresen nennen, statt sie selbst im Kopf zu rechnen.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- *Wofür:* Die einzige Tür von außen. Er prüft jede Anfrage, legt Restaurant, Rolle und Person aus der Sitzung fest und reicht an den Kern weiter. Fehlte er, gäbe es keinen Weg vom Tablet zu den Daten.
- *Was drin ist:*
  - `src/app.ts` — baut den Server, hängt Sicherheits-Schicht, Türsteher und Drosseln ein, registriert alle Routen unter `/api` (je Suche und Vorschau eine eigene Drossel) und liefert die App **same-origin** aus (jede Adresse außerhalb `/api`, z. B. `/heute`, bekommt die App-Hülle; ein unbekannter `/api`-Pfad ein 404).
  - `src/server.ts`, `server-env.ts`, `static-dir.ts` — **der echte Einstieg** (`pnpm serve`): prüft zuerst Umgebung, DB-Zugang und gebaute App, lauscht erst dann; mit TLS-Dateien HTTPS fürs Tablet.
  - `src/plugins/security-headers.ts` — strenge **CSP**, enge **CORS**-Liste und die **Herkunftsprüfung** (eine schreibende Anfrage von einer fremden Seite → 403).
  - `src/plugins/auth.ts` — **der Türsteher**: Sitzungs-Cookie lesen (24-Stunden-Deckel, an das Gerät gebunden), ohne Cookie 401.
  - `src/logger.ts` — protokolliert nur Methode, Routen-*Muster*, Status und Fehlertyp; Body, echte Adresse, Cookies und IP erreichen ihn nie (Regel 8).
  - `src/http-result.ts` — prüft Anfragen mit Zod (Formfehler → 400 mit Feldnamen, nie Werten) und übersetzt Kern-Ergebnisse in Status-Codes.
  - `src/throttle.ts` — **die Drosseln**, eine Zählung im Arbeitsspeicher. Die eine bremst die offenen Anmelde-Wege (Anmelden, Namensliste) je Gerät. Die zweite Sorte (`KeyedThrottle`) bremst in **drei Stufen**: je Gerät, je Restaurant (damit ein Restaurant mit vielen Tablets nicht alle anderen ausbremst) und für den ganzen Server. Davon gibt es vier getrennte Exemplare: **Rufnummern-Suche** (30 je Minute und Gerät), **Artikelsuche**, **Straßensuche** und **Vorschau** (je 60, weil beim Tippen gefragt wird). Getrennt, damit eifriges Tippen in der Artikelsuche nicht die Rufnummern-Suche blockiert. Wer gebremst wird, bekommt 429 und den Hinweis `Retry-After` („in N Sekunden wieder"). Ohne die Bremse der Rufnummern-Suche ließe sich die Tagesliste Ziffer für Ziffer ausfragen. Gilt je Serverprozess, kein Redis (Regel 1).
  - `src/maintenance-notes.ts` — die **Pflege-Hinweise**: ist ein Artikel oder ein Liefergebiet kaputt gepflegt (z. B. leerer Name), steht das **einmal je Restaurant** im Protokoll — nur mit ID, Feld und Fehlerart, nie mit dem Wert. Ohne das würde jedes Laden der Karte dieselbe Warnung wiederholen.
  - `src/seen-once.ts` — eine gedeckelte **Merkmenge**, damit ein dauerhaft lückenhafter Beleg oder Verlaufseintrag nur **einmal** ins Protokoll kommt statt bei jedem Abruf.
  - `src/operator-key.ts`, `src/mail/null-mail-provider.ts` — Betreiber-Schlüssel für die erste Einladung; Steckdose für Mailversand mit einem Adapter, der nichts verschickt (Regel 10).
  - `src/routes/*.ts` — **die Routen**. Jede nimmt Restaurant, Rolle und Person nur aus der Sitzung; wer `role`, `actor` oder `tenant_id` mitschickt, bekommt 400.

  | Was die Person tun will | Route | Wer darf |
  |---|---|---|
  | „Lebst du?" | `GET /api/health` | offen |
  | Erste Einladung / Inhaber-Reset ausstellen | `POST /api/invitations` | Betreiber (Schlüssel) |
  | Einladung einlösen | `POST /api/invitations/redeem` | offen, Token im Körper |
  | Namensliste des Restaurants holen | `POST /api/auth/people` | offen, Geräte-Code im Körper, gedrosselt |
  | Anmelden / Abmelden | `POST /api/auth/login` · `/logout` | am registrierten Gerät, gedrosselt |
  | „Wer ist angemeldet?" | `GET /api/session` | angemeldet |
  | Übersicht holen (offen / erledigt heute) | `GET /api/orders?view=open\|done` | angemeldet |
  | **Tagesliste für „Heute"** | `GET /api/orders?view=day` | angemeldet |
  | **Suche nach Rufnummern-Ende** | `POST /api/orders/search` | angemeldet, gedrosselt (429) |
  | **Karte zum Bestellen** | `GET /api/menu` | angemeldet |
  | **Artikelsuche** (Nummer oder Name) | `POST /api/menu/search` | angemeldet, gedrosselt (429) |
  | **Orte des Liefergebiets** | `GET /api/delivery-places` | angemeldet |
  | **Straßenvorschläge** | `POST /api/streets/search` | angemeldet, gedrosselt (429) |
  | **Vorschau** (was kostet es, würde es angenommen?) | `POST /api/orders/preview` | angemeldet, gedrosselt (429) |
  | Bestelldetail | `GET /api/orders/:id` | angemeldet (fremd/unbekannt → 404) |
  | **Verlauf einer Bestellung** | `GET /api/orders/:id/history` | angemeldet (fremd/unbekannt/ungültig → gleiches 404) |
  | Anlegen / weiterschalten / stornieren / ändern | `POST /api/orders` · `/:id/advance` · `/cancel` · `/amend` | angemeldet (Storno aus einem Ende nur Inhaber) |
  | KI-Bestellung quittieren | `POST /api/orders/:id/acknowledge` | angemeldet (schon beendet → 409) |
  | Geschäftstag schließen *(geldfrei)* | `POST /api/business-days/close` | nur Inhaber |
  | Mitarbeiter / PIN / Geräte verwalten | `POST /api/users…` · `/devices…` | nur Inhaber |

  Alle **Suchen** (Rufnummer, Artikel, Straße) nehmen den Suchbegriff nur im Körper der Anfrage an, nie in der Adresse — sonst stünde ein Stück Rufnummer oder Kundenadresse in jedem Server-Protokoll. Die Rufnummern-Suche antwortet **nur mit Bestell-IDs**. Die **Vorschau** legt nichts an; eine Ablehnung („außerhalb Liefergebiet", „unter Mindestwert") ist dort eine normale Antwort, kein Fehler. Sie bekommt nur Bestellart, Positionen und PLZ/Ortsteil — keinen Namen, keine Straße — und ist nur ein Hinweis: beim Anlegen rechnet der Kern neu. Außerdem sagt sie **„Name erwartet: ja/nein“** (`contact_name_expected`) — damit die Seite „Neue Bestellung" einen Hinweis zeigen kann, wenn der Name fehlt (die Namenseingabe dort ist noch Plan). Die vier **Kassier-Wege** sind bewusst nicht eingehängt (404, ADR 0033); ihre Dateien `routes/shifts.ts`, `routes/settlements.ts` liegen als „STILLGELEGT" bereit. Hand-Bestellungen über `POST /api/orders` schickt die Tür als „schon quittiert" in den Kern.
  - `demo/demo.ts` mit `demo-day.ts`, `demo-history.ts`, `demo-menu.ts`, `demo-delivery.ts`, `demo-ordering.ts`, `demo-fixtures.ts` — die Vorführung `pnpm demo` (Abschnitt 4).
  - `seed/seed.ts`, `seed/run-seed.ts` — die Testdaten `pnpm seed`: ein erfundenes Restaurant mit Bestellungen in allen Zuständen (zwei unquittierte KI-Bestellungen, gelieferte, stornierte, „nie abgeholt", eine absichtlich unvollständige) und — nur über die Option `earlierDayOrder` — eine Bestellung, die **gestern angenommen und heute übergeben** wurde, damit „Heute" die Marke „Vortag" zeigen kann. Destruktiv, nur lokal.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung, jede Abfrage durch `withTenant`), Regel 8 (keine Personendaten in Adressen und Protokoll — besonders bei der Suche).

### `apps/web-staff` — die Annahme-App

- *Wofür:* Die App, die das Annahme-Personal im Browser eines Tablets öffnet. Sie zeigt an und schickt Befehle; was erlaubt ist, was etwas kostet und welcher Stand gilt, entscheidet der Server.
- *Was drin ist — Rahmen:*
  - `src/App.tsx` — der **Weg vor der Arbeit**: Laden, Tablet einrichten, „Wer arbeitet jetzt?", PIN-Feld, Personenwechsel; jeder Fehler als sichtbarer Hinweis mit „Erneut versuchen".
  - `src/App.tsx` hält außerdem die **offenen Eingaben** der Seite „Neue Bestellung" (siehe unten). Sie hängen an der App, nicht an der angemeldeten Person — deshalb überstehen sie einen Personenwechsel. Muss das Tablet neu eingerichtet werden, wirft die App sie weg.
  - `src/Shell.tsx` — die **angemeldete Hülle**: Kopf (Restaurant, Geschäftstag und die drei Knöpfe „+ Lieferung", „+ Abholung", „+ Mitnehmen"), in der Mitte Übersicht, Heute oder Neue Bestellung, unten die Leiste. Ein Kopfknopf öffnet „Neue Bestellung" mit dieser Bestellart; liegt dort schon ein Zettel, wechselt nur die Bestellart, die Positionen bleiben. Welche Seite gilt, liest die Hülle aus der **Adresse**; sie setzt auch den Fenstertitel („Neue Bestellung · fluvo"). Liegt ein Blatt offen, macht sie Kopf und Leiste **inert**.
  - `src/view-url.ts` — die Zuordnung **Adresse → Seite**: `/heute` ist Heute, `/neu` ist Neue Bestellung, alles andere die Übersicht (eine vertippte Adresse führt nie ins Leere). In der Adresse steht nie, was auf dem Zettel liegt. Einen Router braucht es dafür nicht.
  - `src/link-click.ts` — ein Link der Leiste wechselt die Seite ohne Neuladen; mit Strg-Klick bleibt er ein normaler Link (neuer Tab).
  - `src/NavBar.tsx` — die untere Leiste: „Bestellungen", „Heute" (beides echte Links, die aktuelle Seite ist markiert) und die Person (Personenwechsel, Abmelden). „Neue Bestellung" hat dort keinen eigenen Eintrag; man kommt über die Kopfknöpfe hin.
  - `src/focus-trap.ts` — der **Fokus-Einschluss** für beide Blätter: mit der Tab-Taste kreist man im offenen Blatt und fällt nicht dahinter.
  - `src/ComingSoon.tsx` — ein Knopf mit Marke **„Bald"** für noch nicht Gebautes; zurzeit nirgends eingesetzt, weil die Kopfknöpfe jetzt echt sind.
  - `src/api/http.ts`, `api/auth.ts`, `api/orders.ts` — die **Drähte zum Server**: gemeinsames Zeitlimit (10 Sekunden, auch fürs Lesen der Antwort), jede Antwort mit Zod geprüft, jeder Stolperer ein klares Ergebnis statt eines Absturzes. `api/orders.ts` kennt auch Tagesliste, Rufnummern-Suche und Verlauf; ein 429 der Suche wird zu „gebremst, in N Sekunden wieder" (`rate_limited`). `api/new-order.ts` holt Karte und Vorschau (siehe unten).
  - `src/device-token.ts`, `ErrorBoundary.tsx`, `zod-jitless.ts`, `styles.css`, `fonts/`, `pwa/`, `vite.config.ts` — Geräte-Code im Tablet-Speicher, das letzte Netz („Etwas ist schiefgelaufen"), die Zod-Einstellung für die strenge CSP, Hausschrift **Nunito** aus eigenen Dateien, Design-System „Fokus" und die **PWA** (Service Worker speichert nur die App-Hülle, nie Bestelldaten).
- *Was drin ist — Übersicht (`src/orders/`):*
  - `OrdersView.tsx` — die Seite als Ganzes: lädt die Liste (beim Öffnen, auf Knopfdruck, bei Rückkehr in den Tab), wählt das offene Blatt aus der Adresse und stellt alles dar. Die **Befehle selbst** stehen bewusst nicht hier, sondern in drei kleinen Hooks:
  - `use-order-commands.ts` — **wie ein Befehl abläuft** (Quittieren, Beenden, Stornieren): welche Ebene offen ist (Blatt → Rückfrage → Grund-Blatt), der **Idempotenz-Schlüssel** je Versuch, danach immer neu laden, bei unklarem Ausgang der ehrliche Satz „Unklar, ob die Änderung angekommen ist — die Liste wird neu geladen."
  - `use-command-lock.ts` — die **Befehlssperre** („Bitte warten", kein Doppel-Tipp) und die kurze Bestätigung (Toast).
  - `use-command-focus.ts` — wohin der Fokus nach einem Befehl springt (z. B. auf den nächsten Quittieren-Knopf).
  - `layer-requests.ts` — was jede Ebene beim Bestätigen schickt; `OverviewNotes.tsx` — die Hinweise („gekürzt", „unvollständig") und der Fuß „Erledigt heute: N · alle von heute ansehen", der nach „Heute" führt.
  - **Warum diese Aufteilung:** In einer großen Datei wären Befehle, Ebenen, Neuladen und Fokus verflochten; getrennt ist jedes Teil für sich prüfbar. Wie in der Küche: wer eine eigene Station hat, sieht den Fehler an seiner Station.
  - `needs-ack.ts` — **die eine Regel** „muss quittiert werden": genau dann, wenn das Häkchen vom Server fehlt, egal welcher Kanal. Ein Wächter-Test meldet, wenn sie anderswo nachgebaut wird.
  - `OrderColumns.tsx`, `NowBar.tsx` — die drei Spalten (zuerst „Quittieren", dann Lieferungen, Abholung/Mitnehmen) mit Statusknopf je Zeile, und die klebende **Jetzt-Leiste** mit der ersten unquittierten Bestellung (große Eingangszeit, kein Name, kein Preis).
  - `OrderDetailSheet.tsx` + `detail-content.tsx` — das Detail-Blatt der Übersicht mit Aktionen. Der **Inhalt** (Stand, Positionen, Summen, Kunde, Fehlerfläche) steht in `detail-content.tsx` und wird von beiden Blättern geteilt — eine Darstellung, nicht zwei.
  - `ConfirmAdvanceDialog.tsx`, `CancelSheet.tsx`, `Toast.tsx` — Rückfrage vor dem Beenden (kein „Rückgängig", Regel 4), Grund-Blatt mit Pflichtgrund (Freitext nur bei „Sonstiges"), kurze Bestätigung.
  - `end-actions.ts`, `reason-*.ts`, `status-labels.ts`, `format.ts`, `order-url.ts` — reine Zuordnungen und Texte: welcher Knopf zu welcher Art gehört, Codes als deutscher Text, Geld und Uhrzeit nur formatiert (nie gerechnet), Bestell-ID in der Adresse (`?order=<uuid>`).
- *Was drin ist — Heute (`src/today/`):*
  - `TodayView.tsx` + `DayBody.tsx` — die Seite: Kopf mit dem Geschäftstag **der Antwort** (nicht der Sitzung — wer über die Tagesgrenze arbeitet, sieht, wozu die Liste gehört), Filter, Suchfeld, Tabelle oder der passende Satz („heute noch nichts", „keine Bestellung zum Suchbegriff"). **Keine Tagessumme** — Beträge stehen nur je Zeile (ADR 0033).
  - `use-day-orders.ts` — lädt die Tagesliste wie die Übersicht (Öffnen, Knopf, Rückkehr in den Tab; kein Dauer-Abfragen). Scheitert ein Neuladen, **bleibt die alte Liste stehen** mit dem Hinweis, von wann sie ist.
  - `TodayTable.tsx` — die Tabelle Nr. · Eingang · Art (mit Marke „KI") · Kunde · Stand · Summe, **neueste zuerst**. Der Stand steht als Wort mit Zeit oder Grund, Farbe nur zusätzlich; Name und Adresse auch bei erledigten Bestellungen, weil eine Rückfrage sie braucht.
  - `day-filters.ts` + `DayFilterBar.tsx` — vier Anzahlen als Filter (Offen · Erledigt · Storniert · Nicht abgeholt oder zugestellt) und die Bestellart. Jeder Zustand gehört genau zu einem Filter; kommt ein Zustand dazu, meldet sich der Typprüfer. Gewählt ist erkennbar an **Häkchen, fetter Schrift und Rahmen**, nicht nur an der Farbe.
  - `day-search.ts`, `use-day-search.ts`, `DaySearchField.tsx`, `SearchNotes.tsx` — **die Suche in zwei Teilen.** Nummer, Name und Straße sucht das **Tablet selbst** in der schon geladenen Liste — sofort, auch ohne Verbindung. Das **Ende einer Rufnummer** (ab drei Ziffern) fragt die App nach kurzer Tipp-Pause beim Server, denn die Rufnummer steht **nie in der Liste**, die das Tablet bekommt. „030 23125…" findet auch „+49 30 23125…". Der Suchbegriff landet nie in der Adresse, im Browser-Speicher oder in Ansagen. Hinweise sagen ehrlich, wenn die Rufnummern-Suche gerade gebremst ist (die Treffer vor Ort gelten weiter) oder die Liste gekürzt war.
  - `DayNotes.tsx` — Hinweise über der Tabelle: Liste gekürzt, oder **„Bitte ansehen: Bestellung N"** für einen lückenhaft gespeicherten Beleg (nur die Nummer).
  - `TodaySheet.tsx`, `HistoryList.tsx`, `history-labels.ts`, `use-today-sheet.ts`, `sheet-state.ts` — **das Blatt auf „Heute"**, nur zum Lesen: Detail und **Verlauf** laden getrennt; scheitert nur der Verlauf, bleibt das Detail stehen. Der Verlauf zeigt Uhrzeit (Zeitzone des Restaurants), was passiert ist und **wer, nur als Art** (KI, Mitarbeiter, Gerät, System) — nie ein Name. Fehlen Einträge, steht dort „Verlauf unvollständig". Eine **offene** Bestellung hat den Knopf **„In der Übersicht bearbeiten"**, der dort ihr Blatt öffnet; eine beendete bekommt einen Satz je Ende (z. B. „Storniert. An dieser Bestellung ist nichts mehr zu ändern."). Das Blatt steht in der Adresse (`/heute?order=<uuid>`), die Zurück-Taste schließt es, der Fokus kehrt zur Zeile zurück.
  - `day-view.ts`, `use-day-announcer.tsx`, `count-words.ts`, `load-failure.ts` — was angesagt wird (Trefferzahl erst nach einer Tipp-Pause, nie der Suchbegriff), richtige Einzahl („1 Bestellung"), Fehlerarten.
- *Was drin ist — Neue Bestellung (`src/new-order/`):* Heute steht der erste Schritt: Artikel auf den Zettel legen und die Summe vom Server sehen. **Anlegen kann die Seite noch nicht.**
  - `NewOrderPage.tsx` — die Seite als Ganzes: oben links die Wahl der **Bestellart** (Lieferung, Abholung, Mitnehmen; die gewählte trägt ein Häkchen), darunter die Karte, rechts der Bestellzettel. Sie lädt die Karte beim Öffnen (scheitert das: Hinweis und „Erneut versuchen") und verbindet Karte, Zettel und Summe.
  - `MenuPanel.tsx` — **die Karte**: Kategorien als Umschalter, darunter die Artikel mit Nummer und je Größe ein Knopf mit dem Kartenpreis. Ein Tipp legt den Artikel in dieser Größe auf den Zettel. Ein Artikel „aus" bleibt sichtbar mit dem Wort **„momentan aus"**, damit man es dem Gast sagen kann; sein Knopf nimmt nichts auf, bleibt aber für Tastatur und Vorleser erreichbar. Fehlen Artikel wegen kaputter Pflege, nennt ein Hinweis ihre Anzahl.
  - `OrderTicket.tsx` — **der Bestellzettel**: jede Position mit Plus und Minus; bei Menge 1 wird aus „Minus" der Mülleimer „Entfernen". Gleicher Artikel in gleicher Größe erhöht die Menge, statt eine zweite Zeile anzulegen. Grenzen gegen Tippfehler (höchstens 50 Positionen, 99 Stück je Position) stehen sichtbar am Zettel. Unten steht die **Summe** — aber **nur, wenn der Server sie gerade für genau diesen Zettel geliefert und die Bestellung angenommen hat**. Sonst steht dort statt eines Betrags der Stand: „Summe wird berechnet …", „Summe kurz gebremst", „Summe gerade nicht verfügbar" oder der Grund der Ablehnung (z. B. „unter dem Mindestbestellwert", „das Restaurant hat gerade geschlossen"). Bei Lieferung steht „Summe nach Ortswahl", weil Gebühr und Mindestwert vom Ort abhängen und die Ortswahl noch fehlt. Lieber kein Betrag als ein falscher, den jemand dem Gast am Telefon nennt.
  - `use-order-preview.ts` — **die Summe vom Server**. Nach jeder Änderung wartet die Seite eine kurze **Tipp-Pause** (0,4 Sekunden); erst wenn man aufhört zu tippen, geht der Zettel als Vorschau an den Server. Eine verspätete Antwort auf einen älteren Stand wird weggeworfen — es zählt nur die Antwort zum Zettel, wie er jetzt ist. Sagt der Server „zu oft gefragt" (429), hält sich die Seite an die **Bremse**: bis die genannte Wartezeit um ist, geht keine Anfrage hinaus; danach fragt sie genau einmal für den stehenden Zettel nach. Scheitert eine Anfrage (Netz, Zeitlimit), erscheint der Knopf **„Summe erneut berechnen"**, der sofort neu fragt.
  - `order-draft.ts` — **der Entwurf**: Bestellart und Positionen (Artikel, Größe, Menge), bewusst **ohne Preise**. Jede Änderung ergibt einen neuen Entwurf; so lässt sich eindeutig sagen, zu welchem Stand eine Antwort gehört. Jeder Entwurf hat eine eigene, zufällige Kennung — sie soll beim Anlegen der Idempotenz-Schlüssel werden (Plan), damit dieselbe Eingabe nie zwei Bestellungen ergibt.
  - `use-drafts-store.ts` — **die offenen Eingaben des Tablets**, nur im **Arbeitsspeicher**. Sie liegen bei der App, nicht bei der angemeldeten Person: wer mitten im Anruf an eine Kollegin übergibt („Person wechseln"), findet den Zettel danach noch vor. Lädt man die Seite neu, ist er weg. Bewusst nie im Browser-Speicher, denn dorthin kämen sonst bald Namen und Adressen. Gebaut ist der Speicher schon für mehrere Entwürfe; sichtbar ist heute genau einer. Öffnet man `/neu` direkt, ist Lieferung vorgewählt.
  - **Ansagen für Vorleser:** drei unsichtbare Ansage-Flächen (Live-Regionen) — eine für Handgriffe („23 Pizza Funghi, groß aufgenommen", „… entfernt", Grenze erreicht), eine für die Karte („Karte wird geladen…", Fehler), eine für die Summe. Die Summen-Ansage nennt **nie einen Betrag** und meldet sich nur, wenn sich der Stand ändert (z. B. „Summe gerade nicht verfügbar", danach „Summe steht wieder da."). Nach dem Entfernen springt der Fokus auf die Nachbarzeile, bei leerem Zettel auf die Überschrift „Bestellzettel".
  - `api/new-order.ts` — die zwei **Drähte** dieser Seite: Karte holen (`GET /api/menu`) und Vorschau fragen (`POST /api/orders/preview`, der Zettel nur im Körper der Anfrage). Die Bremse merkt sich dieser Draht selbst; sie gilt deshalb auch, wenn man kurz die Seite wechselt und zurückkommt. Die Wartezeit-Regel der Bremse (1 bis 300 Sekunden, ohne Angabe eine Minute) steht einmal in `api/http.ts` und gilt für Suche und Vorschau gleich.
- *Starten:* `pnpm --filter @fluvo/web-staff dev`; `pnpm serve` baut die App und liefert sie über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`, nie den Kern — maschinell gesichert); Regel 4 (nur vorwärts, keine Rückgängig-Knöpfe); Regel 5 (Filter zählen nur, Beträge und Stand kommen vom Server; der Bestellzettel rechnet nie selbst, die Summe kommt nur aus der Vorschau); Regel 8 (keine Rufnummer in der Liste, Suchbegriff nie in Adresse oder Log, Verlauf ohne Namen, Zettel nie in Adresse oder Browser-Speicher); Regel 9 (Farben und Bausteine nur aus dem Design-System).

### `packages/core` — der Kern

- *Wofür:* Hier stehen alle fachlichen Entscheidungen — Preise, erlaubte Zustände, was zu „heute" gehört. Fehlte er, müsste jede Tür eigene Regeln haben.
- *Was drin ist:*
  - **Preise & Karte:** `price.ts`, `variants.ts`, `order-pricing.ts` (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen), `menu-item-commands.ts` (Artikelnummer je Restaurant eindeutig), `menu-item-suggestions.ts` (Artikelsuche, nur Vorschläge).
  - **Die eine Rechnung:** `order-quote.ts` — `quoteOrder` rechnet eine Bestellung durch (Positionen, Zone mit Name, Gebühr, Mindestwert und Lieferzeit, Summe, Obergrenzen) und **schreibt nie**. Lieferung **und** Waren werden immer beide geprüft, damit die Annahme alle Probleme auf einmal sieht. `createOrderVerdict` fällt daraus das **Urteil** „angenommen oder nicht" in fester Reihenfolge: Liefergebiet → Positionen → Mindestwert → Obergrenzen. **`createOrder` und die Vorschau benutzen genau diese zwei Teile** ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)). Fehlte diese Gemeinsamkeit, könnte die Vorschau „12,50 €" sagen und der Beleg „13,00 €".
  - **Vorschau:** `preview-order.ts` — Rechnung plus Urteil, mit der Zeitzone des Restaurants und der hereingereichten Uhr. Die Datenbank-Transaktion wird dabei auf **„nur lesen"** gestellt; selbst ein Programmierfehler könnte hier nichts schreiben. Dazu meldet sie, ob für diese Bestellart ein **Name erwartet** wird.
  - **Name erwartet?** `contact-name-rule.ts` (`expectsContactName`) — bei Lieferung und Abholung immer, beim Mitnehmen nur, wenn das Restaurant es eingestellt hat (dort ruft man über die Bestellnummer auf). Das ist **nur ein Hinweis, keine Sperre** (Q62): fehlt der Name, wird die Bestellung trotzdem angelegt. Sonst würde ein Gast, der am Telefon keinen Namen nennt, die ganze Bestellung blockieren. Die Regel fragt nie, woher die Bestellung kommt (Regel 3).
  - **Bestellung annehmen:** `create-order.ts` (`createOrder`, der eine Eingang: erst Form und Wiederholung prüfen, dann Rechnung und Urteil, dann schreiben — ein fehlender Name hält sie nicht auf; Wiederholung mit gleichem Idempotenz-Schlüssel gibt dieselbe Bestellung zurück), `order-lines.ts` (sucht die Positionen auf der Karte und friert Name, Preis, Steuersatz, Artikelnummer ein), `delivery-terms.ts` (Zone und ihre Bedingungen; eine Zone ohne Gebühr oder Mindestwert liefert nicht), `zone-assignment.ts` (welche Zone für PLZ und Ortsteil gilt), `opening-hours-rule.ts`, `business-date.ts` (Geschäftstag, auch über die Zeitumstellung), `order-item-notes.ts`.
  - **Lesewege der Übersicht:** `order-reads.ts` — offene Bestellungen (über alle Tage), „erledigt heute" und das Detail. Ein lückenhafter Beleg kippt keine Liste, sondern erscheint als personenfreier **„unvollständig"**-Eintrag. Mehr als 500 Treffer → Liste **gekappt**, die neuesten bleiben.
  - **Tagesliste für „Heute":** `day-orders.ts` — alle Bestellungen, die **heute angelegt** wurden, plus alle, die **heute beendet** wurden (auch wenn sie von gestern stammen). Offene vom Vortag gehören nicht dazu; sie stehen in der Übersicht. Endzeit und Grund kommen aus dem jüngsten End-Ereignis. Auch hier kippt eine kaputte Zeile nicht die Liste, sondern wird „Bitte ansehen". Die Rufnummer wird hier gar nicht gelesen.
  - **Rufnummern-Suche:** `phone-suffix-search.ts` — sucht genau in der Tagesliste (einschließlich „Bitte ansehen"), vergleicht **nur die Ziffern** (Leerzeichen, Striche, „+" zählen nicht, weil Rufnummern heute als freier Text gespeichert sind) und gibt **nur IDs** zurück.
  - **Verlauf:** `order-history.ts` — liest das Ereignis-Log einer Bestellung (nur lesen, Regel 7) und gibt nur Arten aus einer **Positivliste** heraus: angelegt, quittiert, geändert (nur Fassungsnummer), geliefert, übergeben, ohne Übergabe beendet, storniert. Der Akteur verlässt den Kern **nur als Art**, nie als ID; aus den Ereignisdaten nur Grund-Code, Fassung und Kanal — nie Beträge oder Freitext. Einträge, die nicht passen, fallen heraus und werden als Zahl gemeldet (`omitted`), statt den Verlauf zu kippen.
  - **Gemeinsame Listen-Helfer:** `order-list-rows.ts` — Spalten, Geschäftstag-Grenzen und Prüfregeln, die Übersicht, Tagesliste und Verlauf teilen.
  - **Quittieren:** `acknowledge-order.ts` — setzt das Häkchen „gesehen" plus genau ein Ereignis; **kein Status**, ein zweiter Tipp ist harmlos.
  - **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine an einer Stelle), `order-state-write.ts`, `advance-order.ts`, `cancel-order.ts`, `cancel-right.ts`, `amend-order.ts`, `record-reprint-decision.ts`.
  - **Geld am Tresen** *(ruht, ADR 0033)*: `begin-shift.ts`, `record-collection.ts`, `settle-shift.ts`, `confirm-settlement.ts`. In Betrieb: `close-business-day.ts` — geldfreier Tagesabschluss.
  - **Anmeldung & Verwaltung:** `pin-hash.ts`, `register-device.ts`, `sign-in.ts` (Sperre nach 5 Fehlversuchen, öffnet keine Schicht), `sign-out.ts`, `session-reads.ts`, `create-invitation.ts`, `redeem-invitation.ts`, `create-staff-user.ts`, `set-staff-pin.ts`, `deactivate-user.ts`, `revoke-device.ts`.
  - **Karte zum Bestellen:** `ordering-menu.ts` — die Karte so, wie die Annahme sie zum Erfassen braucht: Kategorien → Artikel → Größen → Extras mit Aufpreis je Größe. Archiviertes fehlt; ein Artikel „aus" bleibt sichtbar, damit man ihn dem Gast nennen kann. Ein kaputt gepflegter Eintrag fällt **einzeln** heraus und steht unter „unvollständig", statt die ganze Karte zu kippen. Ein Test prüft, dass alles, was die Karte als bestellbar zeigt, `createOrder` auch annimmt — keine zweite Regelsammlung (Regel 9). Dazu die **Artikelsuche** (`searchOrderingMenu`: höchstens zehn Vorschläge, nur was auf der Karte steht), aufbauend auf `menu-item-suggestions.ts`.
  - **Orte und Straßen:** `delivery-places.ts` — die **Orte des Liefergebiets** mit lesbarem Namen (Ortsteil, sonst der Ort zur PLZ, bei Doppeln mit PLZ dahinter, z. B. „Teststadt (99901)"); angeboten wird nur, wohin auch geliefert wird. Dazu **Straßenvorschläge** fürs Adressfeld, je Straße mit dem Ort, zu dem sie eindeutig gehört (sonst wählt die Annahme den Ort selbst). Ein Ort ist **nur Hilfe für die Oberfläche** — welche Zone gilt, entscheidet beim Anlegen weiter `zone-assignment.ts` über PLZ und Ortsteil. Die Straßen selbst liefert `street-suggestions.ts` (nur aus den eigenen Liefer-PLZ).
  - **Gemeinsam:** `deps.ts` (Uhr, ID-Erzeuger, Zufall werden hereingereicht — testbar), `sql-helpers.ts`.
- *Regeln:* Regel 3 (der Kern kennt keine Kanäle), Regel 4 (Zustandsmaschine nur hier), Regel 5 (alles Rechnen hier, nie in der KI oder im Browser), Regel 7 (das Log wird nur gelesen oder angefügt).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung" ein bisschen anders verstehen.
- *Was drin ist:* Grundformen (`money.ts` mit `Cents`, `order-event.ts`, `actor.ts`, `idempotency-key.ts`, `search-normalize.ts` — die eine Such-Vereinheitlichung, die auch die App-Suche nutzt), Karte und Bestellung, Quittieren, Anmeldung, Straßenliste. Unter `src/http/` die Formen der Routen: `route-bodies.ts` (strikte Anfrage-Formen ohne Felder, die der Server selbst setzt), `session-reads.ts`, `order-reads.ts` (Übersicht, mit **Regelchecks** gegen unmögliche Kombinationen), **`day-reads.ts`** (Tagesliste und Suche: der Suchkörper erlaubt nur 3–15 Ziffern, die Antwort nur IDs) **`history-reads.ts`** (Verlauf: je Ereignisart eine eigene, enge Form; Akteur nur als Art), **`order-preview.ts`** (Vorschau: die Eingabe ist eine abgespeckte `createOrder`-Eingabe ohne Personendaten; die Antwort ist **die eine Definition der Rechnung**, aus der auch der Kern seine Typen nimmt, plus „Name erwartet ja/nein“), **`menu-reads.ts`** (Karte und Artikelsuche), **`delivery-reads.ts`** (Orte und Straßenvorschläge) und `read-shared.ts` (gemeinsame Bausteine dieser Lesewege, z. B. Fehler nur als Feld und Fehlerart). In `street.ts` steht außerdem der **Pflichthinweis „© OpenStreetMap-Mitwirkende"** mit Link, den jede Oberfläche mit Straßenvorschlägen zeigen muss (ADR 0029) — einmal definiert, damit ihn keine Seite vergisst. `src/zod.ts` reicht die Zod-Instanz an die App weiter.
- *Regeln:* „Eine Definition je Datenform" (Code-Regel) und Regel 8 — die Formen lassen schlicht kein Feld für eine Rufnummer in Liste oder Suchantwort zu.

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank. Fehlte sie, könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:*
  - `src/with-tenant.ts` — **die eine Tür**: Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, erst dann arbeiten.
  - `src/pool.ts` — Verbindungsverwaltung, nicht nach außen gegeben.
  - `src/append-order-event.ts` — der Schreiber fürs Ereignis-Log: lückenlose Nummer (`seq`) je Bestellung, Doppel erkennen.
  - `src/auth-resolvers.ts` — die enge Durchreiche „Token → Restaurant" (Lookup-Modus).
  - `src/schema/`, `migrations/0000…0016` — Tabellen und Bauschritte; jede Migration setzt Zeilen-Sicherheit, Policy und spaltengenaue Rechte, nirgends DELETE für die Laufzeitrolle. Für „Heute" und die Lesewege der Hand-Bestellung war **keine neue Migration** nötig — die vorhandenen Tabellen und Register tragen sie. Personendaten liegen getrennt in `order_customer_details` und `order_item_notes` (später löschbar); `streets` ist die gemeinsame Straßenliste ohne `tenant_id` (ADR 0029).
  - `src/maintenance/` — Wartungs-Eingang (Straßen-Import), zur Laufzeit verboten; `test/helpers/` als `@fluvo/db/testing`, im Produktionscode verboten.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen (Telefon, Druck, Küche). Heute gibt es **noch kein Modul**, nur die Grenzregel mit absichtlich richtigen und falschen Beispielen und ihrem Test.
- *Regeln:* Regel 2 — ein Modul darf nur `core`, `schemas`, `db` benutzen, nie ein anderes Modul.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker** (`docker-compose.yml`, `docker/postgres`): ein echtes PostgreSQL auf dem Rechner, gestartet mit `pnpm db:up`. Tests laufen dagegen mit der Laufzeitrolle `fluvo_app`, damit die Zeilen-Sicherheit wirklich greift.
- **Tests:** Vitest für schnelle Tests (`pnpm test`) und Datenbank-Tests (`pnpm test:db`), Playwright für Ende-zu-Ende-Tests im echten Browser (`pnpm test:e2e`, Dateien `e2e/anmelden.spec.ts`, `uebersicht.spec.ts`, `heute.spec.ts`, `neue-bestellung.spec.ts`, `shell.spec.ts`), axe für Barrierefreiheit.
- **Modulgrenzen-Prüfung** (`pnpm depcruise`): schlägt an, wenn ein Baustein etwas importiert, das er nicht darf (z. B. die App den Kern).
- **Prozess-Spuren-Prüfung** (`pnpm check:traces`, `tools/process-traces`): verhindert, dass AP-Nummern, Prüfer-Namen oder Verweise auf offene AP-Fragen (`F1`, `F12` …) im Code landen — der Code soll die Regel selbst nennen, nicht, woher sie kam.
- **Formatierung:** Prettier richtet allen Text einheitlich aus; `pnpm format:check` prüft es.
- **`pnpm check`:** alle Prüfungen nacheinander (Typen, Lint, Prozess-Spuren, Modulgrenzen, Formatierung, Tests, DB-Tests); dieselbe Kette läuft bei GitHub (`.github/workflows/ci.yml`) für jeden Pull Request.
- **Vorführung `pnpm demo`** (`apps/api/demo/`): spielt den heutigen Ablauf mit erfundenen Daten über die echten Routen durch und prüft jeden Schritt — Einladung, Anmeldung, Sperre, Bestellen, Beenden, fremdes Restaurant → 404, Straßen- und Artikelsuche, Übersicht, Quittieren, die **Tagesliste mit Rufnummern-Suche** (ein fremdes Restaurant mit gleicher Endung wird nie gefunden) der **Verlauf** (Akteur nur als Art), die **Karte mit Artikelsuche**, die **Orte und Straßenvorschläge** und die **Vorschau** (Zone, Gebühr, Mindestwert, Lieferzeit, Summe — ohne dass etwas angelegt wird). Setzt die lokale Datenbank zurück — nie gleichzeitig mit `pnpm test:db`. Voraussetzung: Docker läuft, die Datei mit den Zugangsdaten (`.env`) ist angelegt.
- **Am Gerät:** `pnpm seed` füllt die Datenbank, `pnpm serve` startet den Server — dann lässt sich die App per HTTPS am Tablet öffnen. Vorher den Browser-Zwischenspeicher leeren, sonst liefert der Service Worker womöglich die alte App (offene Frage Q63).

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** ein Zwei-Restaurant-Test je Tabelle, Route und Befehl — auch für Tagesliste, Suche und Verlauf (ein anderes Restaurant mit gleichem Namen und gleicher Rufnummern-Endung erscheint nie); ein Katalog-Test prüft jede Tabelle auf Zeilen-Sicherheit; eine Rechte-Matrix hält fest, was die Laufzeitrolle darf.
- **Unveränderlichkeit:** Ändern oder Löschen im Ereignis-Log und in den Fassungen scheitert an den Rechten.
- **Anmeldung und Tokens:** PIN-Sperre je Gerät und Person, Einladung nur einmal einlösbar, Namensliste nur aktive Personen des eigenen Restaurants.
- **Drosseln:** zu viele Anmelde-, Listen- oder Suchversuche enden mit 429 samt `Retry-After`; eine Neuanmeldung gibt kein frisches Such-Budget; der Speicher bleibt auch bei einer Flut begrenzt; Warnungen tragen keine Personendaten.
- **Keine Personendaten nach außen:** das Server-Protokoll enthält bei Suche, Fehlern und Verlauf weder Suchbegriff noch Rufnummer; Tagesliste und Suchantwort enthalten nie eine Rufnummer; der Verlauf nie eine Personen-ID oder Freitext. In der App belegt ein Mitschnitt aller Anfragen, dass der Suchbegriff in keiner Adresse und in keinem Browser-Speicher steht.
- **Übersicht und Heute:** „Heute" enthält genau „heute angelegt oder heute beendet" (auch an der Tagesgrenze 03:59/04:00 und an Tagen mit Zeitumstellung); ein lückenhafter Beleg kippt keine Liste; die Lese-Schemas weisen widersprüchliche Antworten zurück; jeder Zustand gehört genau zu einem Filter.
- **Quittieren:** Häkchen plus genau ein Ereignis, Status unverändert; zweiter Tipp wirkungslos, auch bei zwei gleichzeitigen; beendete Bestellung abgelehnt.
- **Befehle in der App:** die drei Befehls-Hooks sind einzeln getestet — Sperre gegen Doppel-Tipps, Befehl wirkt nur auf seiner Ebene, Neuladen je Ergebnis, Idempotenz-Schlüssel, Fokus.
- **Geld und Preise:** Summen in Cent, Obergrenzen, kein stilles 0 € bei fehlendem Aufpreis.
- **Name sperrt nicht:** eine Bestellung ohne Namen wird bei jeder Bestellart angelegt, auch wenn das Restaurant beim Mitnehmen einen Namen erwartet; die Vorschau meldet „Name erwartet“ je Bestellart und Einstellung richtig.
- **Vorschau = Anlegen:** ein Gleichheitstest beweist, dass Vorschau und angelegte Bestellung dieselben Summen, Steuern, Zeilen und Extras haben; die Reihenfolge der Ablehnungen von `createOrder` ist unverändert; die Rechnung schreibt nachweislich nichts; Artikel, Extras und Zonen eines fremden Restaurants tauchen nie auf.
- **Karte, Orte, Straßen:** was die Karte als bestellbar zeigt, nimmt `createOrder` an; ein kaputter Eintrag fällt einzeln heraus, die Karte bleibt nutzbar; Suchbegriffe stehen weder in Adressen noch im Server-Protokoll; Artikel-, Straßensuche und Vorschau sind je für sich gedrosselt.
- **Neue Bestellung:** ohne aktuelle Antwort des Servers steht nie ein Euro-Betrag als Summe da; eine späte Antwort zu einem älteren Zettel wird verworfen (auch wenn der Zettel zwischendurch wieder gleich aussah); während der Bremse geht keine Anfrage hinaus, danach genau eine; „Summe erneut berechnen" fragt sofort; jede Ablehnung zeigt ihren Grund statt einer Summe; ein Artikel „aus" kommt nicht auf den Zettel; der Zettel übersteht Seiten- und Personenwechsel und verschwindet, wenn das Tablet neu eingerichtet wird; Ansagen nennen keinen Betrag und wiederholen sich nicht. Im echten Browser: Abholung öffnen, Artikel aufnehmen, die angezeigte Summe ist genau die des Servers.
- **Idempotenz und Wettläufe:** gleichzeitige Wiederholungen erzeugen nie eine zweite Bestellung.
- **Regeln im Code:** Modulgrenzen, kein Test-Code im Produktionscode, keine Prozess-Spuren.
- **Herkunftsprüfung:** schreibende Anfrage von fremder Seite → 403.
- **Die Oberfläche im echten Browser:** die Ende-zu-Ende-Tests tragen den ganzen Anmelde-Weg, die Übersicht, die Seite „Neue Bestellung" und den Reiter „Heute" — Liste, Filter, Suche (Rufnummern-Ende findet die Bestellung, Name und Straße ohne Server-Anfrage), Blatt mit Verlauf, „In der Übersicht bearbeiten", Zurück-Taste, Neuladen mit offenem Blatt, Tastatur-Bedienung, axe ohne Verstoß im hellen und dunklen Thema, 320/360 px ohne seitliches Scrollen, große Tippziele und Kontrastdesign.

Bewusst offen (von Sirat akzeptiert): Drosseln wirken nur je Serverprozess (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand: [roadmap.md](roadmap.md) und [AP-Übersicht](arbeitspakete/README.md). Auf der Seite **„Neue Bestellung"** (AP-070) steht der erste Teil; geplant sind, in dieser Aufteilung: **Anlegen** mit Name, Rufnummer und Notiz über `POST /api/orders` (Teil B), **Artikelsuche und Extras** samt Positionsnotiz (Teil C), **Lieferung mit Ortswahl** und Straßenvorschlägen (Teil D), **mehrere Eingaben nebeneinander** als Umschalter im Kopf (Teil R) und der Betrieb **ohne Netz** („auf Papier aufnehmen", Teil E). Danach die **Zeitwahl** beim Quittieren (AP-073) und die Vorleser-Ansage neuer Bestellungen (AP-067). Bekannte Reste aus „Heute": „gewählt" ist im Design-System selbst nur über eine kaum hellere Fläche erkennbar (auf „Heute" vor Ort behoben, im Design-System noch offen); das Blatt der Übersicht muss nachgezogen werden und soll mit dem Heute-Blatt einen gemeinsamen **Dialog-Rahmen** (`SheetFrame`) bekommen; das Laden der Liste steht in Übersicht und Heute noch doppelt; Rufnummern sind nicht einheitlich gespeichert (E.164, Q70); eine Obergrenze für Geräte je Restaurant fehlt (Q72). Bekannte Reste der Lesewege: die Datenbank hat noch keine eigenen **Prüfregeln** gegen Fehlpflege (leere Namen, negative Preise) — die Karte lässt solche Einträge aus, `createOrder` würde einen Artikel mit negativem Preis heute aber noch annehmen. Der **Bon-Druck** fehlt ganz (der Weg ist in ADR 0039 entschieden, gebaut wird später). Darüber hinaus fehlen eine Oberfläche für Stammdaten, der Telefon-Anschluss, die Zwischenschritte der Zustandsmaschine, die Vorbestellung, der Löschweg für Personendaten und die Härtung vor dem Internet.

---

## 7. Glossar

- **Akteur / Akteur-Art** — wer ein Ereignis ausgelöst hat; im Kern als ID, nach außen (Verlauf) nur als Art: KI, Mitarbeiter, Gerät, System.
- **Append-only** — nur Anfügen erlaubt: schreiben ja, ändern oder löschen nein.
- **Arbeitsspeicher** — das Kurzzeitgedächtnis der laufenden App; was dort liegt, ist nach Neuladen oder Schließen weg und landet nie dauerhaft auf dem Gerät.
- **Artikelnummer (item_number)** — optionale Kennung eines Artikels („23a"), eindeutig je Restaurant.
- **Aufpreis je Größe** — was ein Extra an einer bestimmten Größe kostet.
- **axe / Barrierefreiheit** — automatische Prüfung, ob die Oberfläche für Vorleser und Tastatur bedienbar ist.
- **„Bald"** — ein noch nicht gebautes Ziel als echter Knopf mit dieser Marke statt weggelassen; zurzeit nirgends in Gebrauch.
- **Befehlssperre** — solange ein Befehl läuft, sind die anderen Knöpfe gesperrt („Bitte warten"); verhindert Doppel-Tipps.
- **Bestellzettel** — rechte Spalte der Seite „Neue Bestellung": die Positionen mit Menge und darunter die Summe, die nur vom Server kommt.
- **Betreiber-Schlüssel** — geheimer Schlüssel aus der Umgebung; sichert nur die erste Einladung und den Inhaber-Reset.
- **„Bitte ansehen" / unvollständig** — ein lückenhaft gespeicherter Beleg erscheint nur mit Nummer als Hinweis, statt die ganze Liste zu kippen.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **CI** — GitHub lässt bei jedem Pull Request `pnpm check` gegen eine frische Datenbank laufen.
- **Content-Security-Policy (CSP)** — Regel an den Browser, nur Inhalte aus eigenen Quellen zu laden.
- **Cookie (HttpOnly)** — Wert, den der Browser automatisch mitschickt; dort liegt die Sitzung, fremder Code kann es nicht lesen.
- **CORS** — welche fremde Web-Herkunft zugreifen darf; bei fluvo eng.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **CSRF / Herkunftsprüfung** — Schutz davor, dass eine fremde Webseite im Namen des Tablets etwas auslöst.
- **Design-System „Fokus"** — die eine Mappe mit Farben und Bausteinen für alle Oberflächen (ADR 0032).
- **Drossel (Rate-Limit)** — eine Zählung, die zu viele Versuche bremst (429); bei Suchen und Vorschau in drei Stufen (Gerät, Restaurant, Server), je mit eigener Zählung; die App hält sich an die genannte Wartezeit.
- **E.164** — internationale Einheitsschreibweise für Rufnummern („+493023125…"); fluvo speichert Rufnummern noch nicht so (Q70).
- **Einfrieren** — Name, Preis, Steuersatz und Artikelnummer werden beim Anlegen an die Position geschrieben; spätere Kartenänderungen ändern den Beleg nicht.
- **Einladung** — einmaliger, 7 Tage gültiger Link, mit dem der Inhaber Handy und Code einrichtet.
- **Ende-zu-Ende-Test (Playwright)** — Prüfung im echten Browser gegen den echten Server.
- **Entwurf** — eine noch nicht angelegte Bestellung auf dem Tablet (Bestellart und Positionen, ohne Preise), mit eigener Kennung.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; zugleich GoBD-Nachweis und Quelle des Verlaufs.
- **Extra** — Zusatz zu einem Gericht; der Preis hängt an Extra × Größe.
- **Fehlpflege / Pflege-Hinweis** — ein falsch eingetragener Karten- oder Gebietseintrag (z. B. leerer Name); er fällt einzeln heraus und steht einmal je Restaurant im Protokoll, nur mit ID und Fehlerart.
- **Fassung (revision)** — Stand einer Bestellung; jede Änderung schreibt eine neue.
- **Fingerabdruck (Hash)** — Einwegzahl aus einem Geheimnis: prüfbar, nicht zurückrechenbar.
- **Fokus-Einschluss** — in einem offenen Blatt kreist die Tab-Taste nur dort und fällt nicht dahinter.
- **fluvo_app / fluvo_migrator** — die Laufzeitrolle (kann die Zeilen-Sicherheit nicht umgehen) und der Bauleiter, dem die Tabellen gehören.
- **Geräte-Code / localStorage** — der Code, mit dem sich ein Tablet ausweist, liegt im Browser-Speicher des Tablets; allein öffnet er keine Sitzung.
- **Geschäftstag / Tagesgrenze** — bis zur Tagesgrenze (Standard 04:00) zählt eine Bestellung zum Vortag.
- **gekappt (truncated)** — eine Liste war länger als 500; die Antwort sagt es, die neuesten bleiben.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Grund-Blatt** — Blatt, auf dem beim Stornieren oder Beenden ein Pflichtgrund gewählt wird.
- **Hook** — in React ein wiederverwendbarer Baustein für Logik ohne eigenes Aussehen; die Befehle der Übersicht stehen in drei Hooks.
- **HTTPS / TLS** — verschlüsselte Verbindung; am Tablet nötig für Cookie und Service Worker.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt ausgelöste Aktion erkannt und wirkungslos wird.
- **inert** — eine Ebene wird für Tastatur und Vorleser unsichtbar, solange ein Blatt darüber liegt.
- **Jetzt-Leiste** — klebende Leiste oben in der Übersicht mit der ersten unquittierten Bestellung.
- **jitless** — Zod-Einstellung, die unter der strengen CSP nötig ist.
- **Lint** — Prüfung des Programmtexts auf gefährliche Muster (z. B. ein vergessenes `await`).
- **Live-Region** — unsichtbarer Bereich, dessen neuer Text vom Vorleser angesagt wird.
- **Lookup-Modus** — eng umrissene Leseausnahme, mit der ein Token sein Restaurant findet.
- **MailProvider / Null-Adapter** — die Steckdose für Mailversand; der heutige Adapter verschickt nichts.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Merkmenge (seen-once)** — gedeckelte Liste „schon einmal gemeldet?", damit dasselbe Problem nur einmal ins Protokoll kommt.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Name erwartet** — Hinweis der Vorschau, ob für diese Bestellart ein Kundenname dazugehört (Lieferung/Abholung immer, Mitnehmen je Einstellung); ein fehlender Name sperrt die Bestellung nie.
- **Nunito** — die Hausschrift der App; eigene Datei, nie bei Google geholt (Datenschutz).
- **Nur lesen (read only)** — Einstellung einer Datenbank-Transaktion, in der die Datenbank jedes Schreiben verweigert; so bei der Vorschau.
- **Obergrenzen** — gegen Tippfehler: 99 Stück je Position, 50 Positionen, 1 000 € Einzelpreis, 10 000 € Gesamtsumme.
- **omitted** — im Verlauf die Zahl der Einträge, die nicht angezeigt werden konnten; die App sagt dann „Verlauf unvollständig".
- **OpenStreetMap-Hinweis** — Pflichtnennung „© OpenStreetMap-Mitwirkende" überall, wo Vorschläge aus der Straßenliste erscheinen, denn die Liste stammt von dort.
- **Ort (des Liefergebiets)** — ein Gebiet aus PLZ und ggf. Ortsteil mit lesbarem Namen; nur Auswahlhilfe, die Zone bestimmt der Kern.
- **Personendaten** — Name, Telefon, Adresse, Notizen; in eigenen Tabellen, nie im Log, nie in Adressen.
- **Personenwechsel** — die Anmeldeseite dient bei bestehender Sitzung auch zum Wechseln der Person oder Abmelden.
- **PIN** — 4–6 Ziffern für die Anmeldung am registrierten Gerät; Sperre nach 5 Fehlversuchen.
- **`pnpm check`** — der eine Befehl für alle Prüfungen.
- **Positivliste** — nur ausdrücklich erlaubte Dinge kommen durch (beim Verlauf: bestimmte Ereignisarten); alles Neue bleibt draußen, bis jemand es freigibt.
- **Prozess-Spuren** — Hinweise auf Arbeitspakete, Prüfer oder offene AP-Fragen im Code; werden maschinell abgewiesen.
- **PWA / Service Worker** — Web-App, die sich wie eine installierte App öffnet; der Service Worker speichert nur die App-Hülle, nie Bestelldaten.
- **quoteOrder / Rechnung** — die eine Rechnung einer Bestellung, die nur liest; `createOrder` und die Vorschau nutzen sie beide.
- **Quittieren** — „gesehen, ich kümmere mich": ein Häkchen an einer offenen Bestellung, kein neuer Status.
- **React / Vite** — React baut die Oberfläche aus Bausteinen; Vite macht daraus die auslieferbare App.
- **Retry-After** — Angabe in einer 429-Antwort, nach wie vielen Sekunden man es wieder versuchen darf.
- **Rolle (owner / annahme)** — steuert die Rechte, immer aus der Sitzung; genau ein aktiver Inhaber je Restaurant.
- **Router** — Wegweiser-Bibliothek, die Adressen auf Seiten verteilt; fluvo liest bei drei Seiten den Pfad selbst.
- **Route** — Adresse am Server, die eine Aktion auslöst.
- **Row-Level-Security (RLS) / Zeilen-Sicherheit** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **Rückfrage** — kurze Nachfrage vor dem Beenden; kein „Rückgängig", nur vorwärts.
- **same-origin** — App und Server von derselben Web-Herkunft; das Sitzungs-Cookie geht mit.
- **seq** — lückenlose laufende Nummer der Ereignisse einer Bestellung.
- **SheetFrame** — geplanter gemeinsamer Rahmen für beide Blätter (Schleier, Escape, Fokus); noch nicht gebaut.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; läuft nach spätestens 24 h ab.
- **Statusknopf** — Knopf an Zeile und Blatt, mit dem eine offene Bestellung beendet wird; löst immer die Rückfrage aus.
- **Storno** — Abbrechen einer Bestellung als eigener, protokollierter Weg.
- **Straßenliste (streets)** — gemeinsame Liste öffentlicher Straßen ohne Personenbezug; vorgeschlagen werden nur Straßen aus den eigenen Liefer-PLZ.
- **Such-Vereinheitlichung** — bringt Tippvarianten auf eine Form (Groß/klein, „ß"→„ss"); von allen Suchen geteilt.
- **Tagesliste** — alles, was heute angelegt oder heute beendet wurde; Grundlage des Reiters „Heute".
- **Teilindex** — Datenbank-Register nur über bestimmte Zeilen (hier die End-Ereignisse), damit „heute beendet" schnell bleibt.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Tipp-Pause** — kurze Wartezeit nach dem letzten Tipp, bevor die App den Server fragt; so geht nicht jeder einzelne Tipp hinaus.
- **Toast** — kurze Bestätigung, die von selbst verschwindet.
- **Transaktion** — Arbeitsvorgang in der Datenbank, der ganz oder gar nicht passiert.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2), im Piloten nicht nötig.
- **Türsteher (Auth-Hook)** — prüft vor jeder geschützten Route die Sitzung.
- **Urteil (createOrderVerdict)** — die Entscheidung „würde angenommen oder nicht, und wenn nicht, warum", aus der Rechnung, in fester Reihenfolge.
- **Variante** — Größe eines Artikels mit Preis; ohne Größe gibt es eine Standardgröße.
- **Verlauf** — die Liste „wann ist was passiert" einer Bestellung, aus dem Ereignis-Log gelesen; wer, nur als Art.
- **Vorschau** — zeigt vor dem Anlegen Summe, Zone, Gebühr, Mindestwert, Lieferzeit und ob ein Name erwartet wird; legt nichts an und ist nur Hinweis.
- **Wellen-Status** — Stufen-Anzeige im Blatt der Übersicht (Eingegangen → Quittiert → Übergeben/Geliefert).
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zeitlimit** — höchstens 10 Sekunden Warten auf den Server; danach „Zeit abgelaufen" statt Hängen.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone / „genauer gewinnt"** — Liefergebiet über PLZ-/Ortsteil-Liste; zwei gleich genaue Treffer gelten als mehrdeutig.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants, der beweist, dass keines die Daten des anderen sieht.

# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-05 · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — was es gibt, wofür es da ist, wie die Teile zusammenhängen. Wann was entstand, steht in den AP-Dateien und in Git, nicht hier.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (Kategorien, Artikel mit Nummer, Größen mit Preis, Extras mit Aufpreis je Größe), **Preise rechnen** (nur fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, egal ob von der Telefon-KI oder von Hand (Regel 3), mit Prüfung von Liefergebiet, Mindestwert und **Öffnungszeit**. Die Öffnungszeit ist jetzt **eine einzige Prüfung im Kern für alle Bestellarten**: Ist geschlossen, legt weder die KI noch die Annahme etwas an, und die App sagt, wann wieder geöffnet wird. Eine offene Bestellung lässt sich ändern und nur vorwärts beenden. Ein **Server mit Anmeldung** (registriertes Tablet + PIN) liefert die **Annahme-App** aus. Sie hat drei Seiten: die **Übersicht** (offene Bestellungen, Quittieren, Beenden, Stornieren), **„Heute“** (alle Bestellungen des Geschäftstags mit Filtern, Suche und Verlauf) und **„Neue Bestellung“**: bis zu **drei Bestellungen nebeneinander**, Artikelsuche, Extras und Notizen, Abholung, Mitnehmen und Lieferung (mit Straße, Hausnummer, Ortsauswahl, Straßenvorschlägen und auf Wunsch **unter dem Mindestwert als Ausnahme**) und einem **Gesamtpreis von Hand**, den die Annahme statt der berechneten Summe setzen kann. Eine Lieferung geht am Tablet auch **ohne Straße und Hausnummer**; nur der Ort bleibt Pflicht, weil Zone und Summe an ihm hängen. Die Bestellung trägt dann „Adresse nachtragen“, und im Detailblatt der Übersicht trägt man die Adresse nach. Ein gesetzter Preis ist **überall in der App zu erkennen**: in der Bestätigung, im Detailblatt, als Merkmal „Preis von Hand“ in den Listen von Übersicht und „Heute“ und im Verlauf. Im **Positionsblatt** lässt sich ein Gericht in **einzelne Stücke** teilen — jedes mit eigener Größe, eigenen Extras und eigener Notiz; der Preis je Stück und je Gericht kommt fertig vom Server. Der **Bestellzettel zeigt immer alle Beträge, die der Server gerechnet hat** (Warenwert, Liefergebühr, Summe), nie einen selbst gerechneten. Übersicht und „Heute“ sind mit **Symbolen** gestaltet; ohne Bestellung steht „Alles im Fluss“. Am Tablet quer steht „Neue Bestellung“ **fest wie eine App**; geht die Bildschirmtastatur auf, zeigt sie nur noch, was beim Tippen zählt. Fällt das Netz aus oder ist der Server gestört, sagt die App **„auf Papier aufnehmen“**, legt nichts an und **sperrt auch die Knöpfe der Übersicht** (Beenden, Stornieren, Quittieren), bis die Verbindung zurück ist. Jede Summe rechnet nur der Server. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)). **Noch Platzhalter:** Für „ohne Zwiebeln“ gibt es kein eigenes Feld — das wird als freie Notiz getippt; eine getippte Adresse lässt sich noch nicht „merken“; eine nachgetragene Adresse lässt sich am Tablet nicht mehr korrigieren. **Noch nicht da:** Bon-Druck, Telefon-Anschluss, Zwischenschritte Küche/unterwegs, eine Oberfläche für Personen und Geräte, ein echter Mail-Dienst und der Löschweg für Personendaten.

---

## 2. Das Bild im Großen

```mermaid
flowchart TD
    CLIENT["Telefon-KI / Website (später)"]
    WEBSTAFF["apps/web-staff — die Annahme-App (Anmelden, Übersicht, Heute, Neue Bestellung, Verbindungszustand)"]
    API["apps/api — der Server mit Türsteher (Routen, Sitzung, Drosseln, Erreichbarkeitsprüfung, liefert die App aus)"]
    CORE["packages/core — der Kern (Preise, Karte, eine Rechnung, createOrder, Vorschau, Orte, Lesewege, Verwaltung)"]
    SCHEMAS["packages/schemas — Datenformen"]
    DB["packages/db — Datenbank-Zugang (withTenant, Event-Writer, Ping)"]
    MODULES["packages/modules — Fachmodule (noch keines)"]
    PG["PostgreSQL in Docker"]

    CLIENT -->|"HTTP + Sitzungs-Cookie"| API
    WEBSTAFF -->|"same-origin · ruft /api"| API
    WEBSTAFF -->|"darf nur die Datenformen"| SCHEMAS
    API -->|"ruft Kern-Befehle"| CORE
    API -->|"withTenant · Ping"| DB
    CORE -->|"darf benutzen (ADR 0020)"| DB
    CORE --> SCHEMAS
    DB --> SCHEMAS
    MODULES -.->|"darf nur benutzen"| CORE
    MODULES -.-> SCHEMAS
    MODULES -.-> DB
    DB -->|"einzige Tür, als fluvo_app"| PG
```

Gestrichelte Pfeile sind **geplant**. Der Kern darf die Datenbank benutzen, nie umgekehrt.

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — prüft den Ausweis (Sitzung), bremst Leute, die zu oft fragen, reicht die App ans Tablet und hat eine **Klingel am Lager** („seid ihr da?“). `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet, nimmt Bestellungen an und weiß, wohin geliefert wird. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit genau einer Tür** („für welches Restaurant kommst du?“). `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche). `apps/web-staff` ist der **Arbeitsplatz am Tresen**: an der Übersicht arbeitet man ab, in „Heute“ blättert man nach, auf „Neue Bestellung“ schreibt man bis zu drei Bestellzettel gleichzeitig. Geht das Licht aus (Netz weg), hängt dort sofort das Schild „Ab jetzt auf Papier“.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- *Wofür:* Die einzige Tür von außen. Er prüft jede Anfrage, nimmt Restaurant, Rolle und Person aus der Sitzung und reicht an den Kern weiter. Fehlte er, gäbe es keinen Weg vom Tablet zu den Daten.
- *Was drin ist:*
  - `src/app.ts`, `server.ts` — bauen und starten den Server (`pnpm serve`, mit HTTPS fürs Tablet), registrieren alle Routen unter `/api` und liefern die App **same-origin** aus.
  - `src/plugins/security-headers.ts`, `plugins/auth.ts` — strenge **CSP**, enge **CORS**-Liste, **Herkunftsprüfung**; der Türsteher liest das Sitzungs-Cookie (höchstens 24 Stunden, ans Gerät gebunden).
  - `src/logger.ts` — protokolliert nur Methode, Routen-Muster, Status und Fehlertyp, nie Inhalte (Regel 8).
  - `src/http-result.ts` — prüft Anfragen mit Zod und übersetzt Kern-Ergebnisse in Status-Codes; ein Formfehler kommt als 400 mit Feldnamen und Fehlerart, nie mit dem Wert.
  - `src/throttle.ts` — **die Drosseln**, je eine für Anmelden, Rufnummern-, Artikel- und Straßensuche, Vorschau und Erreichbarkeitsprüfung. Gebremst heißt 429 mit Wartezeit. Gilt je Serverprozess, kein Redis (Regel 1).
  - `src/routes/health.ts` — **die Erreichbarkeitsprüfung** `GET /api/health`, offen ohne Anmeldung: eine Mini-Frage an die Datenbank; ohne Antwort meldet sie „gestört“ (503), und das Tablet stellt auf Papier um. Damit die Klingel das Lager nicht selbst lahmlegt: höchstens eine Prüfung gleichzeitig, deren Ergebnis eine Sekunde für alle gilt (**Bündelung**); hängt eine, 30 Sekunden keine neue; höchstens 120 je Minute und Netzadresse. Wer gebremst wird, bekommt das zuletzt gemerkte Ergebnis — älter als 15 Sekunden gilt als „gestört“.
  - `src/maintenance-notes.ts`, `seen-once.ts`, `operator-key.ts`, `mail/` — ein kaputter Karteneintrag steht nur einmal im Protokoll; Betreiber-Schlüssel für die erste Einladung; Mail-Steckdose, die noch nichts verschickt (Regel 10).
  - `src/routes/*.ts` — **die Routen**. Restaurant, Rolle und Person kommen nur aus der Sitzung; wer sie mitschickt, bekommt 400.

  | Was die Person tun will | Route | Wer darf |
  |---|---|---|
  | Ist fluvo erreichbar? | `GET /api/health` | offen, gebremst |
  | Einladung ausstellen / einlösen | `POST /api/invitations` · `/redeem` | Betreiber-Schlüssel · offen mit Token |
  | Namensliste, Anmelden, Abmelden, „wer bin ich?“ | `POST /api/auth/people` · `/login` · `/logout`, `GET /api/session` | am registrierten Gerät, gedrosselt |
  | Übersicht, Tagesliste | `GET /api/orders?view=open\|done\|day` | angemeldet |
  | Suche nach Rufnummern-Ende | `POST /api/orders/search` | angemeldet, gedrosselt |
  | Karte zum Bestellen, Artikelsuche | `GET /api/menu` · `POST /api/menu/search` | angemeldet, Suche gedrosselt |
  | Orte des Liefergebiets, Straßenvorschläge | `GET /api/delivery-places` · `POST /api/streets/search` | angemeldet, Suche gedrosselt |
  | Vorschau („was kostet es, würde es angenommen?“) | `POST /api/orders/preview` | angemeldet, gedrosselt |
  | Detail, Verlauf | `GET /api/orders/:id` · `/history` | angemeldet (fremd → 404) |
  | Anlegen, weiterschalten, stornieren, ändern, quittieren | `POST /api/orders` · `/:id/advance` · `/cancel` · `/amend` · `/acknowledge` | angemeldet (Storno aus einem Ende nur Inhaber) |
  | Fehlende Straße und Hausnummer nachtragen | `POST /api/orders/:id/delivery-address` | angemeldet, Annahme und Inhaber (fremd → 404) |
  | Geschäftstag schließen (geldfrei), Personen/PIN/Geräte | `POST /api/business-days/close` · `/users…` · `/devices…` | nur Inhaber |

  Jeder **Suchbegriff** steht nur im Körper der Anfrage, nie in der Adresse — sonst stünde ein Stück Rufnummer oder Adresse in jedem Server-Protokoll. Die **Vorschau** legt nichts an und sagt zusätzlich, ob ein **Name erwartet** wird. Hand-Bestellungen gelten gleich als quittiert. Die Kassier-Wege sind bewusst nicht eingehängt (ADR 0033).
  - `demo/` — die Vorführung `pnpm demo` (Abschnitt 4); `seed/` — Testdaten `pnpm seed`: erfundenes Restaurant in der erfundenen „Teststadt (erfunden)“ (PLZ 99910), rund um die Uhr geöffnet, Bestellungen in allen Zuständen; destruktiv, nur lokal. **`pnpm seed:closed`** legt dasselbe an, schließt das Restaurant danach aber ab jetzt (nächste Öffnung heute in zwei Stunden oder morgen früh) — um den geschlossenen Zustand am Gerät und in den Ende-zu-Ende-Tests vorzuführen.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung; die Erreichbarkeitsprüfung berührt keine Restaurant-Daten), Regel 8 (keine Personendaten in Adressen und Protokoll; nie die Netzadresse).

### `apps/web-staff` — die Annahme-App

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was etwas kostet und welcher Stand gilt, entscheidet der Server.
- *Was drin ist — Rahmen:*
  - `index.html` — sagt dem Browser u. a.: **Geht die Bildschirmtastatur auf, wird die Seite kleiner**, statt dass die Tastatur sich darüberlegt (gilt für die ganze App).
  - `src/App.tsx` — der **Weg vor der Arbeit** (Tablet einrichten, „Wer arbeitet jetzt?“, PIN, Personenwechsel); hält die **offenen Eingaben** (überstehen einen Personenwechsel, verschwinden beim Neu-Einrichten) und den **Verbindungszustand**.
  - `src/Shell.tsx` — die **angemeldete Hülle**: Kopf mit Restaurant, Geschäftstag und den Knöpfen „+ Lieferung“, „+ Abholung“, „+ Mitnehmen“ und „Offene Eingabe“. Ein Kopfknopf setzt den Fokus gleich ins Artikel-Suchfeld, noch innerhalb des Tipps (`flushSync`), denn nur dann öffnet Chrome am Tablet die Tastatur; ohne Verbindung bleibt er auf der Überschrift. Darunter ein **Hinweis-Bereich** (Bestellung in einer anderen Eingabe angelegt, abgelehnt oder **ungeklärt**; Eingaben beim Tageswechsel verworfen; Tablet voll; Verbindung). Auf „Neue Bestellung“ schaltet die Hülle **feste Höhe** und **Modus „Tastatur offen“** ein (siehe dort).
  - `src/ErrorBoundary.tsx` + `new-order/submission-signal.ts` — **zwei Netze gegen die weiße Seite**: stürzt eine Seite ab, bleiben die Eingaben; war gerade eine Bestellung unterwegs, sagt der Hinweis es.
  - `src/api/*.ts` — die **Drähte zum Server**: 10 Sekunden Zeitlimit, jede Antwort mit Zod geprüft, jeder Stolperer ein klares Ergebnis statt eines Absturzes. Jeder Draht meldet, **wie** die Anfrage ausging — nie, was drinstand.
  - Dazu: untere Leiste, Fokus-Einschluss für Blätter, Symbole, Geräte-Code im Tablet-Speicher, Hausschrift **Nunito**, Design-System „Fokus“ und die **PWA** (der Service Worker speichert nur die App-Hülle, nie Bestelldaten).
- *Was drin ist — Verbindung (`src/connectivity/`, `api/health.ts`):* „Kein Netz → auf Papier“ ([ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md): keine Warteschlange, kein Nachsenden; [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md): wann die App umstellt).
  - `connectivity.ts` — **die Ampel**: *online*, *checking*, *offline* und *degraded* (fluvo antwortet, ist aber gestört). Offline und gestört heißen beide: auf Papier. **Zurück auf online nur nach einer gelungenen Prüfung** — ein Hotel-WLAN mit Anmeldeseite sieht für den Browser „online“ aus, ohne dass fluvo erreichbar ist.
  - `transport-signal.ts`, `api/health.ts`, `use-connectivity.ts` — Meldeweg von jedem Draht zur Ampel; die Prüfung (4 Sekunden, nur die genaue Antwort „ok“ zählt); im Ausfall alle 10 Sekunden neu prüfen, online nie regelmäßig.
  - `outage-notice.ts` — **die eine Quelle für alle Störungstexte**, damit die Seiten nicht auseinanderlaufen.
  - `page-reload.ts` — gemeinsame **Lade-Regeln für Übersicht und „Heute“**: ein Scheitern wird nur einmal angesagt; kehrt die Verbindung zurück, lädt die Seite einmal still neu; nie eine leere Fläche.
  - `ConnectionNotes.tsx`, `OutageNote.tsx` — die **Hinweiskästen** „Keine Verbindung.“ bzw. „Server gestört.“ mit der Anleitung „neue Bestellungen auf Papier; was abgeholt oder geliefert wird, notieren und später nachtragen“, danach „Verbindung wieder da.“, bis jemand „Alles nachgetragen“ tippt. Sie sind **benannte Bereiche** für Vorleser. „+ Neue Bestellung“ bleibt nutzbar (ADR 0044).
- *Was drin ist — Übersicht (`src/orders/`):* drei Spalten mit **Jetzt-Leiste** und **Symbolen** je Zeile (`icons.tsx`: Uhr für offen, Haken für erledigt, Kreuz für storniert, KI-Kopf für Telefon). Ohne Bestellung steht „Alles im Fluss. Noch keine Bestellung heute.“ (`OverviewNotes.tsx`, Leerzustand wie im Prototyp, ohne versprochene Restzeit, die es nicht gibt). Quittieren, Beenden und Stornieren mit **Idempotenz-Schlüssel** und **Befehlssperre** (`use-command-lock.ts`, `end-actions.ts`); vor dem Beenden eine Rückfrage, beim Stornieren ein Pflichtgrund (Regel 4). Fällt das Netz aus oder ist der Server gestört, sind **alle Befehlsknöpfe gesperrt** (`aria-disabled`, nicht `disabled` — der Fokus bleibt stehen): Ein Tipp sagt dann, warum nichts geschieht, statt still zu verpuffen (`BlockedSaidRegion.tsx` spricht den Grund für einen Vorleser). Scheitert „Neu laden“, **bleibt die alte Liste stehen** mit „Liste nicht aktuell.“; bei Ausfall steht der Papier-Hinweis. Unter dem Betrag steht das Merkmal **„Preis von Hand“** (`ManualTotalMark.tsx`, genutzt von `OrderColumns.tsx`), wenn die Summe von Hand gesetzt war — ein Wort statt nur Farbe, nie ein zweiter Betrag; das **Detailblatt** (`detail-content.tsx`) zeigt dann „Berechnet …“ über der Zeile „Gesamtpreis von Hand“, beide Zahlen vom Server.
- *Was drin ist — Adresse nachtragen (`src/orders/`):*
  - **Die Kennzeichnung:** Eine offene Lieferung ohne Straße oder Hausnummer trägt „Adresse nachtragen“ in der Übersicht (`OrderColumns.tsx`), in „Heute“ und im Detail (`AddressMark.tsx`). Beendet steht in „Heute“ und im Detail nur noch „Adresse unvollständig“. Das Merkmal sperrt nichts; ob nachzutragen ist, sagt der Server.
  - `AddressSheet.tsx` — **das Blatt**, nur aus dem Detailblatt der Übersicht erreichbar: Straße und Hausnummer sind Pflicht, das Stockwerk ist freiwillig, Ort und Summe bleiben, wie sie sind. Es sagt vor dem Speichern, dass sich die Adresse hier danach nicht mehr ändern lässt. War jemand schneller, stehen die geltende Adresse und die eigene Eingabe nebeneinander. Bei Ausfall ist „Adresse speichern“ gesperrt. `use-order-commands.ts` und `api/orders.ts` schicken den Befehl.
- *Was drin ist — Heute (`src/today/`):* alle Bestellungen des Geschäftstags mit Filtern, **ohne Tagessumme** (ADR 0033). Nummer, Name und Straße sucht das Tablet selbst; das **Ende einer Rufnummer** fragt es beim Server. Auch hier trägt die Summenspalte das Merkmal „Preis von Hand“ (`TodayTable.tsx` nutzt dasselbe `ManualTotalMark`). Ein Blatt zeigt den **Verlauf** (`history-labels.ts`): ein gesetzter Preis erscheint dort nur als Zusatz „· Gesamtpreis von Hand“ bzw. „· Gesamtpreis von Hand entfallen“ nach einer Änderung — **nie ein Betrag** (ADR 0048 §7). Bei Ausfall ein Papier-Hinweis mit der Uhrzeit des angezeigten Stands.
- *Was drin ist — Neue Bestellung (`src/new-order/`):*
  - `NewOrderPage.tsx` — eine Eingabe in **zwei Schritten**: „Artikel“ (Karte links, Zettel rechts) und „Kunde“ (Name, Notiz für die Küche; bei Lieferung die Adresse).
  - **Feste Höhe** (`styles.css`, `reveal-line.ts`) — am Tablet quer (breiter als 1100, höher als 520 Pixel) füllt die Seite genau den Bildschirm: Kopf, Suchfeld, Kategorien und „Weiter“ stehen still, **nur Trefferliste, Positionen und Kunden-Schritt rollen in sich**, jeder mit mindestens zwei sichtbaren Zeilen (sonst sieht eine Liste aus wie zu Ende). Ist dafür zu wenig Platz und die Tastatur zu (starker Zoom, niedriges Fenster), rollt die Seite als Ganzes. Ziel: **nichts verrutscht beim Tippen**, sonst trifft der Finger die Zeile darüber und der Gast bekommt den falschen Artikel. Darum schweben Meldungen unten über der Liste, der Papier-Hinweis steht fest, und eine neue Position wird nur in ihrem eigenen Bereich ins Bild gerollt. Maße nur aus dem Design-System. Gemessen am Tablet des Piloten: 1280 × 800, die App ohne Tastatur rund 755 Pixel hoch, mit Tastatur rund 400; die Tests haben ein gleich großes „Pilotgerät“.
  - **Modus „Tastatur offen“** (`keyboard-open.ts`, Klasse `kb-open`) — der Browser meldet nicht, ob die Tastatur offen ist. Die Regel `isKeyboardOpen` schließt es: Ein Eingabefeld hat den Fokus **und** der sichtbare Bereich (**visualViewport**, Zoom herausgerechnet) ist niedriger als 600 Pixel. Ein **Hook** prüft neu bei Größenänderung, Fokuswechsel und Rückkehr aus dem Hintergrund. Solange ein Finger liegt, bleibt der Modus (bis 300 Millisekunden nach dem Loslassen) — sonst spränge „Weiter“ unter dem Finger weg. Im Modus sind Kopf, Bestellart, Schritte, Kategorien, Bedienhinweise und untere Leiste weg; Suchfeld, Treffer, kompakter Zettel und „Weiter“ bleiben; **Hinweise an der Summe bleiben immer** (Pflichtinhalt). Ein Fokus, der in den verborgenen Kopf wollte, wartet, bis die Tastatur zu ist. Hochkant und am Handy wird nur ausgeblendet. **Grenzen:** Starker Zoom oder ein sehr niedriges Fenster sehen für die Regel aus wie eine offene Tastatur; iPads sind nicht geprüft (der Pilot nutzt Android).
  - `DraftsBar.tsx` — **Kopfleiste für bis zu drei Eingaben**, beschriftet mit „Bestellart · Stand“ und den **letzten drei Ziffern** der Rufnummer, nie mit einem Namen.
  - `MenuPanel.tsx`, `ItemSearch.tsx` + `use-menu-search.ts` — **Karte und Artikelsuche** („Nummer oder Name“, fragt nach kurzer Tipp-Pause den Server; späte Antworten auf einen älteren Begriff werden verworfen). Ein Artikel „momentan aus“ bleibt sichtbar, kommt aber nicht auf den Zettel.
  - `OrderTicket.tsx` + `use-order-preview.ts` — **der Bestellzettel**. Steht eine aktuelle Antwort des Servers da, zeigt der Zettel **alle Beträge, die der Server gerechnet hat** — Zeilenbeträge je Position, Warenwert, Liefergebühr der Zone und Summe; ein Grund steht daneben, nie statt der Zahlen. Bei Lieferung ohne gewählten Ort (oder abgelehntem Ort) ist der **Warenwert** die fette Zeile und „Liefergebühr folgt“ steht darunter: Eine Endsumme gibt es ohne Gebühr nie. Die **Summe steht nur da, wenn der Server sie gerade für genau diesen Zettel geliefert hat** — lieber kein Betrag als ein falscher, den jemand dem Gast nennt. Ist geschlossen, bleibt alles stehen, was der Server rechnet; der Grund „Geschlossen“ steht kurz daneben, die Uhrzeit nennt der Hinweis der Seite. Nach Rückkehr der Verbindung wird jede Summe neu erfragt; nichts von vor der Störung wird gezeigt.
  - **Gesamtpreis von Hand** (`ManualTotalSheet.tsx`, `use-manual-total.ts`, `money-input.ts`) — die Summe im Zettel ist ein **Knopf mit Stift**. Er öffnet das Blatt „Gesamtpreis ändern“: Euro-Betrag mit Komma oder Punkt, daneben „berechnet: …“; falsche Eingaben werden gemeldet. `money-input.ts` **rechnet nichts, es wandelt nur um** (Text → Cent). Danach zeigt der Zettel fett den gesetzten Betrag und darunter „Gesamtpreis von Hand X · berechnet Y“ — **beide Zahlen vom Server**. Kommen noch Positionen dazu, bleibt der gesetzte Preis. Ohne Verbindung gibt es keinen Knopf, und ein offenes Blatt zeigt keinen Server-Betrag mehr. Wozu: Am Tresen wird mal ein runder Preis gemacht; fehlte der Weg, stünde im System ein anderer Betrag als der, den der Gast zahlt.
  - `PositionSheet.tsx` + `use-position-sheet.ts`, `piece-amounts.ts` — **das Positionsblatt**: Größe, Extras der gewählten Größe und eine Notiz. Ein Gericht lässt sich hier in **einzelne Stücke** teilen (z. B. drei Pizzen, jede anders belegt): „Noch ein Stück“, dann wirkt jede Änderung auf das gewählte Stück oder bei „Alle“ auf jedes. Gleiche Stücke fasst die Seite beim Schließen wieder zu einer Position zusammen. Die Größen stehen je Knopf mit ihrem Preis aus der Karte; **Stückpreis und Summe je Gericht rechnet aber nur der Server** (`piece-amounts.ts` ordnet die Server-Beträge den Stücken zu, ohne selbst zu rechnen — Regel 5). Für „ohne Zwiebeln“ gibt es **noch kein eigenes Feld**; das wird über die Notiz getippt. `use-position-sheet.ts` verdrahtet Blatt und Entwurf, damit die Seitendatei nicht weiter wächst.
  - `DeliveryFields.tsx` + `delivery-format.ts` — **die Lieferadresse**: Straße, Hausnummer, **Ort als Auswahl** aus dem Liefergebiet, Stockwerk freiwillig, darunter „Nicht im Liefergebiet? Als Abholung aufnehmen“. Die **Zonenbox** zeigt Zone, Gebühr, Mindestwert und Fehlbetrag vom Server. **Ohne Ort keine Summe und kein Anlegen**, denn erst der Ort bestimmt die Gebühr. Fehlen nur Straße oder Hausnummer, kommt eine Rückfrage statt einer Sperre: Fehlte dieser Weg, bliebe eine Bestellung liegen, nur weil der Gast die Hausnummer erst später nennt.
  - `StreetField.tsx` + `use-street-search.ts` — **Straßenvorschläge** als **Combobox** ab zwei Buchstaben. Gehört die Straße eindeutig zu einem Ort, wird er mit eingetragen. Pflichthinweis „© OpenStreetMap-Mitwirkende“ (ADR 0029). Der getippte Anfang landet nie in Adresse oder Browser-Speicher.
  - **Tipp-Schutz** (`use-sheet-tap-guard.ts`, `use-box-tap.ts`) — ein Doppeltipp öffnet mit dem ersten Tipp ein Blatt, der zweite träfe einen ungesehenen Knopf („Position entfernen“, „Trotzdem anlegen“). Darum **zählt der zweite Tipp eines Doppeltipps nie**, und ein Fingertipp nur, wenn seit dem Öffnen schon ein Finger das Blatt berührt hat. In der Vorschlagsliste zählt nur die Zeile, auf der genau dieser Finger aufsetzte. Tastatur und Vorleser kommen immer durch; ein Handballen sperrt nichts. Folge: Wer zwei Extras sehr schnell entfernt, tippt den zweiten noch einmal. `touch-action: manipulation` verhindert den Doppeltipp-Zoom.
  - `ConfirmSheet.tsx` — **ein Blatt für alle Rückfragen vor dem Anlegen** (unter Mindestwert, fehlender Name, Rufnummer, Straße oder Hausnummer) und „Eingabe verwerfen?“.
  - `use-sheet-history.ts` — **die Zurück-Taste bei offenem Blatt**: Das erste Zurück schließt nur das Blatt, ohne Wirkung; erst das nächste verlässt die Seite, die Eingabe wartet als „Offene Eingabe“. Im **Verlaufseintrag** steht nur eine zufällige Kennung (Regel 8).
  - `use-create-order.ts` — **das Anlegen** mit **Idempotenz-Schlüssel** je Eingabe. Ohne sichere Antwort wird die Eingabe gesperrt („ungeklärt“); „Erneut versuchen“ schickt genau denselben Inhalt ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)).
  - **Geschlossen** (`opening-text.ts`) — sagt der Server, dass gerade geschlossen ist, trägt die Seite „Geschlossen“ als Titel, nennt **wann wieder geöffnet wird** („öffnet heute/morgen um …“, in der Zeitzone des Restaurants) und sperrt „Bestellung anlegen“. Steht keine Öffnung im Vorausblick, heißt es „in den nächsten 14 Tagen keine Öffnung eingetragen“. Den Zeitpunkt nennt **nur der Server**; die Seite rechnet ihn bloß in die Ortszeit um. Solange geschlossen ist, fragt die Seite in Abständen nach (5 Minuten bis eine Viertelstunde), damit aus „morgen“ von selbst „heute“ wird. Der Hinweis bleibt zwischen zwei Antworten stehen, damit die Seite beim Tippen nicht springt.
  - **Ohne Verbindung:** Anlegen gesperrt („diese Bestellung auf Papier aufnehmen“), keine Summe, keine Suche; die Eingabe bleibt zum Abschreiben stehen, danach wird **nichts automatisch gesendet**. `outage-marks.ts` erinnert: „schon auf Papier aufgenommen? Dann verwerfen“ — sonst gäbe es dieselbe Pizza zweimal.
  - `OrderConfirmation.tsx` — **die Bestätigung** mit der Summe vom Server; war ein Preis von Hand gesetzt, steht darunter „Gesamtpreis von Hand · berechnet …“ mit der berechneten Summe aus der Server-Antwort. Danach löscht das Tablet Name, Rufnummer, Adresse und Notiz.
  - `order-draft.ts`, `use-drafts-store.ts` — **der Entwurf** (Bestellart, Positionen, Kundenangaben, Adresse, ein gewünschter Gesamtpreis, Stand des Anlegens; **keine berechneten Preise**), nur im **Arbeitsspeicher** ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)), höchstens bis Ende des Geschäftstags.
  - **Ansagen für Vorleser** melden Handgriffe, Treffer, Summen-Stand, Verbindung und Ausgang — nie einen Suchbegriff.
- *Starten:* `pnpm --filter @fluvo/web-staff dev`; `pnpm serve` liefert die gebaute App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 4 (nur vorwärts); Regel 5 (der Zettel rechnet nie, auch nicht beim gesetzten Preis; offline gar keine Summe); Regel 8 (Suchbegriffe und Kundendaten nie in Adresse, Browser-Speicher oder Protokoll); Regel 9 (Karte und Orte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin geliefert wird, was zu „heute“ gehört. Fehlte er, müsste jede Tür eigene Regeln haben.
- *Was drin ist:*
  - **Preise & Karte:** `price.ts`, `variants.ts`, `order-pricing.ts` (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen; `computedTotalOf` = Warenwert + Liefergebühr), `menu-item-commands.ts`, `ordering-menu.ts`.
  - **Die eine Rechnung:** `order-quote.ts` — `quoteOrder` rechnet eine Bestellung durch und **schreibt nie**; `createOrderVerdict` fällt das Urteil (geschlossen → Liefergebiet → Positionen → Mindestwert → Obergrenzen). **`createOrder` und die Vorschau benutzen genau diese zwei Teile** ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)) — sonst könnte die Vorschau „12,50 €“ sagen und der Beleg „13,00 €“. Die Rechnung sagt zuoberst, ob **geöffnet** ist und sonst, wann wieder (`reopens_at`), und liefert für die Anzeige den **Betrag je Stück** und die **Summe je Gericht** (`item_totals`) mit. Ist bei einer Lieferung noch **kein Ort gewählt**, trägt sie das als eigenen Zustand (`awaiting_place`), nicht als Ablehnung: Ohne Zone gibt es keine Gebühr und keine Endsumme, nur den Warenwert.
  - **Zwei Preis-Ausnahmen, beide nur für eine angemeldete Person** (nie KI, Gerät oder System — das lehnt schon die Datenform ab): Die **Mindestwert-Ausnahme** (`waive_minimum_order`, ohne Begründung, FA-05; außerhalb des Liefergebiets gesperrt) und der **Gesamtpreis von Hand** (`manual_total_cents`, [ADR 0048](decisions/0048-preis-ausnahme-merkmal-im-anlege-ereignis.md)). Beim gesetzten Preis rechnet der Server trotzdem selbst: Mindestwert und Tippfehler-Bremse (10.000 €) gelten gegen die **berechnete** Summe; ist der gesetzte Preis zu hoch, gibt es einen eigenen Fehlercode. Das Protokoll-Ereignis „Bestellung angelegt“ hält beide Beträge und die Person (als ID) fest. Wird die Bestellung später geändert (`amend-order.ts`), **entfällt der gesetzte Preis ausdrücklich** und das steht im Protokoll.
  - **Name erwartet?** `contact-name-rule.ts` — nur ein Hinweis, keine Sperre (Q62).
  - **Bestellung annehmen:** `create-order.ts` (der eine Eingang; Wiederholung mit gleichem Idempotenz-Schlüssel gibt dieselbe Bestellung zurück), `order-lines.ts`, `delivery-terms.ts`, `zone-assignment.ts` (Zone über PLZ und Ortsteil), `business-date.ts`, `order-item-notes.ts`.
  - **Öffnungszeit:** `opening-hours-rule.ts` (ist zu einem Zeitpunkt geöffnet? wann das nächste Mal, bis zu 14 Tage voraus?) und `opening-state.ts` (liest Öffnungszeiten und Ausnahmen einmal und gibt beide Antworten aus derselben Regel). **Eine Prüfung für alle Bestellarten und Zonen** (ADR 0040, Nachtrag): Geschlossen heißt geschlossen, egal ob Lieferung, Abholung oder Mitnehmen — fehlte sie, könnte jemand mitten in der Nacht bestellen.
  - **Orte und Straßen:** `delivery-places.ts` (Ortsliste nur dorthin, wohin geliefert wird; ein kaputter Ortsname wird durch „PLZ …“ ersetzt), `street-suggestions.ts` (gemeinsame Straßenliste aller Restaurants). Beides nur Auswahlhilfe; die Zone entscheidet beim Anlegen `zone-assignment.ts`.
  - **Lesewege:** `preview-order.ts` (Vorschau, liefert bei gesetztem Preis beide Beträge), `order-reads.ts` (Detail, beide Beträge), `order-list-rows.ts` und `day-orders.ts` (Übersicht und Heute, nur ein Ja/Nein-Merkmal „Preis von Hand“), Rufnummern-Suche (nur IDs), `order-history.ts` (Verlauf aus einer Positivliste, beim Preis nur „gesetzt/zurückgenommen“, **nie Beträge**). Eine kaputte Zeile kippt nie die Liste, sondern wird „Bitte ansehen“.
  - **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine an einer Stelle), Weiterschalten, Stornieren, Ändern, Quittieren.
  - **Adresse nachtragen:** `complete-delivery-address.ts` trägt bei einer offenen Lieferung die fehlende Straße und Hausnummer ein. Ort, Zone und Summe kann der Befehl nicht ändern. Das Ereignis `order.delivery_address_completed` hält nur fest, wer es wann getan hat, nie die Adresse (Regel 8); der Verlauf sagt „Adresse nachgetragen“. Eine Wiederholung mit gleichen Werten bleibt ohne Wirkung, eine mit anderen Werten meldet `replay_mismatch` statt Erfolg, denn die neue Eingabe wäre nicht gespeichert. Ohne Straße und Hausnummer **anlegen** darf nur eine angemeldete Person, nie KI, Gerät oder System.
  - **Ruht** (ADR 0033): Schicht- und Kassensturz-Befehle; in Betrieb nur der geldfreie Tagesabschluss. **Anmeldung & Verwaltung:** PIN (Sperre nach 5 Fehlversuchen), Geräte, Einladungen, Personen.
  - `deps.ts` — Uhr, IDs und Zufall werden hereingereicht, damit alles testbar ist.
- *Regeln:* Regel 3 (kennt keine Kanäle — die Ausnahmen hängen an der Person, nicht am Kanal), Regel 4, Regel 5 (alles Rechnen hier; die KI kann keinen Preis setzen), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung“ ein bisschen anders verstehen.
- *Was drin ist:* Grundformen (`money.ts` mit `Cents`, `order-event.ts` mit den Preis-Merkmalen im Protokoll, `idempotency-key.ts`, `search-normalize.ts`), Karte und Bestellung (`create-order.ts` mit Grenzen und der Regel „nur eine Person darf den Mindestwert erlassen, einen Preis setzen oder Straße und Hausnummer offen lassen“), `complete-delivery-address.ts` (der Nachtrag kennt nur Straße, Hausnummer und Stockwerk, darum kann er den Ort gar nicht ändern), `opening-hours.ts` (Öffnungszeiten, Ausnahmen und der **Vorausblick von 14 Tagen**, den Kern und Oberfläche aus derselben Zahl nennen). Unter `src/http/` die Formen der Routen, u. a. `order-preview.ts` — die **eine Definition der Rechnung**, von der der Kern seine Typen bezieht; sie enthält jetzt auch den Öffnungs-Zustand, den Betrag je Stück und die Summe je Gericht sowie den Fall „noch kein Ort“. Dazu `order-reads.ts`, `history-reads.ts`, `create-order-receipt.ts`, `invalid-input.ts` (die eine Form der 400-Antwort), `delivery-reads.ts` und `health.ts`. `street.ts` enthält den OpenStreetMap-Hinweis und die Grenzen für den Straßenanfang.
- *Regeln:* „Eine Definition je Datenform“ und Regel 8 — kein Feld für eine Rufnummer in Liste oder Suchantwort, keine Beträge im Verlauf.

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank. Fehlte sie, könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:*
  - `with-tenant.ts` — **die eine Tür**: Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten.
  - `pool.ts` — der **Pool** offener Leitungen mit **Zeitgrenzen** (5 Sekunden ohne freie Leitung → aufgeben; ruhende Leitungen alle 10 Sekunden angeklopft). Fällt eine ruhende Leitung weg, notiert der Pool nur Fehlername und -code, statt den Server zu beenden.
  - `ping.ts` — die Mini-Abfrage für die Erreichbarkeitsprüfung; bewusst ohne `withTenant`, weil sie keine Tabelle liest — neben der Anmeldung die einzige benannte Ausnahme.
  - `append-order-event.ts` (Schreiber fürs Ereignis-Log mit lückenloser Nummer je Bestellung), `auth-resolvers.ts`, `schema/` und `migrations/0000…0018` (jede Tabelle mit Zeilen-Sicherheit und spaltengenauen Rechten, nirgends Löschen für die Laufzeitrolle; Personendaten in eigenen, später löschbaren Tabellen).
  - **Die Summe in der Datenbank** (Migrationen 0017, 0018): In `total_cents` steht immer **das, was der Kunde zahlt**; daneben `manual_total_cents`, wenn ein Preis gesetzt war. Drei **Prüfregeln** der Datenbank garantieren: Die Summe ist entweder gekennzeichnet gesetzt oder exakt Warenwert + Liefergebühr, und ein „gesetzter“ Preis ist nie zufällig gleich dem berechneten. Fehlten sie, könnte ein Programmfehler eine falsche Summe still speichern.
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen (Telefon, Druck, Küche). Heute gibt es **noch kein Modul**, nur die Grenzregel mit Beispielen und Test.
- *Regeln:* Regel 2 — ein Modul darf nur `core`, `schemas`, `db` benutzen.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker** (`docker-compose.yml`, `docker/postgres`): echtes PostgreSQL, gestartet mit `pnpm db:up`. Tests laufen mit der Laufzeitrolle `fluvo_app`, damit die Zeilen-Sicherheit wirklich greift.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright im echten Browser (`pnpm test:e2e`, Dateien in `e2e/`, u. a. als Android-Tablet mit Touchscreen; die Bildschirmtastatur wird durch ein niedriges Fenster mit Fokus im Feld nachgestellt), axe für Barrierefreiheit. DB- und Browser-Tests nie gleichzeitig laufen lassen — sie teilen sich eine Datenbank.
- **Wache über den Browser-Verlauf** (`apps/web-staff/test/setup.ts`, `history-settle.ts`): Ein Test, der die Zurück-Taste bewegt, muss auf deren Ankunft warten; sonst meldet das Setup einen Fehler, statt still aufzuräumen.
- **Eigener Port für Browser-Tests** (`tools/e2e/e2e-port.ts`, `FLUVO_E2E_PORT`, sonst 4178): Browser-Tests und Vorführ-Server können gleichzeitig laufen.
- **Modulgrenzen-Prüfung** (`pnpm depcruise`): schlägt an, wenn ein Baustein etwas importiert, das er nicht darf (z. B. die App den Kern).
- **Prozess-Spuren-Prüfung** (`pnpm check:traces`): hält AP-Nummern und Prüfer-Namen aus dem Code fern.
- **Formatierung:** Prettier richtet allen Text einheitlich aus (`pnpm format:check`).
- **`pnpm check`:** alle Prüfungen nacheinander (Typen, Lint — auch „keine eigenen Werte im App-CSS“ —, Spuren, Modulgrenzen, Formatierung, Tests, DB-Tests); dieselbe Kette läuft bei GitHub für jeden Pull Request.
- **Vorführung `pnpm demo`** (`apps/api/demo/`): spielt Anmeldung, Bestellen, Beenden, Suchen, Tagesliste, Verlauf, Karte, Orte, Vorschau und (Abschnitt 27) den Gesamtpreis von Hand mit erfundenen Daten über die echten Routen durch. Setzt die lokale Datenbank zurück; braucht Docker und die Datei mit den Zugangsdaten (`.env`). Einige Abschnitte nutzen noch eine echte Berliner PLZ statt einer erfundenen (Folgepunkt).
- **Am Gerät:** `pnpm seed`, dann `pnpm serve` — die App per HTTPS am Tablet öffnen. Vorher alle App-Tabs schließen und den Browser-Zwischenspeicher leeren, sonst liefert der Service Worker womöglich die alte App (Q63). Einen Ausfall probiert man, indem man das WLAN abschaltet oder die Datenbank stoppt.

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; jede Tabelle hat Zeilen-Sicherheit. **Unveränderlichkeit:** Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung und Drosseln:** PIN-Sperre, Einladung nur einmal; zu viele Versuche enden mit 429.
- **Keine Personendaten nach außen:** Protokoll, Listen und Verlauf ohne Rufnummer, Suchbegriff oder Personen-ID; ein Mitschnitt aller Anfragen der App belegt, dass Suchbegriffe, Straßenanfänge und Zettel in keiner Adresse und keinem Browser-Speicher stehen.
- **Summe nur vom Server:** Vorschau und angelegte Bestellung rechnen gleich; ohne aktuelle Antwort steht nie ein Betrag da; bei Lieferung ohne Ort keine Summe, sondern nur der Warenwert; nach einer Ablehnung oder einer Störung bleibt keine alte Summe stehen. Die Vorschau liefert zusätzlich Betrag je Stück und Summe je Gericht, ohne dass die App rechnet.
- **Öffnungszeit:** Ist geschlossen, lehnt der Kern jede Bestellart ab — Lieferung, Abholung und Mitnehmen gleich; eine Prüfung aus `opening_hours` und den Ausnahmen bestimmt „offen“ und „wann wieder“ aus derselben Regel, auch über Mitternacht und über die Zeitumstellung. Die Vorschau nennt „geschlossen“ mit Öffnungszeit; die Annahme kann nicht anlegen und sieht, wann wieder geöffnet wird.
- **Gesamtpreis von Hand:** KI, Gerät und System können keinen Preis setzen; die Datenbank lehnt eine Summe ab, die weder gekennzeichnet gesetzt noch exakt berechnet ist; Mindestwert und Obergrenze gelten gegen die berechnete Summe; das Protokoll hält beide Beträge und die Person fest, eine spätere Änderung nimmt den Preis vermerkt zurück; der Verlauf enthält nie Beträge (ein Strukturtest erzwingt das); die Eingabe am Tablet wandelt nur um, falsche Eingaben werden gemeldet; in Bestätigung und Detailblatt steht die berechnete Summe daneben, in den Listen von Übersicht und „Heute“ nur das Merkmal „Preis von Hand“ als Wort, nie ein zweiter Betrag.
- **Genau einmal anlegen:** derselbe Entwurf ergibt höchstens eine Bestellung, auch bei Wiederholung; nach unklarem Ausgang geht genau derselbe Inhalt erneut hinaus.
- **Lieferung:** nur Orte, wohin auch geliefert wird; ein Straßenvorschlag trägt den Ort nur ein, wenn er eindeutig ist. **Mindestwert-Ausnahme:** nur eine Person darf sie setzen; sie steht im Protokoll; außerhalb des Liefergebiets hilft sie nicht.
- **Adresse nachtragen:** Nur eine Person kann ohne Straße und Hausnummer anlegen; nur eine offene Lieferung mit Lücke nimmt einen Nachtrag an. Bei zwei Geräten gewinnt eines, das andere überschreibt nichts; ein Doppeltipp ergibt ein Ereignis; eine Wiederholung mit anderen Werten ist kein Erfolg. Ein fremdes Restaurant bekommt 404. Weder Ereignis, Verlauf noch Protokoll enthalten die Adresse.
- **Tipp-Schutz und Zurück-Taste:** Ein Doppeltipp auf „Trotzdem anlegen“ ergibt höchstens eine Bestellung; ein Klick ohne vorheriges Antippen wirkt nicht; Tastatur, Bedienhilfen und Handballen sperren nichts aus. Das erste Zurück schließt nur das Blatt; im Verlauf des Browsers steht nie etwas aus der Bestellung.
- **Feste Höhe und Tastatur offen:** Am Tablet quer rollen nur Treffer, Positionen und Kunden-Schritt, auch am Pilotmaß und mit vielen Positionen; nichts verschiebt sich unter dem Finger; unter der Schwelle bleibt alles erreichbar. Der Modus schaltet nur bei Fokus im Feld **und** wenig Höhe ein, „Weiter“ trifft beim ersten Tipp, keine Sperre bleibt hängen, Summen-Hinweise bleiben sichtbar. axe ohne Verstoß.
- **Kein Netz:** Die Ampel geht nur nach einer gelungenen Prüfung zurück auf online; offline oder gestört gibt es keine Summe, keine Suche, keine Anlage-Anfrage und keinen Preis-Knopf; nach der Rückkehr wird nichts von selbst gesendet. Am Server ergeben viele gleichzeitige Prüfungen eine einzige Datenbank-Abfrage, eine gebremste bekommt nie ein veraltetes „ok“; der Wegfall einer ruhenden Leitung beendet den Server nicht.
- **Mehrere Eingaben:** höchstens drei, jede mit eigenem Zettel, Kundendaten, Vorschau und gesetztem Preis; sie überstehen Personenwechsel und Seitenabsturz, verschwinden beim Neu-Einrichten und Tageswechsel.
- **Quittieren, Zustand, Heute:** nur Vorwärts-Übergänge; Quittieren wirkt einmal; „Heute“ stimmt auch an Tagesgrenze und Zeitumstellung. Bei Ausfall sind alle Befehlsknöpfe der Übersicht gesperrt und sagen den Grund, statt still zu verpuffen.
- **Regeln im Code:** Modulgrenzen, kein Test-Code im Produktionscode, keine Prozess-Spuren.

Bewusst offen (von Sirat akzeptiert): Drosseln nur je Serverprozess (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10); bei Lieferung mit vielen Positionen **und** Ausfall rollt die Seite am Pilotmaß ein Stück, „Weiter“ bleibt erreichbar.

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). Der Gesamtpreis von Hand ist in der App vollständig; es fehlt nur noch der Bon mit „statt X“ (AP-002). **Noch Platzhalter:** Für „ohne Zwiebeln“ fehlt ein eigenes Feld (geht vorerst über die Notiz); eine getippte Adresse lässt sich noch nicht „merken“. Auf „Neue Bestellung“ fehlen außerdem eine Zettel-Leiste für schmale Bildschirme und ein Gerätedurchgang; den Zustand „geschlossen“ hat Sirat am Gerät noch nicht gesehen. **Nur geplant:** ein Korrekturweg für die Adresse am Tablet (AP-071; bis dahin sagt das Blatt, dass es keinen gibt), „ADRESSE NACHTRAGEN“ auf dem Bon (nur Anforderung in FA-06, das Modul Druck gibt es noch nicht), AP-076 (eine Datenbank-Leitung, die am Zeitlimit scheitert, wegwerfen statt zurück in den Pool), Abholzeit (AP-073), Bon-Druck (ADR 0039), Stammdaten-Oberfläche, Telefon-Anschluss, Zwischenschritte der Zustandsmaschine, Löschweg für Personendaten und Härtung vor dem Internet.

---

## 7. Glossar

- **Adresse nachtragen** — Straße und Hausnummer einer offenen Lieferung nachträglich eintragen; der Ort stand schon fest, darum bleibt die Summe gleich.
- **Akteur-Art** — wer ein Ereignis ausgelöst hat, nach außen nur als Art: KI, Mitarbeiter, Gerät, System.
- **Arbeitsspeicher** — das Kurzzeitgedächtnis der laufenden App; nach Neuladen weg, nie dauerhaft auf dem Gerät.
- **axe / Barrierefreiheit** — automatische Prüfung, ob die Oberfläche für Vorleser und Tastatur bedienbar ist.
- **Befehlssperre** — solange ein Befehl läuft, sind andere Knöpfe gesperrt; verhindert Doppel-Tipps.
- **Benannter Bereich** — ein Hinweiskasten mit Namen, den ein Vorleser beim Fokus mitliest.
- **„Bitte ansehen“** — ein lückenhaft gespeicherter Beleg erscheint nur mit Nummer als Hinweis, statt die Liste zu kippen.
- **Bündelung (Single-Flight)** — viele gleichzeitige Fragen lösen nur eine Prüfung aus; alle bekommen dasselbe Ergebnis.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **Combobox** — Textfeld mit aufklappender Vorschlagsliste, per Finger und Tastatur bedienbar.
- **CSP / CORS / Herkunftsprüfung** — Regeln an den Browser, nur eigene Inhalte zu laden und fremden Seiten keinen Zugriff zu geben.
- **Cookie (HttpOnly)** — Wert, den der Browser automatisch mitschickt; dort liegt die Sitzung, fremder Code kann es nicht lesen.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **degraded (gestört)** — fluvo antwortet, aber die Datenbank nicht; für die Annahme wie offline.
- **Design-System „Fokus“** — die eine Mappe mit Farben, Maßen und Bausteinen für alle Oberflächen (ADR 0032).
- **Doppeltipp** — zwei schnelle Tipps hintereinander; der Browser zählt sie als Folge.
- **Drossel (Rate-Limit)** — Zählung, die zu viele Anfragen bremst (429 mit Wartezeit).
- **Eingabe** — eine Bestellung, die gerade auf dem Tablet aufgenommen wird; bis zu drei nebeneinander.
- **Entwurf** — der Inhalt einer Eingabe, ohne berechnete Preise.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis und Quelle des Verlaufs.
- **Erreichbarkeitsprüfung (Health)** — kurze Frage des Tablets an den Server „bist du samt Datenbank da?“.
- **Extra** — Zusatz zu einem Gericht; der Preis hängt an Extra × Größe.
- **Fehlergrenze (ErrorBoundary)** — Sicherheitsnetz, das bei einem Programmfehler statt einer weißen Seite einen Hinweis zeigt.
- **Feste Höhe** — die Seite füllt genau den Bildschirm wie eine App; nur einzelne Bereiche rollen in sich.
- **flushSync** — Anweisung, die Seite sofort neu zu zeichnen, damit der Fokus noch im selben Tipp ins Suchfeld kann.
- **Fokus-Einschluss** — in einem offenen Blatt kreist die Tab-Taste nur dort.
- **fluvo_app** — die Laufzeitrolle der Datenbank; sie kann die Zeilen-Sicherheit nicht umgehen.
- **Geschäftstag** — bis zur Tagesgrenze (Standard 04:00) zählt alles zum Vortag; offene Eingaben leben höchstens bis zu seinem Ende.
- **Gesamtpreis von Hand** — ein Betrag, den eine angemeldete Person statt der berechneten Summe setzt; die berechnete bleibt daneben gespeichert.
- **Geschlossen / Öffnungszeit** — ob gerade geöffnet ist; der Kern prüft es für alle Bestellarten gleich. Geschlossen heißt: nichts anlegen; die App zeigt, wann wieder geöffnet wird.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Hook** — ein wiederverwendbarer Baustein der App, der auf Ereignisse lauscht und der Seite einen aktuellen Wert liefert.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt geschickte Aktion erkannt und nur einmal ausgeführt wird.
- **Keepalive** — regelmäßiges Anklopfen auf einer ruhenden Leitung, damit eine tote früh auffällt.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank (neue Spalte, neue Regel); einmal eingecheckt nie mehr geändert.
- **Mindestwert-Ausnahme** — eine Lieferung unter dem Mindestbestellwert, die eine Person bewusst trotzdem anlegt; steht im Protokoll.
- **Modus „Tastatur offen“** — Ansicht von „Neue Bestellung“ bei offener Bildschirmtastatur: nur Suchfeld, Treffer und kompakter Zettel.
- **Name erwartet** — Hinweis der Vorschau, ob ein Kundenname dazugehört; sperrt nie.
- **Noch kein Ort (awaiting place)** — bei einer Lieferung ist der Ort noch nicht gewählt; ohne Zone gibt es keine Gebühr und keine Endsumme, nur den Warenwert. Keine Ablehnung, nur ein Zwischenstand.
- **Obergrenzen** — gegen Tippfehler: 99 Stück je Position, 50 Positionen, 10 Extras, 1.000 € Einzelpreis, 10.000 € Summe.
- **OpenStreetMap** — freie Weltkarte, aus der die Straßenliste stammt; der Hinweis „© OpenStreetMap-Mitwirkende“ ist Pflicht.
- **Personendaten** — Name, Telefon, Adresse, Notizen; in eigenen Tabellen, nie im Log, nie in Adressen.
- **Pool** — Vorrat offener Leitungen zur Datenbank, die sich alle Anfragen teilen.
- **Port** — die „Hausnummer“ eines Programms am Rechner; zwei Server brauchen zwei verschiedene.
- **Positivliste** — nur ausdrücklich Erlaubtes kommt durch.
- **Preis-Ausnahme** — Oberbegriff für Mindestwert-Ausnahme und Gesamtpreis von Hand: nur eine Person darf sie auslösen, und sie steht im Protokoll.
- **Prüfregel (Check)** — eine Bedingung in der Datenbank selbst, die falsche Werte beim Speichern abweist, egal welcher Code sie schickt.
- **PWA / Service Worker** — Web-App, die sich wie installiert öffnet; der Service Worker speichert nur die App-Hülle.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest; `createOrder` und Vorschau nutzen sie beide.
- **Quittieren** — „gesehen, ich kümmere mich“: Häkchen an einer offenen Bestellung, kein neuer Status.
- **replay_mismatch** — die Antwort des Servers, wenn eine Aktion mit demselben Idempotenz-Schlüssel, aber anderen Werten wiederkommt: kein Erfolg, nichts gespeichert.
- **Route** — Adresse am Server, die eine Aktion auslöst.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **same-origin** — App und Server von derselben Web-Adresse; das Sitzungs-Cookie geht mit.
- **Schleier** — der abgedunkelte Hintergrund hinter einem offenen Blatt; ein Tipp darauf schließt das Blatt.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; höchstens 24 Stunden.
- **Stück** — ein Gericht lässt sich im Positionsblatt in einzelne Stücke teilen, jedes mit eigener Größe, eigenen Extras und eigener Notiz; gleiche Stücke werden beim Schließen wieder zu einer Position zusammengefasst.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Tipp-Pause** — kurze Wartezeit nach dem letzten Tipp, bevor die App den Server fragt.
- **Tipp-Schutz** — ein Fingertipp zählt nur, wenn er im Blatt oder in der Liste auch aufgesetzt hat; der zweite Tipp eines Doppeltipps zählt nie.
- **touch-action: manipulation** — Anweisung an den Browser, bei Doppeltipp nicht zu zoomen; Zwei-Finger-Zoom bleibt.
- **Transaktion** — Arbeitsvorgang in der Datenbank, der ganz oder gar nicht passiert.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2).
- **ungeklärt** — eine abgeschickte Bestellung ohne sichere Antwort; gesperrt, bis sie erneut gesendet oder bewusst verworfen wird.
- **Verbindungszustand (Ampel)** — online, wird geprüft, offline oder gestört; bei offline und gestört wird auf Papier gearbeitet.
- **Verlaufseintrag** — ein Lesezeichen im Browser-Verlauf, zu dem die Zurück-Taste springt.
- **visualViewport** — die Angabe des Browsers, wie groß der wirklich sichtbare Ausschnitt gerade ist; daran erkennt die App die offene Tastatur.
- **Vorschau** — zeigt vor dem Anlegen Summe, Gebühr, Mindestwert und ob angenommen würde; legt nichts an.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zahlbar vs. berechnet** — „zahlbar“ ist, was der Kunde zahlt (`total_cents`, ggf. der gesetzte Preis); „berechnet“ ist Warenwert + Liefergebühr, wie der Code es rechnet. Ohne gesetzten Preis sind beide gleich.
- **Zeitlimit** — Frist, nach der eine Anfrage aufgibt, statt endlos zu warten.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone / Zonenbox** — Liefergebiet über PLZ und Ortsteil, mit Gebühr und Mindestwert; die Zonenbox zeigt diese Werte vom Server an.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants, der beweist, dass keines die Daten des anderen sieht.

# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-02 (Modus „Tastatur offen“ auf „Neue Bestellung“) · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — was es gibt, wofür es da ist, wie die Teile zusammenhängen. Wann was entstand, steht in den AP-Dateien und in Git, nicht hier.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (Kategorien, Artikel mit Nummer, Größen mit Preis, Extras mit Aufpreis je Größe), **Preise rechnen** (nur fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, egal ob von der Telefon-KI oder von Hand (Regel 3), mit Prüfung von Liefergebiet, Mindestwert und Öffnungszeit. Eine offene Bestellung lässt sich ändern und nur vorwärts beenden. Ein **Server mit Anmeldung** (registriertes Tablet + PIN) liefert die **Annahme-App** aus. Sie hat drei Seiten: die **Übersicht** (offene Bestellungen, Quittieren, Beenden, Stornieren), **„Heute“** (alle Bestellungen des Geschäftstags mit Filtern, Suche und Verlauf) und **„Neue Bestellung“**: bis zu **drei Bestellungen nebeneinander**, Artikelsuche, Extras und Notizen, Anlegen für **Abholung, Mitnehmen und Lieferung** — bei Lieferung mit **Ortsauswahl, Straßenvorschlägen** und auf Wunsch **unter dem Mindestwert als Ausnahme**. Am Tablet quer steht diese Seite **fest wie eine App**: nur Trefferliste, Positionen und Kunden-Schritt rollen. Geht die Bildschirmtastatur auf, schaltet sie in den **Modus „Tastatur offen“** und zeigt nur noch, was beim Tippen zählt. Fällt das Netz aus oder ist der Server gestört, sagt die App **„auf Papier aufnehmen“** und legt nichts an. Jede Summe rechnet nur der Server. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)). **Noch nicht da:** Stücke einzeln bearbeiten, Gesamtpreis von Hand ändern, Bon-Druck, Telefon-Anschluss, Zwischenschritte Küche/unterwegs, eine Oberfläche für Personen und Geräte, ein echter Mail-Dienst und der Löschweg für Personendaten.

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
  - `src/throttle.ts` — **die Drosseln**, je eine für Anmelden, Rufnummern-, Artikel- und Straßensuche, Vorschau und Erreichbarkeitsprüfung, damit eifriges Tippen an einer Stelle die andere nicht blockiert. Gebremst heißt 429 mit Wartezeit. Gilt je Serverprozess, kein Redis (Regel 1).
  - `src/routes/health.ts` — **die Erreichbarkeitsprüfung** `GET /api/health`, offen ohne Anmeldung. Sie stellt der Datenbank eine Mini-Frage; kommt keine Antwort, meldet sie „gestört“ (503), und das Tablet stellt auf Papier um. Damit die Klingel das Lager nicht selbst lahmlegt: je Server höchstens eine Prüfung gleichzeitig, deren Ergebnis eine Sekunde für alle gilt (**Bündelung**); hängt eine, startet 30 Sekunden keine neue; höchstens 120 je Minute und Netzadresse. Wer gebremst wird, bekommt statt 429 das zuletzt gemerkte Ergebnis — ist es älter als 15 Sekunden, gilt „gestört“: lieber Papier als ein veraltetes „alles gut“.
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
  | Geschäftstag schließen (geldfrei), Personen/PIN/Geräte | `POST /api/business-days/close` · `/users…` · `/devices…` | nur Inhaber |

  Jeder **Suchbegriff** steht nur im Körper der Anfrage, nie in der Adresse — sonst stünde ein Stück Rufnummer oder Adresse in jedem Server-Protokoll. Die **Vorschau** legt nichts an und sagt zusätzlich, ob ein **Name erwartet** wird. Hand-Bestellungen gelten gleich als quittiert. Die Kassier-Wege sind bewusst nicht eingehängt (ADR 0033).
  - `demo/` — die Vorführung `pnpm demo` (Abschnitt 4); `seed/` — Testdaten `pnpm seed`: erfundenes Restaurant in der erfundenen „Teststadt (erfunden)“ (PLZ 99910), rund um die Uhr geöffnet, Bestellungen in allen Zuständen; destruktiv, nur lokal.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung; die Erreichbarkeitsprüfung berührt keine Restaurant-Daten), Regel 8 (keine Personendaten in Adressen und Protokoll; nie die Netzadresse).

### `apps/web-staff` — die Annahme-App

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was etwas kostet und welcher Stand gilt, entscheidet der Server.
- *Was drin ist — Rahmen:*
  - `index.html` — die Startseite der App. Sie sagt dem Browser unter anderem: **Geht die Bildschirmtastatur auf, wird die Seite kleiner**, statt dass die Tastatur sich über sie legt. Das gilt für die ganze App (auch Suche in „Heute“ und PIN-Eingabe).
  - `src/App.tsx` — der **Weg vor der Arbeit** (Tablet einrichten, „Wer arbeitet jetzt?“, PIN, Personenwechsel). Sie hält die **offenen Eingaben** von „Neue Bestellung“ (überstehen einen Personenwechsel, verschwinden beim Neu-Einrichten) und den **Verbindungszustand**.
  - `src/Shell.tsx` — die **angemeldete Hülle**: Kopf mit Restaurant, Geschäftstag und den Knöpfen „+ Lieferung“, „+ Abholung“, „+ Mitnehmen“ und „Offene Eingabe“. **Ein Kopfknopf setzt den Fokus gleich ins Artikel-Suchfeld**, damit die Tastatur aufgeht; das geschieht noch innerhalb des Tipps (`flushSync`: erst sofort zeichnen, dann fokussieren), denn nur dann öffnet Chrome am Tablet die Tastatur. Ohne Verbindung bleibt der Fokus auf der Überschrift — dann wird auf Papier aufgenommen. Darunter ein **Hinweis-Bereich**: eine Bestellung in einer gerade nicht sichtbaren Eingabe wurde angelegt, abgelehnt oder ist **ungeklärt**; Eingaben wurden beim Tageswechsel verworfen; das Tablet ist voll; Verbindungs-Hinweise. Auf „Neue Bestellung“ schaltet die Hülle die **feste Höhe** ein und bei offener Tastatur den **Modus „Tastatur offen“** (beides siehe dort): Dann lässt sie die Leiste „Ansichten“ unten ganz weg, holt nach jedem Umschalten das gerade gewählte Feld oder den Knopf wieder ins Bild und hält einen Fokus, der in den verborgenen Kopf wollte, zurück, bis die Tastatur zu ist. Die Ansage für Vorleser lautet dann „Bestellart oben umstellbar, sobald die Tastatur zu ist.“ Wechselt sie die Seite, während ein Blatt offen ist, ersetzt sie dessen Verlaufseintrag, statt einen toten Eintrag zu hinterlassen.
  - `src/ErrorBoundary.tsx` + `new-order/submission-signal.ts` — **zwei Netze gegen die weiße Seite**: stürzt eine Seite ab, bleiben die Eingaben; war gerade eine Bestellung unterwegs, sagt der Hinweis es.
  - `src/api/*.ts` — die **Drähte zum Server**: 10 Sekunden Zeitlimit, jede Antwort mit Zod geprüft, jeder Stolperer ein klares Ergebnis statt eines Absturzes. Jeder Draht meldet, **wie** die Anfrage ausging (beantwortet, gestört, nicht erreichbar) — nie, was drinstand.
  - Dazu: untere Leiste, Fokus-Einschluss für Blätter, Symbole, Geräte-Code im Tablet-Speicher, Hausschrift **Nunito**, Design-System „Fokus“ und die **PWA** (der Service Worker speichert nur die App-Hülle, nie Bestelldaten).
- *Was drin ist — Verbindung (`src/connectivity/`, `api/health.ts`):* „Kein Netz → auf Papier“ ([ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md): keine Warteschlange, kein Nachsenden; [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md): wann die App umstellt).
  - `connectivity.ts` — **die Ampel**: *online*, *checking* (eine Anfrage scheiterte, gleich wird nachgesehen), *offline* und *degraded* (fluvo antwortet, ist aber gestört). Offline und gestört heißen beide: auf Papier. **Zurück auf online geht es nur nach einer gelungenen Prüfung** — ein Hotel-WLAN mit Anmeldeseite sieht für den Browser „online“ aus, ohne dass fluvo erreichbar ist.
  - `transport-signal.ts` — der Meldeweg von jedem Draht zur Ampel.
  - `api/health.ts` — die Prüfung mit 4 Sekunden Zeitlimit; nur die genaue Antwort „ok“ zählt, alles andere heißt „nicht erreichbar“.
  - `use-connectivity.ts` — hört auf Browser, Fokus und Rückkehr in den Tab und **prüft im Ausfall alle 10 Sekunden**, online nie regelmäßig.
  - `outage-notice.ts` — **die eine Quelle für alle Störungstexte** („Keine Verbindung.“, „Server gestört.“, der Weg auf Papier, „Verbindung wieder da.“), damit die Seiten nicht auseinanderlaufen.
  - `page-reload.ts` — gemeinsame **Lade-Regeln für Übersicht und „Heute“**: ein Scheitern wird nur einmal angesagt (von der Seite oder von der Hülle); kehrt die Verbindung zurück, lädt die Seite einmal still neu; scheitert schon das erste Laden, steht Ladehinweis, Fehlerfläche oder Papier-Hinweis — nie eine leere Fläche.
  - `ConnectionNotes.tsx`, `OutageNote.tsx` — die **Hinweiskästen**: „Keine Verbindung.“ bzw. „Server gestört.“ mit der Anleitung „neue Bestellungen auf Papier; was abgeholt oder geliefert wird, notieren und später nachtragen“, danach „Verbindung wieder da.“, bis jemand „Alles nachgetragen“ tippt. Sie sind **benannte Bereiche**, die ein Vorleser beim Fokus mitliest. „+ Neue Bestellung“ bleibt nutzbar (ADR 0044).
- *Was drin ist — Übersicht (`src/orders/`):* drei Spalten mit **Jetzt-Leiste**. Quittieren, Beenden und Stornieren mit **Idempotenz-Schlüssel** und **Befehlssperre**; vor dem Beenden eine Rückfrage, beim Stornieren ein Pflichtgrund (Regel 4). **„Neu laden“** ist während des Ladens gesperrt; scheitert es, **bleibt die alte Liste stehen** mit dem Hinweis „Liste nicht aktuell.“. Bei Ausfall steht der Papier-Hinweis, die Liste bleibt zum Abarbeiten sichtbar.
- *Was drin ist — Heute (`src/today/`):* alle Bestellungen des Geschäftstags mit Filtern, **ohne Tagessumme** (ADR 0033). Nummer, Name und Straße sucht das Tablet selbst; das **Ende einer Rufnummer** fragt es beim Server. Ein Blatt zeigt den **Verlauf**. Neu laden wie in der Übersicht; bei Ausfall ein Papier-Hinweis **mit der Uhrzeit des angezeigten Stands**.
- *Was drin ist — Neue Bestellung (`src/new-order/`):*
  - `NewOrderPage.tsx` — eine Eingabe in **zwei Schritten**: „Artikel“ (Karte links, Zettel rechts) und „Kunde“ (Name, Notiz für die Küche; bei Lieferung die Adresse).
  - **Feste Höhe** (`styles.css`, Block „feste Höhe“; `reveal-line.ts`) — am Tablet quer (breiter als 1100 und höher als 520 Pixel) füllt die Seite genau den Bildschirm wie eine App: Kopf, Suchfeld, Kategorien, Rufnummer, Bedienhinweis und „Weiter“ stehen still, **nur Trefferliste, Positionen und Kunden-Schritt rollen in sich**. Jeder dieser Bereiche zeigt mindestens zwei Zeilen (die Positionen bei niedrigem Bildschirm eine), denn eine Liste mit nur einer sichtbaren Zeile sieht aus wie zu Ende. Reicht die Höhe dafür nicht und ist die Tastatur zu — etwa bei starkem Zoom oder einem niedrigen Fenster —, rollt die Seite wie früher als Ganzes, damit nichts unerreichbar abgeschnitten wird. **Nichts soll beim Tippen verrutschen**, sonst trifft ein Finger die Zeile darüber und der Gast bekommt den falschen Artikel: Meldungen der Hülle schweben deshalb unten über der Liste, statt alles herunterzuschieben; der Papier-Hinweis bei Ausfall steht fest unter der Eingabespalte; eine neue oder erhöhte Position und der Hinweis „momentan aus“ werden **nur in ihrem eigenen Bereich** ins Bild gerollt, nie die ganze Seite. Die Straßenvorschläge sind hier zweieinhalb Zeilen hoch, damit Feld, Vorschlag und OpenStreetMap-Hinweis zusammen Platz haben. Die Maße sind aus den Design-System-Werten gerechnet, ohne eigene Zusatzwerte. **Am Pilot-Tablet gemessen:** Bildschirm 1280 × 800 Bildpunkte (in den Maßen des Browsers), die installierte App ist ohne Tastatur rund 755 hoch, mit Tastatur rund 400. Das Testmaß „Pilotgerät“ entspricht diesen Werten.
  - **Modus „Tastatur offen“** (`keyboard-open.ts`, Klasse `kb-open` in `Shell.tsx` und `styles.css`) — mit offener Tastatur bleiben am Tablet nur rund 400 Pixel Höhe, und darin muss die Annahme weitertippen können. **Erkennen:** Ein Browser meldet nicht, ob die Tastatur offen ist. Eine kleine Rechenregel (`isKeyboardOpen`) schließt es aus zwei Dingen: Ein Eingabefeld hat den Fokus **und** der sichtbare Bereich ist niedriger als 600 Pixel — die Grenze liegt mit Abstand zwischen den gemessenen 755 und 400. Gemessen wird über den **visualViewport** (den tatsächlich sichtbaren Ausschnitt); ein Zwei-Finger-Zoom wird herausgerechnet, fehlt der Wert, gilt die Fensterhöhe. Ein **Hook** (`useKeyboardOpen`, ein wiederverwendbarer Baustein, der auf Ereignisse lauscht) prüft neu bei Größenänderung, Fokuswechsel und Rückkehr der App aus dem Hintergrund. **Nicht unter dem Finger wegspringen:** Wer auf „Weiter“ tippt, nimmt dem Suchfeld den Fokus — endete der Modus sofort, käme der Kopf zurück, „Weiter“ rutschte rund 90 Pixel nach unten und der Tipp ginge daneben. Deshalb bleibt der Modus, solange ein Finger auf dem Bildschirm liegt, und wird erst nach dem Klick oder spätestens 300 Millisekunden nach dem Loslassen neu bewertet. **Was man sieht:** Kopfzeile, Bestellart, Schritte, Kategorien, reine Bedienhinweise und die Leiste unten sind weg; das Suchfeld steht oben, Treffer, Positionen und Kunden-Schritt rollen in eigenen Bereichen, die Seite selbst steht; der Zettel ist kompakt, „Weiter“ bleibt sichtbar. **Hinweise an der Summe bleiben immer stehen** (Stand, Ablehnungsgründe, Fehlbetrag, „Keinen Betrag nennen“ ohne Verbindung) — das sind Pflichtinhalte, keine Bedienhilfe. Der Formathinweis unter der Rufnummer erscheint erst, wenn man sie antippt (Vorleser hören ihn immer). Meldungen der Hülle schweben über dem Papier-Hinweis, statt ihn zu verdecken. Das stehende Layout gilt nur am Tablet quer; hochkant und am Handy wird nur ausgeblendet, die Seite rollt als Ganzes. Nebenbei behoben: Der Schritt-Knopf „1 Artikel“ bricht nicht mehr zu „1 Artike / l“ um. **Bekannte Grenze:** Bei starkem Browser-Zoom oder einem sehr niedrigen Fenster ohne Tastatur sieht das für die Regel genauso aus — der Modus schaltet dann auch ein (eine genauere Erkennung ist als eigene Scheibe geplant). iPads legen die Tastatur über die Seite, statt sie zu verkleinern; darauf ist der Modus nicht geprüft (der Pilot nutzt Android).
  - `DraftsBar.tsx` — **die Kopfleiste für bis zu drei Eingaben**, beschriftet mit „Bestellart · Stand“ und den **letzten drei Ziffern** der Rufnummer, nie mit einem Namen.
  - `MenuPanel.tsx`, `ItemSearch.tsx` + `use-menu-search.ts` — **Karte und Artikelsuche** („Nummer oder Name“, fragt nach kurzer Tipp-Pause den Server; späte Antworten auf einen älteren Begriff werden verworfen). Ein Artikel „momentan aus“ bleibt sichtbar, kommt aber nicht auf den Zettel.
  - `OrderTicket.tsx` + `use-order-preview.ts` — **der Bestellzettel**. Die **Summe steht nur da, wenn der Server sie gerade für genau diesen Zettel geliefert hat** — lieber kein Betrag als ein falscher, den jemand dem Gast nennt.
  - `PositionSheet.tsx` — **das Positionsblatt**: Extras der gewählten Größe und eine Positionsnotiz; jede Zeile bekommt ein frisches Blatt, damit eine Berührung im vorigen nicht nachwirkt.
  - `DeliveryFields.tsx` + `delivery-format.ts` — **die Lieferadresse**: Straße, Hausnummer, **Ort als Auswahl** aus dem Liefergebiet (kein „anderer Ort“), Stockwerk freiwillig, darunter immer „Nicht im Liefergebiet? Als Abholung aufnehmen“. Die **Zonenbox** zeigt Zone, Liefergebühr, Mindestwert und Fehlbetrag — alles aus der Vorschau des Servers. **Ohne Ort keine Summe**, denn erst der Ort bestimmt die Gebühr.
  - `StreetField.tsx` + `use-street-search.ts` — **die Straßenvorschläge** als **Combobox**: ab zwei Buchstaben fragt das Feld den Server. Gehört die gewählte Straße eindeutig zu einem Ort, wird er mit eingetragen; sonst sagt das Feld, was zu prüfen ist. Pflichthinweis „© OpenStreetMap-Mitwirkende“ (ADR 0029). Pfeiltasten rollen nur die Vorschlagsliste, nicht die Seite — sonst rutschte das Feld, in dem getippt wird, aus dem Bild. Der getippte Anfang landet nie in Adresse oder Browser-Speicher.
  - **Tipp-Schutz** (`use-sheet-tap-guard.ts` für beide Blätter, `use-box-tap.ts` für die Vorschlagsliste). Das Problem am Tresen: Ein Doppeltipp öffnet mit dem ersten Tipp ein Blatt, und **der zweite landet auf einem Knopf, den niemand gesehen hat** („Position entfernen“, „Trotzdem anlegen“). Regel: **Der zweite Tipp eines Doppeltipps zählt nie**, und ein Fingertipp zählt nur, wenn seit dem Öffnen schon ein Finger das Blatt berührt hat. In der Vorschlagsliste hält die Liste still, solange der Finger drauf ist, und übernommen wird nur die Zeile, auf der **genau dieser Finger** aufsetzte — sonst bekäme der Gast die Nachbarstraße. **Tastatur und Vorleser kommen immer durch.** Bei den Blättern wird bewusst nicht verglichen, welcher Finger tippte: ein Gerät, das Finger anders meldet, oder ein aufliegender Handballen sperrte sonst alle Knöpfe. Sichtbare Folge: Wer zwei Extras sehr schnell nacheinander entfernt, muss den zweiten Tipp wiederholen. Dazu verhindert `touch-action: manipulation` den Doppeltipp-Zoom; Zwei-Finger-Zoom bleibt.
  - `ConfirmSheet.tsx` — **ein Blatt für alle Rückfragen vor dem Anlegen** (unter Mindestwert, fehlender Name oder Rufnummer, beides zugleich in einem Blatt) und „Eingabe verwerfen?“.
  - `use-sheet-history.ts` — **die Zurück-Taste bei offenem Blatt**. Jedes Blatt legt beim Öffnen einen **Verlaufseintrag** an. Das **erste Zurück schließt nur das Blatt, ohne Wirkung**; der Fokus landet wie bei Escape. Erst das nächste Zurück verlässt „Neue Bestellung“; die Eingabe wartet in der Übersicht als „Offene Eingabe“. Schließt man per Knopf, räumt die Seite den Eintrag selbst ab. Im Eintrag steht nur eine zufällige Kennung (Regel 8).
  - `use-create-order.ts` — **das Anlegen** mit **Idempotenz-Schlüssel** je Eingabe. Ohne sichere Antwort wird die Eingabe **gesperrt** („ungeklärt“); „Erneut versuchen“ schickt genau denselben Inhalt, sodass der Server eine schon angelegte Bestellung wiedererkennt ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)).
  - **Ohne Verbindung:** Anlegen gesperrt („diese Bestellung auf Papier aufnehmen“), keine Summe, keine Vorschau, keine Suche; die Eingabe bleibt zum Abschreiben stehen. Danach wird **nichts automatisch gesendet**. `outage-marks.ts` merkt sich Eingaben aus der Störung und erinnert: „schon auf Papier aufgenommen? Dann verwerfen“ — sonst gäbe es dieselbe Pizza zweimal.
  - `OrderConfirmation.tsx` — **die Bestätigung** mit der Summe vom Server; danach löscht das Tablet Name, Rufnummer, Adresse und Notiz.
  - `order-draft.ts`, `use-drafts-store.ts` — **der Entwurf** (Bestellart, Positionen, Kundenangaben, Adresse, Stand des Anlegens, **ohne Preise**), nur im **Arbeitsspeicher** ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)), höchstens bis Ende des Geschäftstags.
  - **Ansagen für Vorleser** melden Handgriffe, Treffer, Summen-Stand, Verbindung und Ausgang — nie einen Betrag in der Zonenbox-Ansage, nie einen Suchbegriff.
- *Starten:* `pnpm --filter @fluvo/web-staff dev`; `pnpm serve` liefert die gebaute App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 4 (nur vorwärts); Regel 5 (der Zettel rechnet nie; offline gar keine Summe statt einer „vorläufigen“); Regel 8 (Suchbegriffe, Straßenanfänge und Kundendaten nie in Adresse, Browser-Speicher oder Protokoll); Regel 9 (Karte und Orte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin geliefert wird, was zu „heute“ gehört. Fehlte er, müsste jede Tür eigene Regeln haben.
- *Was drin ist:*
  - **Preise & Karte:** `price.ts`, `variants.ts`, `order-pricing.ts` (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen), `menu-item-commands.ts`, `ordering-menu.ts` (Karte zum Bestellen und Artikelsuche).
  - **Die eine Rechnung:** `order-quote.ts` — `quoteOrder` rechnet eine Bestellung durch und **schreibt nie**; `createOrderVerdict` fällt das Urteil (Liefergebiet → Positionen → Mindestwert → Obergrenzen). **`createOrder` und die Vorschau benutzen genau diese zwei Teile** ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)) — sonst könnte die Vorschau „12,50 €“ sagen und der Beleg „13,00 €“.
  - **Mindestwert-Ausnahme:** Eine Lieferung unter dem Mindestbestellwert darf trotzdem angelegt werden, ohne Begründung (FA-05). Das Tablet schickt dafür ausdrücklich `waive_minimum_order` mit. **Nur eine angemeldete Person darf das**, nie KI, Gerät oder System — das prüft schon die Datenform. Die Ausnahme steht im Protokoll (wer, wann, welche Bestellung, welcher Mindestwert). Außerhalb des Liefergebiets bleibt es gesperrt.
  - **Name erwartet?** `contact-name-rule.ts` — nur ein Hinweis, keine Sperre (Q62).
  - **Bestellung annehmen:** `create-order.ts` (der eine Eingang; Wiederholung mit gleichem Idempotenz-Schlüssel gibt dieselbe Bestellung zurück), `order-lines.ts`, `delivery-terms.ts`, `zone-assignment.ts` (Zone über PLZ und Ortsteil), `opening-hours-rule.ts`, `business-date.ts`, `order-item-notes.ts`.
  - **Orte und Straßen:** `delivery-places.ts` macht aus den Liefergebieten eine **Ortsliste** mit verständlichen Namen; angeboten wird nur, wohin auch geliefert wird. Die Straßenliste ist für alle Restaurants gemeinsam; ein kaputter Ortsname darin wird durch „PLZ …“ ersetzt und still gemeldet. `street-suggestions.ts` liefert die Vorschläge. Beides ist nur Auswahlhilfe; die Zone entscheidet beim Anlegen `zone-assignment.ts`.
  - **Lesewege:** Übersicht, Detail, Tagesliste, Rufnummern-Suche (nur IDs), Verlauf (nur Ereignisarten aus einer Positivliste). Eine kaputte Zeile kippt nie die Liste, sondern wird „Bitte ansehen“.
  - **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine an einer Stelle), Weiterschalten, Stornieren, Ändern, Quittieren.
  - **Ruht** (ADR 0033): Schicht- und Kassensturz-Befehle; in Betrieb nur der geldfreie Tagesabschluss. **Anmeldung & Verwaltung:** PIN (Sperre nach 5 Fehlversuchen), Geräte, Einladungen, Personen.
  - `deps.ts` — Uhr, IDs und Zufall werden hereingereicht, damit alles testbar ist.
- *Regeln:* Regel 3 (kennt keine Kanäle — die Ausnahme hängt an der Person, nicht am Kanal), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung“ ein bisschen anders verstehen.
- *Was drin ist:* Grundformen (`money.ts` mit `Cents`, `order-event.ts`, `idempotency-key.ts`, `search-normalize.ts`), Karte und Bestellung (`create-order.ts` mit Grenzen und der Regel „nur eine Person darf den Mindestwert erlassen“). Unter `src/http/` die Formen der Routen, u. a. `create-order-receipt.ts`, `invalid-input.ts` (die eine Form der 400-Antwort), `delivery-reads.ts` (Ortsliste und Straßenvorschläge, mit Längengrenzen, ohne Steuerzeichen) und `health.ts` (genau „ok: ja“ oder „ok: nein“). `street.ts` enthält den OpenStreetMap-Hinweis und die Grenzen für den Straßenanfang, von Tablet und Server gleich benutzt.
- *Regeln:* „Eine Definition je Datenform“ und Regel 8 — die Formen haben kein Feld für eine Rufnummer in Liste oder Suchantwort.

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank. Fehlte sie, könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:*
  - `with-tenant.ts` — **die eine Tür**: Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten.
  - `pool.ts` — der **Pool** offener Leitungen mit **Zeitgrenzen**: 5 Sekunden ohne freie Leitung → aufgeben; eine Abfrage ohne Antwort bricht ab; ruhende Leitungen werden alle 10 Sekunden angeklopft. Fällt eine ruhende Leitung weg, notiert der Pool nur Fehlername und -code, statt den Server zu beenden.
  - `ping.ts` — `pingDatabase`, die Mini-Abfrage für die Erreichbarkeitsprüfung; bewusst ohne `withTenant`, weil sie keine Tabelle liest. Neben der Anmeldung die einzige benannte Ausnahme von der einen Tür.
  - `append-order-event.ts` (Schreiber fürs Ereignis-Log mit lückenloser Nummer je Bestellung), `auth-resolvers.ts`, `schema/` und `migrations/0000…0016` (jede Tabelle mit Zeilen-Sicherheit und spaltengenauen Rechten, nirgends Löschen für die Laufzeitrolle; Personendaten in eigenen, später löschbaren Tabellen; `streets` ohne Restaurant-Bezug).
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen (Telefon, Druck, Küche). Heute gibt es **noch kein Modul**, nur die Grenzregel mit Beispielen und Test.
- *Regeln:* Regel 2 — ein Modul darf nur `core`, `schemas`, `db` benutzen.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker** (`docker-compose.yml`, `docker/postgres`): echtes PostgreSQL, gestartet mit `pnpm db:up`. Tests laufen mit der Laufzeitrolle `fluvo_app`, damit die Zeilen-Sicherheit wirklich greift.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright im echten Browser (`pnpm test:e2e`; Dateien in `e2e/`, u. a. für Lieferung, Netzausfall, Tipp-Schutz und Zurück-Taste als Android-Tablet mit Touchscreen, Extras per Tastatur, Sprung ins Suchfeld und — in den drei `hoehe-tablet*.spec.ts` — die feste Höhe in vielen Bildschirmgrößen samt Pilotmaß; `tastatur-offen.spec.ts` für den Modus „Tastatur offen“ — Playwright hat keine echte Bildschirmtastatur, sie wird durch ein niedriges Fenster mit Fokus im Feld nachgestellt), axe für Barrierefreiheit. DB- und Browser-Tests nie gleichzeitig laufen lassen — sie teilen sich eine Datenbank.
- **Wache über den Browser-Verlauf in den App-Tests** (`apps/web-staff/test/setup.ts`, `test/history-settle.ts`): Ein Zurück-Schritt der App kommt einen Wimpernschlag später an. Jeder Test, der den Verlauf bewegt, muss mit `historySettled` warten; sonst meldet das Setup einen Fehler, statt still aufzuräumen — sonst verschwände auch ein echter Fehler der App unbemerkt.
- **Eigener Port für Browser-Tests** (`tools/e2e/e2e-port.ts`, Einstellung `FLUVO_E2E_PORT`, sonst 4178): Browser-Tests und Vorführ-Server können gleichzeitig laufen.
- **Modulgrenzen-Prüfung** (`pnpm depcruise`): schlägt an, wenn ein Baustein etwas importiert, das er nicht darf (z. B. die App den Kern).
- **Prozess-Spuren-Prüfung** (`pnpm check:traces`): hält AP-Nummern und Prüfer-Namen aus dem Code fern.
- **Formatierung:** Prettier richtet allen Text einheitlich aus (`pnpm format:check`).
- **`pnpm check`:** alle Prüfungen nacheinander (Typen, Lint — auch die Design-System-Regel „keine eigenen Werte im App-CSS“ —, Spuren, Modulgrenzen, Formatierung, Tests, DB-Tests); dieselbe Kette läuft bei GitHub für jeden Pull Request.
- **Vorführung `pnpm demo`** (`apps/api/demo/`): spielt Anmeldung, Bestellen, Beenden, Suchen, Tagesliste, Verlauf, Karte, Orte und Vorschau mit erfundenen Daten über die echten Routen durch. Setzt die lokale Datenbank zurück; braucht Docker und die Datei mit den Zugangsdaten (`.env`). Nutzt noch eine echte Berliner PLZ statt der erfundenen (Folgepunkt).
- **Am Gerät:** `pnpm seed`, dann `pnpm serve` — die App per HTTPS am Tablet öffnen. Vorher alle App-Tabs schließen und den Browser-Zwischenspeicher leeren, sonst liefert der Service Worker womöglich die alte App (Q63). Einen Ausfall probiert man, indem man das WLAN abschaltet oder die Datenbank stoppt.

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; jede Tabelle hat Zeilen-Sicherheit. **Unveränderlichkeit:** Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung und Drosseln:** PIN-Sperre, Einladung nur einmal; zu viele Versuche enden mit 429.
- **Keine Personendaten nach außen:** Protokoll, Listen und Verlauf ohne Rufnummer, Suchbegriff oder Personen-ID; ein Mitschnitt aller Anfragen der App belegt, dass Suchbegriffe, Straßenanfänge und Zettel in keiner Adresse und keinem Browser-Speicher stehen.
- **Summe nur vom Server:** Vorschau und angelegte Bestellung rechnen gleich; ohne aktuelle Antwort steht nie ein Betrag da; bei Lieferung ohne Ort keine Summe; nach einer Ablehnung bleibt keine alte Summe stehen.
- **Genau einmal anlegen:** derselbe Entwurf ergibt höchstens eine Bestellung, auch bei Wiederholung; nach unklarem Ausgang geht genau derselbe Inhalt erneut hinaus.
- **Lieferung:** nur Orte, wohin auch geliefert wird; ein kaputter Ortsname wird ersetzt statt angezeigt; ein Straßenvorschlag trägt den Ort nur ein, wenn er eindeutig und wählbar ist. **Mindestwert-Ausnahme:** nur eine Person darf sie setzen; sie steht im Protokoll; außerhalb des Liefergebiets hilft sie nicht.
- **Tipp-Schutz:** Ein Doppeltipp auf „Trotzdem anlegen“ ergibt höchstens eine Bestellung, ein Doppeltipp auf eine Position öffnet nur ihr Blatt; ein Klick ohne vorheriges Antippen wirkt nicht; Tastatur und Bedienhilfen wirken immer; ein anders gemeldeter Finger oder ein Handballen sperren nichts aus. Auch im echten Browser als Android-Tablet, samt „kein Doppeltipp-Zoom“.
- **Zurück-Taste:** Bei jedem der drei Blätter schließt das erste Zurück nur das Blatt, ohne etwas anzulegen oder zu verwerfen; das nächste führt in die Übersicht, wo die Eingabe unverändert wartet. Im Verlauf steht nie etwas aus der Bestellung.
- **Fokus:** Nach einem Kopfknopf steht der Fokus im Suchfeld (ohne Verbindung auf der Überschrift).
- **Feste Höhe:** Am Tablet quer bewegt sich die Seite selbst nicht — nur Treffer, Positionen und Kunden-Schritt rollen —, bei Abholung und Lieferung, mit vielen Positionen, vielen Kategorien, Sperr- und Mindestwert-Hinweis, Straßenvorschlägen und am Pilotmaß. Eine neue Position und „momentan aus“ erscheinen im Bild, ohne dass die Seite springt; eine erscheinende Meldung oder der Papier-Hinweis verschieben nichts unter dem Finger; die Pfeiltasten in den Straßenvorschlägen rollen nur die Liste. Unter der Schwelle (schmal oder niedrig, Tastatur zu) rollt die Seite als Ganzes und alles bleibt erreichbar. Die Tastatur verkleinert die Seite (Einstellung in `index.html`). axe ohne Verstoß, Fokus-Umriss wird am Rand der Bereiche nicht abgeschnitten.
- **Tastatur offen:** Die Rechenregel schaltet nur bei Fokus in einem Eingabefeld **und** wenig Höhe ein; Zwei-Finger-Zoom allein löst sie nicht aus. Im Modus sind Kopf, Bestellart, Schritte, Kategorien und Leiste weg, die Seite steht am Tablet quer, bei Abholung und Lieferung, im Artikel- und Kunden-Schritt. Ein Tipp auf „Weiter“ trifft beim ersten Mal, weil der Modus hält, solange der Finger unten ist; nach Loslassen, Abbruch des Tipps oder Rückkehr aus dem Hintergrund bleibt keine Sperre hängen, und beim Verlassen der Seite bleiben keine Lauscher zurück. Nach dem Umschalten ist das gewählte Element im Bild, ein Fokus auf den Kopf wartet, bis der Modus endet. Summen-Hinweise samt „Keinen Betrag nennen“ bleiben sichtbar; eine Meldung verdeckt den Papier-Hinweis nicht; „1 Artikel“ bleibt einzeilig. Die älteren Höhen-Tests prüfen jetzt ausdrücklich „wenig Höhe ohne Tastatur“.
- **Kein Netz:** Die Ampel geht nur nach einer gelungenen Prüfung zurück auf online; offline oder gestört gibt es keine Summe, keine Suche und keine Anlage-Anfrage; nach der Rückkehr wird nichts von selbst gesendet; Eingaben aus der Störung tragen ihren Hinweis. Auf Übersicht und „Heute“ bleibt bei Scheitern die alte Liste stehen, ein Scheitern wird nur einmal angesagt, die Rückkehr lädt einmal neu. Am Server ergeben viele gleichzeitige Prüfungen eine einzige Datenbank-Abfrage, eine hängende blockiert höchstens 30 Sekunden, eine gebremste bekommt nie ein veraltetes „ok“; der Wegfall einer ruhenden Leitung beendet den Server nicht.
- **Mehrere Eingaben:** höchstens drei, jede mit eigenem Zettel, Kundendaten und Vorschau; sie überstehen Personenwechsel und Seitenabsturz, verschwinden beim Neu-Einrichten und Tageswechsel.
- **Quittieren, Zustand, Heute:** nur Vorwärts-Übergänge; Quittieren wirkt einmal; „Heute“ stimmt auch an Tagesgrenze und Zeitumstellung.
- **Im echten Browser:** alle drei Seiten samt Anlegen, Lieferung, mehreren Eingaben, Suche, Extras per Tastatur (Pfeiltasten blättern nur, erst Enter nimmt auf), Netzausfall; Tastatur, axe, schmale Bildschirme.
- **Regeln im Code:** Modulgrenzen, kein Test-Code im Produktionscode, keine Prozess-Spuren.

Bewusst offen (von Sirat akzeptiert): Drosseln nur je Serverprozess (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10); bei Lieferung mit vielen Positionen **und** Ausfall rollt die Seite am Pilotmaß ein Stück, „Weiter“ bleibt erreichbar.

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). Auf „Neue Bestellung“ (AP-070) fehlt noch: eine Zettel-Leiste für schmale Bildschirme, Zoom und Kontrastmodus (dazu eine genauere Tastatur-Erkennung, die starken Zoom nicht mit offener Tastatur verwechselt), Fehlerwege und Ansagen, ein Gerätedurchgang und die Störungsanzeige schon auf der Anmeldeseite (dort heute nur „Etwas ist schiefgelaufen“). **Nur geplant, noch kein Code:** AP-076 (eine Datenbank-Leitung, die in einer Bestellung am Zeitlimit scheitert, soll weggeworfen statt zurück in den Pool gegeben werden — vor dem Internet-Betrieb nötig) und AP-077 (**Gesamtpreis von Hand** ändern, im Protokoll mit beiden Beträgen; die KI darf das nie). Danach Stücke einzeln bearbeiten, Abholzeit (AP-073), Bon-Druck (ADR 0039), Stammdaten-Oberfläche, Telefon-Anschluss, Zwischenschritte der Zustandsmaschine, Löschweg für Personendaten und Härtung vor dem Internet. Bekannte Reste: einheitliche Rufnummern-Schreibweise (Q70), Obergrenze für Geräte je Restaurant (Q72), Datenbank-Prüfregeln gegen Fehlpflege.

---

## 7. Glossar

- **Akteur-Art** — wer ein Ereignis ausgelöst hat, nach außen nur als Art: KI, Mitarbeiter, Gerät, System.
- **Arbeitsspeicher** — das Kurzzeitgedächtnis der laufenden App; nach Neuladen weg, nie dauerhaft auf dem Gerät.
- **axe / Barrierefreiheit** — automatische Prüfung, ob die Oberfläche für Vorleser und Tastatur bedienbar ist.
- **Befehlssperre** — solange ein Befehl läuft, sind andere Knöpfe gesperrt; verhindert Doppel-Tipps.
- **Benannter Bereich** — ein Hinweiskasten mit Namen und Beschreibung, den ein Vorleser beim Fokus mitliest; die Ansage läuft getrennt, damit nichts doppelt klingt.
- **„Bitte ansehen“** — ein lückenhaft gespeicherter Beleg erscheint nur mit Nummer als Hinweis, statt die Liste zu kippen.
- **Bündelung (Single-Flight)** — viele gleichzeitige Fragen lösen nur eine Prüfung aus; alle bekommen dasselbe Ergebnis.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **Combobox** — Textfeld mit aufklappender Vorschlagsliste, per Finger und Tastatur bedienbar.
- **CSP / CORS / Herkunftsprüfung** — Regeln an den Browser, nur eigene Inhalte zu laden und fremden Seiten keinen Zugriff zu geben.
- **Cookie (HttpOnly)** — Wert, den der Browser automatisch mitschickt; dort liegt die Sitzung, fremder Code kann es nicht lesen.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **degraded (gestört)** — fluvo antwortet, aber die Datenbank nicht; für die Annahme wie offline.
- **Design-System „Fokus“** — die eine Mappe mit Farben, Maßen und Bausteinen für alle Oberflächen (ADR 0032); die App rechnet nur mit diesen Werten.
- **Doppeltipp** — zwei schnelle Tipps hintereinander; der Browser zählt sie als Folge.
- **Drossel (Rate-Limit)** — Zählung, die zu viele Anfragen bremst (429 mit Wartezeit).
- **Eingabe** — eine Bestellung, die gerade auf dem Tablet aufgenommen wird; bis zu drei nebeneinander.
- **Entwurf** — der Inhalt einer Eingabe (Art, Positionen, Kundenangaben, Adresse, Stand des Anlegens), ohne Preise.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis und Quelle des Verlaufs.
- **Erreichbarkeitsprüfung (Health)** — kurze Frage des Tablets an den Server „bist du samt Datenbank da?“.
- **Extra** — Zusatz zu einem Gericht; der Preis hängt an Extra × Größe.
- **Fehlergrenze (ErrorBoundary)** — Sicherheitsnetz, das bei einem Programmfehler statt einer weißen Seite einen Hinweis zeigt.
- **Feste Höhe** — die Seite füllt genau den Bildschirm wie eine App; statt der ganzen Seite rollen nur einzelne Bereiche in sich.
- **flushSync** — Anweisung, die Seite sofort neu zu zeichnen, damit der Fokus noch im selben Tipp ins Suchfeld kann.
- **Fokus-Einschluss** — in einem offenen Blatt kreist die Tab-Taste nur dort.
- **fluvo_app** — die Laufzeitrolle der Datenbank; sie kann die Zeilen-Sicherheit nicht umgehen.
- **Geschäftstag** — bis zur Tagesgrenze (Standard 04:00) zählt alles zum Vortag; offene Eingaben leben höchstens bis zu seinem Ende.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Hook** — ein wiederverwendbarer Baustein der App, der auf Ereignisse lauscht (etwa Fokus oder Größenänderung) und der Seite einen aktuellen Wert liefert.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt geschickte Aktion erkannt und nur einmal ausgeführt wird.
- **Keepalive** — regelmäßiges Anklopfen auf einer ruhenden Leitung, damit eine tote früh auffällt.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Mindestwert-Ausnahme** — eine Lieferung unter dem Mindestbestellwert, die eine Person bewusst trotzdem anlegt; steht im Protokoll.
- **Modus „Tastatur offen“** — Ansicht von „Neue Bestellung“, solange die Bildschirmtastatur offen ist: nur Suchfeld, Treffer und kompakter Zettel, Kopf und Leiste ausgeblendet.
- **Name erwartet** — Hinweis der Vorschau, ob ein Kundenname dazugehört; sperrt nie.
- **Obergrenzen** — gegen Tippfehler: 99 Stück je Position, 50 Positionen, 10 Extras, 1.000 € Einzelpreis, 10.000 € Summe.
- **OpenStreetMap** — freie Weltkarte, aus der die Straßenliste stammt; der Hinweis „© OpenStreetMap-Mitwirkende“ ist Pflicht.
- **Personendaten** — Name, Telefon, Adresse, Notizen; in eigenen Tabellen, nie im Log, nie in Adressen.
- **Pool** — Vorrat offener Leitungen zur Datenbank, die sich alle Anfragen teilen.
- **Port** — die „Hausnummer“ eines Programms am Rechner; zwei Server brauchen zwei verschiedene.
- **Positivliste** — nur ausdrücklich Erlaubtes kommt durch.
- **PWA / Service Worker** — Web-App, die sich wie installiert öffnet; der Service Worker speichert nur die App-Hülle.
- **quoteOrder** — die eine Rechnung einer Bestellung, die nur liest; `createOrder` und Vorschau nutzen sie beide.
- **Quittieren** — „gesehen, ich kümmere mich“: Häkchen an einer offenen Bestellung, kein neuer Status.
- **Route** — Adresse am Server, die eine Aktion auslöst.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **same-origin** — App und Server von derselben Web-Adresse; das Sitzungs-Cookie geht mit.
- **Schleier** — der abgedunkelte Hintergrund hinter einem offenen Blatt; ein Tipp darauf schließt das Blatt.
- **Scrollbereich** — ein Kasten, dessen Inhalt in sich rollt, während der Rest der Seite stehen bleibt.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; höchstens 24 Stunden.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Tipp-Pause** — kurze Wartezeit nach dem letzten Tipp, bevor die App den Server fragt.
- **Tipp-Schutz** — ein Fingertipp zählt nur, wenn er im Blatt oder in der Liste auch aufgesetzt hat, und der zweite Tipp eines Doppeltipps zählt nie.
- **touch-action: manipulation** — Anweisung an den Browser, bei Doppeltipp nicht zu zoomen; Zwei-Finger-Zoom bleibt.
- **Transaktion** — Arbeitsvorgang in der Datenbank, der ganz oder gar nicht passiert.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2).
- **ungeklärt** — eine abgeschickte Bestellung ohne sichere Antwort; gesperrt, bis sie erneut gesendet oder bewusst verworfen wird.
- **Verbindungszustand (Ampel)** — online, wird geprüft, offline oder gestört; bei offline und gestört wird auf Papier gearbeitet.
- **Verlaufseintrag** — ein Lesezeichen im Browser-Verlauf, zu dem die Zurück-Taste springt; ein offenes Blatt legt eines an, damit Zurück zuerst das Blatt schließt.
- **Viewport** — der sichtbare Ausschnitt der Seite im Browser; eine Einstellung legt fest, dass die Bildschirmtastatur ihn verkleinert.
- **visualViewport** — die Angabe des Browsers, wie groß der wirklich sichtbare Ausschnitt gerade ist; daran erkennt die App, dass die Tastatur Platz wegnimmt.
- **Vorschau** — zeigt vor dem Anlegen Summe, Gebühr, Mindestwert und ob angenommen würde; legt nichts an.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zeitlimit** — Frist, nach der eine Anfrage aufgibt, statt endlos zu warten.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone / Zonenbox** — Liefergebiet über PLZ und Ortsteil, mit Gebühr und Mindestwert; die Zonenbox zeigt diese Werte vom Server an.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants, der beweist, dass keines die Daten des anderen sieht.

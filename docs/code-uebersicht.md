# Code-Übersicht — was im fluvo-Code steckt

- **Stand:** 2026-11-01 (Lieferung mit Ort und Straßenvorschlägen; „Kein Netz → auf Papier“ auf allen Seiten; Tipp-Schutz; Zurück-Taste schließt zuerst ein Blatt; Kopfknöpfe springen ins Suchfeld) · gepflegt vom Agenten `code-erklaerer`
- **Für wen:** Sirat — was es gibt, wofür es da ist, wie die Teile zusammenhängen. Wann was entstand, steht in den AP-Dateien und in Git, nicht hier.

---

## 1. In einem Absatz

fluvo kann heute eine **Speisekarte führen** (Kategorien, Artikel mit Nummer, Größen mit Preis, Extras mit Aufpreis je Größe), **Preise rechnen** (nur fester Code in ganzen Cent, nie die KI — Regel 5) und über den einen Kern-Befehl `createOrder` **Bestellungen annehmen**, egal ob von der Telefon-KI oder von Hand (Regel 3), mit Prüfung von Liefergebiet, Mindestwert und Öffnungszeit. Eine offene Bestellung lässt sich ändern und nur vorwärts beenden. Ein **Server mit Anmeldung** (registriertes Tablet + PIN) liefert die **Annahme-App** aus. Sie hat drei Seiten: die **Übersicht** (offene Bestellungen, Quittieren, Beenden, Stornieren), **„Heute“** (alle Bestellungen des Geschäftstags mit Filtern, Suche und Verlauf) und **„Neue Bestellung“**: bis zu **drei Bestellungen nebeneinander**, Artikelsuche, Extras und Notizen, und Anlegen für **Abholung, Mitnehmen und Lieferung** — bei Lieferung mit **Ortsauswahl, Straßenvorschlägen** und auf Wunsch **unter dem Mindestwert als Ausnahme**. Fällt das Netz aus oder ist der Server gestört, sagt die App **„auf Papier aufnehmen“** und legt nichts an. Jede Summe rechnet nur der Server. **fluvo kassiert vorerst nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)). **Noch nicht da:** Stücke einzeln bearbeiten, Gesamtpreis von Hand ändern, der Rest der Robustheit (Fehlerwege, Tablet-Bedienung, Gerätetest), Bon-Druck, Telefon-Anschluss, Zwischenschritte Küche/unterwegs, eine Oberfläche für Personen und Geräte, ein echter Mail-Dienst und der Löschweg für Personendaten.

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

**Als Restaurant gedacht:** `apps/api` ist der **Tresen mit Türsteher** — prüft den Ausweis (Sitzung), bremst Leute, die zu oft fragen, und reicht die App ans Tablet. Neu hat er eine **Klingel am Lager**: das Tablet fragt „seid ihr da?“, und der Tresen schaut kurz ins Lager, ob es antwortet. `packages/core` ist die **Küchenleitung** — führt die Karte, rechnet, nimmt Bestellungen an und weiß, wohin geliefert wird. `packages/schemas` ist das **Formular-Set**, damit jeder dasselbe meint. `packages/db` ist das **Lager mit genau einer Tür** („für welches Restaurant kommst du?“). `packages/modules` werden später die **Stationen** (Telefon, Drucker, Küche). `apps/web-staff` ist der **Arbeitsplatz am Tresen**: an der Übersicht arbeitet man ab, in „Heute“ blättert man nach, auf „Neue Bestellung“ schreibt man bis zu drei Bestellzettel gleichzeitig. Geht das Licht aus (Netz weg), hängt dort sofort das Schild „Ab jetzt auf Papier“.

---

## 3. Die Bausteine einzeln

### `apps/api` — der Server mit Türsteher

- *Wofür:* Die einzige Tür von außen. Er prüft jede Anfrage, nimmt Restaurant, Rolle und Person aus der Sitzung und reicht an den Kern weiter. Fehlte er, gäbe es keinen Weg vom Tablet zu den Daten.
- *Was drin ist:*
  - `src/app.ts`, `server.ts` — bauen und starten den Server (`pnpm serve`, mit HTTPS fürs Tablet), registrieren alle Routen unter `/api` und liefern die App **same-origin** aus.
  - `src/plugins/security-headers.ts`, `plugins/auth.ts` — strenge **CSP**, enge **CORS**-Liste, **Herkunftsprüfung**; **der Türsteher** liest das Sitzungs-Cookie (höchstens 24 Stunden, ans Gerät gebunden).
  - `src/logger.ts` — protokolliert nur Methode, Routen-Muster, Status und Fehlertyp, nie Inhalte (Regel 8).
  - `src/http-result.ts` — prüft Anfragen mit Zod und übersetzt Kern-Ergebnisse in Status-Codes; ein Formfehler kommt als 400 mit Feldnamen und Fehlerart, nie mit dem Wert.
  - `src/throttle.ts` — **die Drosseln**: je eine eigene für Anmelden, Rufnummern-Suche, Artikelsuche, Straßensuche, Vorschau und Erreichbarkeitsprüfung, damit eifriges Tippen an einer Stelle die andere nicht blockiert. Wer gebremst wird, bekommt 429 mit Wartezeit (Ausnahme: die Erreichbarkeitsprüfung, siehe unten). Gilt je Serverprozess, kein Redis (Regel 1).
  - `src/routes/health.ts` — **die Erreichbarkeitsprüfung** `GET /api/health`, offen ohne Anmeldung. Sie fragt die Datenbank mit einer Mini-Abfrage („bist du da?“); kommt binnen kurzer Frist keine Antwort, sagt sie „gestört“ (503), und das Tablet stellt auf Papier um. Drei Schutzmaßnahmen, damit die Klingel das Lager nicht selbst lahmlegt: **Bündelung** (je Server läuft höchstens eine Prüfung, alle Fragenden bekommen dasselbe Ergebnis, das eine Sekunde gilt), **Sperre bei Hängern** (hängt eine Prüfung, startet bis zu 30 Sekunden keine neue — so stapeln sich keine) und eine **großzügige Bremse** (120 je Minute und Netzadresse). Wer gebremst wird, bekommt kein 429, sondern das zuletzt gemerkte Ergebnis — sonst sähe ein Tablet hinter derselben Adresse einen echten Ausfall nicht. Ist dieses Ergebnis älter als 15 Sekunden, gilt „gestört“: lieber Papier als ein veraltetes „alles gut“.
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

  Jeder **Suchbegriff** steht nur im Körper der Anfrage, nie in der Adresse — sonst stünde ein Stück Rufnummer oder Adresse in jedem Server-Protokoll. Die **Vorschau** legt nichts an und sagt zusätzlich, ob ein **Name erwartet** wird. Hand-Bestellungen über `POST /api/orders` gelten gleich als quittiert. Die Kassier-Wege sind bewusst nicht eingehängt (ADR 0033).
  - `demo/` — die Vorführung `pnpm demo` (Abschnitt 4); `seed/` — Testdaten `pnpm seed` mit erfundenem Restaurant in der erfundenen „Teststadt (erfunden)“ (PLZ 99910), **rund um die Uhr geöffnet** (zwei Fenster 00–12 und 12–24 Uhr, damit auch die Minute vor Mitternacht offen ist) und Bestellungen in allen Zuständen; destruktiv, nur lokal.
- *Regeln:* Regel 3 (eine Tür für alle Kanäle), Regel 6 (Restaurant nur aus der Sitzung; die Erreichbarkeitsprüfung berührt keine Restaurant-Daten), Regel 8 (keine Personendaten in Adressen und Protokoll; von einem Prüf-Fehler wird nur der Fehlername notiert, die Netzadresse nie).

### `apps/web-staff` — die Annahme-App

- *Wofür:* Die App im Browser des Tablets. Sie zeigt an und schickt Befehle; was erlaubt ist, was etwas kostet und welcher Stand gilt, entscheidet der Server.
- *Was drin ist — Rahmen:*
  - `src/App.tsx` — der **Weg vor der Arbeit** (Tablet einrichten, „Wer arbeitet jetzt?“, PIN, Personenwechsel). Sie hält die **offenen Eingaben** von „Neue Bestellung“ (überstehen einen Personenwechsel, verschwinden beim Neu-Einrichten) und den **Verbindungszustand** (unten).
  - `src/Shell.tsx` — die **angemeldete Hülle**: Kopf mit Restaurant, Geschäftstag und den Knöpfen „+ Lieferung“, „+ Abholung“, „+ Mitnehmen“, dazu „Offene Eingabe“. **Ein Kopfknopf setzt den Fokus gleich ins Artikel-Suchfeld** (ebenso „+ Neue Bestellung“ in der Eingabe-Leiste), damit die Bildschirmtastatur aufgeht und sofort getippt werden kann. Das passiert noch innerhalb des Tipps (`flushSync`: die Seite wird sofort gezeichnet, dann fokussiert) — Chrome am Tablet öffnet die Tastatur nur dann. Vorleser hören dafür z. B. „Neue Bestellung, Abholung. Bestellart oben umstellbar.“ Ohne Verbindung bleibt der Fokus auf der Überschrift, denn dann wird auf Papier aufgenommen. Darunter ein **Hinweis-Bereich**: eine Bestellung in einer gerade nicht sichtbaren Eingabe wurde angelegt, abgelehnt oder ist **ungeklärt**; Eingaben wurden beim Tageswechsel verworfen; das Tablet ist voll; und die **Verbindungs-Hinweise**. Wechselt die Verbindung, sagt die Hülle das an einer Stelle für Vorleser an. Wechselt die Hülle die Seite, während noch der Verlaufseintrag eines Blatts oben steht, **ersetzt** sie diesen Eintrag durch die neue Adresse, statt einen weiteren anzulegen — sonst bliebe ein toter Eintrag, und ein späteres Zurück liefe ins Leere.
  - `src/ErrorBoundary.tsx` + `new-order/submission-signal.ts` — **zwei Netze gegen die weiße Seite**: stürzt eine Seite ab, bleiben die Eingaben; war gerade eine Bestellung unterwegs, sagt der Hinweis es.
  - `src/api/*.ts` — die **Drähte zum Server**: 10 Sekunden Zeitlimit, jede Antwort mit Zod geprüft, jeder Stolperer ein klares Ergebnis statt eines Absturzes. Jeder Draht meldet zusätzlich, **wie** die Anfrage ausging (beantwortet, Server gestört, nicht erreichbar) — nie, was drinstand.
  - Dazu: untere Leiste, Fokus-Einschluss für Blätter, Symbole, Geräte-Code im Tablet-Speicher, Hausschrift **Nunito**, Design-System „Fokus“ und die **PWA** (der Service Worker speichert nur die App-Hülle, nie Bestelldaten).
- *Was drin ist — Verbindung (`src/connectivity/`, `api/health.ts`):* „Kein Netz → auf Papier“ ([ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md): keine Warteschlange, kein späteres Nachsenden; [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md): wann die App umstellt).
  - `connectivity.ts` — **die Ampel** mit vier Ständen: *online*, *checking* (eine Anfrage ist gescheitert, gleich wird nachgesehen), *offline* (kein Netz zu fluvo) und *degraded* (fluvo antwortet, ist aber gestört). Offline und gestört gelten für die Annahme gleich: auf Papier. Der Browser darf „offline“ sofort melden; **zurück auf online geht es nur nach einer gelungenen Prüfung** — denn ein Hotel-WLAN mit Anmeldeseite sieht für den Browser „online“ aus, ohne dass fluvo erreichbar ist.
  - `transport-signal.ts` — der **Meldeweg** von jedem Draht zur Ampel. Scheitert eine Anfrage, schaltet die Ampel auf „wird geprüft“.
  - `api/health.ts` — **die Prüfung**: fragt `GET /api/health` mit 4 Sekunden Zeitlimit. Nur die genaue Antwort „ok“ zählt; eine fremde Seite, eine Umleitung oder ein 429 von irgendwem dazwischen heißt „nicht erreichbar“.
  - `use-connectivity.ts` — hängt die Ampel an die Wirklichkeit: hört auf den Browser, auf Fokus und Rückkehr in den Tab und **prüft im Ausfall alle 10 Sekunden** — online nie regelmäßig.
  - `outage-notice.ts` — **die eine Quelle für alle Störungstexte**: dieselben Sätze („Keine Verbindung.“, „Server gestört.“, der Weg auf Papier, „Verbindung wieder da.“) für die Anmeldeseite, die Übersicht und „Heute“, damit die Seiten nicht auseinanderlaufen. Fehlte sie, stünde auf jeder Seite ein leicht anderer Satz.
  - `page-reload.ts` — **die gemeinsamen Lade-Regeln für Übersicht und „Heute“** (die zwei Seiten, die nur zeigen): Jeder Ladeversuch bekommt beim Start einen **Stempel** des Verbindungsstands. Scheitert er, sagt die Seite das nur selbst an, wenn sich die Verbindung seitdem nicht geändert hat — sonst spricht schon die App-Hülle, und ein doppelter Hinweis entfällt. Kommt die Verbindung zurück, lädt die Seite **einmal still neu**, weil die Liste veraltet sein kann. Scheitert das **erste** Laden ohne Liste, entscheidet sie zwischen Ladehinweis, Fehlerfläche (nur online) und Papier-Hinweis (offline/gestört) — nie eine leere Fläche.
  - `ConnectionNotes.tsx` — **die Hinweise in der Übersicht**: „Keine Verbindung.“ bzw. „Server gestört.“ mit der Anleitung „neue Bestellungen auf Papier aufnehmen; was abgeholt oder geliefert wird, notieren und später nachtragen“. Danach „Verbindung wieder da.“, bis jemand „Alles nachgetragen“ tippt. Die Hinweise sind **benannte Bereiche** (Titel als Name, Text und Schritte als Beschreibung), die ein Vorleser beim Fokus mitliest; den Wechsel sagt die Hülle an einer Stelle an, damit es nicht doppelt klingt. „+ Neue Bestellung“ bleibt nutzbar (bewusste Abweichung vom Prototyp, ADR 0044).
  - `OutageNote.tsx` — **derselbe benannte Störungshinweis für die Bildschirme vor der Hülle und für „Heute“**: Titel und Weg auf Papier als ein Kasten, als Fokusziel; die Kurzansage für Vorleser läuft getrennt, damit der Hinweis nicht doppelt vorgelesen wird.
- *Was drin ist — Übersicht (`src/orders/`):* drei Spalten mit **Jetzt-Leiste**. Quittieren, Beenden und Stornieren mit **Idempotenz-Schlüssel**, **Befehlssperre** gegen Doppel-Tipps und Fokus danach; vor dem Beenden eine Rückfrage, beim Stornieren ein Pflichtgrund (Regel 4). **„Neu laden“** holt den Stand neu; während es lädt, steht auf dem Knopf „Lädt …“ und er ist gesperrt — kein zweiter Abruf durch Doppeltipp. **Scheitert ein Neuladen, bleibt die zuletzt geladene Liste stehen** (lieber ein alter Stand zum Nachsehen als eine leere Seite); darüber der ruhige Hinweis „Liste nicht aktuell.“. Ist das Netz weg oder der Server gestört, steht stattdessen der Papier-Hinweis der Hülle — die Übersicht bleibt zum Abarbeiten der offenen Bestellungen sichtbar.
- *Was drin ist — Heute (`src/today/`):* alle Bestellungen des Geschäftstags mit Filtern, **ohne Tagessumme** (ADR 0033). Nummer, Name und Straße sucht das Tablet selbst; das **Ende einer Rufnummer** fragt es beim Server. Ein Blatt zeigt den **Verlauf**. „Neu laden“ und der Hinweis „Liste nicht aktuell.“ wirken wie in der Übersicht. Bei Ausfall steht über der Liste ein **Papier-Hinweis mit der Uhrzeit des angezeigten Stands** („Angezeigt ist der Stand von …“), damit klar ist, wie frisch die Zahlen sind; kommt die Verbindung zurück, lädt „Heute“ von selbst einmal neu.
- *Was drin ist — Neue Bestellung (`src/new-order/`):*
  - `NewOrderPage.tsx` — eine Eingabe in **zwei Schritten**: „Artikel“ (Karte links, Zettel rechts) und „Kunde“ (Name, Notiz für die Küche; bei Lieferung zusätzlich die Adresse). Anlegen geht für alle drei Bestellarten.
  - `DraftsBar.tsx` — **die Kopfleiste für bis zu drei Eingaben**, beschriftet mit „Bestellart · Stand“ und den **letzten drei Ziffern** der Rufnummer, nie mit einem Namen.
  - `MenuPanel.tsx`, `ItemSearch.tsx` + `use-menu-search.ts` — **Karte und Artikelsuche** („Nummer oder Name“, fragt nach kurzer Tipp-Pause den Server; späte Antworten auf einen älteren Begriff werden verworfen). Ein Artikel „momentan aus“ bleibt sichtbar, kommt aber nicht auf den Zettel.
  - `OrderTicket.tsx` + `use-order-preview.ts` — **der Bestellzettel**. Die **Summe steht nur da, wenn der Server sie gerade für genau diesen Zettel geliefert hat** — lieber kein Betrag als ein falscher, den jemand dem Gast nennt.
  - `PositionSheet.tsx` — **das Positionsblatt**: Extras der gewählten Größe und eine Positionsnotiz. „Fertig“, „Position entfernen“, die „× entfernen“-Knöpfe der Extras und der abgedunkelte Hintergrund (der **Schleier**) haben den Tipp-Schutz (unten). Jede Zeile des Zettels bekommt ein eigenes, frisches Blatt (`NewOrderPage.tsx` gibt ihm dafür einen eigenen Schlüssel je Zeile) — sonst gälte eine Berührung im Blatt der vorigen Position schon als „angetippt“ für die nächste.
  - `DeliveryFields.tsx` + `delivery-format.ts` — **die Lieferadresse**: Straße, Hausnummer, **Ort als Auswahl** aus den Orten des Liefergebiets (einen „anderen Ort“ gibt es nicht), Stockwerk freiwillig. Unter dem Ort steht immer der Ausweg „Nicht im Liefergebiet? Als Abholung aufnehmen“. Darunter die **Zonenbox**: Zone, Liefergebühr, Mindestwert und Fehlbetrag („noch 3,50 € bis zum Mindestbestellwert“) — alles aus der Vorschau des Servers. **Ohne Ort gibt es keine Summe**, denn erst der Ort bestimmt die Liefergebühr. Fehlen Straße, Hausnummer oder Ort, lässt sich nicht anlegen.
  - `StreetField.tsx` + `use-street-search.ts` — **die Straßenvorschläge**: ab zwei Buchstaben und nach kurzer Tipp-Pause fragt das Feld den Server und zeigt eine Liste (eine **Combobox** — Textfeld mit aufklappender Vorschlagsliste). Wählt man eine Straße, die eindeutig zu einem Ort gehört, wird der Ort gleich mit eingetragen (`pickStreetSuggestion` in `order-draft.ts`); sonst sagt das Feld „bitte Ort wählen“, „Der Ort dieser Straße ist nicht wählbar — Ort prüfen.“ oder „Ort geändert auf …“. Unten steht immer „© OpenStreetMap-Mitwirkende“ — Pflicht, weil die Straßenliste aus OpenStreetMap stammt (ADR 0029). Bremst der Server, wartet das Feld; der getippte Anfang landet nie in Adresse oder Browser-Speicher.
  - `use-box-tap.ts` — **Tipp-Schutz für die Vorschlagsliste**: Am Tablet kann zwischen Fingeraufsetzen und „Klick“ eine neue Liste erscheinen. Deshalb hält die Liste still, solange der Finger drauf ist, und übernommen wird nur die Zeile, auf der der Finger aufgesetzt hat — sonst bekäme der Gast womöglich die Nachbarstraße. Der Tipp merkt sich dafür, **welcher Finger** aufgesetzt hat: Setzt ein zweiter Finger auf eine andere Zeile, übernimmt der Klick des ersten nichts; hebt ein fremder Finger irgendwo anders ab, bleibt die Liste stehen. Ein Klick **ohne vorheriges Antippen in der Liste** übernimmt keine Straße mehr — sonst könnte die wachsende Liste unter einen Finger rutschen, der daneben getippt hat. Tastatur und Vorleser kommen weiter durch. Nach dem Loslassen gilt die Marke nur eine halbe Sekunde, damit nichts hängen bleibt.
  - `described-by.ts` — kleine Hilfe, die einem Feld genau die gerade sichtbaren Hinweise für Vorleser zuordnet.
  - `ConfirmSheet.tsx` — **ein Blatt für alle Rückfragen vor dem Anlegen**: „Unter dem Mindestbestellwert — trotzdem anlegen?“, fehlender Name oder fehlende Rufnummer, oder beides zugleich in einem Blatt (statt zwei nacheinander, wegen Doppeltipp-Gefahr). Außerdem „Eingabe verwerfen?“. Alle Knöpfe und der Schleier haben den Tipp-Schutz (nächster Punkt).
  - `use-sheet-tap-guard.ts` — **der gemeinsame Tipp-Schutz für beide Blätter** (Rückfrage und Positionsblatt). Das Problem am Tresen: Jemand tippt doppelt auf eine Position oder auf „Anlegen“. Der erste Tipp öffnet ein Blatt, und **der zweite Tipp landet in dem Blatt, das gerade erst aufging** — auf einem Knopf, den niemand gesehen hat, etwa „Position entfernen“ oder „Trotzdem anlegen“. Die Regel: Der **zweite Tipp eines Doppeltipps zählt nie**, ohne Ausnahme. **Tastatur und Vorleser** (Bedienhilfen, die nicht antippen) kommen immer durch — dort schützt schon, dass der Fokus beim Öffnen auf der Überschrift steht. Ein Fingertipp zählt nur, wenn **seit dem Öffnen schon irgendein Finger das Blatt berührt hat**; ein Klick, der ohne Antippen im Blatt ankommt, verpufft. Bewusst **nicht** gemacht: vergleichen, **welcher Finger** getippt hat. Meldet ein Gerät den Finger beim Klick anders als beim Aufsetzen, oder lag zuerst der Handballen auf, wären sonst alle Knöpfe still tot — ein ausgesperrtes Tablet wiegt schwerer als der seltene Fall, dass ein zweiter Finger das Blatt streift. Eine Zeitsperre gibt es auch nicht. **Die eine sichtbare Folge:** Wer zwei Extras sehr schnell nacheinander mit „× entfernen“ wegtippt, erlebt, dass der zweite Tipp verpufft (das Gerät hält ihn für einen Doppeltipp) — einfach nochmal tippen. Grenze: Ein sehr alter Browser ohne Zeiger-Meldungen könnte die Blätter per Finger gar nicht bedienen; die App zielt auf Chrome auf Android-Tablets.
  - `use-sheet-history.ts` — **die Zurück-Taste des Tablets bei offenem Blatt** (Positionsblatt, Rückfrage vor dem Anlegen, Rückfrage vor dem Verwerfen). Auf Android ist Zurück der natürliche Weg, ein Blatt loszuwerden. Deshalb legt jedes Blatt beim Öffnen einen **Verlaufseintrag** an (ein Lesezeichen im Browser-Verlauf, ohne neue Adresse). Das **erste Zurück schließt nur das Blatt — ohne Wirkung**: nichts wird angelegt, nichts verworfen. Der Fokus landet wie bei Escape (auf der Position, im ersten fehlenden Feld oder auf dem Knopf, der das Blatt öffnete; das macht `NewOrderPage.tsx`). Erst das **nächste Zurück verlässt „Neue Bestellung“**; die Eingabe bleibt im Arbeitsspeicher und steht in der Übersicht als „Offene Eingabe“. Schließt man das Blatt **per Knopf**, räumt die Seite den Eintrag selbst wieder ab — sonst kostete das nächste Zurück einen Tipp, der nichts tut. Im Eintrag steht nur eine **zufällige Kennung**, nie etwas aus der Bestellung (Regel 8). Bekannte Grenzen, am Gerät zu beobachten: Chrome überspringt beim Zurück womöglich Einträge, die ohne Antippen entstanden sind, und in seltenen Fällen von wenigen Millisekunden kann ein Blatt ohne Eintrag bleiben (dann verlässt Zurück gleich die Seite).
  - Dazu im Design-System (`bausteine.css`): Blätter, Schleier und Vorschlagsliste tragen `touch-action: manipulation` — **kein Doppeltipp-Zoom** mehr, der einen zweiten Tipp verschluckt oder verschiebt; das Zoomen mit zwei Fingern bleibt erlaubt.
  - `use-create-order.ts` — **das Anlegen** mit **Idempotenz-Schlüssel** je Eingabe. Kommt keine sichere Antwort, wird die Eingabe **gesperrt** („ungeklärt“); „Erneut versuchen“ schickt genau denselben Inhalt, sodass der Server eine schon angelegte Bestellung wiedererkennt ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)). **Ohne Verbindung schickt es gar nicht erst los.**
  - **Ohne Verbindung auf dieser Seite:** Anlegen ist gesperrt mit dem Grund „Offline: diese Bestellung auf Papier aufnehmen.“ bzw. „Server gestört: …“; keine Summe, keine Vorschau, keine Suche; Karte und Ortsliste sagen „ohne Verbindung nicht verfügbar — auf Papier aufnehmen“. Die Eingabe bleibt zum Abschreiben stehen. Kommt die Verbindung zurück, wird **nichts automatisch gesendet** — das Personal hat inzwischen ja womöglich einen Papierzettel geschrieben.
  - `outage-marks.ts` — **die Merkzettel aus der Störung**: merkt sich jede Eingabe, die während des Ausfalls offen war. Danach steht an ihr „Während der Störung offen — schon auf Papier aufgenommen? Dann verwerfen, nicht zusätzlich anlegen.“ (ein Hinweis, keine Sperre). Wird eine noch während der Störung abgeschickte Eingabe doch angelegt, sagt die Bestätigung „Während der Störung angelegt — Papierzettel nicht zusätzlich weitergeben.“ Sonst gäbe es dieselbe Pizza zweimal: einmal auf Papier, einmal im System.
  - `OrderConfirmation.tsx` — **die Bestätigung** mit der Summe der angelegten Bestellung vom Server. Danach löscht das Tablet Name, Rufnummer, Adresse und Notiz.
  - `order-draft.ts`, `use-drafts-store.ts` — **der Entwurf** (Bestellart, Positionen, Kundenangaben, Adresse, Stand des Anlegens, **ohne Preise**), nur im **Arbeitsspeicher** ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)); er lebt höchstens bis zum Ende des Geschäftstags.
  - **Ansagen für Vorleser** melden Handgriffe, Treffer, Summen-Stand, Verbindung und Ausgang — nie einen Betrag in der Zonenbox-Ansage, nie einen Suchbegriff.
- *Starten:* `pnpm --filter @fluvo/web-staff dev`; `pnpm serve` liefert die gebaute App über den echten Server aus.
- *Regeln:* Regel 2 sinngemäß (nur `@fluvo/schemas`, nie der Kern — maschinell gesichert); Regel 4 (nur vorwärts); Regel 5 (der Zettel rechnet nie; offline gibt es gar keine Summe statt einer „vorläufigen“); Regel 8 (Suchbegriffe, Straßenanfänge und Kundendaten nie in Adresse, Browser-Speicher oder Protokoll); Regel 9 (Karte und Orte nur vom Server).

### `packages/core` — der Kern

- *Wofür:* Alle fachlichen Entscheidungen — Preise, erlaubte Zustände, wohin geliefert wird, was zu „heute“ gehört. Fehlte er, müsste jede Tür eigene Regeln haben.
- *Was drin ist:*
  - **Preise & Karte:** `price.ts`, `variants.ts`, `order-pricing.ts` (Positionen einfrieren, Aufpreise, Liefergebühr, Mindestwert, Obergrenzen), `menu-item-commands.ts`, `ordering-menu.ts` (Karte zum Bestellen und Artikelsuche).
  - **Die eine Rechnung:** `order-quote.ts` — `quoteOrder` rechnet eine Bestellung durch und **schreibt nie**; `createOrderVerdict` fällt das Urteil (Liefergebiet → Positionen → Mindestwert → Obergrenzen). **`createOrder` und die Vorschau benutzen genau diese zwei Teile** ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)) — sonst könnte die Vorschau „12,50 €“ sagen und der Beleg „13,00 €“.
  - **Mindestwert-Ausnahme:** Bei einer Lieferung unter dem Mindestbestellwert darf die Annahme trotzdem anlegen — ohne Begründung (FA-05 Ausnahme 4b). Das Tablet schickt dafür ausdrücklich `waive_minimum_order` („Mindestwert erlassen“) mit. **Nur eine angemeldete Person darf das**, nie die KI, ein Gerät oder das System — das prüft schon die Datenform. Die Ausnahme steht **im Protokoll** (wer, wann, welche Bestellung, welcher Mindestwert), nicht als Vermerk in der Übersicht. Außerhalb des Liefergebiets bleibt es gesperrt.
  - **Name erwartet?** `contact-name-rule.ts` — nur ein Hinweis, keine Sperre (Q62).
  - **Bestellung annehmen:** `create-order.ts` (der eine Eingang; gleiche Wiederholung mit gleichem Idempotenz-Schlüssel gibt dieselbe Bestellung zurück), `order-lines.ts`, `delivery-terms.ts`, `zone-assignment.ts` (welche Zone gilt, über PLZ und Ortsteil), `opening-hours-rule.ts`, `business-date.ts`, `order-item-notes.ts`.
  - **Orte und Straßen:** `delivery-places.ts` macht aus den Liefergebieten eine **Ortsliste** mit verständlichen Namen (Ortsteil; sonst der eine Ortsname, den die Straßenliste für diese PLZ kennt; sonst „PLZ 99910“; doppelte Namen bekommen die PLZ dazu). Angeboten wird nur, wohin auch geliefert wird. **Ortsnamen-Schutz:** Die Straßenliste ist für alle Restaurants gemeinsam. Steht dort ein kaputter Ortsname (unsichtbare Steuerzeichen, zu lang), wird er nicht angezeigt, sondern durch „PLZ …“ ersetzt und still gemeldet — so kann ein Fehler in fremden Daten die Ortsauswahl nicht verderben. `street-suggestions.ts` liefert die Vorschläge. Beides ist nur Auswahlhilfe; die Zone entscheidet beim Anlegen weiter `zone-assignment.ts`.
  - **Lesewege:** Übersicht, Detail, Tagesliste, Rufnummern-Suche (nur IDs), Verlauf (nur Ereignisarten aus einer Positivliste). Eine kaputte Zeile kippt nie die Liste, sondern wird „Bitte ansehen“.
  - **Zustand & Ändern:** `order-transitions.ts` (die Zustandsmaschine an einer Stelle), Weiterschalten, Stornieren, Ändern, Quittieren.
  - **Ruht** (ADR 0033): Schicht- und Kassensturz-Befehle; in Betrieb nur der geldfreie Tagesabschluss. **Anmeldung & Verwaltung:** PIN (Sperre nach 5 Fehlversuchen), Geräte, Einladungen, Personen.
  - `deps.ts` — Uhr, IDs und Zufall werden hereingereicht, damit alles testbar ist.
- *Regeln:* Regel 3 (kennt keine Kanäle — die Ausnahme hängt an der Person, nicht am Kanal), Regel 4, Regel 5 (alles Rechnen hier), Regel 7 (Log nur lesen oder anfügen).

### `packages/schemas` — die Datenformen

- *Wofür:* Die eine Beschreibung jeder Datenform (Zod); Server und App prüfen gegen dieselbe Vorlage. Fehlte sie, würde jeder Teil „Bestellung“ ein bisschen anders verstehen.
- *Was drin ist:* Grundformen (`money.ts` mit `Cents`, `order-event.ts`, `idempotency-key.ts`, `search-normalize.ts`), Karte und Bestellung (`create-order.ts` mit den Grenzen und der Regel „nur eine Person darf den Mindestwert erlassen“; `order-event.ts` mit der Form des Ausnahme-Eintrags im Protokoll). Unter `src/http/` die Formen der Routen, u. a. `create-order-receipt.ts` (die App liest beim Anlegen nur Bestell-ID und Nummer), `invalid-input.ts` (die eine Form der 400-Antwort), `delivery-reads.ts` (Ortsliste und Straßenvorschläge, mit Längengrenzen und ohne Steuerzeichen) und `health.ts` (die Antwort der Erreichbarkeitsprüfung: genau „ok: ja“ oder „ok: nein“, sonst nichts). `street.ts` enthält den Pflichthinweis „© OpenStreetMap-Mitwirkende“ und die gemeinsamen Grenzen für den Straßenanfang (mindestens 2, höchstens eine feste Zahl Zeichen) — einmal festgelegt, von Tablet und Server gleich benutzt.
- *Regeln:* „Eine Definition je Datenform“ und Regel 8 — die Formen haben schlicht kein Feld für eine Rufnummer in Liste oder Suchantwort.

### `packages/db` — der Datenbank-Zugang

- *Wofür:* Die einzige Tür zur Datenbank. Fehlte sie, könnte Code an der Mandantentrennung vorbei lesen.
- *Was drin ist:*
  - `with-tenant.ts` — **die eine Tür**: Transaktion öffnen, Restaurant per `SET LOCAL` festlegen, dann arbeiten.
  - `pool.ts` — der **Pool** (ein Vorrat offener Leitungen zur Datenbank, wie fest geschaltete Telefonleitungen zum Lager). Er hat jetzt **Zeitgrenzen**: Wer 5 Sekunden keine freie Leitung bekommt, gibt auf, statt ewig zu warten; eine Abfrage, die nie antwortet, bricht nach der Server-Grenze plus 5 Sekunden ab; ruhende Leitungen werden alle 10 Sekunden angeklopft, damit tote früh auffallen. **Fällt eine ruhende Leitung weg**, notiert der Pool nur Fehlername und Fehlercode — vorher hätte so etwas den ganzen Server beendet.
  - `ping.ts` — `pingDatabase`, die Mini-Abfrage für die Erreichbarkeitsprüfung. Sie läuft bewusst **ohne** `withTenant`, weil sie keine Tabelle liest und keine Restaurant-Daten berührt; neben der Anmeldung („Token → Restaurant“) ist sie die einzige benannte Ausnahme von der einen Tür.
  - `append-order-event.ts` (Schreiber fürs Ereignis-Log mit lückenloser Nummer je Bestellung), `auth-resolvers.ts`, `schema/` und `migrations/0000…0016` (jede Tabelle mit Zeilen-Sicherheit und spaltengenauen Rechten, nirgends Löschen für die Laufzeitrolle; Personendaten getrennt in eigenen, später löschbaren Tabellen; `streets` ohne Restaurant-Bezug).
- *Regeln:* Regel 6 (Mandantentrennung doppelt) und Regel 7 (Log unveränderlich, über Rechte erzwungen).

### `packages/modules` — die Fachmodule

- *Wofür:* Später die Stationen (Telefon, Druck, Küche). Heute gibt es **noch kein Modul**, nur die Grenzregel mit Beispielen und Test.
- *Regeln:* Regel 2 — ein Modul darf nur `core`, `schemas`, `db` benutzen.

---

## 4. Die Werkzeuge drumherum

- **Datenbank in Docker** (`docker-compose.yml`, `docker/postgres`): echtes PostgreSQL, gestartet mit `pnpm db:up`. Tests laufen mit der Laufzeitrolle `fluvo_app`, damit die Zeilen-Sicherheit wirklich greift.
- **Tests:** Vitest (`pnpm test`, `pnpm test:db`), Playwright im echten Browser (`pnpm test:e2e`; Dateien in `e2e/`, u. a. `lieferung.spec.ts`, `offline.spec.ts`, das den Netzausfall im Browser nachstellt, `tipp-schutz.spec.ts` und `zurueck-blaetter.spec.ts`, die ein Android-Tablet mit Touchscreen nachahmen, `extras-tastatur.spec.ts` für Extras per Tastatur und `fokus-suchfeld.spec.ts` für den Sprung ins Suchfeld), axe für Barrierefreiheit. DB-Tests und Browser-Tests nie gleichzeitig laufen lassen — sie teilen sich eine Datenbank.
- **Wache über den Browser-Verlauf in den App-Tests** (`apps/web-staff/test/setup.ts`, `test/history-settle.ts`): Schließt ein Blatt per Knopf, geht die App einen Schritt im Verlauf zurück — und dieser Schritt kommt einen Wimpernschlag später an. Ein Test, der ihn nicht abwartet, würde ihn in den **nächsten** Test verschleppen, wo er plötzlich Adresse und Seite verändert. Deshalb muss jeder Test, der den Verlauf bewegt, mit dem Helfer `historySettled` warten, und das Setup **meldet es als Fehler**, wenn ein Test einen Schritt offen lässt. Warum nicht einfach still aufräumen? Weil dann auch ein echter Fehler der App — ein Zurück, das ins Leere läuft — unbemerkt verschwände. Die Adresse setzt das Setup trotzdem zurück, damit nicht auch alle folgenden Tests rot werden.
- **Eigener Port für Browser-Tests** (`tools/e2e/e2e-port.ts`): Über die Einstellung `FLUVO_E2E_PORT` laufen die Browser-Tests auf einem anderen Port (einer „Hausnummer“ am Rechner) als der Vorführ-Server — beide können gleichzeitig laufen, ohne sich in die Quere zu kommen. Ohne Angabe gilt 4178.
- **Testdaten ohne Uhrzeit-Falle:** Das Test-Restaurant ist rund um die Uhr geöffnet und liegt in einer erfundenen PLZ; früher scheiterten Läufe in der Minute vor Mitternacht. Das Vorführ-Skript nutzt noch eine echte Berliner PLZ (Folgepunkt).
- **Modulgrenzen-Prüfung** (`pnpm depcruise`): schlägt an, wenn ein Baustein etwas importiert, das er nicht darf (z. B. die App den Kern).
- **Prozess-Spuren-Prüfung** (`pnpm check:traces`): hält AP-Nummern und Prüfer-Namen aus dem Code fern.
- **Formatierung:** Prettier richtet allen Text einheitlich aus (`pnpm format:check`).
- **`pnpm check`:** alle Prüfungen nacheinander (Typen, Lint, Spuren, Modulgrenzen, Formatierung, Tests, DB-Tests); dieselbe Kette läuft bei GitHub für jeden Pull Request.
- **Vorführung `pnpm demo`** (`apps/api/demo/`): spielt Anmeldung, Bestellen, Beenden, Suchen, Tagesliste, Verlauf, Karte, Orte und Vorschau mit erfundenen Daten über die echten Routen durch. Setzt die lokale Datenbank zurück; braucht Docker und die Datei mit den Zugangsdaten (`.env`).
- **Am Gerät:** `pnpm seed`, dann `pnpm serve` — die App per HTTPS am Tablet öffnen. Vorher den Browser-Zwischenspeicher leeren, sonst liefert der Service Worker womöglich die alte App (Q63). Einen Ausfall probiert man, indem man das WLAN abschaltet oder die Datenbank stoppt.

---

## 5. Die Sicherheitsnetze

Was die Tests beweisen, nach Thema:

- **Mandantentrennung:** Zwei-Restaurant-Test je Tabelle, Route und Befehl; jede Tabelle hat Zeilen-Sicherheit. **Unveränderlichkeit:** Ändern oder Löschen im Ereignis-Log scheitert an den Rechten.
- **Anmeldung und Drosseln:** PIN-Sperre, Einladung nur einmal; zu viele Versuche enden mit 429.
- **Keine Personendaten nach außen:** Protokoll, Listen und Verlauf ohne Rufnummer, Suchbegriff oder Personen-ID; ein Mitschnitt aller Anfragen der App belegt, dass Suchbegriffe, Straßenanfänge und Zettel in keiner Adresse und keinem Browser-Speicher stehen.
- **Summe nur vom Server:** Vorschau und angelegte Bestellung rechnen gleich; ohne aktuelle Antwort steht nie ein Betrag da; bei Lieferung ohne Ort keine Summe; nach einer Ablehnung bleibt keine alte Summe stehen.
- **Genau einmal anlegen:** derselbe Entwurf ergibt höchstens eine Bestellung, auch bei Wiederholung; nach unklarem Ausgang geht genau derselbe Inhalt erneut hinaus.
- **Lieferung:** nur Orte, wohin auch geliefert wird; ein kaputter Ortsname aus der gemeinsamen Straßenliste wird ersetzt statt angezeigt; ein Straßenvorschlag trägt den Ort nur ein, wenn er eindeutig und wählbar ist.
- **Tipp-Schutz:** Der zweite Tipp eines Doppeltipps löst in keinem Blatt etwas aus — ein Doppeltipp auf „Trotzdem anlegen“ ergibt höchstens eine Bestellung, ein Doppeltipp auf eine Position öffnet nur ihr Blatt. Ein Klick ohne vorheriges Antippen im Blatt oder in der Vorschlagsliste wirkt nicht; Tastatur und Bedienhilfen wirken immer; ein anders gemeldeter Finger oder ein aufliegender Handballen sperren nichts aus. In der Vorschlagsliste übernimmt ein Tipp nur die Zeile, auf der genau dieser Finger aufgesetzt hat. Geprüft auch im echten Browser als Android-Tablet mit Touchscreen, samt „kein Doppeltipp-Zoom“.
- **Zurück-Taste:** Bei jedem der drei Blätter schließt das erste Zurück nur das Blatt — es legt nichts an und verwirft nichts, die Adresse bleibt „Neue Bestellung“, der Fokus landet wie bei Escape. Das nächste Zurück führt ohne Rückfrage in die Übersicht, wo die Eingabe unverändert als „Offene Eingabe“ wartet. Nach Schließen per Knopf braucht es kein zusätzliches Zurück. Im Verlauf steht nie etwas aus der Bestellung. Geprüft auch im echten Browser als Android-Tablet.
- **Mindestwert-Ausnahme:** nur eine Person darf sie setzen, nie KI, Gerät oder System; sie steht mit Mindestwert im Protokoll; außerhalb des Liefergebiets hilft sie nicht.
- **Kein Netz:** Die Ampel geht nur nach einer gelungenen Prüfung zurück auf online, nie wegen einer beliebigen Antwort (Anmeldeseite eines WLANs); offline oder gestört gibt es keine Summe, keine Suche und keine Anlage-Anfrage; nach der Rückkehr wird nichts von selbst gesendet; Eingaben aus der Störung tragen ihren Hinweis. **Auf Übersicht und „Heute“:** ein gescheitertes Neuladen lässt die alte Liste stehen und meldet „Liste nicht aktuell.“; bei Ausfall steht der Papier-Hinweis, auf „Heute“ mit der Uhrzeit des Stands; die Rückkehr lädt die Seite einmal von selbst neu; ein Scheitern wird nur einmal angesagt — entweder von der Seite oder von der Hülle, nie doppelt. Am Server: viele gleichzeitige Prüfungen ergeben eine einzige Datenbank-Abfrage, eine hängende Prüfung blockiert höchstens 30 Sekunden, eine gebremste Anfrage bekommt nie ein veraltetes „ok“; der Wegfall einer ruhenden Leitung beendet den Server nicht.
- **Mehrere Eingaben:** höchstens drei, jede mit eigenem Zettel, Kundendaten und Vorschau; Eingaben überstehen Personenwechsel und Seitenabsturz, verschwinden beim Neu-Einrichten und beim Tageswechsel.
- **Quittieren, Zustand, Heute:** nur Vorwärts-Übergänge; Quittieren wirkt einmal; „Heute“ stimmt auch an Tagesgrenze und Zeitumstellung.
- **Im echten Browser:** alle drei Seiten samt Anlegen, Lieferung mit Straßenvorschlägen, mehreren Eingaben, Suche, Extras (auch per Tastatur: Pfeiltasten blättern nur, erst Enter nimmt ein Extra auf), Zurück-Taste, Netzausfall und der Sprung ins Suchfeld nach einem Kopfknopf (ohne Verbindung auf die Überschrift); Tastatur, axe ohne Verstoß, schmale Bildschirme.
- **Regeln im Code:** Modulgrenzen, kein Test-Code im Produktionscode, keine Prozess-Spuren.

Bewusst offen (von Sirat akzeptiert): Drosseln nur je Serverprozess (Q52), kein echter Mail-Dienst, keine TSE-Signatur (Q2), Löschfristen (Q10).

---

## 6. Was fehlt

Reihenfolge und Stand stehen in der [Roadmap](roadmap.md) und der [AP-Übersicht](arbeitspakete/README.md). Auf „Neue Bestellung“ (AP-070) fehlt noch der Rest der **Robustheit** (Teil E): Fehlerwege und Ansagen, der Modus **„Tastatur offen“** (heute verdeckt die offene Bildschirmtastatur Treffer und Zettel), feste Tablet-Höhe, Zoom und Kontrastmodus, ein Durchgang am echten Gerät — und die **Störungsanzeige schon auf der Anmeldeseite** (dort steht bei gestörtem Server heute nur „Etwas ist schiefgelaufen“). **Nur geplant, noch kein Code:** **AP-076** — eine Datenbank-Leitung, die in einer Bestellung am Zeitlimit scheitert, soll weggeworfen werden; heute geht sie unverändert in den Pool zurück, und nach einem Netzwackler könnten nach und nach alle Leitungen unbrauchbar werden (vor dem ersten Internet-Betrieb nötig). Dabei soll auch die Pool-Meldung ins Server-Protokoll statt in die rohe Fehlerausgabe. **AP-077** — die Annahme soll den **Gesamtpreis von Hand** ändern können (billiger oder teurer, ohne Grund, im Protokoll mit beiden Beträgen; der Mindestwert gilt gegen die berechnete Summe; die KI darf das nie). Danach Stücke einzeln bearbeiten (eigenes AP), Abholzeit (AP-073), Bon-Druck (ADR 0039), Stammdaten-Oberfläche, Telefon-Anschluss, Zwischenschritte der Zustandsmaschine, Löschweg für Personendaten und die Härtung vor dem Internet. Bekannte Reste: einheitliche Rufnummern-Schreibweise (Q70), Obergrenze für Geräte je Restaurant (Q72), Datenbank-Prüfregeln gegen Fehlpflege.

---

## 7. Glossar

- **Akteur-Art** — wer ein Ereignis ausgelöst hat, nach außen nur als Art: KI, Mitarbeiter, Gerät, System.
- **Arbeitsspeicher** — das Kurzzeitgedächtnis der laufenden App; nach Neuladen weg, nie dauerhaft auf dem Gerät.
- **axe / Barrierefreiheit** — automatische Prüfung, ob die Oberfläche für Vorleser und Tastatur bedienbar ist.
- **Befehlssperre** — solange ein Befehl läuft, sind andere Knöpfe gesperrt; verhindert Doppel-Tipps.
- **Benannter Bereich** — ein Hinweiskasten mit eigenem Namen und Beschreibung, den ein Vorleser beim Fokus mitliest, ohne ihn selbst laut anzusagen; die Ansage läuft getrennt, damit nichts doppelt klingt.
- **„Bitte ansehen“** — ein lückenhaft gespeicherter Beleg erscheint nur mit Nummer als Hinweis, statt die Liste zu kippen.
- **Bündelung (Single-Flight)** — viele gleichzeitige Fragen lösen nur eine Prüfung aus; alle bekommen dasselbe Ergebnis.
- **Cents** — Geld immer als Ganzzahl in Cent.
- **Combobox** — Textfeld mit aufklappender Vorschlagsliste, per Finger und Tastatur bedienbar.
- **CSP / CORS / Herkunftsprüfung** — Regeln an den Browser, nur eigene Inhalte zu laden und fremden Seiten keinen Zugriff zu geben.
- **Cookie (HttpOnly)** — Wert, den der Browser automatisch mitschickt; dort liegt die Sitzung, fremder Code kann es nicht lesen.
- **createOrder** — der eine Kern-Befehl für jede Bestellung, egal über welchen Kanal.
- **degraded (gestört)** — fluvo antwortet, aber die Datenbank nicht; für die Annahme wie offline.
- **Design-System „Fokus“** — die eine Mappe mit Farben und Bausteinen für alle Oberflächen (ADR 0032).
- **Doppeltipp** — zwei schnelle Tipps hintereinander; der Browser zählt sie als Folge, der zweite trägt die Nummer 2.
- **Drossel (Rate-Limit)** — Zählung, die zu viele Anfragen bremst (429 mit Wartezeit).
- **Eingabe** — eine Bestellung, die gerade auf dem Tablet aufgenommen wird; bis zu drei nebeneinander.
- **Entwurf** — der Inhalt einer Eingabe (Art, Positionen, Kundenangaben, Adresse, Stand des Anlegens), ohne Preise.
- **Ereignis-Log (order_events)** — das Bestellbuch: jedes Ereignis eine neue, nie veränderte Zeile; GoBD-Nachweis und Quelle des Verlaufs.
- **Erreichbarkeitsprüfung (Health)** — kurze Frage des Tablets an den Server „bist du samt Datenbank da?“.
- **Extra** — Zusatz zu einem Gericht; der Preis hängt an Extra × Größe.
- **Fehlergrenze (ErrorBoundary)** — Sicherheitsnetz, das bei einem Programmfehler statt einer weißen Seite einen Hinweis zeigt.
- **Fokus-Einschluss** — in einem offenen Blatt kreist die Tab-Taste nur dort.
- **fluvo_app** — die Laufzeitrolle der Datenbank; sie kann die Zeilen-Sicherheit nicht umgehen.
- **Geschäftstag** — bis zur Tagesgrenze (Standard 04:00) zählt alles zum Vortag; offene Eingaben leben höchstens bis zu seinem Ende.
- **GoBD** — gesetzliche Vorgaben für lückenlose, unveränderbare Aufzeichnungen.
- **Idempotenz-Schlüssel** — Kennung, mit der eine doppelt geschickte Aktion erkannt und nur einmal ausgeführt wird.
- **Keepalive** — regelmäßiges Anklopfen auf einer ruhenden Leitung, damit eine tote früh auffällt.
- **Mandantentrennung doppelt** — `withTenant` **und** Zeilen-Sicherheit; ein Fehler allein zeigt nie fremde Daten.
- **Migration** — nummerierter Bauschritt an der Datenbank; einmal eingecheckt nie mehr geändert.
- **Mindestwert-Ausnahme** — eine Lieferung unter dem Mindestbestellwert, die eine Person bewusst trotzdem anlegt; steht im Protokoll.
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
- **Reducer** — kleine Regel-Tabelle „aktueller Stand + Ereignis → neuer Stand“, ohne Nebenwirkung, deshalb gut testbar.
- **Route** — Adresse am Server, die eine Aktion auslöst.
- **Row-Level-Security (Zeilen-Sicherheit)** — Sperre in der Datenbank, die jede Zeile nur ihrem Restaurant zeigt.
- **same-origin** — App und Server von derselben Web-Adresse; das Sitzungs-Cookie geht mit.
- **Schleier** — der abgedunkelte Hintergrund hinter einem offenen Blatt; ein Tipp darauf schließt das Blatt.
- **Sitzung** — Nachweis, dass eine Person an einem Gerät angemeldet ist; höchstens 24 Stunden.
- **Tenant** — ein Restaurant, das fluvo nutzt.
- **Tipp-Pause** — kurze Wartezeit nach dem letzten Tipp, bevor die App den Server fragt.
- **Tipp-Schutz** — sorgt dafür, dass ein Fingertipp nur zählt, wenn er im Blatt oder in der Liste auch aufgesetzt hat, und dass der zweite Tipp eines Doppeltipps nie zählt.
- **touch-action: manipulation** — Anweisung an den Browser, bei Doppeltipp nicht zu zoomen; Zwei-Finger-Zoom bleibt.
- **Transaktion** — Arbeitsvorgang in der Datenbank, der ganz oder gar nicht passiert.
- **Transport-Signal** — Meldeweg, über den jede Anfrage der App der Ampel sagt, ob sie durchkam.
- **TSE** — gesetzliche Signatur jeder Kassenbuchung; nicht gebaut (Q2).
- **Umschalter** — Knopf, der gedrückt bleibt (Bestellart, Kategorie, Eingabe in der Kopfleiste).
- **ungeklärt** — eine abgeschickte Bestellung ohne sichere Antwort; gesperrt, bis sie erneut gesendet oder bewusst verworfen wird.
- **Verbindungszustand (Ampel)** — online, wird geprüft, offline oder gestört; bei offline und gestört wird auf Papier gearbeitet.
- **Verlaufseintrag** — ein Lesezeichen im Browser-Verlauf, zu dem die Zurück-Taste springt; ein offenes Blatt legt eines ohne neue Adresse an, damit Zurück zuerst das Blatt schließt.
- **Vorschau** — zeigt vor dem Anlegen Summe, Gebühr, Mindestwert und ob angenommen würde; legt nichts an.
- **`withTenant`** — die eine Tür zur Datenbank; legt vor jeder Abfrage das Restaurant fest.
- **Zeitlimit** — Frist, nach der eine Anfrage aufgibt, statt endlos zu warten.
- **Zod** — Werkzeug, das Daten gegen eine feste Vorlage prüft.
- **Zone / Zonenbox** — Liefergebiet über PLZ und Ortsteil, mit Gebühr und Mindestwert; die Zonenbox zeigt diese Werte vom Server an.
- **Zustandsmaschine** — die Landkarte der erlaubten Statuswege, nur vorwärts, an einer Stelle im Kern.
- **Zwei-Restaurant-Test** — Test mit zwei erfundenen Restaurants, der beweist, dass keines die Daten des anderen sieht.

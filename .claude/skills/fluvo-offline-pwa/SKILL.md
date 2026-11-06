---
name: fluvo-offline-pwa
description: Offline-First für die fluvo-Staff-PWA (Annahme, Küche, Fahrer) — Service Worker, IndexedDB, Aktions-Warteschlange mit Idempotenz-Schlüsseln, Konfliktregel, WebSocket-Abgleich. Laden bei jeder Arbeit in apps/web-staff. Im Piloten gilt ADR 0013 (Internetausfall → Papier); Beträge nur vom Server.
---

# Offline-First

Küche und Bon müssen einen Internetausfall überleben. Die PWA ist deshalb kein dünner Client: Sie hält den Arbeitsstand lokal und gleicht ihn ab.

## Bausteine

- **Service Worker** (vite-plugin-pwa / Workbox): App-Hülle vorab gecacht, damit die App ohne Netz startet. API-Antworten werden **nicht** vom Service Worker gecacht — Daten leben in IndexedDB.
- **IndexedDB:** `menu` (mit Versionsnummer), `orders` (offene Bestellungen), `outbox` (wartende Aktionen).
- **WebSocket** für Live-Updates; nach jedem Wiederverbinden ein vollständiger Abgleich der offenen Bestellungen per HTTP (verpasste Nachrichten sind normal).

## Lese-Stand für den Ausfall (AP-092, ADR 0051)

Getrennt von der Warteschlange (im Piloten ruhend, ADR 0013) hält das Tablet **einen** Datensatz in IndexedDB (`fluvo-outage`, ein Schlüssel, ersetzt statt angefügt), damit die Küche offene Bestellungen nach einem Neustart ohne Netz noch lesen kann. Kein `/api`-Cache im Service Worker; neu geholt nach jedem erfolgreichen Laden der Übersicht und im Takt der Sitzungsprüfung, Löschen gewinnt gegen einen laufenden Abruf.

- **Inhalt (nur das):** je Bestellung Nummer, Art, quittiert, Geschäftstag, Eingang, zahlbarer Betrag und `manual_total` (vom Server), Lieferadresse als Straße/Hausnummer/Ortsteil (**ohne** PLZ und Etage), Bestell- und Positionsnotizen, Positionen mit Extras/„ohne" nur als Namen; dazu `tenant_id`, Geschäftstag-Ende, `incomplete`/`truncated`. **Nie** Name oder Rufnummer. Notizen stehen nie in Log, Fehlermeldung oder Konsole.
- **Löschregeln beim Lesen:** gezeigt nur, solange Geräte-Code-Hash passt, Alter < 16 h, Geschäftstag-Ende nicht erreicht, Sitzung < 24 h und — wenn bekannt — Tenant/Geschäftstag der Sitzung stimmen; sonst sofort gelöscht.
- **Merker „Löschen offen":** übersteht einen Neustart, wird vor dem Löschen gesetzt und erst nach Erfolg entfernt; solange er steht, gibt die App nichts heraus.

## Aktions-Warteschlange

Jede schreibende Aktion — auch online — geht durch die Warteschlange. Es gibt keinen zweiten Pfad.

```ts
type QueuedAction = {
  idempotencyKey: string;   // crypto.randomUUID(), beim Auslösen erzeugt, nie neu vergeben
  type: 'order.create' | 'order.advance' | 'order.cancel' | 'delivery.complete';
  payload: unknown;         // Zod-geprüft
  createdAt: string;
  attempts: number;
};
```

Ablauf: Aktion in `outbox` schreiben → Oberfläche sofort optimistisch aktualisieren (als „wartet" erkennbar) → senden → bei Erfolg aus `outbox` entfernen und lokalen Stand durch die Serverantwort ersetzen.

Reihenfolge je Bestellung einhalten. Wiederholung mit wachsendem Abstand. Auslöser: `online`-Event, WebSocket-Verbindung, App-Start. (Background Sync ist auf iOS nicht verlässlich — nicht darauf bauen.)

## Konfliktregel

Der Server entscheidet, der Client fügt sich:
- Gleicher Idempotenz-Schlüssel schon gesehen → Server antwortet mit dem früheren Ergebnis.
- Übergang schon erreicht (zwei Geräte schalten dieselbe Bestellung weiter) → wirkungslos, Erfolg.
- Übergang ungültig (Bestellung inzwischen storniert) → Ablehnung. Die Aktion verschwindet **nicht lautlos**: Das Personal sieht einen klaren Hinweis, der lokale Stand wird auf den Serverstand gesetzt.

## Befehle in der Oberfläche (gebaut, AP-066/AP-068)

Im Piloten laufen Befehle (Statuswechsel, Storno, Quittieren) heute **online direkt**, ohne Warteschlange (ADR 0013, Q55). Dafür gilt in `apps/web-staff` dieses Muster:

- **Busy-Zustand je Bestell-ID:** Solange ein Befehl für eine Bestellung läuft, ist sie als beschäftigt markiert (`aria-busy`, „Bitte warten"), ihre anderen Befehlsknöpfe sind gesperrt. Ein zweiter Tipp wird sichtbar abgefangen, nie stumm verworfen. Der Idempotenz-Schlüssel gehört zur Bestellung und bleibt bei unklarem Ausgang stabil; nach sicherer Ablehnung (`bad_request`, `forbidden`) wird er erneuert. **Achtung:** heute gilt das nur fürs Quittieren — die Rückfrage-Ebene behält ihren Schlüssel auch nach `bad_request` (Q73).
- **Befehle wirken nur auf ihre eigene Ebene:** Das Ergebnis eines Befehls schließt oder ändert nur die Oberfläche, aus der er kam (Zeile, Jetzt-Leiste, Blatt, Rückfrage) — nie eine Ebene, die inzwischen geöffnet wurde.
- **Nach jedem Befehl überholend neu laden:** Liste (und offenes Blatt) werden immer neu geladen — ein gerade laufender Abruf wird überholt, nicht abgewartet oder übersprungen. Bei unklarem Ausgang (Zeitlimit, Netz, Serverfehler) nie „Nichts wurde geändert" behaupten, sondern ehrlich „Unklar, ob die Änderung angekommen ist" und neu laden. `changed:false` ist Erfolg mit eigenem Text („war bereits …").
- **Zeitlimit deckt den Antwort-Body ab:** Gemeinsamer Transport in `apps/web-staff/src/api/http.ts` (`timedRequest`): das Zeitlimit gilt bis der Body gelesen und geprüft ist, nicht nur bis zum Kopf — sonst hält ein hängender Body den Busy-Zustand und damit alle Knöpfe dauerhaft fest. Ergebnis ist immer typisiert (`timeout` | `network` | `error`), geworfen wird nichts.

### Hook-Schnitt der Übersicht (AP-074)

- `orders/use-command-lock.ts` — Sperre und Toast (`acquire/release/isBusy`, `showBusy`, `showToast`), ohne Ebenen prüfbar.
- `orders/use-order-commands.ts` — die Befehls-Seite: Ebene (Rückfrage, Grund-Blatt), `stale`, Quittier-Fehler, Idempotenz-Schlüssel, `runCommand`/`finish`, Neuladen nach Befehl. Die Komponente `OrdersView` behält Laden, Blatt-Auswahl und Darstellung.
- `orders/use-command-focus.ts` — Fokus-Ziele nach einem Befehl; hängt an `[listPhase, orders]`. Der Hook wird **nach** dem Effekt „Blatt zu“ aufgerufen — die Reihenfolge der Effekte trägt das Verhalten.
- **Latest-Ref-Muster mit `useLayoutEffect`:** Handler lesen Eingaben und Zustand aus Refs, die in einem `useLayoutEffect` ohne Abhängigkeitsliste nachgezogen werden (`optionsRef.current = options`). Mit `useEffect` blieb nach einem Commit außerhalb eines Tipps ein Fenster, in dem ein Handler alte Werte las (Hauptbefund beider Prüfer). Gewinn: Handler sind über Renders **referenzstabil**; Effekte und Kinder dürfen sie als Abhängigkeit halten. Nach jedem `await` nur aus Refs lesen.

## Muster der Seite „Heute“ (AP-072, `apps/web-staff/src/today/`)

- **Ansichten über den Pfad, kein Router** (ADR 0034, Nachtrag): `view-url.ts` (`/` ↔ `/heute`, Unbekanntes → `/`), Wechsel per `pushState`, Zurück per `popstate` in `Shell.tsx`; Links sind echte `<a href>`, nur ein gewöhnlicher Klick wird abgefangen (`link-click.ts`). Nur die aktive Ansicht ist eingehängt. `document.title` je Ansicht.
- **Blatt-Adresse `?order=<uuid>`** auf beiden Ansichten (nur die ID): Öffnen = eigener Verlaufseintrag mit `{ order: id }` im `history.state`, Schließen geht `back()`, wenn der aktuelle Eintrag dieser ist, sonst `replaceState` — so entsteht nie ein doppelter Eintrag (`use-today-sheet.ts`). „In der Übersicht bearbeiten“ = `pushState('/?order=<uuid>')`.
- **Gemeinsames `focus-trap.ts`** (`keepFocusInside`) für beide Blätter — nicht je Dialog neu bauen. Noch offen: ein gemeinsamer Dialog-Rahmen für Schleier, Escape, Fokus, `inert` (Rest AP-072).
- **Suche lokal + Server:** Nummer, Name, Adresszeile sucht die App über die geladene Liste (`day-search.ts`, `normalizeSearchText`). Nur ein Begriff aus Ziffern geht entprellt (300 ms) als POST-Body an den Server (ADR 0038) — die Antwort sind IDs, die App schneidet sie mit ihrer Liste. Jede Eingabe ist eine neue **Fassung** (Zähler, auch bei A → B → A); eine Antwort gilt nur für ihre Fassung und ihren Listenstand (`refreshKey`), nach „Neu laden“ fragt eine aktive Ziffernsuche erneut (`use-day-search.ts`).
- **429 ist ein eigener Zustand:** `rate_limited` mit Wartezeit aus `Retry-After` (in der App auf 1…300 s begrenzt, ohne Wert 60 s); lokale Treffer bleiben, nach Ablauf wird **genau einmal** für den stehenden Begriff neu gefragt. Nie still „keine Bestellung“ zeigen, während die Rufnummer gar nicht durchsucht wurde (Blocker aus D2).
- **Hinweise statt stiller Leere:** Rufnummer nicht durchsucht (offline/Fehler), Server-Treffer neuer als die Liste, gekürzte Tagesseite (`truncated`: „nichts gefunden“ nicht als sicher melden), Verlauf unvollständig (`omitted`), leerer Verlauf („bitte melden“). Ein gescheitertes Neuladen hält die zuletzt gezeigte Liste.
- **Laden wie die Übersicht:** beim Öffnen, per Knopf und bei Rückkehr in den Tab (`visibilitychange`), kein Polling (Live-Meldung kommt mit AP-067). Die Lade-Logik ist noch doppelt (`use-day-orders.ts` ≈ `OrdersView`) → gemeinsamer Hook, sobald AP-067 das Laden anfasst.
- **Ansagen** der Suche und des Neuladens folgen den Live-Region-Regeln im Skill `fluvo-accessibility` (entprellt, Zahl zuerst, Hinweise angehängt, nie der Begriff; `use-day-announcer.tsx`).
- **Personendaten bleiben flüchtig:** Suchbegriff nur im Zustand der Ansicht — nie in Adresse, `history.state`, `localStorage`, Konsole oder Toast; die geladene Liste der Ansicht wird nicht dauerhaft gespeichert (der getrennte Lese-Stand für den Ausfall hält eine reduzierte Liste ohne Name/Rufnummer — Abschnitt „Lese-Stand für den Ausfall", ADR 0051). Ein E2E-Request-Mitschnitt belegt, dass keine URL den Begriff trägt.

## Bestellung von Hand: Beträge nur vom Server, ohne Netz Papier

Die Annahme legt **keine** Bestellung offline an und rechnet **keinen** Betrag selbst (Regel 5; [ADR 0013](../../../docs/decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md): beim Internetausfall arbeitet der Pilot auf Papier, die Warteschlange ist nur Sicherheitsnetz). Zeilensummen, Warenwert, Gebühr, Fehlbetrag und Summe kommen ausschließlich aus `POST /api/orders/preview` bzw. nach dem Anlegen aus `GET /api/orders/:id`. Ohne Netz oder bei gestörtem Server: kein Betrag (auch nicht die letzte Summe), keine Vorschau, keine Anlage-Anfrage, sondern der Hinweis „auf Papier aufnehmen“ (siehe „Verbindungszustand“ unten). Ohne aktuelle Vorschau steht kein Euro-Betrag als Summe da.

### Verbindungszustand (AP-070 E-b1, [ADR 0045](../../../docs/decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md))

- **Vier Zustände** als reiner Reducer in `apps/web-staff/src/connectivity/connectivity.ts`: `online` · `checking` (eine Anfrage scheiterte, Prüfung fällig/läuft) · `offline` · `degraded` (fluvo antwortet gestört). `isOffline()` ist für `offline` **und** `degraded` wahr — für die Annahme ist „gestört“ wie offline (Sirat 2026-10-29), nur mit eigenem Text.
- **Transport-Signal** (`transport-signal.ts`): Jede Anfrage aus `api/http.ts` meldet `answered` (< 500), `server_error` (5xx) oder `unreachable` (Netzfehler, eigenes Zeitlimit). Ein Abbruch durch den Aufrufer wird nicht gemeldet. Die Meldung trägt nichts aus der Anfrage.
- **Zurück nach `online` nur über eine gelungene Prüfung** `GET /api/health` mit `200` **und** `{ ok: true }` (`api/health.ts`). Eine beliebige HTTP-Antwort, ein 429 oder eine Anmeldeseite im WLAN zählt nicht. `navigator.onLine === false` darf sofort `offline` setzen, `true` löst nur eine Prüfung aus.
- **Geprüft wird nur, solange offline/gestört** (Takt `CONNECTIVITY_RETRY_MS` = 10 s, `online`, Fokus, Rückkehr in den Tab, eine HTTP-Antwort), nie regelmäßig im Online-Betrieb. Während `checking` bleibt eine schon fertige Summe stehen (bewusst).
- **Nach der Rückkehr nichts automatisch senden.** Offene Eingaben bekommen den Hinweis „Verbindung wieder da — …“ bzw. „Während der Störung offen — …“ (am Knopf per `aria-describedby`), ohne Sperre; eine danach angelegte Bestellung bestätigt mit „Während der Störung angelegt — Papierzettel nicht zusätzlich weitergeben.“ (welche Eingaben während der Störung offen waren, merkt `new-order/outage-marks.ts`).
- **Anlegen ist zweifach gesperrt:** in der Oberfläche mit sichtbarem Grund und in `useCreateOrder` selbst, dort schon bei jedem Zustand außer `online` (auch während `checking`) — kein Weg sendet ohne gesicherte Verbindung.
- **Ansage zentral in der Hülle** (`ConnectionNotes.tsx`), nicht je Seite. Die Übersicht zeigt offline eine Papier-Meldung, „+ Neue Bestellung“ bleibt nutzbar (Abweichung vom Prototyp, ADR 0044).
- **Anmeldeseite, Start und Einrichten** nutzen seit E-b2 denselben Verbindungszustand: Störungs-/Papier-Hinweis statt „Etwas ist schiefgelaufen“, „Anmelden“ bei offline/gestört gesperrt mit Grund, selbsttätiges Neuladen nur beim Übergang offline/gestört → online.

### Listen-Seiten bei Störung (AP-070 E-b2, `connectivity/page-reload.ts`)

Übersicht und „Heute“ teilen einen Baustein, statt die Mechanik je Seite doppelt zu bauen:

- **`stampOf` / `ReloadStamp`:** Jeder Abruf trägt beim Auslösen einen Stempel der Verbindungswechsel.
- **`pageSpeaks`:** Pro Tipp genau eine Ansage — wechselt die Verbindung während des Abrufs, spricht nur die Hülle; die Seite sagt das Scheitern nur an, wenn die Verbindung feststeht und die Hülle seit dem Auslösen nichts gesagt hat.
- **`useReloadOnReturn`:** Bei Rückkehr offline/gestört → online lädt die Seite einmal still neu (vor dem Zeichnen, kein Aufblitzen).
- **`firstLoadFailureView`:** Scheitert das erste Laden ohne Liste, steht `loading` (während Prüfung/Rückkehr), `paper` (offline/gestört) oder `failure` (online) — nie eine leere Fläche.
- **Liste bleibt stehen** und wird gekennzeichnet: online ein ruhiger Hinweis, offline/gestört genau **ein** Papier-Hinweis als benannter Bereich mit dem letzten geladenen Stand. „Neu laden“ ist während des Ladens gesperrt mit „Lädt …“.

Testhelfer: `apps/web-staff/test/live-regions.ts` (Ansagen prüfen), `apps/web-staff/test/health-doubles.ts` (`/api/health`-Antworten doubeln).

Muster der Seite „Neue Bestellung“ (`/neu`, AP-070 Teil A, `apps/web-staff/src/new-order/`):

- **Vorschau gilt nach dem Inhalt des Zettels:** Die Fassung ist der Inhalt dessen, was gerechnet wird (Bestellart und Positionen, `quoteDraftOf`), nicht das Entwurfs-Objekt — Kundenangaben und der Stand des Anlegens fragen keine neue Vorschau. Jede Änderung am Zettel ist eine neue Fassung, auch bei A → B → A; späte Antworten zu einem älteren Stand werden verworfen (`use-order-preview.ts`).
- **429-Sperrfrist im API-Objekt:** Die Wartezeit aus `Retry-After` liegt im API-Objekt (`api/new-order.ts`, `blockedUntil`), nicht im Zustand der Seite — sonst würde ein Seitenwechsel sie zurücksetzen und sofort wieder anfragen.
- **Nach einem Fehler „Summe erneut berechnen“:** Scheitert die Vorschau (Netz, Zeitlimit, Server), bleibt der Zettel stehen, es erscheint kein Betrag, und ein Knopf fragt für den stehenden Entwurf erneut.
- **Entwürfe nur im Arbeitsspeicher:** auf App-Ebene gehalten (`use-drafts-store.ts`; überstehen Seitenwechsel, Personenwechsel und neue Anmeldung, beim Neu-Einrichten des Geräts geleert), aber nie in `localStorage` oder IndexedDB. Ob sie ein Neuladen überstehen sollen, ist offen (Q75) — ab Teil B stehen Personendaten darin.

### Beträge von Hand (AP-077 B1, [ADR 0048](../../../docs/decisions/0048-preis-ausnahme-merkmal-im-anlege-ereignis.md))

Die Annahme darf einen Betrag eintippen (Gesamtpreis von Hand), aber das Tablet rechnet und zeigt trotzdem nichts, was nicht vom Server kommt. Muster für jede Betragseingabe:

- **Parser nur Umwandlung:** `parseEuroInput(text): Cents | null` (`new-order/money-input.ts`) wandelt Euro-Text mit Ganzzahl-Arithmetik in Cent (`12,50`, `12`, `12,5`, `12.50`; abgelehnt u. a. leer, Minus, drei Nachkommastellen, Tausenderpunkt, zu groß) — er prüft keine Geschäftsregel; Grenze, „gleich berechnet“ und Annahme entscheidet der Server. `euroInputText` formatiert nur. Eine Fehlermeldung für alle ungültigen Eingaben, `role="alert"`.
- **Anzeige nur aus der Server-Antwort:** Entwurf trägt nur den Wunsch (`manualTotalCents`, `setManualTotal`/`clearManualTotal` als `DraftEdit`, gesperrt wie `isLocked`; der Body enthält das Feld nur, wenn gesetzt). „Gesamtpreis von Hand X · berechnet Y“ kommt ausschließlich aus `manual_total` der Vorschau; die Bestätigung vergleicht nur gegen einen Betrag, den die Vorschau genannt hat (sonst kein Vergleich). Fette Summenzeile = zahlbarer Betrag. Ansagen nennen **keinen** Betrag.
- **Gesetzter Wunsch nie unsichtbar:** Steht keine Summe da (Ablehnung, Mindestwert, leerer Zettel), zeigt eine eigene Zeile „Gesamtpreis von Hand gesetzt · Zurücknehmen“. Der Wunsch bleibt bei Änderungen am Zettel stehen (F3). Gleich berechnet → nichts gesetzt, Blatt bleibt mit sichtbarem Hinweis offen.
- **Offline den ganzen Vorschau-Speicher leeren** (verschärft ADR 0013): Beim Wechsel nach offline/gestört wird jede gespeicherte Vorschau-Antwort verworfen, nicht nur ausgeblendet; nach der Rückkehr sofort `pending` und **genau eine** Neufrage (auch während einer 429-Sperrfrist), der Rückkehr-Merker wird erst nach dem Senden zurückgesetzt — sonst stünde kurz eine alte Summe mit aktivem Knopf da.
- **Blatt offline ohne Betrag:** Offline gibt es keinen Summen-Knopf; ein offenes Blatt bleibt offen, zeigt aber weder berechnete Summe noch Server-Betrag, nur den getippten Text; „Übernehmen“ ist `aria-disabled` mit dauerhafter Live-Region als Grund, Enter gibt dieselbe Rückmeldung. Der Blatt-Status („wird berechnet“, `unavailable`) wird aus dem Vorschau-Zustand abgeleitet, nicht separat gehalten.
- **Blatt-Mechanik wiederverwenden:** `ManualTotalSheet.tsx` läuft im `sheet`-State von `NewOrderPage` und erbt damit Tipp-Schutz, Fokusfalle, `inert`, Verlauf/Zurück; `inputmode="decimal"`, `enterKeyHint`, Text beim Fokus markiert. Am Gerät prüfen: `select()` unter Android, TalkBack-Länge des Summen-Knopfs.

TSE-Signatur bei Ausfall: [OFFEN], siehe Q2 in `docs/open-questions.md`.

## Bon-Druck ohne Internet

CloudPRNT braucht den Server. Rückfall: Druck aus der PWA direkt an den Drucker im selben WLAN (Star WebPRNT). Fallstrick: Eine per HTTPS geladene PWA darf einen Drucker unter `http://192.168…` nicht ohne Weiteres ansprechen (Mixed Content / Private Network Access). Früh mit echtem Gerät testen — siehe Skill `fluvo-printing`.

## Bedienbarkeit

Wenig technikaffines, wechselndes Personal: Tippziele nach Design-System „Fokus“: **52 px** Standard, **mind. 44 px** in Bestellzeilen, **64 px** für die eine Haupthandlung (Skill `fluvo-design-system`); je Ansicht steht genau eine Sache groß (Jetzt-Leiste), je Zeile höchstens ein Aktionsknopf; keine versteckten Gesten. Verbindungsstatus dauerhaft sichtbar („Offline — 3 Aktionen warten"). Küchendisplay im Kiosk-Modus: Bildschirm wach halten (Wake Lock), kein Scrollen für die wichtigsten Bestellungen. Fahrer-PWA läuft auf Privathandys — alte Geräte und schwaches Netz einplanen.

### Tipp-Schutz am Tablet (`apps/web-staff/src/new-order/`)

Ein Blatt oder eine Liste erscheint, während der Finger noch liegt; der zweite Tipp eines Doppeltipps träfe sonst einen Knopf, den niemand gesehen hat. Muster für neuen Code:

- **Modale Blätter nutzen `useSheetTapGuard`** (`use-sheet-tap-guard.ts`): `onPointerDown` an Schleier **und** Blatt, jeder Klick-Handler (auch Schleier und kleine Knöpfe wie „× entfernen“) fragt zuerst `counts(event)`. Regel der Reihe nach: (1) zweiter Klick einer Folge (`detail > 1`) zählt nie, vor allen Ausnahmen; (2) Tastatur (`detail 0`) zählt; (3) `pointerId < 0` zählt — Klick einer Bedienhilfe ohne Antippen; (4) `detail 1` zählt nur, wenn seit dem Einhängen ein `pointerdown` im Blatt kam. Keine Zeitsperre. Regeln 1–3 als `countsWithoutTap` wiederverwenden, nicht nachbauen.
- **Bewusst kein `isPrimary`-Filter und kein Zeiger-ID-Abgleich** zwischen `pointerdown` und `click`: liegt der Handballen zuerst auf (tippender Finger nicht primär) oder liefert ein Browser beim Klick eine andere ID, wären alle Knöpfe still tot. Dieses Aussperren wiegt schwerer als der Grenzfall „zweiter Finger berührt das Blatt“.
- **Vorschlagslisten über `useBoxTap`** (`use-box-tap.ts`): beim `pointerdown` Marke je Zeile plus Zeiger-ID; ein Klick übernimmt nur die markierte Zeile. Ohne Marke zählt ein Klick nur nach `countsWithoutTap` — sonst übernimmt ein Tipp neben den Kasten eine Zeile, die bis zum Klick unter den Finger gewachsen ist (falsche Adresse). Die Zeiger-ID dient nur dazu, dass fremdes Loslassen/Abbrechen den Tipp nicht beendet; ein Rückfall darf nie sperren.
- **`touch-action: manipulation`** an Knöpfen, Listen und Zeilen, Schleier und Blatt (in `docs/konzept/oberflaechen/design-system/bausteine.css`; erbt nicht, jede Zeile trägt es selbst): kein Doppeltipp-Zoom. Zwei-Finger-Zoom bleibt — nie `user-scalable=no`.
- **Tests:** jsdom setzt `isPrimary` standardmäßig `false` und `pointerId` 0 — Zeiger-Ereignisse ausdrücklich mit Werten senden, Produktivcode nicht um jsdom biegen. Doppeltipp als `click` mit `detail 2`; Bedienhilfe als `click` mit `detail 1`, `pointerId -1` ohne vorheriges `pointerdown`; `pointerId 0` ohne Berührung muss verworfen werden.
- **Am Gerät belegen**, was jsdom und Playwright nicht zeigen: TalkBack, Schaltersteuerung, Voice Access (Android/Chrome ist das Zielgerät). Ein Verwerfen ist still — schnelles Nachtippen auf einen nachrückenden Knopf verpufft (akzeptiert), ein Aussperren fiele ohne Telemetrie niemandem auf (Q76).

### Verlauf und Zurück-Taste bei Blättern (`apps/web-staff/src/new-order/use-sheet-history.ts`)

Am Android-Tablet ist die Zurück-Taste bzw. -Geste der natürliche Weg, ein Blatt loszuwerden. Sie schließt zuerst das Blatt, erst das nächste Zurück verlässt `/neu`; die Eingabe bleibt im Arbeitsspeicher als „Offene Eingabe“ (ADR 0042). Muster für neuen Code:

- **Modale Blätter auf `/neu` nutzen `useSheetHistory(open, onPopClose)`:** beim Öffnen genau ein Verlaufseintrag ohne neue Adresse, Zustand `{ fluvoSheet: <zufällige Kennung je Öffnung> }`. **Nie** Daten der Eingabe im `history.state` (Regel 8). Zufällig statt gezählt, damit ein Eintrag von vor einem Neuladen nie als eigener gilt.
- **Zurück = Schließen ohne Wirkung:** Ein `popstate`, dessen `event.state` nicht die eigene Kennung trägt, ruft `onPopClose` — nie anlegen, nie verwerfen (ADR 0043). Geprüft wird `event.state`, nicht `history.state`.
- **Kein Zurück ins Leere:** Schließen per Knopf, Escape oder Schleier und Aushängen mit offenem Blatt (eine andere Eingabe rückt nach) springen per `history.back()` zurück, solange der eigene Eintrag oben steht; das ausgelöste `popstate` wird übergangen. Solange ein Rücksprung unterwegs ist, wird **nicht** gepusht (ein `pushState` bräche ihn je nach Browser ab) — der Merker gilt modulweit, weil auch die nachrückende Seite ihn kennen muss; ihr Eintrag entsteht erst im `popstate` und nur, wenn die Adresse dann noch `/neu` ist. Ein fremder Blatt-Eintrag oben beim Einhängen (Neuladen) wird neutralisiert.
- **`Shell.show()` ersetzt einen Blatt-Eintrag per `replaceState`** (`isNewOrderSheetEntry`), statt eine neue Adresse darauf zu pushen — sonst bliebe ein toter Eintrag.
- **Zurück fokussiert wie Escape** (gemeinsame Funktion `createSheetDismissFocus`), nicht eigenes Fokusziel.
- **Bekannte Grenzen** (Hook-Kopfkommentar): Ein Ansichtswechsel wenige Millisekunden nach einem Knopf-Schließen kann `/neu` zurückholen. Chrome könnte Verlaufseinträge ohne Nutzeraktivierung beim Zurück überspringen — am Android-Tablet mit Chrome und TalkBack am 2026-11-01 unauffällig.
- **Tests:** jsdom führt `back()` in eingereihten Aufgaben aus; mit gefälschter Uhr landen sie in deren Warteschlange — ein Uhrschritt von mindestens 1 ms (`vi.advanceTimersByTimeAsync(1)`, in den Tests `advance(1)`) liefert sie, 0 ms nicht. Mit echter Uhr `historySettled()` aus `apps/web-staff/test/history-settle.ts` abwarten. `test/setup.ts` **meldet** einen offenen Verlaufsschritt nach jedem Test, der `back`/`forward`/`go` aufgerufen hat, als Fehler — nie still heilen, sondern im Test abwarten. Einen Schritt in der Warteschlange einer gefälschten Uhr sieht diese Prüfung nicht.
- **Vorbild mit anderer Mechanik:** `apps/web-staff/src/today/use-today-sheet.ts` — dort ist die Adresse (`?order=<uuid>`) die Wahrheit; nicht zusammenlegen.

### Bildschirmtastatur

Chrome auf Android öffnet die Bildschirmtastatur nur, wenn `focus()` noch synchron in der Nutzeraktion läuft: im Klick-Handler erst die neue Seite per `flushSync` rendern, dann gleich `focus()` aufs Feld (Vorbild `startNewOrder` in `apps/web-staff/src/Shell.tsx`). Fokus in einem Effekt reicht nur, wenn die Seite schon steht; nach einem Ansichtswechsel bleibt die Tastatur dann zu. Kein verstecktes Ersatzfeld, um die Tastatur vorab zu öffnen.

### Feste Höhe auf „Neue Bestellung“ (AP-070 E-d1, `apps/web-staff/src/styles.css`, Block „feste Höhe“)

Nur wo es ohne Ausblenden Platz hat (`(width > 1100px) and (height > 520px)`) füllt die Seite die sichtbare Höhe; in sich scrollen nur Karte/Treffer (`.results .items`), Positionen (Baustein `.ticket__rest`) und der Kunden-Schritt (`.entry > .panel--customer`), jeweils mit Untergrenze (zwei Zeilen; `height: 0` + `flex-grow` + `min-height` an der Hülle `min-content` → reicht die Höhe nicht, scrollt die Seite als Ganzes). Rufnummer, Bedienhinweis und Grenz-Hinweis stehen außerhalb des Scrollbereichs. Nichts darf den Inhalt beim Tippen verschieben: Hüllen-Meldungen schweben unten (`position: fixed`), der Offline-Hinweis steht unter der Eingabespalte. Neue/erhöhte Positionen und „momentan aus“ rollen nur den eigenen Bereich (`reveal-line.ts`), nie das Dokument. Keine eigenen CSS-Variablen im App-CSS (Design-System-Regel) — Maße als `calc()` aus Tokens. Playwright-Gerätevorlagen (`devices['Galaxy Tab S4']`) sind **nicht** das echte Gerät: erst `innerWidth/innerHeight/devicePixelRatio` am Pilot-Tablet messen (installierte App, mit und ohne Tastatur), dann Schwellen und Testmaß setzen. Der Tastatur-Fall (≈ 400–430 px Rest) braucht den Modus „Tastatur offen“ (Prototyp `kb-open`), nicht die feste Höhe.

### Modus „Tastatur offen“ (AP-070 E-d1, `apps/web-staff/src/new-order/keyboard-open.ts`, Klasse `kb-open`)

Pilot-Tablet als installierte App: ≈ 755 px Höhe ohne, ≈ 400 px mit Bildschirmtastatur (Q79). Bauvorgaben:

- **Erkennung nur über die reine Funktion `isKeyboardOpen(activeElement, viewportHeight)`** und den Hook `useKeyboardOpen(enabled)`: ein beschreibbares Eingabefeld hat den Fokus (schreibgeschützte zählen nicht) **und** `visualViewport.height × visualViewport.scale` < 600. Das `× scale` hält Zwei-Finger-Zoom heraus; bei ungültigem Wert (0, NaN, kein `visualViewport`) Rückfall `innerHeight`. Schwelle nur dort führen.
- **Nur auf „Neue Bestellung“:** `Shell.tsx` setzt `kb-open` an `.app-shell` nur bei dieser Ansicht. Im Modus fallen Kopf, Bestellart-Umschalter, Schritte, Kategorien und Bedienhinweise (`.cart__hint`, `.next__more`) weg; die Leiste unten wird **nicht gerendert** (nicht nur versteckt). Suchfeld samt Beschriftung oben; Treffer, Positionen und Kunden-Schritt rollen in sich (Flex-Kette wie bei fester Höhe, nur > 1100 px Breite — darunter nur Ausblenden, die Seite scrollt). Platz kommt aus engeren Abständen (`--space-1`/`--space-2`), nicht aus versteckten Inhalten.
- **Nie ausblenden:** Summen-Hinweise (`.sum__hint`, z. B. „Keinen Betrag nennen“, „Summe wird berechnet“), Ablehnungsgründe (`.blocked`), Offline-Hinweis. Der Rufnummer-Formathinweis darf im Modus nur bei `:focus-within` stehen, weil er über `aria-describedby` am Feld hängt. Hüllenmeldungen schweben per CSS-Ankerpositionierung über dem Offline-Hinweis (Chrome ≥ 125; ohne Unterstützung Rückfall unten).
- **Kein Layoutsprung unter dem Finger:** Der Modus hält, solange ein Zeiger unten ist — sonst beendet `focusout` ihn vor dem `click`, das Layout springt und der Tipp auf „Weiter“ geht daneben. Freigabe nach `click` oder `pointercancel`, Rückfall 300 ms nach `pointerup` (0 ms flackert: Chromium liefert `mousedown`/`click` nach `touchend` in eigenen Aufgaben); ein Zähler verhindert, dass alte Timer eine neue Sperre lösen. Bei `window.blur`, `visibilitychange` und `pageshow` neu bewerten, sonst hängt die Sperre nach dem Hintergrund.
- **Fokus nach jedem Moduswechsel nachrollen** (`useLayoutEffect` in `Shell.tsx`), sonst liegt das fokussierte Element nach dem Wechsel unter dem Bildrand oder der zurückkehrenden Leiste (WCAG 2.4.11). Fokus-Effekte, die auf ausgeblendete Ziele zeigen (Kopf-Umschalter), warten, bis der Modus aus ist.
- **Grenzen:** Seitenzoom ab ≈ 126 %, vergrößerte Android-Anzeige oder ein niedriges Fenster (Laptop, DeX) schalten den Modus auch ohne Tastatur ein (Q80; für den Piloten hingenommen, robuste Erkennung „Höhe seit Fokus geschrumpft“ als eigene Scheibe). iOS: die Tastatur legt sich über die Seite, `dvh` schrumpft nicht — dort greift die Erkennung so nicht (Pilot ist Android). Die Flex-Kette unter `.kb-open` ist ≈ 120 Zeilen Doppel der festen Höhe (Media-Abfrage und Klasse sind in CSS nicht ODER-verknüpfbar; Vorschlag: `app-shell--fixed-height` per JS setzen).
- **Tests:** Unit gegen eine `visualViewport`-Attrappe **mit `scale`** (Zoom-Fall, ungültige Werte); Zeiger-Sperre mit Fake-Timern inkl. Gegenprobe gegen absichtlich kaputte Logik (300-ms-Rückfall, Zähler) und Leck-Test über Timer und Listener (auch `capture`). e2e: wenig Höhe heißt mit Fokus im Feld jetzt „Tastatur offen“ — wer „wenig Höhe ohne Tastatur“ prüfen will, nimmt vorher den Fokus aus dem Feld (Helfer `leaveField`). Playwright öffnet keine echte Tastatur: Timing des Tipps, TalkBack im Modus und Ankerpositionierung nur am Gerät belegen.

## Tests

Abläufe „Netz weg → handeln → Netz da" mit Playwright (`context.setOffline(true)`). Prüfen: alles genau einmal auf dem Server, abgelehnte Aktionen sichtbar.

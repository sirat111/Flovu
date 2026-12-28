---
name: fluvo-offline-pwa
description: Staff-PWA von flovu (apps/web-staff, Annahme-Tablet und Inhaber-Bereich) — geltende Regeln und Wegweiser. Ein API-Zugang über src/api, Beträge und Rechte nur vom Server, Internetausfall heißt Papier (ADR 0013, keine Warteschlange), Idempotenz-Schlüssel, Zod-Prüfung gespeicherter Inhalte, Service Worker und App-Update. Laden bei jeder Arbeit in apps/web-staff; Details je Thema in referenz/.
---

# Staff-PWA (`apps/web-staff`)

Pfade ohne Präfix meinen `apps/web-staff/src/`. Hier steht nur, was fast jede Aufgabe braucht; Einzelheiten in `referenz/` und in den Kopfkommentaren der genannten Dateien.

## Ist-Stand

- React-PWA für das Android-Tablet der Annahme (Chrome, installierte App, TalkBack) plus Inhaber-Bereich. Kein Router: die Ansicht folgt dem Pfad (`view-url.ts`).
- **Online-App mit Papier-Rückfall** (ADR 0013, ADR 0045): Befehle und Anlegen gehen direkt per HTTP an den Server. Ohne Netz oder bei gestörtem Server wird nichts angelegt, gerechnet oder nachgesendet.
- Der Service Worker cacht nur die App-Hülle (`pwa/pwa-config.ts`); `/api/*` kommt nie aus dem Cache.
- Auf dem Gerät liegen nur: ein Nur-Lese-Stand der offenen Bestellungen in IndexedDB (`outage/`, ADR 0051) und in `localStorage` Geräte-Code, Themenwahl und der Merker „Löschen offen“.
- Listen laden beim Öffnen, per Knopf, bei Rückkehr in den Tab, nach Rückkehr der Verbindung und wenn der Server eine Änderung meldet. Im Takt laufen nur Live-Stand, Druckstatus, Rückruf-Zettel und das Lebenszeichen des Tablets (`live/use-sign-of-life.ts`, 30 s, nur sichtbar), alle über `connectivity/use-background-poll.ts`; nie eine ganze Liste im Takt laden.
- Live-Meldung (ADR 0076, `live/`): Maßgeblich ist die Abfrage `/api/live/state` (5 s, mit stehender Leitung 30 s); die SSE-Leitung stößt sie nur an. Eine Änderung der Kennung lädt nach (`use-reload-on-revision.ts`); sie gilt erst als geladen, wenn das Laden geglückt ist, sonst folgt still ein neuer Versuch (2, 4, 8, dann alle 15 s; nach 429 frühestens nach `Retry-After`; nicht ohne Verbindung, nicht nach Sitzungsende). Neue Nutzer melden jeden geglückten Abruf über `noteLoaded`. Scheitert die Abfrage 20 s lang, stößt sie die Prüfung der Verbindung an (`reportOutage`), damit auch ein ruhendes Tablet den Weg auf Papier zeigt. Was klingelt, entscheidet der Server. Kein WebSocket.

## Später — nicht bauen ohne Ansage

Aktions-Warteschlange (Outbox) mit Nachspielen und optimistischer Anzeige, Background Sync, Küchendisplay, Fahrer-PWA, lokaler Bon-Druck aus der PWA (Skill `fluvo-printing`), dauerhafte Ablage von Entwürfen (Q75), TSE bei Ausfall (Q2). Was davon abhängt (im Zweifel hängt es ab), nicht bauen: Sirat fragen.

## Regeln

1. **Ein API-Zugang.** `fetch` steht nur in `api/` (Ausnahmen: der Fehler-Meldeweg in `error-report/` und die offene Leitung über `EventSource` in `api/live.ts`). Jede Anfrage läuft über `timedRequest` in `api/http.ts`: same-origin, Zeitlimit bis der Körper gelesen und geprüft ist, Ergebnis typisiert, geworfen wird nichts. Antworten prüft `readParsed` gegen ein Schema aus `@fluvo/schemas`; wer den Körper selbst liest (Ablehnungen mit mehreren Formen), nimmt `readReply` aus `@fluvo/schemas/read-reply`, nie `schema.safeParse`. Beide überlesen Felder, die diese Fassung der App nicht kennt, weil nach einer Auslieferung die alte App noch läuft; alles andere bleibt ein Fehler (ADR 0025, Nachtrag; `packages/schemas/test/surface-reply-reading.test.ts` listet jede Ausnahme). Neue Endpunkte als API-Objekt wie `createOrdersApi` in `api/orders.ts`; `fetchImpl`, Zeitlimit und Transport-Signal werden hereingereicht.
2. **Importgrenze.** Aus dem Repo nur `@fluvo/schemas`, nie `core` oder `db`; kein Node-Builtin in `src/` (`test/module-boundary.test.ts`).
3. **Beträge nur vom Server.** Das Tablet rechnet und merkt keine Summe. Beträge kommen aus `POST /api/orders/preview` (`new-order/use-order-preview.ts`) oder aus der Bestellung; ohne aktuelle Antwort steht kein Euro-Betrag da. Eingabe-Parser wandeln nur um (`new-order/money-input.ts`).
4. **Rechte nur vom Server.** Die App leitet keine Erlaubnis selbst ab: der Bereich (Annahme oder Inhaber) kommt aus der Sitzung (`api/auth.ts`, `app-state.ts`, ADR 0050), Ausnahmen prüft der Server am Akteur. Eine Ablehnung wird sichtbar gezeigt.
5. **Ausfall heißt Papier.** Zustand `online` · `checking` · `offline` · `degraded` als reiner Reducer (`connectivity/connectivity.ts`); `isOffline()` gilt für offline und gestört. Zurück nach online nur über eine gelungene Prüfung `GET /api/health` (`api/health.ts`). Bei Ausfall: Befehle und Anlegen gesperrt mit sichtbarem Grund (`connectivity/outage-notice.ts`), kein Betrag, Hinweis „auf Papier aufnehmen“; geladene Listen bleiben gekennzeichnet stehen (`connectivity/page-reload.ts`). Nach der Rückkehr sendet die App nichts von selbst. Ansage zentral in `connectivity/ConnectionNotes.tsx`.
6. **Idempotenz-Schlüssel an jedem schreibenden Befehl.** Erzeugt beim Auslösen, bei unklarem Ausgang (Zeitlimit, Netz, 5xx) wiederverwendet, bei geändertem Inhalt oder nach sicherer Ablehnung neu; nur im Arbeitsspeicher. Vorbilder: `new-order/order-draft.ts` (`idempotencyKeyOf`, ADR 0043), `orders/end-actions.ts` (`newLayer`), `orders/NoteSheet.tsx` (`keyFor`).
7. **Unklarer Ausgang wird ehrlich gesagt.** Nie „nichts geändert“ behaupten; neu laden und den Stand des Servers zeigen. `changed:false` ist Erfolg mit eigenem Text. Ein gesperrter Knopf sagt, warum (`orders/use-command-lock.ts`).
8. **Gespeichertes ist fremde Eingabe.** Inhalte aus IndexedDB, `localStorage`, Adresse und `history.state` werden vor Gebrauch geprüft, IndexedDB-Inhalt mit Zod; was nicht passt oder nicht mehr gilt, wird gelöscht statt gezeigt. Vorbild `outage/snapshot-store.ts`, für die Adresse `orders/order-url.ts`.
9. **Personendaten bleiben flüchtig.** Entwürfe, Suchbegriffe und Listen nur im Arbeitsspeicher (ADR 0042, `new-order/use-drafts-store.ts`); in Adresse und `history.state` nie Inhalt einer Eingabe, höchstens Bestell-ID oder zufällige Kennung. Der Ausfall-Stand enthält weder Name noch Rufnummer; neue Felder dort nur mit ADR.
10. **Service Worker und Update.** Registrierung ohne Inline-Skript (`pwa/register.ts`, strenge CSP nach ADR 0035; deshalb `zod-jitless.ts` als erster Import in `main.tsx`). Eine neue Fassung wird selbsttätig übernommen, aber nur wenn nichts offen ist (`pwa/app-update.ts`). **Wer Arbeit im Arbeitsspeicher hält oder einen Befehl laufen hat, meldet das mit `useWorkHold(aktiv)`** (`pwa/work-holds.tsx`) — sonst lädt die App mitten in der Eingabe neu.
11. **Fehler melden, nie verschlucken**, ohne Inhalt: `reportClientError` mit Werten aus festen Listen (ADR 0060). Notizen, Namen, Suchbegriffe nie in Konsole, Toast oder Meldung.

## Wegweiser

| Thema | Ort |
|---|---|
| Einstieg, Sitzung, Bildschirme vor der Anmeldung | `main.tsx`, `App.tsx`, `app-state.ts`, `screens/`, `activation/`, `area/` |
| Hülle, Ansichtswechsel, Fokus | `Shell.tsx`, `view-url.ts`, `focus-trap.ts` |
| HTTP, Schemas an der Grenze | `api/http.ts`, je Bereich `api/<bereich>.ts` |
| Verbindung, Störungshinweise | `connectivity/` |
| Lese-Stand für den Ausfall | `outage/` |
| Service Worker, Fassung, Update | `pwa/`, `vite.config.ts` |
| Nachgeladene Seiten, Meldung bei fehlendem Teil | `late/` (`referenz/app-update.md`) |
| Übersicht `/`: Liste, Detailblatt, Befehle | `orders/` |
| „Heute“ `/heute`: Tagesliste, Suche, Nachdruck | `today/` |
| „Neue Bestellung“ `/neu` | `new-order/` (`order-draft.ts`, `NewOrderPage.tsx`) |
| Bestellung ändern | `amend/` |
| Inhaber-Bereich `/inhaber/…` | `owner/`, `api/owner-*.ts` |
| Druckstatus | `printing/` |
| Rückruf-Zettel der Telefon-KI („Zurückrufen“) | `callbacks/`, `api/callback-tickets.ts` |
| Live-Meldung: Ton, Hinweise, Leitung, Bildschirm bleibt an | `live/`, `api/live.ts` |
| Fehler-Meldeweg | `error-report/`, `ErrorBoundary.tsx` |
| Testhelfer | `apps/web-staff/test/` |
| Ende-zu-Ende | `e2e/` im Repo-Stamm |

## Referenzen (nur bei Bedarf lesen)

- `referenz/ausfall.md` — Verbindungszustand, Listen bei Störung, Lese-Stand in IndexedDB, Tests.
- `referenz/befehle-und-idempotenz.md` — Befehle der Übersicht, Sperre, Schlüssel je Stelle, genau einmal anlegen.
- `referenz/neue-bestellung.md` — Vorschau und Fassungen, 429, Entwürfe, Gesamtpreis von Hand.
- `referenz/heute-und-suche.md` — Pfad-Ansichten, Blatt-Adresse `?order=`, Suche mit Rufnummer.
- `referenz/tablet-bedienung.md` — Tipp-Schutz, Zurück-Taste bei Blättern, Bildschirmtastatur.
- `referenz/tablet-layout.md` — feste Höhe und Modus „Tastatur offen“ auf `/neu`.
- `referenz/app-update.md` — Fassungsübernahme, Service-Worker-Einstellungen.

Ansagen und Fokus: Skill `fluvo-accessibility`. Tippziele, Bausteine, Styles: Skill `fluvo-design-system`.

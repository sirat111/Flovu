# Ausfall: Verbindung, Listen, Lese-Stand

Pfade meinen `apps/web-staff/src/`. Grundlage: ADR 0013 (Papier statt Warteschlange), ADR 0045 (Erkennung), ADR 0051 (Lese-Stand).

## Verbindungszustand (`connectivity/`)

- **Vier Zustände** im reinen Reducer `connectivity.ts`: `online` · `checking` (eine Anfrage scheiterte, Prüfung fällig oder läuft) · `offline` · `degraded` (flovu antwortet gestört). Für die Annahme ist gestört wie offline, nur mit eigenem Text.
- **Transport-Signal** (`transport-signal.ts`): jede Anfrage aus `api/http.ts` meldet `answered` (< 500), `server_error` (5xx) oder `unreachable` (Netzfehler, eigenes Zeitlimit, auch ein hängender Körper). Ein Abbruch durch den Aufrufer wird nicht gemeldet. Die Meldung trägt nichts aus der Anfrage.
- **Zurück nach `online` nur über die Prüfung** `GET /api/health` mit `200` und `{ ok: true }` (`api/health.ts`, Zeitlimit 4 s, ohne Anmeldedaten, Umleitungen als Fehler). Eine beliebige HTTP-Antwort, ein 429 oder die Anmeldeseite eines WLANs zählt nicht. `navigator.onLine === false` setzt sofort `offline`, `true` löst nur eine Prüfung aus.
- **Geprüft wird nur, solange nicht online** (`use-connectivity.ts`: Takt `CONNECTIVITY_RETRY_MS` = 10 s, `online`-Ereignis, Fokus, Rückkehr in den Tab, eine HTTP-Antwort), nie regelmäßig im Online-Betrieb.
- **Texte an einer Stelle:** `outage-notice.ts` (auch der Grund gesperrter Befehle, `commandBlockedReason`). Ansage in der Hülle über `ConnectionNotes.tsx`.
- **Vor der Anmeldung** derselbe Zustand: Störungs-/Papier-Hinweis statt allgemeinem Fehler, „Anmelden“ gesperrt mit Grund, selbsttätiges Neuladen nur beim Übergang offline/gestört → online.

## Listen-Seiten bei Störung (`connectivity/page-reload.ts`)

Übersicht und „Heute“ teilen diesen Baustein; nicht je Seite nachbauen.

- `stampOf` / `ReloadStamp`: jeder Abruf trägt beim Auslösen einen Stempel der Verbindungswechsel.
- `pageSpeaks`: pro Tipp genau eine Ansage. Wechselt die Verbindung während des Abrufs, spricht nur die Hülle; die Seite sagt das Scheitern nur an, wenn die Verbindung feststeht und die Hülle seit dem Auslösen nichts gesagt hat.
- `useReloadOnReturn`: bei Rückkehr offline/gestört → online lädt die Seite einmal still neu, vor dem Zeichnen.
- `firstLoadFailureView`: scheitert das erste Laden ohne Liste, steht `loading`, `paper` oder `failure` — nie eine leere Fläche.
- Eine geladene Liste bleibt stehen und wird gekennzeichnet: online ein ruhiger Hinweis, offline/gestört genau ein Papier-Hinweis mit dem letzten geladenen Stand. Unabhängig davon sagen Leiste und Spalte der Übersicht nie „Alles im Fluss“ oder „Alles quittiert“, solange eine Bestellung fehlen kann (`useMayMiss` in `orders/use-open-orders.ts`; ausgenommen „wird geprüft“, die ersten 20 s, bis der Ausfall feststeht, und der Betreiber-Zugriff, der keine Live-Meldung hat). „+ Neue Bestellung“ bleibt erreichbar.

## „Neue Bestellung“ bei Ausfall (`new-order/`)

- **Anlegen ist zweifach gesperrt:** in der Oberfläche mit sichtbarem Grund und in `use-create-order.ts` selbst, dort bei jedem Zustand außer `online` (auch `checking`).
- **Kein Betrag ohne Server:** beim Wechsel nach offline/gestört wird jede gemerkte Vorschau verworfen, nicht nur ausgeblendet (`use-order-preview.ts`); nach der Rückkehr genau eine Neufrage. Während `checking` bleibt eine fertige Summe stehen (bewusst).
- **Nach der Rückkehr nichts automatisch senden.** `outage-marks.ts` merkt, welche Eingaben während der Störung offen, gesperrt oder im Senden waren. Sie bekommen danach einen Hinweis am Knopf (`aria-describedby`), ohne Sperre; eine danach angelegte Bestellung bestätigt mit dem Hinweis, den Papierzettel nicht zusätzlich weiterzugeben.

## Lese-Stand für den Ausfall (`outage/`, ADR 0051)

Für das Lesen offener Bestellungen nach einem Neustart ohne Netz hält das Tablet **einen** Datensatz in IndexedDB (`fluvo-outage`, ein Schlüssel, ersetzt statt angefügt; `indexeddb-storage.ts`). Keine Befehle.

- **Schreiben** (`outage-snapshots.ts`): nach jedem erfolgreichen Laden der Übersicht und im Takt der Sitzungsprüfung (`App.tsx`), nie blockierend. Netzfehler oder Bremse lassen den alten Stand gelten. Löschen gewinnt gegen einen laufenden Abruf. Abmelden, Sitzungsverlust und Neu-Einrichten löschen; ein Personenwechsel nicht.
- **Inhalt** (`snapshot.ts`, jedes Feld einzeln genannt — was dort nicht steht, kommt nicht aufs Gerät): je Bestellung Nummer, Art, quittiert, Geschäftstag, Eingang, zahlbarer Betrag und `manual_total` unverändert vom Server, Lieferadresse nur als Straße/Hausnummer/Ortsteil (ohne PLZ und Etage), Notizen, Positionen mit Wahl, Extras und „ohne“ als Namen, Kombi-Gruppen; dazu `tenant_id`, Geschäftstag-Ende, `incomplete`, `truncated`. **Nie** Name oder Rufnummer.
- **Löschregeln beim Lesen** (`snapshot-store.ts`, `load`): herausgegeben nur, wenn das Schema passt, der Hash des Geräte-Codes stimmt (`device-binding.ts`), Alter < 16 h, die Geräteuhr nicht mehr als 5 min zurückliegt, das Geschäftstag-Ende nicht erreicht ist, die Sitzung < 24 h alt ist und — wenn bekannt — Tenant und Geschäftstag der Sitzung stimmen. Sonst sofort gelöscht.
- **Merker „Löschen offen“** (`removal-marker.ts`, `localStorage`): vor dem Löschen gesetzt, erst nach Erfolg entfernt, übersteht einen Neustart. Solange er steht oder sich nicht setzen ließe, gibt `load` nichts heraus.
- **Anzeige** (`OutageSnapshotView.tsx`): nur wenn beim Start keine Antwort zur Sitzung kommt und ein gültiger Stand da liegt; nie im Inhaber-Bereich. Niemand ist angemeldet, die Knöpfe sind gesperrt und sagen den Grund. Ob das Sichern klappt, zeigt `use-snapshot-health.ts`.
- Fehler der Ablage: nur der Name des Fehlers, nie ein Inhalt (`reportClientError('client.outage_snapshot')`).

## Tests

- Einheit: Reducer direkt, Ablage hinter `SnapshotStorage` gedoubelt (jsdom kennt kein IndexedDB), `/api/health` über `test/health-doubles.ts`, Ansagen über `test/live-regions.ts`.
- Ende-zu-Ende mit Playwright (`context.setOffline(true)`): `e2e/offline.spec.ts`, `e2e/offline-knoepfe.spec.ts`, `e2e/offline-neustart.spec.ts` (IndexedDB und Neustart ohne Netz).
- Immer prüfen: ohne gesicherte Verbindung geht nichts hinaus, kein Betrag ohne Server, nach der Rückkehr kein selbsttätiges Senden.

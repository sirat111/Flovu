# Befehle und Idempotenz-Schlüssel

Pfade meinen `apps/web-staff/src/`. Befehle (Quittieren, Statuswechsel, Storno, Notiz, Zeit, Adresse, Ändern, Nachdruck, Anlegen) gehen online direkt an den Server; eine Warteschlange gibt es nicht (ADR 0013).

## Konfliktregel: der Server entscheidet

- Gleicher Schlüssel schon gesehen → der Server antwortet mit dem früheren Ergebnis.
- Übergang schon erreicht (zwei Geräte schalten dieselbe Bestellung) → `changed:false`, das ist Erfolg mit eigenem Text („war bereits …“).
- Übergang ungültig (inzwischen storniert) → Ablehnung; sichtbarer Hinweis, Liste auf den Stand des Servers.
- `idempotency_key_reused` (Schlüssel gehört schon einer anderen Aktion) → Meldung bleibt stehen, der nächste Tipp bekommt einen neuen Schlüssel.

## Schlüssel je Stelle

| Stelle | Regel | Datei |
|---|---|---|
| Bestellung anlegen | `<Entwurfs-ID>.<attempt>`, ohne Kundenangaben; `attempt` steigt nur nach sicherer Ablehnung, nach unklarem Ausgang wird derselbe Körper mit demselben Schlüssel wiederholt (ADR 0043) | `new-order/order-draft.ts` (`idempotencyKeyOf`, `submitDraft`, `applySendOutcome`) |
| Rückfrage / Grund-Blatt der Übersicht | ein Schlüssel je geöffneter Ebene; „Erneut versuchen“ sendet denselben; neu nur nach `key_reused` | `orders/end-actions.ts` (`newLayer`), `orders/layer-requests.ts` |
| Quittieren | je Bestellung behalten, solange der Ausgang unklar ist; nach Erfolg oder sicherer Ablehnung verworfen | `orders/use-order-commands.ts` (`ackKeyRef`) |
| Notiz, Zeit, Adresse | Schlüssel gehört zum Inhalt der Eingabe: gleicher Inhalt → gleicher Schlüssel, geänderter → neuer | `orders/NoteSheet.tsx`, `TimeSheet.tsx`, `AddressSheet.tsx` (`keyFor`) |
| Nachdruck | je Bestellung und Exemplar behalten, auch über Schließen und erneutes Öffnen des Blatts | `today/reprint-keys.ts` |
| Inhaber-Bereich (anlegen, speichern) | Schlüssel bleibt, solange die letzte Antwort unklar war | z. B. `owner/CategoriesSheet.tsx`, `api/owner-staff.ts` |

Die Regel nach sicherer Ablehnung ist zwischen Ebene und Quittieren nicht einheitlich (offene Frage Q73). Neuer Code: nach sicherer Ablehnung neuer Schlüssel, nach unklarem Ausgang derselbe. Schlüssel liegen nie in `localStorage`, IndexedDB oder `history.state`.

`crypto.randomUUID` gibt es nur im sicheren Kontext; die Entwurfs-ID hat dafür einen Rückfall über `getRandomValues` (`newDraftId` in `new-order/order-draft.ts`).

## Genau einmal anlegen (`new-order/use-create-order.ts`, ADR 0043)

- Der Sendestand lebt im Entwurf (`sending`), nicht in der Seite: hängt sie aus, läuft die Anfrage weiter, ihr Ausgang landet über den Entwurfs-Speicher im Entwurf — angewandt nur, wenn er noch genau in diesem Sendestand ist.
- `beginSend` im Speicher (`use-drafts-store.ts`) entscheidet synchron, ob gesendet werden darf; eine zweite Anfrage für denselben Entwurf geht nie hinaus.
- Unklarer Ausgang sperrt den Entwurf (`locked`), statt ihn stillschweigend wieder freizugeben; aufgelöst wird über Wiederholung mit demselben Schlüssel oder bewusstes Verwerfen.

## Befehle der Übersicht (`orders/`)

- **Eine Sperre für alle Befehle** (`use-command-lock.ts`: `acquire`/`release`/`isBusy`, `showBusy`, `showToast`): der Ref gilt sofort im selben Tipp, der Zustand trägt die Sperre in die Knöpfe (`aria-busy`, „Bitte warten“). Ein zweiter Tipp wird sichtbar abgefangen. Die Sperre hält auch eine neue App-Fassung auf (`holds.hold()`), über das Aushängen der Ansicht hinaus.
- **Befehle wirken nur auf ihre eigene Ebene:** das Ergebnis schließt oder ändert nur die Oberfläche, aus der der Befehl kam (Zeile, Jetzt-Leiste, Blatt, Rückfrage) — nie eine, die inzwischen geöffnet wurde.
- **Nach jedem Befehl überholend neu laden:** Liste und offenes Blatt werden neu geladen; ein laufender Abruf wird überholt, nicht abgewartet. Bei unklarem Ausgang „Unklar, ob die Änderung angekommen ist“ und neu laden.
- **Bei Ausfall gesperrt mit Grund** (`commandBlockedReason` aus `connectivity/outage-notice.ts`).
- **Was die Küche wissen muss** (Bon schon gedruckt) steht nicht im Toast, sondern als stehende Zeile (`StandingNote.tsx`).

Schnitt der Hooks:

- `use-command-lock.ts` — Sperre und Toast, ohne Ebenen prüfbar.
- `use-order-commands.ts` — Ebene (Rückfrage, Blätter), `stale`, Quittier-Fehler, Schlüssel, `runCommand`/`finish`, Neuladen nach Befehl. `OrdersView.tsx` behält Laden, Blatt-Auswahl und Darstellung.
- `use-command-focus.ts` — Fokus nach einem Befehl, erst wenn die Ebene zu ist bzw. die neue Liste steht. Er wird nach dem Effekt „Blatt zu“ aufgerufen; die Reihenfolge der Effekte trägt das Verhalten.

## Latest-Ref-Muster

Handler, die nach einem `await` weiterarbeiten, lesen Eingaben und Zustand aus Refs, die ein `useLayoutEffect` ohne Abhängigkeitsliste nachzieht (`optionsRef.current = options`). Mit `useEffect` bliebe ein Fenster, in dem ein Handler alte Werte liest. Gewinn: Handler sind über Renders referenzstabil. Nach jedem `await` nur aus Refs lesen. Vorbilder: `orders/use-order-commands.ts`, `new-order/use-create-order.ts`.

## Zeitlimit deckt den Antwort-Körper

`timedRequest` (`api/http.ts`): das Zeitlimit (Standard 10 s) gilt, bis der Körper gelesen und geprüft ist — sonst hielte ein hängender Körper die Sperre und damit alle Knöpfe fest. `Retry-After` einer 429 wird auf 1…300 s begrenzt, ohne Wert 60 s (`retryAfterSecondsOf`).

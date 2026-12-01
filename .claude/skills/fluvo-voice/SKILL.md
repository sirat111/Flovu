---
name: fluvo-voice
description: Anrufmanager KI — VoiceProvider-Adapter (Retell), Prompt-Generierung aus der Speisekarte, Function Calls, erzwungene KI-Ansage, Eskalation, Idempotenz je Anruf, Metering, Latenz- und Kostenbudget. Laden bei jeder Arbeit in packages/modules/voice.
---

# Anrufmanager KI

Voice wird gekauft, nicht gebaut. Das Modul `voice` ist ein dünner Übersetzer zwischen der Voice-Plattform und dem Kern.

## Adapter

```ts
interface VoiceProvider {
  syncAgent(tenant: TenantVoiceConfig, menuPrompt: string): Promise<void>; // Agent anlegen/aktualisieren
  verifyWebhook(rawBody: Buffer, headers: Headers): boolean;
  parseEvent(body: unknown): VoiceEvent;   // call_started | function_call | call_ended
}
```

Alles Retell-Spezifische liegt in `modules/voice/providers/retell/`. Der Kern und die übrigen Dateien des Moduls kennen nur `VoiceEvent`. Vapi dient als Diagnose-Werkzeug und bekommt bei Bedarf einen zweiten Adapter.

**Anbieter-API immer in der aktuellen Doku nachschlagen**, nicht aus dem Gedächtnis — Feldnamen und Webhook-Formate ändern sich.

## Agent-Konfiguration

- **KI-Ansage:** fester Begrüßungssatz in der Agent-Konfiguration (statische Eröffnung), nicht im frei formulierten Prompt. `syncAgent` setzt ihn bei jedem Abgleich neu; ein Test prüft, dass er gesetzt ist.
- **Aufzeichnung und Speicherung** beim Anbieter in der Konfiguration abschalten; `syncAgent` erzwingt das ebenfalls.
- **Prompt** wird je Tenant aus der Speisekarte erzeugt (kompakt: Kategorien, Artikel, Optionen, keine Romane). Auslöser: Event `menu.changed`. Mit Versionsnummer der Karte. Schlägt der Abgleich fehl: Wiederholung per Job, Hinweis im Admin-Bereich — der alte Prompt bleibt aktiv, und weil Preise und Verfügbarkeit ohnehin per Function Call geprüft werden, entsteht kein falscher Preis.
- Der Prompt ist ein **Cache**. Maßgeblich ist immer die API.

## Function Calls

| Function | Kern-Abfrage | Zweck |
|---|---|---|
| `check_menu_item` | `checkMenuItem` | Artikel, Verfügbarkeit, Größe, Wahlgruppen, Preis |
| `quote_order` | `checkOrderQuote` | Summe der ganzen Bestellung (eine Rechnung, ADR 0040) |
| `validate_address` | `checkDeliveryAddress` | Straße/Ort auflösen, Liefergebiet mit Gebühr, Mindestbestellwert, Lieferzeit |
| `get_opening_state` | `checkOpeningState` | offen bis wann, sonst nächste Öffnung |
| `get_customer_by_phone` | `findKnownCustomer` | gemerkte Adresse zur Rufnummer des Anrufers |
| `create_order` | `createOrder` | erst V4: nur nach ausdrücklicher Bestätigung, Idempotenz-Schlüssel = Anruf-ID |
| `escalate_to_human` | — | erst V5; Ziel und Verhalten bei Nichtabnehmen: [OFFEN] |

**Ort:** Die Prüf-Abfragen liegen im Kern unter kanalneutralen Namen (Spalte 2) und lesen nur; Argumente und Ergebnisse stehen in `packages/schemas/src/order-checks.ts`. Sätze und Handler liegen im Modul: `handle-check-call.ts`, `speech/*`, `check-port.ts`. WhatsApp (ADR 0024) nutzt dieselben Kern-Abfragen und baut eigene Texte.

**Antwortform:**
- `say` ist immer ein Satz an den Anrufer und darf leer sein.
- Anweisungen an die KI stehen nur im geschlossenen `next_step`: `proceed`, `ask_size`, `ask_choice`, `ask_which_item`, `ask_postal_code`, `ask_district`, `offer_alternative`, `inform_closed`, `hand_to_human`, `retry_call` (eigenen Aufruf berichtigen).
- Gleicher Sachverhalt ergibt in allen Funktionen denselben `next_step`.
- Die Antwort wird vor der Rückgabe gegen das Schema geprüft.

**Rückfragen ohne Kreis:**
- Eine Rückfrage nennt Kandidaten mit Kennung (`item_id`, `variant_id`, `group_id`/`choice_id`), beim Ort mit Namen.
- Die Antwort kommt als Kennung aus genau dieser Liste. Nach Namen wird nur beim ersten Aufruf zugeordnet.
- Was sich nicht eindeutig klären lässt, geht an `hand_to_human`, nie raten.
- Eine Teil-ID, die nicht zum Artikel gehört, ergibt überall `part_not_on_item`.
- Extras und abwählbare Zutaten kennt V1 nicht; sie kommen mit Scheibe V8 (`option_ids`, `removed_ingredient_ids`).

Argumente sind LLM-Ausgabe, also Benutzereingabe: strikt mit Zod geprüft, ohne alles, was der Server setzt (Rufnummer, Uhr, Akteur). Es gibt keine Function für Rabatt, Storno oder Preisänderung — die KI kann technisch nichts zusagen, was Geld kostet. Die Summe liest die KI aus der Serverantwort vor, sie rechnet nie selbst.

**Offen für V2/V3:** Der Prompt muss die Antwort per Kennung und eine Grenze für `retry_call` vorgeben. Die Dauer der Abfragen bei großer Karte ist noch nicht gemessen.

## Budgets

- **Latenz:** Gespräch unter 1 s. Serverseitig je Function Call Ziel unter 150 ms. Messen und je Aufruf protokollieren (ohne Personendaten).
- **Kosten:** bis 0,15 €/Min tragfähig, über 0,20 €/Min Preismodell anpassen. Kosten je Anruf in `voice_calls` mitschreiben.

## Webhook und Metering

Rohen Body für die Signaturprüfung aufbewahren (Fastify: eigener Content-Type-Parser für diese Route). Erst prüfen, dann verarbeiten. Tenant über die Zuordnungstabelle Agent-/Nummern-ID → Tenant.

`call_ended` → `voice_calls` (Anruf-ID eindeutig, Dauer in Sekunden, Ergebnis: bestellt / eskaliert / abgebrochen) → Stripe Meter. Doppelte Zustellung ist wirkungslos. Kein Audio, kein dauerhaftes Volltranskript.

## Datensparsamkeit

In die Voice-/LLM-Kette nur Bestellinhalt und eine pseudonymisierte Kennung.

- Die Rufnummer kommt nur aus dem Server-Kontext (`callerPhone: string | null`), nie aus Argumenten. `null` heißt „keine Nummer“ und ist ein normaler Fall.
- Name, angezeigte Nummer und Etage des Stammkunden werden für die KI gar nicht gelesen; vorgelesen wird nur die Adresse (Sirat 2026-12-01).
- Gemeldet werden nur Funktion, Ergebnis, Dauer, Anruf-ID und bei unerwarteten Fehlern die Fehlerklasse.
- [OFFEN] Gefälschte Anrufernummer → fremde Adresse vorgelesen: geht über die Hauptsitzung an Sirat und den Anwalt.

## Telefonie

Overflow-Modus: Rufumleitung bei Nichtmelden vom Restaurant-Anschluss auf die Plattform-Nummer, An/Aus-Schalter im MVP. Fällt das Internet oder der Anbieter aus, klingelt das Telefon normal durch. Ob bei der Umleitung die Nummer des Anrufers ankommt, hängt vom Netzbetreiber ab — [OFFEN], vor dem Bau mit dem Pilot-Anschluss testen.

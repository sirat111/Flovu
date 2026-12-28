---
name: fluvo-voice
description: Anrufmanager KI — VoiceProvider-Adapter (Retell), Entscheidung vor dem Abheben (call_inbound, Flut-Bremse), Bestell- und Notfall-Agent je Restaurant, Retell-Vorlage als Code mit Prüfliste, Abgleich mit Retell (Sperre, Takt, Veröffentlichen), Karte per Funktion und Namen als Hörhilfe, Function Calls, erzwungene KI-Ansage, Eskalation, Idempotenz je Angebot (quote:<id>), Metering, Latenz- und Kostenbudget. Laden bei jeder Arbeit in packages/modules/voice.
---

# Anrufmanager KI

Voice wird gekauft, nicht gebaut. Das Modul `voice` ist ein dünner Übersetzer zwischen der Voice-Plattform und dem Kern. Pfade ohne Präfix meinen `packages/modules/voice/src/`; die `voice-*`-Dateien des Servers liegen unter `apps/api/src/`, `spoken-item.ts` unter `packages/core/src/`.

Hier steht, was fast jede Aufgabe braucht: der heutige Stand, keine Versionsgeschichte (die führen ADR 0067, 0068, 0070 und 0074). Vor der Arbeit am Thema die passende Datei lesen:

| Du arbeitest an | Lies |
|---|---|
| Ablauf, Prompts, Knoten, Prüfliste, Notfall-Agent | [referenz/vorlage.md](referenz/vorlage.md) |
| Abgleich, Veröffentlichen, Rückweg, Takt, Gegenprobe | [referenz/abgleich.md](referenz/abgleich.md) |
| Function Calls, Antwortform, Rückfragen, Rückruf-Zettel | [referenz/function-calls.md](referenz/function-calls.md) |
| Webhook, vor dem Abheben, Fristen, KI an/aus, Meldeweg | [referenz/eingang.md](referenz/eingang.md) |

## Adapter

- `VoiceProvider` (`voice-provider.ts`): `verifyRequest(rawBody, headers, now)`, `readCallEvent(body)`, `parseFunctionCall(body)`. Einrichtung beim Anbieter über den zweiten Port `VoiceAgentAdmin` (`agent-admin.ts`), für Retell per `fetch` in `providers/retell/admin.ts`.
- Alles Retell-Spezifische liegt in `providers/retell/`. Der Kern und die übrigen Dateien des Moduls kennen nur die neutralen Formen. Vapi dient als Diagnose-Werkzeug und bekommt bei Bedarf einen zweiten Adapter.
- **Anbieter-API immer in der aktuellen Doku nachschlagen**, nicht aus dem Gedächtnis: Feldnamen und Webhook-Formate ändern sich.
- Alle Agenten liegen in flovus eigenem Retell-Konto, je Umgebung ein eigener Workspace mit eigenem Schlüssel (Sirat, 2026-12-01/02). Kein Restaurant bekommt einen eigenen Schlüssel; der API-Key liegt nur auf dem Server.

## Karte und Einrichtung (ADR 0068)

- **Karte nur per Funktion.** Artikel, Preise und Verfügbarkeit erfährt die KI nur aus den Function Calls. Zu Retell gehen nur Namen (Quelle `readMenuNames` im Kern): als Hörhilfe, höchstens 100 je Liste (`RETELL_MAX_BOOSTED_KEYWORDS`, Retell-Grenze), und als Daten im Aufnahme-Knoten; passen sie nicht in `RETELL_MENU_NAMES_PROMPT_MAX_CHARS`, fehlen sie dort ganz.
- **Nie zu Retell:** Preise, Verfügbarkeit, Allergene, Beschreibungen, Zutaten, die Zuordnung Nummer → Gericht. Die Namensliste ist ein Cache (Regel 9) und nie Grundlage einer Entscheidung.
- **`AgentSpec`** (Schema `packages/schemas/src/voice-agent-spec.ts`, Bau in `agent-spec.ts`): Rolle, Restaurantname, Namen, Vorlagen-Version, Server-Ursprung. Modul und Kern kennen nur diese neutrale Form. `agentSpecFingerprint` sagt, ob ein Abgleich nötig ist: Umbenennen und Archivieren ändern ihn, „gerade nicht verfügbar“ nicht.
- **Vorlage als versionierter Code** in `providers/retell/template/`. Das Repo ist die einzige Quelle; jede Änderung an Ablauf, Text oder Einstellung ist ein PR mit neuer `TEMPLATE_VERSION`. `buildRetellSetup` baut, `checkRetellSetup` prüft; ein Verstoß bricht ab.
- **KI-Ansage** wörtlich aus `RETELL_GREETING`, nicht unterbrechbar (AI Act Art. 50). Verbinden und Rückruf sagt sie nur mit den festen Sätzen der Übergabe zu (ADR 0074), zu Allergenen nie „frei von“.
- **Notfall-Agent** (Rolle `fallback`): je Restaurant ein zweiter Agent, fest an der Nummer, ohne Server und ohne Werkzeuge; er stellt an die zweite Nummer durch. Die steht als feste Nummer **nur** in seinem Durchstell-Knoten.

## Abgleich mit Retell

- Drei Teile, **nie Netz in einer Transaktion**: Sperre nehmen → Adapter schreibt den vollständigen Stand und liest ihn zurück → buchen nur mit dem eigenen Sperr-Token.
- Bestell- und Notfall-Agent laufen in getrennten Takten; nie zwei Rollen in einem Lauf zusammenfassen, sonst verdeckt der Fehler der einen die Meldung der anderen.
- **Live schaltet nur `pnpm voice:publish-agent`**: die erste Version, jede neue Vorlagen-Version und immer der Notfall-Agent. Von selbst nur bei reiner Namensänderung mit `FLOVU_VOICE_AUTO_PUBLISH=data_only`. `pnpm voice:sync-agent` veröffentlicht nie; zurück geht es mit `pnpm voice:restore-agent`.
- Eine neue Kartenart im Kern muss in `sync-events.ts` eingeteilt werden, sonst scheitert die Typprüfung.
- `FLOVU_RETELL_ADMIN_API_KEY` ist ein eigener Schlüssel, nie einer aus `FLOVU_RETELL_API_KEYS`; mit ihm ist `FLOVU_PUBLIC_HOST` Pflicht.

## Function Calls

| Function | Kern-Abfrage | Zweck |
|---|---|---|
| `check_menu_item` | `checkMenuItem` | Artikel, Verfügbarkeit, Größe, Wahlgruppen, Preis; ein Angebot per Namen mit Kennung und Bestandteilen, ohne Preis |
| `quote_order` | `saveConversationQuote` → `saveOrderQuote` | legt das Angebot ab (ADR 0070) und liefert Nummer, Summe und Zusammenfassung zum Vorlesen; das Gesprächsende verwirft die Angebote des Anrufs |
| `validate_address` | `checkDeliveryAddress` | Straße/Ort auflösen, Straße gegen Postleitzahl prüfen (`street_elsewhere`, einmal je Gespräch gefragt, dann gilt das Wort des Gastes), Liefergebiet mit Gebühr, Mindestbestellwert, Lieferzeit |
| `get_opening_state` | `checkOpeningState` | offen bis wann, sonst nächste Öffnung |
| `get_customer_by_phone` | `findKnownCustomer` | nur bei Lieferung: wieder an die gemerkte Straße? Nicht in der Vorlage |
| `create_order` | `createOrderFromQuote` → Schreibweg von `createOrder` | nur nach dem Ja, Argument nur `quote_id` |
| `escalate_to_human` | `openCallbackTicket` | Rückruf-Zettel vor dem Durchstellen (ADR 0074) |

- **Doppelte Bestellung verhindert die Angebotsnummer** (ADR 0070): Schlüssel `quote:<id>`, erwartete Summe = Summe des Angebots. Nie die Anruf-ID: Ein Anruf kann mehrere Angebote haben, und eine Wiederholung muss dieselbe Bestellung finden. Gesprächskennung ist `voice_calls.id`, vom Server erzeugt, nie die Anruf-ID von Retell und nie ein Argument der KI.
- **Die Prüf-Abfragen lesen nur**, außer `quote_order`: Es legt die Zeile des Anrufs in `voice_calls` an, legt das Angebot ab und macht ältere Angebote des Gesprächs ungültig. Sie liegen im Kern unter kanalneutralen Namen, Sätze und Handler im Modul.
- **Argumente sind LLM-Ausgabe**, also Benutzereingabe: strikt mit Zod geprüft, ohne alles, was der Server setzt (übermittelte Rufnummer, Uhr, Akteur).
- **Keine Function für Rabatt, Storno oder Preisänderung**: Die KI kann technisch nichts zusagen, was Geld kostet. Die Summe liest sie aus der Serverantwort vor, sie rechnet nie selbst.
- `say` ist ein Satz an den Anrufer; Anweisungen an die KI stehen nur im geschlossenen `next_step`. Was unklar bleibt, geht an `hand_to_human`, nie raten.
- Was eine Antwort festschreibt (Bestellung, Angebot), wird erst nach bestandener Antwortprüfung festgeschrieben (`checkAnswer` in der Transaktion).

## Eingang (Webhook)

`POST /api/voice/retell/events`, `…/functions` und `…/call-inbound` in `apps/api/src/routes/voice-retell*.ts`.

- **Feste Reihenfolge:** Erlaubnisliste der Absender (403) → Drossel → Signatur über den rohen Body (401) → Parse (400) → Agent → Tenant und Rolle über `voice_agents`, nie über die Rufnummer. Keine Signatur-Sperre je IP: Retell sendet für alle Kunden von denselben Adressen.
- **Vor dem Abheben:** nach gültiger Signatur immer 200, Frist 1 s. Bei jedem Zweifel die leere Antwort, dann nimmt der Notfall-Agent ab: Nie geht ein Anruf verloren. Jede Ausnahme und jedes Ergebnis ≠ `active` heißt „der Bestell-Agent hebt nicht ab“. Gewählt wird nur mit `override_agent_id` **und** `override_agent_version`.
- **Nur der Bestell-Agent ruft Funktionen auf.** Ein Aufruf mit der ID des Notfall-Agenten wird wie ein unbekannter Agent behandelt (gleiche Antwort, keine Unterscheidung nach außen).
- **Ereignisse** idempotent über (`call_id`, `event`): Doppel 2xx, unerwarteter Fehler 5xx, damit Retell wiederholt.
- **Fristen ab Eingang:** Prüf-Aufrufe 2 s, dann 200 mit `hand_to_human`. `create_order` 6 s; ist der Ausgang unklar, 503 ohne Satz, nie „nicht angelegt“: Retell wiederholt, und die Wiederholung findet die Bestellung. `escalate_to_human` 2 s, unklar ebenfalls 503.
- Jeder Fehlschlag hat einen Meldeweg (`server.voice_*`); welcher gedrosselt ist, steht in `referenz/eingang.md`.
- **Tests mit Frist** warten nie echt: Die Routen nehmen `sleep(ms, signal)` als Naht (Standard `sleepUntilAborted`); Tests reichen ein gesteuertes `sleep` herein und lösen die Frist selbst aus.

**Betrieb:** Agent zuordnen mit `pnpm voice:register-agent`. Lösen mit `pnpm voice:revoke-agent` (endgültig; ein fremder Agent ergibt `not_found`, ohne etwas zu verraten). Wechselt Retell seine Absender-Adressen, ist die KI aus, bis die Liste gepflegt ist.

## Budgets

- **Latenz:** Gespräch unter 1 s. Serverseitig je Function Call Ziel unter 150 ms. Messen und je Aufruf protokollieren (ohne Personendaten).
- **Kosten:** bis 0,15 €/Min tragfähig, über 0,20 €/Min Preismodell anpassen. Kosten je Anruf in `voice_calls` mitschreiben.

## Datensparsamkeit

In die Voice-/LLM-Kette nur Bestellinhalt und eine pseudonymisierte Kennung. Das Transkript läuft nur durch, gespeichert wird es nicht. Kein Audio.

- Die übermittelte Rufnummer kommt nur aus dem Server-Kontext (`callerPhoneOf`: erst `from_number`, dann `user_number` im signierten Body); `null` heißt „keine Nummer“ und ist ein normaler Fall. Eine genannte (`contact_phone`) zählt nur dann und nur als Kontakt an der Bestellung, nie als Kundenschlüssel und nie für „Adresse merken?“.
- Name, angezeigte Nummer und Etage des Stammkunden werden für die KI gar nicht gelesen; vorgelesen wird nur die Adresse (Sirat 2026-12-01/02). Das Risiko einer gefälschten Anrufernummer klärt der Anwalt vor echten Anrufen.
- Gemeldet werden nur Funktion, Ergebnis, Dauer, Anruf-ID, bei unerwarteten Fehlern die Fehlerklasse und bei `invalid_arguments` Feld und Art des Fehlers (`invalid_fields`), nie der Wert.

## Telefonie

Overflow-Modus: Rufumleitung bei Nichtmelden vom Restaurant-Anschluss auf die Plattform-Nummer, An/Aus-Schalter im MVP. Je Restaurant eine eigene Nummer, an der fest der Notfall-Agent hängt (ADR 0067 Punkt 2); den Bestell-Agenten wählt erst der Server vor dem Abheben. Fällt unser Server aus, stellt der Notfall-Agent zur zweiten Nummer durch. Fällt das Internet oder der Anbieter aus, klingelt das Telefon normal durch (Grenzen davon: ADR 0067 F4). Ob bei der Umleitung die Nummer des Anrufers ankommt, hängt vom Netzbetreiber ab: [OFFEN] (Q1), vor dem Bau mit dem Pilot-Anschluss testen.

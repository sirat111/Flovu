# Eingang im Einzelnen: Prüfreihenfolge, vor dem Abheben, Fristen, Meldeweg

Routen: `POST /api/voice/retell/events`, `…/functions` und `…/call-inbound` in `apps/api/src/routes/voice-retell*.ts`.

## Prüfreihenfolge je Anfrage

1. **Erlaubnisliste** `FLOVU_RETELL_SOURCE_IPS`: fremde Quelle → 403 in `onRequest`, vor Body und HMAC. Pflicht, sobald `FLOVU_RETELL_API_KEYS` gesetzt ist; Netze weiter als /16 (IPv4) bzw. /32 (IPv6) sind verboten.
2. **Drossel.**
3. **Signatur** `X-Retell-Signature: v={ms},d={hex}`: HMAC-SHA256 mit dem API-Key über roher Body + Zeitstempel, ±5 Minuten, gegen eine Schlüsselliste. Fehlschlag → 401.
4. **Parse** → 400.
5. **Agent → Tenant und Rolle** über `voice_agents` (`resolveVoiceAgent`, Lookup ohne BYPASSRLS, Skill `fluvo-multi-tenant`), nie über die Rufnummer.

**Keine Signatur-Sperre je IP:** Retell sendet für alle Kunden von denselben Adressen. Eine Sperre ließe jeden fremden Retell-Kunden Retell bei uns aussperren.

## Vor dem Abheben (`call_inbound`, ADR 0067 §4a)

Retell fragt, wer annimmt. Code: `voice-retell-inbound.ts`, reine Entscheidung `decideInbound` (`inbound-decision.ts`), Antwortform im Adapter (`providers/retell/inbound.ts`).

- Quelle (403) und Signatur (401) vor dem Lesen des Inhalts. Danach immer 200; Frist 1 s (`INBOUND_DEADLINE_MS`). Bei Frist, Fehler, unlesbarem Inhalt, unbekanntem oder widerrufenem Agenten die **leere Antwort** `{"call_inbound":{}}`: Dann nimmt der Notfall-Agent an der Nummer ab, nie geht ein Anruf verloren.
- Feste Reihenfolge: Sperre (K38, heute immer `false`) → KI nicht aktiv → außerhalb der Öffnungszeit → Tablet stumm → Flut-Bremse → Bestell-Agent. Fälle 2–5 gehen an den Notfall-Agenten, ebenso ein Bestell-Agent ohne veröffentlichte Fassung. Ein abgeschlossener Geschäftstag zählt wie geschlossen. „KI aus“ und „geschlossen“ lassen sich an einer Stelle (`unavailableAction`) auf `reject` umstellen; Tablet stumm und Flut nie. Jede Annahme braucht die zweite Nummer, sonst leer.
- Gewählt wird nur per `override_agent_id` **mit** `override_agent_version` (gebuchte veröffentlichte Version, `readLiveVoiceAgents`), **nie** `agent_override`. Welche Version Retell ohne das Feld nimmt, sagt die Doku nicht (Testanruf offen, ADR 0068 Nachtrag 2026-12-25). `custom_sip_headers` werden nie gelesen, gespeichert oder geloggt (sie können die unterdrückte Nummer tragen). In die Variablen geht nur, was die Vorlage benutzt, heute `quote_id` (leer) und `transfer_number` (zweite Nummer, nur an den Bestell-Agenten und erst, wenn seine **veröffentlichte** Vorlage selbst durchstellt: `TRANSFERS_SINCE_TEMPLATE_VERSION` in `inbound-decision.ts`); vom Anrufer nichts.
- Die Entscheidung je Anruf steht in `voice_calls.webhook_decision` (ohne Nummer, nicht änderbar). Dieselbe Anruf-ID bekommt dieselbe Art und denselben Agenten. Abgelehnte Anrufe zählen in der Nachkontrolle nicht.
- **Flut-Bremse** (`voice-inbound-flood.ts`): höchstens 5 Bestell-Anrufe je Restaurant gleichzeitig, nur im Prozess (ADR 0036), ohne Nummer. Der Platz wird beim Wählen des Bestell-Agenten atomar belegt (`tryHold`), sonst Notfall-Agent; frei bei `call_ended` (auch mit unbrauchbaren Zeiten, dann trotzdem 400) oder nach 10 min.
- Nähte, hereingereicht: `isAiIntakeActive` (nur der Schalter, die Öffnung prüft die Entscheidung), `readTransferPhone`, `isIntakeDeviceReachable`. Die Uhr kommt von außen. Im Server füllt sie `voice-inbound-ports.ts`.
- **Stilles Annahme-Tablet (ADR 0013, 0045):** Erreichbar heißt, ein nicht widerrufenes `annahme_tablet` hat sich in den letzten zwei Minuten gemeldet (`isIntakeDeviceReachable` im Kern). Dieselbe Frage stellen `quote_order` und das Neuanlegen in `create_order` (`check-port.ts`): sonst `intake_unreachable` mit `hand_to_human`, das Angebot gilt weiter. Eine Wiederholung bekommt trotzdem ihre schon angelegte Bestellung.
- Hat die Stille eine Folge, hält der Server sie neben der Antwort her fest: `recordIntakePause` schreibt `voice_intake.device_unreachable`, je Stille genau einmal. Scheitert das, ändert es keine Antwort (`voice.intake_pause_failed`, Meldeweg).

**KI an/aus (FA-13):** Schalter in `voice_intake_settings`, ohne Zeile aus. `readAiIntakeState(tx, now)` in `intake-state.ts` liefert `decision`: `active` nur bei an **und** geöffnet (Pause zwischen zwei Zeitfenstern = geschlossen), sonst `switched_off` oder `closed`. Geschaltet wird nur über `setAiIntake` (`set-ai-intake.ts`), das `voice_intake.switched` `{from, to}` schreibt.

## Ereignisse

Idempotent über (`call_id`, `event`) in `voice_calls`, ohne Rufnummer und ohne Transkript. Ein Doppel bekommt 2xx, ein unerwarteter Fehler 5xx, damit Retell wiederholt: Ohne 2xx binnen 10 s schickt Retell ein Ereignis bis zu dreimal erneut (`retell-ai/doku/features/webhook-overview.md`). Ein Ende auf belegtem Gespräch antwortet deshalb mit eigener kurzer Sperrfrist (2 s je Wartestelle) 503 `busy`. Dauer und Ergebnis (`ordered` / `escalated` / `no_order`) stehen dort für das spätere Metering.

## Fristen der Funktionsaufrufe

- **Alle außer `create_order` und `escalate_to_human`:** Frist 2 s ab Eingang. Nach gültiger Signatur 200, notfalls `hand_to_human` (unbekannter Agent, Drossel, Fehler, Fristablauf, unlesbarer oder zu großer Body). Diese Werkzeuge wiederholt Retell nicht (`max_retry` 0); ein belegtes Gespräch bei `quote_order` endet deshalb in der Übergabe, nicht in 503.
- **`create_order`:** Frist 6 s ab Eingang. Ist der Ausgang unklar, antwortet der Server 503 ohne Satz, nie „nicht angelegt“. Unklar heißt: Frist um, Anruf gesperrt, unerwarteter Fehler, Agent unbekannt oder nicht nachschlagbar, Drossel. Retell wiederholt, und die Wiederholung findet die Bestellung über `quote:<id>` oder legt sie an. Deshalb gibt die Vorlage `create_order` 8 s und genau eine Wiederholung (Prüfliste: 7–8 s, die übrigen Werkzeuge 3–4 s ohne Wiederholung). Dass Retell nach 503 wiederholt, ist vor dem Livegang im Web-Call zu belegen, mit einem Test-Restaurant aus `pnpm tenant:create --test` und kurzer Frist.
- **Kurze Frist zur Probe:** nur für Test-Restaurants (`tenants.is_test`) per `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS` (1 bis 6000 ms, also nie länger als der Standard; Warnung beim Start nur mit eingeschalteter Telefon-KI). Die Marke liest das Anlegen in seiner Transaktion unter RLS über `tenantIsTest` des Kerns, als eigene Anweisung gleich nach dem Setzen der Sperrfrist (`onTestMark`); dann ersetzt die Route die Frist, wie jede ab Eingang. Ohne gelesene Marke gilt immer 6 s. Die Logzeile `voice.order_unavailable` nennt beim Grund `deadline` die Frist (`deadline_ms`).
- **Sperrfristen (ADR 0070):** Höchstens 10 gespeicherte Angebote je Gespräch. Beim Ablegen 350 ms, beim Anlegen 650 ms je Wartestelle, beim Gesprächsende 2 s; die Wartestellen zählt der Kommentar in `check-port.ts`, eine neue gehört dort in die Rechnung. Das Festschreiben ist die letzte: Bestellung und Rückruf-Zettel, und jeder weitere Telefon-Befehl, dessen Ergebnis das Tablet zeigt, geben ihm mit `allowCommitWait` den Rest der Frist ab Eingang (`remainingMs` der Route), mindestens die Frist je Stelle, zuletzt aufgerufen. Eine aufgelöste Verklemmung (40P01) gilt wie die abgelaufene Sperrfrist (55P03) als belegt (`isLockConflict`).

## Meldeweg

Einmal je Fenster: Signatur abgelehnt, fremde Quelle, unbekannter Agent, unbrauchbares Ereignis, Fristablauf. Belegtes Gesprächsende (`server.voice_call_busy`) und Prüfung gescheitert mit `call_ended` oder `foreign_call` (`server.voice_check_failed`) einmal je Fenster und Restaurant; die Logzeile zur Meldung nennt die Zahl der unterdrückten (`suppressed`). Jede andere gescheiterte Prüfung, auch `conversation_busy`, geht einzeln hinaus.

- `create_order` mit 503: `server.voice_order_unavailable` (Grund `deadline`, `call_busy`, `failed`, `unknown_agent`, `throttled`), einmal je Fenster und Restaurant. Ein unerwarteter Fehler beim Anlegen geht zusätzlich ungedrosselt als `server.voice_check_failed` hinaus.
- `escalate_to_human` mit 503: `server.voice_ticket_unavailable`, gleiche Gründe, eigenes Tor; der zweite 503 im selben Anruf dazu `server.voice_ticket_lost`, je Anruf einmal. Die Übergabe hat eine eigene Drossel neben den Prüfungen.
- `create_order` auf beendetem oder fremdem Anruf: `server.voice_check_failed`, ungedrosselt. `order_rejected` meldet nichts.
- Ende ohne Bestellung, während noch ein gültiges Angebot lag: `server.voice_quote_lost`, ungedrosselt, je Anruf einmal.
- Vor dem Abheben (ADR 0060 Nachtrag 2026-12-17): `server.voice_inbound_failed` (unerwarteter Fehler, mit Fehlerklasse; dazu `deadline` und je Restaurant `agent_unpublished` und `agent_missing`) und `server.voice_inbound_unusable` (signiert, aber `unreadable`/`malformed`), je einmal je Fenster; ohne oder mit unbekanntem Agenten `server.voice_agent_unknown`; die Antwort bleibt leer. Auch was sich erst nach der Frist zeigt, wird gemeldet.
- `server.voice_webhook_fallback`: `call_ended` des Notfall-Agenten ohne festgehaltenes `accept_fallback`, je Anruf einmal beim ersten Festhalten des Endes. Scheitert das Lesen der Entscheidung, wird trotzdem gemeldet, nie 5xx.

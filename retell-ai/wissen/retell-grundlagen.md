# Retell in eigenen Worten

Stand 2026-12-01/02, aus der Retell-Doku gelesen und zweimal geprüft. Verweise zeigen in den lokalen Spiegel `retell-ai/doku/` (Stand in `doku/_stand.txt`; Seitenliste in `doku/INDEX.md`). **Vor jeder Aussage nach außen oder jeder Bauentscheidung die Doku-Seite nachlesen** — Retell ändert sich schnell.

## Rollen

Retell ist Ohr, Kopf und Mund am Telefon: Spracherkennung, Sprachmodell, Stimme, Gesprächssteuerung. flovu bleibt Gedächtnis und Kasse: Preise, Summen, Liefergebiet, Öffnungszeit, Verfügbarkeit und das Anlegen der Bestellung entscheidet unser Server (Regel 5). Twilio ist nur Leitung (ADR 0067: Twilio → SIP → Retell, Zuordnung über die Agent-ID).

## Agent-Typen

| Typ | Kurz | Für uns |
|---|---|---|
| Single Prompt | ein freier Prompt mit Werkzeugen | schnell, aber ob vor dem Anlegen bestätigt wird, entscheidet das Modell |
| **Conversation Flow** | Knoten und Kanten, Werkzeuge fest an Knoten gebunden | Empfehlung: Weg zum Anlegen nur über das Ja, Verzweigung nach Server-Werten |
| Custom LLM | eigener Sprachmodell-Server per WebSocket | volle Kontrolle, aber Latenz, Ausfälle und Testwerkzeuge tragen wir |
| Multi-Prompt | läuft aus | keine neuen ab 15.12.2026, keine Änderungen ab 01.02.2027 |

Doku: `doku/build/conversation-flow/`, `doku/api-references/create-conversation-flow.md`, `doku/deprecation-notice/`.

## Bausteine des Conversation Flow

- **conversation** — die KI spricht; Anweisung als `prompt` (frei) oder `static_text` (wörtlich, z. B. KI-Ansage, Zusammenfassung). Kanten mit Bedingung in Worten.
- **function** — ruft eine Custom Function (unser Server) auf; `speak_during_execution`, `wait_for_result`.
- **code** — JavaScript in einer Sandbox bei Retell; `dv.*` sind immer Strings; Ergebnis über `response_variables`, Erfolg über `execution_status_variable`; Zeitlimit 5–60 s, keine Wiederholung. Im Prüfstand Stellvertreter für den Server.
- **extract_dynamic_variables** — zieht strukturierte Werte aus dem Gespräch (string, enum, number, boolean).
- **branch** (Logic Split) — Verzweigung nach Variablen-Gleichungen; `else_edge` Pflicht.
- **end** — Gespräch beenden, optional mit letztem Satz.
- **global_node_setting.condition** — Knoten, der von überall anspringt, wenn die Bedingung zutrifft. Mächtig und gefährlich: zu weit gefasst, legt er bei zahlenden Gästen auf (siehe `erkenntnisse.md` L1).
- Kanten: `always_edge` (`"Always"`), `skip_response_edge`, `else_edge` (`"Else"`), Gleichung `{left:"{{var}}", operator:"==", right:"true"}`.

Doku: `doku/build/conversation-flow/` (Knotenseiten), `doku/api-references/`.

## Anruf-Ablauf und Server-Anbindung

1. **Inbound-Webhook** vor dem Abheben: Retell fragt unseren Server; Antwort kann ablehnen, dynamische Variablen setzen (z. B. Restaurant, Öffnung, gemerkte Adresse), Agent oder Begrüßung überschreiben. 10 s Zeitlimit, 3 Versuche; danach nimmt der gebundene Agent ab, sonst wird aufgelegt.
2. **Custom Functions** während des Gesprächs: signiert (`X-Retell-Signature`, `v=<ts>,d=<hmac>`, HMAC-SHA256 über Body + Zeitstempel mit dem API-Schlüssel, 5 Minuten Toleranz). Felder mit `const` setzt Retell, nicht das Modell (z. B. `{{user_number}}`, Anruf-ID). Standard-Zeitlimit 120 s — fürs Telefon viel zu lang. Unterbricht der Gast, läuft der Aufruf trotzdem zu Ende → **jede Funktion mit Wirkung idempotent** (Anruf-ID).
3. **Call-Webhooks** nach dem Gespräch (call_ended, call_analyzed) für Dauer, Kosten, Ergebnis. Enthalten das Transkript auch bei strenger Speicherstufe.

Doku: `doku/features/` (Webhooks, Inbound), `doku/build/` (Custom Functions).

### Nachgelesen in Phase 3 (2026-12-02)

- **Inbound-Webhook:** `agent_id` kommt nur mit, wenn an der Nummer ein Agent hängt; `to_number` immer. Der Webhook gehört zur Nummer, im Web-Call läuft er nicht. Ablehnen nur mit `{"reject": true}` (`doku/features/inbound-call-webhook.md`).
- **Custom Function:** Zeitlimit gilt je Versuch; `max_retry` 0–5 wiederholt bei jedem Fehler, auch 4xx/5xx; `response_variables` legen Antwortfelder als Variablen ab, `execution_status_variable` merkt `success`/`failure`; `const` darf `{{variable}}` enthalten; mit „Payload: args only" fehlt das `call`-Objekt (`doku/build/conversation-flow/custom-function.md`).
- **Gesprächsknoten rufen keine Werkzeuge**, nur Subagent- und Funktionsknoten (`conversation-node.md`). Im Funktionsknoten erzeugt das Sprachmodell die Argumente (`function-node.md`).
- **Pre-call-Funktionen** im „Workflow" gibt es, aber nur im Dashboard, nicht per API (`doku/agent/agent-workflow.md`); für Agenten je Restaurant aus dem Code also kein Ersatz für den Webhook.
- **Backup mode** an der Nummer schickt neue Anrufe ohne Agent an eine Ausweichnummer, von Hand im Dashboard (`doku/deploy/inbound-call.md`).
- **Webhook-Schlüssel:** Nur der als „Webhook Key" markierte API-Schlüssel prüft Webhooks (`doku/accounts/manage-api-keys.md`, `doku/features/secure-webhook.md`).

### Nachgelesen in Phase 5 (2026-12-02, Leitplanken)

- **Kontaktgedächtnis:** Neue Agenten haben `enable_read = true` als Vorgabe; beide Schalter ausdrücklich aus setzen (`doku/api-references/create-agent.md` `ContactMemoryConfig`). Retell legt nach jedem Telefonanruf von selbst einen Kontakt je Nummer an (`doku/features/contacts.md`); ob auch bei ZDR, ist offen.
- **Budget und Guthaben:** Bei 100 % Monatsbudget oder Guthaben null stoppen alle Anrufe des Workspace (`budget_reached`, `credit_exhausted`; `doku/accounts/billing.md`).
- **Plätze:** 20 je Workspace; voll → bis etwa 40 s warten, dann `fallback_number` der Nummer, sonst Abbruch. Backup-Modus schickt neue Anrufe sofort dorthin (`doku/deploy/concurrency.md`, `doku/deploy/inbound-call.md`).
- **Inbound-Webhook:** 10 s je Versuch, bis 3 Versuche mit wachsender Pause; nicht einstellbar (`doku/features/inbound-call-webhook.md`). Antwort kann `override_agent_version` setzen.
- **Version an der Nummer:** Ein Tag ohne Zuordnung fällt auf `latest` zurück (`doku/api-references/import-phone-number.md` `AgentVersionReference`).
- **Missbrauchsprüfung:** Retell pausiert Agenten bei Verdacht; „repeated short calls ending in transfers“ gilt als auffälliges Muster; 48 h Antwortfrist (`doku/reliability/agent-paused.md`).
- **Schutzregeln:** ersetzen nur die Antwort durch einen Platzhalter, ~50 ms (`doku/build/guardrails.md`); Wortlaut des Platzhalters steht nicht in der Doku.
- **Webhooks:** tragen immer das volle Transkript, egal welche Speicherstufe (`doku/features/webhook-overview.md` §Privacy). `call_ended` enthält `call_cost` und `disconnection_reason` (`doku/api-references/get-call.md`).
- **Kosten:** Über 4.000 Prompt-Tokens wird die Dauer hochgerechnet; das Transkript zählt mit, lange Anrufe werden je Minute teurer (`doku/accounts/billing-exceptions.md` Rule 2).
- **Warnregeln:** nur im Dashboard, nicht per API (`doku/features/alerting-overview.md`).

## Datenschutz und Speicherung

- Retell AI, Inc., USA (AWS us-west-2); keine EU-Region. DPA mit Standardvertragsklauseln selbst unterzeichenbar. 34 Unterauftragsverarbeiter (u. a. OpenAI, Anthropic, Google, Deepgram, ElevenLabs, Twilio, AWS).
- `data_storage_setting`: `everything` (Standard!) · `everything_except_pii` · `basic_attributes_only` (= Zero Data Retention). `data_storage_retention_days` 1–730. Rohdaten werden etwa 10 Minuten nach der Nachverarbeitung gelöscht — es entsteht also kurz eine Aufnahme. Thema für den Anwalt (§ 201 StGB, DSGVO).
- Kontaktgedächtnis je Rufnummer bei Retell: aus lassen; gemerkte Kunden kennt nur flovu.

## Kosten (Retell-Preisliste 2026-12-01, je Minute, sekundengenau)

Grundlast 0,055 $ · GPT-4.1 0,045 $ · GPT-4.1-mini 0,0128 $ · Stimme 0,015 $ · eigener SIP-Trunk 0 $. Beispiel 0,115 $ ≈ 0,10 €. Prompts über 4.000 Tokens kosten Aufschlag (ganze Speisekarte im Prompt!). Stille wird bezahlt. 20 gleichzeitige Anrufe frei, darüber „Burst“ +0,10 $/Min. Twilio kommt dazu. Retell verkauft nur US- und kanadische Nummern.

## Grenzwerte (Vorschlag aus dem Handbuch, nicht entschieden)

de-DE, Europe/Berlin · Höchstdauer 6 Min · Stille-Ende 20 s · Prüf-Funktionen 3–4 s · Anlegen 8 s, 1 Wiederholung · Zero Data Retention, 1 Tag · Budget-Deckel setzen · Nummer zeigt nur auf veröffentlichte Version, nie auf den Entwurf.

## Testen

- **Simulation** per API (`create-test-case-definition`, `create-batch-test`, `get-batch-test`, `/v2/list-test-runs/{id}`): nur Text, ein Modell spielt den Gast, ein Modell bewertet. Prüft Logik, nicht Dialekt, Lärm oder Latenz. Bewertung schwankt → Quote über mehrere Läufe. Funktionen, die nicht gemockt sind, treffen den echten Server → nur gegen ein Test-Restaurant.
- **Web-Call** im Dashboard: echte Sprache im Browser, kostet Minuten.
- **Testanruf** über die echte Nummer: erst mit Twilio.

Doku: `doku/test/`.

## API-Eigenheiten, die uns schon begegnet sind

- `list-agents` ist veraltet (400); `list-voices` geht.
- `update-conversation-flow` per PATCH ändert den Entwurf (Version 0); veröffentlichen ist ein eigener Schritt.
- In der Simulation ist `call_id` immer `playground` → Idempotenz-Tests brauchen eine eigene Kennung.

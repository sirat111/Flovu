# AP-196 · Anrufmanager KI V2: Retell-Eingang mit Signatur, Zuordnung und Idempotenz

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** 2026-12-02
- **Herkunft:** Auftrag Sirat (2026-12-01: „weiter gehts“ nach V1), Zuschnitt Jarvis
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-01 („Mit den Baupaketen, die du angelegt hast für das Telefonmodul, kannst du auch anfangen“, bestätigt mit „weiter gehts“); Plan freigegeben am 2026-12-01
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 2.9952 — Notwendigkeit: Ohne gesicherten Eingang erreicht kein Anruf die Prüf-Funktionen aus V1
- **Epic:** [AP-192](AP-192-anrufmanager-ki.md)
- **In Arbeit seit:** 2026-12-01 · **Fertig am:** 2026-12-02

## Ziel

> Als Betreiber will ich, dass Retell-Ereignisse und Funktionsaufrufe nur mit gültiger Signatur ankommen, dem richtigen Restaurant zugeordnet werden und nicht doppelt zählen, damit niemand fremde Anrufe einspielen kann.

Danach nimmt der Server Anruf-Ereignisse und Funktionsaufrufe von Retell an. Er prüft die Signatur über den rohen Body, ordnet den Anruf über die Retell-Agent-ID einem Restaurant zu und leitet Funktionsaufrufe an die Prüf-Funktionen aus V1 weiter. Jeder Anruf wird ohne Rufnummer festgehalten, und kein Ereignis wird doppelt verarbeitet. Der Retell-Code liegt hinter dem Adapter `VoiceProvider`.

**Vorführung:** In einem Testlauf schickt Sirat signierte Test-Ereignisse an den Server, ohne echtes Retell-Konto. Ein gültiger Funktionsaufruf bekommt die Antwort aus V1. Eine falsche Signatur wird abgewiesen. Ein Agent von Restaurant B sieht nichts von A. Dasselbe Ereignis zweimal wird nur einmal gezählt.

## Einordnung

- **Berührt:** Regel 6 (Zuordnung vor dem Tenant-Kontext, ohne RLS zu umgehen), Regel 8 (keine Rufnummer in Logs, URLs, `voice_calls`), Regel 10 (`VoiceProvider`), security.md (Signatur über rohen Body, idempotent über Ereignis-ID) · ADR 0067 (Entwurf: Zuordnung über Agent-ID, `caller_phone: string | null`, Twilio nicht im Code) · [OFFEN] Q1, Q93, Kandidaten Q100 (Retell als Unterauftragsverarbeiter) und Q104 (eigene Nummer des Restaurants)
- **Business Brain:** `outputs/fluvo/experiment/Retell-Testanleitung.md` (Web-Call ohne Nummer)
- **Nicht Teil dieses Pakets:** Prompt und Agent-Einrichtung bei Retell (V3), Bestellung anlegen (V4), Übergabe an einen Menschen (V5), KI an/aus (V6), echte Anrufe und Retell-Konto

## Abnahmekriterien

- [x] Ereignisse und Funktionsaufrufe ohne gültige Signatur werden abgewiesen, geprüft über den rohen Body
- [x] Zuordnung Anruf → Restaurant über die Agent-ID, mit Zwei-Tenant-Test; ein unbekannter Agent wird abgewiesen (Ereignis 404, Funktionsaufruf 200 mit Übergabe an einen Menschen)
- [x] Dasselbe Ereignis zweimal wird nur einmal verarbeitet
- [x] Funktionsaufrufe erreichen die Prüf-Funktionen aus V1; die Rufnummer kommt aus dem Anruf, nie aus den Argumenten
- [x] Keine Rufnummer in Logs, URLs, Fehlermeldungen oder `voice_calls` (Test)
- [x] `pnpm check` grün (als `pnpm check:throwaway`, Worktree ohne `.env`)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `voice-integrator` + Skills `fluvo-voice`, `fluvo-multi-tenant` | Schritte; aktuelle Retell-Doku (Signatur, Felder) |
| 2 | `tdd-guide` | Tests zuerst: Signatur, Idempotenz, Zwei-Tenant |
| 3 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `silent-failure-hunter`, `compliance-guard` | Prüfen ohne Vorwissen |
| 4 | `code-erklaerer`, `doc-updater` | Sichern |

## Schritte

Plan von `planner`, Fakten zu Retell von `voice-integrator` aus der Retell-Doku, Stand 2026-12-01.

**Was die Retell-Doku festlegt:**
- Header `X-Retell-Signature: v={ms},d={hex}`; HMAC-SHA256 über die rohen Body-Bytes plus `ts`, Schlüssel ist der API-Key, höchstens 5 Minuten Abweichung.
- Es gibt keine Ereignis-ID; eindeutig ist (`call_id`, `event`).
- Funktionsaufrufe kommen als `{name, args, call}` und sind gleich signiert.
- Ob `from_number` im Funktionsaufruf mitkommt, ist ungeprüft. Darum gilt: erst `call.from_number`, dann die Systemvariable `user_number` im signierten Body, sonst `null` (kein Stammkunde). Nie aus unsignierten Headern oder aus den Argumenten.

1. **`voice_agents`:** Zuordnung Retell-Agent-ID → Restaurant, global eindeutig. Ein enger Lookup läuft vor dem Tenant-Kontext ohne RLS-Umgehung, nach dem Muster der Drucker-Schlüssel. Widerrufen zählt wie unbekannt.
2. **`voice_calls`:** Anruf-ID, Restaurant, Beginn, Ende, Dauer, Ergebnis. Ohne Rufnummer und ohne Transkript. Idempotent über (`call_id`, `event`); eine Anruf-ID eines anderen Restaurants wird abgewiesen.
3. **Retell-Adapter** hinter `VoiceProvider`:
   - Signatur mit `node:crypto` gegen eine Schlüsselliste; die Uhr wird hereingereicht.
   - Zod für die benötigten Felder; Transkript und Metadaten werden verworfen.
   - `callerPhoneOf` ist die eine austauschbare Stelle für Q104: leer, „anonymous“ oder eine ungültige Nummer ergibt `null`.
4. **Ereignis-Eingang** `POST /api/voice/retell/events`:
   - Reihenfolge: Drossel, Signatur (401), Body (400), Agent (404), Schreiben (204).
   - Ein Doppel bekommt 2xx; ein unerwarteter Fehler 5xx, damit Retell es erneut versucht.
   - Ohne Schlüssel in der Umgebung sind die Routen abgeschaltet.
5. **Funktions-Eingang** `POST /api/voice/retell/functions`:
   - Gleiche Reihenfolge, dann `handleCheckCall` aus V1 mit der Nummer aus dem Anruf.
   - Ziel 150 ms; eine harte Frist führt zu „an einen Menschen“.
6. **Betreiber-Befehl** `pnpm voice:register-agent` und Vorführung als Abschnitt in `pnpm demo` plus `demo:voice-retell:throwaway`, mit selbst signierten Test-Ereignissen.

Je Eingang zuerst die Tests: falsche oder fehlende Signatur, abgelaufene Zeit, falscher Body, unbekannter Agent, Zwei-Tenant, doppeltes Ereignis, keine Rufnummer in Log, Antwort oder `voice_calls`. **Nicht Teil:** `syncAgent` und Prompt (V3), Bestellung (V4), Retell-Konto, Twilio, Kosten je Minute.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-01
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 52 Einheits- und 49 DB-Tests an „not implemented“ oder einer gescheiterten Erwartung; Tabellen- und RLS-Tests waren vor der Migration rot
- [x] 3 · Bauen — Tests grün; eine Hook-Sperre als Befund: `.env.example` darf der Agent nicht lesen, der Eintrag `FLOVU_RETELL_API_KEYS=` steht noch aus
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `silent-failure-hunter`, `compliance-guard` (drei Runden ohne Vorwissen); Blocker: keine mehr offen. Gefunden und behoben: Eine Sperre nach falschen Signaturen hätte Retell selbst aussperren können, weil Retell für alle Kunden von denselben Adressen sendet. Ersetzt durch eine Pflicht-Erlaubnisliste `FLOVU_RETELL_SOURCE_IPS`
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (13 364 Einheits-, 5 085 DB-Tests); `pnpm audit --prod`: nur die bekannte mittlere Meldung (`glob` über `@fastify/static`)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-02 (`pnpm demo:voice-retell:throwaway`); Code-Übersicht, AP-192 und die Skills `fluvo-voice` und `fluvo-multi-tenant` nachgezogen

## Braucht von Sirat

- Vorführung am Ende. Entschieden am 2026-12-01: Der Retell-API-Schlüssel darf als Geheimnis nur auf dem Server liegen (Umgebung, nie Repo oder Log, Schlüsselliste für den Wechsel). Der Gesprächstext, den Retell mitschickt, läuft nur durch: Er wird beim Einlesen verworfen, nie gespeichert oder geloggt und kommt auf die Anwaltsliste (Retell als Unterauftragsverarbeiter). Entschieden am 2026-12-02: Die KI liest einem Stammkunden die gespeicherte Adresse weiter vor, obwohl eine gefälschte Anrufernummer sie preisgeben kann. Vor dem ersten echten Anruf klärt das der Anwalt. Grundsatz für die Trennung der Restaurants: Alle Retell-Agenten liegen in fluvos eigenem Retell-Konto, kein Restaurant bekommt einen eigenen Schlüssel, und jede Umgebung hat einen eigenen Workspace.

## Ergebnis

- **Zwei Eingänge** `POST /api/voice/retell/events` und `/functions`. Jede Anfrage durchläuft in dieser Reihenfolge:
  - Pflicht-Erlaubnisliste `FLOVU_RETELL_SOURCE_IPS`: Fremde Quellen bekommen 403, bevor der Body gelesen wird.
  - Drossel.
  - Signatur über den rohen Body mit `node:crypto`, gegen eine Schlüsselliste `FLOVU_RETELL_API_KEYS`.
  - Parse.
  - Zuordnung über die Agent-ID (`voice_agents`, Lookup ohne BYPASSRLS). Ein Widerruf ist endgültig.
- **Anruf-Protokoll** `voice_calls`: ohne Rufnummer und ohne Transkript, idempotent über (`call_id`, `event`). Ein später eintreffender Beginn wird nachgetragen.
- **Funktionsaufrufe** antworten nach gültiger Signatur immer, notfalls mit der Übergabe an einen Menschen; die Frist läuft ab Eingang. Fehler gehen gebündelt an den Meldeweg. Befehl `pnpm voice:register-agent`, Migration 0050.
- **Ohne die beiden Einstellungen bleibt der Eingang aus.** In Produktion sind sie bewusst noch nicht gesetzt; das kommt mit V3.
- **Offen:**
  - Beide Namen fehlen in `.env.example`, weil eine Schutzregel Agenten die Datei sperrt, und in `deploy/server/secrets.example/app.env`.
  - Ein Befehl zum Widerrufen eines Agenten fehlt.
  - Löschfrist und Datenklasse von `voice_calls` (bei Q75 einordnen).
  - Ob `from_number` im Funktionsaufruf mitkommt, zeigt erst ein Testanruf in V3.
  - Retells Absender-Adressen gehören in die Betriebsanleitung.
- **Retrospektive:**
  - Gut lief, dass die Retell-Doku vor dem Bau recherchiert war; Signatur und Ereignisse stimmten auf Anhieb.
  - Gebremst hat meine eigene Vorgabe einer IP-Sperre nach falschen Signaturen. Sie hätte Retell für alle Restaurants aussperren lassen. Zwei unabhängige Prüfer haben das gefunden.
  - Ändern: Bei Schutzregeln gegen Dritte immer fragen, wer sonst noch von derselben Adresse kommt.
  - Lokal grün, in der CI zuerst rot: Die Prüfung der alten Einstellungsnamen liest nur eingecheckte Dateien. Neue Dateien vor dem letzten lokalen Lauf deshalb mit `git add` vormerken.

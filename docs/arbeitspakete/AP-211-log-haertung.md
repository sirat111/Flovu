# AP-211 · Log-Härtung: keine Personendaten in jeder Tiefe, Logger wirft nie

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-08 · **Zuletzt geändert:** 2026-12-09
- **Herkunft:** Sirat 2026-12-08 „Eigenes Paket“ (Funde der Prüfung von AP-210 V4.2)
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-09
- **Phase:** Sichern (Commit und PR warten auf Sirats Ansage)
- **Rang:** 2.99559 — Notwendigkeit: vor AP-210 V4.3, dort kommen Name und Adresse von der KI
- **Epic:** — (Voraussetzung für AP-192 V4.3)
- **In Arbeit seit:** 2026-12-09 · **Fertig am:** 2026-12-09

## Ziel

> Als Inhaber will ich, dass keine Rufnummer, kein Name, keine Adresse und kein Bestell-Entwurf je im Log landet und das Log nie selbst einen Fehler auslöst, damit Regel 8 auch bei unvorhergesehenen Logaufrufen hält.

Heute schwärzt der API-Logger bekannte Felder nur bis zur zweiten Ebene. Die Prüfung von AP-210 V4.2 zeigte, dass sich das mit tieferen redact-Pfaden nicht sicher lösen lässt: Wildcards auf jeder Ebene lassen den Logger bei Buffer, URL, Response oder Socket werfen, und Zyklen blähen sich auf. Ziel ist eine Bereinigung jedes Logobjekts vor dem Schreiben.

**Vorführung:** Test- und Probelauf zeigt Logzeilen mit tief verschachtelten Personendaten, Fehlerobjekten, Buffer, URL und Zyklen: nichts im Klartext, keine Zeile fehlt, kein Absturz.

## Einordnung

- **Berührt:** Regel 8 · `.claude/rules/security.md` · ADR 0060 (Meldeweg); `apps/api/src/logger.ts`, ggf. Hook-Muster `pii` in `.claude/hooks/post-edit-checks.mjs`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Logger anderer Prozesse (`apps/backup`, Wächter) — prüfen, ob sie denselben Bedarf haben, dann Folge-Paket

## Abnahmekriterien

Gegen das installierte pino/Fastify geprüft, je mit Test (rot zuerst):

- [x] Bekannte Felder (Rufnummer, Name, Adresse, Notiz, `draft`, `transcript`, `from_number` …) werden in **jeder** Tiefe geschwärzt, auch in Listen, z. B. `{ customers: [{ contact_phone }] }`, `{ body: { call: { from_number } } }`
- [x] Unterhalb einer festen Tiefe (Vorschlag 5) steht nur ein Platzhalter, auch eine Rufnummer in Ebene 7, auch in Bindungen eines Kind-Loggers und in `%o`/`%j`
- [x] Der Logger wirft nie: Buffer, Uint8Array, URL, Response, AbortSignal, Socket, IncomingMessage, ServerResponse, werfende Getter, Map/Set in Logobjekt und Bindung ergeben eine Zeile mit Platzhalter (z. B. `[Buffer]`, `[binary n]`)
- [x] Zyklen und Mehrfach-Rückverweise (k = 30) bleiben klein und schnell (Grenze für Zeit und Zeilenlänge im Test); 5000 Ebenen werfen nicht
- [x] Dasselbe Objekt an zwei Stellen wird an beiden geschwärzt; das Objekt des Aufrufers bleibt unverändert
- [x] Fehlerobjekte in jeder Tiefe und unter jedem Schlüssel laufen durch `serializeError` (Typ, Code, keine Meldung, kein pg-`detail`)
- [x] `log.error(err)` und `log.error({ err })` ohne Meldung schreiben einen festen Meldungstext, nie `err.message` (auch die Fastify-eigenen Stellen)
- [x] `toJSON` (außer `Date`) hebelt die Schwärzung nicht aus
- [x] Fastify-Felder (`reqId`, `req.method`, `req.route`, `res.statusCode`, `responseTime`) bleiben erhalten
- [x] Kosten: typische Logzeile unter 1 ms (gemessen ~0,1–0,25 ms; Test prüft großzügig 5 ms im Mittel); Breitenlimit für große Listen

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `fluvo-compliance` | Entwurf: Bereinigung in `hooks.logMethod` bzw. eigener Serializer, Bindungen |
| 2 | `tdd-guide` | Tests zuerst, Testfälle aus den Funden der Prüfung V4.2 |
| 3 | `security-reviewer`, `compliance-guard`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

Plan des `planner` (2026-12-09), gegen pino 10.3.1 / Fastify 5.12.8 geprüft. Ansatz: eine reine Funktion `sanitizeLogValue` macht aus jedem Logobjekt, Formatparameter und jeder Kind-Bindung eine reine Datenkopie (nur `Object.keys`, keine Getter, kein `toJSON`, try/catch, Vorfahren-Menge, Grenzen). Eingehängt in `hooks.logMethod` (erfasst auch Fastify-intern) und in eine Hülle um `child`/`setBindings` (Bindungen laufen sonst am Hook vorbei). `err`/`req`/`res` oben bleiben für die eigenen, gegen Würfe gehärteten Serializer; redact-Pfade bleiben als Rückfall. Verworfen: tiefere redact-Wildcards (Wurf, Aufblähen), `formatters.log` (zu spät, erreicht Bindungen nicht).

1. Testkatalog, alle rot: Logger wirft nie (T1), Feldnamen in jeder Tiefe und Schreibweise mit Gegenprobe (T2), Fehler und Meldungstext auch Fastify-intern (T3), Kind-Bindungen (T4)
2. Bereinigung und Hook: Logger wirft nie, Zeilen bleiben klein (T1 grün)
3. Feldnamen in jeder Tiefe, eine gemeinsame Feldliste (T2 grün)
4. Fehler in jeder Tiefe durch `serializeError`, fester Meldungstext statt `err.message` (T3 grün)
5. Hülle um `child`/`setBindings` (T4 grün)
6. Hook-Muster `pii`: mehrzeilige Logaufrufe, camelCase, fehlende Felder, `err.message` als Meldung
7. Doku (Skill fluvo-compliance, Code-Übersicht), Vorführung, `pnpm check`

Entscheidungen (Empfehlung): E1 Hülle um `child` statt direkter pino-Abhängigkeit · E2 Tiefe 5 · E3 50 Einträge, 500 Zeichen, ~8 KB/200 Knoten je Aufruf · E4 Platzhalter `[redacted]`, `[truncated]`, `[circular]`, `[binary n]`, `[Typname]` · E5 Schreibweise vereinheitlichen, Endungsregel nur für phone/address/email/draft/transcript/token · E6 fester Meldungstext statt `err.message` · E7 Feldliste ergänzen (Namensvarianten, PLZ, `headers`, `body`, `payload`, `args`, `url`, `detail`, `hint`, `message`, Retell-Felder nach Bestätigung durch `voice-integrator`) · E8 fremde Klassen nur als Typname · E9 Hook-Muster in diesem Paket · E10 Freitext im Meldungstext bleibt Sorgfalt plus Hook-Muster. Zwei PRs: A = Schritte 1 (T1, T2), 2, 3; B = Rest.

Retell-Felder zu E7, bestätigt durch `voice-integrator` (2026-12-09, Retell-Doku-Spiegel und Live-Doku): `call_summary`, `call_analysis`, `custom_analysis_data`, `transcript_with_tool_calls` und alle `pre_session_`/`post_session_`-Fassungen, `retell_llm_dynamic_variables`, `collected_dynamic_variables`, `metadata`, `custom_sip_headers` (Diversion/P-Asserted-Identity tragen Rufnummern), `transfer_destination`, `recording_url`, `recording_multi_channel_url`, `public_log_url`, `access_token`, `say` (liest die gespeicherte Adresse vor), `agent_number`, `contact_memory`; Präfix `scrubbed_` wird wie der Name ohne Präfix behandelt. Nie auf die Liste: `event`, `result`, `number`, `content`, `call_id`, `agent_id`, Zeiten, `latency`, `call_cost`, `tool`, `outcome`. Der rohe Webhook-Body wird nie geloggt (Feldregeln sehen keinen Text).

Nicht Teil, nur festgehalten: `apps/web-staff` gibt in `pwa/register.ts` und `pwa/browser-app-update.ts` ganze Fehlerobjekte in die Browser-Konsole (Folge-Kandidat); `tools/onboard-sheet` ungeprüft.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-09 („Ja, alle Empfehlungen“, E1–E10)
- [x] 2 · Testen zuerst — vier Testdateien (Logger wirft nie, Felder in jeder Tiefe, Fehler und Meldungstext, Kind-Bindungen), 244 Tests, 230 rot aus dem richtigen Grund (Leck, Wurf, Größe), 14 Absicherungen grün; Test zur URL in der Fastify-Warnung gestrichen (E10)
- [x] 3 · Bauen — Schritte 2–6: Logger- und Hook-Tests grün, `pnpm check:throwaway` Exit 0 (15 326 Unit-, 5 952 DB-Tests); neu `log-sanitize.ts`, `hardenLogger`, harte Zeilengrenze über `hooks.streamWrite`, Hook-Muster `pii` erweitert; `path` bewusst nicht auf der Liste (Zod-Feldpfade, keine Werte)
- [x] 4 · Prüfen — drei Runden (Sicherheit, Code, verschluckte Fehler, Datenschutz); letzte Runde ohne Blocker; behoben u. a. Zeilen über 16 KB, Bindungs-Schlüssel, reservierte Schlüssel, Meldungen in jeder Tiefe, `reqId` auf Fastify-Fehlerwegen, Gleichlauf Hook/Feldliste, Präfix-Varianten (`customer_street`, `staff_name`), Rufnummer mit Trennzeichen im `code`
- [x] 5 · Verifizieren — `pnpm check:throwaway` Exit 0 (15 620 Unit-, 5 952 DB-Tests), 1 045 Logger- und Hook-Tests grün, `pnpm demo:voice-order:throwaway` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-09 (fünf Fälle am echten Logger: tiefe Personendaten, Fehler mit Rufnummer, 1-Mio.-Zeichen-Text und Buffer, Kind-Logger mit gefälschtem Schlüssel, werfender Getter); Skill `fluvo-compliance`, ADR 0060 (Nachtrag), Code-Übersicht nachgezogen

## Braucht von Sirat

- Code-Ansage: erteilt 2026-12-09. Planfreigabe: 2026-12-09, alle Empfehlungen E1–E10
- **Abweichung von E5 bestätigt** (Sirat 2026-12-09, mit der Vorführung): Statt sechs Endungen gilt eine breite Endungsliste (u. a. `url`, `message`, `detail`, `hint`, `query`, `session`, `link`, `secret`, `password`, `cookie`, `note`, `by_name`); Folge: auch `webhook_url`, `status_message`, `retry_hint` stehen als `[redacted]` im Log
- Restrisiken: `caller_ip` u. ä. mit unbekanntem Präfix schwärzt nur der Hook-Hinweis, nicht der Logger (`ip`, `floor` nur als genaue Namen); zwei Tests mit großzügiger Zeitgrenze (2 s gegen Aufblähen, 5 ms je Zeile im Mittel)

## Ergebnis

API-Logger bereinigt jeden Wert vor dem Schreiben (`apps/api/src/log-sanitize.ts`): Personenfelder in jeder Tiefe, Schreibweise und mit Präfix geschwärzt, Grenzen für Tiefe, Breite und Länge, Fehler nur mit Typ und Code, Kind-Logger abgesichert, harte Zeilengrenze 16 KB, Logger wirft nie. Hook-Muster `pii` erweitert, Namensliste in `.claude/hooks/lib/pii-names.mjs` im Gleichlauf-Test mit der Feldliste.

Offene Reste:
- Rechtsfrage für Sirat bzw. Anwalt (Hauptsitzung trägt sie ein): Darf `call_id` des Anbieters ins Serverprotokoll? Datenwörterbuch sagt „nie in Logs“, der Code loggt sie.
- Folge-Kandidaten: `apps/web-staff` gibt ganze Fehlerobjekte in die Browser-Konsole; Logger von `apps/backup`, Wächter und `tools/onboard-sheet` ungeprüft.
- Commit und PR auf Sirats Ansage; Zweig baut auf PR #304 auf.

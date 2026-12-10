# AP-211 · Log-Härtung: keine Personendaten in jeder Tiefe, Logger wirft nie

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-08 · **Zuletzt geändert:** 2026-12-08
- **Herkunft:** Sirat 2026-12-08 „Eigenes Paket“ (Funde der Prüfung von AP-210 V4.2)
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.99559 — Notwendigkeit: vor AP-210 V4.3, dort kommen Name und Adresse von der KI
- **Epic:** — (Voraussetzung für AP-192 V4.3)
- **In Arbeit seit:** — · **Fertig am:** —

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

- [ ] Bekannte Felder (Rufnummer, Name, Adresse, Notiz, `draft`, `transcript`, `from_number` …) werden in **jeder** Tiefe geschwärzt, auch in Listen, z. B. `{ customers: [{ contact_phone }] }`, `{ body: { call: { from_number } } }`
- [ ] Unterhalb einer festen Tiefe (Vorschlag 5) steht nur ein Platzhalter, auch eine Rufnummer in Ebene 7, auch in Bindungen eines Kind-Loggers und in `%o`/`%j`
- [ ] Der Logger wirft nie: Buffer, Uint8Array, URL, Response, AbortSignal, Socket, IncomingMessage, ServerResponse, werfende Getter, Map/Set in Logobjekt und Bindung ergeben eine Zeile mit Platzhalter (z. B. `[Buffer]`, `[binary n]`)
- [ ] Zyklen und Mehrfach-Rückverweise (k = 30) bleiben klein und schnell (Grenze für Zeit und Zeilenlänge im Test); 5000 Ebenen werfen nicht
- [ ] Dasselbe Objekt an zwei Stellen wird an beiden geschwärzt; das Objekt des Aufrufers bleibt unverändert
- [ ] Fehlerobjekte in jeder Tiefe und unter jedem Schlüssel laufen durch `serializeError` (Typ, Code, keine Meldung, kein pg-`detail`)
- [ ] `log.error(err)` und `log.error({ err })` ohne Meldung schreiben einen festen Meldungstext, nie `err.message` (auch die Fastify-eigenen Stellen)
- [ ] `toJSON` (außer `Date`) hebelt die Schwärzung nicht aus
- [ ] Fastify-Felder (`reqId`, `req.method`, `req.route`, `res.statusCode`, `responseTime`) bleiben erhalten
- [ ] Kosten: typische Logzeile unter 1 ms; Breitenlimit für große Listen

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `fluvo-compliance` | Entwurf: Bereinigung in `hooks.logMethod` bzw. eigener Serializer, Bindungen |
| 2 | `tdd-guide` | Tests zuerst, Testfälle aus den Funden der Prüfung V4.2 |
| 3 | `security-reviewer`, `compliance-guard`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

1. Plan mit Sirats Freigabe (Ort der Bereinigung, Platzhalter, Tiefe, Feldliste, Schlüssel-Vereinheitlichung wie `contactPhone`)
2. Tests zuerst aus den Abnahmekriterien
3. Bauen, prüfen, `pnpm check`, Vorführung

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage und Planfreigabe (2026-12-08 als eigenes Paket beschlossen)

## Ergebnis

—

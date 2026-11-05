# AP-076 · Kaputte Datenbank-Verbindungen nach Zeitlimit verwerfen

- **Status:** freigegeben (gebaut und verifiziert; Vorführung gesammelt nach der Kette)
- **Angelegt:** 2026-10-29 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Vorschlag Jarvis (Prüfbefund `security-reviewer` zu AP-070 Teil E-b1)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** Sichern
- **Rang:** 3.5 — Risiko: hängt eine Datenbank-Verbindung halb offen (Netz, Failover), gehen nach und nach alle Verbindungen des Pools verloren und jeder Weg scheitert bis zum Neustart; vor dem ersten Internet-Deployment nötig
- **Epic:** —
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass eine kaputte Datenbank-Verbindung nach einem Zeitlimit aus dem Pool fliegt, damit ein kurzer Netzwackler nicht bis zum Neustart alle Bestellungen blockiert.

Heute gibt `withTenant` (und der Auth-Weg) die Verbindung nach einem Fehler unverändert an den Pool zurück; scheitert schon `begin`, wird sie gar nicht zurückgegeben. Danach soll jede Verbindung, deren Befehl am Client-Zeitlimit scheiterte, verworfen werden — auch wenn `begin` scheitert.

**Vorführung:** Testlauf, der eine Transaktion ins Zeitlimit laufen lässt und zeigt, dass der Pool danach wieder voll arbeitsfähig ist.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Mandantentrennung: `withTenant` mit `SET LOCAL` bleibt unverändert), Regel 7 (Event-Log) nur mittelbar · [STACK] drizzle + node-postgres · [OFFEN] —
- **Business Brain:** —
- **Herkunft des Befunds:** drizzle `node-postgres/session.js` (`begin` vor `try`, `release()` ohne Fehler), pg `client.js` (Zeitlimit beantwortet nur den Aufrufer); Pool-Optionen seit AP-070 E-b1: `connectionTimeoutMillis` 5 s, `query_timeout` = `statement_timeout` + 5 s, `keepAlive`.
- **Mitnehmen:** Fehler ruhender Pool-Verbindungen landen heute als JSON-Zeile auf stderr (`createPool` in `packages/db/src/pool.ts`), nicht im Fastify-Log der API — Logziel bis `getDb`/`createPool` durchreichen.
- **Nicht Teil dieses Pakets:** Reverse-Proxy und `trustProxy` (ADR 0035, Liste vor dem Internet-Deployment); Idempotenz bei unklarem COMMIT (prüfen, ob `createOrder` und Übergänge abgedeckt sind — eigene Frage, falls Lücke).

## Abnahmekriterien

- [x] `withTenant` und der Auth-Weg holen die Verbindung selbst und geben sie bei jedem Fehler mit Fehler zurück (Verbindung wird verworfen), bei Erfolg normal.
- [x] DB-Test: Befehl in einer Transaktion läuft ins Client-Zeitlimit → Verbindung verworfen, nächste Transaktion läuft auf frischer Verbindung, Pool-Zähler stimmen.
- [x] DB-Test: `begin` scheitert → Verbindung verworfen, nicht verloren.
- [x] Zwei-Tenant-Tests und RLS-Tests bleiben grün; `SET LOCAL` unverändert.
- [x] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skill `fluvo-multi-tenant` | Schritte, Risiko an `withTenant` |
| 2 | `tdd-guide` | Zeitlimit- und `begin`-Fehler als DB-Tests zuerst |
| 3 | `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` | Pool, Transaktionen, Mandantentrennung |

## Arbeitszyklus

- [x] 1 · Planen — Plan im Befund dieses Pakets; Sirat 2026-11-05: Kette ohne weitere Freigabe
- [x] 2 · Testen zuerst — rot: Zeitlimit (Verbindung lag wieder im Pool), `begin` (Verbindung verloren), Fehler im Rückruf, Abriss mitten in der Transaktion (Server-Absturz), Puffer, Logziel, Exporte. Rollback, Erfolgsweg und Zuhörer-Aufräumen waren schon grün; nur der Zuhörer ist per Gegenprobe belegt
- [x] 3 · Bauen — `runInTransaction` holt die Verbindung selbst und verwirft sie bei jedem Fehler; Tests grün
- [x] 4 · Prüfen — `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `code-reviewer` ohne Vorwissen; Blocker: keine. Der Muss-Hinweis zum Zuhörer ist am Quelltext von pg-pool widerlegt (`_release` hängt seinen Zuhörer vor dem Entfernen an)
- [x] 5 · Verifizieren — `pnpm check` grün (5249 Unit/Web, 1854 DB), `pnpm demo` grün, `pnpm audit --prod` ohne Funde, `security-reviewer` ohne Blocker und Muss; Zwei-Tenant-Fall auf wiederverwendeter Verbindung; Abdeckung 56 % nur Unit-Projekt, kein Maß
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Vorführung gesammelt nach der Kette (Testlauf).

## Ergebnis

Stand 2026-11-05: gebaut und verifiziert. Zusätzlich gefunden und behoben: Riss eine ausgeliehene Verbindung ab, beendete das den ganzen Server. Neues Log-Ereignis `db_pool_checked_out_error`, nur Name und Code.

**Offen:**

- Bei hängender Verbindung wartet der Aufrufer auf den Befehl und auf das `rollback`, abgeleitet rund 40 s, nicht gemessen. Kürzer ginge nur mit Eingriff in die Transaktionsführung, eigenes kleines Paket.
- Scheitert auch das `rollback`, sieht der Aufrufer dessen Fehler statt des ursprünglichen, wie vorher.
- Jeder geworfene Fehler verwirft die Verbindung, auch bei gesunder Leitung. Erwartbare Fälle werden nicht geworfen, also selten; nur eine Stichprobe der `throw`-Stellen gelesen.
- Neue optionale Variable `FLUVO_QUERY_TIMEOUT_BUFFER_MS`; in `.env.example` nicht eingetragen, der Zugriff auf die Datei war gesperrt.
- `setDatabaseErrorLog` ist prozessweit und wird bei `app.close()` nicht zurückgesetzt; in Produktion gibt es eine App.
- Dass gehäufte Pool-Fehler auffallen, hängt an der Fehler-Sichtbarkeit ([AP-089](AP-089-fehler-sichtbarkeit.md)).

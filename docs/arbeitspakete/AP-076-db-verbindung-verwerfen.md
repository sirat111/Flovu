# AP-076 · Kaputte Datenbank-Verbindungen nach Zeitlimit verwerfen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-29 · **Zuletzt geändert:** 2026-10-29
- **Herkunft:** Vorschlag Jarvis (Prüfbefund `security-reviewer` zu AP-070 Teil E-b1)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** —
- **Rang:** 3.5 — Risiko: hängt eine Datenbank-Verbindung halb offen (Netz, Failover), gehen nach und nach alle Verbindungen des Pools verloren und jeder Weg scheitert bis zum Neustart; vor dem ersten Internet-Deployment nötig
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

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

- [ ] `withTenant` und der Auth-Weg holen die Verbindung selbst und geben sie bei jedem Fehler mit Fehler zurück (Verbindung wird verworfen), bei Erfolg normal.
- [ ] DB-Test: Befehl in einer Transaktion läuft ins Client-Zeitlimit → Verbindung verworfen, nächste Transaktion läuft auf frischer Verbindung, Pool-Zähler stimmen.
- [ ] DB-Test: `begin` scheitert → Verbindung verworfen, nicht verloren.
- [ ] Zwei-Tenant-Tests und RLS-Tests bleiben grün; `SET LOCAL` unverändert.
- [ ] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skill `fluvo-multi-tenant` | Schritte, Risiko an `withTenant` |
| 2 | `tdd-guide` | Zeitlimit- und `begin`-Fehler als DB-Tests zuerst |
| 3 | `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` | Pool, Transaktionen, Mandantentrennung |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Ansage, dass Code entstehen darf (2026-10-29 vorgeschlagen).

## Ergebnis

—

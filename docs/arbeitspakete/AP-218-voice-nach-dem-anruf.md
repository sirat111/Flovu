# AP-218 · Anrufmanager KI V11: nach dem Anruf aufräumen und täglich nachkontrollieren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-11 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Scheibe V11 aus Epic AP-192; Inhalt aus der Studio-Übergabe (`retell-ai/flow/bestellung/uebergabe.md`, freigegeben 2026-12-04), Kern-Punkte K14, K29, K30, K33, K34 aus `retell-ai/flow/bestellung/funktionen.md` §6
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-11 („mach weiter mit den anderen Paketen soweit wie möglich mit mehreren Sitzungen und Agenten, die parallel laufen“)
- **Phase:** Sichern
- **Rang:** 2.9959 — Notwendigkeit: Pflicht vor echten Anrufen; ohne Nachkontrolle fallen fehlende Minuten und Abweichungen bei Retell niemandem auf
- **Epic:** [AP-192](AP-192-anrufmanager-ki.md)
- **In Arbeit seit:** 2026-12-11 · **Fertig am:** 2026-12-14

## Ziel

> Als Betreiber will ich nach jedem Anruf aufräumen und täglich nachkontrollieren, damit keine Daten liegen bleiben und Abweichungen bei Retell auffallen.

Danach ist jedes Anruf-Ende auf eine feste Feldliste beschränkt, ein täglicher Lauf gleicht die Anrufliste von Retell gegen `voice_calls` ab und trägt fehlende Dauern nach, ein zweiter prüft die veröffentlichte Einrichtung jedes Agenten gegen den Soll-Stand, und Abweichungen gehen als feste Fehlerarten an den Meldeweg (ADR 0060).

**Vorführung:** siehe Ergebnis (Vorschlag), Abschnitt in `pnpm demo`.

## Einordnung

- **Berührt:** Regel 6 (Läufe je Restaurant unter `withTenant`), Regel 8 (kein Transkript, keine Variablen, keine Nummer im Speicher oder Log), Regel 10 (Anrufliste und Einrichtung nur über den Adapter) · [STACK] Retell · [FEST 21] (jede Minute einem Restaurant zugeordnet) · ADR 0060 (Nachtrag Fehlerarten), ADR 0068 (Abgleich), ADR 0070 (Angebote beim Anruf-Ende) · [OFFEN] Q9 (Kosten)
- **Business Brain:** keine Geschäftszahl nötig; Kosten-Schwellen bleiben bei Sirat
- **Nicht Teil dieses Pakets:** Fehlerarten, deren Auslöser erst spätere Scheiben bauen — K28 und `voice.webhook_fallback` (V3c-a/V3c-b, Webhook vor dem Abheben), `voice.transfer_failed` (Durchstellen, V5/V3c), `voice.ticket_failed` (Rückruf-Zettel, V5), `voice.number_blocked` (Sperrliste, V10); Drift der Telefonnummer (K36, die Nummer ist noch nicht eingerichtet); Einrichtung bei Retell (K35–K37)

## Abnahmekriterien

- [x] K14: Anruf-Ende verwirft die Angebote und setzt das Ergebnis — geprüft (Bestand aus V4.3/V4.4; `escalated` setzt erst V5)
- [x] K33: feste, mit Zod geprüfte Feldliste plus Endgrund als fester Code; Tests mit vollem Retell-Body und Markern in Tabelle, Log, Antwort und Meldungen — geprüft
- [x] K29: Takt `voice_call_audit` gleicht die Anrufliste gegen `voice_calls` ab und trägt fehlende Enden und Anrufe nach; Idempotenz- und Zwei-Tenant-Tests — geprüft
- [x] K30: Takt `voice_drift` liest die veröffentlichte Version täglich zurück und meldet Abweichungen, repariert nie — geprüft
- [x] K34: Fehlerarten mit heutigem Auslöser gebaut und in ADR 0060 nachgetragen — geprüft; Tagessummen als eigenes Paket AP-225 (Sirat 2026-12-14)
- [x] Kein Aufruf bei Retell in Tests, nur über die Ersätze in `testing/` — geprüft
- [x] `pnpm check:throwaway` grün — geprüft am 2026-12-12 mit Migration 0062, nach dem Einmischen von AP-217 (Migration 0061) und AP-219

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skills `fluvo-voice`, `fluvo-multi-tenant`, `fluvo-compliance` | Plan und Teilscheiben |
| 2 | `tdd-guide` | Tests zuerst, auch Zwei-Tenant und Idempotenz der Läufe |
| 3 | Jarvis | Umsetzung |
| 4 | `code-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter`, bei Migration `database-reviewer` | unabhängige Prüfung ohne Vorwissen |

## Schritte

Plan von `planner` (2026-12-11). K14 steht seit V4.3/V4.4 (`call-log.ts`, `server.voice_quote_lost`); offen bleibt nur `escalated`, das erst der Rückruf-Zettel (V5) setzt.

1. **S1 · Feldliste und Endgrund (K33, K34):** `call_ended` liest zusätzlich nur `disconnection_reason` als festen Code; Höchstdauer und Fehler beim Anbieter gehen als `server.voice_max_duration` und `server.voice_provider_error` an den Meldeweg. Test mit vollem Retell-Body: nichts Fremdes in Tabelle, Log, Antwort oder Meldung.
2. **S2 · Meldeart je Takt:** `TIMER_REPORT_KINDS` nach Takt statt nach Modul.
3. **S3 · Anrufliste hinter dem Adapter:** `listCalls` für die eigenen Agenten (`/v3/list-calls`, nur lesend), Ersatz unter `testing/`.
4. **S4 · Abgleich der Anrufe (K29), Migration 0062:** Takt `voice_call_audit` je Restaurant; fehlendes Ende oder fehlender Anruf wird nachgetragen, `server.voice_metering_gap`.
5. **S5 · Drift-Abgleich (K30), ebenfalls in Migration 0062:** täglich die veröffentlichte Version zurücklesen; Abweichung oder fremd veröffentlichte Version → `server.voice_config_drift`. Nur melden, nicht reparieren.
6. **S6 · Nachtrag ADR 0060, Abschnitt in `pnpm demo`, Code-Übersicht.**

`voice.create_failed` ist durch `server.voice_order_unavailable` und `server.voice_quote_lost` schon abgedeckt. Anbieternamen stehen in keiner Fehlerart (`provider_error` statt `retell_error`).

## Arbeitszyklus

**Abkürzung (festgehalten):** Planfreigabe pauschal durch Sirats Ansage vom 2026-12-11; der Inhalt stammt aus der von Sirat freigegebenen Studio-Übergabe. Fragen, die nur Sirat entscheiden kann, werden nicht gebaut, sondern unten gemeldet.

- [x] 1 · Planen — Plan von `planner`, **Sirat hat freigegeben** am 2026-12-11 (pauschal, siehe oben)
- [x] 2 · Testen zuerst — je Schritt zuerst rot (fehlendes `end_reason`, fehlende Takte, Tabelle und Adapter)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter`, `database-reviewer` ohne Vorwissen; ein Blocker (still entstehende Prüflücke) und die „sollte“-Funde in zwei Runden behoben, Nachprüfung ohne Blocker
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-12 mit Migration 0062 (17 007 Einheits-, 6 749 DB-Tests); drizzle-kit findet keine Schema-Abweichung
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-14 (Konsolen-Vorführung auf `main`, ohne echtes Gespräch und ohne Tablet)

## Braucht von Sirat

Angefragt 2026-12-11; die betroffenen Teile sind nicht gebaut:

1. **Tagessummen — was und wohin?** Empfehlung: eine Logzeile je Restaurant und Tag (Anrufe, Minuten, Ergebnisse), Tagesgrenze in der Zeitzone des Restaurants, noch keine Nachricht an den Wächter. **Entschieden wie empfohlen (Sirat 2026-12-14)**, später zusätzlich im Betreiber-Bereich; eigenes Paket [AP-225](AP-225-voice-tagessummen.md).
2. **Schwelle für `cost_over_threshold`:** Im Repo gibt es keinen Wert für einen normalen Anruf, Kosten werden nicht gespeichert. **Regel entschieden (Sirat 2026-12-04, Studio E30, LF2):** Meldung, wenn ein Anruf mehr als das Dreifache eines normalen Bestellanrufs kostet. **Wartet auf** die Messung eines normalen Anrufs (Q9, Web-Calls aus AP-210 V4.5b); daraus wird eine feste Zahl in Cent als Einstellung.
3. **Drift selbst reparieren?** Empfehlung: nur melden; repariert wird mit dem vorhandenen Befehl. Gebaut ist nur das Melden. **Entschieden: nur melden (Sirat 2026-12-14).**
4. **Anwalt (Befund `compliance-guard`):** Der Abruf der Anrufliste bei Retell überträgt die Antwort des Anbieters samt Rufnummern bis zu viermal täglich an flovu; gespeichert und geloggt werden nur Kennungen, Zeiten und Dauer. Deckt der AVV mit Retell und das Verarbeitungsverzeichnis diesen Zweck (Abrechnung der Minuten)? Kein neuer Unterauftragsverarbeiter. **Wartet auf** den Anwalt (Q119).
5. **Schlüssel:** Reicht das Recht des Verwaltungs-Schlüssels für `/v3/list-calls`? Im Retell-Test-Workspace zu prüfen, bevor der Takt live läuft.

## Ergebnis

Stand 2026-12-12: PR 317 offen, nicht gemergt.

- **Anruf-Ende:** liest nur feste Felder plus `disconnection_reason` als festen Code (`end-reason.ts`); Höchstdauer und Fehler beim Anbieter (auch Kontogrenzen) gehen als `server.voice_max_duration` und `server.voice_provider_error` an den Meldeweg, je Anruf einmal.
- **Anrufliste:** `VoiceCallHistory` hinter dem Adapter (`/v3/list-calls`, nur lesend, nur die eigenen Agenten, Seiten zu 100, unlesbare Einträge einzeln übersprungen), ein gemeinsamer Client und Begrenzer mit der Verwaltung.
- **Takt `voice_call_audit`:** alle 6 h je Restaurant; trägt fehlende Enden und Anrufe nach, meldet `end_missing`, `call_missing`, `end_unknown`, `quote_lost`, `foreign_call`, `entry_invalid`, `book_failed`, `window_gap`, `audit_stale`, `no_progress` als `server.voice_metering_gap` — jeder Code höchstens einmal je Lauf.
- **Takt `voice_drift`:** täglich je Restaurant; meldet `verify_mismatch`, `foreign_publish`, `not_found`, `publish_pending_stale`, `drift_overdue` als `server.voice_config_drift`; repariert nie.
- **Migration 0062** (eine statt 0062 und 0064, weil das Journal keine Lücke erlaubt): Tabelle `voice_call_audits` (RLS, Rundblick-Policy), drei Zeitspalten an `voice_agent_syncs`, Teilindex für offene Anrufe.
- **Meldeart je Takt** statt je Modul (`apps/api/src/app.ts`); Kern-Logzeilen der Takte haben ein Feld `count`.
- **ADR 0060** nachgetragen; Vorführung `pnpm demo:voice-after-call:throwaway` (auch als Schritt in `pnpm demo`).

**Offen (kein Blocker, aus der letzten Prüfung):** `checked_until` kann bei gekürzter Liste mit mehr als 2000 Anrufen in einer Stunde zurückrücken; Dauerfehler wie `unauthorized` melden je Restaurant alle 15 min statt abgestuft; Takt-Namen in der Vorführung doppelt gehalten. Unbekannter Endgrund ohne `error_` steht nur als Warnzeile im Log. Fehlt der Verwaltungs-Schlüssel, laufen beide Takte nicht (nur Startwarnung).

**Rest für spätere Scheiben:** K28 und `webhook_fallback` (V3c), `transfer_failed` und `ticket_failed` (V5/V3c), `number_blocked` (V10), Drift der Telefonnummer (K36).

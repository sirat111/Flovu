# AP-024 · Scheibe 8: Abschluss je Mitarbeiter und Tagesabschluss

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-12
- **Herkunft:** Vorschlag Jarvis (Lücke aus Kreuzverhör FA-15/FA-16, Runden 62–63)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-08
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 4.8 — Notwendigkeit: Tresen-Geld und Tagesabschluss sind im Piloten Alltag; AP-022 liest `business_day_closings` nur
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-08 · **Fertig am:** 2026-10-12

## Ziel

> Als Inhaber will ich, dass jeder Mitarbeiter am Schichtende sein Bargeld und seine Gutscheine sauber abgibt und ich am Ende des Geschäftstags den Tag bewusst schließe, damit Geld, Schwund und Storno je Person nachvollziehbar sind und der Tag danach feststeht.

Größe: 4 Tage. Abhängig von: AP-019, AP-022.

**Vorführung:** Ein Demo-Skript zeigt zwei Mitarbeiter-Abschlüsse (Bargeld, Gutschein-Zeile, Anzahl Storno/ohne Bezahlung), einen Tagesabschluss, der wegen einer offenen fälligen Bestellung abgelehnt wird, danach gelingt, und einen Storno-Versuch nach dem Tagesabschluss, der abgelehnt wird.

## Einordnung

- **Berührt:** [FEST] Event-Log append-only, Kassendaten nur anfügen · K3 (Runden 55/56/63), K5 (`cash_settlements`, `staff_shifts`, `business_day_closings`, `orders.collected_*`, `collected_late`) · [OFFEN] Q2 (fiskalische Behandlung, Steuerberaterin)
- **Business Brain:** —
- **Grundlage:** FA-15, FA-16 (abgenommen), FA-19 (Schicht)
- **Nicht Teil dieses Pakets:** TSE/DSFinV-K (Q2), Oberfläche, Fahrer-Kassensturz

## Abnahmekriterien

- [x] Abschluss je Mitarbeiter: Soll = Summe bar kassiert, Gutschein-Zeile (Anzahl, Summe) getrennt, Anzahl `ended_unpaid`/Storno; gemeldeter Betrag mit Pflicht-Kommentar bei Abweichung; Inhaber bestätigt; offene Bestellungen sperren ihn **nie** — geprüft: `settleShift` rechnet Soll serverseitig aus den Kassen-Fakten der Schicht (Bargeld + getrennte Gutschein-Zeile), Pflicht-Kommentar bei Abweichung, `confirmSettlement` mit Inhaber-Gate; Leseabfragen `business-day-reads` liefern `ended_unpaid`/Storno je Mitarbeiter; Phase 4 Runde 1 fachlicher Fund „Kassieren nach Abschluss fällt still aus dem Soll" → `settleShift` schließt die Schicht, Nachtrag → `no_active_shift`
- [x] Tagesabschluss durch den Inhaber nur, wenn keine an diesem `business_date` fällige Bestellung in `received` steht und alle Mitarbeiter-Abschlüsse des Tages bestätigt sind; schreibt `business_day_closings` + Ereignis `business_day.closed` — geprüft: `closeBusinessDay` prüft beide Blocker hinter dem Advisory-Lock und schreibt `business_day_closings` + `business_day.closed` (`order_id` null); Vorführung `pnpm demo:ap024` zeigt Ablehnung bei offener fälliger Bestellung, danach Erfolg (Sirat bestätigt 2026-10-12)
- [x] Vergessener Tagesabschluss sperrt den Betrieb nicht; offener Vortag wird angezeigt; kein automatischer Abschluss — geprüft: kein Satz = Tag offen, kein automatischer Abschluss; Leseabfrage `business-day-reads` meldet den offenen Vortag (Tests K3-T24/FA-16-T28/T33)
- [x] „Nachgetragen nach Ausfall" (`collected_late`) im Abschluss sichtbar — geprüft: `recordCollection` trägt `collected_late`, Bestellung → `handed_over`, tatsächliche/erfasste Zeit im Ereignis-Payload (personenfrei); im Abschluss sichtbar (Tests B2, FA-15-T36)
- [x] Zwei-Tenant-Tests; Kassendaten append-only — geprüft: Phase 4 Runde 1 schloss die 3 Blocker (fehlende Zwei-Tenant-Tests für `settleShift`/`confirmSettlement`/`closeBusinessDay`); `/verify` Phase 5: unit 530/530, db 447/447 grün, `fluvo_app` auf den vier Kassendaten-Tabellen nur `SELECT, INSERT` (Beleg-Test `cash-data-append-only`)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte innerhalb der Scheibe; Zuordnung Mitarbeiter-Abschluss ↔ `business_date` klären (K6) |
| 2 | `tdd-guide` + `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-fiscal` | Tests zuerst aus FA-15/FA-16/K3 |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect` parallel, ADR 0023), **Sirat hat freigegeben** am 2026-10-08
- [x] 2 · Testen zuerst — 19 Testdateien (`tdd-guide`), von Jarvis nachgeprüft 2026-10-08: unit 30 rot / 490 grün (nur neue Dateien), db 62 rot / 359 grün — Gründe: Befehle `not implemented`, Tabellen `staff_shifts`/`order_collections`/`cash_settlements` fehlen, INSERT-Grant fehlt (Beleg-Test `business-day-closings-rls-grants` nach ADR 0023 umformuliert)
- [x] 3 · Bauen — B1–B6 umgesetzt (Migration `0007_useful_groot`, nach Runde 1 einmal neu erzeugt); von Jarvis nachgeprüft 2026-10-08: typecheck grün, unit 519/519, db 430/430, depcruise 265 Module sauber, `pnpm demo:ap024` Exit 0; keine Hook-Blockade. Abweichungen zur Prüfung: kein `idempotency_key` in den fünf neuen Eingaben (Idempotenz über fachliche Uniques); `confirmSettlement` ohne `FOR UPDATE` (append-only), gleichzeitiger Doppel-Confirm scheitert laut (23505)
- [x] 4 · Prüfen — Runde 1 (2026-10-08, sechs Reviewer ohne Vorwissen): 3 Blocker (fehlende Zwei-Tenant-Tests `settleShift`/`confirmSettlement`/`closeBusinessDay`) + 1 fachlicher Fund (Kassieren nach Mitarbeiter-Abschluss fiel still aus dem Soll → `settleShift` schließt die Schicht, Nachtrag → `no_active_shift`) + 8 Sollte (Konflikt `already_settled`/`already_confirmed` statt stilles `changed:false`; SAVEPOINT-23505 → `changed:false`; eine offene Schicht je Person (partieller Unique); 3 Indizes; `staff_shifts` = Beschäftigtendaten; Typ-Tightenings; `collector_mismatch`/`not_counter_order`; Kommentare) — alle behoben. Runde 2 (`code-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard` frisch): 0 Blocker; 3 Härtungen behoben (Rennen `recordCollection`↔`settleShift` per `FOR UPDATE` auf der Schicht + Nebenläufigkeitstest; `assertAffected` beim Schichtschließen; `reported_by` im Konflikt-Vergleich). Blocker: keine
- [x] 5 · Verifizieren — `/verify` 2026-10-08 (von Jarvis ausgeführt): typecheck 0 · Prettier sauber · depcruise 0 (268 Module) · `drizzle-kit check` ohne Drift · `pnpm audit --prod` 0 · keine Geheimnisse · unit 530/530 · db 447/447 · Abdeckung core (db-Lauf) 92,6 % Zeilen (`begin-shift.ts` 75 %: Doppeltipp-Pfad nur unter echter Gleichzeitigkeit) · Pflichtbereiche abgedeckt · `security-reviewer` 0 Blocker / 1 Sollte (zur Bestätigung: `settleShift`/`recordCollection` haben im Kern keine Rollenbindung — „wer darf kassieren/abschließen" muss die HTTP-/Geräte-Grenze erzwingen, Q11/Q40; Inhaber-Gates für Bestätigung und Tagesabschluss sind vorhanden)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung `pnpm demo:ap024` bestätigt am 2026-10-12; Prüfstand vor dem Commit erneut gelaufen (typecheck 0, depcruise 0, unit 530/530, db 447/447); `/handoff`, Doku und Skills nachgezogen

## Plan (Phase 1, freigegeben 2026-10-08)

Entscheidungen von Sirat (**ADR 0023**, angenommen): (1) Kassierung als append-only Zeile `order_collections`, kein Kopf-UPDATE als einzige Aufzeichnung; (2) `payment_recorded` in `cancelOrder`/`amendOrder` serverseitig aus dem Kassen-Fakt abgeleitet, Parameter entfällt (FA-11-T6 wird mit Begründung umformuliert); (3) `cash_settlements` als zwei append-only Fakten (gemeldet + bestätigt); (4) Abschluss je Schicht, Schicht gehört zum Geschäftstag ihres Beginns; (5) Advisory-Lock je Tenant+Tag gegen das Rennen Storno/Abschluss; (6) Schicht ohne Login; TSE, Karte, Fahrer-Kassensturz, Oberfläche draußen.

| Schritt | Ziel | Tests zuerst |
|---|---|---|
| B1 | `staff_shifts`, `beginShift` (minimal, ohne PIN) | FA-19-T1/T8/T11 |
| B2 | `order_collections`, `recordCollection` (bar/Gutschein, Schicht, `collected_late`), Bestellung → `handed_over` | FA-15-T1/T2/T4/T5/T9/T13/T14/T36, K3-T2 |
| B3 | Zahlungsstand serverseitig in `cancelOrder`/`amendOrder` | FA-11-T6/T7 umformuliert, K3-T25, „gelogenes Flag wirkt nicht" |
| B4 | `cash_settlements` (gemeldet) + Bestätigungs-Fakt, `settleShift`/`confirmSettlement`, Soll vom Server | FA-16-T1/T2/T6–T12/T15–T17/T19/T21/T31/T34/T36 |
| B5 | `closeBusinessDay` mit Blocker-Liste, `business_day.closed` in `order_events` (`order_id` null), Advisory-Lock auch im Endzustands-Storno | FA-16-T25/T26/T27/T32/T35, K3-T11/T12/T13/T23, Rennen-Test, Zwei-Tenant |
| B6 | Leseabfragen: offener Vortag, Anzahl `ended_unpaid`/Storno je Mitarbeiter | FA-16-T28/T33, K3-T15/T24 |

Nicht in dieser Scheibe: TSE/Q2, Karte, Fahrer-Kassensturz, Oberfläche, `tenant_end_reasons`, bezahltes Mitnehmen bei Anlage, `createOrder` nach Tagesabschluss (→ K6-Frage).

## Braucht von Sirat

- Steuerberaterin für Q2 (der Pilot hat keine eigene) — blockiert den Bau nicht

## Ergebnis

**Geliefert (Code-Commit `936dcd0`, Migration `0007_useful_groot`):**

- **Vier neue append-only Kassendaten-Tabellen** (RLS ENABLE+FORCE+Policy, zusammengesetzte Uniques/FKs in derselben Migration, `fluvo_app` nur `SELECT, INSERT`): `staff_shifts` (Tresen-Schicht ohne Login, Person als ID, Gerät optional), `order_collections` (Kassier-Fakt je Bestellung: `method` bar/Gutschein, `cash_cents`/`voucher_cents`, `shift_id`, `collected_late`), `cash_settlements` (Abschluss je Schicht: Server-Soll + gemeldeter Betrag + Pflicht-Kommentar als **eine** Zeile) und `cash_settlement_confirmations` (getrennter append-only Bestätigungs-Fakt mit Verweis auf die Settlement-Id — Zwei-Fakten-Variante, ADR 0023 Punkt 7).
- **Fünf Kern-Befehle:** `beginShift` (minimal, ohne PIN), `recordCollection` (bar/Gutschein, Schicht, `collected_late`, Bestellung → `handed_over`), `settleShift` (Soll serverseitig aus den Kassen-Fakten, schließt die Schicht — `FOR UPDATE` gegen das Rennen `recordCollection`↔`settleShift`), `confirmSettlement` (Inhaber-Bestätigung, Selbstbestätigung oder Abschluss mit Abweichung) und `closeBusinessDay` (Doppelprüfung: keine fällige `received` **und** alle Mitarbeiter-Abschlüsse des Tages bestätigt).
- **Leseabfragen `business-day-reads`:** offener Vortag, Anzahl `ended_unpaid`/Storno je Mitarbeiter.
- **Nebenläufigkeit:** transaktionsgebundener `pg_advisory_xact_lock` je (Tenant, Geschäftstag) im Tagesabschluss **und** im Endzustands-Storno (`cancelOrder` re-prüft `business_day_closings` nach Sperre); Postgres-Bordmittel, keine neue Infrastruktur (Regel 1).
- **Zahlungsstand serverseitig abgeleitet:** `cancelOrder`/`amendOrder` leiten `payment_recorded` innerhalb der gehaltenen `FOR UPDATE`-Sperre aus dem persistierten Kassen-Fakt ab; der Parameter entfällt aus den Zod-Eingaben (FA-11-T6 mit Begründung umformuliert, ADR 0023 Punkte 2/8).
- **Typisierte Konflikte** statt stillem `changed:false`: `already_settled`/`already_confirmed`, `no_active_shift`, `collector_mismatch`, `not_counter_order`; eine offene Schicht je Person (partieller Unique), doppelter Tagesabschluss → Unique-Verletzung → `changed:false`.
- **Schicht ↔ Geschäftstag:** eine Schicht zählt zum Geschäftstag ihres Beginns (`business_date` aus `started_at` mit `business_day_cutoff`); Soll je Schicht über `shift_id`, nicht über ein Zeitfenster (ADR 0023 Punkt 9).
- `business_day.closed` im bestehenden `order_events`-Trail (`order_id`/`seq` null), personenfreier Payload (`business_date`, `closing_id`). Demo `pnpm demo:ap024`.

**Tests:** 530 unit + 447 db grün (`/verify` 2026-10-08). Abdeckung core (db-Lauf) 92,6 % Zeilen; `begin-shift.ts` 75 % (Doppeltipp-Pfad nur unter echter Gleichzeitigkeit).

**Prüfrunden:** Runde 1 (sechs Reviewer ohne Vorwissen): 3 Blocker (fehlende Zwei-Tenant-Tests `settleShift`/`confirmSettlement`/`closeBusinessDay`) + 1 fachlicher Fund (Kassieren nach Abschluss fiel still aus dem Soll) + 8 Sollte — alle behoben. Runde 2 (`code-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard` frisch): 0 Blocker; 3 Härtungen behoben (Rennen `recordCollection`↔`settleShift` per `FOR UPDATE` + Nebenläufigkeitstest; `assertAffected` beim Schichtschließen; `reported_by` im Konflikt-Vergleich). `/verify` grün, `security-reviewer` 0 Blocker / 1 Sollte.

**Offene Reste (keine Blocker):**

- **Rollenbindung an der HTTP-/Geräte-Grenze (`security-reviewer`, 1 Sollte, Q11/Q40):** `settleShift`/`recordCollection`/`beginShift` tragen im **Kern keine** Rollenbindung — „wer darf kassieren/abschließen/Schicht beginnen" muss die künftige HTTP-/Geräte-Grenze erzwingen. Die Inhaber-Gates für `confirmSettlement` und `closeBusinessDay` sind im Kern vorhanden.
- **Fiskalische Behandlung (Q2, Steuerberaterin):** Kassendaten liegen jetzt als append-only Fakten vor; TSE-Signaturzeitpunkt, `payments`/`fiscal_transactions`, Karte bleiben draußen. fluvo braucht eine eigene Steuerberaterin (der Pilot hat keine) — blockiert den Bau nicht.
- **K6-Frage „`createOrder` nach Tagesabschluss":** als Q50 geführt (ADR 0023 Punkt 11).

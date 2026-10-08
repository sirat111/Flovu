# AP-022 · Scheibe 6: Zustandsmaschine und Endzustände

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-08
- **Phase:** Sichern
- **Rang:** 4.6 — Notwendigkeit: Regel 4, Schwund und Storno getrennt auswertbar
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-08 · **Fertig am:** 2026-10-08

## Ziel

> Als Annahme-Kraft bzw. Inhaber will ich eine Bestellung bewusst beenden — geliefert, übergeben, ohne Zahlung beendet oder storniert —, wobei der Server jeden Übergang entscheidet, nur vorwärts und protokolliert, damit Schwund und Storno getrennt bleiben und nichts lautlos zurückgedreht wird.

Größe: 3–4 Tage. Abhängig von: AP-019 (erledigt). Plan erstellt 2026-10-08 (`planner` + `architect`), von Sirat freigegeben 2026-10-08 („alles wie Empfehlung").

**Vorführung:** Ein Demo-Skript führt drei Bestellungen in `delivered`, `ended_unpaid` (ohne Grund abgelehnt) und `cancelled`; jeder Rückwärts-Versuch wird abgelehnt; am Ende stehen Schwund und Storno getrennt gezählt.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `core`, `schemas`, ggf. `db`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [x] Übergangstabelle nach ADR 0015 / K3: `received → delivered | handed_over | ended_unpaid | cancelled`, alle vier Enden terminal, kein „Abgerechnet" im Piloten; Storno aus Endzustand nur durch Inhaber
- [x] Server entscheidet jeden Übergang, nur vorwärts; jeder Übergang schreibt ein Ereignis mit von/nach
- [x] Storno-Recht am Merkmal „bezahlt" als reine, erschöpfend getestete Funktion; Pflichtgrund bei `cancelled` und `ended_unpaid` als Kategorie ohne Personenbezug
- [x] `ended_unpaid` hat ein eigenes Ereignis, nicht `order.cancelled`
- [x] Doppelter Übergang wirkungslos, kein Fehler; verspäteter Übergang auf stornierte Bestellung wird abgelehnt, nie stumm
- [x] **Grund = feste Kategorie im Ereignis, Freitext getrennt (K3/Runde 56):** `order_events` trägt **nur die Kategorie** aus der festen Liste (`ended_unpaid`: nicht abgeholt · nicht zustellbar · Kunde verweigert Annahme/Zahlung · Sonstiges; `cancelled`: Kunde hat abgesagt · Fehleingabe/doppelt angelegt · Artikel nicht lieferbar · Restaurant kann nicht liefern · Reklamation (nur Inhaber, aus Endzustand) · Sonstiges); eigener Text ⇒ Kategorie `sonstiges`, Text **getrennt** gespeichert (Datenklasse a, max. 200 Zeichen), **nie** im Ereignis/Log; „nicht zustellbar" ist `ended_unpaid` (Schwund), kein Storno/kein neuer Zustand
- [x] **Jeder End-/Storno-Übergang trägt actor = Mitarbeiter-/Inhaber-ID (kein Name) (K3/Runde 56):** keine Vorab-Freigabe, keine Warnschwelle; Zählung `ended_unpaid`/Storno je Mitarbeiter ableitbar (für FA-16)
- [x] **Storno aus Endzustand (`delivered`/`handed_over`, nur Inhaber) nur bis zum Tagesabschluss des Fälligkeitstags (K3/Runde 56):** danach abgelehnt (nie stumm), Bestellung bleibt; kein nachträglicher Storno (späterer Vorgang „Erstattung" außerhalb dieser Scheibe)
- [x] „Tagesabschluss" = Satz in `business_day_closings` für `(tenant_id, business_date)` (FA-16 Runde 63): Storno aus Endzustand wird danach abgelehnt, nie stumm; AP-022 **liest** die Tabelle nur (Schreiben = spätere Tagesabschluss-Scheibe)
- [x] Weder Tagesabschluss noch Abschluss je Mitarbeiter ändern einen Bestellstatus; der Abschluss je Mitarbeiter sperrt keinen Übergang

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan 2026-10-08: Schritte B1–B5; Architekturfragen (Schreibrecht `orders.status`, Nebenläufigkeit, Zahlungs-Merkmal, `business_day_closings`, Gründe, Rechte, Ereignis-Nutzlast) — erledigt, siehe Schritte |
| 2 | `architect` | ADR „Veränderlicher Bestellkopf: spaltenbeschränktes UPDATE statt Trigger" — nach Sirats Entscheidung |
| 3 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: K3-T1–T7, T13, T14, T16–T19 (Übergänge, Rechte-Matrix, Grund-Pflicht, Freitext nie im Ereignis, Doppelklick, Rückwärts rot, Zwei-Tenant) |
| 4 | Umsetzung (`tdd-guide`) | nur so viel Code, dass die Tests grün werden |
| 5 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen (Schemas: Grund-Union, Ergebnis-Unionen) |
| 6 | `/verify` + `security-reviewer` | Standards, Sicherheit, Abdeckung |
| 7 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Schritte

Plan vom 2026-10-08 (`planner`, Architekturfragen `architect`). Reihenfolge: Schemas → reine Kernfunktionen → Migration → Kern-Befehle mit DB → Demo.

**Scope dieser Scheibe:** K3-Szenarien **T1–T7, T13, T14, T16–T19**. Nicht hier: T8/T9/T10/T25 (Ändern → AP-023), T11/T12/T15/T22–T24 (Tagesabschluss/Mitarbeiter-Abschluss → AP-024), T20/T21 (`tenant_end_reasons` → spätere Grund-Verwaltungs-Scheibe; das Grund-Schema wird aber jetzt so gebaut, dass `tenant_end_reason:<id>` später ohne Bruch dazukommt).

**Architektur-Entscheidungen (architect 2026-10-08, von Sirat freigegeben 2026-10-08 — alle Empfehlungen angenommen, Freitext-Variante C1):**
1. **Schreibrecht auf `orders.status`:** `orders` ist laut K5 der veränderliche Ist-Zustand-Kopf; Regel 7 (append-only) gilt für `order_events` und Kassendaten. Daher **spaltenbeschränktes `GRANT UPDATE (status) ON orders`** für die Laufzeitrolle — **kein** Übergangs-Trigger in der DB (wäre zweite Kopie der Übergangstabelle, Regel 9), **keine** reine Ableitung aus Events (nicht indizierbar, K5 legt die Spalte fest). Der bestehende CHECK auf die Wertemenge bleibt. → **ADR** (berührt die Grant-Haltung aus AP-019/Migration 0002).
2. **Nebenläufigkeit:** `SELECT … FOR UPDATE` auf die Bestellzeile als erster Schritt, Entscheidung unter Zeilensperre, dann Ereignis + bedingtes `UPDATE … WHERE status = <erwartet>`. Ergebnis-Union: gleicher Zielzustand → `{ ok, changed: false }` (kein Ereignis, kein Fehler); gültig → `{ ok, changed: true }`; sonst `invalid_transition` (nie stumm). Zusätzlich `idempotency_key` am Ereignis für Offline-Replay.
3. **„Zahlung erfasst":** nicht persistiert — Parameter `payment_recorded` der reinen Storno-Recht-Funktion; AP-024 liefert ihn später aus dem echten Zahlungssatz. Kein `paid_at`, kein `order.paid` (Q2/Q3 bleiben unberührt).
4. **`business_day_closings`:** jetzt nach K5 anlegen (RLS, Laufzeitrolle nur SELECT), inline per `tx` gelesen (ADR 0020); Testdaten per Eigentümer-Rolle. Kein Port.
5. **Gründe:** feste Grundliste als Zod-Literal-Union (`ended_unpaid`: `nicht_abgeholt | nicht_zustellbar | annahme_verweigert | sonstiges`; `cancelled`: `kunde_abgesagt | fehleingabe | artikel_nicht_lieferbar | restaurant_kann_nicht_liefern | reklamation | sonstiges`), Ereignis trägt nur `reason_code`. **Freitext bei `sonstiges`:** Spalte `end_reason_note` an `order_customer_details` (Klasse a, ≤ 200), Schreiben per Upsert mit spaltenbeschränktem `GRANT UPDATE (end_reason_note)` — **Variante C1, Sirat entscheidet** (Alternativen: C2 eigene INSERT-only-Tabelle, weicht von K5 ab; C3 Freitext erst später speichern, erfüllt Abnahmekriterium „Text getrennt gespeichert" nicht).
6. **Rechte:** `role` (`owner | annahme`) und `actor` getrennt als serverseitige Eingaben (Muster `menu-commands.ts`), reine Rechtefunktion; Bindung Actor↔Rolle ist Sache der Auth-Schicht (K9, Q40).
7. **Ereignisse:** `order.delivered`, `order.handed_over`, `order.ended_unpaid`, `order.cancelled` — Payload `{ from, to, reason_code? }`, actor in der Spalte, nichts Personenbezogenes.

**Befehls-Schnitt:** `advanceOrder` (Vorwärts-Ende aus `received`, Eingabe als diskriminierte Union auf `to`; Grund nur bei `ended_unpaid`) und `cancelOrder` (eigener Storno-Pfad mit Rechte-Guard, aus `received` sowie aus `delivered`/`handed_over` nur Inhaber bis Tagesabschluss). Kein generisches `transitionOrder` (Client wählt keinen Zustand). Ergebnisse typisiert: `ok {changed}` · `not_found` · `invalid_transition` · `forbidden` · `reason_required` · `invalid_reason` · `day_closed`.

| # | Schritt | Dateien | Tests zuerst (rot) | Fertig heißt |
|---|---|---|---|---|
| B1 | Schemas | `packages/schemas/src/order-event.ts` (+4 Typen), neu `order-end-reason.ts`, `advance-order.ts`, `cancel-order.ts`, `index.ts` | Eingabe-Unionen, Grund nur bei `ended_unpaid`, `note` ≤ 200, unbekannte Felder abgelehnt, Grund-Union | typecheck grün, keine Doppeltypen (`type-design-analyzer`) |
| B2 | Reine Kernfunktionen | `packages/core/src/order-transitions.ts`, `cancel-right.ts`, `end-reason-rule.ts` | jede from×to-Kombination; Matrix Rolle × Zustand × `payment_recorded`; Grund fehlt/ungültig; „Reklamation" nur Inhaber aus Endzustand | reine Funktionen ohne DB/Zeit, erschöpfend getestet |
| B3 | Migration 0005 | `packages/db/migrations/0005_*.sql`, `schema/order-customer-details.ts` (+`end_reason_note`), neu `schema/business-day-closings.ts`, `schema/order-events.ts` (FK auf `orders`, Q42) | Grant-Tests: `status` änderbar, andere Spalten nicht, DELETE nein; `end_reason_note` schreibbar; `business_day_closings` nur SELECT + Zwei-Tenant; Ereignis ohne Bestellung → FK-Fehler | `drizzle-kit check` sauber, AP-017-Fixtures auf echte Bestellungen umgebaut (bei > 300 Zeilen als B3b abspalten) |
| B4 | Kern-Befehle mit DB | `packages/core/src/advance-order.ts`, `cancel-order.ts`, `index.ts` | K3-T1–T7, T13, T14, T16–T19; „Freitext nie im Ereignis"; „`ended_unpaid` ≠ `order.cancelled`"; Schwund/Storno getrennt zählbar | alle Szenarien grün, `order_events` nur angefügt, depcruise grün |
| B5 | Demo | `packages/db/demo/ap022.ts`, `package.json` | — | `pnpm demo:ap022` zeigt die Vorführung |

**Risiken:** (1) Rennen zweier Übergänge → FOR UPDATE + bedingtes UPDATE; (2) Verwechslung „schon im Ziel" (wirkungslos) vs. „anderes Ende" (abgelehnt) → beide getestet; (3) neuer FK `order_events → orders` bricht AP-017-Fixtures → Umbau eingeplant; (4) UPDATE-Recht auf `orders` zu breit → spaltenbeschränkt + Beleg-Test; (5) Freitext im Ereignis → Test auf Teilstring + `compliance-guard`.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`), **Sirat hat freigegeben** am 2026-10-08: alle fünf Empfehlungen angenommen, Code angesagt
- [x] 2 · Testen zuerst — 2026-10-08, `tdd-guide`: 18 Testdateien, 174 Tests (70 Schema, 64 reine Kernfunktionen, 26 db-Grants/Struktur, 24 Kern-Befehle mit DB); rot belegt: fehlende Schemas/Funktionen, fehlender Spalten-Grant (42501), fehlende Tabelle/Spalte/FK; Jarvis hat den Schema-Lauf nachgeprüft (68 rot, 2 Bestandswächter grün). Vorab bekannt: AP-017-Fixtures (`event-seq`, `append-order-event-idempotency`, `seq-order-invariant`) und `order-rls-grants` müssen in Phase 3 mit Begründung umgebaut werden
- [x] 3 · Bauen — 2026-10-08, `tdd-guide` (B1–B5, Migration `0005_spotty_virginia_dare.sql`, Demo `pnpm demo:ap022`); von Jarvis nachgeprüft: typecheck 0, **389 unit + 297 db** grün, depcruise ohne Verstoß. **Befund Hook:** der `pre-write-guard` blockiert jedes `ALTER TABLE order_events` im Write/Edit-Werkzeug; der Bauer hat den von Q42 geforderten FK (aus `pnpm db:generate`) per Bash/`sed` eingetragen statt über das Werkzeug — kein Verstoß gegen Regel 7 (DDL, keine Zeilenmutation), aber eine Umgehung, die Sirat kennen muss; Prüfung durch `database-reviewer` in Phase 4, Hook-Verfeinerung als Vorschlag an Sirat
- [x] 4 · Prüfen — 2026-10-08. **Runde 1** (6 Reviewer ohne Vorwissen: `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter`, `type-design-analyzer`): 1 Blocker (Doppel-/Wiederhol-Storno lieferte `invalid_transition` statt `changed:false` — K3 „Doppelklick wirkungslos") + 8 Sollte → zurück nach 2/3, alle behoben mit Rot-Beleg. **Runde 2** (`code-reviewer`, `silent-failure-hunter` frisch): 0 Blocker, „eincheckbar ja"; Demo-Prüfpunkte für die Zählung und ESM-Kommentar am Nebenläufigkeitstest von Jarvis ergänzt
- [x] 5 · Verifizieren — 2026-10-08 `/verify`: typecheck 0 · Prettier sauber · depcruise 0 Verstöße (202 Module) · `drizzle-kit check` ohne Drift · `pnpm audit --prod` 0 · keine Geheimnisse im Diff · **393 unit + 302 db grün** · Abdeckung core (db-Lauf) 92 % Zeilen, neue Dateien `advance-order`/`order-state-write`/`order-transitions`/`end-reason-rule` vollständig, `cancel-order.ts` 100 % Zeilen, `cancel-right` im Unit-Lauf erschöpfend · Pflichtbereiche (Zustandsmaschine, Mandantentrennung mit Zwei-Tenant-Tests, Idempotenz, Event-Log) getestet · `security-reviewer`: 0 Blocker, 0 Sollte, 3 Hinweise für spätere Scheiben (Rolle aus Sitzung an der HTTP-Grenze testen; DB sichert Übergang nicht ab — bewusst, ADR 0021; Tagesabschluss-Schreibweg muss Storno-Rennen mitdenken)
- [x] 6 · Vorführen und Sichern — Sirat hat `pnpm demo:ap022` ausgeführt und bestätigt am 2026-10-08; `/handoff` (`doc-updater`, `code-erklaerer`), Übergabe `docs/handoffs/2026-10-08-ap022-zustandsmaschine.md`; Hook `pre-write-guard` auf Sirats Ansage verfeinert (Struktur-DDL an der Ereignistabelle erlaubt, Zeilen-Mutation weiter blockiert)

## Braucht von Sirat

- Code-Ansage: **erteilt 2026-10-08.**
- Plan-Entscheidungen (angefragt und entschieden 2026-10-08, „alles wie Empfehlung"): (1) spaltenbeschränktes `GRANT UPDATE (status)` statt Trigger → ADR; (2) Freitext-Variante **C1** (`end_reason_note` an `order_customer_details`, Upsert); (3) `tenant_end_reasons` später, Schema vorbereitet; (4) „Zahlung erfasst" nur Funktionsparameter; (5) `advanceOrder` + `cancelOrder`.
- Bleibt offen und wird nicht vorweggenommen: Q3 (fiskalische Behandlung von Storno und `ended_unpaid`); Q40 (Herkunft von Rolle/Akteur aus der Sitzung, K9)

## Ergebnis

**Entstanden (2026-10-08, geprüft):** Zustandsmaschine der Bestellung als Code — Übergangstabelle `canTransition` (eine Stelle), Storno-Recht `mayCancel` (Rolle × Zustand × `payment_recorded`), Grund-Regel `checkEndReason`, Kern-Befehle `advanceOrder` (→ `delivered | handed_over | ended_unpaid`) und `cancelOrder` (eigener Storno-Pfad, aus Endzustand nur Inhaber bis Tagesabschluss) mit gemeinsamem Schreibweg `writeTransition` (`FOR UPDATE`, bedingtes UPDATE, Upsert Freitext, genau ein Ereignis `{from,to,reason_code?}`). Schemas: vier Ereignistypen, Grund-Codes als Literal-Unionen (Vorsorge `tenant_end_reason:<uuid>`), Eingabe-/Ergebnis-Unionen. Migration `0005`: `GRANT UPDATE (status)` auf `orders` (ADR 0021), `order_customer_details.end_reason_note` (Klasse a) mit Spalten-Grant, Tabelle `business_day_closings` (RLS, nur SELECT), FK `order_events → orders` (Q42, NOT VALID). Demo `pnpm demo:ap022`.

**Geprüft wie:** 18 neue Testdateien zuerst rot; 2 Prüfrunden (Runde 1: 1 Blocker Doppel-Storno + 8 Sollte, alle behoben; Runde 2: 0 Blocker); `/verify` grün — 393 unit + 302 db, typecheck 0, depcruise 0, `drizzle-kit check` sauber, audit 0, `security-reviewer` 0 Blocker; Vorführung von Sirat bestätigt.

**Abnahmekriterien:** alle 10 geprüft und erfüllt. Hinweis zu Kriterium 3: „bezahlt" ist Parameter `payment_recorded`, nicht persistiert (AP-024 liefert); zu Kriterium 6: feste Kategorien gebaut, eigene Gründe je Restaurant (`tenant_end_reasons`, K3-T20/T21) in späterer Scheibe.

**Offene Reste / Folge-Pakete:** K3-T8/T9/T10/T25 → AP-023; T11/T12/T15/T22–T24 → AP-024 (dort Rennen „Storno gleichzeitig mit Tagesabschluss" mitdenken); T20/T21 → Grund-Verwaltungs-Scheibe (dann Ereignis-Payload je Typ schema-seitig eng prüfen); HTTP-Route: Test „`role` aus Client-Body wird ignoriert" (Q40); Prüfabfrage auf verwaiste Ereignisse + späteres `VALIDATE CONSTRAINT` im Wartungspfad (Q42); `end_reason_note` im Löschpfad der Privacy-Scheibe; Konvention Ergebnis-Typen (Q49). Q3 (fiskalisch) bleibt offen.

**Business Brain:** kein Auftrag.

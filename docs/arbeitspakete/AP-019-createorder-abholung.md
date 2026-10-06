# AP-019 · Scheibe 3: createOrder — Abholbestellung als dünnster Durchstich

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-06
- **Phase:** —
- **Rang:** 4.3 — Nutzen: erste echte Bestellung im Kern (Regel 3, ein Eingang)
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-06 · **Fertig am:** 2026-10-06

## Ziel

> Als Annahme-Kraft (oder KI) will ich über einen einzigen Befehl `createOrder` eine Abholbestellung anlegen, die mit eingefrorenen Preisen und einem Ereignis entsteht, damit der dünnste Durchstich des Kerns steht.

Größe: 4 Tage. Abhängig von: AP-017, AP-018.

**Vorführung:** Ein Demo-Skript legt eine Abholbestellung an und zeigt Bestellnummer, Status `received`, eingefrorene Position und genau ein Ereignis `order.created` ohne Name und Notiz. Ein zweiter Aufruf mit gleichem Schlüssel liefert dieselbe Bestellung — keine doppelte.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db`, `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [x] Migration für `orders` (Bestellnummer je Restaurant eindeutig), `order_items` (eingefrorene Namen, Variante, Preise, Steuer), `order_customer_details` (Klasse a, getrennt) — RLS + `GRANT` in derselben Migration
- [x] Status als Literal-Union aus dem Zod-Schema + Textspalte (kein DB-Enum); `OPEN_STATES`/`TERMINAL_STATES` an einer Stelle; hier ist nur `received` erreichbar
- [x] `createOrder` kanalneutral, Uhr und Zufall hereingereicht, alles in einer Transaktion unter `withTenant`
- [x] Idempotenz: gleicher `idempotency_key` erzeugt keine zweite Bestellung
- [x] Keine Personendaten im Ereignis; „Artikel momentan aus" als typisiertes Ergebnis, nicht geworfen

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: FA-01-T9, FA-05-T4, FA-05-T5, FA-01-T31 (Idempotenz, 13a), FA-01-T13 / FA-05-T8, Zwei-Tenant-Test (FA-01-T20 / FA-05-T14), Ereignis ohne Personendaten |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Plan (Phase 1, `planner` + `architect`, 2026-10-06)

**Umfang:** `createOrder` für Sofort-Bestellungen der Arten `pickup` (Abholung nach Anruf, Kanal `voice`/`manual`) und `takeaway` (Mitnehmen am Tresen, `manual`). Positionen gegen die AP-018-Karte prüfen, Text/Variante/Einzelpreis/Steuersatz/USt je Position einfrieren (`price.ts`), Zustand `received`, genau ein `order.created` mit `seq` ohne Personendaten. Personendaten getrennt in `order_customer_details` (Klasse a, ADR 0016) — Zeile nur, wenn irgendein Klasse-a-Feld gesetzt ist. Idempotenz je Tenant über `idempotency_key`. **Nicht:** Lieferung/Zonen/Wunschzeit (AP-020), Extras (AP-021), weitere Übergänge/Zahlung/Storno (AP-022), Änderung (AP-023), Tagesabschluss (AP-024), Oberfläche/Voice/Druck/TSE.

**Bauschritte:**

| # | Ziel | Pakete/Dateien |
|---|---|---|
| B1 | Zod-Schemas: `OrderStatus` (Literal-Union, `OPEN_STATES`/`TERMINAL_STATES` an einer Stelle), `OrderType` (pickup/takeaway in dieser Scheibe), `Channel`, `Order`, `OrderItem`, `OrderCustomerDetails`, `CreateOrderInput` (strict, Obergrenzen Q35/Q36), `CreateOrderResult` | `packages/schemas/src/order-status.ts`, `order-type.ts`, `order.ts`, `create-order.ts` |
| B2 | Migration `0002`: `orders`, `order_items`, `order_customer_details`, `order_counters`; `tenants` + `require_name_takeaway` (default false), `business_day_cutoff` (default 04:00); FK `order_events → orders` nachtragen (`NOT VALID`); RLS ENABLE+FORCE + Policy je Tabelle; Grants `fluvo_app` SELECT/INSERT (kein UPDATE/DELETE); `unique (tenant_id, order_number)`, `unique (tenant_id, idempotency_key)`, `unique (tenant_id, order_id, revision, position_no)` | `packages/db/src/schema/*`, `packages/db/migrations/0002_*.sql` |
| B3 | Reine Logik: `order-pricing.ts` (Einfrieren, Summen über `price.ts`), `contact-name-rule.ts`, `business-date.ts` (Intl, keine neue Abhängigkeit) | `packages/core/src/` |
| B4 | `createOrder(tx, input, {now, newId})` in einer Transaktion: Zod → Vorab-Lesung `orders` nach Key → Tenant-Einstellungen → Namenspflicht → Artikel+Variante laden → Preise einfrieren → Bestellnummer aus `order_counters` (UPDATE … RETURNING, serialisiert je Tenant) → Inserts → `appendOrderEvent`; Unique-Kollision auf Key im SAVEPOINT fangen und bestehende Bestellung zurückgeben | `packages/core/src/create-order.ts` |
| B5 | depcruise unverändert grün, `pnpm demo:ap019`, Seed-Helper, Test-Setup | `packages/db/demo/ap019.ts`, `package.json` |

**architect-Entscheidungen (STACK, kein ADR nötig):**
1. Bestellnummer: eigene Tabelle `order_counters` (tenant_id PK, Zähler), fortlaufend je Tenant (K5); Lücken bei Rollback hinnehmbar — Lückenlosigkeit trägt `order_events.seq`. Fiskaler Vorbehalt an S1/Q2. K5-Fußnote `order_counters` via `doc-updater`.
2. Idempotenz: `idempotency_key` auf `orders` mit `unique (tenant_id, idempotency_key)` + Vorab-Lesung + SAVEPOINT; kein Advisory-Lock; Key nicht zusätzlich am Event. Gleicher Key, anderer Inhalt → „erster gewinnt" (Sirat-Frage).
3. Fehler-Taxonomie: `invalid_input` (leere Liste, Grenzen, `delivery`), `not_found` (fremd/unbekannt, Variante nicht zum Artikel, **archiviert**), `item_unavailable` (`available=false`), **`name_required`** (neu).
4. Spalten: jetzt nur Unique-Key- und in dieser Scheibe gesetzte NOT-NULL-Spalten (`revision`, `position_no`, `business_date`, `current_revision`, `is_preorder`/`is_test` default false); Lieferung/Zahlung/Quittierung kommen nullable mit ihrer Scheibe.
5. `actor` explizit im Input, nie aus `channel` abgeleitet; Logik verzweigt nur an `order_type` + Einstellung (Regel 3).
6. Obergrenzen-Vorschlag (Q35/Q36, am Eingang, nicht in `price.ts`): Menge ≤ 99 je Position, ≤ 50 Positionen, Einzelpreis ≤ 1 000 €, Summe ≤ 10 000 €.

**Tests zuerst (Phase 2):** `create-order.test.ts` (Grenzen, strict), `order-status.test.ts` (OPEN/TERMINAL eine Stelle), `create-order-pickup.db` (FA-01-T9), `-pickup-manual.db` (FA-05-T4), `-takeaway.db` ohne Name → keine Kundendaten-Zeile (FA-05-T5/T15), `-takeaway-name-required.db` (FA-05-T16), `-unavailable.db` (FA-01-T13/FA-05-T8), `-not-found.db` (fremd, archiviert, Variante fremd), `-idempotency.db` (FA-01-T31), `-concurrency.db` (gleicher Key → eine Bestellung; verschiedene → verschiedene Nummern), `-event.db` (genau 1× `order.created`, `seq`=1, ohne Name/Telefon/Notiz), `-tenant-isolation.db` (Lesen+Schreiben je Tabelle und über Befehl, FA-01-T20/FA-05-T14), `-price-frozen.db` (Kartenänderung ändert Position nicht), `db/test/order-rls-grants.db`, `order-migration-ledger.db`, `core/test/business-date.test.ts` (Cutoff, Zeitzone).

**Risiken:** doppelte Bestellung durch naive Idempotenz (→ Unique auf `orders` + SAVEPOINT + Test); Bestellnummer-Wettlauf (→ Zähler-UPDATE + Unique + Test); Scope-Creep (→ `order_type` begrenzt, `options_snapshot` leer); Personendaten im Event (→ Payload-Whitelist + Test); Zeitzonenfehler (→ reine Funktion, Tests über Cutoff).

**Folgeaufgaben (vermerkt):** Validierung `business_day_cutoff` gegen Öffnungszeiten (wartet auf `opening_hours`); S1/Q2: Muss `order_number` in DSFinV-K lückenlos sein?; Skill `fluvo-core-domain` beim Handoff um das Fehlerset ergänzen.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-06), **Sirat hat freigegeben** am 2026-10-06 — mit Entscheidungen: Idempotenz „erster gewinnt"; Obergrenzen 99 Stück / 50 Positionen / 1 000 € Einzelpreis / 10 000 € Summe (beantwortet Q35/Q36); Bestellnummer fortlaufend je Tenant (K5 bleibt)
- [x] 2 · Testen zuerst — `tdd-guide` 2026-10-06: 17 neue Testdateien + Helfer `seed-order.ts`, 82 Einzeltests; rot nachgeprüft (Jarvis): typecheck 20 Fehler nur TS2305/TS2724 (fehlende Exporte), unit 44 rot / alte 125 grün, db 38 rot („relation orders does not exist", fehlender Export) / alte 101 grün, depcruise grün. Angenommen (im Plan unscharf): `order_counters` bekommt zusätzlich UPDATE (Zähler), die drei Bestelltabellen bleiben SELECT/INSERT; `businessDateFor` liefert `YYYY-MM-DD`, Cutoff `HH:MM`; `total_cents = subtotal_cents` ohne Liefergebühr; `order_number` numerischer String ohne festes Format
- [x] 3 · Bauen — von Jarvis nachgeprüft 2026-10-06: typecheck 0 Fehler, unit 169/169, db 145/145, depcruise grün (131 Module, `.dependency-cruiser.cjs` unverändert), Prettier, `pnpm demo:ap019` läuft (Nr. 1 pickup/voice, Idempotenz, Nr. 2 takeaway ohne Kundendaten-Zeile, `item_unavailable`). Abweichungen vom Plan: (1) **FK `order_events → orders` nicht angelegt** — AP-017-Tests schreiben Ereignisse mit gewürfelten `order_id` ohne Bestellung; Entscheidung offen (Tests umbauen oder FK mit AP-022); (2) Spalte `orders.acknowledged` (default false) angelegt, weil `OrderSchema` sie strikt verlangt; (3) `pgError` aus `@fluvo/db` exportiert (PG-Fehlerform bleibt db-Wissen); (4) `items` im Eingabeschema `readonly`; zusätzliche CHECKs auf Status/Art/Kanal/Steuersatz/Menge
- [x] 4 · Prüfen — **Runde 1** (2026-10-06): `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter`, `type-design-analyzer` ohne Vorwissen. Kein Code-Fehler, kein Datenleck (8 Angriffswege dicht), Personendaten sauber getrennt. **1 Blocker** (Testregel): Zwei-Tenant-Tests Lesen+Schreiben für `order_customer_details` und `order_counters` fehlten. Sollte: Längen-/Zeichensatz-Grenzen für `idempotency_key`/Name/Telefon/Notiz (Schlüssel muss personenfrei sein); DB-CHECKs ≥0 auf Beträge und >0 auf Revision/Position; `options_snapshot` Pflicht im Schema; `CreateOrderResult` in 8 Tests dupliziert; gleicher Key in zwei Tenants ungetestet; Zeitzone/Cutoff des Tenants an der Schreibgrenze ungeprüft (→ Folgeaufgabe, es gibt noch keinen Tenant-Schreibbefehl). Hinweis „keine Zeitlimits" von Jarvis widerlegt (`pool.ts`: lock 5 s / statement 15 s seit AP-018). FK `order_events → orders`: `database-reviewer` empfiehlt **später** (AP-022/023, mit Umbau der AP-017-Fixtures) — kein Mandanten-Risiko. → zurück nach Phase 2/3: 13 neue rote Tests (`tdd-guide`), umgesetzt (Grenzen, CHECKs direkt in der noch uncommitteten 0002 + Snapshot, `options_snapshot` Pflicht, `appendOrderEvent`-Rückgabe geprüft, `status: OrderStatus`); von Jarvis nachgeprüft: typecheck 0, unit 175/175, db 156/156, depcruise, Prettier grün. **Runde 2** (`code-reviewer`, `tenant-isolation-guard` frisch): Blocker geschlossen, „eincheckbar", 0 Blocker / 0 Sollte; Hinweise: Negativ-Insert `order_customer_details` akzeptiert 42501 oder 23503 (Isolation trotzdem belegt), Sichtbarkeits-Reads teils als Eigentümer (FORCE RLS deckt). Veralteter Testkommentar von Jarvis korrigiert. Phase 4 abgeschlossen 2026-10-06
- [x] 5 · Verifizieren — 2026-10-06: typecheck 0 Fehler, Prettier grün, depcruise grün (132 Module), kein Lint-Skript (Abweichung aus AP-017 besteht fort); unit 175/175, db 156/156; Abdeckung (db-Lauf) 89 % Zeilen / 83 % Zweige gesamt, `create-order.ts` 92 % — ungedeckt nur Invarianten-Abbrüche (Zähler ohne Zeile, Kollision ohne Treffer, Ereignis nicht aufgezeichnet, Rethrow fremder Fehler); Pflichtbereiche getestet: Preise/Summen (eingefroren, Grenzen), `createOrder`, Zwei-Tenant Lesen+Schreiben je Tabelle und über den Befehl, Idempotenz + Nebenläufigkeit, Event-Log (`seq`=1, personenfrei), Status-Union; `pnpm audit --prod` 0; `security-reviewer` Runde 2: Sollte geschlossen, kein ReDoS, keine Geheimnisse, 0 Blocker. **Benannte Abweichungen zur Akzeptanz:** (1) FK `order_events → orders` fehlt — nachtragen mit AP-022/023 inkl. Umbau der AP-017-Fixtures; (2) Längenbegrenzung der Textfelder nur in Zod, nicht als DB-CHECK (wirksam, solange `createOrder` der einzige Schreibpfad ist); (3) Zeitzone/Cutoff des Tenants werden erst beim künftigen Tenant-Schreibbefehl validiert; (4) Spalte `orders.acknowledged` als Ja/Nein angelegt, obwohl K5 einen 3-Wert erwägt; (5) aus AP-017 fortbestehend: kein Lint, keine TLS lokal
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo:ap019`) bestätigt am 2026-10-06 und die fünf benannten Abweichungen aus Phase 5 zur Kenntnis genommen (Commit-Ansage); Doku, Skills und Code-Übersicht nachgezogen (`doc-updater`, `code-erklaerer`); Commit/Push auf Ansage

## Braucht von Sirat

- ~~Code-Ansage und Freigabe des Plans; „erster gewinnt"; Obergrenzen~~ — alles von Sirat entschieden am 2026-10-06
- ~~Ist der Name bei „Mitnehmen am Tresen" Pflicht?~~ — durch FA-05 Runde 57 beantwortet: freiwillig, Pflicht nur bei `tenants.require_name_takeaway=true` (Standard aus). Der Plan folgt dem Konzept.
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

**Geliefert (geprüft, alle Abnahmekriterien abgehakt):**
- Tabellen `orders`, `order_items`, `order_customer_details` (Klasse a, getrennt), `order_counters` (Migration `0002`), je mit `tenant_id`, RLS erzwungen, Rechte für `fluvo_app` nur SELECT/INSERT (Zähler zusätzlich UPDATE), nirgends DELETE; CHECKs auf Status/Art/Kanal/Steuersatz, Beträge ≥ 0, Revision/Position > 0. `tenants` + `require_name_takeaway`, `business_day_cutoff`.
- Schemas: `OrderStatus` (Literal-Union, `OPEN_STATES`/`TERMINAL_STATES` aus einer Quelle), `OrderType`, `Channel`, `Order`, `OrderItem`, `OrderCustomerDetails`, `CreateOrderInput` (strict; 99 Stück, 50 Positionen, Textlängen begrenzt, Schlüssel personenfrei per Zeichensatz), `CreateOrderResult`.
- Reine Logik: `businessDateFor` (Geschäftstag mit Tagesgrenze, Zeitzone des Tenants), `requireContactName`, `freezeOrderLines`/`exceedsOrderLimits` (Einzelpreis ≤ 1 000 €, Summe ≤ 10 000 €).
- Kern-Befehl `createOrder(tx, input, {now, newId})` für `pickup`/`takeaway`: kanalneutral, eine Transaktion, Preise aus der Karte eingefroren, Bestellnummer fortlaufend je Tenant, genau ein `order.created` mit `seq` und personenfreier Payload, Kundendaten-Zeile nur bei gesetztem Klasse-a-Feld, Idempotenz „erster gewinnt" (Unique + SAVEPOINT), typisierte Fehler `invalid_input`/`not_found`/`item_unavailable`/`name_required`.
- 331 Tests (175 unit, 156 db), davon 94 neu; Zwei-Tenant-Tests je Tabelle und über den Befehl; Nebenläufigkeit (gleicher Schlüssel → eine Bestellung; verschiedene → verschiedene Nummern).
- Vorführung `pnpm demo:ap019` von Sirat bestätigt (2026-10-06).

**Entscheidungen (Sirat, 2026-10-06):** Idempotenz „erster gewinnt"; Obergrenzen 99/50/1 000 €/10 000 € (schließt Q35/Q36); Bestellnummer fortlaufend je Tenant (K5 bleibt). architect-Entscheidungen 1–6 im Plan, kein neuer ADR.

**Akzeptierte Abweichungen:** FK `order_events → orders` erst mit AP-022/023 (AP-017-Fixtures umbauen); Textlängen nur in Zod; Zeitzone/Cutoff-Validierung erst beim Tenant-Schreibbefehl; `orders.acknowledged` als Ja/Nein; aus AP-017: kein Lint, keine TLS lokal.

**Offene Reste / Folgeaufgaben:** S1/Q2 an Steuerberaterin: muss `order_number` in DSFinV-K lückenlos sein?; Validierung `business_day_cutoff` gegen Öffnungszeiten (wartet auf `opening_hours`); `is_test` ist über `createOrder` noch nicht setzbar (FA-20); Löschweg Klasse a und Betroffenenrechte als eigene Scheibe; K5-Fußnote `order_counters`. Nächste Scheibe: AP-020 (Lieferung, Zonen, Öffnungszeiten).

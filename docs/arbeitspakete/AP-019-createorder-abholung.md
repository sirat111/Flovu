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

**Vorführung:** `pnpm demo:ap019` legt eine Abholbestellung an und zeigt Bestellnummer, Status `received`, eingefrorene Position und genau ein Ereignis `order.created` ohne Name und Notiz. Ein zweiter Aufruf mit gleichem Schlüssel liefert dieselbe Bestellung — keine doppelte.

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

## Plan (`planner` + `architect`, 2026-10-06)

**Umfang:** `createOrder` für Sofort-Bestellungen der Arten `pickup` (Abholung nach Anruf, Kanal `voice`/`manual`) und `takeaway` (Mitnehmen am Tresen, `manual`). Positionen gegen die AP-018-Karte prüfen, Text/Variante/Einzelpreis/Steuersatz/USt je Position einfrieren, Zustand `received`, genau ein `order.created` mit `seq` ohne Personendaten. Personendaten getrennt in `order_customer_details` (Klasse a, ADR 0016) — Zeile nur, wenn ein Klasse-a-Feld gesetzt ist. Idempotenz je Tenant über `idempotency_key`. **Nicht:** Lieferung/Zonen/Wunschzeit (AP-020), Extras (AP-021), weitere Übergänge/Zahlung/Storno (AP-022), Änderung (AP-023), Tagesabschluss (AP-024), Oberfläche/Voice/Druck/TSE.

**architect-Entscheidungen (STACK, kein ADR nötig):**
1. Bestellnummer: eigene Tabelle `order_counters` (tenant_id PK, Zähler), fortlaufend je Tenant (K5), UPDATE … RETURNING serialisiert; Lücken bei Rollback hinnehmbar — Lückenlosigkeit trägt `order_events.seq`. Fiskaler Vorbehalt an S1/Q2.
2. Idempotenz: `idempotency_key` auf `orders` mit `unique (tenant_id, idempotency_key)` + Vorab-Lesung + SAVEPOINT; kein Advisory-Lock; Key nicht am Event. Gleicher Key, anderer Inhalt → „erster gewinnt".
3. Fehler-Taxonomie: `invalid_input` (leere Liste, Grenzen, `delivery`), `not_found` (fremd/unbekannt, Variante nicht zum Artikel, archiviert), `item_unavailable` (`available=false`), **`name_required`** (neu).
4. Spalten: jetzt nur Unique-Key- und in dieser Scheibe gesetzte NOT-NULL-Spalten (`revision`, `position_no`, `business_date`, `current_revision`, `is_preorder`/`is_test` default false); Lieferung/Zahlung/Quittierung kommen nullable mit ihrer Scheibe.
5. `actor` explizit im Input, nie aus `channel` abgeleitet; Logik verzweigt nur an `order_type` + Einstellung (Regel 3).
6. Obergrenzen (Q35/Q36, am Eingang, nicht in `price.ts`): Menge ≤ 99 je Position, ≤ 50 Positionen, Einzelpreis ≤ 1 000 €, Summe ≤ 10 000 €.

**Bauschritte:** B1 Schemas (`OrderStatus` mit `OPEN_STATES`/`TERMINAL_STATES` an einer Stelle, `OrderType` pickup/takeaway, `Channel`, `Order`, `OrderItem`, `OrderCustomerDetails`, `CreateOrderInput` strict, `CreateOrderResult`) · B2 Migration `0002` (`orders`, `order_items`, `order_customer_details`, `order_counters`; `tenants` + `require_name_takeaway`/`business_day_cutoff`; FK `order_events → orders` nachtragen; RLS ENABLE+FORCE; Grants SELECT/INSERT, Zähler zusätzlich UPDATE; Uniques auf Nummer/Key/Position) · B3 reine Logik (`order-pricing.ts`, `contact-name-rule.ts`, `business-date.ts` per Intl) · B4 `createOrder(tx, input, {now, newId})` in einer Transaktion (Zod → Vorab-Lesung nach Key → Einstellungen → Namenspflicht → Artikel+Variante laden → Preise einfrieren → Nummer aus `order_counters` → Inserts → `appendOrderEvent`; Unique-Kollision im SAVEPOINT → bestehende Bestellung zurück) · B5 Demo `pnpm demo:ap019`, Seed-Helper, Test-Setup.

**Tests zuerst:** `create-order` (Grenzen, strict), `order-status` (OPEN/TERMINAL eine Stelle), `-pickup` (FA-01-T9), `-pickup-manual` (FA-05-T4), `-takeaway` ohne Name → keine Kundendaten-Zeile (FA-05-T5/T15), `-takeaway-name-required` (FA-05-T16), `-unavailable` (FA-01-T13/FA-05-T8), `-not-found` (fremd, archiviert, Variante fremd), `-idempotency` (FA-01-T31), `-concurrency` (gleicher Key → eine Bestellung; verschiedene → verschiedene Nummern), `-event` (genau 1× `order.created`, `seq`=1, personenfrei), `-tenant-isolation` (Lesen+Schreiben je Tabelle und über Befehl, FA-01-T20/FA-05-T14), `-price-frozen`, `order-rls-grants`, `order-migration-ledger`, `business-date` (Cutoff, Zeitzone).

**Risiken:** doppelte Bestellung durch naive Idempotenz (→ Unique + SAVEPOINT); Bestellnummer-Wettlauf (→ Zähler-UPDATE + Unique); Scope-Creep (→ `order_type` begrenzt); Personendaten im Event (→ Payload-Whitelist); Zeitzonenfehler (→ reine Funktion, Tests über Cutoff).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-06), **Sirat hat freigegeben** am 2026-10-06 — mit Entscheidungen: Idempotenz „erster gewinnt"; Obergrenzen 99 / 50 / 1 000 € / 10 000 € (beantwortet Q35/Q36); Bestellnummer fortlaufend je Tenant (K5 bleibt)
- [x] 2 · Testen zuerst — `tdd-guide` 2026-10-06: Tests waren rot (Jarvis nachgeprüft): fehlende Exporte, `orders` fehlt. Angenommen (im Plan unscharf): `order_counters` bekommt zusätzlich UPDATE, die drei Bestelltabellen bleiben SELECT/INSERT; `businessDateFor` liefert `YYYY-MM-DD`, Cutoff `HH:MM`; `total_cents = subtotal_cents` ohne Liefergebühr; `order_number` numerischer String ohne festes Format
- [x] 3 · Bauen — Tests grün, depcruise unverändert, `pnpm demo:ap019` läuft. Abweichungen vom Plan: (1) **FK `order_events → orders` nicht angelegt** — AP-017-Tests schreiben Ereignisse mit gewürfelten `order_id` ohne Bestellung; Entscheidung offen (mit AP-022/023); (2) Spalte `orders.acknowledged` (default false), weil `OrderSchema` sie strikt verlangt; (3) `pgError` aus `@fluvo/db` exportiert; (4) `items` im Eingabeschema `readonly`; zusätzliche CHECKs auf Status/Art/Kanal/Steuersatz/Menge
- [x] 4 · Prüfen — Runden ohne Vorwissen, Blocker: keine (nach Nachbesserung); kein Datenleck (8 Angriffswege dicht), Personendaten sauber getrennt. Behobene Testregel-Lücke (R1): Zwei-Tenant-Tests Lesen+Schreiben für `order_customer_details`/`order_counters` fehlten → 13 neue rote Tests. Umgesetzt: Längen-/Zeichensatz-Grenzen für `idempotency_key`/Name/Telefon/Notiz (personenfrei), DB-CHECKs ≥0 auf Beträge und >0 auf Revision/Position, `options_snapshot` Pflicht im Schema, `CreateOrderResult` statt 8 Duplikate, gleicher Key in zwei Tenants getestet. FK `order_events → orders`: `database-reviewer` empfiehlt später (AP-022/023, mit Umbau der AP-017-Fixtures) — kein Mandanten-Risiko
- [x] 5 · Verifizieren — 2026-10-06: typecheck 0, Prettier, depcruise grün; kein Lint-Skript (Abweichung aus AP-017); **unit 175/175, db 156/156**; Abdeckung (db-Lauf) 89 % Zeilen / 83 % Zweige, `create-order.ts` 92 % (ungedeckt nur Invarianten-Abbrüche); Pflichtbereiche getestet: Preise/Summen (eingefroren, Grenzen), `createOrder`, Zwei-Tenant Lesen+Schreiben je Tabelle und über den Befehl, Idempotenz + Nebenläufigkeit, Event-Log (`seq`=1, personenfrei), Status-Union; `pnpm audit --prod` 0; `security-reviewer` 0 Blocker (kein ReDoS). Abweichungen benannt und von Sirat akzeptiert (siehe Ergebnis)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo:ap019`) bestätigt am 2026-10-06 und die Abweichungen zur Kenntnis genommen (Commit-Ansage); Doku, Skills und Code-Übersicht nachgezogen (`doc-updater`, `code-erklaerer`)

## Braucht von Sirat

- ~~Code-Ansage und Freigabe des Plans; „erster gewinnt"; Obergrenzen~~ — alles von Sirat entschieden am 2026-10-06
- ~~Ist der Name bei „Mitnehmen am Tresen" Pflicht?~~ — durch FA-05 beantwortet: freiwillig, Pflicht nur bei `tenants.require_name_takeaway=true` (Standard aus)
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

**Entstanden:**
- Tabellen `orders`, `order_items`, `order_customer_details` (Klasse a, getrennt), `order_counters` (Migration `0002`), je mit `tenant_id`, RLS erzwungen, `fluvo_app` nur SELECT/INSERT (Zähler zusätzlich UPDATE), nirgends DELETE; CHECKs auf Status/Art/Kanal/Steuersatz, Beträge ≥ 0, Revision/Position > 0. `tenants` + `require_name_takeaway`, `business_day_cutoff`.
- Schemas: `OrderStatus` (Literal-Union, `OPEN_STATES`/`TERMINAL_STATES` aus einer Quelle), `OrderType`, `Channel`, `Order`, `OrderItem`, `OrderCustomerDetails`, `CreateOrderInput` (strict; 99 Stück, 50 Positionen, Textlängen begrenzt, Schlüssel personenfrei per Zeichensatz), `CreateOrderResult`.
- Reine Logik: `businessDateFor` (Geschäftstag mit Tagesgrenze, Zeitzone des Tenants), `requireContactName`, `freezeOrderLines`/`exceedsOrderLimits` (Einzelpreis ≤ 1 000 €, Summe ≤ 10 000 €).
- Kern-Befehl `createOrder(tx, input, {now, newId})` für `pickup`/`takeaway`: kanalneutral, eine Transaktion, Preise aus der Karte eingefroren, Nummer fortlaufend je Tenant, genau ein `order.created` mit `seq` und personenfreier Payload, Kundendaten-Zeile nur bei gesetztem Klasse-a-Feld, Idempotenz „erster gewinnt" (Unique + SAVEPOINT), typisierte Fehler `invalid_input`/`not_found`/`item_unavailable`/`name_required`.

**Entscheidungen (Sirat, 2026-10-06):** Idempotenz „erster gewinnt"; Obergrenzen 99/50/1 000 €/10 000 € (schließt Q35/Q36); Bestellnummer fortlaufend je Tenant. architect-Entscheidungen 1–6 im Plan, kein neuer ADR.

**Akzeptierte Abweichungen:** FK `order_events → orders` erst mit AP-022/023 (AP-017-Fixtures umbauen); Textlängen nur in Zod, nicht als DB-CHECK; Zeitzone/Cutoff-Validierung erst beim Tenant-Schreibbefehl; `orders.acknowledged` als Ja/Nein (obwohl K5 einen 3-Wert erwägt); aus AP-017: kein Lint, keine TLS lokal.

**Offene Reste / Folgeaufgaben:** S1/Q2: muss `order_number` in DSFinV-K lückenlos sein?; Validierung `business_day_cutoff` gegen Öffnungszeiten (wartet auf `opening_hours`); `is_test` über `createOrder` noch nicht setzbar (FA-20, Q44); Löschweg Klasse a und Betroffenenrechte als eigene Scheibe (Q45); K5-Fußnote `order_counters`. Nächste Scheibe: AP-020 (Lieferung, Zonen, Öffnungszeiten).

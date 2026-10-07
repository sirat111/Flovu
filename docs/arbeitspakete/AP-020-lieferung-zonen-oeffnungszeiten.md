# AP-020 · Scheibe 4: Lieferung mit Zone, Mindestbestellwert und Öffnungszeit

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-07
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-06
- **Phase:** abgeschlossen
- **Rang:** 4.4 — Nutzen: Lieferbestellung, der Hauptfall des Piloten
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-06 · **Fertig am:** 2026-10-07

## Ziel

> Als Anrufer will ich eine Lieferung bestellen, bei der Zone, Liefergebühr, Mindestbestellwert und Öffnungszeit geprüft werden, damit nur gültige Bestellungen entstehen und Ablehnungen sauber zurückkommen.

Größe: 3–4 Tage. Abhängig von: AP-019.

**Vorführung:** Ein Testlauf zeigt vier Fälle: Lieferung in der Zone mit Gebühr und Lieferzeit; Adresse außerhalb → Ablehnung; unter Mindestbestellwert → Ablehnung (Gebühr zählt nicht mit); außerhalb der Öffnungszeit → Ablehnung.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db`, `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [x] Migration für `delivery_zones`, `opening_hours` (mehrere Fenster je Tag), `closures` — RLS + `GRANT` in derselben Migration
- [x] Liefergebühr fließt in die Summe; Mindestbestellwert gegen den Warenwert ohne Gebühr (FA-01 9a)
- [x] Zeitprüfung in der Zeitzone des Restaurants, Uhr hereingereicht
- [x] Alle drei Ablehnungen als typisiertes Ergebnis; Zwei-Tenant-Test je Tabelle

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: FA-01-T1, FA-01-T14, FA-01-T16, FA-05-T9, Öffnungszeit/Ruhetag, Zwei-Tenant-Test |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Plan (Phase 1, `planner` + `architect`, 2026-10-06)

**Umfang:** `createOrder` bekommt den Zweig `order_type = delivery` für **Sofort-Lieferungen**: strukturierte Lieferadresse → Zone deterministisch über PLZ + Ortsteil (`delivery_zone_areas`), Liefergebühr der Zone in `total_cents = subtotal_cents + delivery_fee_cents`, Mindestbestellwert gegen den **Warenwert ohne Gebühr** (FA-01 9a), Öffnungszeit-/Ruhetag-Prüfung in der Zeitzone des Tenants mit hereingereichter Uhr. Vier neue Klasse-c-Tabellen `delivery_zones`, `delivery_zone_areas`, `opening_hours` (mehrere Fenster je Tag, über Mitternacht), `closures` (Ruhetag/Urlaub/Feiertag/Sonderzeit). Lieferadresse als Klasse a in `order_customer_details.delivery_*`, nie im Ereignis. Neue typisierte Ablehnungen `outside_delivery_area` (keine oder mehrdeutige Zone), `below_minimum_order`, `closed`, `delivery_unavailable` (Zone ohne Gebühr oder Mindestbestellwert, FA-17 1a). **Nicht:** Vorbestellung/`requested_time` (eigene Scheibe), Handannahme außerhalb Zone mit manueller Gebühr und Zeitraster (Q22 → FA-05-Scheibe; AP-020 hält `delivery_zone_id`/`delivery_fee_cents` nullable, damit der Pfad ohne Migration möglich bleibt), Geocoder (Q6, blockiert nicht), Lieferzeit-Ansage/Overrides/Zeitraster, Annahmestopp, Pflegebefehle für Zonen/Zeiten (später mit Oberfläche), Extras/Status/Zahlung/Änderung/Tagesabschluss (AP-021…024).

**Bauschritte:**

| # | Ziel | Pakete/Dateien |
|---|---|---|
| B1 | Schemas: `DeliveryZone`, `DeliveryZoneArea`, `OpeningHours`, `Closure`, `DeliveryAddress`; `CreateOrderInput` als **diskriminierte Union** auf `order_type` (Adresse Pflicht bei `delivery`, bei pickup/takeaway per `.strict()` verboten); vier neue Fehlerwerte | `packages/schemas/src/{delivery-zone,opening-hours,delivery-address,create-order,order}.ts` |
| B2 | Migration `0003`: vier Tabellen mit RLS ENABLE+FORCE, Policy, Grants `fluvo_app` **nur SELECT**, CHECKs (Wochentag 0–6, Beträge ≥ 0, `closures.kind`), `unique (tenant_id, id)` auf `delivery_zones`, NULL-sicherer Unique `(tenant_id, postal_code, coalesce(district,''))` auf `delivery_zone_areas`; `orders` + nullable `delivery_zone_id` (zusammengesetzter FK) und `delivery_fee_cents`; `order_customer_details` + `delivery_street/house_number/postal_code/city_district/floor` (nullable, Pflicht je `order_type` im Kern); `tenant_id → tenants` als `NOT VALID` (Muster 0002) | `packages/db/src/schema/*`, `packages/db/migrations/0003_*.sql` |
| B3 | Reine Logik: `resolveDeliveryZone(address, areas)` → Zone \| `none` \| `ambiguous`; `isOpenAt(now, timezone, openingHours, closures)`; `order-pricing.ts` um Gebühr/Mindestbestellwert | `packages/core/src/{zone-assignment,opening-hours-rule,order-pricing}.ts` |
| B4 | `createOrder`-Zweig `delivery`: Adresse validieren → Zone → `delivery_unavailable`/`outside_delivery_area` → `isOpenAt` → `closed` → Gebühr + Mindestbestellwert → `below_minimum_order` → Inserts inkl. Zone/Gebühr/Adresse. Verzweigung nur an `order_type`, nie an `channel` | `packages/core/src/create-order.ts` |
| B5 | Seed-Helfer (Eigentümer-Rolle), `pnpm demo:ap020` (vier Fälle der Vorführung), depcruise grün | `packages/db/test/helpers/seed-delivery.ts`, `packages/db/demo/ap020.ts`, `package.json` |

**architect-Entscheidungen (STACK, kein ADR nötig):**
1. **Adressmodell:** Felder laut K5 (`delivery_street`, `_house_number`, `_postal_code` Pflicht bei Lieferung; `_city_district`, `_floor` optional); Spalten nullable, Pflicht je `order_type` im Kern (wie `requireContactName`). Beleg speichert die Adresse wie erfasst; gematcht wird über eine **normalisierte Form** (PLZ ohne Leerzeichen, Ortsteil trim + Kleinschreibung) auf beiden Seiten. PLZ-Format nicht fest verdrahten (ADR 0019, DACH) — Sirat-Frage.
2. **Zonen-Zuordnung:** Satz trifft bei gleicher PLZ und (Ortsteil leer **oder** gleich); **spezifischer gewinnt** (Ortsteil-Treffer schlägt PLZ-only); bleiben auf oberster Spezifität ≥ 2 Zonen → `outside_delivery_area` (nichts raten, FA-17 Runde 60). Sirat-Frage (Alternative: jeder Mehrfachtreffer = mehrdeutig).
3. **`isOpenAt`:** Kalender-Wochentag + Ortszeit; Fenster `[open, close)`; `close < open` = über Mitternacht, gehört zum Beginntag; datierte `closures` haben Vorrang (Ruhetag/Urlaub/Feiertag → zu; Sonderzeit → nur `special_open..special_close`); unabhängig von `business_day_cutoff`. Cutoff-gegen-Fenster-Validierung (FA-18-T12) vertagt auf den Pflegebefehl.
4. **Gebühren-Steuer:** `delivery_fee_cents` als reiner Betrag ohne Steueraufteilung; später additive Spalten `delivery_fee_tax_rate`/`_tax_cents` per Migration — Frage an S1 (Steuerberaterin).
5. **Unvollständige Zone:** `fee`/`min_order` bleiben nullable (K5, FA-17 1a); fehlt eines → typisiert `delivery_unavailable`, kein DB-Fehler. Fehlende Lieferzeit ist nicht Sache von `createOrder`.
6. **Grants nur SELECT** auf Klasse-c-Stammdaten; INSERT/UPDATE kommen mit dem Pflegebefehl (nichts auf Vorrat).
7. **Vertrag:** diskriminierte Union statt `superRefine`; Name bei Lieferung Pflicht über `requireContactName`; `ok`-Ergebnis bleibt schlank (Zone/Gebühr über `orders` lesen).
8. `orders.delivery_zone_id` bei `delivery` **nicht** NOT NULL (Q22-Pfad offenhalten).

**Tests zuerst (Phase 2):** `create-order.test.ts` (Union: Adresse Pflicht/verboten), `zone-assignment.test.ts` (genau eine Zone, PLZ-only, keine → `none`, zwei auf gleicher Spezifität → `ambiguous`, spezifischer gewinnt, Normalisierung), `opening-hours-rule.test.ts` (zwei Fenster, über Mitternacht, Ruhetag, Sonderzeit, Grenzen open/close), `create-order-delivery.db` (FA-01-T1), `-outside-area.db` (FA-01-T14/FA-05-T9/FA-17-T11), `-below-min.db` (Gebühr zählt nicht, FA-01-T16/FA-17-T3), `-min-boundary.db` (exakt = Mindestwert → ok), `-closed.db`, `-unavailable.db` (Zone ohne Gebühr), `-cutoff.db` (kurz nach Mitternacht: `business_date` Vortag, Fenster über Mitternacht offen), `-address-frozen.db` (Adresse nur in `order_customer_details`, nie im Ereignis), `delivery-zones-tenant-isolation.db` (Lesen+Schreiben je Tabelle, A ordnet nie B-Zonen zu), `order-rls-grants.db` (SELECT ja, INSERT/UPDATE/DELETE nein), Ledger 0003.

**Risiken:** falsche/mehrdeutige Zone (→ reine Funktion, Tests, Unique-Index); Mitternacht/Zeitzone (→ reine Funktion, Tests über Mitternacht + Cutoff); Gebühr im Mindestwert-Vergleich (→ eigener Test); Adresse im Ereignis (→ `compliance-guard`, Whitelist, Test); Scope-Creep (→ Umfang eng, `requested_time` nicht angelegt); Mandantenleck (→ RLS/Grants, Zwei-Tenant-Tests).

**Folgeaufgaben:** S1: Steuersatz der Liefergebühr; Pflegebefehle Zonen/Öffnungszeiten inkl. Cutoff-Validierung (FA-18-T12); Q22-Ausnahmepfad (FA-05-Scheibe); K5/FA-17/FA-18-Fußnoten (Matchregel, `[open, close)`, `delivery_unavailable`).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-06), **Sirat hat freigegeben** am 2026-10-06 — Entscheidungen: PLZ erst einmal Deutschland (5-stellig, Format nicht fest verdrahtet, Länge je Land später); Zonen-Matchregel **„genauere gewinnt"**; `[open, close)`, `delivery_unavailable`, Gebühr/Mindestwert nullable zur Kenntnis genommen
- [x] 2 · Testen zuerst — `tdd-guide` 2026-10-06: 15 Testdateien (6 neu/erweitert unit, 9 db), ~98 Einzeltests, Helfer `seed-delivery.ts`; rot nachgeprüft (Jarvis): typecheck 13 Fehler nur TS2305/TS2322 (fehlende Exporte, fehlende Union-Variante), unit 50 rot / 178 grün (alte 175 + 3 unterstützende), db 18 rot + 25 übersprungen (Setup: Tabellen fehlen) / alte 156 grün. Festgelegt (im Konzept offen, K5 sagt nur „0–6"): **`weekday` 0 = Sonntag … 6 = Samstag** (JS-Konvention) → K5-Fußnote beim Sichern; `resolveDeliveryZone`/`isOpenAt` nehmen schlanke Domänenformen, Zeiten `HH:MM` (tolerant `HH:MM:SS`), Daten `YYYY-MM-DD`; ein Alt-Test („delivery in dieser Scheibe ungültig") ersetzt, weil die Anforderung sich geändert hat
- [x] 3 · Bauen — von Jarvis nachgeprüft 2026-10-06: typecheck 0, unit 228/228, db 199/199, depcruise grün (158 Module, Konfiguration unverändert), `drizzle-kit check` fine, Prettier, `pnpm demo:ap020` zeigt die vier Fälle. Drei Testdefekte von Jarvis behoben (kein Produktionsverhalten geändert): zwei Tests verglichen pg-`date` als JS-Date per `String()` → `business_date::text`; Alt-Test `create-order-pickup` hatte einen handgeschriebenen `CreateOrderResult` mit nur vier Fehlern → Import aus `@fluvo/core` (Fehler-Union gewachsen, eine Definition je Datenform). Abweichungen: `NOT VALID` auch am FK `orders → delivery_zones` (bestehende Tabelle mit FORCE RLS, Altzeilen NULL); zusätzliche Invarianten CHECK `closures.date_to >= date_from`, Indizes `(tenant_id, weekday)`/`(tenant_id, date_from)`; `OrderSchema`/`OrderCustomerDetailsSchema` nicht um `delivery_*` erweitert (kein Test verlangt es); `closures.note` kommt mit dem Pflegebefehl; `time-of-day.ts` aus `business-date.ts` herausgezogen
- [x] 4 · Prüfen — **Runde 1** (2026-10-06): `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter`, `type-design-analyzer` ohne Vorwissen. **0 Blocker, 0 Code-Fehler, kein Datenleck** (8 Angriffswege dicht), Adresse strikt Klasse a, Ereignis personenfrei. Sollte: Unique-Index auf Zonen-Sätzen muss **normalisiert** sein (roh ließ „Mitte"/„mitte " durch → Kern meldete mehrdeutig); NFC-Normalisierung beim Ortsteil; `ClosureSchema` als diskriminierte Union (Sonderzeit braucht Zeiten, Ruhetag hat keine) + DB-CHECK-Kopplung; Hilfstypen aus Schemas ableiten; eine Uhrzeit-Regel statt zwei Regexe; `closures` nur im Datumsbereich lesen; Test für fremde Zonen-ID in `orders`; Grenzfall-Tests (leere Öffnungszeiten, 00:00, Sonderzeit über Mitternacht); Test-PLZ `10115` (echt) → `99901`. Hinweise für den künftigen Pflegebefehl: keine Öffnungszeiten/unvollständige Zone sollen beim Einrichten auffallen, nicht erst beim Kunden; Zeitzone validieren. Rechtsfrage (Anwalt): zählt der Zonenbezug im 10-Jahres-Beleg als Personenbezug? → zurück nach Phase 2/3: 7 neue rote + 11 grüne Lückenschluss-Tests (`tdd-guide`), umgesetzt; zwei Alt-Tests wegen geänderter Anforderung angepasst (sonderzeit-mit-null-Zeiten nicht mehr gültig; Mehrdeutigkeits-Seed nutzt jetzt die Unicode-Lücke, die SQL nicht schließen kann). Von Jarvis nachgeprüft: typecheck 0, unit 238/238, db 206/206, depcruise grün, `drizzle-kit check` fine, Demo läuft. **Runde 2** (`code-reviewer`, `database-reviewer` frisch): „eincheckbar", Sollte geschlossen, Ausdrucks-Index valide (IMMUTABLE, Snapshot = SQL), Datumsfilter korrekt; 0 Blocker / 0 Sollte; Hinweis zur Doku der Restlücke (ß/İ) von Jarvis ergänzt. Phase 4 abgeschlossen 2026-10-06
- [x] 5 · Verifizieren — 2026-10-06: typecheck 0, Prettier grün, depcruise grün (158 Module), `drizzle-kit check` fine, kein Lint-Skript (Abweichung AP-017 fortbestehend); unit 238/238, db 206/206; Abdeckung (db-Lauf) 89 % Zeilen / 82 % Zweige gesamt, `create-order.ts` 93 % (ungedeckt nur Invarianten-Abbrüche), `zone-assignment.ts`/`opening-hours-rule.ts` 100 % Zeilen; Pflichtbereiche getestet: Preise/Summen (Gebühr in Summe, Mindestwert ohne Gebühr, Grenze exakt), `createOrder` delivery, Zwei-Tenant Lesen+Schreiben je der vier Tabellen und fremde Zonen-ID in `orders`, Zeitgrenzen (Mitternacht, 00:00, Sonderzeit, Ruhetag, Cutoff), Event personenfrei (Adresse/PLZ auch nicht als Teilstring); `pnpm audit --prod` 0; `security-reviewer` Runde 2: alle vier Hinweise geschlossen, kein ReDoS, Index nicht injizierbar, Datumsfilter parametrisiert, keine Geheimnisse, 0 Blocker. **Benannte Abweichungen zur Akzeptanz:** (1) Steuersatz der Liefergebühr offen (S1) — Gebühr als reiner Betrag, Steuerspalten später additiv; (2) Unique-Index kann NFC/ß/İ nicht abbilden — Kern bleibt letzte Instanz (mehrdeutig → Ablehnung, nie raten); (3) `OrderSchema`/`OrderCustomerDetailsSchema` ohne `delivery_*`-Lesefelder, bis ein Lesepfad existiert; (4) Fehlpflege (keine Öffnungszeiten, Zone ohne Gebühr) zeigt sich bis zum Pflegebefehl nur als Ablehnung beim Kunden, nie still; (5) Tenant-Zeitzone/Cutoff weiterhin erst beim Tenant-Schreibbefehl validiert; (6) aus AP-017: kein Lint, keine TLS lokal
- [x] 6 · Vorführen und Sichern — **Sirat hat die Vorführung bestätigt am 2026-10-07** (`pnpm demo:ap020`, vier Fälle: in Zone 15,90 € + 2,50 € = 18,40 €; außerhalb; unter Mindestwert; geschlossen — genau eine Bestellung, Ereignis personenfrei). Vor dem Commit von Jarvis nachgeprüft: typecheck 0, 238 unit + 206 db grün, depcruise grün, Prettier grün, `pnpm audit` 0, keine Geheimnisse im Diff. Doku und Skill nachgezogen (`doc-updater`, `code-erklaerer`, 2026-10-06)

## Braucht von Sirat

- ~~Freigabe, Code-Ansage, PLZ-Format, Matchregel~~ — von Sirat entschieden am 2026-10-06 (Deutschland zuerst; genauere gewinnt)
- Für die Steuerberaterin (S1): Steuersatz der Liefergebühr — folgt sie der Hauptleistung, wie bei gemischten Sätzen, muss die enthaltene USt der Gebühr je Beleg gespeichert werden?
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

**Fertig (geprüft) am 2026-10-07.** `createOrder` nimmt Lieferbestellungen an: Zone deterministisch über PLZ + Ortsteil („genauere gewinnt"), Liefergebühr in der Summe, Mindestbestellwert gegen den Warenwert ohne Gebühr, Öffnungszeit/Ruhetag in der Zeitzone des Restaurants mit hereingereichter Uhr. Vier typisierte Ablehnungen (`outside_delivery_area`, `below_minimum_order`, `closed`, `delivery_unavailable`), nichts davon schreibt. Neue Klasse-c-Tabellen `delivery_zones`, `delivery_zone_areas`, `opening_hours`, `closures` (Migration `0003`, RLS, Laufzeitrolle nur SELECT); Lieferadresse nur in `order_customer_details`, nie im Ereignis.

Geprüft: 2 Prüfrunden (7 Reviewer), 0 Blocker; 444 Tests grün; Vorführung von Sirat bestätigt.

**Offene Reste:** Steuersatz der Liefergebühr (Steuerberaterin, S1); Rechtsfrage Zonenbezug im 10-Jahres-Beleg (Anwalt); Restlücke ß/İ bei der Normalisierung dokumentiert; Pflegebefehle für Zonen/Zeiten folgen mit der Oberfläche. Nächste Scheibe: AP-021.

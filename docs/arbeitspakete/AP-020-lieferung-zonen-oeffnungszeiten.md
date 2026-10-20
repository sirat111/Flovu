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

**Vorführung:** `pnpm demo:ap020` zeigt vier Fälle: Lieferung in der Zone mit Gebühr und Lieferzeit; Adresse außerhalb → Ablehnung; unter Mindestbestellwert → Ablehnung (Gebühr zählt nicht mit); außerhalb der Öffnungszeit → Ablehnung.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05 (Zonen FA-17, Öffnungszeiten FA-18)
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
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Plan (`planner` + `architect`, 2026-10-06)

**Umfang:** `createOrder` bekommt den Zweig `order_type = delivery` für **Sofort-Lieferungen**: strukturierte Lieferadresse → Zone deterministisch über PLZ + Ortsteil (`delivery_zone_areas`), Liefergebühr der Zone in `total_cents = subtotal_cents + delivery_fee_cents`, Mindestbestellwert gegen den **Warenwert ohne Gebühr** (FA-01 9a), Öffnungszeit-/Ruhetag-Prüfung in der Zeitzone des Tenants mit hereingereichter Uhr. Vier neue Klasse-c-Tabellen `delivery_zones`, `delivery_zone_areas`, `opening_hours` (mehrere Fenster je Tag, über Mitternacht), `closures` (Ruhetag/Urlaub/Feiertag/Sonderzeit). Lieferadresse als Klasse a in `order_customer_details.delivery_*`, nie im Ereignis. Neue typisierte Ablehnungen `outside_delivery_area` (keine/mehrdeutige Zone), `below_minimum_order`, `closed`, `delivery_unavailable` (Zone ohne Gebühr/Mindestbestellwert, FA-17 1a). **Nicht:** Vorbestellung/`requested_time`, Handannahme außerhalb Zone mit manueller Gebühr (Q22 → FA-05-Scheibe; AP-020 hält `delivery_zone_id`/`delivery_fee_cents` nullable), Geocoder (Q6, blockiert nicht), Lieferzeit-Ansage/Overrides, Annahmestopp, Pflegebefehle für Zonen/Zeiten (später mit Oberfläche), Extras/Status/Zahlung/Änderung/Tagesabschluss (AP-021…024).

**architect-Entscheidungen (STACK, kein ADR nötig):**
1. **Adressmodell:** Felder laut K5 (`delivery_street`, `_house_number`, `_postal_code` Pflicht bei Lieferung; `_city_district`, `_floor` optional); Spalten nullable, Pflicht je `order_type` im Kern. Beleg speichert die Adresse wie erfasst; gematcht wird über eine **normalisierte Form** (PLZ ohne Leerzeichen, Ortsteil trim + Kleinschreibung). PLZ-Format nicht fest verdrahten (ADR 0019, DACH).
2. **Zonen-Zuordnung:** Satz trifft bei gleicher PLZ und (Ortsteil leer **oder** gleich); **spezifischer gewinnt**; bleiben auf oberster Spezifität ≥ 2 Zonen → `outside_delivery_area` (nichts raten, FA-17).
3. **`isOpenAt`:** Kalender-Wochentag + Ortszeit; Fenster `[open, close)`; `close < open` = über Mitternacht, gehört zum Beginntag; datierte `closures` haben Vorrang (Ruhetag/Urlaub/Feiertag → zu; Sonderzeit → nur `special_open..special_close`); unabhängig von `business_day_cutoff`. Cutoff-gegen-Fenster-Validierung (FA-18-T12) vertagt auf den Pflegebefehl.
4. **Gebühren-Steuer:** `delivery_fee_cents` reiner Betrag ohne Steueraufteilung; später additive Spalten `delivery_fee_tax_rate`/`_tax_cents` per Migration — Frage an S1.
5. **Unvollständige Zone:** `fee`/`min_order` nullable (K5, FA-17 1a); fehlt eines → typisiert `delivery_unavailable`, kein DB-Fehler.
6. **Grants nur SELECT** auf Klasse-c-Stammdaten; INSERT/UPDATE kommen mit dem Pflegebefehl.
7. **Vertrag:** diskriminierte Union statt `superRefine`; Name bei Lieferung Pflicht über `requireContactName`; `ok`-Ergebnis schlank (Zone/Gebühr über `orders` lesen).
8. `orders.delivery_zone_id` bei `delivery` **nicht** NOT NULL (Q22-Pfad offenhalten).

**Bauschritte:** B1 Schemas (`DeliveryZone`, `DeliveryZoneArea`, `OpeningHours`, `Closure`, `DeliveryAddress`; `CreateOrderInput` als **diskriminierte Union** auf `order_type`; vier neue Fehlerwerte) · B2 Migration `0003` (vier Tabellen RLS ENABLE+FORCE, Grants SELECT, CHECKs Wochentag 0–6/Beträge ≥ 0/`closures.kind`, NULL-sicherer Unique `(tenant_id, postal_code, coalesce(district,''))`; `orders` + nullable `delivery_zone_id`/`delivery_fee_cents`; `order_customer_details` + `delivery_*`; FKs `NOT VALID` Muster 0002) · B3 reine Logik (`resolveDeliveryZone`, `isOpenAt`, `order-pricing` um Gebühr/Mindestbestellwert) · B4 `createOrder`-Zweig `delivery` (Verzweigung nur an `order_type`, nie an `channel`) · B5 Seed-Helfer, `pnpm demo:ap020`.

**Tests zuerst:** `create-order` (Union: Adresse Pflicht/verboten), `zone-assignment` (eine Zone, PLZ-only, keine → `none`, zwei gleicher Spezifität → `ambiguous`, spezifischer gewinnt, Normalisierung), `opening-hours-rule` (zwei Fenster, über Mitternacht, Ruhetag, Sonderzeit, Grenzen), `-delivery` (FA-01-T1), `-outside-area` (FA-01-T14/FA-05-T9/FA-17-T11), `-below-min` (Gebühr zählt nicht, FA-01-T16/FA-17-T3), `-min-boundary` (exakt = Mindestwert → ok), `-closed`, `-unavailable`, `-cutoff`, `-address-frozen` (Adresse nur in `order_customer_details`, nie im Ereignis), `delivery-zones-tenant-isolation`, `order-rls-grants`, Ledger 0003.

**Risiken:** falsche/mehrdeutige Zone (→ reine Funktion, Unique-Index); Mitternacht/Zeitzone (→ reine Funktion, Tests); Gebühr im Mindestwert-Vergleich; Adresse im Ereignis (→ Whitelist); Scope-Creep; Mandantenleck (→ RLS/Grants).

**Folgeaufgaben:** S1 Steuersatz der Liefergebühr; Pflegebefehle Zonen/Öffnungszeiten inkl. Cutoff-Validierung (FA-18-T12); Q22-Ausnahmepfad (FA-05-Scheibe); K5/FA-17/FA-18-Fußnoten.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-06), **Sirat hat freigegeben** am 2026-10-06 — Entscheidungen: PLZ erst Deutschland (5-stellig, Format nicht fest verdrahtet); Zonen-Matchregel **„genauere gewinnt"**; `[open, close)`, `delivery_unavailable`, Gebühr/Mindestwert nullable
- [x] 2 · Testen zuerst — `tdd-guide` 2026-10-06: Tests waren rot (Jarvis nachgeprüft): fehlende Exporte/Union-Variante, Tabellen fehlen. Festgelegt (K5 sagt nur „0–6"): **`weekday` 0 = Sonntag … 6 = Samstag** (JS-Konvention) → K5-Fußnote; `resolveDeliveryZone`/`isOpenAt` nehmen schlanke Domänenformen, Zeiten `HH:MM`, Daten `YYYY-MM-DD`; Alt-Test „delivery ungültig" ersetzt (Anforderung geändert)
- [x] 3 · Bauen — Tests grün, depcruise grün, `drizzle-kit check` fine, `pnpm demo:ap020` zeigt die vier Fälle. Drei Testdefekte behoben (kein Produktionsverhalten geändert): pg-`date`-Vergleich über `business_date::text`; Alt-Test `create-order-pickup` nutzt `CreateOrderResult` aus `@fluvo/core` (Fehler-Union gewachsen). Abweichungen: `NOT VALID` auch am FK `orders → delivery_zones`; CHECK `closures.date_to >= date_from`, Indizes `(tenant_id, weekday)`/`(tenant_id, date_from)`; `time-of-day.ts` aus `business-date.ts` herausgezogen
- [x] 4 · Prüfen — Runden ohne Vorwissen, Blocker: keine; kein Datenleck (8 Angriffswege dicht), Adresse strikt Klasse a, Ereignis personenfrei. Sollte umgesetzt (R1 → zurück nach 2/3): Unique-Index auf Zonen-Sätzen **normalisiert** (roh ließ „Mitte"/„mitte " durch), NFC beim Ortsteil, `ClosureSchema` als diskriminierte Union + DB-CHECK-Kopplung, Hilfstypen aus Schemas, eine Uhrzeit-Regel statt zwei Regexe, `closures` nur im Datumsbereich lesen, Test für fremde Zonen-ID, Grenzfall-Tests (leere Öffnungszeiten, 00:00, Sonderzeit über Mitternacht), Test-PLZ `10115` → `99901`. Rechtsfrage (Anwalt): zählt der Zonenbezug im 10-Jahres-Beleg als Personenbezug?
- [x] 5 · Verifizieren — 2026-10-06: typecheck 0, Prettier, depcruise grün, `drizzle-kit check` fine, kein Lint-Skript (Abweichung AP-017); **unit 238/238, db 206/206**; Abdeckung (db-Lauf) 89 % Zeilen / 82 % Zweige, `create-order.ts` 93 %, `zone-assignment.ts`/`opening-hours-rule.ts` 100 % Zeilen; Pflichtbereiche getestet: Preise/Summen (Gebühr in Summe, Mindestwert ohne Gebühr, Grenze exakt), `createOrder` delivery, Zwei-Tenant je der vier Tabellen und fremde Zonen-ID, Zeitgrenzen (Mitternacht, 00:00, Sonderzeit, Ruhetag, Cutoff), Event personenfrei (Adresse/PLZ auch nicht als Teilstring); `pnpm audit --prod` 0; `security-reviewer` 0 Blocker (kein ReDoS, Index nicht injizierbar, Datumsfilter parametrisiert). Abweichungen benannt und von Sirat akzeptiert (siehe Ergebnis)
- [x] 6 · Vorführen und Sichern — **Sirat hat die Vorführung bestätigt am 2026-10-07** (`pnpm demo:ap020`, vier Fälle: in Zone 15,90 € + 2,50 € = 18,40 €; außerhalb; unter Mindestwert; geschlossen — genau eine Bestellung, Ereignis personenfrei). Doku und Skill nachgezogen (`doc-updater`, `code-erklaerer`)

## Braucht von Sirat

- ~~Freigabe, Code-Ansage, PLZ-Format, Matchregel~~ — von Sirat entschieden am 2026-10-06 (Deutschland zuerst; genauere gewinnt)
- Für die Steuerberaterin (S1): Steuersatz der Liefergebühr — folgt sie der Hauptleistung, muss die enthaltene USt der Gebühr je Beleg gespeichert werden?
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

**Entstanden:** `createOrder` nimmt Lieferbestellungen an — Zone deterministisch über PLZ + Ortsteil („genauere gewinnt"), Liefergebühr in der Summe, Mindestbestellwert gegen den Warenwert ohne Gebühr, Öffnungszeit/Ruhetag in der Zeitzone des Restaurants mit hereingereichter Uhr. Vier typisierte Ablehnungen (`outside_delivery_area`, `below_minimum_order`, `closed`, `delivery_unavailable`), nichts davon schreibt. Neue Klasse-c-Tabellen `delivery_zones`, `delivery_zone_areas`, `opening_hours`, `closures` (Migration `0003`, RLS, Laufzeitrolle nur SELECT); Lieferadresse nur in `order_customer_details`, nie im Ereignis. Reine Funktionen `resolveDeliveryZone`, `isOpenAt`.

**Akzeptierte Abweichungen:** (1) Steuersatz der Liefergebühr offen (S1) — Gebühr reiner Betrag, Steuerspalten später additiv; (2) Unique-Index kann NFC/ß/İ nicht abbilden — Kern bleibt letzte Instanz (mehrdeutig → Ablehnung, nie raten), Restlücke dokumentiert; (3) `OrderSchema`/`OrderCustomerDetailsSchema` ohne `delivery_*`-Lesefelder, bis ein Lesepfad existiert; (4) Fehlpflege (keine Öffnungszeiten, Zone ohne Gebühr) zeigt sich bis zum Pflegebefehl nur als Ablehnung beim Kunden, nie still; (5) Tenant-Zeitzone/Cutoff erst beim Tenant-Schreibbefehl validiert; (6) aus AP-017: kein Lint, keine TLS lokal.

**Offene Reste:** Steuersatz der Liefergebühr (S1); Rechtsfrage Zonenbezug im 10-Jahres-Beleg (Anwalt); Pflegebefehle für Zonen/Zeiten (mit der Oberfläche) inkl. Cutoff-Validierung (FA-18-T12); Q22-Ausnahmepfad. Nächste Scheibe: AP-021.

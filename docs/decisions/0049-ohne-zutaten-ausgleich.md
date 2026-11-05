# 0049 · „Ohne"-Zutaten mit Ausgleich je Gericht und Zutat (AP-075/AP-094)

- **Status:** angenommen (2026-11-05) — Sirat hat die Bau-Kette am 2026-11-05 ohne weitere Freigabe angesagt (AP-060).
- **Datum:** 2026-11-05
- **Stufe:** [STACK] — technische Umsetzung von Q62 (Variante A) und Sirats Entscheidung vom 2026-11-05 innerhalb von [FEST] Regel 3 (ein Eingang), Regel 5 (Preise rechnet der Server, Daten sind Daten), Regel 6 (tenant_id + RLS), Regel 7 (Beleg nur anfügen), Regel 9 (eine Speisekarte) und ADR 0019 (fachliche Werte als Einstellung je Restaurant), ADR 0040 (eine Rechnung), ADR 0048 (Gesamtpreis von Hand). **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Produktregel Sirat (2026-11-04 Variante A; 2026-11-05 „je Gericht und je Zutat"); technische Form `architect`.

## Anlass

Die Annahme soll im Positionsblatt Zutaten weglassen („− Champignons, + Zwiebeln"). Sirat hat entschieden: reines Weglassen macht nicht billiger (Q62 A); eine weggelassene Zutat gleicht hinzugefügte Extras aus, höchstens bis zu deren Wert. Zutatenliste und Ausgleich legt der Inhaber je Gericht und je Zutat fest (Pizza: „fällt eine Zutat weg und kommt eine andere dazu, kein Aufschlag"; bei anderer Zutat/anderem Gericht anders). Offen war die Form im Datenmodell, in der Rechnung, im Eingang und im eingefrorenen Beleg — ohne zweite Preis-Wahrheit, ohne Rechnen im Client, ohne Trennung von Vorschau und `createOrder`.

## Entscheidung

1. **Zutaten als Stammdaten je Gericht.** Neue Tabelle `menu_item_ingredients` (Klasse c): `id`, `tenant_id`, `item_id`, `name`, `credit_cents integer NOT NULL DEFAULT 0` (CHECK `>= 0`), `sort_order`, `archived_at`. FKs `(tenant_id)→tenants` und `(tenant_id, item_id)→menu_items(tenant_id,id)`; `unique (tenant_id, item_id, id)`; `index (tenant_id, item_id)`. „Entfernen" = archivieren (wie `menu_options`). `tenant_id` + RLS-Policy in derselben Migration. Der Ausgleich ist **ein flacher Wert je (Gericht, Zutat)**, auch 0; keine Kopplung an ein gleichnamiges Extra (anders als der frühere Prototyp). Nichts festgelegt (keine Zeile) heißt kein Ausgleich.
2. **Rechnung an einer Stelle.** In `order-pricing.ts` ist der effektive Stückpreis `Variantenpreis + Σ Aufpreise − Ausgleich` mit `Ausgleich = min(Σ credit_cents der weggelassenen Zutaten, Σ Aufpreise der Extras der gewählten Größe)`. Der Preis fällt nie unter den Variantenpreis. Der flache Ausgleich ist größenunabhängig; die Größenabhängigkeit entsteht allein über die Kappung gegen die größenabhängigen Aufpreise.
3. **Eine Rechnung, ein Eingang (ADR 0040, Regel 3).** Der Ausgleich lebt in den gemeinsamen Bausteinen `resolveOrderLines` (neue `resolveLineRemovals`) und `freezeOrderLines`; `quoteOrder`/Vorschau, `createOrder` und `amendOrder` rechnen damit identisch. `CreateOrderItemSchema` (auch von `amendOrder` genutzt) bekommt optional `removed_ingredient_ids: uuid[]` (Obergrenze, duplikatfrei) — nur die Auswahl, nie den Betrag. Die KI nutzt später denselben Eingang; das Function-Call-Schema bekommt das Feld erst mit der Voice-Scheibe (Regel 5/11).
4. **Server lehnt ab (`not_found`), wie bei Extras:** unbekannte/fremde Zutat (per RLS unsichtbar), Zutat eines anderen Gerichts (über `item_id` gebunden), archivierte Zutat. Treffer-Zahl ≠ Eingabe-Zahl → `not_found`. Keine Variantenbindung nötig.
5. **Eingefroren in `order_items` (append-only, GoBD/Regel 7).** Additiv: `removals_snapshot jsonb NOT NULL DEFAULT '[]'` (`{name, credit_cents}` je weggelassene Zutat, deterministisch sortiert) und `credit_cents integer NOT NULL DEFAULT 0` (CHECK `>= 0`; der gekappte, tatsächlich abgezogene Ausgleich je Stück). Damit bleibt `line_total = (unit_price + Σ Aufpreis − credit) × quantity` selbsttragend nachrechenbar, ohne die Kappungsregel erneut auszuführen. `RevisionLine`, `revisionLinesFrom`, `writeOrderRevision`, `readRevisionLines` führen beide Felder; der Kopier-Pfad von `amendOrder` behält sie.
6. **Menü-Leseweg (`GET /api/menu`).** `OrderingMenuItem` bekommt `ingredients: {id, name, credit_cents}[]` (fünfte Abfrage in `readOrderingMenu`, je Artikel gruppiert, archivierte Zutaten/Artikel gefiltert). Eine kaputt gepflegte Zutat fällt einzeln heraus (`incomplete`-Grund `invalid_ingredient`, Muster `invalid_option`). `credit_cents` ist nur Anzeige; der zahlbare Betrag kommt immer aus der Server-Vorschau (Regel 5).
7. **Wechselwirkungen.** Stück-Aufteilung (AP-075): je Stück eine Zeile mit eigenen Weglassungen, Ausgleich je Zeile. Gesamtpreis von Hand (ADR 0048): der Ausgleich verändert nur die berechnete Summe; `manual_total_cents` bleibt der unabhängige zahlbare Betrag. Ändern (AP-071): dessen Ändern-Ansicht nutzt Positionsblatt und `amendOrder` unverändert weiter; `expected_revision` und `changeOrderNote` sind davon unberührt — die „Ohne"-Felder reisen über die schon genutzten Bausteine mit.
8. **Pflege-Seite.** Anlegen/Ändern/Entfernen der Zutaten und das Setzen des Ausgleichs ist AP-094 (Inhaberbereich): nur Rolle Inhaber schreibt, jede Änderung als Protokoll-Ereignis (ADR 0019), bestehende Bestellungen unverändert. Diese Migration setzt für `fluvo_app` zunächst `SELECT`; die Schreib-Grants kommen mit AP-094.
9. **Migration.** Nächste freie Nummer 0019, additiv: neue Tabelle + RLS + Grants, `ALTER order_items` um zwei Spalten mit Defaults. Keine eingecheckte Migration wird geändert. Der `order_items`-CHECK (`credit_cents >= 0`) läuft mit **normalem `ADD CONSTRAINT`** (nicht `NOT VALID` wie die beiden FKs der neuen Tabelle): der Migrations-Runner führt die Spalte mit Default und den CHECK in **einer Transaktion** aus, die bestehenden Zeilen tragen den Default und bestehen die Prüfung.
10. **Lese- und Beleg-Formen.** `removals_snapshot` und `credit_cents` sind in den Schemas (`OrderItemSchema`, Detail-Position) **Pflicht ohne Vorgabewert** — anders als die DB-Defaults, weil ein fehlender Wert sonst still zu 0 würde. Die Beleg-Formen rechnen `line_total` nach (`refineFrozenLineTotal`: `(unit_price + Σ Aufpreis − credit) × quantity`) und prüfen, dass der Ausgleich die Extras nicht übersteigt (`refineCreditWithinExtras`); die Kappung selbst bleibt allein im Kern (`creditCentsOf`/`freezeOrderLines`).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Flacher Ausgleich je (Gericht, Zutat), Kappung gegen Extras der Größe (gewählt)** | Sirats Wortlaut; wenige bewegliche Teile; eine Rechnung, ein Eingang; Beleg selbsttragend | exakte Punktlandung „netto 0" nur bei einer Größe garantiert |
| Ausgleich je (Gericht, Zutat, Variante) | exakter Ausgleich je Größe | mehr Pflege und eine Dimension mehr; über Sirats Entscheidung hinaus |
| Ausgleich aus gleichnamigem Extra ableiten (alter Prototyp) | keine neue Pflege | zweite Wahrheit, Kopplung Zutat↔Extra, widerspricht „Inhaber legt je Zutat fest" |
| „Ohne" nur als Positionsnotiz | kein Schema | kein deterministischer Preis (Regel 5), nicht auswertbar, kein Beleg |
| Ausgleich im Client rechnen | eine Runde weniger | Verstoß gegen Regel 5 |

## Prüfung gegen die zehn Regeln

Regel 3 (ein Eingang, keine Kanalweiche), 5 (Server rechnet, Inhaber-Wert ist Daten), 6 (tenant_id + RLS, Zwei-Tenant-Test), 7 (order_items nur anfügen, Ausgleich eingefroren), 9 (eine Karte, Leseweg aus der API), 1 (kein neuer Dienst, keine neue Abhängigkeit) — alle eingehalten.

## Folgen

- Tests zuerst: Schema (duplikatfrei, Obergrenze, Akteur unberührt), Kern-Unit (Kappung, reines Weglassen = kein Abzug, je Größe), DB gegen `fluvo_app` (Einfrieren, `not_found`-Fälle, Zwei-Tenant, Kopier-Pfad `amendOrder`), Leseweg (Zutaten, `invalid_ingredient`).
- Nachzuziehen (`doc-updater`, mit dem Code): Datenwörterbuch (neue Tabelle + Spalten), FA-12, K5, Q62-Zeile, AP-075/AP-094, Code-Übersicht, Skill `fluvo-core-domain`.

## Wann neu bewerten

- Wenn Sirat je Größe exakt ausgleichen will → Ausgleich je (Gericht, Zutat, Variante), eine Spalte mehr, additiv.
- Wenn eine Zutat an ein Extra gekoppelt werden soll (automatischer Ausgleich) → eigener Entwurf.
- Wenn die Steuerberaterin den Ausgleich fiskalisch als Rabattzeile verlangt (Bezug ADR 0048 §9, Q82).

# AP-065 · Übersicht-Leseweg: offene und erledigte Bestellungen, Detail

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-20 · **Zuletzt geändert:** 2026-10-20
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** fertig
- **Rang:** 2.6 — Notwendigkeit: ohne Lesewege für Bestellungen bleibt die Übersicht der Annahme leer (AP-066)
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-20 · **Fertig am:** 2026-10-21

## Ziel

> Als Aushilfe an der Annahme will ich alle offenen und die heute erledigten Bestellungen meines Restaurants mit den echten Angaben sehen und eine Bestellung im Detail öffnen können, damit ich weiß, was gerade zu tun ist.

Der Server bekommt die Lesewege, die die Bestellübersicht braucht: offene Bestellungen des Geschäftstags, „Erledigt heute“ und eine Bestellung im Detail (Kopf, Positionen der aktuellen Fassung mit Artikelnummer und Notiz, Kundendaten mit Adresse, Liefergebühr mit Zone, Grund bei Storno). Noch ohne Oberfläche; die folgt mit AP-066.

**Vorführung:** `pnpm demo` zeigt die Listen „offen“ und „erledigt heute“ und eine Bestellung im Detail mit echten Feldern; eine Bestellung eines anderen Restaurants taucht nie auf, auch nicht über ihre ID.

## Einordnung

- **Berührt:** [FEST] Regel 4 (Zustände vom Server), Regel 5 (Beträge vom Server), Regel 6 (Mandantentrennung doppelt), Regel 7 (Event-Log nur lesen), Regel 8 (keine Personendaten in Logs und URLs) · ADR 0025 (Rollen), ADR 0033 (ohne Geld), ADR 0035 (`/api`) · K3 (Zustände), K5 (Datenmodell) · Q10 (Personendaten)
- **Business Brain:** —
- **Lücken aus AP-060:** L30 (offene Bestellungen), L31 („Erledigt heute“), L32 (Detail), L33 (Lieferadresse), L34 (Artikelnummer und Positionsnotiz), L35 (Liefergebühr mit Zone), N4-02 (Grund bei Storno)
- **Nicht Teil dieses Pakets:** Oberfläche der Übersicht (AP-066), Live-Meldung (AP-067), Quittieren (AP-068), zugesagte Uhrzeit (L37, nicht im Epic)

## Abnahmekriterien

- [x] Liste der offenen Bestellungen des Geschäftstags mit den Feldern, die Übersicht und Jetzt-Leiste brauchen; Zwei-Tenant-Test.
- [x] Liste „Erledigt heute“ (Endzustände mit Endzeit, Grund bei Storno und „nie abgeholt“); Zwei-Tenant-Test.
- [x] Eine Bestellung im Detail: aktuelle Fassung mit Positionen, Artikelnummer, Notiz, Kundendaten mit Adresse, Liefergebühr mit Zonenname; fremde ID gibt dieselbe Antwort wie eine unbekannte; Zwei-Tenant-Test.
- [x] Beträge, Zustände und Gründe kommen nur vom Server; keine Personendaten in Logs, URLs oder Fehlermeldungen — mit Test belegt.
- [x] `pnpm check` grün; `pnpm demo` zeigt die Vorführung.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Lese-Schemas, Datenumfang je Liste, Index |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | `tenant-isolation-guard`, `database-reviewer`, `security-reviewer` | Mandantentrennung, Abfragen, Rechte |
| 4 | `compliance-guard`, `type-design-analyzer` | Personendaten, neue Schemas |
| 5 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan mit `planner` und `architect`, Sirats Freigabe.
2. Tests zuerst, dann bauen im TDD-Ablauf.
3. `/review`, `/verify`, Vorführung mit `pnpm demo`, `/handoff`.

## Plan (Phase 1, 2026-10-20)

Erstellt von `planner`, geprüft von `architect`: hält, kein [FEST]-Verstoß, keine [STACK]-Abweichung, kein neuer ADR nötig (gedeckt durch ADR 0016, 0021, 0022 und K5). Felder genau nach den Prototypen `annahme-uebersicht` und `annahme-heute`.

| Schritt | Inhalt | Tests (zuerst rot) |
|---|---|---|
| S1 | Migration: `order_items.item_number_snapshot` (nullable, eingefroren, Recht nur SELECT/INSERT); alte Bestellungen bleiben ohne | Strukturtest, Rechte-Matrix |
| S2 | Artikelnummer beim Anlegen und Ändern einfrieren (`createOrder`, `amendOrder` inkl. Kopie) | Kern-DB-Tests |
| S3 | Lese-Schemas `packages/schemas/src/http/order-reads.ts`; eigenes Detail-Schema mit Adresse (`OrderCustomerDetailsSchema` bleibt adressfrei, Kommentar dort nachziehen) | Schema-Tests |
| S4 | Kern-Leser: Bestellungen des Geschäftstags „offen“ und „erledigt“, Detail; Endzeit und Grund aus `order_events` (nur lesen, jüngstes Endereignis) | Zwei-Tenant-Tests, gleiche 404 für fremd und unbekannt, Grund aus dem richtigen Ereignis, nur heute |
| S5 | Routen `GET /api/orders?view=open|done` (Pflicht, sonst 400) und `GET /api/orders/:id`; Antwort vor dem Senden gegen das Schema geprüft | API-Zwei-Tenant-Tests, 400, 404 |
| S6 | Logs und Fehler ohne Personendaten | `logger-no-pii.db.test.ts` erweitert |
| S7 | Testdaten und `pnpm demo`: KI-Bestellung, Endzustände, Lieferung mit Adresse und Zone | `pnpm demo` |

**Felder:** offen — Nummer, Art, Kanal, quittiert, Eingang, Name, Summe, Adresszeile (Straße, Hausnummer, Ort), Vorbestellung. Erledigt — zusätzlich Endzustand, Endzeit, Grund als Code (nie der Freitext). Detail — Positionen der aktuellen Fassung mit Artikelnummer und Notiz, Kunde mit Adresse, Etage, Telefon und Bestellnotiz, Liefergebühr mit Zonenname, Summen. Annahme und Inhaber lesen gleich. Geschäftstag aus Serveruhr und Restaurant-Zeitzone. Kein Blättern, Obergrenze 500.

Wächter in Phase 4: `tenant-isolation-guard`, `database-reviewer` (Endzeit-Lesung ohne N+1), `security-reviewer`, `compliance-guard` (braucht die offene Liste die Straße?), `type-design-analyzer`, `silent-failure-hunter`, `code-reviewer`.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, geprüft von `architect`: hält, kein neuer ADR), **Sirat hat freigegeben** am 2026-10-20 mit allen Empfehlungen (Artikelnummer einfrieren, Name und Adresszeile in der Liste, Endzeit und Grund aus dem Ereignis-Protokoll, `view` Pflicht)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (2026-10-20, `tdd-guide`, von Jarvis nachgeprüft): 41 rot (Spalte, Schemas, Leser und Routen fehlen; Testdaten ohne KI-Bestellung und `ended_unpaid`), bestehende Fälle grün; neu `order-item-number-snapshot-structure`, `create-/amend-order-item-number-frozen`, `schemas/order-reads`, `core/order-reads`, `api/orders-reads`; erweitert `grants-matrix`, `logger-no-pii`, `seed`. Festgelegt: ungültige ID gibt 404 wie fremd und unbekannt
- [x] 3 · Bauen — Tests grün (2026-10-20, von Jarvis nachgeprüft): `pnpm check` grün (823 Unit und Oberfläche, 937 DB + 11 übersprungen), `pnpm test:e2e` 11/11, `pnpm demo` grün (Abschnitt 20); Migration `0014_complete_ben_parker.sql`; keine neue Abhängigkeit. Einmal schlug beim ersten Lauf ein Unit-Test fehl, in 13 weiteren Läufen nicht reproduzierbar (vermutlich zeitgleicher Lauf des Bau-Agenten, nicht belegt) — an die Prüfer weitergegeben
- [x] 4 · Prüfen — `/review` (2026-10-20) ohne Vorwissen durch `code-reviewer`, `tenant-isolation-guard`, `database-reviewer` (EXPLAIN: Indizes greifen, kein N+1), `security-reviewer`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter`: **Blocker keine.** Wichtig: Detail zeigt unstimmige Bestellungen still mit leeren Feldern; Schema lässt unmögliche Kombinationen zu (Lieferung ↔ Bestellart, Grund und Endzeit ↔ Status); ein API-Test nutzt die echte Uhr. **Zurück nach Phase 2/3** auf Sirats Ansage (2026-10-20), dazu Artikelnummer als Pflichtangabe, Endzustände aus `TERMINAL_STATES` abgeleitet. Entscheidungen Sirat 2026-10-20: (A) die offene Liste zeigt alle noch offenen Bestellungen mit Geschäftstag, nicht nur heute; „Erledigt heute“ bleibt auf heute; (B) keine Postleitzahl in den Listen, nur im Detail. Stehen gelassen: Obergrenze 500 ohne Blättern, Lese-Routen ohne Drossel (Q52), zusammengesetzter Index, restaurant-eigene Gründe später. **Zweite Runde** (`silent-failure-hunter`, `type-design-analyzer`, `code-reviewer`, `architect`): Blocker keine, Befunde geschlossen, A und B richtig umgesetzt, passt zu K3/FA-16. Weitere Entscheidungen Sirat 2026-10-21: (C) „Erledigt heute“ = heute beendet (Zeitpunkt des Endereignisses im heutigen Geschäftstag), damit eine am Vortag angelegte, heute beendete Bestellung nicht aus beiden Listen fällt; (D) eine unstimmige Bestellung legt die Liste nicht lahm — sie erscheint als markierter Eintrag „unvollständig“ ohne Personendaten, der Fehler wird geloggt; das Detail bleibt bei 500. Dazu: Test für D, Hinweis „gekürzt“ bei mehr als 500 Einträgen. **Dritte Runde** (`database-reviewer` mit Messung bei 36.000 beendeten Bestellungen: 163 ms je Aufruf, linear mit der Historie; `code-reviewer`; `silent-failure-hunter`): Blocker keine. Entscheidung Sirat 2026-10-21: Variante A — „Erledigt heute“ geht vom Ereignis-Protokoll aus, neuer Teilindex auf `order_events(tenant_id, occurred_at)` für Endereignisse (Migration, kein ADR); Endzustände ohne Endereignis („unvollständig“) nur aus dem heutigen Geschäftstag. Dazu Tests: Endzeit zurücklesen statt echter Uhr, Zeitumstellung (23- und 25-Stunden-Tag), „unvollständig“ in „Erledigt heute“. Für AP-066 vorgemerkt: die App zeigt „unvollständig“ und „gekürzt“ sichtbar an. Schlussprüfung `database-reviewer` (Index greift, 1,4 ms bei einem Jahr Historie, „letztes Endereignis zählt“ in allen Fällen richtig) und `tenant-isolation-guard` (kein Leck; fehlender Zwei-Tenant-Test für „Erledigt heute“ nachgezogen, Rot-Nachweis durch absichtlich falschen Mandanten im Test)
- [x] 5 · Verifizieren — 2026-10-21: `pnpm check` grün (842 Unit, 950 DB + 11 übersprungen, Prozess-Spuren 0), `pnpm test:e2e` 11/11, `pnpm demo` grün, `pnpm audit --prod` ohne Befund; Abdeckung Lese-Schemas 98 %, Geschäftstag 91 %, Kern-Leser über DB-Tests (zählen nicht in die Unit-Abdeckung); Migrationen `0014` (Artikelnummer) und `0015` (Teilindex); `security-reviewer` auf den Endstand: keine Blocker. Benannte Abweichungen: (1) Fehler-Log je unvollständiger Bestellung bei jedem Abruf — wird laut, sobald die Übersicht regelmäßig neu lädt (AP-066/067); (2) bei mehr als 500 offenen Bestellungen werden die neuesten abgeschnitten (Sortierung älteste zuerst); (3) Index `0015` ohne `CONCURRENTLY` — vor echtem Datenbestand anderen Weg wählen; (4) sporadische Testfehler nur bei parallelen Läufen auf der gemeinsamen lokalen Datenbank — **von Sirat akzeptiert am 2026-10-21**; (1) und (2) werden in AP-066 gelöst
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-10-21 (`pnpm demo` Abschnitt 20: offene Liste über alle Tage mit Geschäftstag, „Erledigt heute“ mit Endzustand und Grund-Code, Detail einer Lieferung mit Zone und Summe, fremde Bestellung 404); Doku über `doc-updater` und `code-erklaerer`

## Braucht von Sirat

- ~~Freigabe des Plans~~ — **freigegeben von Sirat am 2026-10-20** mit allen Empfehlungen.

## Ergebnis

Server-Lesewege für die Bestellübersicht: `GET /api/orders?view=open` (alle offenen Bestellungen über alle Geschäftstage, je mit Geschäftstag), `GET /api/orders?view=done` („Erledigt heute“ = heute beendet, vom Ereignis-Protokoll aus über den Teilindex `order_events_tenant_end_occurred_idx`) und `GET /api/orders/:id` (Detail der aktuellen Fassung mit Artikelnummer, Notiz, Adresse, Zone). Unstimmige Bestellungen erscheinen in den Listen als „unvollständig“ (ohne Personendaten, geloggt), im Detail als 500; Antworten werden vor dem Senden gegen strenge Schemas geprüft, die unmögliche Kombinationen ausschließen; `truncated` bei mehr als 500. Artikelnummer wird in jeder Bestellposition eingefroren. Migrationen `0014_complete_ben_parker.sql`, `0015_past_echo.sql`. Neu: `packages/core/src/order-reads.ts`, `packages/schemas/src/http/order-reads.ts`, `businessDayBoundsUtc` in `packages/core/src/business-date.ts`.

**Offen für AP-066:** „unvollständig“ und „gekürzt“ in der App sichtbar machen; Log je unvollständiger Bestellung nur einmal und niedriger, sobald neu geladen wird; bei Kürzung die neuesten behalten. **Vor echtem Betrieb:** Index ohne `CONCURRENTLY` anders anlegen. **Lehre:** DB-Tests, `pnpm seed`, `pnpm demo` und Ende-zu-Ende teilen eine lokale Datenbank — nie parallel laufen lassen.

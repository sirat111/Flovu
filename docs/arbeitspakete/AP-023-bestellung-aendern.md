# AP-023 · Scheibe 7: Bestellung ändern — Positionen, Bestellart, Fassungen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-08
- **Herkunft:** Vorschlag Jarvis (Lücke aus Kreuzverhör K3 Runde 56 und K5 Runde 57)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-08
- **Phase:** fertig
- **Rang:** 4.7 — Notwendigkeit: Änderungen sind Alltag (FA-11); Modell steht seit Runde 57, Bau nach den Scheiben 1–6
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-08 · **Fertig am:** 2026-10-08

## Ziel

> Als Annahme-Kraft will ich eine offene Bestellung ändern — Position tauschen, ergänzen, Bestellart wechseln —, wobei der Server neu rechnet und die alte Fassung nachweisbar bleibt, damit Korrekturen schnell gehen und der Beleg trotzdem stimmt.

Größe: 3–4 Tage. Abhängig von: AP-019, AP-020, AP-021 (nutzt deren Preis-, Zonen- und Variantenlogik).

**Vorführung:** Ein Demo-Skript ändert eine Lieferung in eine Abholung und tauscht eine Position. Die Ausgabe zeigt Fassung 1 und Fassung 2 der Positionen nebeneinander, die neu gerechnete Summe ohne Liefergebühr und ein Ereignis `order.amended` mit alter und neuer Summe. Eine Änderung nach erfasster Zahlung wird abgelehnt.

## Einordnung

- **Berührt:** [FEST] Regel 4 (kein Statuswechsel durch Änderung), Regel 5 (Server rechnet), Regel 7 (Event-Log) · K3 Runde 56 (Bestellartwechsel), K5 Runde 57 (Fassungen) · [OFFEN] Q3 (Änderung nach Zahlung, Steuerberaterin)
- **Business Brain:** —
- **Grundlage:** K3, K5, FA-11
- **Nicht Teil dieses Pakets:** Änderung nach erfasster Zahlung (Q3), geänderter Bon (kommt mit der Druck-Stufe), Oberfläche

## Abnahmekriterien

- [x] (geprüft: `order-revisions-append-only`, `order-status-update-grants`, `amend-order-positions`) `order_items` werden nie überschrieben oder gelöscht; eine Änderung legt eine neue Fassung an, `orders.current_revision` zeigt auf die gültige
- [x] (geprüft: `amend-right.test`, `amend-order-guard`) Änderung nur, solange die Bestellung offen ist und keine Zahlung erfasst ist; sonst typisiertes Ergebnis „nicht änderbar"
- [x] (geprüft: `amend-order-type-switch`, `amend-order-minimum-warning` — Mindestbestellwert ist bei Änderung **Warnung**, nicht Ablehnung, FA-11-T17) Bestellartwechsel: Lieferung → Abholung entfernt die Liefergebühr; Abholung → Lieferung prüft Zone und Mindestbestellwert neu, Ablehnung als typisiertes Ergebnis
- [x] (geprüft: `amend-order-positions`, Status bleibt `received`; „Endübergänge nutzen aktuelle Bestellart" ergibt sich aus dem Kopf, eigener Test folgt mit der Oberflächen-Scheibe) Jede Änderung schreibt `order.amended` mit alter und neuer Summe; kein Statuswechsel; Endübergänge nutzen die aktuelle Bestellart
- [x] (geprüft: `amend-order-two-tenant`, `reprint-decision` Zwei-Tenant, `order-revisions` Cross-Tenant-FK, `amend-order-idempotency`, `amend-order-concurrency`) Zwei-Tenant-Test für die neuen Abfragen; Idempotenz bei doppelter Änderung
- [x] (teilweise: Ereignis-Befehl `recordReprintDecision` geprüft in `reprint-decision.db.test`; der **nicht wegklickbare Hinweis** ist Oberfläche und kommt mit der Druck-/UI-Stufe, Druckzustand bis dahin Parameter — ADR 0022 Punkt 9) Ändert sich der Betrag einer Lieferung mit bereits gedrucktem Bon: nicht wegklickbarer Hinweis; Wahl `printed | driver_informed` als Ereignis `order.reprint_decision` (actor-ID, von/nach-Summe, personenfrei) — FA-11 Runde 64 (Tests FA-11-T29, FA-06-T19)
- [x] (Befund: Hinweislogik ist Oberfläche; der Befehl schreibt nur, wenn aufgerufen — als Kommentar in `reprint-decision.db.test` festgehalten) Ohne Betragsänderung bzw. bei Abholung/Mitnehmen kein Pflicht-Hinweis, geänderter Bon nur auf Anforderung (FA-11-T30)
- [x] (geprüft: `cancel-order-fa11.db.test` auf bestehendes `cancelOrder` aus AP-022, kein neuer Code) Storno bis zum Tagesabschluss (`business_day_closings`) des Fälligkeitstags, danach abgelehnt; nach Zahlung nur Inhaber (FA-11-T32)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte innerhalb der Scheibe |
| 2 | `tdd-guide` + `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst aus FA-11 und den K3-/K5-Testszenarien von Runde 56/57 |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect` parallel, ADR 0022), **Sirat hat freigegeben** am 2026-10-08
- [x] 2 · Testen zuerst — 18 Testdateien (`tdd-guide`), von Jarvis nachgeprüft 2026-10-08: unit 24 rot / 422 grün (nur die 4 neuen Dateien), db 36 rot / 313 grün — Gründe: `amendOrder`/`recordReprintDecision` nicht implementiert, Tabelle `order_revisions` fehlt, Grants fehlen (Beleg-Test nach ADR 0022 umformuliert)
- [x] 3 · Bauen — B1–B6 umgesetzt; von Jarvis nachgeprüft 2026-10-08: typecheck grün, unit 446/446, db 353/353, depcruise 224 Module sauber, `pnpm demo:ap023` Exit 0; keine Hook-Blockade
- [x] 4 · Prüfen — Runde 1 (2026-10-08, sechs Reviewer ohne Vorwissen: `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter`): 1 Blocker (fehlender Zwei-Tenant-Test `recordReprintDecision`) + 9 Sollte/Kann, alle behoben (Idempotenz-Vorabprüfung auf Bestellung/Typ eingegrenzt und laut bei Fremdschlüssel; Warnung beim Replay aus `order_revisions` abgeleitet; `idempotency_key` bei Reprint Pflicht; `to_total_cents` serverseitig; Obergrenze nach Gebühr; Cross-Tenant-FK-Test; redundanter Index entfernt → Migration `0006_lucky_spiral`). Runde 2 (`code-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard` frisch): 0 Blocker; 2 Sollte behoben (`deriveWarnings` wirft bei Invariantenbruch; Limit-Prüfung auch im Kopier-Pfad). Blocker: keine
- [x] 5 · Verifizieren — `/verify` 2026-10-08 (von Jarvis ausgeführt): typecheck 0 · Prettier sauber · depcruise 0 (225 Module) · `drizzle-kit check` ohne Drift · `pnpm audit --prod` 0 · keine Geheimnisse · unit 447/447 · db 359/359 · Abdeckung core (db-Lauf) 92 % Zeilen, `amend-order.ts` 94 %, `order-lines.ts` 100 % · Pflichtbereiche abgedeckt (Zwei-Tenant je neuem Befehl/Tabelle, Idempotenz, Event-Log, Preise) · `security-reviewer` 0 Blocker / 0 Sollte (Hinweise: `from_total_cents` bei Reprint bis zur Druck-Stufe aus der Eingabe; `actor`/`role`/`payment_recorded` müssen die HTTP-Scheibe serverseitig setzen, Q40)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung `pnpm demo:ap023` bestätigt am 2026-10-08 („passt"); `/handoff`, Doku und Skills nachgezogen (`doc-updater`, `code-erklaerer`)

## Plan (Phase 1, freigegeben 2026-10-08)

Entscheidungen von Sirat (alle fünf Empfehlungen angenommen, **ADR 0022**): (1) erweiterter spaltenbeschränkter Grant auf `orders`, Beleg = Fassungen + Trail; (2) append-only Tabelle `order_revisions` mit Kopf-Stand je Fassung; (3) Abholung → Lieferung mit Adresse; (4) `recordReprintDecision` als eigener Befehl, Druckzustand als Parameter; (5) jede Änderung = neue Fassung, auch reiner Bestellartwechsel.

| Schritt | Ziel | Tests zuerst |
|---|---|---|
| B1 | Schemas `amendOrder`/`reprint_decision`, Ereignistypen `order.amended`/`order.reprint_decision`, reine Regel `mayAmend` | Schema-Tests, `mayAmend` erschöpfend |
| B2 | Positions- und Lieferauflösung aus `createOrder` herauslösen (`order-lines.ts`, `delivery-terms.ts`), Verhalten unverändert | keine neuen — Bestandstests als Sicherungsnetz |
| B3 | Migration 0006: Tabelle `order_revisions` (RLS, FK, `SELECT, INSERT`), Grants auf `orders`/`order_customer_details`, Beleg-Test aus AP-022 umformuliert | Append-only-/Belegspalten-Test |
| B4 | `amendOrder` Positionen: Fassung n+1, Neuberechnung, ein `order.amended`, Status bleibt | FA-11-T1/T11/T27, Guard nach Zahlung/Endzustand, Idempotenz, Zwei-Tenant |
| B5 | `amendOrder` Bestellartwechsel: Gebühr/Zone/Mindestwert (Warnung) neu | FA-11-T15–T18, K3-T9/T10 |
| B6 | `recordReprintDecision`, FA-11-Storno-Fälle auf bestehendes `cancelOrder`, Demo `pnpm demo:ap023` | FA-11-T29/T30/T32 |

Nicht in dieser Scheibe: FA-11-T20 (Übersteuerung außerhalb Zone), reine Adress-/Wunschzeit-Änderung, Änderung nach Zahlung (Q3).

## Braucht von Sirat

- nichts offen

## Ergebnis

**Fertig (geprüft) 2026-10-08.** Kern-Befehle `amendOrder` (Positionen und/oder Bestellart, jede Änderung = neue Fassung in `order_items` + `order_revisions`, Server rechnet neu, genau ein personenfreies `order.amended` mit von/nach-Fassung und -Summe, kein Statuswechsel), `mayAmend` (reine Regel: offen + unbezahlt), `recordReprintDecision` (Ereignis `order.reprint_decision`, `to_total_cents` serverseitig). Refactor: `order-lines.ts`, `delivery-terms.ts` aus `createOrder` herausgelöst, `createOrder` schreibt Fassung 1 in `order_revisions`. Migration `0006_lucky_spiral`: Tabelle `order_revisions` (RLS ENABLE+FORCE, zusammengesetzter FK, Laufzeitrolle `SELECT, INSERT`), erweiterte spaltenbeschränkte Grants auf `orders`/`order_customer_details` (**ADR 0022**). Mindestbestellwert bei Änderung = Warnung (gespeichert), Obergrenze = Ablehnung; Idempotenz auf Bestellung + Ereignistyp eingegrenzt, Fremdschlüssel wirft laut; Warnung bleibt beim Replay erhalten. Demo `pnpm demo:ap023`, von Sirat bestätigt. Zahlen: 447 unit + 359 db; 2 Prüfrunden (R1: 1 Blocker + 9 behoben, R2: 0 Blocker + 2 behoben); Verify grün, `security-reviewer` 0/0.

**Offene Reste (vorgemerkt, nicht Teil dieser Scheibe):** alte `delivery_*`-Adresse beim Wechsel zu Abholung räumen (Datensparsamkeit); Ereignis-Payload je Typ eng typisieren (AP-017-Altlast); `from_total_cents` bei Reprint aus dem Druckauftrag ableiten (Druck-Stufe); `actor`/`role`/`payment_recorded` in der HTTP-Scheibe serverseitig setzen (Q40); Privacy-Scheibe: Löschung/Auskunft auch adressbezogen (Lieferzeile ohne Rufnummer); FA-11-T20 (Übersteuerung außerhalb Zone), reine Adress-/Wunschzeit-Änderung, Änderung nach Zahlung (Q3).

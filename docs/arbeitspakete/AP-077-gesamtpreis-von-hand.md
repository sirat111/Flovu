# AP-077 · Gesamtpreis einer Bestellung von Hand ändern

- **Status:** in Arbeit
- **Angelegt:** 2026-10-30 · **Zuletzt geändert:** 2026-11-02
- **Herkunft:** Auftrag Sirat (am Gerät, 2026-10-30)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-02 (Start des Pakets angesagt; Bau nach Planfreigabe) (Epic AP-060)
- **Phase:** A1 fertig (PR folgt) · A2 Lesewege als Nächstes
- **Rang:** 2.97 — Nutzen: Annahme kann am Telefon einen anderen Preis nennen und festhalten (Kulanz, Stammkunde, Korrektur), ohne Umweg über Storno
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-02 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich die Gesamtsumme einer Bestellung von Hand ändern, damit ich am Telefon einen abweichenden Preis nennen und genau so anlegen kann.

Die Summe bleibt Server-Wahrheit: Das Tablet schickt den gewünschten Gesamtpreis als ausdrückliche Preis-Ausnahme mit, der Server prüft und rechnet, das Event-Log hält Person, Zeit, berechnete und gesetzte Summe fest.

**Vorführung:** Bestellung aufnehmen, Summe antippen, neuen Betrag eingeben, anlegen; die Bestätigung zeigt den gesetzten Preis vom Server, das Protokoll den Eintrag.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Beträge rechnet der Server, nicht das Tablet), Regel 7 (Event-Log unveränderlich), [FEST 11] (die KI sagt nichts zu, was Geld kostet — der Voice-Weg darf die Preis-Ausnahme nie setzen) · [OFFEN] Q62 (Gesamtpreis — entschieden 2026-10-30), Q3 (Storno/Teilstorno nach Signatur) und Kasse/TSE (Beleg mit geänderter Summe) nur mittelbar
- **Sirats Entscheidungen (2026-10-30):** jede angemeldete Annahme-Kraft und der Inhaber · keine Obergrenze · kein Grund nötig · billiger und teurer
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Auswertung „Preisänderungen je Person“ für den Inhaber (vormerken); Preisänderung an Positionen (AP-075); nachträgliche Änderung einer schon angelegten Bestellung (FA-11).

## Abnahmekriterien

- [ ] `createOrder` nimmt eine optionale Preis-Ausnahme (gesetzter Gesamtpreis in Cent) nur von angemeldeter Annahme/Inhaber an; aus dem Voice- und Website-Weg nicht erreichbar (Schema + Test).
- [ ] Der Server speichert berechnete und gesetzte Summe; `order.created` bzw. ein eigenes Ereignis enthält Person, Zeit, beide Beträge (Event-Log, nur anfügen).
- [ ] Tablet: Summe antippbar, Betrag eingeben, Vorschau zeigt „von Hand gesetzt“ mit beiden Beträgen vom Server; offline nicht möglich.
- [ ] Mindestbestellwert gilt gegen die berechnete Summe (Sirat 2026-10-30); Liefergebühr mit gesetztem Preis wie von Sirat entschieden.
- [ ] Zwei-Tenant-Test, Tests zuerst, `pnpm check` grün, Vorführung.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skill `fluvo-core-domain` | Preis-Ausnahme im Kern, Ereignis, Schema |
| 2 | `architect` | Regel 5 / [FEST 11] / Kassenbeleg berührt |
| 3 | `tdd-guide` | Tests zuerst (Preis, Event-Log, Rollen, Voice ausgeschlossen) |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer`, `react-reviewer`, `a11y-architect` | Prüfen |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor (2026-11-02, `planner` + `architect`, zwei Weichen von Jarvis entschieden), **Sirat hat freigegeben** am 2026-11-02 („Ja, alles wie empfohlen“ — F1–F8 wie empfohlen)
- [ ] 2 · Testen zuerst — A1 (2026-11-02, `tdd-guide`): 8 Dateien, 90 neue Fälle — Schema 41/45 rot, Kern-Urteil 13/17 rot, DB `create-order-manual-total` 11/17 rot, `amend-order-manual-total` 6/6, Zwei-Tenant 3/3, CHECKs 9/9, Grant-Matrix 2/2, API 4/12 rot; Gründe durchweg „Feld/Spalte/Export fehlt“ (`invalid_input`/400, `42703`, `ManualTotalSchema` undefined); die grünen Fälle sichern heutiges Verhalten oder sind „grün aus dem falschen Grund“ (unbekanntes Feld) und prüfen erst nach dem Bau das Richtige. Rückfragen (Urteilsform, CHECKs an beiden Tabellen, `manual_total_cleared` ausdrücklich `false`, `manual_total: false` ausdrücklich, Grenze 1.000.000 erlaubt, 400 bei >10.000 €) von Jarvis mit „wie getestet“ bestätigt. Drei bestehende `toEqual`-Urteilstests bekommen beim Bau die neuen Felder (Anforderung geändert).
- [ ] 3 · Bauen — A1 (2026-11-02): alle 90 neuen Tests grün; `pnpm check` grün (3735 Unit/Web, 1345 DB; typecheck, lint, format, traces, depcruise sauber). Gebaut: `manual_total_cents` an `CreateOrderBaseShape` + verallgemeinerte Akteur-Verfeinerung (jede Personen-Ausnahme nur `staff`; `amendOrder`-Eingabe lehnt das Feld ab); `ManualTotalSchema` in `order.created`; `computedTotalOf` (paketintern); `createOrderVerdict` mit `manualTotalCents` → `payable_total_cents`/`manual_total`, Prüfung zuletzt (>1.000.000 Cent → `invalid_input`, gleich berechnet ⇒ keine Ausnahme); `createOrder` schreibt zahlbar + gesetzt an Kopf und Fassung 1; `amendOrder` leert die Ausnahme (Fassung 1 behält sie), `manual_total_cleared` immer ausdrücklich; DB-Spalte + zwei CHECKs je Tabelle, Migration `0017_manual_total.sql` (Drizzle-generiert, Grant von Hand wie 0016), kein Zusatz-CHECK (Entscheidung `database-reviewer`). Drei bestehende `toEqual`-Urteilstests um `payable_total_cents`/`manual_total: false` ergänzt (Anforderung geändert, ADR 0048). Offen → A2: Lese-Schema für `order.amended` (`manual_total_cleared`) existiert noch nicht, nicht auf Vorrat gebaut.
- [ ] 4 · Prüfen — A1 Prüfrunde 1 (2026-11-02, ohne Vorwissen: `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer`, `security-reviewer`): **keine Blocker.** Muss: Zwei-Tenant-Test für `amendOrder` mit gesetztem Preis fehlt (Mandanten); Urteil nennt die berechnete Summe `total_cents` wie die DB den zahlbaren Betrag → Verwechslungsgefahr, Umbenennung in `computed_total_cents` + `Payable` als Union (Typen); Steuerberaterin-Frage fehlte in den offenen Fragen → **Q82** angelegt (Compliance). Sollte (übernommen): Zusatz-CHECK `total = subtotal + fee` ohne Ausnahme an beiden Tabellen (DB + Compliance; sieben Test-Inserts mit willkürlichen Summen werden korrigiert); `applyDeliveryFee` nutzt `computedTotalOf` (Code + Typen); eigener Fehlercode `manual_total_exceeds_limit` statt `invalid_input` (Code); Testverschärfungen (`toBe(false)`, Log ohne Beträge, Sichtprüfung mit `fluvo_app`, Grenzwerte). Vorbestehend / verschoben: kein Rate-Limit auf `POST /orders` (Sicherheit → eigenes AP vorschlagen); Replay mit anderem Betrag wird stumm angenommen → Bestätigung liest Betrag vom Server (B2); Lese-Schema `manual_total_cleared` für `order.amended` und Vorschau-Benennung `computed_total_cents` → A2; Detail/Listen ohne Kennzeichnung bis A2/B2 (über die API schon anlegbar — Hinweis); Trigger gegen nachträgliches Setzen von `manual_total_cents` per UPDATE → bei FA-11; `Cents` ohne Brand (vorbestehend); Rolle nicht im Kern geprüft (Küche/Fahrer-Rollen später binden, ADR 0046 „Wann neu bewerten“). Merkpunkt Bon/Fiskal: Positionssteuer bei gesetztem Preis nie unkorrigiert ausweisen (Q82). **Nacharbeit** (Tests zuerst, dann Bau): Zwei-Tenant-Test `amendOrder` (3, schon grün — RLS), Urteil mit `computed_total_cents` + `Payable`-Union, `manual_total_exceeds_limit` (HTTP 400 in `http-result.ts`), Zusatz-CHECK an beiden Tabellen (Migration 0017 neu erzeugt; sieben Test-Inserts und ein Rechte-Test auf stimmige Summen korrigiert), `applyDeliveryFee`/`freezeOrderLines`/Kopierpfad über `computedTotalOf`, `tenant_id`-Filter in beiden Replay-Lookups, `previewVerdictOf` (Vorschau wirft bei unerreichbarem Code), Ablehnungstext in `NewOrderPage` + Test. **Prüfrunde 2** (`code-reviewer`, `database-reviewer`): keine Blocker, kein Muss; Sollte erledigt (Cast durch Helfer `pgErrorFields`, Constraint-Namen in Negativ-Tests, Kommentar zu `NOT VALID` in 0017). Hinweis DB: Migration ohne `NOT VALID` bewusst (Pilot-Tabellen klein).
- [ ] 5 · Verifizieren — A1 (2026-11-02): `pnpm check` grün (3742 Unit/Web, 1353 DB; typecheck, lint, format, traces, depcruise sauber), `pnpm test:e2e` **264/264** (sauberer Lauf nach allen Änderungen; ein Zwischenlauf war rot, weil `pnpm demo` parallel die Test-DB nutzte — Deadlock im Seed, kein Code-Fehler), `pnpm audit --prod` ohne Funde (heute), keine Geheimnisse im Diff; `security-reviewer` und `compliance-guard` in Prüfrunde 1 ohne Blocker/Muss im Code
- [ ] 6 · Vorführen und Sichern — A1: `pnpm demo` um Abschnitt 27 „Gesamtpreis von Hand“ erweitert (sechs Schritte mit Selbstprüfung: Lieferung 14,50 → 12,00 gesetzt; gleich berechnet = keine Ausnahme; Voice abgelehnt ohne Schreiben; 0 € angenommen; >10.000 € eigener Code; Ändern leert den Preis, Fassung 1 bleibt), Lauf grün; `docs/entwicklung.md` nachgezogen. **Vorführung von Sirat bestätigt am 2026-11-02 („Ja, committen“)**; Commit und PR am 2026-11-02.

## Braucht von Sirat

- ~~Ansage, dass Code entstehen darf.~~ **Sirat 2026-11-02:** Paket gestartet; AP-070 dafür pausiert (WIP-Limit).
- ~~Mindestbestellwert gegen berechnete oder gesetzte Summe?~~ **Sirat 2026-10-30:** gegen die **bestellte (berechnete) Summe**, wie bisher — eine von Hand gesetzte Summe ändert nichts am Mindestwert-Urteil.
- ~~Offen: Ist die Liefergebühr im gesetzten Gesamtpreis enthalten oder kommt sie oben drauf?~~ **Sirat 2026-11-02: im Gesamtpreis enthalten** — der gesetzte Betrag ist das, was der Kunde zahlt, inklusive Liefergebühr.

## Plan (Phase 1, 2026-11-02 — `planner` + `architect`, zusammengeführt von Jarvis; **Freigabe Sirat ausstehend**)

### Befund am Code

- **Eine Rechnung:** `quoteOrder` (`packages/core/src/order-quote.ts`) rechnet `total_cents = subtotal_cents + delivery_fee_cents`; `createOrderVerdict` urteilt Lieferung → Position → Mindestwert (gegen `subtotal`) → Obergrenzen (1.000 € je Position, 10.000 € je Bestellung); `previewOrder` nutzt dasselbe Urteil nur lesend (ADR 0040). `createOrder` schreibt `orders` und Fassung 1 in `order_revisions` (nur anfügen, ADR 0022); `order.created` trägt `subtotal_cents`, `total_cents`, `channel`, `acknowledged`, `MinimumOrderWaiverSchema`; Akteur `user:<uuid>` in der Ereigniszeile.
- **Berechtigung heute:** `waive_minimum_order` wird am **Akteur** geprüft (`actorKindOf === 'staff'`, `packages/schemas/src/create-order.ts`), nicht am Kanal — genau das Muster für die Preis-Ausnahme (Regel 3). Die Route `POST /orders` setzt den Akteur nur aus der Sitzung; Rollen `owner`/`annahme` sind beide `user:` → beide dürfen (Sirat 2026-10-30), keine Rollenprüfung im Kern nötig. Voice-/Website-Adapter existieren noch nicht → Schutz im Kern-Schema plus Test; künftige Eingangsformen per `.omit(...).strict()`.
- **Lücke:** `amendOrder` (Route `POST /orders/:id/amend` ist live, Oberfläche AP-071 noch nicht) rechnet `total_cents` neu und würde eine gesetzte Summe **still überschreiben** → muss dieses Paket mitlösen (F4).
- **Leser der Summe:** Listen (`order-list-rows.ts`, `day-orders.ts`), Detail (`order-reads.ts`), Nachdruck-Hinweis (`record-reprint-decision.ts`), `order.amended` (`from_total_cents`/`to_total_cents`), Web: `OrderConfirmation.tsx` (vergleicht Server-Summe mit Vorschau-Summe), `OrderDetailSheet.tsx` („an der Kasse“), `TodayTable.tsx`, `OrderColumns.tsx`, `detail-content.tsx`, `OrderTicket.tsx`, `NewOrderPage.tsx`. Verlauf (`order-history.ts`) liest **nie** Beträge (Q10). Entwürfe nur im Arbeitsspeicher (ADR 0042).
- **Zettel:** `TicketSum` zeigt Beträge nur bei `preview.kind === 'ready'` und `verdict.ok`; keine antippbare Summe, kein Euro-Parser, kein `inputmode="decimal"`.

### Zwei technische Weichen — Entscheidung Jarvis (begründet, umkehrbar vor A1)

1. **Datenmodell.** `architect`: `total_cents` bleibt berechnet, neu `override_total_cents` + generierte Spalte `payable_total_cents`, Leseformen umbenennen, damit TypeScript jeden Leser meldet. `planner`: `total_cents` heißt künftig „was der Kunde zahlt“, neu `manual_total_cents` (nullable) an `orders` **und** `order_revisions`, berechnete Summe = `subtotal + fee` (eingefroren, an einer Stelle `computedTotalOf` gelesen) und ausdrücklich im Ereignis. **Entscheidung: Variante `planner`.** Grund: Jeder heutige und künftige Leser zeigt ohne Änderung den Betrag, der an der Kasse gilt — ein vergessener Leser kann keinen falschen Betrag nennen; kein Backfill; der Abgleich in der Bestätigung warnt nicht falsch. CHECKs: `manual_total_cents >= 0`, `manual_total_cents IS NULL OR manual_total_cents = total_cents`. Der strenge Zusatz-CHECK (`total = subtotal + fee`, wenn keine Ausnahme) entscheidet der `database-reviewer` (Risiko: Fixtures). Datenwörterbuch bekommt die neue Bedeutung von `total_cents`.
2. **Ereignis.** `architect`: eigenes `order.price_overridden` (Wiederverwendung bei FA-11, Filter für Inhaber-Auswertung). `planner`: Felder in `order.created` wie `MinimumOrderWaiverSchema` (`manual_total: true, computed_total_cents` | `manual_total: false`). **Entscheidung: Variante `planner`.** Grund: dieselbe Tatsache, derselbe Akteur, atomar mit der Anlage; keine neue Ereignisart in Positivlisten/Verlauf; FA-11 bekommt ohnehin eigene Felder an `order.amended`; die Auswertung je Person filtert den Payload genauso. Person nur als Akteur-ID, keine Rolle, keine Personendaten (Regel 8). **ADR 0048** (Entwurf von `architect`, „vorgeschlagen“) wird auf diese zwei Entscheidungen umgeschrieben, bevor er angenommen wird.

Einig sind sich beide: Merkmal, kein Zustand (Regel 4, wie Quittieren ADR 0010); Mindestwert und Obergrenzen gegen die **berechnete** Rechnung; Liefergebühr eingefroren in `delivery_fee_cents`, im gesetzten Betrag enthalten; beim Ändern (`amendOrder`) entfällt die Ausnahme ausdrücklich mit Vermerk im Ereignis (F4); Idempotenz unverändert („erster gewinnt“, Bestätigung liest den Betrag vom Server); offline keine Sonderbehandlung (ADR 0013); Spaltenrecht `manual_total_cents` in die Grant-Liste (ADR 0021); Migration 0017 nur additiv.

### Scheiben (Story · Tests zuerst · Abnahme)

- **A1 · Kern, Schema, Migration, Ereignis** (~1 Sitzung). *Als Annahme-Kraft will ich, dass der Server eine Bestellung mit meinem gesetzten Gesamtpreis anlegt und beide Beträge unveränderlich festhält.* Schema `manual_total_cents: NonNegativeCentsSchema.optional()` an `CreateOrderBaseShape`, Akteur-Regel verallgemeinert (jede Personen-Ausnahme nur `staff`); `createOrderVerdict(quote, { waiveMinimumOrder?, manualTotalCents? })` → zusätzlich `payable_total_cents`, `manual_total`; `create-order.ts`, `amend-order.ts` (F4), `order-event.ts` (`ManualTotalSchema`), DB-Schema + Migration 0017 + Grant. **Tests zuerst:** Schema (angenommen für `user:` in allen Bestellarten; **abgelehnt für `voice`, `system`, `device:`**; negative/Komma/String abgelehnt; altes Payload = nicht gesetzt), Kern-Unit (zahlbar = gesetzt, berechnet = subtotal + fee; gesetzter Betrag hebt `below_minimum_order` weder auf noch aus; Obergrenzen gegen berechnet; F1/F2-Fälle), DB mit `fluvo_app` (Zeile + Fassung 1, Lieferung 2,50 € Gebühr → 20,00 € gesetzt, Ereignis mit beiden Beträgen und Akteur-ID, Voice → `invalid_input` ohne Schreiben, Replay mit anderem Betrag → erste gewinnt, Kombination mit Mindestwert-Ausnahme), CHECKs, Grant-Matrix, **Zwei-Tenant-Test**, `amendOrder` gemäß F4, API (Sitzung `annahme`/`owner` → 201). **Abnahme:** alles grün, `pnpm check` grün, Vorführung per Testausgabe/`curl`. Wächter: `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `type-design-analyzer`, `code-reviewer`, `silent-failure-hunter`; Merkpunkt `voice-integrator` ([FEST 11]: Function-Call-Schema kennt das Feld nie).
- **A2 · Lesewege** (~1 Sitzung). *Als Annahme-Kraft will ich vor und nach dem Anlegen vom Server sehen, was berechnet und was gesetzt ist.* Vorschau-Entwurf und -Antwort (`manual_total: { total_cents, computed_total_cents } | null`, Antwort-Prüfung), Detail (`manual_total: { computed_total_cents } | null`), Verlauf (`order.created` mit `manual_total: boolean`, **ohne Beträge**), Listen gemäß F5. Tests: Schema, `preview-order.db`, Lesewege gegen `fluvo_app` je mit Zwei-Tenant-Test, API. Risiko: strenge Lese-Schemas ziehen Fixtures in `web-staff` nach.
- **B1 · Tablet: Summe antippen, Betrag setzen, anlegen** (~1,5 Sitzungen). *Als Annahme-Kraft will ich auf die Summe tippen, einen Betrag eingeben und genau so anlegen.* Neu `money-input.ts` (Euro-Text → `Cents`, nur Umwandlung, Server prüft), `ManualTotalSheet.tsx` (Tipp-Schutz, Zurück-Historie, Fokus-Einschluss, `inputmode="decimal"`), `order-draft.ts` (`manualTotalCents`, `bodyOf` nur mit Wert, `submittedTotal` = gesetzt), `use-order-preview.ts`, `TicketSum` als Knopf „Gesamtpreis ändern“ nur bei `ready` + `verdict.ok` + online + änderbar; Anzeige „Gesamtpreis von Hand X · berechnet Y“ aus der Server-Antwort (Text, nicht nur Farbe); Verdrahtung als Hook `use-manual-total` (NewOrderPage hat ~2.300 Zeilen). Tests: Parser-Tabelle (`12,50`, `12`, `12,5`, `0,99`, `12.50`; abgelehnt leer, `abc`, `-1`, `12,345`, Tausenderpunkt, zu groß), Entwurf (setzen/zurücknehmen/gesperrt, Body, Replay, F3, F7), Blatt (Fokus, Label, Fehlertext per `aria-describedby`, Escape/Zurück, Tipp-Schutz), Seite (kein Knopf bei `pending`/`failed`/`rate_limited`/offline/Ablehnung; Anlegen schickt das Feld; Ansage ohne Betrag). **Abnahme = Vorführung laut AP.** Wächter: `react-reviewer`, `a11y-architect`, `security-reviewer`, `code-reviewer`, `silent-failure-hunter`; Prototyp-Abgleich ADR 0044 (`render.js` 511–533, Blatt ab 1419; benannte Abweichung: kein Grund-Feld, ADR 0046).
- **B2 · Bestätigung, Detail, Verlauf, Listen, e2e** (~1 Sitzung). *Als Annahme-Kraft und Inhaber will ich überall erkennen, dass der Preis von Hand gesetzt wurde.* `OrderConfirmation` (keine falsche Abweichungswarnung), `detail-content`/`OrderDetailSheet` (beide Beträge, „an der Kasse“ mit zahlbar), `history-labels` („angelegt · Preis von Hand“), Listen gemäß F5; `e2e/gesamtpreis.spec.ts` (Abholung und Lieferung komplett, offline nicht antippbar, axe auf Zettel mit Blatt, Bestätigung, Detail). Vorführung am Pilot-Tablet.

Reihenfolge A1 → A2 → B1 → B2, zusammen 4–5 Sitzungen plus Prüfrunden. **Bon** (AP-002): zeigt als Summe den zahlbaren Betrag, darunter „Preis von Hand geändert, statt X“ — vormerken, nicht Teil.

### Berührt / nachzuziehen (mit dem Code, ADR 0014)

[FEST] Regel 3, 4, 5, 7, 8, [FEST 11] — eingehalten wie oben. [STACK] ADR 0040, 0022, 0021, 0013, 0043. [OFFEN] Q2/Q3/S1: USt-Aufteilung eines Gesamtnachlasses bei 7 %/19 % und Darstellung im Beleg/DSFinV-K (Rabatt-/Aufschlagzeile?) → **neue Frage an die Steuerberaterin**; `tax_cents` je Position bleiben berechnet. Doku: K5 `er-durchstich.md`, Datenwörterbuch (neue Bedeutung `total_cents`, `manual_total_cents`, Payload), K3 Zeile „— → received“, FA-05 Z. 49/77 (noch „Grund aus Liste“ — Widerspruch zu ADR 0046: kein Grund) + Testszenario T24, ADR 0046 (Liefergebühr enthalten), ADR 0048 (umschreiben, dann annehmen), Q62, Skill `fluvo-core-domain` (Muster „Personen-Ausnahme an `createOrder`“), Code-Übersicht.

### Fragen an Sirat vor dem Bau (je mit Empfehlung) — **alle am 2026-11-02 wie empfohlen entschieden**

- **F1** Darf der gesetzte Preis **0 €** sein („aufs Haus“) und **unter der Liefergebühr** liegen? *Empfehlung: ja zu beidem.*
- **F2** Gilt die Tippfehler-Bremse **10.000 €** auch für den gesetzten Preis? *Empfehlung: ja.*
- **F3** Ändert sich danach noch etwas am Zettel (Position, Menge, Bestellart, Ort): **bleibt** der gesetzte Preis stehen (Zettel zeigt daneben die neue berechnete Summe) oder **verfällt** er mit Hinweis? *Empfehlung: bleibt stehen, wie im Prototyp.*
- **F4** Wird eine **angelegte** Bestellung mit gesetztem Preis später geändert (Server-Befehl existiert, Oberfläche AP-071 noch nicht): *Empfehlung: Preis entfällt, berechnete Summe gilt, Ereignis vermerkt es; neuer Preis beim Ändern erst mit FA-11.* Alternativen: Preis bleibt · Ändern gesperrt. **Blockiert A1.**
- **F5** „Preis von Hand“ auch in **Übersicht und Heute-Liste** markieren? *Empfehlung: ja, kurzes Textmerkmal; beide Beträge nur im Detail; Verlauf ohne Beträge.*
- **F6** Wird genau die berechnete Summe eingetippt: *Empfehlung: keine Ausnahme, Tablet sagt „entspricht der berechneten Summe“.*
- **F7** Gesetzter Preis **zusammen mit** der Mindestwert-Ausnahme: *Empfehlung: Server erlaubt beides unabhängig; Tablet bietet den gesetzten Preis vorerst nur an, wenn eine Summe dasteht (unter dem Mindestwert steht keine).*
- **F8** Freiwilliges **Grund-Feld**? *Empfehlung: weglassen (Freitext wäre Klasse a und dürfte nie ins Ereignis).*

## Ergebnis

—

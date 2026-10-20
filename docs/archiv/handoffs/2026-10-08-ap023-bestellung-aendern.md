# Übergabe 2026-10-08 · AP-023 (Bestellung ändern — Positionen, Bestellart, Fassungen) komplett durch alle sechs Phasen

Sitzung: Jarvis mit Sirat · Zweig `feat/ap-023-amend-order` · Vorgänger: [2026-10-08-ap022-zustandsmaschine.md](2026-10-08-ap022-zustandsmaschine.md)

## Erledigt

**Geprüft (von Jarvis selbst nachgeprüft: Befehle ausgeführt, Dateien gelesen)**

- **Einstieg „Was steht an?":** fünf Vorschläge; dabei Befund: **WhatsApp fehlt im Repo komplett**, obwohl der Business Brain es seit 06.10. im MVP führt und heute ein technisches Konzept `modules/whatsapp` dort entstand (Widerspruch Repo ↔ Vault, noch nicht entschieden — siehe Offen).
- **AP-023 geplant und freigegeben:** `planner` + `architect` parallel. Kernbefund beider: ADR 0021 erklärte Summen/Bestellart am Kopf für unveränderlich — AP-023 muss genau diese ändern. Sirat hat alle fünf Empfehlungen angenommen und Code angesagt (2026-10-08): (1) erweiterter spaltenbeschränkter Grant, Beleg = Fassungen + Trail; (2) append-only Tabelle `order_revisions` mit Kopf-Stand je Fassung (Weg B des Architekten); (3) Abholung → Lieferung mit Adresse; (4) `recordReprintDecision` als eigener Befehl, Druckzustand als Parameter; (5) jede Änderung = neue Fassung, auch reiner Bestellartwechsel. → **ADR 0022** (angenommen).
- **Phase 2:** `tdd-guide`, 18 Testdateien; Rot-Beleg nachgeprüft: unit 24 rot / 422 grün (nur neue Dateien), db 36 rot / 313 grün — Gründe: Funktionen nicht gebaut, Tabelle fehlt, Grants fehlen. AP-022-Beleg-Test umformuliert (nicht gelöscht), ebenso ein Fall im Isolationstest (`total_cents` ist jetzt änderbar → Test prüft RLS-Zeilenfilterung statt Grant-Verbot; `tenant-isolation-guard` bestätigt: beweist Isolation stärker).
- **Phase 3:** derselbe Agent, B1–B6. Neu: `amendOrder`, `mayAmend`, `recordReprintDecision`, `order-lines.ts`/`delivery-terms.ts` (aus `createOrder` herausgelöst, Verhalten unverändert), `createOrder` schreibt Fassung 1 in `order_revisions`; Migration `0006_lucky_spiral.sql` (Tabelle `order_revisions` RLS ENABLE+FORCE, zusammengesetzter FK NOT VALID wie 0005, Laufzeitrolle SELECT/INSERT; Grants auf `orders` (+6 Projektionsspalten) und `order_customer_details` (`note`, `delivery_*`)); Demo `pnpm demo:ap023`.
- **Phase 4, Runde 1** (sechs Reviewer ohne Vorwissen): **1 Blocker** — kein Zwei-Tenant-Test für `recordReprintDecision` — plus 9 Sollte/Kann; drei Reviewer unabhängig: Idempotenz-Vorabprüfung matchte den Schlüssel tenant-weit über alle Ereignisarten (stilles `changed:false` bei Fremdschlüssel) und der Replay verlor die Mindestwert-Warnung. Alles behoben (Rot-Beleg je Verhaltensänderung; beim Blocker war das Verhalten schon richtig, nur der Nachweis fehlte). Redundanter Index entfernt → Migration neu erzeugt (`0006_vengeful_pestilence` → `0006_lucky_spiral`, zulässig weil nie eingecheckt). **Runde 2** (`code-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard` frisch): 0 Blocker; 2 Sollte behoben (`deriveWarnings` wirft bei Invariantenbruch statt still `[]`; Obergrenze auch im Kopier-Pfad nach Liefergebühr).
- **Phase 5 `/verify`:** typecheck 0 · Prettier sauber · depcruise 0 (225 Module) · `drizzle-kit check` ohne Drift · `pnpm audit --prod` 0 · keine Geheimnisse · **447 unit + 359 db grün** · Abdeckung core (db-Lauf) 92 % Zeilen, `amend-order.ts` 94 %, `order-lines.ts` 100 % · `security-reviewer` 0 Blocker / 0 Sollte. **Vorführung `pnpm demo:ap023` von Sirat bestätigt („passt")** → AP-023 `fertig (geprüft)` 2026-10-08.
- **Commit Code** `60f6eb9` auf `feat/ap-023-amend-order` (Sirats Ansage).
- **Nebenbefund behoben:** Skill-Ordner `fluvo-core-domain` lag um 13:58 plötzlich innerhalb von `fluvo-design-system` (nicht durch Agenten; vermutlich Drag-and-drop im Explorer) — zurückgelegt, Inhalt identisch mit HEAD.

**Ungeprüft**

- Doku-Nachzug (`doc-updater`: Roadmap, offene Fragen, K3/K5-Nachträge, Datenwörterbuch, FA-11-Rückverfolgung, Skill `fluvo-core-domain`) und `docs/code-uebersicht.md` (`code-erklaerer`) — nur per Agentenbericht; Jarvis liest den Diff vor dem Doku-Commit.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Fassungen (`order_items` + `order_revisions`) und Trail sind der Beleg; `orders`-Kopf ist Projektion mit erweitertem, weiterhin spaltenbeschränktem Grant; echte Belegspalten bleiben unveränderlich; Klasse-a-Felder (`note`, `delivery_*`) per Laufzeitrolle änderbar | Sirat 2026-10-08 | **0022** |
| `order_revisions` append-only je Fassung; jede Änderung = neue Fassung (auch reiner Bestellartwechsel); `recordReprintDecision` eigener Befehl; Umfang mit Adresse | Sirat 2026-10-08 | 0022 Punkte 7–10 |
| Mindestbestellwert bei Änderung = Warnung (gespeichert), bei Anlage = Ablehnung (FA-11-T17); Obergrenze immer Ablehnung | FA-11, Plan | — |
| Idempotenz-Vorabprüfung auf Bestellung + Ereignistyp; Fremdschlüssel wirft laut; `idempotency_key` bei Reprint Pflicht; `to_total_cents` serverseitig | Prüfrunde 1 | — |

## Befund: WhatsApp — Repo widerspricht Business Brain

Business Brain (`meta/open-questions.md` Q18, Stand 06.10.): MVP = Basis + KI-Telefonie + **WhatsApp**; heute dort `outputs/fluvo/technik/WhatsApp-Modul — Technisches Konzept.md` (Stufe 2 ohne n8n, fünf offene Entscheidungen) und der n8n-Prototyp läuft live. Repo: null Treffer in Briefing, Roadmap, offenen Fragen. Berührt Architektur (neues Modul, Unterauftragsverarbeiter Meta, `LlmProvider`-Adapter; das Vault-Konzept nennt Kern-Funktionen, die bei uns anders heißen). **Vorschlag an Sirat:** Klär-AP — `architect` gleicht das Vault-Konzept gegen den gebauten Kern ab, Entscheidungsvorlage für die fünf Fragen; Briefing-Änderung nur auf Ansage. Noch nicht angelegt.

## Geänderte Dateien (die wichtigsten)

- Code (Commit `60f6eb9`): `packages/core/src/amend-order.ts`, `amend-right.ts`, `record-reprint-decision.ts`, `order-lines.ts`, `delivery-terms.ts`, `create-order.ts`; `packages/schemas/src/amend-order.ts`, `reprint-decision.ts`, `order-event.ts`, `create-order.ts`; `packages/db/src/schema/order-revisions.ts`, `packages/db/migrations/0006_lucky_spiral.sql` (+meta); `packages/db/demo/ap023.ts`; 13 neue Testdateien, 4 angepasste.
- Doku: `docs/decisions/0022-*.md`, `docs/arbeitspakete/AP-023-*.md`, `README.md`, dazu Nachzug durch `doc-updater`/`code-erklaerer` (siehe Ungeprüft).

## Offen / blockiert

1. **Doku-Commit und Push** — von Sirat angesagt 2026-10-08; nach Gegenlesen des Agenten-Diffs.
2. **`.gitignore`:** Zeile `/fluvo/` (versehentliche Repo-Kopie vom 30.09.) ist lokal entfernt — nicht von Agenten; Ordner existiert nicht mehr. Nicht committet; Sirat fragen, ob gewollt.
3. **WhatsApp-Widerspruch** (oben) — Sirat entscheidet, ob Klär-AP.
4. **Für spätere Scheiben vorgemerkt:** alte `delivery_*`-Adresse beim Wechsel zu Abholung räumen; Ereignis-Payload je Typ eng typisieren (AP-017-Altlast); `from_total_cents` bei Reprint aus dem Druckauftrag (Druck-Stufe); `actor`/`role`/`payment_recorded` in der HTTP-Scheibe serverseitig (Q40); Privacy-Scheibe: Löschung/Auskunft auch adressbezogen; FA-11-T20, Adress-/Wunschzeit-Änderung, Q3.
5. **AP-001 Rufumleitungstest** — Ergebnis vom Piloten fehlt weiterhin (Rang 1).
6. **K0 Architekturbild** — Durchgang mit Sirat steht aus.

## Nächster Schritt

Doku-Diff gegenlesen → Commit `docs(os): close AP-023, add ADR 0022, update roadmap/K3/K5/FA-11/skill/code overview and handoff` → Fast-Forward nach `main`, Push. Danach **AP-024** (Scheibe 8: Abschluss je Mitarbeiter und Tagesabschluss — Schreibweg `business_day_closings`, Rennen „Storno gleichzeitig mit Abschluss" mitdenken, K3-T23) mit `/plan` anlegen; parallel auf dem Klär-Platz der WhatsApp-Abgleich, falls Sirat ihn will.

## Retrospektive (ADR 0018)

- **Gut:** AP-023 in einer Sitzung durch alle sechs Phasen; `planner` + `architect` parallel fanden den ADR-0021-Konflikt **vor** dem ersten Test; sechs Reviewer in Runde 1 — drei sahen denselben echten Fehler (Idempotenz tenant-weit) unabhängig, die Breite lohnt sich im Kern weiter. WIP-Limit eingehalten (1 von 2). Keine Konzeptrunde nötig, Zeitbox nicht berührt.
- **Gebremst:** Ein von außen verschobener Skill-Ordner hätte den Doku-Nachzug an den falschen Pfad gelenkt — nur durch `git status` vor dem Commit aufgefallen. Die Migration musste wegen eines Index-Kann-Punkts komplett neu erzeugt werden (unkritisch vor dem Einchecken, aber Zeit).
- **Ändern:** (1) Vor jedem Commit `git status` auf Dateien außerhalb des AP-Umfangs prüfen und Fremdänderungen Sirat melden statt mitzunehmen — als feste Zeile in `rules/git.md` vorschlagen. (2) Index-/Schema-Feinschliff in Runde 1 vor der ersten `drizzle-kit generate`-Fixierung sammeln, damit die Migration nur einmal erzeugt wird. Kein neuer Ablauf-ADR nötig.

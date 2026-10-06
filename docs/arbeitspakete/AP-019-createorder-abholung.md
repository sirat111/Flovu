# AP-019 · Scheibe 3: createOrder — Abholbestellung als dünnster Durchstich

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.3 — Nutzen: erste echte Bestellung im Kern (Regel 3, ein Eingang)
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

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

- [ ] Migration für `orders` (Bestellnummer je Restaurant eindeutig), `order_items` (eingefrorene Namen, Variante, Preise, Steuer), `order_customer_details` (Klasse a, getrennt) — RLS + `GRANT` in derselben Migration
- [ ] Status als Literal-Union aus dem Zod-Schema + Textspalte (kein DB-Enum); `OPEN_STATES`/`TERMINAL_STATES` an einer Stelle; hier ist nur `received` erreichbar
- [ ] `createOrder` kanalneutral, Uhr und Zufall hereingereicht, alles in einer Transaktion unter `withTenant`
- [ ] Idempotenz: gleicher `idempotency_key` erzeugt keine zweite Bestellung
- [ ] Keine Personendaten im Ereignis; „Artikel momentan aus" als typisiertes Ergebnis, nicht geworfen

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: FA-01-T9, FA-05-T4, FA-05-T5, FA-01-T31 (Idempotenz, 13a), FA-01-T13 / FA-05-T8, Zwei-Tenant-Test (FA-01-T20 / FA-05-T14), Ereignis ohne Personendaten |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage; Bestätigung: Ist der Name bei „Mitnehmen am Tresen ohne Anruf" Pflicht? (Annahme des Planers: ja) (angefragt 2026-10-06)
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

—

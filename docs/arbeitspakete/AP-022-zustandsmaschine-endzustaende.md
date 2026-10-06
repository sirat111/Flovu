# AP-022 · Scheibe 6: Zustandsmaschine und Endzustände

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.6 — Notwendigkeit: Regel 4, Schwund und Storno getrennt auswertbar
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft bzw. Inhaber will ich eine Bestellung bewusst beenden — geliefert, übergeben, ohne Zahlung beendet oder storniert —, wobei der Server jeden Übergang entscheidet, nur vorwärts und protokolliert, damit Schwund und Storno getrennt bleiben und nichts lautlos zurückgedreht wird.

Größe: 3–4 Tage. Abhängig von: AP-019.

**Vorführung:** Ein Demo-Skript führt drei Bestellungen in `delivered`, `ended_unpaid` (ohne Grund abgelehnt) und `cancelled`; jeder Rückwärts-Versuch wird abgelehnt; am Ende stehen Schwund und Storno getrennt gezählt.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `core`, `schemas`, ggf. `db`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [ ] Übergangstabelle nach ADR 0015 / K3: `received → delivered | handed_over | ended_unpaid | cancelled`, alle vier Enden terminal, kein „Abgerechnet" im Piloten; Storno aus Endzustand nur durch Inhaber
- [ ] Server entscheidet jeden Übergang, nur vorwärts; jeder Übergang schreibt ein Ereignis mit von/nach
- [ ] Storno-Recht am Merkmal „bezahlt" als reine, erschöpfend getestete Funktion; Pflichtgrund bei `cancelled` und `ended_unpaid` als Kategorie ohne Personenbezug
- [ ] `ended_unpaid` hat ein eigenes Ereignis, nicht `order.cancelled`
- [ ] Doppelter Übergang wirkungslos, kein Fehler; verspäteter Übergang auf stornierte Bestellung wird abgelehnt, nie stumm
- [ ] **Grund = feste Kategorie im Ereignis, Freitext getrennt (K3/Runde 56):** `order_events` trägt **nur die Kategorie** aus der festen Liste (`ended_unpaid`: nicht abgeholt · nicht zustellbar · Kunde verweigert Annahme/Zahlung · Sonstiges; `cancelled`: Kunde hat abgesagt · Fehleingabe/doppelt angelegt · Artikel nicht lieferbar · Restaurant kann nicht liefern · Reklamation (nur Inhaber, aus Endzustand) · Sonstiges); eigener Text ⇒ Kategorie `sonstiges`, Text **getrennt** gespeichert (Datenklasse a, max. 200 Zeichen), **nie** im Ereignis/Log; „nicht zustellbar" ist `ended_unpaid` (Schwund), kein Storno/kein neuer Zustand
- [ ] **Jeder End-/Storno-Übergang trägt actor = Mitarbeiter-/Inhaber-ID (kein Name) (K3/Runde 56):** keine Vorab-Freigabe, keine Warnschwelle; Zählung `ended_unpaid`/Storno je Mitarbeiter ableitbar (für FA-16)
- [ ] **Storno aus Endzustand (`delivered`/`handed_over`, nur Inhaber) nur bis zum Tagesabschluss des Fälligkeitstags (K3/Runde 56):** danach abgelehnt (nie stumm), Bestellung bleibt; kein nachträglicher Storno (späterer Vorgang „Erstattung" außerhalb dieser Scheibe)
- [ ] „Tagesabschluss" = Satz in `business_day_closings` für `(tenant_id, business_date)` (FA-16 Runde 63): Storno aus Endzustand wird danach abgelehnt, nie stumm; AP-022 **liest** die Tabelle nur (Schreiben = spätere Tagesabschluss-Scheibe)
- [ ] Weder Tagesabschluss noch Abschluss je Mitarbeiter ändern einen Bestellstatus; der Abschluss je Mitarbeiter sperrt keinen Übergang

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: K3-Testszenarien (Übergänge, kein „Abgerechnet", `ended_unpaid` mit Grund, getrennte Zählung, keine automatische Beendigung, Rechte am Endübergang, Rückwärts rot, Doppelklick) |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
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

- Code-Ansage. Bleibt offen und wird nicht vorweggenommen: Q3 (fiskalische Behandlung von Storno und `ended_unpaid`); „bezahlt" ist hier Eingabe, die echte Zahlungserfassung kommt mit der späteren Tresen-Scheibe (angefragt 2026-10-06)
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

—

# AP-040 · Kassieren stilllegen (ADR 0033)

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-10-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.20 — Notwendigkeit: setzt ADR 0033 im Code um, damit fluvo nicht kassiert (nur Routen stilllegen und `closeBusinessDay` reduzieren)
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass fluvo im Piloten nirgends kassiert, damit Abholung und Mitnehmen nur aufgenommen, bedruckt und übergeben werden und das Geld an der Kasse des Restaurants bleibt (ADR 0033).

Danach sind die Kassier-, Schicht- und Mitarbeiter-Abschluss-Wege über HTTP nicht mehr erreichbar; der Tagesabschluss bleibt als Tor „keine offene fällige Bestellung" ohne Geld. Kern-Befehle, Tabellen und Migrationen bleiben unangetastet, damit das Kassieren später ohne Neubau zurückkommen kann.

**Vorführung** (nur bei Code): Sirat sieht, dass die Routen `/orders/:id/collect`, `/shifts`, `/shifts/:id/settle`, `/settlements/:id/confirm` nicht mehr aufrufbar sind (abgelehnt/nicht vorhanden), dass eine Abhol-/Mitnehmen-Bestellung über `advanceOrder` von `received` nach `handed_over` wechselt (ohne Geld) und dass ein Tagesabschluss möglich ist, sobald keine fällige Bestellung mehr offen ist — ohne dass Mitarbeiter-Abschlüsse bestätigt sein müssen.

## Einordnung

- **Berührt:** [ENTSCHIEDEN Sirat 2026-10-18] ADR [0033](../decisions/0033-fluvo-kassiert-vorerst-nicht.md) (Produktschnitt) · [STACK] ADR [0023](../decisions/0023-tresen-zahlung-und-tagesabschluss-append-only.md) (für den Piloten ruhend, append-only bleibt) · [FEST 7] (Kassendaten nur anfügen — bleibt gültig) · [OFFEN] Q2 (§ 146a AO/TSE ohne Kassierfunktion, GoBD für Bons/Bestellsummen)
- **Business Brain:** nicht Teil dieses Pakets (keine vertraulichen Zahlen, kein Pilotname in Doku/Code)
- **Nicht Teil dieses Pakets:** Löschen von Kern-Befehlen (`recordCollection`, `beginShift`, `settleShift`, `confirmSettlement`), Ändern bestehender Migrationen, Entfernen der Tabellen `order_collections`/`cash_settlements`/`cash_settlement_confirmations`/`staff_shifts`; Oberflächen; die fiskalische Klärung (Q2, Steuerberaterin)

## Abnahmekriterien

Prüfbar formuliert. Jedes wird am Ende einzeln abgehakt.

- [ ] Die Routen `/orders/:id/collect`, `/shifts`, `/shifts/:id/settle`, `/settlements/:id/confirm` sind stillgelegt (nicht erreichbar) — mit Test, der das belegt.
- [ ] `closeBusinessDay` prüft nur noch das Tor „keine an diesem `business_date` fällige Bestellung mehr in `received`"; die Bedingung „alle Mitarbeiter-Abschlüsse bestätigt" ist entfernt — mit Test.
- [ ] Abholung/Mitnehmen laufen über `advanceOrder` `received → handed_over` ohne erfasste Zahlung (kein Kassier-Pfad nötig) — mit Test.
- [ ] Die Kern-Befehle `recordCollection`/`beginShift`/`settleShift`/`confirmSettlement`, die Tabellen und alle Migrationen bleiben unverändert im Repo (nichts gelöscht, keine neue Migration).
- [ ] Betroffene Tests zu Kassieren/Schicht/Mitarbeiter-Abschluss sind umgewidmet oder mit Begründung ruhend gestellt — kein roter Test wurde passend gemacht; jede Ruhendstellung trägt eine Begründung mit Verweis auf ADR 0033.
- [ ] `pnpm check` grün (ADR 0028).
- [ ] Zwei-Tenant-Prüfung für jede geänderte Route/Abfrage unverändert erfüllt (`tenant-isolation-guard`).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | tdd-guide | Tests zuerst: Routen nicht erreichbar, `closeBusinessDay` nur noch das Tor, `handed_over` ohne Geld |
| 2 | code-reviewer | Prüfung ohne Vorwissen; keine offenen Blocker |
| 3 | compliance-guard | append-only ([FEST 7]) bleibt gewahrt; Kassendaten-Tabellen/Migrationen unangetastet; GoBD-Folgen (Q2) benannt |
| 4 | tenant-isolation-guard | Zwei-Tenant-Prüfung für die geänderten Routen/Abfragen |

## Schritte

Kurz. Bei größeren Paketen vom `planner` erzeugt.

1. Routen `/orders/:id/collect` (`apps/api/src/routes/orders.ts`), `/shifts` und `/shifts/:id/settle` (`apps/api/src/routes/shifts.ts`), `/settlements/:id/confirm` (`apps/api/src/routes/settlements.ts`) stilllegen (nicht erreichbar); Kern-Befehle im Paket belassen.
2. `closeBusinessDay` (`packages/core/src/close-business-day.ts`) auf das Tor „keine offene fällige Bestellung" reduzieren; die Schicht-/Abschluss-Bedingung entfernen (Advisory-Lock und Doppelabschluss-Schutz behalten).
3. Betroffene Tests umwidmen oder ruhend stellen, jeweils mit Begründung und ADR-0033-Verweis.
4. `pnpm check`, `/review`, `/verify`; Vorführung; `/handoff` (Doku/Skills nachziehen).

## Arbeitszyklus

Nur bei Paketen mit Code. Reihenfolge ist verbindlich; jede Zeile wird beim Übergang abgehakt und bekommt einen Halbsatz Beleg.

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch code-reviewer (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Ansage „Code bauen" für dieses Paket (Code entsteht nur auf ausdrückliche Ansage je AP).

## Ergebnis

Wird beim Abschluss ausgefüllt: Was ist entstanden (Dateien, ADRs), was wurde geprüft und wie, was bleibt offen, welche Folge-Pakete ergeben sich.

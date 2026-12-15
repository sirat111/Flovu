# AP-223 · Betreiber-Bereich: im Betrieb eines Kunden handeln (S2 · Schreiben und Zuschreibung)

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 5.62 — Risiko: Handlungen des Betreibers landen im unveränderlichen Event-Log eines Kunden
- **Epic:** AP-205
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich im Betrieb eines Kunden handeln, damit ich beim Bedienen helfen kann und jede meiner Handlungen als Betreiber erkennbar bleibt.

Baut auf [AP-222](AP-222-betreiber-kundenzugriff.md) auf. Der Riegel „nur lesen“ wird zur Sperrliste aus [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md) Punkt 3.

**Vorführung** (nur bei Code): `pnpm serve:betreiber:throwaway`, hineingehen, eine Bestellung anlegen. Sirat findet sie im Verlauf als Handlung des Betreibers und sieht in der Ansicht des Inhabers, wann der Betreiber im Betrieb war. Eine gesperrte Handlung (PIN setzen) wird abgewiesen.

## Einordnung

- **Berührt:** [FEST] Regel 6, Regel 7 · [STACK] ADR 0075, ADR 0069, ADR 0071 · [OFFEN] Q116, Q112
- **Business Brain:** wie AP-222
- **Nicht Teil dieses Pakets:** „Verlassen“-Knopf, Notweg (AP-224); Nutzung an echten Kundendaten vor der Antwort auf Q116

## Abnahmekriterien

- [ ] Jede Handlung des Betreibers steht im Event-Log mit Akteur `operator:<Konto-ID>`, nie als Person des Restaurants
- [ ] Beginn und Ende des Zugriffs stehen als `operator.entered` und `operator.left` im Event-Log des Restaurants; der Inhaber sieht sie
- [ ] Jede Handlung der Sperrliste wird am Server abgewiesen, je Handlung ein Test
- [ ] Zwei-Tenant-Test: Ein Zugriff für Restaurant A schreibt nichts in Restaurant B
- [ ] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte, sobald AP-222 steht |
| 2 | `tdd-guide`, Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst |
| 3 | `code-reviewer`, `type-design-analyzer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `react-reviewer` | Prüfen |

## Schritte

1. Akteur `operator:<id>` und Art `operator` in `packages/schemas/src/actor.ts`; `actorOf` liefert ihn.
2. Sperrliste am Server statt Riegel „nur lesen“.
3. `operator.entered` und `operator.left` im Event-Log, Ansicht des Inhabers.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Planfreigabe und Code-Ansage, sobald AP-222 fertig ist.

## Ergebnis

Offen.

# AP-177 · Tenant-Filter an Lesestellen nachziehen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-18 · **Zuletzt geändert:** 2026-11-18
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.93992 — Risiko: an zwei Lesestellen trennt nur die Zeilen-Sicherung der Datenbank die Restaurants, die zweite Sicherung im Code fehlt (Regel 6)
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass jede Abfrage des Kerns den Tenant-Filter selbst trägt, damit die Mandantentrennung nie an einer einzigen Sicherung hängt.

Fund aus der Prüfung von AP-176. Kein bekannter Weg hindurch, solange RLS greift; Regel 6 verlangt aber Middleware **und** RLS, und das Muster des Skills `fluvo-multi-tenant` verlangt `tenant_id = TENANT` an jeder Lesestelle.

**Vorführung:** Die Formprüfung der Abfragen läuft ohne Ausnahmen grün; mit entferntem Filter wird sie rot.

## Einordnung

- **Berührt:** [FEST] Regel 6
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** fachliche Änderungen

## Abnahmekriterien

- [ ] `resolveOrderLines` (packages/core/src/order-lines.ts): Die Karten-Abfrage filtert `menu_item_variants` ausdrücklich auf den Tenant, nicht nur über den Join
- [ ] `resolveOpeningState` (packages/core/src/opening-state.ts): `opening_hours` und `closures` tragen den Tenant-Filter
- [ ] Die Ausnahme für diese zwei Tabellen in `preview-amendment-tenant-bound.db.test.ts` ist gestrichen
- [ ] Der Formprüfer (`tenant-bound-sql.ts`) erkennt eine Tabelle, die nur über einen Join an den Tenant gebunden ist, als ungebunden
- [ ] Der Formprüfer verlangt den Vergleich gegen den Tenant der Sitzung (`tenant_id = current_setting(…)`), nicht nur das Vorkommen der Spalte
- [ ] Durchsicht aller übrigen Kern-Abfragen mit dem verschärften Prüfer; Funde behoben oder einzeln begründet
- [ ] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` + Skill `fluvo-multi-tenant` | Prüfer verschärfen (rot), Filter ergänzen |
| 2 | `tenant-isolation-guard`, `code-reviewer` | Prüfen |

## Schritte

1. Formprüfer verschärfen, rote Stellen sammeln.
2. Filter ergänzen, Ausnahme streichen.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Ansage, ob und wann gebaut wird.

## Ergebnis

—

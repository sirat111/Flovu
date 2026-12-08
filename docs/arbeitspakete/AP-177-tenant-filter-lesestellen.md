# AP-177 · Tenant-Filter an Lesestellen nachziehen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-18 · **Zuletzt geändert:** 2026-12-08
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-08
- **Phase:** —
- **Rang:** 2.93992 — Risiko: an zwei Lesestellen trennt nur die Zeilen-Sicherung der Datenbank die Restaurants, die zweite Sicherung im Code fehlt (Regel 6)
- **Epic:** —
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** 2026-12-08

## Ziel

> Als Betreiber will ich, dass jede Abfrage des Kerns den Tenant-Filter selbst trägt, damit die Mandantentrennung nie an einer einzigen Sicherung hängt.

Fund aus der Prüfung von AP-176. Kein bekannter Weg hindurch, solange RLS greift; Regel 6 verlangt aber Middleware **und** RLS, und das Muster des Skills `fluvo-multi-tenant` verlangt `tenant_id = TENANT` an jeder Lesestelle.

**Vorführung:** Die Formprüfung der Abfragen läuft ohne Ausnahmen grün; mit entferntem Filter wird sie rot.

## Einordnung

- **Berührt:** [FEST] Regel 6
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** fachliche Änderungen

## Abnahmekriterien

- [x] `resolveOrderLines` (packages/core/src/order-lines.ts): Die Karten-Abfrage filtert `menu_item_variants` ausdrücklich auf den Tenant, nicht nur über den Join
- [x] `resolveOpeningState` (packages/core/src/opening-state.ts): `opening_hours` und `closures` tragen den Tenant-Filter
- [x] Die Ausnahme für diese zwei Tabellen in `preview-amendment-tenant-bound.db.test.ts` ist gestrichen
- [x] Der Formprüfer (`tenant-bound-sql.ts`) erkennt eine Tabelle, die nur über einen Join an den Tenant gebunden ist, als ungebunden
- [x] Der Formprüfer verlangt den Vergleich gegen den Tenant der Sitzung (`tenant_id = current_setting(…)`), nicht nur das Vorkommen der Spalte
- [x] Durchsicht aller übrigen Kern-Abfragen mit dem verschärften Prüfer; Funde behoben oder einzeln begründet — alle behoben, als fester Test ohne Ausnahmen
- [x] `pnpm check` grün — lokal bis auf Zeitüberschreitungen unter fremder Last (einzeln grün); CI von PR 295 bei Abschluss noch nicht durch

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` + Skill `fluvo-multi-tenant` | Prüfer verschärfen (rot), Filter ergänzen |
| 2 | `tenant-isolation-guard`, `code-reviewer` | Prüfen |

## Schritte

1. Formprüfer verschärfen, rote Stellen sammeln.
2. Filter ergänzen, Ausnahme streichen.
3. (aus dem Review) Fester Formtest über alle SQL-Vorlagen des Kerns, damit auch Befehle ohne eigenen Formtest abgesichert sind.

## Arbeitszyklus

- [x] 1 · Planen — Plan = Schritte oben; **Abkürzung von Sirat angesagt am 2026-12-08**: „AP 177 in einer separaten Sitzung und Worktree beauftragen und ohne meine Freigaben bauen.“ Keine Planfreigabe eingeholt; Risiko: ein Missverständnis im Plan fällt erst bei der Vorführung auf.
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 13 neue Fälle des Formprüfers (zu lax), 4 DB-Formtests (Karte, Öffnungszeiten, Ausfall-Liste, Feiertage); nach dem Review 2 weitere Prüfer-Fälle (blankes `tenant_id`, Kommentar). Der Leser der SQL-Vorlagen (`sql-templates.ts`) entstand vor seinem Unit-Test; der Kern-Formtest wurde per Gegenprobe rot gezeigt.
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `tenant-isolation-guard`, `database-reviewer` (ohne Vorwissen), Blocker: keine. Erste Runde: Befehle ohne Formtest und blankes `tenant_id` als Scheinbindung → fester Kern-Formtest, Prüfer korrigiert; zweite Runde: zu breite Ausnahmeliste → Ausnahmen ganz entfernt.
- [x] 5 · Verifizieren — `/verify`: `pnpm check:throwaway`: Typen, Lint, Spuren, Doku, Modulgrenzen, Format, 14 200 Unit-Tests grün; DB-Tests grün bis auf Zeitüberschreitungen unter Last (drei fremde Wegwerf-Datenbanken parallel), die 30 betroffenen Dateien einzeln grün; CI entscheidet. `security-reviewer`: keine Blocker. `pnpm audit --prod`: 3 vorbestehende Funde (1 niedrig, 2 mittel), nichts aus diesem Paket. `pnpm test:coverage` nicht gelaufen; Pflichtbereich Mandantentrennung durch Formtests abgedeckt, keine neue Route oder Abfrage.
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-08 (Prüfer grün; Filter in Quittieren und Karten-Abfrage entfernt → rot); Muster in Skill `fluvo-multi-tenant` nachgetragen; Übergabe macht die Hauptsitzung

## Braucht von Sirat

- PR 295 mergen, sobald die CI grün ist.

## Ergebnis

- **Prüfer** (`packages/db/test/helpers/tenant-bound-sql.ts`): gebunden nur noch über `tenant_id = <Tenant der Sitzung>` oder transitiv über `tenant_id` einer selbst gebundenen Lesestelle, je Lesestelle ein Vergleich; eine Join-Kette ohne Anker, `tenant_id = $1`, blankes Vorkommen und Kommentare binden nicht. Grenzen (OR, `left join … on`, doppelte Vergleiche, Komma-Joins, Ziele von `update`) stehen im Kommentar.
- **Filter ergänzt** in 30 Dateien von `packages/core/src`, darunter `resolveOrderLines` (Varianten, Extras) und `resolveOpeningState` (Öffnungszeiten, Schließtage); Ausnahme im Vorschau-Formtest gestrichen. Fachlich unverändert.
- **Durchsicht aller Kern-Abfragen** ist jetzt ein fester Test (`packages/core/test/core-queries-tenant-bound.db.test.ts`): liest jede `sql`-Vorlage in `packages/core/src`, auch Bausteine für sich, **ohne Ausnahmen**. Dafür vergleichen auch Bausteine (`day-orders.ts`, `order-list-rows.ts`, Namensquellen in `owner-log.ts`, Ausfall-Liste) direkt mit dem Tenant der Sitzung statt mit dem einer umgebenden Abfrage — gleichwertig, aber einzeln prüfbar.
- **Gegenprobe:** Filter in `acknowledge-order.ts` und `order-lines.ts` entfernt → Kern-Formtest und Vorschau-Formtest rot mit Datei und Zeile.
- **Nicht in diesem Paket (Folgepaket vorgeschlagen):** Schreibstellen (`update … where id = …`, rund 36) prüft die Formprüfung nicht; `resolveSession` in `packages/db/src/auth-resolvers.ts` liest ohne Filter; das Druck-Modul bindet über einen Parameter statt über den Tenant der Sitzung (33 Stellen). Überall greift RLS; kein Weg zu fremden Daten gefunden.

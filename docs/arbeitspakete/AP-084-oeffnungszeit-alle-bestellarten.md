# AP-084 · Öffnungszeit gilt auch für Abholung und Mitnehmen

- **Status:** freigegeben (gebaut und verifiziert, PR #67; Vorführung 2026-11-04 ohne den Zustand „geschlossen“)
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-03
- **Herkunft:** Entscheidung Sirat 2026-10-27 (AP-070 F2), bisher ohne eigenes AP; im Abgleich 2026-11-03 wiedergefunden
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen, committen, PR
- **Phase:** Vorführen (Zustand „geschlossen“ noch nicht gezeigt)
- **Rang:** 2.92 — Risiko: Abholung lässt sich auch außerhalb der Öffnungszeit anlegen
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-03 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich außerhalb der Öffnungszeit deutlich sehen, dass geschlossen ist und wann wieder geöffnet wird, damit ich keine Bestellung annehme, die niemand zubereitet.

Der Kern prüft die Öffnungszeit laut Quelltext heute nur bei Lieferung. Der Prototyp zeigt oben „Geschlossen, öffnet um …“ und sperrt das Anlegen. Die Uhrzeit „öffnet um“ liefert der Server noch nicht.

**Vorführung:** Öffnungszeit in den Testdaten schließen: Hinweis oben, Anlegen gesperrt, für alle drei Bestellarten.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang), Regel 5 · Kern `order-quote.ts`, FA-05 · Abgleich mit Großbestellung und Vorbestellung beim Plan
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Annahmestopp (FA-23), Ausnahme „trotzdem anlegen“, falls nicht entschieden

## Abnahmekriterien

- [x] `createOrder` und Vorschau lehnen außerhalb der Öffnungszeit für alle Bestellarten über dieselbe Prüfung ab; Tests zuerst, Zwei-Tenant-Test.
- [x] Die Vorschau nennt, wann wieder geöffnet wird.
- [x] Die Seite zeigt den Hinweis (Tablet: unter der Eingabespalte, Abweichung siehe Ergebnis) und sperrt „Bestellung anlegen“ mit Grund.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Skills `fluvo-core-domain`, `fluvo-design-system` | Kern, Oberfläche |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [x] 1 · Planen — Form mit `architect`, Nachtrag in ADR 0040; Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen
- [x] 2 · Testen zuerst — rot wegen fehlendem Verhalten: Kern und Schema 61, Oberfläche 30, Seed 2, Nacharbeit 11. Zwei-Tenant- und E2E-Fälle nachträglich, nicht gegen alten Code rot gesehen
- [x] 3 · Bauen — Tests grün. Eine Prüfung in `quoteOrder`, rund 40 Test-Suites bekommen Öffnungszeiten; `pnpm seed` bleibt rund um die Uhr offen, `pnpm seed:closed` schließt
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `react-reviewer`, `a11y-architect`, `database-reviewer` ohne Vorwissen, Blocker: keine. Muss behoben: eine Definition für den Öffnungszustand; wahrer Text bei über 14 Tagen
- [x] 5 · Verifizieren — `pnpm check` grün (4688 Unit/Web, 1482 DB), `pnpm test:e2e` 504 grün, `pnpm demo` grün, `pnpm audit --prod` ohne Funde, Kontrast 5,91:1 hell und 8,07:1 dunkel, `security-reviewer` ohne Blocker und Muss; Pflichtbereich `createOrder` und Mandantentrennung mit Tests; Abdeckung 56 % nur Unit-Projekt, kein Maß
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Bei der Vorführung zu bestätigen: Keine Ausnahme „trotzdem anlegen“; Vorbestellungen gibt es noch nicht und bekommen dann eine eigene Regel.

## Ergebnis

Stand 2026-11-04: gebaut und verifiziert, noch nicht vorgeführt, deshalb nicht `fertig (geprüft)`.

**Für die Vorführung, Entscheidung bei Sirat:**

- Der Hinweis steht auf dem Tablet unter der Eingabespalte, nicht oben: Oben würde die erste Antwort die Artikelzeilen unter dem Finger verschieben. Abweichung vom Prototyp und vom Kriterium, kleine CSS-Änderung, falls Sirat oben will.
- Keine Ausnahme „trotzdem anlegen“.
- Auch die Telefon-KI nimmt außerhalb der Öffnungszeit keine Abholung mehr an, die Regel gilt für alle Kanäle.
- Ändern einer angelegten Bestellung ist nicht mehr gesperrt, auch nicht beim Adresswechsel.
- Vorführen mit `pnpm seed:closed`; zurück mit `pnpm seed`.

**Benannte Abweichungen vom Prototyp:** Leerer Zettel zeigt keinen Hinweis, weil ohne Artikel keine Vorschau hinausgeht. Der Satz zu Vorbestellungen ist weggekürzt. Der Hinweis trägt kein `role="status"`, die Ansage läuft über die bestehende Region.

**Offen:**

- Am Gerät: Vorleser, 200 % Zoom, Graustufen; Modus „Tastatur offen“ ist per e2e nur für Abholung geprüft.
- Schlussantwort `closed` beim Anlegen und das Neufragen zur Öffnung sind nur mit gefälschter Uhr in Vitest geprüft.
- Die Abfrage der Ausnahmen hat keine Obergrenze und nutzt den Index nicht. Bei wenigen Einträgen unkritisch; bei vielen Jahren im Voraus begrenzen.

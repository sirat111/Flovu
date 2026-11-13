# AP-097 · Doppelte Helfer zusammenführen

- **Status:** freigegeben (pausiert)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (Prüfung der PRs #94–#97 auf Doppeltes, 2026-11-09)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09
- **Phase:** Testen zuerst
- **Rang:** 2.97 — Notwendigkeit: vor AP-096, sonst wird die Zurück-Logik fünfmal kopiert
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** —

## Ziel

> Als Sirat will ich, dass jede Regel im Code nur an einer Stelle steht, damit eine Änderung nicht an einer zweiten Kopie vergessen wird.

Die Kleinbefunde (AP-090) haben einige Helfer ein zweites Mal gebaut, obwohl es schon einen gab. Nichts davon ist ein Fehler; das Verhalten bleibt gleich.

**Vorführung:** keine sichtbare Änderung; Nachweis über `pnpm check` und E2E. Bei Punkt 1 prüft Sirat am Tablet, dass „Zurück“ im Storno-Blatt weiter nur das Blatt schließt.

## Einordnung

- **Berührt:** [FEST] nichts (reines Aufräumen) · [OFFEN] nichts
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Zurück-Taste für Notiz, Zeit, Adresse und Ändern ([AP-096](AP-096-zurueck-ein-blatt.md)); Zeichenregel der übrigen Freitexte (AP-095, dort fehlt noch `CONTROL_OR_FORMAT` in `http/menu-reads.ts`)
- **Voraussetzung:** PR #97 ist gemergt (erfüllt 2026-11-09).

## Abnahmekriterien

- [ ] 1 · Ein Verlaufs-Baustein für Blätter: `useSheetHistory` (`new-order/use-sheet-history.ts`) wird allgemein nutzbar, das Storno-Blatt (`OrdersView.tsx`, `order-url.ts`) nutzt ihn statt eigener Verlaufslogik; die Form des Verlaufseintrags (`orderEntry` / `isSheetEntry` in `today/use-today-sheet.ts`) ist einmal definiert
- [ ] 2 · Ein Logeintrag bei kaputter Server-Antwort: die Kopie `logInvalidResponse` in `routes/orders.ts` und die eigene Fassung der Vorschau entfallen, alle nutzen die aus `maintenance-notes.ts`
- [ ] 3 · Eine Prüfung der Bestell-ID: alle Bestellrouten prüfen die Pfad-ID mit `OrderIdSchema`; der Beleg nutzt `StoredIdSchema` statt eines eigenen `z.guid()`
- [ ] 4 · Eine Listen-Prüfung je Zeile: `Classified` und `classifyPage` liegen einmal in `order-list-rows.ts`, `day-orders.ts` nutzt sie mit; `outage-orders.ts` nimmt `InvalidRowHook`
- [ ] 5 · Kleinkram: die Regel „ID klein schreiben“ an einem Ort (`keyUseOf` / `findExisting`); Meldung `key_reused` einmal in `use-order-commands.ts`; Freitext-Felder über eine Fabrik wie `addressField`; doppelter Zeichen-Testblock in `change-order-note.test.ts` gekürzt; `movableClock` und die Drossel-Testhilfe unter `apps/api/test/helpers/`; `isDayList` aus `e2e/offline.spec.ts` mitbenutzt
- [ ] 6 · Hinweis-Kommentar: Personendaten-Muster im Hook und `REDACTED_FIELDS` im Logger verweisen aufeinander

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Bestehende Tests müssen vor und nach jedem Schritt grün sein; fehlt ein Test für das Verhalten, zuerst schreiben |
| 2 | `code-reviewer` + `react-reviewer` | Prüfung, ohne Vorwissen |
| 3 | `database-reviewer` | nur bei Punkt 5 (`keyUseOf` nach `@fluvo/db`) |

## Schritte

Plan `planner` 2026-11-09. Vier PRs; Charakterisierungstests (auf dem alten Code grün) sind je der erste Commit.

1. **Server** (Punkte 2–4, Kleinschreibung aus 5): ein `logInvalidResponse` mit den heutigen Ereignis- und Logtexten; ein Drosselschlüssel je Gerät; ID-Prüfung über `OrderIdSchema` (Eingang) bzw. `StoredIdSchema` (gespeichert) ohne geänderten Antwortcode; `Classified`/`classifyPage` einmal in `order-list-rows.ts`; Kleinschreibung der Bestell-ID einmal in `@fluvo/db`.
2. **Schemas und Testhilfen** (5, 6): Freitext-Fabrik statt sechs Feldketten, doppelter Zeichen-Testblock gekürzt, `movableClock` unter `apps/api/test/helpers/`, `key_reused` einmal, Querverweis Hook ↔ Logger.
3. **Verlaufs-Baustein** (1, Teil 1): `useSheetHistory` mit Seite als Parameter, Eintragsform `{ order }` nur in `order-url.ts`.
4. **Storno-Blatt** (1, Teil 2) auf den Baustein, mit E2E am Tablet-Format; danach prüft Sirat am Tablet.

Weggelassen (Nutzen zu klein): `isDayList` teilen, Drossel-Testschleifen zusammenlegen, weitere Doppelzweige in `use-order-commands.ts`. Punkt 3 nicht wörtlich: „Geliefert/Übergeben“ und „Stornieren“ behalten 400 bei ungültiger ID (Sirat), die Leser das lockere Muster (`StoredIdSchema`).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, 2026-11-09), **Sirat hat freigegeben** am 2026-11-09
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

**Pausiert am 2026-11-11 (Sirat):** Der Bau-Platz geht an AP-116 (Ereignis-Weg, Druck-Modul). Teil 3 liegt mit drei Commits ungepusht im Worktree `w-ap-097c` (Zweig `refactor/ap-097-zurueck-baustein`) und muss beim Fortsetzen auf `main` nachgezogen werden.


Entschieden 2026-11-09:
- Plan mit vier PRs freigegeben; Jarvis merged bei grüner CI.
- „Ändern“ bekommt im Verlaufs-Baustein seine eigene Seite (seltener Randfall, mit Test).
- 400 statt 404 bei ungültiger ID für „Geliefert/Übergeben“ und „Stornieren“ bleibt so; kein eigenes Paket.

## Ergebnis

Wird beim Abschluss ausgefüllt.

# AP-097 · Doppelte Helfer zusammenführen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (Prüfung der PRs #94–#97 auf Doppeltes, 2026-11-09)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09
- **Phase:** Planen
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

1. Punkt 1 (Oberfläche), danach 2–4 (Server), zum Schluss 5 und 6.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Code-Ansage: erteilt 2026-11-09 („ja ap97 anfangen“). Offen: Freigabe des Plans.

## Ergebnis

Wird beim Abschluss ausgefüllt.

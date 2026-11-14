# AP-140 · Inhaber-Bereich: Speichern eines Artikelplans herauslösen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S2)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.72 — Notwendigkeit: größter Einzelhebel in der längsten Datei des Inhaber-Bereichs
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Gründer will ich, dass das Speichern eines Artikelplans im Inhaber-Bereich in einem eigenen, einzeln prüfbaren Teil liegt, damit Änderungen an der Kartenpflege nicht mehr die ganze Seite berühren.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** sichtbare Texte, Verhalten, gemeinsame Bausteine mit anderen Seiten

## Abnahmekriterien

- [x] `sendPlan` samt `savePlan` und `confirmLegal` liegen außerhalb von `apps/web-staff/src/owner/OwnerShell.tsx` (in `use-item-plan.ts`)
- [x] Die längste Funktion von `OwnerShell.tsx` ist gesunken (1395 → 1193 Zeilen); die Komplexität blieb bei 94
- [x] Kein bestehender Test wurde geändert
- [x] Prüfkette grün (CI des Pull Requests)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent | heutiges Verhalten mit Tests festhalten, dann herauslösen |
| 2 | `code-reviewer`, `react-reviewer` | Prüfung ohne Vorwissen |
| 3 | Jarvis | Prüfkette, Pull Request |

## Schritte

1. Vorhandene Tests grün laufen lassen; wo Verhalten ungetestet ist, zuerst einen Test dafür.
2. Herauslösen, Größenwerte neu messen.
3. Prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Scheibenplan im Epic AP-138; Sirat: „jetzt als Epic“ (2026-11-13)
- [x] 2 · Testen zuerst — 8 neue Tests, zuerst am alten Code grün, mit zwei absichtlichen Fehlern rot
- [x] 3 · Bauen — herausgelöst nach `use-item-plan.ts`, `item-plan.ts`, `menu-page.ts`; bestehende Tests unverändert grün
- [x] 4 · Prüfen — unabhängige Prüfung ohne Vorwissen: keine Verhaltensänderung, keine Blocker
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** `apps/web-staff/src/owner/use-item-plan.ts` (Speichern und Bestätigen eines Artikelplans), `item-plan.ts`, `menu-page.ts`.
- **Größe:** längste Funktion von `OwnerShell.tsx` 1395 → 1193 Zeilen (Ausgangswert der Folgescheibe S3); die Komplexität blieb bei 94, das geschätzte Ziel „etwa 75“ wurde nicht erreicht.
- **Folge:** Scheiben S3 ([AP-143](AP-143-inhaber-pflege-befehle.md)) und S4 ([AP-145](AP-145-inhaber-laden.md)).

# AP-147 · Neue Bestellung: Schritt „Artikel“ herauslösen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S7)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.79 — Notwendigkeit: dritter Schnitt in der größten Datei der Oberfläche
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Annahme-Kraft will ich, dass der Schritt „Artikel“ der Seite „Neue Bestellung“ ein eigener, einzeln prüfbarer Teil ist, damit Änderungen an Suche und Karte nicht mehr die ganze Seite berühren.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Anlegen, Senden und Sperrgründe (Scheibe S8), sichtbare Texte, Verhalten

## Abnahmekriterien

- [x] Suchfeld, Karte, Treffer, Hinweise und Handgriffe des Schritts „Artikel“ liegen als zustandslose Komponente außerhalb von `apps/web-staff/src/new-order/NewOrderPage.tsx`
- [x] Die Größenwerte von `NewOrderPage.tsx` sind gesunken (längste Funktion 1155 → 955, Komplexität 124 → 116)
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
- [x] 2 · Testen zuerst — 18 neue Tests (Fokus, Inhalt und Cursor des Suchfelds über alle Suchzustände, gesperrte Treffer, In-Sicht-Holen, direkt wiederholte Ansage), zuerst am alten Code grün
- [x] 3 · Bauen — herausgelöst nach `ItemsStep.tsx`, `use-items-step.ts` (vier kleine Hooks) und `menu-entries.ts`; bestehende Tests unverändert grün
- [x] 4 · Prüfen — unabhängige Prüfung ohne Vorwissen: keine Verhaltensänderung, kein Befund; 143 Ende-zu-Ende-Tests der Seite grün
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** unter `apps/web-staff/src/new-order/` die zustandslose Komponente `ItemsStep.tsx`, der Zustand des Schritts in `use-items-step.ts` (vier kleine Hooks), die Nachschlage-Funktionen der Karte in `menu-entries.ts`; `SearchSaid.kind` ist eine feste Liste statt freien Texts; 18 neue Tests.
- **Größe:** längste Funktion von `NewOrderPage.tsx` 1155 → 955 Zeilen, Komplexität 124 → 116.
- **Offen:** nichts aus dieser Scheibe außer der Vorführung.

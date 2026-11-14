# AP-135 · Ende-zu-Ende-Tests für fünf Inhaber-Seiten

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit AP-130, Workstream WS-16, Befund E2-04)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja, nur Tests — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans ohne Einzelfreigabe)
- **Phase:** Sichern
- **Rang:** 3.65 — Risiko: fünf Inhaber-Seiten sind im echten Browser und am Handy-Format nie auf Barrierefreiheit und Überlauf geprüft
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Inhaber will ich, dass auch Mitarbeiter und Geräte, Lieferzonen, Öffnungszeiten, Protokoll und Profil im echten Browser auf Barrierefreiheit und Handy-Format geprüft sind, damit ich diese Seiten am Handy verlässlich bedienen kann.

Nur neue Testdateien unter `e2e/`. Findet ein Test einen echten Mangel der Oberfläche, wird der Mangel berichtet und nicht der Test weich gemacht; die Behebung ist ein eigenes Paket.

**Vorführung:** `pnpm test:e2e` für die neuen Dateien; Liste der gefundenen Mängel.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln unberührt) · Skill `fluvo-accessibility`, Design-System „Fokus“ (ADR 0032)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Behebung gefundener Mängel, Ende-zu-Ende-Tests in der CI (braucht Sirats Entscheidung zum Actions-Budget)

## Abnahmekriterien

- [x] Je ein Spec für Mitarbeiter und Geräte, Lieferzonen, Öffnungszeiten, Protokoll und Profil
- [x] Jeder Spec prüft axe (WCAG 2.2 AA) in hell und dunkel und keinen waagerechten Überlauf bei 360 px
- [x] Jeder Spec geht einen Handgriff der Seite einmal durch (bei Öffnungszeiten eine Urlaubs-Ausnahme, kein Wochen-Zeitfenster; im Profil das Farbschema)
- [x] Gefundene Mängel stehen einzeln im Ergebnis; kein Test wurde dafür abgeschwächt (keine gefunden)
- [x] `pnpm typecheck`, Lint der neuen Dateien, `pnpm format:check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `e2e-runner`, Skill `fluvo-accessibility` | Specs schreiben und laufen lassen |
| 2 | `a11y-architect` | Gegenlesen der Specs und der Mängel |
| 3 | Jarvis | Prüfbefehle, Pull Request |

## Schritte

1. Specs nach dem Muster `e2e/inhaber-unvollstaendig.spec.ts`.
2. Laufen lassen, Mängel sammeln.
3. Gegenlesen, Pull Request.

## Arbeitszyklus

- [x] 1 · Planen — Plan aus dem Audit (WS-16, E2-04); Sirat hat die Wellen am 2026-11-12 ohne Einzelfreigabe angesagt
- [x] 2 · Testen zuerst — fünf neue Specs, 15 Fälle, alle grün; zwei anfängliche Fehlschläge waren Fehler im Test, kein Mangel der Oberfläche
- [x] 3 · Bauen — entfällt (nur Tests)
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen, Blocker: keine; festes Datum im Öffnungszeiten-Test durch ein mitlaufendes ersetzt
- [x] 5 · Verifizieren — Typprüfung, Lint, Prozess-Spuren, Format grün; die ganze Prüfkette läuft in der CI des Pull Requests (die Specs sind nicht Teil von `pnpm check`)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- PR mergen; über gefundene Mängel entscheiden.

## Ergebnis

Stand 2026-11-13.

- **Entstanden:** `e2e/inhaber-mitarbeiter.spec.ts`, `inhaber-lieferzonen.spec.ts`, `inhaber-oeffnungszeiten.spec.ts`, `inhaber-protokoll.spec.ts`, `inhaber-profil.spec.ts` (je 3 Fälle).
- **Befund:** kein Mangel. Kein axe-Verstoß in hell oder dunkel, kein waagerechter Überlauf bei 360, 768 und 1280 px, die geprüften Tippflächen mindestens 44 × 44 px.
- **Nicht abgedeckt:** Ändern eines Wochen-Zeitfensters der Öffnungszeiten (der Seed öffnet rund um die Uhr, ein Test dazu wäre brüchig); Erzeugen eines Geräte-Codes; das Abmelden selbst.
- **Aufgefallen:** Die Profil-Seite hat kein Feld für Adresse und Telefon des Restaurants. Ob diese Stammdaten an anderer Stelle gepflegt werden, ist nicht nachgesehen (Frage an Sirat).
- **Offen:** Ende-zu-Ende-Tests laufen weiter in keiner Automatik (Entscheidung Sirat zum Actions-Budget).

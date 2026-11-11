# AP-102 · Speisekarte: Name, Nummer, Kategorie, Extras, Allergene, Steuersatz

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.14 — Notwendigkeit: Speisekarte fertig (Sirat); Allergene und Steuersatz nur mit Warnung
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich auch Name, Nummer, Kategorie, Extras je Größe, Allergene und Steuersatz eines Gerichts pflegen, damit die Karte vollständig ist.

**Vorführung:** Ein Gericht umbenennen und in eine andere Kategorie schieben, ein Extra mit Preis je Größe anlegen, Allergene und Steuersatz mit Warnung ändern.

## Einordnung

- **Berührt:** FA-12 · [OFFEN] Q17 (Haftung; die Annahme zeigt weiter keine Allergene) · Prototyp `inhaber-speisekarte`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Allergene in der Annahme anzeigen (Q17) · Extras je Größe (eigenes Folgepaket, braucht Migration für Schreibrechte auf `menu_options`/`menu_option_variant_prices`)

## Abnahmekriterien

- [x] 1 · Kern-Befehle für Name, Nummer, Kategorie und Extras je Größe, mit Tests und Event — Extras je Größe in AP-107
- [x] 2 · Allergene und Steuersatz nur vom Inhaber und nur nach bestätigter Warnung, im Event-Log
- [x] 3 · Seite zeigt und pflegt alles; Hinweis „Ohne Allergen-Angabe“ in der Liste
- [x] 4 · Zwei-Tenant-Tests
- [x] 5 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; bei der Vorführung 2026-11-11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Bauen |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Schemas: Bodies für Name/Nummer/Kategorie und für Allergene/Steuersatz mit bestätigter Warnung (Vorher-Stand im Body), Pflege-Lesung um Steuersatz und Allergene der Gerichte auf der Karte, Ereignisart `menu_item.details_changed`, Allergenliste höchstens 14
2. Kern: `changeMenuItemDetails` (Nummer vergeben → `item_number_taken`, fremde Kategorie → `not_found`) und `changeMenuItemLegal` (nur Inhaber; Vorher-Stand weicht ab → `confirmation_stale`; schon Zielstand → `changed: false`); DB-Tests mit Zwei-Tenant-Fall
3. Routen `POST /menu/items/:id/details` und `…/:id/legal` nur für den Inhaber, Zod, `withTenant`, Drossel; Routentests (401, 403, 400, 404 fremd, 409, Ereignis mit Person, `GET /menu` weiter ohne Allergene)
4. API-Client der Web-App für beide Wege
5. Seite: „Ohne Allergen-Angabe“ in der Liste; im Blatt Name, Nummer, Kategorie, Allergene und Steuersatz; Warnblatt „Rechtliche Angaben ändern?“ vor dem Senden; Allergene beim neuen Artikel
6. Komponententests zuerst (rot), dann bauen bis grün
7. Ganzer Bildschirm gegen den Prototyp, Läufe `typecheck`, `lint`, `check:traces`, `check:docs`, `depcruise`, `format:check`, `test`, `kontrast.mjs`
8. Prüfen ohne Vorwissen, `/verify`, PR gegen `main` (Jarvis)

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09; Extras abgetrennt (Jarvis 2026-11-09, braucht Migration)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Schemas, API-Client und Seite 56 von 58 (Bodies, Pflege-Lesung, Ereignisart, `changeDetails`/`changeLegal`, „Ohne Allergen-Angabe“, Warnblatt fehlten); Kern- und Routentests für `changeMenuItemDetails`, `changeMenuItemLegal`, Pflege-Lesung und beide Routen vor dem Bau geschrieben, ohne DB-Lauf (Umgebungsdatei fehlt in der Kopie)
- [x] 3 · Bauen — `pnpm test` grün (6509), Typprüfung, Lint, Spuren, Doku, Modulgrenze, Format, Kontrast grün; Bildschirm hell/dunkel bei 360, 800 und 1280 px ohne Überlauf; `pnpm test:db` läuft in der CI
- [x] 4 · Prüfen — `code-reviewer`, `compliance-guard`, `react-reviewer` (inkl. Barrierefreiheit), `tenant-isolation-guard` (ohne Vorwissen); Blocker des `compliance-guard` behoben: Allergene und Steuersatz nur noch über den bestätigten Weg; dazu LMIV-Beschriftungen, Änderungen im Warnblatt vorgelesen, Q17 ergänzt
- [x] 5 · Verifizieren — `pnpm audit --prod` ohne Befund, keine Geheimnisse und keine NUL-Bytes im Diff; CI mit `pnpm test:db` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

—

## Ergebnis

Name, Nummer, Kategorie, Allergene und Steuersatz pflegbar, die rechtlichen Angaben nur nach Warnung; Haftung bleibt Q17.

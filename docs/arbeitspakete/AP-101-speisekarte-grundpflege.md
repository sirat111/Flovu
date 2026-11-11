# AP-101 · Speisekarte: Liste, momentan aus, Preise, neu, archivieren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.13 — Notwendigkeit: heute ist nur die Zutatenpflege gebaut; Karte selbst pflegen (FA-12)
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich meine Karte durchsuchen, Gerichte ausschalten, Preise je Größe ändern, neue Gerichte anlegen und alte von der Karte nehmen, damit die Annahme immer die richtige Karte hat.

**Vorführung:** Ein Gericht auf „momentan aus“, einen Preis ändern, ein Gericht neu anlegen (ohne Preis abgelehnt), eins von der Karte nehmen und wiederherstellen; die Annahme sieht es sofort.

## Einordnung

- **Berührt:** FA-12 · Regel 9 (eine Speisekarte) · Kern `createMenuItem`, `updateMenuItem`, `setMenuItemAvailability`, `archiveMenuItem`, `restoreMenuItem` (ohne Route) · Prototyp `inhaber-speisekarte`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Name, Nummer, Kategorie, Extras, Allergene, Steuersatz (AP-102)

## Abnahmekriterien

- [x] 1 · Routen für die vorhandenen Kern-Befehle mit der Rollenregel des Kerns, Zwei-Tenant-Tests
- [x] 2 · Lese-Route einschließlich archivierter Gerichte
- [x] 3 · Seite: Suche, Kategorien, „momentan aus“, Preis je Größe, neues Gericht, von der Karte nehmen und wiederherstellen; die Zutatenpflege aus AP-094 bleibt erreichbar
- [x] 4 · Jede Änderung steht im Event-Log mit Person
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

1. Schemas: Route-Bodies für Anlegen (mit Idempotenz-Schlüssel), Preise, „momentan aus“, von der Karte nehmen, wiederherstellen; Antworten; Lese-Form der Pflege (alle Kategorien, archivierte Gerichte mit Größen und Preisen in Cent)
2. Kern: `createMenuItem` wiederholbar über den Idempotenz-Schlüssel (dieselbe Anlage statt eines zweiten Gerichts), Lesung `readMenuMaintenance`; DB-Tests mit Zwei-Tenant-Fall
3. Routen `GET /menu/maintenance`, `POST /menu/items`, `…/:id/prices`, `…/:id/availability`, `…/:id/archive`, `…/:id/restore` mit der Rollenregel des Kerns (Annahme darf „momentan aus“ und von der Karte nehmen, alles andere nur der Inhaber), Zod, `withTenant`, Drossel; Routentests (401, 403, 400, Zwei-Tenant, Ereignis mit Person, Annahme sieht es bei der nächsten Lesung)
4. API-Client der Web-App für die neuen Wege, Antworten an der Grenze geprüft
5. Seite: „momentan aus“/„wieder an“ je Zeile, Preis je Größe und „von der Karte nehmen“ im Blatt des Gerichts (Zutaten bleiben dort), Blatt „Neuer Artikel“ (ohne Preis abgelehnt), Abschnitt „Von der Karte genommen“ mit Wiederherstellen
6. Komponententests zuerst (rot), dann bauen bis grün
7. Ganzer Bildschirm gegen den Prototyp, hell/dunkel, 360–1280 px; Läufe `typecheck`, `lint`, `check:traces`, `check:docs`, `depcruise`, `format:check`, `test`
8. Prüfen ohne Vorwissen, `/verify`, PR gegen `main` (Jarvis)

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Schemas (26 von 27, fehlende Bodies und Pflege-Lesung), Seite (21 von 21, kein „Momentan aus“, kein Preisfeld, kein „Neuer Artikel“), API-Client (Methoden fehlten); Kern- und Routentests gegen `readMenuMaintenance`, wiederholbares Anlegen und die fünf Routen vor dem Bau geschrieben, ohne DB-Lauf (Umgebungsdatei fehlt in der Kopie)
- [x] 3 · Bauen — `pnpm test` grün (6447), Typprüfung, Lint, Spuren, Doku, Modulgrenze, Format grün; `pnpm test:db` läuft in der CI
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `a11y-architect`, `type-design-analyzer` (ohne Vorwissen), Blocker: keine; nachgebessert: NUL-Byte als Escape, höchstens 20 Größen, Preisfeld-Fehler am Feld, Preis-Entwurf bleibt nach Abbruch, Zutaten zugeklappt, `idempotency_key_reused` als Konflikt
- [x] 5 · Verifizieren — `pnpm audit --prod` ohne Befund, keine Geheimnisse und keine NUL-Bytes im Diff; CI mit `pnpm test:db` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

—

## Ergebnis

Karte durchsuchen, „momentan aus“, Preise, neues Gericht, von der Karte nehmen und zurückholen.

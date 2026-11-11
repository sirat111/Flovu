# AP-107 · Speisekarte: Extras je Größe pflegen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber; aus AP-102 ausgegliedert, weil Extras eine Migration brauchen)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.19 — Notwendigkeit: Speisekarte fertig (Sirat); ohne Pflege stehen Extras nur in Testdaten
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich die Extras eines Gerichts mit Preis je Größe anlegen, ändern und entfernen, damit die Annahme die richtigen Extras anbietet.

**Vorführung:** Ein Extra mit Preis je Größe anlegen, einen Preis ändern, ein Extra entfernen; die Annahme bietet es sofort an bzw. nicht mehr an; im Protokoll steht die Änderung.

## Einordnung

- **Berührt:** FA-12 · Regel 9 (eine Speisekarte) · Prototyp `inhaber-speisekarte` (Abschnitt Extras) · Migration für Schreibrechte auf `menu_options`, `menu_option_variant_prices` (heute nur SELECT, Migration 0004)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Allergene und Steuersatz (AP-102), Zutaten (AP-094)

## Abnahmekriterien

- [x] 1 · Migration 0027: INSERT und spaltenweises UPDATE für `fluvo_app` auf `menu_options` und `menu_option_variant_prices`, kein DELETE; Entfernen heißt archivieren; partieller Unique-Index für Extra-Namen je Gericht unter den aktiven
- [x] 2 · Kern-Befehle: Extra anlegen (Preis je Größe), Preise ändern, entfernen und wiederherstellen; typisierte Ergebnisse, Ereignis mit Person; alle Leser überspringen archivierte Extras
- [x] 3 · Routen nur für den Inhaber, Zwei-Tenant-Tests, Drossel wie die übrige Pflege
- [x] 4 · Seite: Extras im Blatt des Gerichts wie im Prototyp; Geld nur in Cent
- [x] 5 · Protokoll zeigt die neuen Ereignisse im Bereich Speisekarte
- [x] 6 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; bei der Vorführung 2026-11-11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Bauen |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Migration 0027 (drizzle-kit): partieller Unique-Index `menu_options_tenant_item_name_uq` (je Gericht, ohne Groß/klein, nur aktive); Grants von Hand: INSERT + UPDATE (`archived_at`) auf `menu_options`, INSERT + UPDATE (`surcharge_cents`) auf `menu_option_variant_prices`, kein DELETE. Grant-Tests als Anforderungsänderung nachziehen.
2. Schemas: Eingaben, Route-Bodies und Antworten der vier Befehle; Ereignisarten `menu_option.created`, `.price_changed`, `.archived`, `.restored` mit Lese-Formen; Protokoll-Zeilen (Bereich Speisekarte); Pflege-Lesung nennt entfernte Extras je Gericht.
3. Kern-Befehle `createMenuOption` (Preis für jede Größe, Idempotenz-Schlüssel wie `createMenuItem`), `changeMenuOptionPrices`, `archiveMenuOption`, `restoreMenuOption`; typisierte Ergebnisse, Ereignis mit Person, nur IDs und Cent. Leser: Annahme-Karte und Preisberechnung überspringen Archiviertes schon; Test belegt, dass Bestellungen ihren Extra-Preis behalten.
4. Routen in `owner-menu.ts` (nur Inhaber, gleiche Drossel), Zwei-Tenant-Tests.
5. Protokoll: Lesung im Kern, Sätze in `owner-log-text.ts`.
6. Seite: Abschnitt „Extras und Aufpreise“ im Blatt des Gerichts wie im Prototyp (Preise je Größe mit dem gemeinsamen „Speichern“), dazu Extra anlegen, entfernen und wiederherstellen; Geld nur über die Euro-Eingabe in Cent.
7. Prüfläufe: `pnpm typecheck && lint && check:traces && check:docs && depcruise && format:check && test`, `test:db` gegen Wegwerf-DB, `kontrast.mjs`; danach Prüfen ohne Vorwissen, `/verify`, PR (Jarvis).

## Arbeitszyklus

- [x] 1 · Planen — Auftrag liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Grants/Index ohne 0027 (7 Fälle, 42501 bzw. fehlender Index), Kern `createMenuOption is not a function`, Routen 404, Protokoll-Sätze und Blatt (Abschnitt fehlt)
- [x] 3 · Bauen — Tests grün (unit 6860, db 2598), keine Hook-Blockade offen; Blatt im Browser hell/dunkel bei 1280 und 360 px durchgespielt
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer` (inkl. Mandantentrennung), `a11y-architect` (inkl. React-Muster) ohne Vorwissen, Blocker: keine; nachgebessert: Folgen beim Entfernen vorgelesen, Zutat- und Extra-Formular sperren sich gegenseitig, Abschnitt bei offenem Formular nicht zuklappbar, Fehlertexte, Tenant-Filter an der Sperre
- [x] 5 · Verifizieren — `pnpm test:db` lokal gegen Wegwerf-Datenbank grün (2598), Kontrast grün, `pnpm audit --prod` ohne Befund, keine Geheimnisse und keine NUL-Bytes im Diff; CI grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

—

## Ergebnis

Extras mit Preis je Größe anlegen, ändern, entfernen, zurückholen, im Protokoll (Migration 0027).

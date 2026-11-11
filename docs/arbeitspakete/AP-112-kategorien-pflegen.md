# AP-112 · Kategorien pflegen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.24 — Notwendigkeit: ohne neue Kategorie (z. B. Dessert) ist die Karte nicht vollständig pflegbar
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-10 · **Fertig am:** —

## Ziel

> Als Inhaber will ich Kategorien anlegen, umbenennen, sortieren und leere Kategorien entfernen, damit meine Karte z. B. auch „Dessert“ hat.

Heute gibt es keinen Befehl dafür; Kategorien kommen nur aus den Testdaten (`menu_categories`).

**Vorführung:** Kategorie „Dessert“ anlegen, umbenennen, nach oben sortieren; eine Kategorie mit Artikeln lässt sich nicht entfernen, eine leere schon; jede Änderung steht im Protokoll.

## Einordnung

- **Berührt:** Regel 9 (eine Speisekarte) · AP-101, AP-105 · Prototyp `inhaber-speisekarte`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Größen je Kategorie (AP-113)

## Abnahmekriterien

- [x] 1 · Pflegebefehl im Kern (anlegen, umbenennen, sortieren, entfernen) mit Ereignis fürs Protokoll
- [x] 2 · Kategorie mit Artikeln kann nicht gelöscht werden (typisiertes Ergebnis, sichtbarer Hinweis)
- [x] 3 · Routen nur für den Inhaber; Zwei-Tenant-Test für jede neue Route und Abfrage
- [ ] 4 · Prototyp `inhaber-speisekarte` zuerst ergänzt; ganzer Bildschirm dagegen abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `database-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

Vom `planner` nach der Freigabe.

## Arbeitszyklus

- [x] 1 · Planen — Kette freigegeben von Sirat am 2026-11-10
- [x] 2 · Testen zuerst — Schemas, Kern, Routen, Blatt rot wegen fehlender Befehle und Seite
- [x] 3 · Bauen — Tests grün, Migration 0030 (archived_at, eindeutiger Name)
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `react-reviewer` (zweimal) ohne Vorwissen; Blocker: keine; Nebenläufigkeit mit zwei Verbindungen getestet
- [x] 5 · Verifizieren — `pnpm check` grün, E2E 607/607, `drizzle-kit check` ohne Befund
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

—

## Ergebnis

Kategorien anlegen, umbenennen, sortieren (Pfeile und Ziehen), leere entfernen (archivieren); Migration 0030. Offen: Bildschirm-Abgleich hell/dunkel (Kriterium 4) bei der Vorführung; Ziehen am Tablet nicht am Gerät geprüft.

—

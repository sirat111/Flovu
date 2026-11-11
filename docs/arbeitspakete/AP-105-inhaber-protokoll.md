# AP-105 · Inhaber: Protokoll

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.17 — Nutzen: der Inhaber sieht, was die Annahme geändert hat; Allergene und Steuersatz brauchen die Spur (Q17)
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich sehen, wer wann was an Karte, Zeiten, Zonen und Personen geändert hat, damit ich Änderungen nachvollziehen kann.

**Vorführung:** Nach einer Änderung an der Speisekarte steht sie im Protokoll und auf der Übersicht, filterbar nach Bereich.

## Einordnung

- **Berührt:** Regel 7 (Event-Log nur lesen) · Prototyp `inhaber-protokoll`, Abschnitt in `inhaber-uebersicht`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Verlauf einzelner Bestellungen (steht an der Bestellung)

## Abnahmekriterien

- [x] 1 · Lese-Route über die Pflege-Ereignisse, nur Inhaber, Zwei-Tenant-Test, ohne Personendaten von Kunden
- [x] 2 · Seite nach Tag und Bereich, nur lesen; die Übersicht zeigt die letzten Änderungen der Annahme
- [x] 3 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; bei der Vorführung 2026-11-11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Zuordnung Ereignistyp → Bereich an einer Stelle (`packages/schemas`, `owner-log.ts`): Bereiche, Payload-Lese-Schemas je Typ, Antwort- und Query-Schema; „KI und Stopp“ vorerst ohne Typen
2. Index-Frage klären: die Lesung filtert `order_id is null` + Pflege-Typen, sortiert nach Zeit und ID — vorhandene Indizes passen nicht; Migration 0026 mit partiellem Index (entschieden, siehe „Braucht von Sirat“)
3. Tests zuerst (rot): Kern-Lesung `readOwnerLog` (Bereichsfilter, Cursor rückwärts, Obergrenze, kaputtes Ereignis fällt einzeln heraus, Name live aus `users`, Zwei-Tenant), Route `GET /api/owner-log` (nur Inhaber, Query-Prüfung, keine Kundendaten, keine Bestell-Ereignisse), Client-Texte, Seite und Übersicht
4. Kern-Lesung `readOwnerLog(tx, { area?, before?, limit })` mit Join auf `users`, `menu_items`, `delivery_zones`; Payload per `safeParse`
5. Route `GET /api/owner-log` (Inhaber, Zod, `withTenant`, Antwort gegen das Schema)
6. Client: `api/owner-log.ts` mit `defaultTransport`, Sätze an einer Stelle (`owner/owner-log-text.ts`)
7. Seite `/inhaber/protokoll` (Bereichsfilter, Tage, „Mehr laden“), Kachel und Abschnitt „Was die Annahme geändert hat“ auf der Übersicht
8. hell/dunkel, 360–1280 px, Tippziele, Kontrastpaare; ganze Prüfkette

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Kern-Lesung (Export fehlte), Route (404), Client und Sätze (Modul fehlte), Seite, Übersicht und Pfad (Kachel/Abschnitt/Pfad fehlten); Schema-Datei entstand vor ihrem Test
- [x] 3 · Bauen — Tests grün (Einheit/Oberfläche und alle DB-Tests gegen eine Wegwerf-Datenbank), keine Hook-Blockade offen
- [x] 4 · Prüfen — `database-reviewer` (inkl. Code und Mandantentrennung), `compliance-guard`, `react-reviewer` (inkl. Barrierefreiheit) ohne Vorwissen, Blocker: keine; nachgebessert: Fokus nach der letzten Seite, Ansage nach Bereichswechsel, „mit Warnung“ auf der Übersicht; Namen im Protokoll von Sirat entschieden (ADR 0052, Nachtrag)
- [x] 5 · Verifizieren — `pnpm test:db` lokal gegen Wegwerf-Datenbank grün (2530), `pnpm audit --prod` ohne Befund, keine Geheimnisse und keine NUL-Bytes im Diff; CI grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

- **Index für die Protokoll-Lesung (Migration)** — entschieden (Jarvis, 2026-11-09): Migration 0026, partieller Index `(tenant_id, occurred_at, id) where order_id is null`, ohne feste Typliste. Frage war: Pflege-Ereignisse haben `order_id` null; kein vorhandener Index auf `order_events` trägt „Tenant, nur Pflege-Ereignisse, nach Zeit rückwärts“. Ohne neuen Index liest jede Seite alle Ereignisse des Restaurants (wächst mit jeder Bestellung). 

## Ergebnis

Protokoll der Pflege-Änderungen mit Person und Bereichsfilter, Abschnitt auf der Übersicht (Migration 0026, ADR 0052).

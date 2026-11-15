# AP-115 · Hinweis auf unvollständige Bestellung erledigen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-11-15
- **Herkunft:** Auftrag Sirat (Befund der Vorführung Inhaberbereich 2026-11-11)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-15 („mach das weg“)
- **Phase:** — (abgeschlossen)
- **Rang:** 2.94 — Nutzen: ein beendeter Fehlerfall bleibt sonst dauerhaft sichtbar, ohne dass jemand etwas tun kann
- **Epic:** —
- **In Arbeit seit:** 2026-11-15 · **Fertig am:** 2026-11-15

## Ziel

> Als Inhaber will ich einen Hinweis auf eine unvollständig gespeicherte Bestellung als gesehen markieren, damit er bei mir und auf dem Annahme-Tablet verschwindet.

Heute bleibt der Hinweis aus [AP-111](AP-111-unvollstaendige-bestellung-inhaber.md) stehen, beim Inhaber in Übersicht und Tagesabschluss und in der Annahme als „Inhaber verständigen“.

**Vorführung:** Mit den Testdaten tippt der Inhaber beim Hinweis auf „Gesehen“; der Hinweis ist bei ihm und am Tablet weg, auch nach Neuladen; im Protokoll steht, wer es war. Eine neue unvollständige Bestellung bringt wieder einen Hinweis.

## Einordnung

- **Berührt:** [FEST] Regel 7 (Event-Log nur anfügen, „gesehen“ ist ein neues Ereignis), Regel 8 (Ereignis nur mit IDs), Regel 6 (Zwei-Tenant-Test) · ADR 0052 (Protokoll mit Person), ADR 0041 · AP-111
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Öffnen des unvollständigen Belegs (Q84), Reparatur beschädigter Daten

## Abnahmekriterien

- [x] Knopf „Gesehen“ beim Hinweis im Inhaberbereich (geprüft: Test, Vorführung)
- [x] Danach ist der Hinweis bei Inhaber und Annahme weg, auch nach Neuladen und auf anderen Geräten (geprüft: Tests mit zweitem Gerät, Vorführung)
- [x] Protokolleintrag mit Person; das Ereignis trägt nur IDs (geprüft: Tests)
- [x] Kommt eine neue unvollständige Bestellung, erscheint wieder ein Hinweis (geprüft: Tests)
- [x] Tests zuerst; Zwei-Tenant-Test für jede neue Route und Abfrage (geprüft)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Test |
| 3 | Bau-Agent + Skills `fluvo-multi-tenant`, `fluvo-design-system` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |

## Schritte

Plan vom `planner` (2026-11-15), freigegeben 2026-11-15. „Gesehen“ ist ein neues Ereignis `order.incomplete_reviewed` in `order_events` je Bestellung (Migration 0039 erweitert nur den Teilindex des Protokolls, idempotent je Bestellung). Der Knopf sitzt nur am Hinweis auf **beendete** Bestellungen; offene werden weiter im Tagesabschluss beendet.

1. Server: Ereignis, Befehl `reviewIncompleteOrders`, Route nur für den Inhaber (`requireOwner`); Übersicht und Tagesabschluss blenden Gesehenes aus. Zwei-Tenant-Tests.
2. Inhaberbereich: Knopf „Gesehen“ am Hinweis auf beendete Bestellungen.
3. Annahme: Gesehenes verschwindet auch aus „Inhaber verständigen“ (alle Lesewege mit `incomplete`).
4. Protokoll mit Person (Nachtrag zu ADR 0052 durch `architect`).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-15
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 27 ohne DB, 36 mit DB (Befehl, Route, Knopf, Wortlaut fehlen)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine; Knopfzustand je Hinweis und Fokus nach Fehlschlag nachgebessert
- [x] 5 · Verifizieren — `pnpm check` grün (8621 Unit, 3545 DB), `pnpm audit --prod` ohne Befund
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-15; Nachtrag ADR 0052

## Braucht von Sirat

- Nichts mehr. Entschieden 2026-11-15: nur der Inhaber darf „Gesehen“ tippen; „Gesehen“ gilt je Bestellung.

## Ergebnis

Der Inhaber erledigt den Hinweis auf beendete unvollständige Bestellungen mit „Gesehen“. Je Bestellung entsteht das Ereignis `order.incomplete_reviewed` mit leerer Payload. Übersicht, Tagesabschluss und die Lesewege der Annahme blenden Gesehenes aus. Die Route `POST /api/incomplete-orders/review` ist nur für den Inhaber, ganz oder gar nicht und gedrosselt. Im Protokoll steht die Person, ADR 0052 hat dazu einen Nachtrag.

Offene Reste:
- Der Prototyp zeigt nur den Hinweis auf offene Bestellungen; die Variante mit „Gesehen“ fehlt dort.
- Bildschirmleser am Tablet ungeprüft; die ganze Hinweisliste ist eine Live-Region und sagt beim Neuladen alles neu an.
- `.btn` auf `note--info` hat unter 3:1 Flächenkontrast (betrifft das Design-System allgemein, nicht nur dieses Paket).
- Bei sehr vielen IDs über viele Tage liest der Befehl je Tag die Tagesseite; im Piloten unkritisch.

# AP-115 · Hinweis auf unvollständige Bestellung erledigen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (Befund der Vorführung Inhaberbereich 2026-11-11)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.94 — Nutzen: ein beendeter Fehlerfall bleibt sonst dauerhaft sichtbar, ohne dass jemand etwas tun kann
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich einen Hinweis auf eine unvollständig gespeicherte Bestellung als gesehen markieren, damit er bei mir und auf dem Annahme-Tablet verschwindet.

Heute bleibt der Hinweis aus [AP-111](AP-111-unvollstaendige-bestellung-inhaber.md) stehen, beim Inhaber in Übersicht und Tagesabschluss und in der Annahme als „Inhaber verständigen“.

**Vorführung:** Mit den Testdaten tippt der Inhaber beim Hinweis auf „Gesehen“; der Hinweis ist bei ihm und am Tablet weg, auch nach Neuladen; im Protokoll steht, wer es war. Eine neue unvollständige Bestellung bringt wieder einen Hinweis.

## Einordnung

- **Berührt:** [FEST] Regel 7 (Event-Log nur anfügen, „gesehen“ ist ein neues Ereignis), Regel 8 (Ereignis nur mit IDs), Regel 6 (Zwei-Tenant-Test) · ADR 0052 (Protokoll mit Person), ADR 0041 · AP-111
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Öffnen des unvollständigen Belegs (Q84), Reparatur beschädigter Daten

## Abnahmekriterien

- [ ] Knopf „Gesehen“ beim Hinweis im Inhaberbereich
- [ ] Danach ist der Hinweis bei Inhaber und Annahme weg, auch nach Neuladen und auf anderen Geräten
- [ ] Protokolleintrag mit Person; das Ereignis trägt nur IDs
- [ ] Kommt eine neue unvollständige Bestellung, erscheint wieder ein Hinweis
- [ ] Tests zuerst; Zwei-Tenant-Test für jede neue Route und Abfrage

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Test |
| 3 | Bau-Agent + Skills `fluvo-multi-tenant`, `fluvo-design-system` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |

## Schritte

Vom `planner` nach der Freigabe.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage.
- Darf auch eine Aushilfe den Hinweis erledigen? Vorschlag: nur der Inhaber (angefragt 2026-11-11).

## Ergebnis

Wird beim Abschluss ausgefüllt.

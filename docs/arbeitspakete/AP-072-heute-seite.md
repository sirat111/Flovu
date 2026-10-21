# AP-072 · Heute: alle Bestellungen des Tages (Seite nach AP-044)

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-21 · **Zuletzt geändert:** 2026-10-21
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Epic AP-060 (Ansage 2026-10-19), Bau nach Planfreigabe
- **Phase:** —
- **Rang:** 2.10 — Nutzen: die Annahme findet jede Bestellung des Tages, auch erledigte („Wo bleibt meine Bestellung?“); ersetzt den Umschalter „Erledigt heute“ aus AP-066
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme will ich alle Bestellungen des heutigen Geschäftstags sehen und durchsuchen, auch gelieferte, stornierte und nie abgeholte, damit ich jede Rückfrage beantworten kann.

Zweiter Reiter „Heute“ nach Prototyp `docs/konzept/oberflaechen/prototyp/annahme-heute/`: Anzahlen als Filter, Suche (Nummer, Name, Straße, Ende der Rufnummer), Art-Filter, Liste neueste zuerst, Detailblatt mit Verlauf. Braucht einen Server-Leseweg „alle Bestellungen des Geschäftstags“ mit Suche (Vorgänger: `GET /api/orders?view=done` aus AP-065).

**Vorführung:** Reiter „Heute“ am Tablet, alle Testbestellungen, Suche nach dem Ende einer Rufnummer findet die Bestellung, Filter „Storniert“ zeigt den Grund.

## Einordnung

- **Berührt:** [FEST] Regel 5, 6, 8 · ADR 0033 (keine Tagessumme für die Annahme) · FA-06, FA-16, K3 · Q10 (Suche nach Rufnummer: Personendaten nur in der Anfrage, nie in URL/Log)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Tagesabschluss (Inhaber), Nachdruck (AP-002), Verlauf mit Namen der Bearbeiter (offen)

## Abnahmekriterien

- [ ] Leseweg „alle Bestellungen des Geschäftstags“ mit Suche; Zwei-Tenant-Test; keine Personendaten in URL und Logs.
- [ ] Reiter „Heute“ in der Leiste; Liste, Anzahlen-Filter, Art-Filter, Suche; Detailblatt mit Verlauf; offene Bestellungen führen in die Übersicht.
- [ ] WCAG 2.2 AA, axe hell/dunkel, 360 px; `pnpm check`, E2E grün; Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Such-Leseweg, Index |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `tenant-isolation-guard`, `database-reviewer`, `compliance-guard`, `react-reviewer`, `a11y-architect` | Wächter |
| 4 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan, Freigabe. 2. Tests zuerst, bauen. 3. `/review`, `/verify`, Vorführung, `/handoff`.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Freigabe des Plans.

## Ergebnis

Wird beim Abschluss ausgefüllt.

# AP-065 · Übersicht-Leseweg: offene und erledigte Bestellungen, Detail

- **Status:** in Arbeit
- **Angelegt:** 2026-10-20 · **Zuletzt geändert:** 2026-10-20
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** Planen
- **Rang:** 2.6 — Notwendigkeit: ohne Lesewege für Bestellungen bleibt die Übersicht der Annahme leer (AP-066)
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-20 · **Fertig am:** —

## Ziel

> Als Aushilfe an der Annahme will ich alle offenen und die heute erledigten Bestellungen meines Restaurants mit den echten Angaben sehen und eine Bestellung im Detail öffnen können, damit ich weiß, was gerade zu tun ist.

Der Server bekommt die Lesewege, die die Bestellübersicht braucht: offene Bestellungen des Geschäftstags, „Erledigt heute“ und eine Bestellung im Detail (Kopf, Positionen der aktuellen Fassung mit Artikelnummer und Notiz, Kundendaten mit Adresse, Liefergebühr mit Zone, Grund bei Storno). Noch ohne Oberfläche; die folgt mit AP-066.

**Vorführung:** `pnpm demo` zeigt die Listen „offen“ und „erledigt heute“ und eine Bestellung im Detail mit echten Feldern; eine Bestellung eines anderen Restaurants taucht nie auf, auch nicht über ihre ID.

## Einordnung

- **Berührt:** [FEST] Regel 4 (Zustände vom Server), Regel 5 (Beträge vom Server), Regel 6 (Mandantentrennung doppelt), Regel 7 (Event-Log nur lesen), Regel 8 (keine Personendaten in Logs und URLs) · ADR 0025 (Rollen), ADR 0033 (ohne Geld), ADR 0035 (`/api`) · K3 (Zustände), K5 (Datenmodell) · Q10 (Personendaten)
- **Business Brain:** —
- **Lücken aus AP-060:** L30 (offene Bestellungen), L31 („Erledigt heute“), L32 (Detail), L33 (Lieferadresse), L34 (Artikelnummer und Positionsnotiz), L35 (Liefergebühr mit Zone), N4-02 (Grund bei Storno)
- **Nicht Teil dieses Pakets:** Oberfläche der Übersicht (AP-066), Live-Meldung (AP-067), Quittieren (AP-068), zugesagte Uhrzeit (L37, nicht im Epic)

## Abnahmekriterien

- [ ] Liste der offenen Bestellungen des Geschäftstags mit den Feldern, die Übersicht und Jetzt-Leiste brauchen; Zwei-Tenant-Test.
- [ ] Liste „Erledigt heute“ (Endzustände mit Endzeit, Grund bei Storno und „nie abgeholt“); Zwei-Tenant-Test.
- [ ] Eine Bestellung im Detail: aktuelle Fassung mit Positionen, Artikelnummer, Notiz, Kundendaten mit Adresse, Liefergebühr mit Zonenname; fremde ID gibt dieselbe Antwort wie eine unbekannte; Zwei-Tenant-Test.
- [ ] Beträge, Zustände und Gründe kommen nur vom Server; keine Personendaten in Logs, URLs oder Fehlermeldungen — mit Test belegt.
- [ ] `pnpm check` grün; `pnpm demo` zeigt die Vorführung.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Lese-Schemas, Datenumfang je Liste, Index |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | `tenant-isolation-guard`, `database-reviewer`, `security-reviewer` | Mandantentrennung, Abfragen, Rechte |
| 4 | `compliance-guard`, `type-design-analyzer` | Personendaten, neue Schemas |
| 5 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan mit `planner` und `architect`, Sirats Freigabe.
2. Tests zuerst, dann bauen im TDD-Ablauf.
3. `/review`, `/verify`, Vorführung mit `pnpm demo`, `/handoff`.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- 2026-10-20: Freigabe des Plans (mit den Entscheidungen, die `planner` und `architect` vorlegen).

## Ergebnis

Wird beim Abschluss ausgefüllt.

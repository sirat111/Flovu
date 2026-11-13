# AP-137 · Tagesabschluss dicht: keine Bestellung in einen abgeschlossenen Tag, kein Abschluss künftiger Tage

- **Status:** freigegeben
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Entscheidung 2026-11-13 zum Qualitätsaudit AP-130, Workstream WS-06, Befund E1-02, beantwortet Q50)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans), Entscheidung am 2026-11-13
- **Phase:** Planen
- **Rang:** 3.67 — Risiko: die Zahlen eines abgeschlossenen Tages ändern sich heute nachträglich
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass ein abgeschlossener Tag keine neuen Bestellungen mehr annimmt und sich nur heutige oder vergangene Tage abschließen lassen, damit die Tageszahlen feststehen.

**Vorführung:** Tag abschließen, danach eine Bestellung für denselben Tag anlegen: Sie wird mit verständlicher Meldung abgelehnt.

## Einordnung

- **Berührt:** [FEST] Regel 4 (Server entscheidet) · Q50 (Sirat 2026-11-13: ablehnen) · FA-16
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Wieder-Öffnen eines Tages, Zuordnung zum nächsten Tag

## Abnahmekriterien

- [ ] `createOrder` lehnt eine Bestellung für einen abgeschlossenen Geschäftstag typisiert ab; die Annahme zeigt dazu einen verständlichen Text
- [ ] `closeBusinessDay` lehnt künftige Tage ab
- [ ] Eine Anlage gleichzeitig zum Abschluss landet nicht im abgeschlossenen Tag (Sperr-Reihenfolge geprüft)
- [ ] Zwei-Tenant-Test, `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent im TDD-Ablauf, Skill `fluvo-core-domain` | Tests zuerst, dann Code |
| 2 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Tests zuerst.
2. Bauen, prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Entscheidung Sirat 2026-11-13; Wellen ohne Einzelfreigabe angesagt am 2026-11-12
- [ ] 2 · Testen zuerst —
- [ ] 3 · Bauen —
- [ ] 4 · Prüfen —
- [ ] 5 · Verifizieren —
- [ ] 6 · Vorführen und Sichern —

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

—

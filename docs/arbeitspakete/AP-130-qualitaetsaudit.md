# AP-130 · Qualitätsaudit der gesamten Software

- **Status:** in Arbeit
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-11-12
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** —
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 3.6 — Risiko: vor dem Piloten einmal den Gesamtstand messen statt nur einzelne Änderungen
- **Epic:** —
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** —

## Ziel

> Als Gründer will ich den Gesamtstand der Software in neun Qualitätsdimensionen gemessen und belegt sehen, damit ich vor dem Piloten weiß, wo die größten Risiken liegen und was zuerst verbessert wird.

Geprüft wird mit Sirats Quality-Audit-System (Skill `quality-audit`, Agenten `quality-auditor`, `quality-verifier`). Ergebnis sind eine Ausgangsmessung, ein Bericht mit Noten und Befunden und ein Verbesserungsplan. Umgesetzt wird in diesem Paket nichts.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln sind Prüfmaßstab, nicht Gegenstand)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Umsetzung der Befunde. Jeder Befund, der Code braucht, wird ein eigenes Arbeitspaket mit Sirats Ansage und läuft durch den Arbeitszyklus (CLAUDE.md). Die automatischen Umsetzungswellen des Audit-Systems (Phase 6) laufen nur nach ausdrücklicher Freigabe.

## Abnahmekriterien

- [x] Ausgangsmessung liegt unter `docs/quality/baseline-2026-11-12.md`
- [x] Bericht mit Noten für alle neun Dimensionen und belegten Befunden liegt unter `docs/quality/AUDIT-2026-11-12.md`
- [x] Befunde der Schwere Kritisch und Hoch sind gegengeprüft (sechs geprüft: zwei bestätigt, vier auf Mittel abgeschwächt; der später aus der Messung entstandene Befund I3-01 ist nicht gegengeprüft)
- [x] Verbesserungsplan liegt unter `docs/quality/PLAN-2026-11-12.md`
- [ ] Sirat hat entschieden, welche Befunde Arbeitspakete werden

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `quality-audit` | Ausgangsmessung, Steuerung, Bericht, Plan |
| 2 | sechs Prüfer nach `quality-auditor` | je ein bis zwei Dimensionen, nur lesend |
| 3 | Gegenprüfer nach `quality-verifier` | schwere Befunde bestätigen oder widerlegen |

## Schritte

1. Ausgangsmessung: Prüfkette, Abdeckung, Schwachstellen in Abhängigkeiten, Umfang, Hotspots.
2. Sechs Prüfer parallel; Datenbank-Tests laufen nur einmal zentral, nicht je Prüfer.
3. Gegenprüfung der schweren Befunde.
4. Bericht und Plan schreiben, Sirat vorlegen.

## Braucht von Sirat

- Entscheidung nach dem Plan: welche Befunde werden Arbeitspakete, in welcher Reihenfolge (angefragt mit dem Plan).

## Ergebnis

Stand 2026-11-12, Entwurf, wartet auf Sirats Entscheidung.

- **Entstanden:** [baseline-2026-11-12.md](../quality/baseline-2026-11-12.md), [AUDIT-2026-11-12.md](../quality/AUDIT-2026-11-12.md), [PLAN-2026-11-12.md](../quality/PLAN-2026-11-12.md).
- **Noten:** E1 3 · E2 3 · E3 4 · E4 4 · E5 3 · I1 3 · I2 4 · I3 3 · I4 3. Kein kritischer Befund, drei hohe (E1-01, I3-01, I4-01).
- **Geprüft:** Prüfkette ohne Datenbank grün; schwere Befunde gegengeprüft.
- **Nicht geprüft:** kein Durchgang im Browser oder am Gerät, keine Ende-zu-Ende-Tests, keine Abdeckung der Tablet-App, E1-01 und E1-02 nicht reproduziert, Ursache der Zeitüberschreitungen in den Datenbank-Tests offen.
- **Offen:** sieben Entscheidungen im Plan; danach Folge-Pakete je Workstream.

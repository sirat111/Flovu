# AP-130 · Qualitätsaudit der gesamten Software

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** —
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 3.6 — Risiko: vor dem Piloten einmal den Gesamtstand messen statt nur einzelne Änderungen
- **Epic:** —
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** 2026-11-13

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
- [x] Befunde der Schwere Kritisch und Hoch sind gegengeprüft (sechs geprüft: zwei bestätigt, vier auf Mittel abgeschwächt)
- [x] Verbesserungsplan liegt unter `docs/quality/PLAN-2026-11-12.md`
- [x] Sirat hat entschieden, welche Befunde Arbeitspakete werden — Wellen des Verbesserungsplans angesagt am 2026-11-12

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

Alle offenen Fragen aus dem Audit und den ersten beiden Wellen an einer Stelle (Stand 2026-11-13). Einzelheiten stehen im [Verbesserungsplan](../quality/PLAN-2026-11-12.md), Abschnitt „Entscheidungen“.

1. **Bestellung ändern (WS-03, Befund E1-01):** Sollen unveränderte Positionen beim Ändern eingefroren bleiben, statt neu gegen die aktuelle Karte aufgelöst zu werden? **Entschieden 2026-11-13: ja, eingefroren übernehmen (AP-136).**
2. **Tagesabschluss (WS-06, Q50):** Was passiert mit einer Bestellung, die nach dem Abschluss des Tages angelegt wird? **Entschieden 2026-11-13: ablehnen (AP-137).**
3. **Sicherung und Neustart im Piloten (WS-07, Q87):** Wo liegt der zweite Sicherungsort, und was startet den Server nach einem Absturz neu?
4. **PIN-Sperre (Befund E4-02):** So lassen, oder Hinweis an den Inhaber bei wiederholter Sperre und 6 Ziffern für den Inhaber-PIN? ADR 0025 hat eine ansteigende Sperrzeit verworfen. **Entschieden 2026-11-13: so lassen.**
5. **Übersicht lädt von selbst (WS-09, Befund E2-01):** Abruf im Takt schon jetzt, oder wie am 2026-11-05 gesagt erst mit dem KI-Modul (AP-067)?
6. **Große Oberflächen-Dateien zerlegen (WS-11):** jetzt als Epic oder nach dem Durchstich? **Entschieden 2026-11-13: jetzt als Epic (AP-138).**
7. **Fünf ADRs auf „vorgeschlagen“** (0024, 0035, 0041, 0044, 0047): je Ja oder Nein.
8. **Inhaber-Reset (aus AP-132):** Sollen dabei auch vorher registrierte Geräte widerrufen und fremd angelegte Annahme-Personen deaktiviert werden? Heute bleibt beides bestehen.
9. **Drossel-Werte (aus AP-133):** 120 Anmeldeversuche je Minute und Quell-Adresse, 10 je Minute für abgelehnte Betreiber-Schlüssel — bestätigen oder ändern.
10. **Profil-Seite (aus AP-135):** Dort gibt es kein Feld für Adresse und Telefon des Restaurants. Wo werden die Stammdaten für den Bon-Fuß gepflegt?
11. **Ende-zu-Ende-Tests in der CI (WS-16):** eigener Lauf von Hand und nächtlich — passt das ins Actions-Budget?
12. **Vorführungen:** AP-131, AP-132 und AP-133 sind gemergt, aber noch nicht vorgeführt; bis dahin stehen sie auf „in Arbeit“.

## Ergebnis

Stand 2026-11-13: Bericht und Plan sind gemergt, die Wellen 0 und 1 so weit umgesetzt, wie es ohne Sirats Entscheidungen geht (AP-131 bis AP-135). Offen sind die Fragen oben.

- **Entstanden:** [baseline-2026-11-12.md](../quality/baseline-2026-11-12.md), [AUDIT-2026-11-12.md](../quality/AUDIT-2026-11-12.md), [PLAN-2026-11-12.md](../quality/PLAN-2026-11-12.md).
- **Noten:** E1 3 · E2 3 · E3 4 · E4 4 · E5 3 · I1 3 · I2 4 · I3 4 · I4 3. Kein kritischer Befund, zwei hohe (E1-01, I4-01).
- **Geprüft:** Prüfkette ohne Datenbank grün; schwere Befunde gegengeprüft.
- **Nicht geprüft:** kein Durchgang im Browser oder am Gerät, keine Ende-zu-Ende-Tests, keine Abdeckung der Tablet-App, E1-01 und E1-02 nicht reproduziert, Restlast während der Audit-Testläufe nicht bestimmt (auf ruhigem Rechner sind die Datenbank-Tests grün).
- **Offen:** sieben Entscheidungen im Plan; danach Folge-Pakete je Workstream.

# 0071 · Zielarchitektur: Form des Codes für die Arbeit mit Agenten

- **Status:** angenommen
- **Datum:** 2026-12-10
- **Stufe:** [STACK]
- **Entschieden von:** Sirat

## Anlass

flovu wird von Agenten gebaut, aber die Form des Codes war nirgends als Ziel festgehalten. Das Architekturbild beschrieb den Stand vom Oktober, das Briefing §5.1 nennt Bausteine, die es nicht gibt, und der Kern sowie der Inhaber-Bereich sind zu flachen Ordnern mit über hundert Dateien gewachsen. Eine Bewertung gegen die Vorgabe „Ports & Adapters" stellte außerdem die Frage, ob [ADR 0020](0020-abhaengigkeitsrichtung-core-db.md) (Kern schreibt SQL selbst) bestehen bleibt.

## Entscheidung

[docs/architektur/ziel.md](../architektur/ziel.md) ist die Zielarchitektur. Maßstab ist, dass ein Agent für eine Aufgabe wenige Dateien lesen muss, das Muster sofort findet und ein Verstoß maschinell auffällt. ADR 0020 bleibt: keine Persistenz-Ports, Adapter nur für austauschbare Anbieter. Der heutige Stand und die Abweichungen vom Ziel stehen in [docs/architektur/ist.md](../architektur/ist.md), gepflegt vom Agenten `architektur-chronist` und geprüft durch `pnpm check:architektur`.

Ein Modul entsteht nur, wenn es einen eigenen Anbieter-Adapter hat, eigene Tabellen mit eigenem Lebenszyklus oder getrennt freischaltbar ist. Manuelle Annahme und Datenschutz bleiben deshalb im Kern; die im Briefing §5.1 geplanten Module `intake` und `privacy` entfallen.

Diese Entscheidung gibt den Rahmen frei, nicht den Umbau. Jeder Zielpunkt, der bestehenden Code bewegt (Fachordner im Kern und in der Oberfläche, Endung für reine Rechendateien, typgebundenes SQL, Größenbremse), braucht vor der Umsetzung ein eigenes Arbeitspaket und, wo er eine Regel einführt, ein eigenes ADR.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Zielarchitektur nach Agenten-Effizienz** (gewählt) | Kleiner Kontext je Aufgabe; Regeln maschinell prüfbar; baut auf ADR 0020 auf statt es umzuwerfen | Erfüllt die Vorgabe „Ports & Adapters" einer Architektur-Vorlesung nicht |
| Ports & Adapters auch für die Persistenz | Kern ohne Datenbank testbar; entspricht dem Lehrbuch | Je Befehl Schnittstelle, Adapter und Attrappe statt einer Datei; Sperren, Eindeutigkeit und RLS sind Fachlogik und ließen sich hinter Attrappen nur falsch nachbilden (ADR 0020) |
| Volle arc42-Dokumentation mit zwölf Abschnitten und OpenAPI | Vollständig, extern vorzeigbar | Zwölf Stellen, die veralten; der einzige Abnehmer der API nutzt die Zod-Schemas direkt |
| Kein Zielbild, nur Einzel-ADRs | Kein neues Dokument | Agenten sehen nicht, wohin der Code wachsen soll; flache Ordner wachsen weiter |

## Folgen

- **Einfacher:** Ein Ort für das Soll, ein geprüfter Ort für das Ist. Neue Bausteine und Abhängigkeiten fallen in `pnpm check` auf.
- **Schwerer:** Die Ist-Architektur muss nach jedem Arbeitspaket mit Code nachgezogen werden, sonst ist `pnpm check` rot.
- **Nachzuziehen:** Arbeitspakete für die Zielpunkte in der Reihenfolge aus `ziel.md`; Briefing §5.1 ist mit Sirats Zustimmung vom 2026-12-10 auf den gebauten Stand gebracht; offen bleiben §4 und §5.5, die Technik nennen, die nicht gebaut ist; eine `CLAUDE.md` je Baustein.

## Wann neu bewerten

Wenn ein zweiter Abnehmer der API dazukommt (dann OpenAPI aus den Schemas erzeugen), wenn die Datenbank austauschbar werden muss, oder wenn die Ist-Pflege mehr Zeit kostet, als sie Agenten an Orientierung spart.

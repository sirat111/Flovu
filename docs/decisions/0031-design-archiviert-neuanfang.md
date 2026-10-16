# 0031 · Design und Oberflächen archiviert — Neuanfang von null

- **Status:** angenommen (Sirat, 2026-10-16)
- **Datum:** 2026-10-16
- **Stufe:** [STACK]
- **Entschieden von:** Sirat

## Anlass

Bis 2026-10-16 sind ein Design-Framework (AP-028, ADR 0027), Annahme-Bausteine (AP-031), ein Vergleich dreier Design-Systeme (AP-036) und darauf aufbauend System B nach Impeccable mit Drei-Stimmungen-Ablauf (ADR 0030, AP-012) entstanden. Sirat will diesen Stand zunächst nicht mehr nutzen und die Oberflächen komplett neu von null aufbauen.

## Entscheidung

Alles zu Design und Oberflächen wird nach `docs/archiv/design-2026-10/` verschoben und ist **nicht mehr maßgeblich**:

- Konzept: `docs/konzept/oberflaechen/*` (Design-System, Kritiken, Varianten B und C, Test-Aufträge)
- Arbeitspakete: AP-012 (verworfen), AP-028, AP-031, AP-036
- ADRs: 0027 (Design-Framework), 0030 (System B nach Impeccable)
- Betriebssystem: Agent `ui-designer`, Befehl `/design`, Skills `fluvo-design-system` und `fluvo-ui-design`

Der neue Ansatz wird mit Sirat neu festgelegt; aus dem Archiv wird nicht stillschweigend weitergebaut.

**Bleibt bestehen:** Barrierefreiheit als Pflicht (Skill `fluvo-accessibility`, Agenten `a11y-architect`, `react-reviewer`), fachliche Fakten zum Gerät (Q53: Android-Tablet, 11 Zoll, quer) und alles Fachliche aus AP-031, das bereits in den Kern eingeflossen ist (Artikelnummer, Positionsnotiz — AP-032).

## Folgen

- K10 steht wieder auf „leer".
- Q56 (Impeccable-Detektor) ist gegenstandslos.
- Ältere Übergaben und `.claude/state/journal.md` verweisen weiter auf die alten Pfade — sie sind Historie und werden nicht umgeschrieben.
- Rückholbar: Dateien liegen vollständig im Archiv; zurückverschieben genügt.

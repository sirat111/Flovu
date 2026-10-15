---
description: Entwurfs-Workflow für eine fluvo-Oberfläche — Richtung, Fälle, Entwurf, Prüfung, Vorführung, Sicherung (kein Code)
argument-hint: <Oberfläche oder Screen, z. B. "Annahme Bestellliste", "Inhaber Tagesabschluss", "Framework">
---

Entwurfs-Workflow für fluvo: $ARGUMENTS. Entwurf, kein Produktionscode — wird der Screen später gebaut, läuft er zusätzlich durch den Arbeitszyklus (§4a), und dieser Entwurf ist die Vorlage für Phase 2.

Voraussetzung: Das Framework (AP-028, `docs/konzept/oberflaechen/design-system.md` + Design-System-Artefakt) existiert. Fehlt es, ist „Framework" das einzige zulässige Argument.

| # | Schritt | Wer | Tor |
|---|---|---|---|
| 1 | **Richtung** — die fünf Fragen aus `fluvo-ui-design` (Zweck, Zielgruppe, Ton, ein prägendes Detail, Constraints) in 2–5 Sätzen; Dichte (kompakt/Touch) festlegen | Jarvis im Gespräch mit Sirat | Sirat bestätigt |
| 2 | **Fälle lesen** — bediente K1-Anwendungsfälle und Kern-Befehle, Klickzahl je Normalablauf | `ui-designer` | Liste liegt vor |
| 3 | **Entwurf** — nur Framework-Tokens und -Bausteine; alle Zustände (leer, laden, offline, abgelehnt, Fehler); hell und dunkel; Artboards + Beschreibung | `ui-designer` | Artboards auf der Leinwand, Jarvis veröffentlicht |
| 4 | **Prüfen** — Barrierefreiheit, Tippflächen, Kontrast, Zustände ohne reine Farbcodierung; bei Bedarf Abgleich mit K1 | `a11y-architect`, ggf. `requirements-engineer` | keine Blocker |
| 5 | **Vorführen** — Sirat sieht die Leinwand; **eine** Rückmelderunde; Kreuzverhör (`grilling`) | Jarvis mit Sirat | Sirats Ja |
| 6 | **Sichern** — Ergebnis nach `docs/konzept/oberflaechen/` (K10), neue Bausteine zurück ins Framework und in den Skill `fluvo-design-system`, AP und Landkarte nachziehen | `ui-designer` + `doc-updater` | K10 aktualisiert |

Regeln: Zurück ist erlaubt (Befund in 4 → zurück nach 3), vorwärts springen nicht. Zeitbox nach ADR 0018: höchstens drei Gesprächsrunden je Screen. Nichts erfinden, was nur Sirat oder der Pilot weiß — als Frage führen. Nichts Vertrauliches aus dem Business Brain in Artboards oder Dokumente.

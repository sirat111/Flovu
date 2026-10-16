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

### Kritik vor der Vorführung (zwischen Schritt 4 und 5)

Zusätzlich zur Barrierefreiheit (Schritt 4, `a11y-architect`) läuft ein zweistufiges Kritik-Verfahren (Herkunft: Impeccable, Apache-2.0 — in eigenen Worten, `design-system.md` § 7b):

- **Prüfung A — Design-Urteil:** ein Prüfer **ohne Vorwissen** über die Entwurfsabsicht bewertet Hierarchie, Informationsarchitektur, Wirkung, Zustände, Texte, kognitive Last und **Nielsens 10 Faustregeln (je 0–4)**. Arbeitsgedächtnis ≈ 4 Dinge je Entscheidungspunkt.
- **Prüfung B — mechanisch:** Abgleich gegen Verbotsliste und Qualitätsgrenze in `design-system.md` § 7b (sobald vorhanden, zusätzlich der Detektor-Hook, Q56).
- Beide laufen **getrennt**, dann zusammengeführt (wo einig · nur B gefunden · Fehlalarme).
- **fluvo-Testpersonen** je Befund mitdenken: Annahme-Kraft im Stoßgeschäft mit Telefon am Ohr; Fahrer mit Handgerät in einer Hand (spätere Fahrer-App); Inhaber am Handy zwischendurch; Erstnutzer/Aushilfe ohne Schulung; Nutzer mit Hilfstechnik (Screenreader, Tastatur, Graustufen).
- **Bericht:** Nielsen-Punkte, Urteil „wirkt für dieses Produkt gemacht?", Stärken, **3–5 Hauptprobleme** mit **P0–P3**, Warnsignale je Testperson, **Fragen an Sirat am Ende**.

Barrierefreiheit (Schritt 4) bleibt eigenständig und ist nicht Teil der Design-Kritik.

Regeln: Zurück ist erlaubt (Befund in 4 → zurück nach 3), vorwärts springen nicht. Zeitbox nach ADR 0018: höchstens drei Gesprächsrunden je Screen. Nichts erfinden, was nur Sirat oder der Pilot weiß — als Frage führen. Nichts Vertrauliches aus dem Business Brain in Artboards oder Dokumente.

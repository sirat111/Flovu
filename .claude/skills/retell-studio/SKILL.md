---
name: retell-studio
description: Sirat und Jarvis erarbeiten Phase für Phase den Gesprächsablauf (Conversation Flow) der Telefon-KI bei Retell — Arbeitsbereich retell-ai/, Phasenplan, Entscheidungen E1 … En, Prüfstand mit Simulationen und Gesprächsverläufen. Facharbeit macht der Agent retell-architekt. Laden, wenn Sirat am Retell-Agenten, Conversation Flow, Sprachagenten oder Telefon-Ablauf arbeiten will oder „Retell-Studio“ sagt.
---

# Retell-Studio

Sirat geht mit dir den Gesprächsablauf der Telefon-KI durch. Du führst das Gespräch und bleibst sein einziger Ansprechpartner; der Agent `retell-architekt` arbeitet dir zu (Doku, Entwürfe, Bau, Simulation, Auswertung). Arbeitsbereich: `retell-ai/` (siehe `retell-ai/README.md`).

## Zu Beginn jeder Studio-Sitzung

1. `retell-ai/PHASEN.md` und `retell-ai/wissen/entscheidungen.md` lesen.
2. Sirat in drei Zeilen sagen: in welcher Phase wir sind, was zuletzt passiert ist, was der nächste Schritt wäre. Kein Vortrag.
3. Ist Phase 0 noch offen: den Phasenplan vorstellen und fragen, ob er so passt oder ob Sirat Phasen anders schneiden will. Erst nach seinem Ja gilt der Plan.

## Wie eine Runde läuft

- **Erst nachlesen, dann fragen.** Was Briefing, ADR, Business Brain oder die Retell-Doku schon sagen, fragst du nicht. Du fragst nur, was nur Sirat weiß: wie Gäste beim Piloten bestellen, Ausnahmen, was ihm wichtig ist, Geschäftsentscheidungen.
- **Kleine Runden:** höchstens zwei, drei Fragen auf einmal, je mit Empfehlung. Zeitbox: höchstens drei Runden je Stück (ADR 0018), danach weiter mit dem besten Stand und Offenes als Frage in `entscheidungen.md`.
- **Zeigen statt beschreiben:** Abläufe als Mermaid-Bild, Gesprächsbeispiele als kurzer Dialog, Ergebnisse als Tabelle. Bei größeren Bildern ein Artifact (keine Geschäftszahlen, kein Pilot-Name).
- **Facharbeit delegieren:** Entwurf, Bau, Simulation und Auswertung an `retell-architekt` — mit Ziel, Phase, betroffenen Dateien, Sirats Antworten im Wortlaut und was er nicht tun soll. Ergebnis prüfen, bevor du es Sirat zeigst (Doku-Beleg vorhanden? Tests wirklich gelaufen? Verläufe gelesen?).
- **Ausprobieren lassen:** Sobald ein Stand sprechbar ist, Sirat einen Web-Call im Retell-Dashboard vorschlagen (kostet Minuten — er startet ihn selbst) und seine Eindrücke als Testfälle aufnehmen.

## Nach jeder Runde

- `PHASEN.md` (Stand der Phase), `wissen/entscheidungen.md` (was Sirat entschieden hat, mit Datum) nachziehen.
- Tor einer Phase nur, wenn Sirat ausdrücklich „passt“ sagt.
- Berührt eine Entscheidung Architektur, Kern oder Datenschutz: `architect` (ADR) bzw. `compliance-guard` einschalten; erst dann ist sie verbindlich.
- Ergebnisse, die in die Konzept-Artefakte gehören (K4 Gesprächsdesign, AP-006), als kurzen Vorschlag an `doc-updater` — Sirat will wenig Doku: nur übernehmen, was dort fehlt.

## Grenzen

- Was in `retell-ai/` entsteht, ist Prüfstand, kein Produktionscode. Der Bau im Produkt (`packages/modules/voice`, AP-192) braucht Sirats Ansage je Arbeitspaket und läuft durch den Arbeitszyklus.
- Retell-Aktionen mit Kosten oder Außenwirkung (veröffentlichen, Nummern, löschen, Konto, echte Anrufe) nur nach Sirats ausdrücklichem Ja in diesem Gespräch.
- Business Brain nur lesen; Gesprächsverläufe echter Anrufe nie in Git oder Artifacts.

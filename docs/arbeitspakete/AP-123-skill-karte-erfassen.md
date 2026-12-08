# AP-123 · Skill „Karte erfassen“ und Übergabe-Checkliste

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-12-08
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** nein — das Füll-Werkzeug `onboard:fill`, das der Skill braucht, gehört zum Code von AP-122
- **Phase:** —
- **Rang:** 2.285 — Nutzen: jeder Kunde wird gleich erfasst und gleich übergeben, unabhängig davon, wer es macht
- **Epic:** AP-118
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** 2026-12-08

## Ziel

> Als Sirat will ich Jarvis einen Flyer, ein PDF oder eine Website geben und eine ausgefüllte Vorlage mit markierten Lücken und Fragen an den Kunden zurückbekommen, damit die Erfassung jedes Mal gleich gründlich ist.

Ein Skill im Operating System beschreibt den festen Ablauf, wie er für den Piloten von Hand gelaufen ist: Quelle lesen, Vorlage füllen, Allergen-Zeichen übersetzen, Zusatzstoffe getrennt halten, Steuersatz nur als Vorschlag, Lücken gelb markieren, Unmögliches rot, offene Fragen sammeln, alles im Kunden-Ordner außerhalb des Repos. Dazu eine Übergabe-Checkliste (Bestätigung des Kunden, Probelauf, Einrichten, Testbestellung, Einladung) nach der Onboarding-Reihenfolge aus Q21.

**Vorführung:** Jarvis erfasst die Karte eines erfundenen oder öffentlich zugänglichen Restaurants mit dem Skill; Sirat prüft Vorlage und Fragenliste.

## Einordnung

- **Berührt:** Q17 (schriftliche Bestätigung der Allergene durch den Kunden), Q21 (Onboarding-Reihenfolge), Datenschutz: Was Jarvis liest, geht an den KI-Anbieter — nur öffentliche Quellen ohne Personendaten; interne Preislisten oder Personendaten erst nach Klärung mit dem Anwalt (AVV).
- **Business Brain:** keine Annahme berührt.
- **Nicht Teil:** Lesen von Fotos im Produkt selbst (Bauschritt 7).

## Abnahmekriterien

- [x] Skill unter `.claude/skills/` mit Ablauf, Prüfliste und Grenzen (welche Quellen, wohin die Dateien kommen) — `.claude/skills/karte-erfassen/`.
- [x] Übergabe-Checkliste in `docs/` mit Bestätigungsvorlage für den Kunden (Preise, Allergene) — `docs/onboarding-checkliste.md`.
- [x] Gegenlesen durch `compliance-guard` — Befunde eingearbeitet (Quellen, Kurzname des Kunden-Ordners, Einladungs-Link nie in einer Agenten-Sitzung, Steuersatz durch die Steuerberatung, Zusatzstoffe getrennt); offen als Rechtsfragen Q17 und Q100.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Skill aus der Pilot-Erfassung ableiten |
| 2 | `compliance-guard` | Datenschutz, Allergen-Bestätigung |
| 3 | `doc-updater` | Checkliste |

## Schritte

1. Skill schreiben.
2. Checkliste und Bestätigungsvorlage.
3. Probe an einem erfundenen Restaurant.

## Braucht von Sirat

- ~~Freigabe~~ — Abkürzung: Sirat hat am 2026-12-08 angesagt, AP-118 „ohne meine Freigaben“ fertigzustellen: kein Plan zur Freigabe vorgelegt, Phasen 2–5 laufen trotzdem vollständig.
- Bestätigung der Onboarding-Reihenfolge (Q21), Prüfung der Bestätigungsvorlage durch den Anwalt (Q17).

## Ergebnis

Skill `.claude/skills/karte-erfassen/` und Checkliste `docs/onboarding-checkliste.md` mit Bestätigungsvorlage; Probe an einem erfundenen Grill (Erfassen → Vorlage → Umwandeln → Probelauf ohne Fehler). Offen: Q21 (Reihenfolge), Q17 (Bestätigungsvorlage, Anwalt), Q100 (Erfassen über den KI-Anbieter, Anwalt).

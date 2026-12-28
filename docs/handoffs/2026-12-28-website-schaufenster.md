# Übergabe 2026-12-28 · Website S1: Schaufenster (AP-269)

## Offen / blockiert

- **Entwurf, nicht gemergt:** [Flovu#439](https://github.com/sirat111/Flovu/pull/439), Zweig `feat/ap-269-website-schaufenster`. Alle Prüfungen waren am 2026-12-27 grün, der Prüf-Nachweis ist vollständig. Stufe „hoch“: Den Merge macht Sirat, er entscheidet auch, wann der Entwurf endet. Der Merge-Wächter läuft nicht mehr; die nächste Sitzung startet ihn neu (`node .claude/hooks/pr-merge-guard.mjs 439`).
- **Vor dem Merge:** Im Hauptordner liegen ungesicherte Kopien von AP-268, AP-269, ADR 0077 und ADR 0078 (fürs Cockpit). Sie müssen weg, sonst stoßen sie beim Nachziehen von `main` an. ADR 0079 (Mollie) ist ein Entwurf und bleibt dort.
- **Nicht ausgeliefert:** Die Website wird in kein Server-Image eingebaut; der Auslieferungsweg ist offen (ADR 0078 Punkt 1).
- **Wackler:** WebKit-Auswahl einmal rot, im zweiten Versuch grün; Ursache ungeklärt (Reste in AP-269).
- **Ungeprüft:** `pnpm demo` Abschnitte 94 bis 96 (brauchen die `.env`), Tastatur, Vorleser, 200 % Vergrößerung, Kontrast-Modus von Windows. In der Vorführung meldete der Inhaber-Bereich „Aktualisierung klemmt“; nicht untersucht.

## Nächster Schritt

1. Sirat: Entwurf beenden und mergen, oder sagen, was vorher fehlt.
2. Danach S2 „Bestellen bis zum Bon“ planen (`/plan`, Epic AP-268, Abschnitt „Offene Punkte für die Planung“). Vorher klären: Wortlaut der Pflicht-Auswahl, Bremsen und Höchstbetrag für unbezahlte Bestellungen.

## Entscheidungen

- Keine neue. [ADR 0077](../decisions/0077-website-eine-bestellstrecke-auftritt-je-restaurant.md) und [ADR 0078](../decisions/0078-website-im-einen-deployment.md) sind umgesetzt.
- Offen bei Sirat: Wortgrenze von `ist.md`; ob die Abdeckung `apps/site` mitmisst; Q17, Q88, Q123 vor dem ersten echten Restaurant.

## Retrospektive

- **Gut:** Sechs kleine Schritte mit je eigener Prüfrunde; der Vertrags-Test hält die Auftritte ohne Handarbeit in der Spur.
- **Gebremst:** `main` lief während des Baus weiter (Konflikt, neue Prüfregeln mitten im Lauf); die Vorführung brauchte Handarbeit, weil `pnpm demo` im Arbeitsordner nicht läuft.
- **Ändern:** Vorschlag an Sirat: eine Einzel-Vorführung der Website für den Arbeitsordner (neues Skript, braucht seine Freigabe).
- **WIP:** Laut Dateien tragen weit mehr als zwei Pakete den Status „in Arbeit“; die Liste gehört aufgeräumt.

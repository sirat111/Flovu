# Übergabe 2026-12-28 · Website S1: Schaufenster (AP-269)

## Offen / blockiert

- **Gemergt, nicht ausgeliefert:** [Flovu#439](https://github.com/sirat111/Flovu/pull/439) ist am 2026-12-28 in `main`. Die Website wird in kein Server-Image eingebaut; der Auslieferungsweg ist offen (ADR 0078 Punkt 1).
- **Hauptordner hängt hinter `main`:** Dort liegen ungesicherte Kopien von AP-268, AP-269, ADR 0077 und ADR 0078 (fürs Cockpit angelegt, inhaltsgleich mit `main`). Solange sie liegen, lässt er sich nicht nachziehen. Entfernen darf sie nur Sirat. ADR 0079 (Mollie) ist ein Entwurf und bleibt dort.
- **Offener Entwurf:** der Pull Request zu dieser Notiz (Zweig `docs/ap-269-after-merge`, reine Doku). Der Merge-Wächter läuft nicht mehr; die nächste Sitzung startet ihn neu (`docs/entwicklung.md` „Der Merge-Wächter“).
- **Wackler:** WebKit-Auswahl einmal rot, danach zweimal grün; Ursache ungeklärt (Reste in AP-269).
- **Ungeprüft:** `pnpm demo` Abschnitte 94 bis 96 (brauchen die `.env`), Tastatur, Vorleser, 200 % Vergrößerung, Kontrast-Modus von Windows. In der Vorführung meldete der Inhaber-Bereich „Aktualisierung klemmt“; nicht untersucht.

## Nächster Schritt

1. Sirat: die vier Kopien im Hauptordner löschen, dann `git pull --ff-only`.
2. Aufräumen nach Rückfrage: Zweig `feat/ap-269-website-schaufenster` und die Arbeitsordner `ap-269-site`, `ap-269-zugang`, `ap-269-website`, `ap-269-adresse`.
3. S2 „Bestellen bis zum Bon“ planen (`/plan`, Epic AP-268, Abschnitt „Offene Punkte für die Planung“). Vorher klären: Wortlaut der Pflicht-Auswahl, Bremsen und Höchstbetrag für unbezahlte Bestellungen.

## Entscheidungen

- Keine neue. [ADR 0077](../decisions/0077-website-eine-bestellstrecke-auftritt-je-restaurant.md) und [ADR 0078](../decisions/0078-website-im-einen-deployment.md) sind umgesetzt.
- Offen bei Sirat: Wortgrenzen von `ist.md` und `code-uebersicht.md` (beide voll); ob die Abdeckung `apps/site` mitmisst; Q17, Q88, Q123 vor dem ersten echten Restaurant.

## Retrospektive

- **Gut:** Sechs kleine Schritte mit je eigener Prüfrunde; der Vertrags-Test hält die Auftritte ohne Handarbeit in der Spur.
- **Gebremst:** `main` lief während des Baus weiter (zwei Konflikte, neue Prüfregeln mitten im Lauf); die Vorführung brauchte Handarbeit, weil `pnpm demo` im Arbeitsordner nicht läuft.
- **Ändern:** Kopien fürs Cockpit nicht mehr in den Hauptordner legen: Sie sperren nach dem Merge das Nachziehen. Vorschlag an Sirat: eine Einzel-Vorführung der Website für den Arbeitsordner (neues Skript).
- **WIP:** Laut Dateien tragen weit mehr als zwei Pakete den Status „in Arbeit“; die Liste gehört aufgeräumt.

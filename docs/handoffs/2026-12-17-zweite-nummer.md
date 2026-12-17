# Übergabe 2026-12-17 · Zweite Nummer zum Durchstellen (AP-230 S1)

## Offen / blockiert

- **Stand:** Die Scheibe S1 ist gebaut, geprüft und von Sirat in der Vorführung bestätigt (2026-12-17, `pnpm demo:onboarding:throwaway`, Abschnitt 61). Ein PR folgt auf Sirats Ansage.
- **Merge-Reihenfolge:** zuerst S1, dann V6 ([Flovu#353](https://github.com/sirat111/Flovu/pull/353), Migration wird 0069), dann V3c (AP-238/AP-239, 0070/0071). Ausgeliefert wird erst nach V3c.
- **Offen:**
  - Der Inhaber wird bei einer Änderung der Nummer nicht benachrichtigt.
  - Es gibt noch keine Oberfläche für den Inhaber, nur die Route.
  - Q121 liegt beim Anwalt.
- **Pilot:** Vor V3c einmal `onboard --tenant … --apply` mit seiner zweiten Nummer laufen lassen. Der Lauf endet gewollt mit Code 1, weil die Karte nicht neu eingespielt wird.

## Nächster Schritt

1. S1 committen, auf `main` aufsetzen, PR, CI grün, Sirat merged.
2. AP-230 S2 (Lebenszeichen der Annahme) und S3 (Tablet bleibt wach, früher Risikotest).

## Entscheidungen

- Nachtrag zu [ADR 0013](../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (die zweite Nummer).
- Der Betreiber darf die Nummer lesen, aber nicht ändern.
- Die Datenbank nimmt nur deutsches E.164 an; die vollständige Positivliste prüft der Kern.

## Retrospektive

- **Gut:** Prüfer ohne Vorwissen fanden echte Lücken: teure Zielnummern, den Piloten ohne Weg zur Nummer, ein fehlendes zweites Netz in der Datenbank.
- **Gebremst:** Drei Sitzungen liefen gleichzeitig. Volle Prüfläufe scheiterten deshalb an Datenbank-Zeitgrenzen und Dateisperren und mussten wiederholt werden.
- **Ändern:** Vergabe von Migrations- und AP-Nummern zu Beginn zentral bei Jarvis, nicht erst beim Zusammenführen.
- **WIP:** Bewusst mehr als zwei Pakete in Arbeit (Sirat 2026-12-16).

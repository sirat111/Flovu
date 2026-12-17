# Übergabe 2026-12-17 · KI ein- und ausschalten (AP-236, V6)

## Offen / blockiert

- **Stand:** [AP-236](../arbeitspakete/AP-236-voice-ein-aus.md) fertig (geprüft), Vorführung von Sirat am 2026-12-17 bestätigt. Noch nicht committet, kein PR.
- **Wirkt noch nicht:** Der Schalter wird beim Anruf erst gelesen, wenn V3c (AP-238/AP-239) `readAiIntakeState` vor dem Abheben aufruft. Ausgeliefert wird V6 deshalb nur zusammen mit V3c (Sirat).
- **Standard aus:** Nach der Auslieferung nimmt die KI in jedem Restaurant erst nach dem Einschalten ab, auch beim Piloten.
- **Ungeprüft:** Vorleser-Durchgang am Tablet, 200 % Zoom, Graustufen.

## Nächster Schritt

1. Commit, Push, PR nur auf Sirats Ansage.
2. Vor dem Merge auf `main` aufsetzen (nach AP-230 S1), Migration `0068_voice_intake_settings` auf 0069 umnummerieren, Snapshot und Journal nachziehen, `when` neu erzeugen; `migration-journal.test.ts` muss grün sein.
3. Merge-Reihenfolge: AP-230 S1, V6, V3c.

## Entscheidungen

- Sirat 2026-12-17: Standard „aus“ für alle Restaurants; Notausschalter = dieser Schalter plus Widerruf des Agenten durch den Betreiber; Auslieferung erst mit V3c; Bestellfunktion der KI bleibt unverändert, ein laufendes Gespräch endet regulär (FA-13).
- Kein neuer ADR. Q15 und Q83 bleiben offen.

## Retrospektive

- **Gut:** Sechs Prüfer ohne Vorwissen fanden einen echten Fehler (verlorenes „Aus“ bei gleichzeitigem „An“) und eine Sperre des Notausschalters ohne geladenen Stand.
- **Gebremst:** Drei Nachbesserungsrunden und mehrfach unterbrochene Volltests; parallele Sitzungen machten den Rechner langsam.
- **Ändern:** Bei Notausschaltern schon im Plan festhalten, dass „Aus“ nie an Drossel, Ladezustand oder fremdem Budget scheitern darf.

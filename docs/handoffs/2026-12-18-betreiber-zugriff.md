# Übergabe 2026-12-18 · Betreiber-Zugriff, nur ansehen (AP-222)

## Offen / blockiert

- **Gemergt:** [AP-222](../arbeitspakete/AP-222-betreiber-kundenzugriff.md) vollständig, zuletzt [Flovu#356](https://github.com/sirat111/Flovu/pull/356). Schritt 5 ist noch nicht ausgeliefert.
- **Der Schalter bleibt in Produktion aus**, bis alle Punkte unter „Braucht von Sirat“ in AP-222 stehen, vor allem Q116 (Anwalt), Q112 und der Eintrag für den Inhaber (AP-223). Ein technischer Riegel dafür fehlt.
- **Ungeprüft:** Vorleser, Windows-Kontrastdesign, 200 % Zoom, echtes Ablaufen nach 15 und 60 Minuten.
- **Kleine Reste** stehen im Ergebnis von AP-222 (Texte ohne Netz und in der leeren Annahme, Knopf-Kontrast in `note--info`, fehlender Test für das 60-s-Fenster).

## Nächster Schritt

1. Sirat ergänzt `FLOVU_OPERATOR_CUSTOMER_ACCESS=` in `.env.example`; Agenten fassen die Datei nicht an.
2. Sirat entscheidet, ob Suche und Vorschau im Zugriff lesbar werden. Bis dahin sind sie gesperrt.
3. AP-223 (Handeln im Betrieb) mit `planner` zerlegen: Akteur `operator:<id>`, Sperrliste, Einträge für den Inhaber. Braucht Planfreigabe und Code-Ansage.

## Entscheidungen

- [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md) samt Nachträgen. Kein neuer ADR.

## Retrospektive

- **Gut:** Prüfer ohne Vorwissen fanden Fehler, die kein Test zeigte, etwa einen Nachdruck-Dialog, der sich im Zugriff ungesperrt öffnete.
- **Gebremst:** `main` lief mehrfach weiter, jedes Nachziehen kostete einen vollen Prüflauf. Ein seltener alter Fokus-Fehler (AP-241) machte den Browser-Lauf einmal rot.
- **Ändern:** Scheiben mit Oberfläche kleiner schneiden; Schritt 5 umfasste 140 Dateien.
- **WIP:** Mehr als zwei Pakete waren in Arbeit.

# Übergabe 2026-11-11 · Inhaberbereich abgenommen

## Offen / blockiert

- **Warten auf Sirat:** PR #122 mergen (CI nur noch bei fertigen Pull Requests, spart Actions-Minuten; Budget 20 $ ist gesetzt). Code-Ansage für AP-115 (Hinweis auf unvollständige Bestellung erledigen) und die Frage darin, ob auch eine Aushilfe ihn erledigen darf. Weiter offen aus früheren Übergaben: AP-086, AP-088, AP-089, AP-091, Dependabot-PR #110 (rot).
- **Ungeprüft:** Wahlgruppen, Umhängen und „Preis eintragen“ am echten Tablet und mit Bildschirmleser.
- **Lokal, nicht im Repo:** Der Vorführ-Server läuft aus `.claude/worktrees/w-ap-111` (Port 8443, eigene Test-DB). Der Hauptordner ist rund 90 Commits hinter `main` und trägt Sirats eigene Änderungen zu AP-002; `serve-geraet` aus `.claude/launch.json` startet deshalb den alten Stand. Viele alte Kopien unter `.claude/worktrees/` sind gemergt und können nach Prüfung weg.

## Nächster Schritt

AP-115 nach Sirats Ansage. Danach von oben in der AP-Übersicht.

## Entscheidungen

- [ADR 0055](../decisions/0055-pflichtauswahl-am-gericht.md) Pflicht-Auswahl; Nachtrag zu [ADR 0054](../decisions/0054-groessen-je-kategorie.md) (Umhängen, Umwandeln, Bepreisen), angenommen bei der Vorführung.
- Sirat 2026-11-11: Wahlgruppe nur mit mindestens einer Option; „Übernehmen von“ kopiert alle Gruppen; Größe ohne Gegenstück fällt beim Umhängen nach Rückfrage weg; Zielkategorie ohne Größen wird abgelehnt.

## Retrospektive

- **Gut:** Planer und Architekt liefen parallel zum Bau, 113b konnte vor dem Merge von 114b beginnen. Probetests der Prüfer machten Befunde belegbar.
- **Gebremst:** Vier Prüfrunden für die Formularlogik von 114b, weil jeder Randfall einzeln geflickt wurde. Zwei Agenten teilten sich die Datenbank-Rollen, das gab wackelnde Tests.
- **Ändern:** Bei Formularen gleich mit festen Regeln bauen (Felder beim Senden gesperrt, Formular ohne Ziel schließt, Fokus nur aus dem eigenen Bereich versetzen); Muster liegt in `ChoicesSection.tsx`. DB-Läufe paralleler Agenten nacheinander. WIP: Kette abgeschlossen, kein AP in Arbeit außer den Epics.

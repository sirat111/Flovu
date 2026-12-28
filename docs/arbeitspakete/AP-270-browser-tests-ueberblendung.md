# AP-270 · Browser-Tests messen Farben nicht mitten in der Überblendung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis (ein Browser-Test fiel in der CI einmal durch)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — nur Tests; von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954144 — Notwendigkeit: zufälliges Rot im Browser-Lauf kostet je Treffer eine halbe Stunde
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-28

## Ziel

> Als Betreiber will ich, dass ein roter Browser-Test immer einen echten Fehler meldet, damit fertige Arbeit nicht auf einen zweiten Lauf wartet.

Knöpfe blenden ihre Fläche 140 ms lang über, die Schrift springt sofort um. Tests, die auf Dunkel umschalten und gleich danach den Kontrast messen, sahen auf einem schnellen Rechner helle Schrift auf heller Fläche. 39 Testdateien schalten um, ohne darauf zu warten.

**Vorführung** (nur bei Code): nichts zu sehen, die App ändert sich nicht.

## Einordnung

- **Berührt:** nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Änderungen an der App. Die Überblendung selbst prüft kein Browser-Test; wer sie prüfen will, schaltet sie im Test ausdrücklich ein.

## Abnahmekriterien

- [x] Farbe des Knopfs direkt nach dem Umschalten auf Dunkel, je 30 Versuche: vorher 30-mal falsch, mit der Einstellung keinmal.
- [x] Die Einstellung steht an einer Stelle und gilt für alle Browser-Tests (`playwright.config.ts`).
- [x] Voller Browser-Lauf in der CI grün — [Flovu#399](https://github.com/sirat111/Flovu/pull/399).
- [x] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `code-reviewer` | Verdeckt die Einstellung etwas, das ein Test finden soll? |

## Schritte

1. Falschmessung nachstellen und zählen.
2. „Weniger Bewegung“ für alle Browser-Tests einstellen.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe des Programms am 2026-12-23
- [x] 2 · Testen zuerst — Falschmessung nachgestellt: 30 von 30
- [x] 3 · Bauen — mit der Einstellung 0 von 30
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen: keine Blocker; kein Test prüft die Überblendung selbst. Selbst geöffnete Browser-Fenster übernehmen die Einstellung ebenfalls (im Code von Playwright nachgesehen)
- [x] 5 · Verifizieren — 67 Browser-Tests aus vier betroffenen Dateien grün; `pnpm check:throwaway` grün: 22.413 Tests und 8.552 Datenbank-Tests
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Nichts mehr.

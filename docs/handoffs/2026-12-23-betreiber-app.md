# Übergabe 2026-12-23 · Restaurant-App im Betreiber-Zugriff (AP-245)

## Offen / blockiert

- **Vorführung** der vier Schritte durch Sirat. Vorher wird der gemeinsame Pull Request zu Schritt 2 bis 4 nicht gemergt; er ist ein Entwurf. Schritt 1 liegt auf `main` ([Flovu#377](https://github.com/sirat111/Flovu/pull/377)).
- **Nicht ausgeliefert.** Der Schalter bleibt in Produktion aus bis Q116; dort ist „Adresse merken?“ durch den Betreiber dazugekommen.
- **Wackeltest:** `e2e/app-fassung.spec.ts` („eine offene Eingabe bleibt stehen …“) lief in der CI zu Flovu#377 einmal in die Zeitgrenze. Ursache belegt, Test korrigiert; die Schwäche der App dahinter ist nicht behoben (Reste in AP-245).
- **Ungeprüft:** Vorleser (NVDA, TalkBack), echter Drucker, echtes Tablet.

## Nächster Schritt

1. `pnpm serve:betreiber:throwaway`, dann `http://operator.localhost:3000`: Bestellung weiterschalten, aufnehmen und ändern, Preis der Karte ändern, Schließtag eintragen; Verlauf und Protokoll zeigen „Betreiber“.
2. Bestätigt Sirat: AP-245 auf `fertig (geprüft)`, Pull Request auf „ready“ stellen (der Merge-Wächter mergt bei Grün).
3. Reste aus der AP-Datei einordnen, zuerst: „Zugriff beenden“ verwirft Eingetipptes ohne Rückfrage.

## Entscheidungen

- Keine neue; [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md), Nachtrag 2026-12-19, ist umgesetzt.

## Retrospektive

- **Gut:** Drei Schritte liefen gleichzeitig, weil die gemeinsame Schnittstelle vorab als Datei ausgetauscht war; beim Zusammenführen gab es nur zwei kleine Konflikte.
- **Gebremst:** Fünf Sitzungen teilten sich eine Bahn für große Testläufe; das Warten dauerte länger als das Bauen.
- **Ändern:** Bei parallelen Schritten je Zweig gezielt testen und den großen Lauf einmal auf dem gemeinsamen Stand machen.
- **WIP:** AP-245 lief neben mehreren gemergten Paketen, die auf die Vorführung warten.

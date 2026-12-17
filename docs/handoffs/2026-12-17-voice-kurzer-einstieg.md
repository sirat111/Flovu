# Übergabe 2026-12-17 · Telefon-KI: kurzer Einstieg (AP-233)

## Offen / blockiert

- **Abgenommen und ausgeliefert:** Stand `98311ec7`, Vorlage Version 6 für das Test-Restaurant veröffentlicht. Sirat hat nach zwei Testgesprächen abgenommen.
- **Schwerer Befund:** Stockt der Gast beim Namen, antwortet die KI sofort mit einer Rückfrage; ein Gespräch endete so ohne Bestellung. Das führt [AP-237](../arbeitspakete/AP-237-voice-name-und-sprechpausen.md): Vorlage Version 7 ist gemergt (Flovu#351), aber nicht ausgeliefert und nicht vorgeführt.
- **Ungeprüft:** „die große“ im Gespräch (nur Tests), der Datenschutz-Kurzhinweis in der Begrüßung, das Server-Protokoll der zwei Gespräche, ein Anruf über eine echte Leitung ([AP-230](../arbeitspakete/AP-230-voice-vor-echten-gaesten.md)).
- **Wartet auf Sirat:** Anwaltsfrage zur Kurzform der Begrüßung (Q71).
## Nächster Schritt

1. Den Stand von `main` ausliefern, die Vorlage abgleichen und veröffentlichen (inzwischen Version 8 mit AP-234).
2. Testgespräch mit Sprechpause beim Namen; dabei auf doppeltes „notiert“ und den Umweg nach einer Namenskorrektur achten. Danach die Abnahmekriterien von AP-237 einzeln abhaken.
3. Erst danach die weiteren Testgespräche W2 bis W8 führen.

## Entscheidungen

- Nachtrag vom 2026-12-16 in [ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md): Version 6, Wartezeit nicht gesetzt. Der Nachtrag vom 2026-12-17 setzt sie mit Version 7 an drei Stellen des Gesprächs. Kein neuer ADR.

## Retrospektive

- **Gut:** Prüfer ohne Vorwissen lasen die Retell-Doku nach und verhinderten eine feste Pause vor jeder Antwort; die Abnahme trennt sauber, was im Gespräch und was nur durch Tests belegt ist.
- **Gebremst:** Drei volle lokale Prüfläufe scheiterten an der Last paralleler Sitzungen. Eine Doku-Datei blieb zwei Wörter unter ihrer Grenze, der nächste Merge machte `main` rot.
- **Ändern:** Volle Läufe nur nacheinander oder in der CI. In Dateien mit Wortgrenze kürzen, bis Luft bleibt. Im Testgespräch den Namen immer einmal mit Sprechpause sagen.
- **WIP:** Bewusst mehr als zwei Pakete in Arbeit (Sirat 2026-12-16).

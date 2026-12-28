# Übergabe 2026-12-28 · Telefon-KI übergibt an einen Menschen (AP-221 V5.6)

## Offen / blockiert

- **Drei Pull Requests, in dieser Reihenfolge; die Hauptsitzung führt sie auf Sirats Ansage zusammen:** [Flovu#447](https://github.com/sirat111/Flovu/pull/447) Server, [Flovu#449](https://github.com/sirat111/Flovu/pull/449) Vorlage 13, [Flovu#452](https://github.com/sirat111/Flovu/pull/452) Vorführung und Doku. Jeder enthält die Commits der vorigen. Alle Prüfer ohne Blocker; nach jedem Nachziehen läuft die volle Kette neu, Stand am Pull Request.
- **Wartet auf Sirat:** die Vorführung; sie wird nach dem Zusammenführen nachgeholt.
- **Live schalten wartet auf** Q121, Q122 und Q125 (Anwalt), auf die Auslieferung aller drei Images und einen Testanruf.
- **Ungeprüft:** alles am echten Retell (Durchstellen über Twilio, angezeigte Nummer, Klingeldauer, Mailbox, Wiederholung nach 503, Wirkung von `cool_down`).

## Nächster Schritt

1. Sirat sieht `pnpm demo:voice-agent:throwaway`, Gänge 4 bis 8. Danach Phase 6 in AP-221 abhaken.
2. Eigene Scheibe planen: Änderungen am Rückruf-Zettel vor dem ersten echten Anruf (AP-221, „An den Anwalt“).
3. Vor dem Live-Schalten: Fragen 10 bis 12 in AP-221 (Meldung bei fehlender zweiter Nummer, mit AP-239; Veröffentlichen nur zusammen; Gerichtnamen warten auf Vorlage 13).
4. AP-230 S8 baut auf Vorlage 13 auf, erst nach Flovu#449.

## Entscheidungen

- Plan V5.6 mit P1 bis P4 (Sirat, 2026-12-28): [ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md), Nachtrag „Version 13“; [ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md), „Folgen“.

## Retrospektive

- **Gut:** Regeln und Tests standen vor der Vorlage; kein Prüfer fand einen Blocker.
- **Gebremst:** `main` lief zweimal weiter; Code-Übersicht und Ist-Architektur stehen an der Wortgrenze, jeder neue Satz verlangt eine Kürzung.
- **Ändern:** Doku-Seiten an der Grenze erst im letzten Schritt einer Kette anfassen.
- **WIP:** Weit über dem Limit von 2: Über 30 Pakete stehen auf `in Arbeit`, viele warten nur auf Vorführung oder Auslieferung. Vorschlag: einmal durchgehen und schließen oder pausieren.

# Übergabe 2026-12-14 · Anzeige „Zurückrufen“ (AP-221, V5.5c)

## Offen / blockiert

- **Wartet auf Sirat:** Mergen von [Flovu#331](https://github.com/sirat111/Flovu/pull/331). Danach die offenen Fragen in [AP-221](../arbeitspakete/AP-221-voice-rueckruf-zettel.md), zuerst Frage 4 (zweite Übergabe nach „Erledigt“) und Frage 6 (Ton und Zähler).
- **Nicht gebaut:** V5.5d (Texte im Inhaber-Bereich) braucht eine Ansage. V5.6 (Retell-Vorlage, Durchstellen) ist gesperrt, bis V5.5a bis c ausgeliefert sind und die zweite Nummer da ist. Bis dahin entstehen in echten Anrufen keine Zettel.
- **Ungeprüft:** TalkBack, Kontrastdesign von Windows, Zoom auf 400 %.
- **Beobachten:** `packages/modules/voice/test/callback-ticket.db.test.ts` fiel in einem vollen Lauf an der Sperrfrist von 650 ms. Vermutlich blockiert ein paralleler Test kurz die Tabellen; nachgewiesen ist das nicht.

## Nächster Schritt

1. #331 mergen, Zweig `feat/ap-221-voice-zettel-anzeige` löschen.
2. Mit der nächsten Auslieferung Programm, Betreiber-Image und Sicherungs-Container gemeinsam ausrollen (AP-221, „Ergebnis“).
3. Auf Ansage V5.5d bauen. Ton und Zähler gehören zu [AP-067](../arbeitspakete/AP-067-live-meldung.md).

## Entscheidungen

- Keine neuen. Grundlage ist [ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md).

## Retrospektive

- **Gut:** Der Entwurf im Prototyp vor dem Bau; an der Oberfläche blieb kaum etwas zu klären.
- **Gebremst:** Drei volle Prüfläufe, weil Modulgrenzen und die Liste der Startprogramme erst am Ende geprüft wurden.
- **Ändern:** `pnpm depcruise` und die Tests unter `tools/` vor dem ersten vollen Lauf einzeln laufen lassen.

# Übergabe 2026-12-16 · Live-Meldung: Bestellungen und Rückruf-Zettel (AP-067)

## Offen / blockiert

- **Wartet auf Sirat:** Vorführung bestätigen, Ansage für Commit, Push und Pull Request, fünf Fragen in [AP-067](../arbeitspakete/AP-067-live-meldung.md) unter „Ergebnis“. Nichts ist committet.
- **Ungeprüft:** Ton am echten Tablet (gesperrter Bildschirm, Neustart, längere Ruhe), TalkBack, die offene Leitung am Produktions-Server.
- **Mit dem Notdruck ([AP-229](../arbeitspakete/AP-229-notdruck.md)) noch nicht zusammen erprobt.** Der Ton endet auf `order.printed_unacknowledged`; ein Test speist das Ereignis ein. Nach dem Merge beider Pakete einmal gemeinsam vorführen.

## Nächster Schritt

1. Vorführung: `pnpm serve:callbacks:throwaway`, zwei Fenster im selben Browser, `b` + Enter und `r` + Enter im Startfenster.
2. Nach Sirats Ansage committen und den Pull Request öffnen; vorher `main` nachziehen.
3. Nach der Auslieferung am Server nachsehen, ob die Leitung hinter dem Türsteher stehen bleibt.

## Entscheidungen

- [ADR 0076](../decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md): SSE über einer Abfrage statt WebSocket, Signal per `pg_notify`. Nachtrag in [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md) für neue Meldungs-Arten.
- Browser-Tests: Die Testdaten klingeln. Wer etwas anderes prüft, quittiert vorher mit `acknowledgeAll` (`e2e/live-aufbau.ts`).

## Retrospektive

- **Gut:** Prüfer ohne Vorwissen fanden, was im Bau niemand sah: Das Klingeln ließ sich nicht anhalten, erst gar nicht, dann nicht aus offenen Blättern.
- **Gebremst:** Neun ältere Browser-Tests waren rot, weil die Testdaten plötzlich klingelten; das fiel erst spät auf.
- **Ändern:** Bei einer Änderung an der Hülle der App früh ein paar fremde Browser-Testdateien laufen lassen, nicht erst am Ende.

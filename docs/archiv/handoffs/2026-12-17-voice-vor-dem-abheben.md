# Übergabe 2026-12-17 · Telefon-KI V3c: vor dem Abheben und Notfall-Agent

## Offen / blockiert

- [AP-240](../arbeitspakete/AP-240-voice-vor-dem-abheben.md) und [AP-239](../arbeitspakete/AP-239-voice-notfall-agent.md) bleiben **in Arbeit**: Der Kern ist abgenommen (Vorführung bestätigt), die Verdrahtung nach dem Aufsetzen ist neuer Code und noch ungeprüft. **Nicht committet.** Zweig `claude/ap-234-voice-v3c-b2c3cd`. Commit, Push und PR nur auf Sirats Ansage.
- **Wartet auf Merge:** Reihenfolge AP-230 S1 → V6 (AP-236) → V3c, ausgeliefert wird erst nach V3c (Sirat 2026-12-17).
- **Bis zum Aufsetzen rot, von Sirat akzeptiert:** die Journal-Lücke 0068/0069 und `check:docs` (`open-questions.md` +28 Wörter). Die Testabdeckung ist im Arbeitsordner nicht messbar.
- **Ungeprüft bis zum ersten Testanruf:**
  - Wird S16 ganz gesprochen, bevor der Anruf durchgestellt wird?
  - Kommt `call_ended` auch, wenn der Anrufer während des Klingelns auflegt?
- **Eigenes Ja von Sirat:** einen echten Notfall-Agenten bei Retell anlegen (K36). Beim Telefonanbieter Länderfreigaben und eine Kostenobergrenze setzen.
- **Anwalt:** Q121 (zweite Nummer bei Retell) und S27 (Datenschutz-Kurzhinweis).

## Nächster Schritt

Wenn AP-230 S1 und V6 auf `main` sind, den Zweig darauf aufsetzen und dann:
1. Ports `readAiIntakeState`, `readTenantTransferPhone` und `isIntakeDeviceReachable` an `voice-retell-inbound.ts` binden und die Route in `server.ts` einhängen.
2. Den Notfall-Abgleich in `apps/api/src/voice-sync-deps.ts` und im automatischen Abgleich-Takt (`syncInScope`) verdrahten. Bis dahin zieht eine geänderte zweite Nummer den Notfall-Agenten nicht von selbst nach.
3. `TransferNumberSchema` durch das Schema der zweiten Nummer aus S1 ersetzen.
4. Journal und Snapshots für 0070/0071 neu erzeugen.
5. Nur eine Q121 behalten (die von `main`), Q4 und Q15 abgleichen. In `docs/handoffs/` nur die drei neuesten Notizen stehen lassen (V6 und S1 bringen eigene mit), den Rest nach `docs/archiv/handoffs/` verschieben.
6. Die Verdrahtung läuft durch den ganzen Zyklus: Tests zuerst, bauen, Prüfer ohne Vorwissen auf diesen Diff, `pnpm check` ganz grün, kurze Vorführung mit dem echten Schalter aus V6. Erst dann `fertig (geprüft)`.

Einzelheiten stehen in AP-240 (Schritt 6) und AP-239 (Schritt 7).

## Entscheidungen

- [ADR 0067](../decisions/0067-telefonweg-twilio-retell.md) §4a: Entscheidung vor dem Abheben. Bei „aus“ oder „geschlossen“ stellt der Notfall-Agent durch, umstellbar an einer Stelle. Q15 und Q83 bleiben offen.
- [ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md), Nachtrag: Rolle `fallback`, die zweite Nummer liegt fest bei Retell.
- [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md), Nachtrag: vier neue Meldearten `server.voice_*`.

## Retrospektive

- **Gut:** Die Prüfer ohne Vorwissen fanden echte Lücken. Ein Funktionsaufruf über den Notfall-Agenten hätte Bestellungen anlegen können. Die Prüfliste kontrollierte das Kontaktgedächtnis nicht.
- **Gebremst:** Die Tests hingen an der echten 1-s-Frist und wurden nur unter voller Last rot. Ein Fehler in meinem Auftrag (`call_started` statt `call_ended`) kostete eine Prüfrunde.
- **Ändern:** Bei Fristen die Uhr im Testgerüst von Anfang an einspeisen. Ereignisse, die ein Agent abonniert, vor dem Auftrag gegen die Leitplanken prüfen. Das WIP-Limit hat V3c bewusst überschritten (zwei Pakete zusammen, neben anderen in Arbeit). Keine Konzept-Zeitbox überschritten.

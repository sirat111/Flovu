# Übergabe 2026-12-18 · Betreiber-Zugriff gehärtet (AP-224)

## Offen / blockiert

- **Stand:** gebaut, geprüft, von Sirat am 2026-12-18 in der Vorführung bestätigt. Liegt nur lokal auf `claude/ap-224-betreiber-haertung-5f01b0`, gestapelt auf den ebenso ungepushten Zweig von [AP-223](../arbeitspakete/AP-223-betreiber-kundenzugriff-schreiben.md). Push und Pull Request warten auf Sirats Ansage.
- **Migration:** `0070_operator_audit_end_reason.sql` ist doppelt; `main` hat 0070 und 0071 schon vergeben.
- **Vor dem Einschalten in Produktion:** Q116 beantwortet und die Rücksetz-Adresse des Wächters gesetzt (`FLOVU_ERROR_REPORT_RESET_URL`). Bis dahin bleibt der Schalter aus.
- **Ungeprüft:** Vorleseprogramm, echter Wächter, Türsteher am Server.
- **Folgepunkte:** `enter-restaurant.test.tsx` fragt den Fokus ohne Warten ab und kippt unter Last; die Warnung `LOG_WRITE_FAILED` in den Unit-Läufen der API ist nicht untersucht.

## Nächster Schritt

1. AP-223 nach `main` bringen (Sirat sagt Push an und merged).
2. Im Zweig von AP-224 `main` nachziehen. Migration auf die nächste freie Nummer setzen: SQL-Datei umbenennen, Journal anpassen, Snapshot neu erzeugen, alle Verweise „Migration 0070“ suchen (nicht mit ADR 0070 verwechseln).
3. `pnpm check:throwaway` und `e2e/betreiber-zugriff.spec.ts`, danach auf Ansage Push und Pull Request.

## Entscheidungen

- Nachträge 2026-12-18 zu [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md) (Kopplung je Konto, Grund des Endes, Rückweg, Meldung) und [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md) (neue Meldearten).

## Retrospektive

- **Gut:** Prüfer ohne Vorwissen fanden, dass ein Zugriff eine still abgelaufene Anmeldung kurz überlebte.
- **Gebremst:** Die Modulgrenzen liefen erst in der vollen Prüfkette mit; ein Lauf war dadurch umsonst.
- **Ändern:** `pnpm depcruise` gehört zu jeder gezielten Zwischenprüfung, sobald neue Dateien entstehen.
- **WIP:** Mit AP-223 bewusst mehr als zwei Pakete in Arbeit (Sirat 2026-12-16).

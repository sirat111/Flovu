# Übergabe 2026-12-18 · Betreiber-Zugriff gehärtet (AP-224)

## Offen / blockiert

- **Stand:** gebaut, geprüft, von Sirat am 2026-12-18 in der Vorführung bestätigt. Liegt als Pull Request 369 vor, gestapelt auf [AP-223](../../arbeitspakete/AP-223-betreiber-kundenzugriff-schreiben.md) (Pull Request 368).
- **Migration:** `0072_operator_audit_end_reason.sql`; `main` ist nachgezogen.
- **Vor dem Einschalten in Produktion:** Q116 beantwortet und die Rücksetz-Adresse des Wächters gesetzt (`FLOVU_ERROR_REPORT_RESET_URL`). Bis dahin bleibt der Schalter aus.
- **Ungeprüft:** Vorleseprogramm, echter Wächter, Türsteher am Server.
- **Folgepunkte:** `enter-restaurant.test.tsx` fragt den Fokus ohne Warten ab und kippt unter Last; die Warnung `LOG_WRITE_FAILED` in den Unit-Läufen der API ist nicht untersucht.

## Nächster Schritt

1. AP-223 nach `main` bringen (Sirat merged).
2. Danach den Zweig von AP-224 pushen und nach grüner CI mergen.

## Entscheidungen

- Nachträge 2026-12-18 zu [ADR 0075](../../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md) (Kopplung je Konto, Grund des Endes, Rückweg, Meldung) und [ADR 0060](../../decisions/0060-fehler-meldeweg-ohne-sentry.md) (neue Meldearten).

## Retrospektive

- **Gut:** Prüfer ohne Vorwissen fanden, dass ein Zugriff eine still abgelaufene Anmeldung kurz überlebte.
- **Gebremst:** Die Modulgrenzen liefen erst in der vollen Prüfkette mit; ein Lauf war dadurch umsonst.
- **Ändern:** `pnpm depcruise` gehört zu jeder gezielten Zwischenprüfung, sobald neue Dateien entstehen.
- **WIP:** Mit AP-223 bewusst mehr als zwei Pakete in Arbeit (Sirat 2026-12-16).

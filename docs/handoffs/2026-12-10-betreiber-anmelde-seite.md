# Übergabe 2026-12-10 · Betreiber-Bereich S2b: Anmelde-Seite steht lokal, noch ohne Server

## Stand

[AP-208](../arbeitspakete/AP-208-betreiber-anmelde-seite.md) ist fertig (geprüft), Sirat hat die Vorführung am 2026-12-10 bestätigt. Die Betreiber-App `apps/web-operator` (anmelden, leere Hülle, abmelden) wird nur unter dem Betreiber-Rechnernamen ausgeliefert, lokal unter `http://operator.localhost:3000`; die Annahme am Tablet läuft unverändert. Vorführung: `pnpm serve:betreiber:throwaway`.

## Offen / blockiert

- **Wartet auf Sirats Merge:** PR 305 ([AP-207](../arbeitspakete/AP-207-betreiber-konten-anmeldung.md)).
- **Wartet auf Sirats Ansage:** AP-208 liegt uncommittet auf `feat/ap-208-betreiber-anmelde-seite`, gestapelt auf AP-207. Commit und PR nur auf Ansage.
- **Wartet auf Sirats Handschritte:** `FLOVU_OPERATOR_HOST` und `FLOVU_OPERATOR_TOTP_KEY` in die lokale `.env`, ihre Namen in `.env.example`; `pnpm test:e2e` mit eigener `.env` braucht dazu Betreiber-Rolle und `FLOVU_OPERATOR_TOTP_KEY` ([entwicklung.md](../entwicklung.md)).
- **Vor AP-209:** Rechnername und DNS-Eintrag des Betreiber-Bereichs.
- **Vor S3:** woher der Bereich die Restaurants kennt.
- **Reste:** in AP-208 „Ergebnis“ (u. a. volle Image-Prüfung erst in der CI, Browser-Tests mit eigener `.env` ungeprüft, drei bekannte `pnpm audit`-Meldungen).

## Nächster Schritt

[AP-209](../arbeitspakete/AP-209-betreiber-adresse-server.md) (eigene Adresse auf dem Server) braucht eine eigene Code-Ansage.

## Entscheidungen

[ADR 0071](../decisions/0071-betreiber-zugang.md), Nachtrag 2026-12-09: unverschlüsselte Herkunft nur lokal (`operator.localhost`, kein TLS, kein Türsteher, nicht Produktion).

## Retrospektive

- **Gut:** Sechs Prüfer ohne Vorwissen fanden den irreführenden Verbindungsfehler und die zu weite lokale Ausnahme.
- **Gebremst:** Ein Rechner-Neustart brach den 24-Minuten-Browserlauf ab; der Vorschau-Stopp ließ die Wegwerf-Datenbank stehen.
- **Ändern:** ADR-Nachträge vor dem Bau schreiben, nicht am Ende.

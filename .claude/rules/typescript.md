# TypeScript

`strict` samt Zusatzschaltern, ESM, Importgrenzen und Format halten `tsc`, ESLint, dependency-cruiser und Prettier. Darüber hinaus:

- Kein `any`, kein `@ts-ignore`. Kein `as`-Cast, kein `@ts-expect-error` ohne Kommentar mit Begründung. Unbekanntes ist `unknown` und wird mit Zod geprüft.
- **Eine Definition je Datenform:** Zod-Schema in `packages/schemas`, Typ per `z.infer`. Keine handgeschriebenen Doppel-Typen, sie laufen auseinander.
- Zod prüft an jeder Systemgrenze: HTTP-Eingang, Webhook, Function-Call-Argumente der KI, Job-Payload, IndexedDB-Inhalt, Umgebungsvariablen (einmal beim Start).
- Geld: Ganzzahl in Cent, Typname `Cents`. Zeit: `Date`/ISO-String in UTC, Anzeige in der Zeitzone des Tenants. Dauer: Sekunden.
- Status und Arten als String-Literal-Unions aus dem Schema, keine `enum`s, keine freien Strings.
- Erwartbare Fälle (Artikel nicht verfügbar, außerhalb Liefergebiet) als typisiertes Ergebnis zurückgeben; geworfen wird nur Unerwartetes. Kein leeres `catch`, kein Promise ohne `await` oder Fehlerbehandlung.
- Funktionen im Kern sind möglichst rein: Eingabe → Ergebnis + Events. Uhrzeit und Zufall werden hereingereicht, damit sie testbar sind.
- Pakete über ihren Namen importieren (`@fluvo/core`), nie über relative Pfade. Externe SDKs (Retell, fiskaly, Stripe, Mollie, Star) nur innerhalb ihres Adapters.
- Neue Abhängigkeit nur mit Rückfrage. Bevorzugt: was Postgres oder die Plattform schon kann.
- Domänenbegriffe einheitlich (`order`, `tenant`, `menu`, `shift`, `settlement`). Kommentare erklären das Warum, nicht das Was.
- Keine Prozess-Spuren in Code und Tests (AP-Nummern, Prüfrunden, Phasen, Nachbesserungen, Namen, Prüfer-Agenten): Das gehört in AP-Datei und Git. Erlaubt sind ADR, Qn, FA/TU und Migrationen; `pnpm check:traces` prüft es.

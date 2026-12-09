# Übergabe 2026-12-09 · Betreiber-Bereich S2a: Anmeldung steht, noch ohne Seite und Server

## Offen / blockiert

- **Wartet auf Sirats Ansage:** Commit, Push und Pull Request des Zweigs `feat/ap-207-betreiber-konten-anmeldung` ([AP-207](../arbeitspakete/AP-207-betreiber-konten-anmeldung.md)).
- **Wartet auf Sirats Handschritte:** lokal `FLOVU_OPERATOR_HOST` und `FLOVU_OPERATOR_TOTP_KEY` eintragen und ihre Namen in `.env.example`; ist der Betreiber-Zugang eingetragen, startet das Programm ohne sie nicht. Stehen lokal schon Zeilen in den Betreiber-Tabellen, einmal `pnpm db:reset`. Schritte in [entwicklung.md](../entwicklung.md).
- **Ungeprüft:** Antwortzeit der Fehlerfälle und Speicher bei gleichzeitigem Befehl und Anmeldung, beides braucht den Server ([AP-209](../arbeitspakete/AP-209-betreiber-adresse-server.md)). Weitere Reste in AP-207 „Ergebnis“.
- **Bekannt:** `pnpm audit --prod` meldet weiter drei Punkte in einer Abhängigkeit der API; Sirats Entscheid offen. `docs/open-questions.md` liegt an seiner Wortgrenze.
- **Vor echten Daten:** Aufbewahrung des Betreiber-Protokolls (Q112), Schutzmaßnahmen im Verarbeitungsverzeichnis.
- **Vor S3:** woher der Bereich die Restaurants kennt; Restaurant-Regeln der Datenbank ausdrücklich nur für `fluvo_app`.

## Nächster Schritt

Nach dem Merge: lokales `main` nachziehen, Zweig löschen. Dann [AP-208](../arbeitspakete/AP-208-betreiber-anmelde-seite.md): zuerst der Entwurf der Anmelde-Seite im Prototyp (Skills `fluvo-design-system`, `fluvo-accessibility`), Sirat sieht ihn, erst danach Plan-Freigabe und Code-Ansage. Die Seite schickt beim Abmelden einen JSON-Body; der lokale Weg mit zwei Rechnernamen ohne HTTPS ist dort zu klären.

## Entscheidungen

[ADR 0070](../decisions/0070-betreiber-zugang.md) „Betreiber-Zugang“ angenommen und an den gebauten Stand angeglichen. [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) Abschnitt A: Konto-Befehle laufen im Programm-Container. [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md): zwei neue Fehlerarten.

## Retrospektive

- **Gut:** Gegenlesen des ADR vor der Annahme fand einen Weg, den Betreiber auszusperren; der Rat bestätigte die Abwägung und brachte den Notweg. Drei Prüfer fanden unabhängig denselben Wettlauf beim Passwort-Neusetzen.
- **Gebremst:** Die Betreiber-Tests rechnen den teuren Passwort-Schutz echt und liefen unter Last in die Zeitgrenze; das sah lange wie Zufall aus. Doku-Agenten und Prüflauf gleichzeitig ließen die Kette zweimal an Wortgrenzen scheitern. WIP-Limit: bewusst überschritten, Sirat pausiert nichts.
- **Ändern:** Prüflauf und Doku-Änderungen nie gleichzeitig. Wackelt ein Test, zuerst seine Laufzeit ansehen, nicht wiederholen. Zeitbox: zwei Fragerunden, eingehalten.

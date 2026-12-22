# Übergabe 2026-12-18 · Telefon-KI V3c: an den echten Schalter angeschlossen

## Offen / blockiert

- [AP-240](../arbeitspakete/AP-240-voice-vor-dem-abheben.md) und [AP-239](../arbeitspakete/AP-239-voice-notfall-agent.md) sind **fertig (geprüft)**, Vorführung mit dem echten Schalter von Sirat bestätigt. Der Merge von [Flovu#360](https://github.com/sirat111/Flovu/pull/360) liegt bei ihm.
- **Vor echten Gästen Pflicht:** Lebenszeichen des Tablets ([AP-230](../arbeitspakete/AP-230-voice-vor-echten-gaesten.md) S2). Heute gilt es fest als erreichbar.
- **Neue zweite Nummer:** wirkt im Notfall-Agenten erst nach `pnpm voice:publish-agent`; die Meldung `fallback_publish_pending` geht nur an Sirat.
- **Eigenes Ja von Sirat:** echten Notfall-Agenten bei Retell anlegen (K36); beim Telefonanbieter Länderfreigaben und Kostenobergrenze setzen.
- **Ungeprüft bis zum ersten Testanruf:** Wird S16 ganz gesprochen, bevor durchgestellt wird? Kommt `call_ended` auch beim Auflegen während des Klingelns?
- **Anwalt:** Q121 (zweite Nummer bei Retell), S27 (Datenschutz-Kurzhinweis).

## Nächster Schritt

1. Merge durch Sirat, danach V6 und V3c zusammen außerhalb der Öffnungszeit ausliefern.
2. Pilot: einmal `onboard --tenant … --apply` mit seiner zweiten Nummer.
3. AP-230 S2 bauen.

## Entscheidungen

- Je Agent eigene Takte für Abgleich und Drift ([ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md), Nachtrag; Meldearten in [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md)).

## Retrospektive

- **Gut:** Tests zuerst deckten auf, dass ein gemeinsamer Lauf beider Agenten Meldungen verschluckt; getrennte Takte machten den Fall unmöglich.
- **Gebremst:** Die doppelt vergebenen Paketnummern und Migrationsnummern mussten vor dem Zusammenführen gelöst werden.
- **Ändern:** Paketnummern erst vergeben, nachdem `origin/main` geholt ist.

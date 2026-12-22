# Sicherheit und Datenschutz im Code

- **Keine Geheimnisse im Repo.** Schlüssel nur über Umgebungsvariablen; `.env*` ist ignoriert; `.env.example` enthält nur Namen. Getrennte Schlüssel je Umgebung.
- **Keine Personendaten** (Rufnummer, Name, Adresse, Freitext, E-Mail) in Logs, Fehlermeldungen, URLs, Sentry, Job-Namen, Testdaten. Geloggt werden IDs.
- **Kein Audio**, keine Aufzeichnung, kein dauerhaftes Volltranskript.
- Jede Eingabe wird an der Grenze mit Zod geprüft — auch Webhooks und Function-Call-Argumente der KI.
- Webhooks: erst Signatur über den rohen Body prüfen, dann verarbeiten; idempotent über die Ereignis-ID.
- DB-Zugriff nur über `withTenant`. Keine zusammengesetzten SQL-Strings. Ausnahme: der Sicherungs-Container `apps/backup` greift nur in seinem Adapter-Ordner direkt auf Postgres zu — mit der nur lesenden Rolle `fluvo_backup` über alle Restaurants auf die Datenbank der Anwendung (Abzug, Selbstprüfung der Rolle, Sperre) und mit eigenen Rollen auf die getrennte Wegwerf-Probe (Prüf-Abfragen); in die Datenbank der Anwendung schreibt er nie; keine zusammengesetzten SQL-Strings auch dort ([ADR 0062](../../docs/decisions/0062-sicherung-zugang-ort-zeitplan.md)). Zweite Ausnahme: Betreiber-Code greift nur über `withOperator` (`@fluvo/db/operator`) mit der Rolle `fluvo_operator` zu, die kein Recht auf Restaurant-Tabellen hat (das Restaurant-Verzeichnis `tenant_directory` ist eine Betreiber-Tabelle, keine Restaurant-Tabelle, ADR 0069 Nachtrag 2026-12-10); in eine Tabelle mit Kunden-Kennung schreibt er nur über `withOperatorCustomer`, gebunden an genau einen Kunden und nur für gelistete Tabellen (Rechnungsdaten; Verträge nur anfügend; ADR 0069 Nachträge 2026-12-16 und 2026-12-22); er benutzt nie `withTenant` ([ADR 0069](../../docs/decisions/0069-betreiber-bereich-abrechnung-und-provision.md)). Dritte Ausnahme: Die Live-Meldung hält mit `createTenantSignals` (`@fluvo/db`) eine einzige lauschende Verbindung als `fluvo_app` außerhalb des Pools; sie liest keine Tabelle, empfängt nur Restaurant-Kennungen und verteilt streng je Restaurant ([ADR 0076](../../docs/decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)).
- `order_events` und Kassendaten: nur anfügen.
- Beträge, Preise und Berechtigungen kommen vom Server, nie vom Client.
- Tokens (QR, E-Mail-Link, Geräte): zufällig (mind. 128 Bit), gebunden an Tenant und Zweck, ablaufend, nur als Hash gespeichert, nie geloggt. Ausnahme: Drucker-Schlüssel gelten bis zum Widerruf ([ADR 0058](../../docs/decisions/0058-drucker-schluessel-bis-widerruf.md)); Betreiber-Sitzungen sind statt an einen Tenant an ein Betreiber-Konto gebunden, ihr Hash liegt nur im Arbeitsspeicher ([ADR 0071](../../docs/decisions/0071-betreiber-zugang.md)).
- PIN-Login nur zusammen mit registriertem Gerät, mit Rate-Limit und Sperre.
- Öffentliche Endpunkte haben Rate-Limits. CORS und Sicherheits-Header eng.
- Zahlung nur über gehostete Zahlseiten. Keine Kartendaten berühren.
- Ausgaben eines LLM sind nicht vertrauenswürdig und lösen nie unmittelbar etwas aus, das Geld kostet.
- Neuer externer Dienst = neuer Unterauftragsverarbeiter → Rückfrage an Sirat, Eintrag in `docs/open-questions.md`.

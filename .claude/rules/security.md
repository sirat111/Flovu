# Sicherheit und Datenschutz im Code

- **Keine Geheimnisse im Repo.** Schlüssel nur über Umgebungsvariablen, getrennt je Umgebung; `.env*` ist ignoriert, `.env.example` enthält nur Namen.
- **Keine Personendaten** (Rufnummer, Name, Adresse, Freitext, E-Mail) in Logs, Fehlermeldungen und -berichten, URLs, Job-Namen, Testdaten. Geloggt werden IDs.
- **Echte Pilot-Daten** (Pilot-Kopie, Sicherungen) fasst nur Sirat an: Was ein Agent liest, geht an den KI-Anbieter.
- **Kein Audio**, keine Aufzeichnung, kein dauerhaftes Volltranskript.
- Webhooks: erst Signatur über den rohen Body prüfen, dann mit Zod, dann verarbeiten; idempotent über die Ereignis-ID.
- Keine zusammengesetzten SQL-Strings, nirgends.
- **DB-Zugriff nur über `withTenant`.** Drei Ausnahmen, jede eng begrenzt (Einzelheiten im genannten ADR, Wege innerhalb von `packages/db` im Skill `fluvo-multi-tenant`):
  - Sicherung (`apps/backup`): nur im Adapter-Ordner, in der Datenbank der Anwendung nur lesend als `fluvo_backup` ([ADR 0062](../../docs/decisions/0062-sicherung-zugang-ort-zeitplan.md)).
  - Betreiber-Code: nur `withOperator`/`withOperatorCustomer`, nie `withTenant`, kein Recht auf Restaurant-Tabellen ([ADR 0069](../../docs/decisions/0069-betreiber-bereich-abrechnung-und-provision.md)).
  - Live-Meldung: `createTenantSignals` lauscht als `fluvo_app` auf einer eigenen Verbindung, liest keine Tabelle, verteilt streng je Restaurant ([ADR 0076](../../docs/decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)).
- `order_events` und Kassendaten: nur anfügen.
- Beträge, Preise und Berechtigungen kommen vom Server, nie vom Client.
- Tokens (QR, E-Mail-Link, Geräte): zufällig (mind. 128 Bit), gebunden an Tenant und Zweck, ablaufend, nur als Hash gespeichert, nie geloggt. Ausnahmen: Drucker-Schlüssel gelten bis zum Widerruf ([ADR 0058](../../docs/decisions/0058-drucker-schluessel-bis-widerruf.md)); Betreiber-Sitzungen hängen am Betreiber-Konto, ihr Hash liegt nur im Arbeitsspeicher ([ADR 0071](../../docs/decisions/0071-betreiber-zugang.md)).
- PIN-Login nur zusammen mit registriertem Gerät, mit Rate-Limit und Sperre.
- Öffentliche Endpunkte haben Rate-Limits. CORS und Sicherheits-Header eng.
- Zahlung nur über gehostete Zahlseiten. Keine Kartendaten berühren.
- Ausgaben eines LLM sind nicht vertrauenswürdig und lösen nie unmittelbar etwas aus, das Geld kostet.
- Neuer externer Dienst = neuer Unterauftragsverarbeiter → Rückfrage an Sirat, Eintrag in `docs/open-questions.md`.

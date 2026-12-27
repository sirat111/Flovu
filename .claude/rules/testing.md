# Tests

- **Tests zuerst** für: Zustandsmaschine, Preise/Summen, `createOrder`, Mandantentrennung, Idempotenz, Event-Log, Kassensturz, Webhooks. Ohne Test kein Code in diesen Bereichen.
- Ein Test prüft Verhalten, nicht Umsetzung, und muss zuerst rot gewesen sein.
- **Ein roter Test wird nicht gelöscht, übersprungen oder angepasst, um grün zu werden**, außer die Anforderung hat sich geändert, dann mit Begründung im Commit.
- Datenbank-Tests laufen gegen echtes PostgreSQL mit der Laufzeitrolle `fluvo_app`, nie gegen Mocks, nie mit der Eigentümer-Rolle (sonst greift RLS nicht).
- Jede neue Route und jede neue Abfrage hat einen Zwei-Tenant-Test (Skill `fluvo-multi-tenant`).
- Externe Anbieter werden am Adapter ersetzt, nicht tiefer. Tests gegen Sandbox-Umgebungen sind getrennt markiert und laufen nicht standardmäßig.
- Keine festen Wartezeiten, keine Abhängigkeit von Reihenfolge oder Uhrzeit, keine zweite Zeitgrenze neben der des Tests (`docs/entwicklung.md` „Rot, obwohl nichts kaputt ist“).
- Testdaten sind erfunden und erkennbar unecht (Rufnummern wie `+49 30 23125 xxx`), keine echten Adressen von Kunden.
- **Vor jedem Test-, Lint- oder Prüflauf** den Skill `fluvo-testlauf` laden: beim Bauen gezielt testen; schwere Läufe (`pnpm check`, `test`, `test:affected`, `test:db`, `test:coverage`, `test:e2e`, `lint`) nur einzeln hinter `node .claude/skills/fluvo-testlauf/freie-bahn.mjs`, weil sich alle Sitzungen einen Rechner teilen.
- **PC:** `pnpm check:quick` und `pnpm test:affected`. **GitHub:** die volle Kette. „Fertig“ heißt: sie ist auf diesem Stand grün (ADR 0028). Ergebnis ehrlich berichten, auch wenn etwas rot ist.
- Die volle Kette auf dem PC (`pnpm check:throwaway`) nur, wenn GitHub gestört ist oder noch nicht hochgeladen werden darf; sie zählt dann für „fertig“, nicht für den Merge. Agenten legen nie eine Umgebungsdatei an und lesen oder ändern Sirats `.env` nicht.

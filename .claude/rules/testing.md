# Tests

- **Tests zuerst** für: Zustandsmaschine, Preise/Summen, `createOrder`, Mandantentrennung, Idempotenz, Event-Log, Kassensturz, Webhooks. Ohne Test kein Code in diesen Bereichen.
- Ein Test prüft Verhalten, nicht Umsetzung, und muss zuerst rot gewesen sein.
- **Ein roter Test wird nicht gelöscht, übersprungen oder angepasst, um grün zu werden**, außer die Anforderung hat sich geändert, dann mit Begründung im Commit.
- Datenbank-Tests laufen gegen echtes PostgreSQL mit der Laufzeitrolle `fluvo_app`, nie gegen Mocks, nie mit der Eigentümer-Rolle (sonst greift RLS nicht).
- Jede neue Route und jede neue Abfrage hat einen Zwei-Tenant-Test (Skill `fluvo-multi-tenant`).
- Externe Anbieter werden am Adapter ersetzt, nicht tiefer. Tests gegen Sandbox-Umgebungen sind getrennt markiert und laufen nicht standardmäßig.
- Keine festen Wartezeiten, keine Abhängigkeit von Reihenfolge oder Uhrzeit, keine zweite Zeitgrenze neben der des Tests (`docs/entwicklung.md` „Rot, obwohl nichts kaputt ist“).
- Testdaten sind erfunden und erkennbar unecht (Rufnummern wie `+49 30 23125 xxx`), keine echten Adressen von Kunden.
- **Vor jedem Test-, Lint- oder Prüflauf** den Skill `fluvo-testlauf` laden: beim Bauen gezielt testen; schwere Läufe (`pnpm check`, `test`, `test:db`, `test:coverage`, `test:e2e`, `lint`) nur einzeln hinter `node .claude/skills/fluvo-testlauf/freie-bahn.mjs`, weil sich alle Sitzungen einen Rechner teilen.
- Vor „fertig“: `pnpm check` grün (ADR 0028). Ergebnis ehrlich berichten, auch wenn etwas rot ist.
- Im Arbeitsordner (Worktree) ohne Umgebungsdatei gilt `pnpm check:throwaway` grün als `pnpm check` grün; es legt eine Wegwerf-Datenbank an und räumt sie ab. Agenten legen nie eine Umgebungsdatei an und lesen oder ändern Sirats `.env` nicht.

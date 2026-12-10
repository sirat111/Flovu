# Übergabe 2026-12-08 · Betreiber-Bereich S1: Datenbank-Zugang liegt im Pull Request

## Offen / blockiert

- **Wartet auf Sirats Merge:** der Pull Request des Zweigs `feat/ap-206-betreiber-zugang-datenbank` ([AP-206](../arbeitspakete/AP-206-betreiber-zugang-datenbank.md)).
- **Wartet auf Sirats Handschritte:** lokal zwei Einträge in der Umgebungsdatei und einmal `pnpm db:operator-role`, sonst starten `pnpm db:up`, `pnpm demo` und `pnpm check` nicht; zwei Zeilen in `.env.example`; auf dem Server vor dem Einspielen die Schrittfolge in [entwicklung.md](../entwicklung.md), „Vor dem Einspielen dieser Fassung …“. Ohne sie bricht das Ausliefern ab, die laufende Fassung bleibt.
- **Wartet auf Sirats Antworten vor S2:** Erreichbarkeit des Bereichs, Sitzungen, zweiter Faktor, welches Code-Paket pausiert — Liste in [AP-205](../arbeitspakete/AP-205-betreiber-bereich-bau.md).
- **Ungeprüft:** die Schritte auf dem Produktionsserver (nur an einem Nachbau getestet); die Stack-Prüfungen mit echter Server-Aufstellung.
- **Bekannt:** `pnpm audit --prod` meldet drei Punkte (zwei mittel, einer niedrig) in einer Abhängigkeit der API; sie kommen nicht aus diesem Paket und bleiben auch nach dem Update auf `main`.
- **Zurückgestellt:** Liste in AP-206 „Ergebnis“ — vor S3 müssen die Restaurant-Regeln der Datenbank ausdrücklich nur für `fluvo_app` gelten.

## Nächster Schritt

Nach dem Merge: lokales `main` nachziehen, Zweig löschen. Dann mit Sirats Antworten `architect` ADR 0070 „Betreiber-Zugang“ schreiben lassen und S2 planen (`/plan`): Anmeldung mit Passwort und zweitem Faktor, App-Hülle `apps/web-operator`. S2 braucht Sirats Code-Ansage. In S2 zuerst: Handlungen im Protokoll als feste Liste, Spalte für das handelnde Konto.

## Entscheidungen

Keine neue. [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) trägt jetzt die drei Betreiber-Tabellen ohne Restaurant-Zuordnung als zugestimmte Ausnahme.

## Retrospektive

- **Gut:** Vier Prüfrunden ohne Vorwissen fanden zwei Blocker (Image-Bau, Importregeln über Umwege), bevor etwas darauf aufbaut. Das Rollen-Skript lief an einer echten PostgreSQL 17, das fand einen Fehler, den kein Test sah.
- **Gebremst:** `main` lief während des Baus weiter und belegte dieselbe Migrationsnummer; Umnummerieren und ein zweiter voller Prüflauf waren nötig. WIP-Limit: mehrere Pakete stehen weiter auf „in Arbeit“ und warten nur auf Merge.
- **Ändern:** Vor Phase 5 `main` holen und einarbeiten, nicht erst vor dem Commit. Vorschlag an Sirat (wäre ein ADR): Migrationsnummern erst beim Einarbeiten von `main` endgültig vergeben.

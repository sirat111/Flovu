# Übergabe 2026-12-10 · Telefon-KI V4.5a: Vorlage v2 lokal

## Offen / blockiert

- **Nicht committet:** V4.5a liegt im Arbeitsordner `ap-193-voice-pruef-funktionen-1ad4c7`, Zweig `feat/ap-210-v4-5a-vorlage-v2` (Basis `main` nach #310). Commit, Push und Pull Request nur auf Sirats Ansage.
- **Wartet auf Sirat:**
  - Zeile `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS=` in `.env.example`. Agenten dürfen die Datei nicht lesen.
  - Ja für V4.5b mit E5 (Drucker oder ohne Bon) und E6 (gebündeltes Ja samt Guthaben).
- **Wartet auf Sirat bzw. Anwalt:** Fragen in [AP-210](../arbeitspakete/AP-210-voice-angebot-anlegen.md), „Stand V4.5a“. Die wichtigsten:
  - Reicht der Satz „unklar“ bis V5?
  - Name und Adresse ungefiltert in der Zusammenfassung?
  - Gemerkte Adresse in v2 weglassen?
- **Ungeprüft:** Das Verhalten von Retell selbst. Der Kanten-Prüfstand ist unser Nachbau, nicht Retell. Offen ist:
  - Wiederholt Retell nach 503 genau einmal?
  - Wirken `const` und `interruption_sensitivity: 0`?
  - Springt der globale Knoten „Mensch“ beim Warten an?
  - Gibt es eine Erinnerung bei Stille?
  - Wie klingt die Zusammenfassung?

## Nächster Schritt

Nach Sirats Commit-Ansage im Arbeitsordner:

1. Commit (`feat(voice): …`) und Push.
2. Pull Request per `gh`.
3. CI abwarten, Sirat ums Mergen bitten.

Danach V4.5b nur mit Sirats Ja:

- **B1:** Auslieferung mit den Migrationen 0056–0059.
- **B2:** Den Retell-Schlüssel trägt Sirat ein.
- **B3:** `pnpm tenant:create --test`.
- **B4:** Den Agenten bei Retell anlegen.
- **B5:** Die Web-Calls W1–W6 führen und die Antworten auf die ungeprüften Punkte in AP-210 eintragen.

## Entscheidungen

- V4.5a freigegeben mit E1–E4 und E7. Nachgetragen in [ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md) und [ADR 0070](../decisions/0070-angebot-mit-nummer.md), jeweils „Nachtrag 2026-12-10“.
- Die Probe-Frist gilt nur für Test-Restaurants und ist höchstens 6000 ms. Grund: Es gibt nur noch den Produktionsserver.

## Retrospektive

- **Gut:** Prüfer ohne Vorwissen fanden den echten Betriebsfehler: Die Probe-Frist hätte echte Restaurants getroffen.
- **Gebremst:** Mehrere Prüf- und Nachbesserungsrunden zu S3 und zur Frist. `pnpm check` lief erst am Ende und fand dann die Liste der alten Namen, die vierfach gepflegt wird.
- **Ändern:** Bei jeder neuen Umgebungsvariable gleich `check:legacy`-Tests laufen lassen. Die vierfache Liste wäre ein Kandidat für eine einzige Quelle (Vorschlag, kein ADR ohne Sirat). WIP: AP-210 ist das einzige Bau-Paket dieser Sitzung. Keine Konzept-Zeitbox berührt.

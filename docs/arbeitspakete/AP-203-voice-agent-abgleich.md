# AP-203 · Anrufmanager KI V3b: Retell-Einrichtung abgleichen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-04 · **Zuletzt geändert:** 2026-12-05
- **Herkunft:** Teil 2 von V3 (Sirat 2026-12-04: „V3 in zwei Teile“), Zuschnitt Jarvis
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Ansage für V3 von Sirat am 2026-12-04; Plan freigegeben am 2026-12-04
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 2.9955 — Notwendigkeit: bringt die Einrichtung aus V3a zu Retell und hält sie bei Kartenänderungen aktuell
- **Epic:** [AP-192](AP-192-anrufmanager-ki.md)
- **In Arbeit seit:** 2026-12-04 · **Fertig am:** 2026-12-05

## Ziel

> Als Inhaber will ich, dass eine Änderung an meiner Speisekarte ohne mein Zutun bei der Telefon-KI ankommt, damit sie keine gestrichenen Artikel anbietet.

Danach gleicht fluvo die Einrichtung aus [AP-202](AP-202-voice-agent-aus-speisekarte.md) mit Retell ab: Flow und Bestell-Agent anlegen bzw. ändern, als Entwurf, veröffentlichen nur nach Regel, Stand je Restaurant gespeichert, nach Kartenänderungen gebündelt neu abgeglichen.

**Vorführung:** `pnpm demo:voice-agent-sync:throwaway` mit Retell als Attrappe und gestellter Uhr: Agent anlegen und per Befehl veröffentlichen; ein Gericht umbenennen → nach 2 Minuten Ruhe genau ein Schreibvorgang, neuer Name in der Hörhilfe; „gerade nicht verfügbar“ → kein Aufruf; zehn Änderungen → ein Schreibvorgang; Retell-Fehler → Rückzug, dann `failed` und Meldung; zwei Abgleiche gleichzeitig → einer wartet; Restaurant B unberührt; Widerruf → Abgleich ruht.

## Einordnung

- **Berührt:** Regel 6 (neue Tabelle für den Abgleich-Stand mit RLS), Regel 9, Regel 10 · ADR 0068 · ADR 0056 (Ereignisweg zu Modulen, Takt im Prozess), ADR 0060 (Meldeweg) · [OFFEN] Q5 (die Kürzung „erste 100“ bleibt; eine neue Regel ist eine neue Vorlagen-Version)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Notfall-Agent und Webhook vor dem Abheben (eigene Scheibe), Telefonnummer, Veröffentlichen ohne Sirats Ja

## Abnahmekriterien

- [x] Migration 0052: `voice_agents.role` (heute nur `order`, höchstens ein aktiver Agent je Restaurant und Rolle) und Tabelle `voice_agent_syncs` mit RLS, ohne DELETE, `retired` endgültig; Zwei-Tenant-Tests als `fluvo_app`
- [x] `pnpm voice:sync-agent --tenant <id> --create` legt Ablauf und Agent bei Retell als Entwurf an, trägt ihn in `voice_agents` ein und speichert den Stand; scheitert der Agent, wird der Ablauf zurückgebaut; ein zweites `--create` meldet `agent_exists`
- [x] `pnpm voice:sync-agent --tenant <id>` schreibt nur bei geändertem Fingerabdruck, immer den vollständigen Stand und mit ausdrücklicher Version; sonst kein Aufruf bei Retell
- [x] `pnpm voice:publish-agent --tenant <id>` veröffentlicht nur einen abgeglichenen Entwurf
- [x] Gegenprobe: zurückgelesen werden nur die Felder, die fluvo sendet; erst danach gilt der Stand als abgeglichen
- [x] Kein Retell-Aufruf innerhalb einer DB-Transaktion; zwei gleichzeitige Abgleiche schreiben nie beide
- [x] Kartenänderungen erreichen den Entwurf gebündelt (2 min Ruhe, spätestens 15 min); Verfügbarkeit, Preis, Allergene lösen nichts aus
- [x] Fehler: Rückzug, nach 6 Versuchen `failed` und Meldung über den Meldeweg (ADR 0060); Logs nur mit IDs, Codes und HTTP-Status, nie Retell-Fehlertext oder Schlüssel
- [x] Zu Retell gehen keine Preise, keine Verfügbarkeit, keine Rufnummer
- [x] Ohne Verwaltungs-Schlüssel ist der Takt aus; automatisch veröffentlicht wird nur nach Sirats Regel und gesetztem Schalter
- [x] Widerruf (AP-197) setzt den Abgleich auf `retired`
- [x] `pnpm check:throwaway` grün, Vorführung läuft ohne Retell-Konto (alles gegen die Attrappe geprüft; ein echter Retell-Lauf steht aus, Schritt 4)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `voice-integrator` | Schritte, Retell-Verwaltung |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `silent-failure-hunter` | Prüfen ohne Vorwissen |

## Schritte

Plan von `planner` und `voice-integrator` (2026-12-04), zwei PRs in diesem AP, Vorführung am Ende:

1. **PR 1 · Datenmodell, Port, Adapter:** Migration 0052; Port `VoiceAgentAdmin` (anlegen, Entwurf schreiben, veröffentlichen, zurücklesen; typisierte Ergebnisse statt Würfe); Retell-Adapter über `fetch` (`create-conversation-flow`, `create-agent`, `update-*` mit `?version=`, `create-agent-version` nach dem Veröffentlichen, `publish-agent-version`, `get-*`), Frist 10 s je Anfrage, Begrenzer 50 Anfragen je 10 s, Prüfliste vor jedem Senden; Attrappe für Tests.
2. **PR 1 · Abgleich und Befehle:** `syncVoiceAgent` in drei Teilen (Transaktion: lesen und Sperre mit Ablauf nehmen → Retell ohne Transaktion, dann Gegenprobe → Transaktion: Stand buchen, nur wenn die Sperre noch gilt); Befehle `voice:sync-agent` (`--create`) und `voice:publish-agent`; Variable `FLOVU_RETELL_ADMIN_API_KEY` samt Legacy-Listen; Server-Adresse aus `FLOVU_PUBLIC_HOST`.
3. **PR 2 · Automatik:** Modul `voice` hört auf die Kartenereignisse und markiert nur (feste, vollständige Einteilung je Ereignisart); `ModuleContext` bekommt Takte; Takt alle 30 s, höchstens 5 Restaurants je Lauf, Ende bei 429; tägliche lokale Prüfung fängt verpasste Ereignisse und Namensänderungen des Restaurants auf. Dazu die Scan-Freigabe über alle Restaurants (nur `tenant_id`, eigene Migration), Beachtung von `next_attempt_at`, die Meldung bei `failed` über den Meldeweg (ADR 0060) samt Erinnerung für liegengebliebene `failed`, und Würfe im Takt je Restaurant melden. Aus der Schlussprüfung von PR 1 mitnehmen: nachgeholtes Veröffentlichen prüft wie `bookWritten`, ob inzwischen eine neue Markierung kam; Versuche nach gelungenem Schreiben neu zählen; vorübergehende Lesefehler in beiden Veröffentlichen-Wegen gleich behandeln; `sync-agent.ts` in Anlegen, Abgleich, Veröffentlichen und Buchung aufteilen; Test, dass der Rahmen-Fingerabdruck alle Felder außer den Gerichtsnamen abdeckt.
4. **Optional, nur mit Sirats Ja:** ein echter Lauf im Retell-Test-Workspace (anlegen → ändern → veröffentlichen → neuer Entwurf → zurücklesen → aufräumen), getrennt markiert, läuft nicht standardmäßig. Erst danach kommt der Schlüssel auf den Server.

**Vor dem ersten echten Aufruf zu klären (Lücken der Retell-Doku, zusätzlich zu den sieben Punkten aus AP-202):** (8) Was tut `update-agent`, wenn die neueste Fassung schon veröffentlicht ist? (9) Friert das Veröffentlichen die Flow-Version ein? (10) Verhindert eine gebundene Nummer das Löschen eines Agenten? (11) Welche Standardwerte ergänzt Retell beim Lesen? (12) Liefert Retell `is_published` in jeder Antwort mit? (13) Gilt „weggelassene Felder bleiben erhalten“ für alle Felder von Agent und Ablauf? (14) Welche Version nutzt eine Telefonnummer ohne `agent_version`? Die Nummer muss ausdrücklich an `latest_published` oder eine feste Version gebunden werden, sonst ist jeder Entwurf sofort live (Scheibe mit der Telefonnummer). (15) Welche Felder füllt Retell selbst mit Standardwerten? Vor allem `voicemail_option`, `ivr_option` und `pii_config`: Die Gegenprobe verbietet sie heute nicht, sie gehören nach dem Test auf die Verbotsliste oder in die Vorlage. (16) Ersetzt ein PATCH die Knotenliste des Ablaufs ganz, oder bleiben im Dashboard ergänzte Knotenfelder stehen? Alles steckt im Adapter; die Attrappe hält den Bau nicht auf.

Bauwerte (änderbar): Sperre 5 min, Schreibfrist 2 min, Rückzug 1/2/4/8/16 min, 6 Versuche. Verwaiste Objekte bei Retell nach einem Absturz sind harmlos (keine Nummer, nicht in `voice_agents`) und werden von Hand gelöscht. Aus `failed` holt nur `voice:sync-agent` zurück.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-04
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (PR 1): 111 Einheits- und 82 DB-Tests, an „not implemented“, fehlender Tabelle und fehlenden Legacy-Einträgen; PR 2 je Befund zuerst rot
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen (PR 1 und PR 2)
- [x] 4 · Prüfen (PR 1) — `code-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `security-reviewer`, `silent-failure-hunter`, `voice-integrator`, zwei Nachprüfungen und eine Schlussprüfung; Blocker: keine mehr offen. Gefunden und behoben: halb geschriebener Entwurf galt als abgeglichen, gescheitertes Veröffentlichen verschwand, Schreiben in die Live-Fassung möglich
- [x] 4 · Prüfen (PR 2) — `code-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `silent-failure-hunter`, drei Nachbesserungen mit Nachprüfung; Blocker: keine mehr offen. Gefunden und behoben: neue Größe kam erst nach 24 h an, ein hängendes Restaurant blockierte die anderen, gescheitertes Veröffentlichen wartete einen Tag, Meldung konnte beim Neustart verloren gehen
- [x] 5 · Verifizieren (PR 1) — `pnpm check:throwaway` grün (14 041 Einheits-, 5 379 DB-Tests); keine Geheimnisse, keine neue Abhängigkeit; `pnpm audit --prod`: eine mittlere Lücke in `glob` über `@fastify/static`, bestand schon auf `main`
- [x] 5 · Verifizieren (PR 2) — `pnpm check:throwaway` grün (14 151 Einheits-, 5 508 DB-Tests); Vorführung 38 Prüfhaken; keine Geheimnisse, keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-05 (`pnpm demo:voice-agent-sync:throwaway`); ADR 0060 und 0068, Datenwörterbuch, Skill `fluvo-voice` und Code-Übersicht nachgezogen

## Braucht von Sirat

- Entschieden am 2026-12-04: Plan freigegeben; Veröffentlichen automatisch nur bei Kartenänderungen, wenn die erste Version per Befehl veröffentlicht ist und die Vorlagen-Version gleich bleibt (neue Vorlage nur per Befehl), Schalter `FLOVU_VOICE_AUTO_PUBLISH` bis zum echten Test aus, Nachtrag zu ADR 0068; Schlüssel-Umfang „Build → Agent: Edit“, alles andere „No Access“; in der Produktion ist noch kein Telefon-Agent eingetragen
- Später: der Verwaltungs-Schlüssel und das Ja für jeden echten Aufruf bei Retell

## Ergebnis

- **Datenmodell:** Migrationen 0052 und 0053. `voice_agents.role` (ein aktiver Agent je Restaurant und Rolle) und `voice_agent_syncs` mit RLS, ohne DELETE, `retired` endgültig; Rundblick-Policy nur zum Lesen über alle Restaurants.
- **Retell-Verwaltung:** Port `VoiceAgentAdmin` mit Retell-Adapter über `fetch` (Frist, Begrenzer, Gegenprobe, Live-Schutz `live_flow_shared`). Befehle `voice:sync-agent [--create]` und `voice:publish-agent`.
- **Automatik:** Takte im Kern (`timers.every`). Das Modul `voice` markiert Kartenereignisse, auch den ersten Preis einer neuen Größe. Der Takt läuft alle 30 s mit höchstens 5 Restaurants, 2 min Ruhe, spätestens 15 min, Rückzug 1/2/4/8/16 min, nach 6 Versuchen `failed` und Meldung `server.voice_sync_failed`, tägliche Prüfung und Erinnerung. Schalter `FLOVU_VOICE_AUTO_PUBLISH` steht auf `off`.
- **Offen:**
  - Echter Retell-Lauf (Schritt 4) nach Klärung der Fragen (8)–(16) und der sieben Studio-Punkte aus AP-202, nur mit Sirats Ja.
  - Kommt der Verwaltungs-Schlüssel auf den Server, braucht es eine laute Meldung, wenn er fehlt (heute nur eine Startzeile), und eine tägliche Meldung für Entwürfe, die auf das Veröffentlichen warten.
  - `.env.example` um `FLOVU_RETELL_ADMIN_API_KEY` und `FLOVU_VOICE_AUTO_PUBLISH` ergänzen (für Agenten gesperrt).
  - Randfälle mit zwei aktiven Abgleich-Ständen je Restaurant (nur nach Eingriff von Hand möglich).
  - Keine Entitlement-Abfrage im Takt (nötig, sobald das Telefon-Modul kostenpflichtig wird).
  - Q5-Messung der Pilot-Karte.
- **Retrospektive:** Gut lief der Schnitt in zwei Teile auf einem Zweig; die Vorführung prüft alles ohne Retell-Konto. Gebremst haben drei Nachbesserungsrunden im Automatik-Teil, weil das Sollverhalten für Fehlerfälle (Rückzug, Verhungern, Meldung beim Neustart) im Plan zu dünn stand; eine eigene Vorgabe von mir (eine Uhr je Durchlauf) war falsch. Ändern: Bei Takten und Hintergrundläufen gehört die Fehler-Tabelle (was bucht jeder Ausgang, wann ist er wieder fällig) schon in den Plan.

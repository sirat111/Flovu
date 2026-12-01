# AP-193 · Anrufmanager KI V1: Prüf-Funktionen für die KI

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** 2026-12-01
- **Herkunft:** Auftrag Sirat (2026-12-01), Zuschnitt Jarvis
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-01 („Mit den Baupaketen, die du angelegt hast für das Telefonmodul, kannst du auch anfangen, in einer separaten Sitzung“); Plan freigegeben am 2026-12-01
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 2.9951 — Notwendigkeit: ohne diese Funktionen kann die KI nichts prüfen; WhatsApp nutzt sie später genauso (ADR 0024, S-W3)
- **Epic:** [AP-192](AP-192-anrufmanager-ki.md)
- **In Arbeit seit:** 2026-12-01 · **Fertig am:** 2026-12-01

## Ziel

> Als KI will ich Artikel, Preise, Adresse, Liefergebiet, Öffnungszeit und Stammkunden über feste Regeln im Code abfragen, damit ich nie selbst einen Preis oder eine Zone erfinde.

Danach gibt es die Prüf-Funktionen, die die KI aufrufen darf, als kanalunabhängige Schicht über den vorhandenen Kern-Bausteinen. Jede Antwort ist kurz und sprechbar, jeder Fehlerfall hat eine Handlungsanweisung für die KI. Noch ohne Retell: geprüft wird mit Tests.

**Vorführung:** Sirat sieht in einem Testlauf (`pnpm demo`-Erweiterung) für das Demo-Restaurant: „Pizza Margherita groß“ → Treffer mit Preis vom Server; eine Adresse außerhalb → „liegt nicht im Liefergebiet“; eine bekannte Testnummer → gemerkter Kunde; ein Restaurant B sieht nichts von Restaurant A.

## Einordnung

- **Berührt:** Regel 5 (Preise, Summen, Zone, Öffnung nur im Code), Regel 6 (Zwei-Tenant-Test je Abfrage), Regel 8 (keine Rufnummer und keine Adresse in Logs), Regel 2 (die Schicht darf nicht in einem Modul liegen, wenn WhatsApp sie später auch braucht — Ort klärt `planner`/`architect`) · Vorhandene Bausteine: `quoteOrder`, `previewOrder`, `findMenuItemSuggestions`, `resolveDeliveryZone`, `findStreetSuggestions`, `resolveOpeningState`, `findRememberedCustomer` · [OFFEN] Q6 (Geocoder, nicht nötig für V1), Q85 (bekannter Lieferort), Q93 (Ortsvorwahl)
- **Business Brain:** A11b (Entlastung) `[Unvalidated]` laut Assumptions Log prüfen; `wiki/sources/@KI-Agent Architektur & Kosten.md`
- **Nicht Teil dieses Pakets:** Retell-Anbindung und Signatur (V2), Prompt (V3), Anlegen der Bestellung durch die KI (V4), Übergabe an einen Menschen (V5)

## Abnahmekriterien

- [x] Funktionen für Artikel suchen/prüfen, Angebot rechnen, Adresse und Zone prüfen, Öffnungszustand, Stammkunde per Rufnummer — jede mit Zod-Eingabe, kurzer sprechbarer Antwort und typisierten Fehlerfällen
- [x] Kein Betrag wird außerhalb des Kerns gerechnet; die Antwort nennt Preise nur aus `quoteOrder`
- [x] „Keine Rufnummer übermittelt“ ist ein normaler Fall, kein Fehler (Q1)
- [x] Zwei-Tenant-Test je Funktion gegen echtes PostgreSQL mit `fluvo_app`
- [x] Keine Rufnummer, kein Name, keine Adresse in Logs oder Fehlermeldungen (Test)
- [x] `pnpm check` grün (als `pnpm check:throwaway`, Worktree ohne `.env`)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skills `fluvo-voice`, `fluvo-core-domain` | Schritte; Ort der gemeinsamen Schicht (Regel 2) |
| 2 | `tdd-guide` + Skill `fluvo-multi-tenant` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | `voice-integrator` | Antwortform und Zeitbudget passend für Retell |
| 4 | `code-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `code-erklaerer`, `doc-updater` | Sichern |

## Schritte

Plan von `planner` und `architect` (2026-12-01). Ort: Der **Kern rechnet und fragt ab** (kanalneutrale Namen, liefert Codes, IDs und Cents, keine Sätze), das **Modul `voice` formuliert die Sätze**. Die Schemas liegen in `schemas`. So kann WhatsApp die Kern-Abfragen später nutzen, ohne ein anderes Modul zu importieren (Regel 2, ADR 0024 Punkt 2). Kein neuer ADR: Briefing §5.1 legt die Function-Call-Handler ins Modul `voice`, und dort liegen sie auch.

1. **Schemas:** Argumente und Ergebnisse der fünf Funktionen, `.strict()`. Kein Rufnummer-Feld. Bei `quote_order` keine Handsumme, keine Kombis und keine Wunschzeit.
2. **Artikel prüfen:** Treffer, mehrdeutig, nicht gefunden, nicht verfügbar, Größe unbekannt, Wahl nötig. Der Preis kommt aus `quoteOrder` mit einer Position.
3. **Angebot rechnen:** über `previewOrder` mit dem Akteur `voice`, dieselbe Rechnung und dasselbe Urteil wie bei `createOrder`.
4. **Adresse und Zone:** Mit PLZ über `resolveDeliveryZone`, ohne PLZ über die Straßenliste. Neu ist eine Variante, die „mehrdeutig“ und „keine Zone“ unterscheidet; das alte Verhalten sichert ein Regressionstest.
5. **Öffnung und Stammkunde:** `resolveOpeningNow` und `findRememberedCustomerByPhone`. Die Nummer kommt vom Server (`string | null`), `null` bedeutet „keine Nummer“ und ist kein Fehler. Ohne `phone_display`. V1 normalisiert die Nummer nicht selbst (Q93 bleibt offen).
6. **Modul `voice`:** Sprechtexte mit Euro- und Uhrzeitformat, kurz, ohne IDs und ohne Rufnummer. Dazu der Handler: Zod an der Grenze, dann Kern, dann Text. Geloggt werden nur Funktion, Ergebnis-Code, Dauer und Anruf-ID; ein Test prüft, dass keine Personendaten im Log stehen.
7. **Vorführung:** `pnpm demo:voice:throwaway` mit Dauer je Aufruf. Bricht bei jeder Abweichung ab.

Je Schritt zuerst die Tests (DB-Tests als `fluvo_app`, Zwei-Tenant-Fall je Funktion). **Nicht Teil:** Retell-Route und Signatur, Prompt, Anlegen der Bestellung, Übergabe an einen Menschen, Wunschzeit, unscharfe Suche („Margarita“), `voice_calls`, eine API-Route.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-01
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 58 Einheitstests (Sprechtexte, Handler) und 55 DB-Tests an „not implemented“; Schema-Tests (23) und Regressionstest `resolveDeliveryTerms` grün
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; Aufbau zweier Zwei-Tenant-Tests korrigiert (B war geschlossen, Angebot prüfte die Trennung nicht), Erwartung unverändert
- [x] 4 · Prüfen — `code-reviewer` (sechs unabhängige Runden), `tenant-isolation-guard`, `type-design-analyzer`, `compliance-guard`, `database-reviewer`; Blocker: keine mehr offen. Die Funde betrafen fast alle Gesprächskreise und uneinheitliche nächste Schritte zwischen den Funktionen
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (13 289 Einheits-, 4 963 DB-Tests); `pnpm audit --prod`: eine mittlere Meldung (`glob` über `@fastify/static`), bestand schon vorher, keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-01 (`pnpm demo:voice:throwaway`); Code-Übersicht, AP-192 und Skill `fluvo-voice` nachgezogen

## Braucht von Sirat

- Nichts mehr. Entschieden am 2026-12-01: Beim gemerkten Kunden liest die KI nur die Adresse vor, nie den Namen. V1 kommt ohne Extras und ohne abgewählte Zutaten aus; dafür gibt es in AP-192 eine eigene Scheibe. AP-086 belegt keinen Bau-Platz, weil es nur auf den Merge wartet.

## Ergebnis

- Fünf lesende Prüf-Funktionen im Kern mit kanalneutralen Namen. Schemas liegen in `packages/schemas/src/order-checks.ts`, das neue Modul `packages/modules/voice` liefert Handler und Sprechtexte. Kein neuer ADR: Der Ort ergibt sich aus Briefing §5.1 und ADR 0024 Punkt 2.
- Die Antwort an die KI besteht aus `say` (ein Satz an den Anrufer) und einem geschlossenen `next_step`. Rückfragen nennen Kandidaten mit Kennung, die Antwort kommt als Kennung zurück, damit kein Gesprächskreis entsteht. Name, angezeigte Nummer und Etage werden nicht gelesen.
- Die Vorführung ist ein Abschnitt in `pnpm demo` und läuft allein mit `pnpm demo:voice:throwaway`. Die volle Vorführung braucht die `.env`. Gemessene Antwortzeit 2–38 ms bei kleiner Karte.
- Mitgeändert: Das `lint`-Skript bekommt mehr Speicher, weil jedes Paket ein eigenes Typ-Programm lädt. Ein Test („Position ohne Preis“) ist entfallen: Der Fall entsteht nur bei Extras, und die nimmt V1 nicht an.
- **Offen für V2/V3:** Der Prompt muss vorgeben, dass die KI mit Kennung antwortet, und `retry_call` begrenzen. Die Antwortzeit mit der echten Karte ist noch nicht gemessen. Ebenfalls offen: Darf die KI die Adresse vorlesen, obwohl die Anrufernummer gefälscht sein kann? Das klären Hauptsitzung, Sirat und Anwalt. Fällt ein Ortsteil bei geteilter PLZ heraus, übergibt die KI sofort an einen Menschen; ob sie stattdessen nachfragen soll, entscheidet Sirat. Q93 bleibt offen, `phoneKeyOf` ist die einzige Normalisierung.
- **Retrospektive:** Gut lief, dass der Ort der Schicht vor dem ersten Test geklärt war und dass die unabhängigen Prüfrunden echte Fehler im Gesprächsverlauf fanden. Gebremst hat, dass sechs Prüfrunden nötig waren, weil „Kreis oder Raten“ keine eigene Testkategorie war; dazu Zeilenenden (CRLF) aus Python-Bearbeitungen unter Windows. Für V2 bis V4 ändern wir: Für jede Rückfrage gibt es von Anfang an einen Rundweg-Test, und Dateien werden nur mit Edit oder Prettier geschrieben.

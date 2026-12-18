# AP-240 · Anrufmanager KI V3c-a: Entscheidung vor dem Abheben

- **Status:** in Arbeit
- **Angelegt:** 2026-12-17 · **Zuletzt geändert:** 2026-12-18
- **Herkunft:** Auftrag Sirat (2026-12-17: V3c in eigener Sitzung starten); bis 2026-12-18 als AP-234 geführt, umnummeriert wegen doppelter Vergabe
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-17 („Ja, beide freigeben“)
- **Phase:** Vorführen und Sichern — Verdrahtung gebaut und geprüft, Vorführung mit dem echten Schalter steht aus
- **Rang:** 2.995971 — Notwendigkeit: ohne Entscheidung vor dem Abheben nimmt die KI auch nachts, bei ausgeschalteter KI oder bei Überlast ab; Pflicht vor echten Anrufen
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-17 · **Fertig am:** —

## Ziel

> Als Betreiber will ich vor dem Abheben entscheiden, ob die KI rangeht, damit außerhalb der Öffnungszeit, bei ausgeschalteter KI oder bei Überlast kein Gast im Leeren landet.

Retell fragt unseren Server, bevor abgehoben wird (`call_inbound`). Der Server prüft Signatur und Restaurant und entscheidet in fester Reihenfolge: ablehnen, Notfall-Agent (stellt zur zweiten Nummer durch) oder Bestell-Agent mit den Angaben des Restaurants. Studio-Punkte K1, K2, K3, K19, K25, K28, K31 (`retell-ai/flow/bestellung/funktionen.md` §2, §6).

**Vorführung:** neuer Abschnitt in `pnpm demo` mit zwei erfundenen Restaurants und signierten Test-Anfragen, ohne Netz: normal → Bestell-Agent samt Variablen; außerhalb der Öffnungszeit; Tablet stumm → Notfall-Agent; sechster gleichzeitiger Anruf → Notfall-Agent, nach Anrufende wieder Bestell-Agent; gleiche Anruf-ID zweimal → gleiche Antwort; falsche Signatur → abgewiesen; Agent von A ordnet nie B zu; nirgends eine Rufnummer in der Ausgabe.

## Einordnung

- **Berührt:** Regel 5, 6, 8, 10 · [FEST 14] KI-Ansage · [FEST 21] nie wegen Minuten ablehnen, jede Minute einem Restaurant zuordnen · ADR 0067 (nur vorgeschlagen; Punkt 2 und §4 nach E6/E20/E22 nachziehen und annehmen) · Nachtrag ADR 0060 (`server.voice_number_mismatch`) · ADR 0036 (Zähler im Speicher) · ADR 0019 · [OFFEN] Q15, Q83 (KI außerhalb der Öffnungszeit), Q1 (Rahmen), Q121 (AVV: zweite Nummer bei Retell)
- **Business Brain:** A11/A11b `[Unvalidated]` (Entlastung durch die KI), Assumptions Log
- **Nähte (nicht hier gebaut):** KI-Schalter `readAiIntakeState` aus V6 (AP-236, parallel), geprüft nur auf `active`; bis er auf `main` ist, ein hereingereichter Wert, Vorgabe „ein“ nur in Tests. Zweite Nummer `readTenantTransferPhone` und Tablet-Lebenszeichen `isIntakeDeviceReachable(tx, now)` (2 min) aus [AP-230](AP-230-voice-vor-echten-gaesten.md) S1/S2. Öffnungszeit über das vorhandene `checkOpeningState`. Sperrliste (K38) nur als leere Stelle in der Reihenfolge, gebaut in V10.
- **Nicht Teil dieses Pakets:** Notfall-Agent selbst ([AP-239](AP-239-voice-notfall-agent.md)), Ein/Aus-Schalter (V6), Sperrliste (V10), Einrichtung bei Retell/Twilio (K27, K35–K37)

## Abnahmekriterien

- [x] Neuer Eingang `POST /voice/retell/call-inbound`: fremde Quelle → 403, falsche Signatur → 401, beides vor dem Lesen des Inhalts
- [x] Antwort binnen 1 s; bei Frist, Fehler oder unlesbarem Inhalt leere Antwort `{"call_inbound":{}}` mit 200
- [x] `custom_sip_headers` werden nie gelesen, gespeichert oder geloggt (Test mit versteckter Nummer)
- [x] Zuordnung über die Agent-ID mit Rolle in `voice_agents` (Rolle `fallback` neu); unbekannter oder widerrufener Agent → leere Antwort; Zwei-Tenant-Test
- [x] Gleiche `call_id` → gleiche Antwort wie beim ersten Mal; Entscheidung je Anruf ohne Nummer als Feld an `voice_calls` festgehalten (K28)
- [x] Feste Reihenfolge: (Sperre: leere Stelle) → KI aus/nicht gebucht → außerhalb Öffnungszeit → Tablet stumm (Notfall-Agent) → Flut-Bremse (Notfall-Agent) → Bestell-Agent; bei „aus“ und „geschlossen“ stellt der Notfall-Agent durch, an einer Stelle auf „ablehnen“ umstellbar
- [x] Nie `agent_override`, nur `override_agent_id`
- [x] Variablen bei Annahme: `caller_number_known` („ja“/„nein“, nie die Nummer), `payment_text`, `transfer_number`, `open_until`, `order_types_now`, `quote_id = ""`
- [x] Flut-Bremse: höchstens 5 gleichzeitige Bestell-Anrufe je Restaurant, nur im Speicher, ohne Nummer, Freigabe bei `call_ended`, Verfall nach 10 min; je Restaurant getrennt
- [x] `pnpm check:throwaway` grün; Vorführung von Sirat bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan, Nähte, ADR 0067 und Nachtrag 0060 |
| 2 | `tdd-guide` + Skill `fluvo-voice`, `fluvo-multi-tenant` | Tests zuerst: Signatur, Entdoppeln, Frist, Reihenfolge, Zwei-Tenant |
| 3 | `voice-integrator` | Adapter, Route, Entscheidung |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `silent-failure-hunter`, `compliance-guard` | Prüfen ohne Vorwissen; Webhook, Mandantentrennung, keine Nummern |
| 5 | `doc-updater`, `code-erklaerer`, `architektur-chronist` | Sichern |

## Schritte

1. **S1 Grundlage:** Migrationen (Nummern beim Bau, V6 plant 0068) für die Rolle `fallback` und `voice_calls.webhook_decision`; Schema und `registerVoiceAgent` nehmen die Rolle an. Keine eigene Spalte für die zweite Nummer (gehört AP-230 S1).
2. **S2 Eingang:** Schema `call_inbound` ohne SIP-Kopfzeilen, neutrale Entscheidungsform im Adapter, Route mit Quelle, Signatur, 1-s-Frist, Entdoppeln; jeder Fehler → leere Antwort.
3. **S3 Zuordnung:** Resolver liefert Tenant und Rolle; danach unter `withTenant` die Agent-IDs von Bestell- und Notfall-Agent; `to_number`-Gegenprobe, sobald eine Soll-Nummer existiert.
4. **S4 Entscheidung:** reine Funktion `decideInbound` (Uhr und Zustände hereingereicht) plus Variablen; Nähte zu V6 und AP-230.
5. **S5 Flut-Bremse:** prozesslokales Register (Muster ADR 0036), gezählt bei „Bestell-Agent“, frei bei `call_ended`, Verfall 10 min.
6. Beim Aufsetzen auf `main` (Merge-Folge AP-230 S1 → V6 → V3c; V6 wird mit oder nach V3c ausgeliefert): Ports verdrahten — `readAiIntakeState` (Ausnahme oder ≠ `active` → KI nimmt nicht ab; Standard „aus“), `readTenantTransferPhone`, `isIntakeDeviceReachable`; Journal und Snapshots neu erzeugen; Q4/Q15 abgleichen. Die Paketnummern auf `main` berichtigen: V3c heißt dort noch AP-238/AP-239, richtig ist AP-240 (vor dem Abheben) und AP-239 (Notfall-Agent); Stellen in AP-230, AP-236 und den Übergaben `2026-12-17-ki-schalter.md`, `2026-12-17-zweite-nummer.md`.
7. Demo-Abschnitt, ADR 0067 annehmen und ändern, Nachtrag ADR 0060.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner` und `architect`, **Sirat hat freigegeben** am 2026-12-17
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: `inbound-decision`, `retell-inbound`, Flut-Bremse, Route, Rolle, `webhook_decision`, Meldung `server.voice_webhook_fallback`: 76 rot aus fehlender Umsetzung, 3 sichern Bestand
- [x] 3 · Bauen — alle Zieltests grün (Unit 33, DB 210), Nachkontrolle übergeht abgelehnte Anrufe; offen nur die Journal-Lücke 0068/0069 bis zum Aufsetzen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `silent-failure-hunter`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer` (ohne Vorwissen), zwei Nachrunden; Blocker: keine
- [x] 5 · Verifizieren — `/verify` 2026-12-17: Typen, Lint, Prozess-Spuren, Architektur, Modulgrenzen, Format grün; Unit 19029/19030 (rot nur Journal-Lücke 0068/0069); DB 7716/7716; Sicherheit und Compliance ohne Blocker, Funde behoben; rot bis zum Aufsetzen auf `main`: Journal-Lücke, `check:docs` (+28 Wörter); Abdeckung im Arbeitsordner nicht messbar (braucht Umgebungsdatei), Pflichtbereiche von Hand geprüft — Abweichungen von Sirat akzeptiert am 2026-12-17
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-17 (`pnpm demo:voice-inbound:throwaway`, 24/24); `/handoff`, Doku und Skills nachgezogen

Die Haken oben gelten für den Kern. **Verdrahtung auf dem Stand von `main` (angesagt von Sirat 2026-12-18, „Ja, V3c fertig machen“), eigener Durchlauf:**

- [x] Testen zuerst — rund 230 Tests rot aus fehlender Umsetzung
- [x] Bauen — Zieltests grün, Vorführung auf den echten Schalter und die echte zweite Nummer umgestellt (31/31)
- [x] Prüfen — sechs Prüfer ohne Vorwissen, keine Blocker; behoben: verschluckte Ergebnisse in den Betreiber-Befehlen, doppelte Texte, Sperrfrist der Migrationen
- [x] Verifizieren — `pnpm check:throwaway` 2026-12-18 grün (Unit 19797, DB 8089); Sicherheit und Datenschutz ohne Befund; Abdeckung im Arbeitsordner nicht gemessen
- [ ] Vorführen — Sirat sieht `pnpm demo:voice-inbound:throwaway` mit dem echten Schalter; erst danach `fertig (geprüft)`

## Braucht von Sirat

Entschieden am 2026-12-17: beide Pakete zusammen bauen; bei „KI aus“ und „geschlossen“ stellt der Notfall-Agent durch, umstellbar an einer Stelle (Q15/Q83 bleiben offen); Entscheidung je Anruf als Feld an `voice_calls`; zweite Nummer darf fest im Notfall-Agenten bei Retell liegen (Q121 bleibt für den Anwalt offen).

Auslieferung (Sirat 2026-12-17, „Ja, zusammen mit V3c“): V6 geht erst zusammen mit V3c raus. Merge-Reihenfolge AP-230 S1 → V6 (AP-236) → V3c; ausgeliefert wird erst nach V3c.

Wird „aus/geschlossen“ später auf „ablehnen“ umgestellt, muss der Text am Tablet mit (`apps/web-staff/src/ai-intake/ai-intake-text.ts`, `OwnerAiIntake.tsx`; heute „Anrufe gehen ans Personal“).

Vorgaben ohne Rückfrage: `payment_text` und `order_types_now` vorerst fester Vorgabewert über eine Naht; die `to_number`-Gegenprobe entfällt, bis die Nummern je Restaurant gespeichert sind (K36).

Später, eigenes Ja: echten Notfall-Agenten bei Retell anlegen und an der Nummer hinterlegen (K36).

## Ergebnis

Eingang `call_inbound` mit Quell- und Signaturprüfung, 1-s-Frist, 16-KiB-Grenze; Entscheidung in fester Reihenfolge (`decideInbound`), festgehalten je Anruf in `voice_calls.webhook_decision` (Migration 0071, nicht änderbar); Flut-Bremse 5 je Restaurant im Speicher; Funktionsaufrufe nur vom Bestell-Agenten; Meldungen `server.voice_inbound_failed` und `server.voice_inbound_unusable` (ADR 0060). Verdrahtet 2026-12-18: Im echten Server entscheiden KI-Schalter, Öffnungszeit und zweite Nummer (`apps/api/src/voice-inbound-ports.ts`); eine Ausnahme beim Lesen führt zum Notfall-Agenten. Vorführung des Kerns 24/24, von Sirat bestätigt am 2026-12-17.

Offene Reste:
- **Stummes Tablet noch ohne Schutz:** Der Server kennt kein Lebenszeichen des Tablets; es gilt fest als erreichbar (`voice-inbound-ports.ts`). Fällt es aus, nimmt die KI weiter Bestellungen an, die niemand sieht. Kommt mit [AP-230](AP-230-voice-vor-echten-gaesten.md) S2; Pflicht vor echten Gästen.
- `payment_text` und `order_types_now` sind noch feste Vorgaben.
- Ungeprüft bis zum Testanruf: ob Retell `call_ended` auch beim Auflegen während des Klingelns schickt (sonst bleibt ein Flut-Platz bis 10 min belegt).
- Abgelehnte Anrufe bekommen kein `ended_at`: ein späterer Löschjob muss nach `created_at` filtern (Q75).
- Fremdfund: `semver` über `fastify` (mittel, ReDoS), eigenes Update.

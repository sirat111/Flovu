# AP-236 · Anrufmanager KI V6: KI ein- und ausschalten, nur in der Öffnungszeit

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-17 · **Zuletzt geändert:** 2026-12-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-17
- **Phase:** Vorführen und Sichern
- **Rang:** 2.9959775 — Notwendigkeit: Pflicht vor echten Anrufen (AP-192, „Erster Stand für den Piloten“); V3c liest den Schalter
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-17 · **Fertig am:** 2026-12-17

## Ziel

> Als Inhaber will ich die KI ein- und ausschalten, und außerhalb der Öffnungszeit soll sie nicht bestellen lassen, damit sie nur arbeitet, wenn ich will.

Danach gibt es je Restaurant einen Schalter „KI-Annahme an/aus“, den Inhaber und Annahme umlegen (FA-13), und eine Lesefunktion, die mit hereingereichter Uhr deterministisch sagt, ob die KI jetzt aktiv ist: nur wenn eingeschaltet **und** innerhalb der Öffnungszeit (Q15). V3c bindet diese Funktion vor dem Abheben an.

**Vorführung** (nur bei Code): Mit einem erfundenen Restaurant schaltet Sirat am Annahme-Tablet und im Inhaber-Bereich die KI ein und aus und sieht den Eintrag im Inhaber-Protokoll. Danach zeigt `pnpm demo` die Lesefunktion mit festen Uhrzeiten an einem Tag mit Mittagspause: aktiv, geschlossen, aktiv, nach dem Ausschalten aus.

## Einordnung

- **Berührt:** [FEST] 10 und 18 (Overflow, Fallback klingelt durch), Regel 5 (Prüfung im Code, nicht im LLM), Regel 6 (Mandantentrennung) · [OFFEN] Q15, Q83 (KI außerhalb der Öffnungszeit, Vorbestellung; Variante X oder Y), FA-13, FA-23 (Annahmestopp), ADR 0006
- **Business Brain:** —
- **Schon entschieden:** E5 (`retell-ai/wissen/entscheidungen.md`, Sirat 2026-12-02): Außerhalb der Öffnungszeit geht die KI gar nicht ran, auch nicht für Vorbestellungen. Q15 und Q83 bleiben laut Sirat (V3c-Sitzung, 2026-12-17) offen; V6 baut nur Schalter und Öffnungsregel.
- **Nicht Teil dieses Pakets:** Annahmestopp (FA-23, noch nicht gebaut); Einstellung „wann nimmt die KI ab“ mit Tastencodes (Variante X/Y); Webhook vor dem Abheben, Überlast-Grenze und Notfall-Agent (V3c, AP-240/AP-239); Retell-, Twilio- oder Anbieter-Konten; Tastencodes je Telefonanbieter (FA-13 „wann abnehmen“).

## Abnahmekriterien

- [x] Ohne Einstellung ist die KI aus; die Lesefunktion liefert `switched_off`.
- [x] Ist die KI an und das Restaurant geöffnet, kommt `active`. In der Mittagspause, nach Ladenschluss und an einem Schließtag kommt `closed`. Bei Fenstern über Mitternacht und in der Nacht der Zeitumstellung stimmt das Ergebnis mit fester Uhr.
- [x] Inhaber und Annahme können schalten; Betreiber-Sitzungen und Anfragen ohne Sitzung werden abgewiesen.
- [x] Jede echte Änderung steht als genau ein Ereignis im Inhaber-Protokoll (Bereich KI), ohne Personendaten; gleicher Wert erzeugt kein Ereignis; `order_events` nur angefügt.
- [x] Der Schalter von Restaurant A wirkt nicht auf Restaurant B (Zwei-Tenant-Test in DB und API).
- [x] Der Zustand ist in der Annahme-Ansicht und im Inhaber-Bereich sichtbar, nicht nur per Farbe; ohne Netz zeigt die App einen Fehler statt eines falschen Zustands; axe ohne Befund; Abgleich mit dem Prototyp `inhaber-ki`.
- [x] `pnpm check:throwaway` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Schritte, Datenmodell, Ort der Lesefunktion |
| 2 | `tdd-guide` | Tests zuerst: Regel, Zwei-Tenant, Rechte, Zeitzone |
| 3 | Skills `fluvo-voice`, `fluvo-multi-tenant`, `fluvo-offline-pwa`, `fluvo-design-system`, `fluvo-accessibility` | Bauen |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `react-reviewer`, `a11y-architect` | Prüfen ohne Vorwissen: Migration, RLS, Route, Oberfläche |
| 5 | `doc-updater`, `code-erklaerer`, `architektur-chronist` | Sichern |

## Schritte

1. **Datenfeld und Lesefunktion.** Migration 0068: Tabelle `voice_intake_settings` (`tenant_id` als Schlüssel, `enabled` Standard aus, RLS, Laufzeitrolle ändert nur `enabled`). Fehlt die Zeile, gilt „aus“. Reine Regel `decideAiIntake` und Lesefunktion `readAiIntakeState(tx, now)` in `packages/modules/voice/src/intake-state.ts`, exportiert über `@fluvo/module-voice`; Form `AiIntakeStateSchema` in `packages/schemas`. Ergebnis: `active` | `switched_off` | `closed` (mit `reopens_at`), Öffnung über `checkOpeningState` aus dem Kern.
2. **Befehl `setAiIntake`** im Modul voice: Rollen Inhaber und Annahme, Ereignis `voice_intake.switched` `{ from, to }` ohne Bestellbezug, nur bei echter Änderung, Eintrag im Inhaber-Protokoll (Bereich `ki_stop`).
3. **Routen** `GET`/`PUT /api/ai-intake` hinter der Personal-Anmeldung, Rate-Limit, Zwei-Tenant-Test.
4. **Oberfläche:** Seite „KI“ im Inhaber-Bereich nach Prototyp `inhaber-ki` (nur An/Aus; Modus und Annahmestopp bleiben „noch nicht da“), Status mit Schalter in der Annahme-Ansicht.

Der Annahmestopp spielt in der Regel noch keine Rolle; beim Annahmestopp ist geöffnet, also bleibt das Ergebnis `active`. Später additiv möglich: `intake_stop`, `device_offline` (FA-14), `closed_preorder` (falls E5 kippt).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-17 (mit Standard „aus“ und Notausschalter wie vorgeschlagen)
- [x] 2 · Testen zuerst — Server-Tests (Schema, Regel, Lesefunktion, Befehl, Tabelle/Rechte, Inhaber-Protokoll, Routen) waren rot: fehlende Exporte, Tabelle, Route (22 rein, 49 DB); Oberflächen-Tests folgen mit Schritt 4
- [x] 3 · Bauen — Server und Oberfläche grün (Oberflächen-Tests waren rot: 15 web-staff, dazu unit); e2e `inhaber-ki` 3/3 grün; voller `check:throwaway` noch mit 3 lastbedingten DB-Ausreißern, einzeln grün — Gesamtlauf in Phase 5
- [x] 4 · Prüfen — code-reviewer, database-reviewer, tenant-isolation-guard, security-reviewer, react-reviewer, a11y-architect, dazu zwei Nachprüfungen (ohne Vorwissen); Blocker „Aus wirkt noch nicht“ durch Auslieferung mit V3c gelöst (Sirat), übrige Befunde in drei Runden behoben (Tests zuerst); Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (Unit 18 963, DB 7 705, Exit 0); `pnpm audit --prod`: 1 mittlere Lücke in `semver` über Fastify, schon vorher vorhanden, V6 ändert keine Pakete (Abweichung, Sirat muss akzeptieren)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-17 (App im Browser, `pnpm demo:voice-intake:throwaway`); Doku, Code-Übersicht, Ist-Architektur und Skill nachgezogen

## Braucht von Sirat

- 2026-12-17 erledigt: Planfreigabe und Code-Ansage; Standard „aus“ für alle Restaurants, auch bestehende; Notausschalter = dieser Schalter (Restaurant) plus Widerruf des Agenten (Betreiber, V2b), kein drittes Teil.
- 2026-12-17 erledigt: Der Schalter wirkt erst, wenn V3c ihn vor dem Abheben liest. **V6 wird erst zusammen mit V3c ausgeliefert** (Merge-Reihenfolge: AP-230 S1, V6, V3c; Auslieferung erst nach V3c). An der Bestellfunktion der KI ändert sich nichts, ein laufendes Gespräch endet regulär (FA-13).
- 2026-12-17 erledigt: Vorführung bestätigt.
- Offen: Commit, Push und PR (nur auf Ansage).

**Migrationsnummer:** Vergeben ist 0069 (0068 hat AP-230 S1, wird zuerst gemergt). Bis dahin bleibt die Migration lokal 0068, weil `migration-journal.test.ts` lückenlose Nummern verlangt. Vor dem Merge wird auf `main` aufgesetzt, auf 0069 umnummeriert und `when` neu erzeugt.

## Ergebnis

- Gebaut: Tabelle `voice_intake_settings` (Standard aus), `readAiIntakeState(tx, now)` und `setAiIntake` im Voice-Modul, Route `GET`/`PUT /api/ai-intake` mit eigener Drossel für das Ausschalten, Ereignis `voice_intake.switched` im Inhaber-Protokoll, Inhaber-Seite „KI und Annahmestopp“ (An/Aus), Status-Knopf in der Annahme, Vorführung `pnpm demo:voice-intake`.
- Abnahmekriterien alle geprüft (Tests, `pnpm check:throwaway`, e2e `inhaber-ki` mit axe, Vorführung).
- Funde aus der Prüfung: „Aus“ ging bei gleichzeitigem „An“ verloren (behoben); Ausschalten war an das Pflege-Budget gebunden (eigene Drossel); „Aus“ war ohne geladenen Stand gesperrt (behoben).
- Abweichungen vom Prototyp: nur An/Aus statt Leitungs-Modi mit Tastencode; „Wann nimmt die KI ab?“ und „Annahmestopp“ als „Noch nicht da“; Rahmen der Wahl in Schriftfarbe statt Blau; Anordnung der Felder, Untertitel oben und Symbol bei „Aus“ weichen ab, bis Modi und Annahmestopp kommen.
- Offen: Schalter wirkt erst mit V3c (AP-240/AP-239); `pnpm audit --prod` meldet eine schon vorhandene mittlere Lücke in `semver` (über Fastify); Browser-Fenster der Claude-App registriert keinen Service Worker („Aktualisierung klemmt“, nicht V6); Vorleser-Durchgang am Tablet nicht gemacht.

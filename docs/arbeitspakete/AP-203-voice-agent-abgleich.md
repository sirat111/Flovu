# AP-203 · Anrufmanager KI V3b: Retell-Einrichtung abgleichen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-04 · **Zuletzt geändert:** 2026-12-04
- **Herkunft:** Teil 2 von V3 (Sirat 2026-12-04: „V3 in zwei Teile“), Zuschnitt Jarvis
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Ansage für V3 von Sirat am 2026-12-04; Planfreigabe steht aus
- **Phase:** —
- **Rang:** 2.9955 — Notwendigkeit: bringt die Einrichtung aus V3a zu Retell und hält sie bei Kartenänderungen aktuell
- **Epic:** [AP-192](AP-192-anrufmanager-ki.md)
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass eine Änderung an meiner Speisekarte ohne mein Zutun bei der Telefon-KI ankommt, damit sie keine gestrichenen Artikel anbietet.

Danach gleicht fluvo die Einrichtung aus [AP-202](AP-202-voice-agent-aus-speisekarte.md) mit Retell ab: Flow und Bestell-Agent anlegen bzw. ändern, als Entwurf, veröffentlichen nur nach Regel, Stand je Restaurant gespeichert, nach Kartenänderungen gebündelt neu abgeglichen.

**Vorführung:** folgt aus Phase 1.

## Einordnung

- **Berührt:** Regel 6 (neue Tabelle für den Abgleich-Stand mit RLS), Regel 9, Regel 10 · ADR 0068 · ADR 0056 (Ereignisweg zu Modulen, Takt im Prozess) · [OFFEN] Q5, E9
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Notfall-Agent und Webhook vor dem Abheben (eigene Scheibe), Telefonnummer, Veröffentlichen ohne Sirats Ja

## Abnahmekriterien

Folgen aus Phase 1.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `voice-integrator` | Schritte, Retell-Verwaltung |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `silent-failure-hunter` | Prüfen ohne Vorwissen |

## Schritte

Vorschlag aus der Planung von V3 (2026-12-04): eigener Port `VoiceAgentAdmin` über `fetch` mit eigenem Retell-Schlüssel (Schreibrecht nur für Agent und Flow); neue Tabelle für den Abgleich-Stand (Retell-IDs, veröffentlichte Version, Vorlagen-Version, Soll- und Ist-Fingerabdruck, Fehlerzustand) mit RLS; `syncVoiceAgent` (lesen, Retell außerhalb der Transaktion, Gegenprobe, schreiben); Betreiber-Befehle `voice:sync-agent` und `voice:publish-agent`; das Modul `voice` hört auf die vorhandenen Kartenereignisse und markiert nur, ein Takt gleicht gebündelt ab; `ModuleContext` bekommt Timer; optional ein echter Entwurf im Retell-Test-Workspace nur nach Sirats Ja.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Planfreigabe nach AP-202; später der zweite Retell-Schlüssel und das Ja für jeden echten Aufruf bei Retell

## Ergebnis

—

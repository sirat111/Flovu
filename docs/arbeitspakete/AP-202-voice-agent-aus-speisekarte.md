# AP-202 · Anrufmanager KI V3a: Vorlage und Namensliste aus der Speisekarte

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-04 · **Zuletzt geändert:** 2026-12-04
- **Herkunft:** Auftrag Sirat (2026-12-04: „lass uns mit V3 weitermachen“), Zuschnitt Jarvis; entspricht Phase 9 des Retell-Studios
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-04 („lass uns mit V3 weitermachen“); Plan (Teil 1) freigegeben am 2026-12-04
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 2.9954 — Notwendigkeit: Ohne Agent je Restaurant nimmt die KI keinen Anruf an; Doppelpflege der Karte wäre eine zweite Wahrheit (Regel 9)
- **Epic:** [AP-192](AP-192-anrufmanager-ki.md)
- **In Arbeit seit:** 2026-12-04 · **Fertig am:** 2026-12-04

## Ziel

> Als Inhaber will ich, dass die KI meine aktuelle Speisekarte kennt, ohne dass ich sie zweimal pflege, damit sie keine gestrichenen Artikel anbietet.

V3 ist in zwei Teile geschnitten (Sirat, 2026-12-04). **Dieser Teil (V3a)** baut alles, was ohne Kontakt zu Retell geht: Aus einer versionierten Vorlage im Retell-Adapter und den Namen der Speisekarte entsteht je Restaurant die vollständige Retell-Einrichtung (Gesprächsablauf, Agent-Einstellungen) als Daten, geprüft gegen die Leitplanken des Studios. Dazu ein Messbefehl für Q5. **Teil 2 (V3b, [AP-203](AP-203-voice-agent-abgleich.md))** bringt diese Einrichtung zu Retell und gleicht sie nach Kartenänderungen neu ab.

**Vorführung:** Für ein Demo-Restaurant zeigt `pnpm demo:voice-agent:throwaway` die erzeugte Einrichtung (Knoten, KI-Ansage wörtlich, Speicherstufe, Hörhilfe-Wörter) mit allen Prüfhaken; nach Umbenennen und Archivieren eines Gerichts ändern sich Hörhilfe-Wörter und Fingerabdruck, „gerade nicht verfügbar“ ändert nichts; Restaurant B bleibt unberührt.

## Einordnung

- **Berührt:** Regel 9 (eine Speisekarte, Retell nur Cache), Regel 10 (Retell hinter `VoiceProvider`), Regel 8 (keine Personendaten an Retell außer was der Anruf braucht) · Studio-Entscheidungen E1, E2, E3 (entschieden 2026-12-04, ADR 0068), E8, E9 (entschieden 2026-12-04 als Studio-E30: Stimme `cartesia-Lina`, gpt-4.1 `cascading`, Höchstdauer 10 min; die Vorlage setzt genau das), E25 · [OFFEN] Q5 (große Karten) · Briefing §5.4 („Speisekarte kompakt im Prompt“) wird per ADR 0068 angepasst (Sirats Ja 2026-12-04)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** jeder Aufruf bei Retell, Tabelle für den Abgleich-Stand, automatischer Neu-Abgleich (alles V3b, AP-203); Notfall-Agent und Webhook vor dem Abheben (eigene Scheibe, Sirat 2026-12-04); Telefonnummer; `create_order`/Übergabe (V4/V5); Stimme und Sprachmodell endgültig (Studio Phase 7); Straßennamen als Hörhilfe

## Abnahmekriterien

- [x] ADR 0068 (Vorlage im Repo, Agent je Restaurant, Karte per Funktion, nur Namen als Hörhilfe) angelegt; Briefing §5.4 und Skill `fluvo-voice` nachgezogen
- [x] Namensliste aus der Speisekarte: nur Namen von Gerichten, Größen, Wahlen, Extras und Kombis; keine Preise, keine Verfügbarkeit, keine Beschreibungen oder Allergene; deterministisch mit Fingerabdruck; Zwei-Tenant-Test
- [x] `pnpm voice:measure-menu --dir` misst eine Karte im Import-Format (CSV-Kundenordner) ohne Datenbank und Netz und gibt nur Zahlen aus (Q5)
- [x] Die Vorlage erzeugt je Restaurant die Retell-Einrichtung als Daten; die Prüfliste erkennt jede Leitplanke einzeln, die erzeugte Einrichtung besteht sie
- [x] Keine Personendaten in der erzeugten Einrichtung und in Logs
- [x] `pnpm check` grün (als `pnpm check:throwaway`)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, `voice-integrator` + Skills `fluvo-voice`, `retell-studio` | Schritte, ADR-Bedarf, Retell-API |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
| 4 | `code-erklaerer`, `doc-updater` | Sichern |

## Schritte

Plan von `planner`, `architect` und `voice-integrator` (2026-12-04), Teil 1:

0. **ADR 0068** (`architect`): E1, E2, E3; Vorlage als versionierter TypeScript-Code im Adapter (`providers/retell/template/`), das Repo ist nach dem Tor von Studio-Phase 9 die einzige Quelle; nur Namen als Hörhilfe (höchstens 100 je Liste, Retell-Grenze); Abgleich über die vorhandenen Kartenereignisse der Outbox (Bau in V3b); Notfall-Agent als eigene Scheibe.
1. **Namensliste:** lesende Kern-Abfrage ohne Preise; daraus im Modul `voice` eine neutrale `AgentSpec` (Schema in `schemas`) mit Fingerabdruck.
2. **Q5 messen:** `pnpm voice:measure-menu --dir <Kundenordner>` (Import-Format sind die vier CSV-Dateien nach ADR 0057), nur Zahlen; Sirat lässt ihn lokal mit der Pilot-Karte laufen, die Zahlen kommen ohne Pilot-Namen ins AP.
3. **Vorlage und Prüfliste:** Ablauf Variante A aus den Studio-Entwürfen (Vorlagen-Version 1, Texte als Konstanten); die Prüfliste testet je Leitplanke (KI-Ansage wörtlich, Speicherstufe, nur die Webhook-Ereignisse nach R12, Funktions-URLs und Fristen, keine Testnamen, jede Variable mit Standardwert, keine Preise).
4. **Vorführung** mit Fake-Daten.

**Nur mit Retell zu klären (Studio-Test, bevor V3b etwas Echtes anlegt):** (1) Legt Retell das Antwortfeld `ok` als „true“/„false“ ab, und greift der Vergleich in der Kante? (2) Nimmt Retell einen Endknoten als globalen Knoten an, und springt er ihn an? (3) Schweigt die KI nach `hand_to_human` in Aufnahme und Lieferung (hängt am Prompt), oder sagt sie den Server-Satz „Ich verbinde Sie“? (4) Wechselt sie nach einem Werkzeug-Ergebnis sofort ins Ende, oder erst nach dem nächsten Satz des Gastes? (5) Merkt sich das Modell die Kennungen aus `check_menu_item` und setzt sie in `quote_order` richtig ein? (6) Läuft `invalid_arguments` ohne Grenze im Kreis? (7) Gibt es die Stimme `cartesia-Lina` im Produktions-Workspace?

Annahmen: Stimme `cartesia-Lina` und Modell gpt-4.1 nach E9/E30; Speicherung `basic_attributes_only`; Funktionsfrist nach R8; kein Retell-SDK. Tests prüfen Regeln, nicht Wortlaute (Ausnahme: KI-Ansage).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-04 (Teil 1)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 142, alle an „not implemented“
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `voice-integrator` (Retell-Konformität), mit Nachprüfung; Blocker: keine mehr offen. Gefunden und behoben: ein gebrochenes Versprechen („Ich verbinde Sie“, dann Auflegen) und veraltete Antwortwerte im Ablauf
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (13 545 Einheits-, 5 115 DB-Tests)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-04 (`pnpm demo:voice-agent:throwaway`); Code-Übersicht, AP-192 und Skill `fluvo-voice` nachgezogen

## Braucht von Sirat

- `pnpm voice:measure-menu --dir` lokal mit dem Kunden-Ordner der Pilot-Karte laufen lassen und die Zahlen schicken (Q5); sie bestimmen die Kürzungsregel in V3b. Entschieden am 2026-12-04: E2 und E3 wie empfohlen mit ADR und Anpassung von Briefing §5.4; V3 in zwei Teile; Notfall-Agent als eigene Scheibe.

## Ergebnis

- **ADR 0068 und Briefing §5.4:** Die Speisekarte kommt per Funktion vom Server, zu Retell gehen nur Namen als Hörhilfe.
- **Namensliste** `readMenuNames` im Kern, nur unter dem eigenen Tenant. `AgentSpec` mit Fingerabdruck, der sich bei Verfügbarkeit nicht ändert.
- **Vorlage v1** im Retell-Adapter: Variante A mit 9 Knoten, Aufnahme bis zur Summe, ehrlicher Endsatz statt Anlegen oder Durchstellen. Prüfliste mit 27 Regeln; Grenzwerte und feste Texte stehen in `schemas`. Messbefehl `pnpm voice:measure-menu --dir`.
- **Offen:**
  - Q5-Zahlen der Pilot-Karte.
  - Die sieben Punkte für den Studio-Test (Abschnitt „Schritte“).
  - Kürzungsregel über 100 Namen (heute: die ersten 100 in fester Reihenfolge).
  - E9 ist entschieden (E30): Stimme, Modell und Höchstdauer der Vorlage entsprechen der Entscheidung; ob die Stimme im Produktions-Workspace existiert, prüft V3b.
  - Fristen für `create_order` gegenüber der Server-Frist, in V4 (K12).
- **Retrospektive:** Gut lief der Schnitt in einen Teil ohne Retell; die Prüfer konnten sich ganz auf das konzentrieren, was der Gast hört. Gebremst hat, dass meine Vorgabe für den Endsatz („man ruft Sie zurück“) selbst ein falsches Versprechen war; der Bau-Agent hat das zu Recht nicht übernommen. Ändern: Feste Sätze der KI immer gegen das prüfen, was der Ablauf tatsächlich tut.

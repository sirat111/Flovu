# AP-165 · Schritte nach einem Rückspielen: Lücke festhalten, Nummern springen

- **Status:** verworfen
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-12-08
- **Herkunft:** Vorschlag Jarvis (aus ADR 0062, Abschnitt A und D7)
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.93965 — Notwendigkeit: Pflicht vor dem Start beim Piloten; nach einem Rückspielen fehlen sonst Bestellungen ohne Spur, und Nummern könnten doppelt vergeben werden
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass nach dem Rückspielen einer Sicherung die Lücke bis zum Ausfall festgehalten wird und neue Bestellnummern über allen möglicherweise schon gedruckten liegen, damit nichts doppelt vergeben wird und die fehlenden Belege nachvollziehbar bleiben.

Ein Betreiber-Befehl läuft nach einem Rückspielen und vor dem Start von fluvo: Er fügt ein System-Ereignis mit der Lücke an (nichts wird geändert oder gelöscht), lässt die Bestellnummern springen und schreibt ein Vorfall-Protokoll außerhalb der Datenbank.

**Vorführung:** Sirat spielt in einer Übungs-Datenbank eine ältere Sicherung zurück, startet den Befehl und sieht danach das Ereignis mit der Lücke und eine neue Bestellung mit höherer Nummer.

## Einordnung

- **Berührt:** [FEST] Regel 7 (Ereignis-Protokoll nur anfügen), Regel 6 (Ereignis je Restaurant mit `tenant_id`) · [OFFEN] Q69 (Nummernsprung), Q87 (Nacherfassung der Lücke, Steuerberaterin) · [ADR 0062](../decisions/0062-sicherung-zugang-ort-zeitplan.md) D7, [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md) Frage 8
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Rückspielen selbst und Ernstfall-Übung ([AP-157](AP-157-sicherung-automatisch.md)); Löschregister anwenden ([AP-088](AP-088-loeschweg-betroffenenrechte.md))

## Abnahmekriterien

- [ ] `architect` hat D7 entschieden: wo das Ereignis liegt, wer es schreibt (nicht der Sicherungs-Container), wie es zu Q69 und Q87 passt
- [ ] Ein Betreiber-Befehl fügt je Restaurant ein System-Ereignis „Lücke von … bis …“ an, über `withTenant` mit `fluvo_app`
- [ ] Die nächste Bestellnummer liegt über dem höchsten Wert, der vor dem Ausfall gedruckt worden sein kann (Q69)
- [ ] Ein Vorfall-Protokoll außerhalb der Datenbank hält Zeitpunkt, Sicherung und Lücke fest, ohne Personendaten
- [ ] Der Befehl ist wiederholbar und läuft nicht doppelt für denselben Vorfall

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | D7 entscheiden, ADR |
| 2 | `planner` | Plan |
| 3 | `tdd-guide` | Tests zuerst (Ereignis-Log, Nummern) |
| 4 | `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` | Prüfen |

## Schritte

Noch nicht geplant.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage; Antwort der Steuerberaterin zur Nacherfassung (Q87); Entscheidung zu Q69.
- Zurückgestellt (Sirat 2026-11-21): Der Pilot startet ohne dieses Paket, abweichend von ADR 0062. Risiko: Nach einem Rückspielen fehlen Bestellungen ohne Spur, und Bestellnummern können doppelt vergeben werden. Bis dahin gilt: nach einem Rückspielen fluvo nicht starten, sondern erst klären ([betrieb-live-tag.md](../betrieb-live-tag.md), Abschnitt 10).

## Ergebnis

Verworfen von Sirat am 2026-12-08 („nicht nötig“), abweichend von ADR 0062 D7. Es bleibt die Regel aus [betrieb-live-tag.md](../betrieb-live-tag.md), Abschnitt 10: nach einem Rückspielen flovu nicht starten, sondern erst klären. Q69 und Q87 bleiben offen.

# AP-299 · Telefon-KI sagt „heute“ und „morgen“ zur nächsten Öffnung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Vorführen und Sichern
- **Rang:** 2.995974 — Nutzen: Der Satz klingt am selben Tag falsch („wieder am Dienstag“, obwohl Dienstag ist)
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** 2026-12-29

## Ziel

> Als Anrufer will ich „heute um 17:00 Uhr“ oder „morgen um 11:00 Uhr“ hören, damit ich sofort weiß, wann ich wieder anrufen kann.

Ab übermorgen bleibt der Wochentag wie bisher („am Dienstag um 17:00 Uhr“).

**Vorführung:** Die Sätze stehen in den Tests; im Gespräch hörbar erst nach dem Ausliefern („Braucht von Sirat“).

## Einordnung

- **Berührt:** Regel 5 (der Satz kommt vom Server, nicht vom Sprachmodell) · [OFFEN] Q15, Q83 (unverändert)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Vorlage bei Retell, Texte in der App, ob die KI außerhalb der Öffnungszeit abnimmt

## Abnahmekriterien

- [x] Öffnet das Restaurant am selben Kalendertag wieder, sagt die KI „heute um …“, am nächsten „morgen um …“, danach „am <Wochentag> um …“
- [x] Es zählt der Kalendertag des Restaurants, auch kurz nach Mitternacht und bei der Zeitumstellung
- [x] Beide Funktionen, die die nächste Öffnung nennen (`quote_order`, `get_opening_state`), sprechen denselben Satz

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, `fluvo-voice` | Tests und Umsetzung |
| 2 | `code-reviewer`, `voice-integrator`, `security-reviewer`, `compliance-guard`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Wortlaut und Grenze (ab übermorgen Wochentag), Sirat hat freigegeben am 2026-12-26
- [x] 2 · Testen zuerst — 15 neue Fälle waren rot: Es kam noch der Wochentag
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch die fünf Prüfer aus „Team“ (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (1.072 Testdateien ohne, 698 mit Datenbank); `pnpm audit --prod` ohne Fund; Abdeckung nicht gemessen
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 ohne Vorführung abgeschlossen; nicht geprüft: echtes Gespräch bei Retell, die Testanrufe laufen gesammelt in AP-192 (V7)

## Braucht von Sirat

- **Ausliefern:** neue Server-Fassung. Eine neue Vorlage braucht der Satz nicht; die Reihenfolge beim Ausliefern steht in [AP-284](AP-284-telefon-ki-gespraech-ohne-verluste.md).

## Ergebnis

Der Satz für „geschlossen“ steht nur noch einmal im Code (`packages/modules/voice/src/speech/opening.ts`), den Tag nennt `dayAndTime` in `format.ts`.

**Wann ihn jemand hört:** nur über `quote_order` (`get_opening_state` ist nicht in der Vorlage) und nur, wenn das Restaurant während des Gesprächs schließt. Ist beim Klingeln schon zu, nimmt nicht die Bestell-KI ab, sondern der Notfall-Agent; er stellt durch und nennt keine Öffnungszeit (ADR 0067, Q15).

**Reste:**

- Wird der Tag in der Mittagspause abgeschlossen, während jemand bestellt, nennt `quote_order` noch die Öffnung am Abend: Anders als `get_opening_state` kennt es den Tagesabschluss nicht. War vorher so und ist sehr selten.
- Öffnet das Restaurant erst in einer Woche oder später (Urlaub), nennt der Satz weiter nur den Wochentag, ohne Datum. Das war vorher so und ist hier bewusst nicht geändert.

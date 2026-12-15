# AP-232 · Anrufmanager KI: Gespräch ohne Umwege

- **Status:** in Arbeit
- **Angelegt:** 2026-12-15 · **Zuletzt geändert:** 2026-12-15
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-15 („Jetzt gleich“)
- **Phase:** Vorführen
- **Rang:** 2.995975 — Nutzen: kürzere Telefonbestellung; Befunde aus dem ersten echten Gespräch (AP-210, W1)
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-15 · **Fertig am:** —

## Ziel

> Als Anrufer will ich jede Angabe nur einmal machen, damit meine Bestellung schnell fertig ist.

Das erste Testgespräch dauerte länger als nötig: Größe doppelt erfragt, Angebot dreimal berechnet, dreimal derselbe Wartesatz.

**Vorführung** (nur bei Code): Sirat führt dasselbe Gespräch noch einmal und sieht den geordneten Ablauf im Dashboard.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Preise nur vom Server) eingehalten · [STACK] Retell hinter `VoiceProvider` · [OFFEN] nichts
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Sprachmodell und Stimme (E9), Hintergrundgeräusch, Wartesatz beim Anlegen (bleibt: dort kann eine Wiederholung dauern)

## Abnahmekriterien

- [x] „zweiunddreißig Zentimeter“, „32cm“ und „null Komma drei drei Liter“ treffen die Größe der Karte; Mehrdeutiges fragt weiter nach
- [x] Die KI fragt den Namen vor dem ersten Angebot; der Server fragt weiter, wenn er fehlt
- [x] Nach einer Änderung und nach der Adressprüfung endet die KI mit einer Frage, damit es nicht still bleibt
- [x] Kein Wartesatz beim Angebot
- [x] Ungültige Argumente beim Angebot: einmal still neu, danach bittet die KI den Gast, die Bestellung zu wiederholen; nie im Kreis ohne sein Wort
- [x] Das Protokoll nennt das ungültige Feld, nie den Wert
- [x] Jeder Baustein hat einen festen Platz, keiner verdeckt einen anderen
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-voice`, TDD-Ablauf | Tests zuerst, dann Bau |
| 2 | `code-reviewer`, `voice-integrator`, `compliance-guard` | Prüfung ohne Vorwissen; Protokollzeile ohne Personendaten |

## Schritte

1. Kern: gesprochene Größen (`spoken-size.ts`).
2. Modul und Route: ungültige Felder in der Meldung.
3. Vorlage Version 5: Name, Wartesatz, stille Wiederholung, Positionen.

## Arbeitszyklus

- [x] 1 · Planen — Verbesserungsliste aus W1 gezeigt, **Sirat hat freigegeben** am 2026-12-15
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 79 gescheitert, weil Größen-Vergleich, stille Berichtigung, Namensfrage und Plätze fehlten
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `voice-integrator`, `compliance-guard` (ohne Vorwissen), Blocker: keine; Befunde eingearbeitet, nachgeprüft
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-15, `pnpm audit --prod` ohne Fund
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …

## Braucht von Sirat

- Ausliefern, veröffentlichen und ein zweites Testgespräch, je mit eigenem Ja.

## Ergebnis

Gebaut und geprüft, noch nicht ausgeliefert. Erst ein echtes Gespräch zeigt: ob die KI nach einer Fehlerantwort ihren Aufruf wirklich berichtigt, wie lang die Stille beim Angebot ohne Wartesatz ist und ob der Name nur einmal erfragt wird.

Welches Feld in W1 ungültig war, bleibt offen; ab jetzt nennt es das Protokoll.

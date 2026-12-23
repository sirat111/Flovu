# AP-253 · Anrufmanager KI: besser hören

- **Status:** in Arbeit
- **Angelegt:** 2026-12-23 · **Zuletzt geändert:** 2026-12-23
- **Herkunft:** Testgespräche von Sirat (2026-12-23) mit der Fassung aus AP-249
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Sichern
- **Rang:** 2.995965 — Notwendigkeit: Die Spracherkennung schneidet Sätze ab und kennt bei einer großen Karte viele Gerichte nicht; Pflicht vor den weiteren Testgesprächen
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** —

## Ziel

> Als Anrufer will ich in Ruhe und mit Pausen sprechen, damit die KI meinen ganzen Satz hört und auch schwierige Gerichtsnamen erkennt.

Retell schließt einen Satz heute schon nach einer Zehntelsekunde Pause ab. Die Liste der Wörter, auf die die Spracherkennung besonders achtet, enthält nur die ersten 100 Namen nach dem Alphabet. Ein verhörtes „Pizza“ („Pisek Tuno“) führt zu „nicht gefunden“, auch wenn der Name dahinter stimmt.

**Vorführung:** `pnpm demo:voice` mit einer erfundenen Karte; danach ein echtes Testgespräch mit dem Test-Restaurant.

## Einordnung

- **Berührt:** [STACK] ADR 0068, Nachtrag 2026-12-17 (Spracherkennung blieb beim Standard; Sirat hat am 2026-12-23 die längere Pause beim selben Anbieter freigegeben) · [FEST] Regeln 5, 9, 10 · [OFFEN] Q5 (Hörhilfe bei großen Karten)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** anderer Anbieter für die Spracherkennung (Soniox, „Genauigkeit“), Rauschfilter, Orte und Straßen als Hörhilfe, Zutaten im Prompt

## Abnahmekriterien

- [x] Wo der Gast bestellt oder seine Adresse nennt, wartet die Spracherkennung länger, bevor sie einen Satz abschließt; Anbieter und Modell bleiben dieselben wie heute; Ja/Nein-Fragen bleiben schnell
- [x] Die Prüfliste erlaubt nur genau diese Einstellung an genau diesen Stellen; ein anderer Anbieter macht sie rot
- [x] Hörhilfe: Passen nicht alle Namen hinein, stehen die schwierigen Wörter der ganzen Karte darin, dazu Sorten wie „Pizza“; dieselbe Karte ergibt immer dieselben Wörter
- [x] Verhörte Sorte („Pisek Tuno“, „Pisek Tonno“): Rückfrage „Meinen Sie …?“, nie still übernommen
- [x] Größen „in klein“, „in kleiner“, „als große“; auch wenn die KI sie im Namen mitschickt („Pizza Tonno in klein“)
- [x] Sätze: kein „Standard“ in der Zusammenfassung, „kostenlos“ statt 0,00 €, ohne Postleitzahl direkt die Frage danach
- [x] Gegenrechnung mit einer echten Karte außerhalb des Repos, auch mit verhörter Sorte: kein falsches Gericht still übernommen
- [x] Zwei-Tenant-Test und `pnpm check` grün
- [ ] Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, `fluvo-voice`, `fluvo-core-domain` | Tests zuerst und Umsetzung |
| 2 | `code-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

1. Suche: verhörte Sorte und Größe im Namen (`spoken-item.ts`, `spoken-size.ts`, `check-menu-item.ts`).
2. Sätze (`speech/`).
3. Hörhilfe: Kategorien in die `AgentSpec`, Auswahl der Wörter.
4. Vorlage 11: Pause der Spracherkennung, Prüfliste, Nachtrag ADR 0068.
5. Gegenrechnung, Vorführung, Prüfung.

## Arbeitszyklus

- [x] 1 · Planen — Plan im Gespräch vorgestellt, **Sirat hat freigegeben** am 2026-12-23, einschließlich der längeren Pause beim bisherigen Anbieter
- [x] 2 · Testen zuerst — Tests für Suche, Größe, Sätze, Hörhilfe, Vorlage und Prüfliste geschrieben, waren rot
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine; berechtigte Hinweise behoben
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün, `pnpm audit --prod` ohne Fund, Vorführungen `demo:voice` und `demo:voice-agent` grün, geänderte Dateien durch Tests abgedeckt
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Nach der Auslieferung: ein Testgespräch, auch mit bewussten Pausen mitten im Satz.

## Ergebnis

Gebaut: Vorlage 11 mit längerer Pause der Spracherkennung beim bisherigen Anbieter, Hörhilfe aus den schwierigen Wörtern der ganzen Karte samt Kategorien, Rückfrage bei verhörter Sorte, Größe im Namen, geglättete Sätze. Entscheidung: [ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md), Nachtrag „Version 11“.

- Gegenrechnung an einer echten Karte außerhalb des Repos: Mit verhörter Sorte fragt der Server fast immer nach dem richtigen Gericht; kein falsches Gericht wurde still übernommen.
- Mit behoben: Der tägliche Abgleich meldet jetzt auch eine bei Retell von Hand umgestellte Spracherkennung.

**Nicht geprüft (erst nach der Auslieferung möglich):** ob Retell die Einstellung an den einzelnen Gesprächsschritten unverändert zurückgibt, wie sich die Pause im echten Gespräch anhört, ob die neue Hörhilfe hilft.

**Bekannte Grenze:** Ein Wort, das zufällig wie eine Sorte klingt („Pide“ und „Pizza“), führt zu einer Rückfrage, die die Sorte nennt.

**Offen:** [Q122](../open-questions.md) (Anbieter der Spracherkennung im Vertrag mit Retell, Anwalt).

# AP-233 · Anrufmanager KI: kurzer Einstieg und kurze Größenfrage

- **Status:** in Arbeit
- **Angelegt:** 2026-12-16 · **Zuletzt geändert:** 2026-12-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-16 („Ja, so bauen“)
- **Phase:** Verifizieren
- **Rang:** 2.995976 — Nutzen: kürzere Telefonbestellung; Befunde aus dem zweiten Testgespräch (AP-232)
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-16 · **Fertig am:** —

## Ziel

> Als Anrufer will ich ohne lange Ansagen bestellen und ausreden dürfen, damit das Gespräch so kurz ist wie mit einem Menschen am Telefon.

Im zweiten Testgespräch vergingen 44 Sekunden bis zur ersten Prüfung eines Gerichts: lange Begrüßung, zwei Fragen auf einmal, Größen aufgezählt. Danach ist die Begrüßung kürzer, die KI stellt am Anfang nur eine Frage, und die Größenfrage nennt die Größen erst bei Bedarf.

**Vorführung** (nur bei Code): Sirat führt im Retell-Dashboard eine Abholung mit einer Pizza und sagt als Größe „die große“.

## Einordnung

- **Berührt:** [FEST 14] KI-Hinweis im ersten Satz bleibt (AI Act Art. 50), nur der Wortlaut wird kürzer · [FEST] Regel 5 (Größe ordnet der Server zu, nie die KI) · [STACK] Retell hinter `VoiceProvider`, ADR 0068 (neue Vorlagen-Version) · [OFFEN] nichts
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Sprachmodell und Stimme (E9), Umweg nach einer Namenskorrektur, Durchstellen, Wartesatz beim Anlegen

## Abnahmekriterien

- [ ] Die Begrüßung ist kürzer und nennt „KI“ weiter in den ersten Wörtern; sie bleibt ein fester, nicht unterbrechbarer Satz, der Datenschutz-Kurzhinweis passt weiter hinein
- [ ] Hat der Gast noch kein Gericht genannt, fragt die KI nur „Was möchten Sie bestellen?“
- [ ] Abholen oder Liefern fragt die KI erst nach „Darf es sonst noch etwas sein?“; nennt der Gast es früher, übernimmt sie es ohne Nachfrage
- [ ] Die Größenfrage nennt zuerst nur das Gericht („Pizza Funghi, welche Größe?“); passt die Antwort nicht oder fragt der Gast, nennt die KI die Größen
- [ ] „klein“ und „groß“ treffen bei zwei oder drei Größen mit vergleichbarem Maß die kleinste und die größte, „mittel“ bei genau drei die mittlere; trägt ein Größenname selbst das Wort, gilt der Name; bei „zu groß“, „die große?“ oder sonst unklarer Angabe gibt es keinen Treffer
- [ ] Solange Abholen oder Liefern offen ist, nennt die KI nach einem Gericht keinen Preis (Sirat 2026-12-16)
- [ ] Die Wartezeit bleibt ohne feste Pause (Sirat 2026-12-16); das Testgespräch zeigt, ob die KI ins Wort fällt
- [ ] Neue Vorlagen-Version; Prüfliste und `pnpm check:throwaway` grün
- [ ] Sirat hat das Testgespräch geführt und bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, Skill `fluvo-voice` | Schritte von PR-Größe |
| 2 | `tdd-guide`, `voice-integrator` | Tests zuerst, dann Bau |
| 3 | `code-reviewer`, `voice-integrator`, `compliance-guard` | Prüfung ohne Vorwissen; KI-Hinweis im ersten Satz |

## Schritte

1. **Kern:** „klein/mittel/groß“ als reine Funktion in `packages/core/src/spoken-size.ts`, letzter Schritt in `pickVariant`. Feste Wortliste, nur ganze Wörter. Trägt ein Größenname selbst ein Stufenwort, gilt der Name. Sonst nach Maß sortiert: gleiche Einheit, paarweise verschieden, höchstens drei Größen.
2. **Modul voice:** Beim ersten Aufruf ohne Größe fragt der Server „Pizza Funghi, welche Größe?“; passt die genannte Größe nicht oder fragt die KI zum selben Gericht nach, nennt er die Größen. Ohne Bestellart im Aufruf nennt er keinen Betrag („…, notiert.“). Beides entscheidet der Code (`handle-check-call.ts`, `speech/menu-item.ts`), nicht das Sprachmodell.
3. **Vorlage Version 6**, in einem Stück: neue Begrüßung, eine Frage am Einstieg, Bestellart nach „sonst noch etwas?“, Antwort auf die Größenfrage geht als Worte des Gastes an den Server (sonst wählte das Sprachmodell die Größe, Regel 5). Dazu Skill `fluvo-voice`, Nachtrag ADR 0068, Studio-Texte.
4. **Vorführung:** ausliefern, abgleichen, veröffentlichen, Testgespräch.

Schritt 1 und 2 müssen ausgeliefert sein, bevor Version 6 veröffentlicht wird. Keine Migration, keine neue Abfrage.

**Wartezeit, entschieden von Sirat am 2026-12-16:** nicht setzen. Laut Retell-Doku (Stand 2026-12-02) ist `responsiveness` eine feste Pause vor jeder Antwort: 0,9 heißt 1 Sekunde, jedes weitere Zehntel 0,5 Sekunden mehr. Retell wartet ohnehin länger, wenn der Gast mitten im Satz ist.

**Auflage des Compliance-Wächters:** „KI“ ist das erste Wort. Vor echten Anrufen muss ein Testanruf über eine echte Leitung zeigen, dass der Anfang nicht abgeschnitten wird (gehört zu AP-230); sonst Startverzögerung setzen. Die Fassung mit dem Restaurantnamen zuerst ist abgelehnt.

## Arbeitszyklus

- [x] 1 · Planen — Vorschlag gezeigt, **Sirat hat freigegeben** am 2026-12-16; Schritte vom `planner`, Begrüßung vom `compliance-guard` gegengelesen
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Größenwort fehlte im Kern (44 Fälle, 2 an der Datenbank), langer statt kurzer Größensatz (2), Vorlage (15: Begrüßung, Reihenfolge, Größe als Worte, Wartezeit, Version)
- [x] 3 · Bauen — Tests grün (Kern 1079, Telefon-KI 1168, Schemas 3039), keine Hook-Blockade offen
- [x] 4 · Prüfen — drei Runden ohne Vorwissen: `code-reviewer`, `voice-integrator`, `compliance-guard`; Befunde behoben (u. a. Wartezeit verworfen, falsche Treffer bei „zu groß“ und bei Größennamen mit zwei Größenwörtern, Schleife bei der Rückfrage); Blocker: keine
- [ ] 5 · Verifizieren — Typen, Lint, Modulgrenzen, Format, Doku-Größe und alle Tests ohne Datenbank grün; Datenbank-Tests in drei vollen Läufen je mit wechselnden Ausfällen (Verbindung abgewiesen, Zeitüberschreitung, ein Zufallstreffer in einem alten Test), keiner in geänderten Dateien, keiner wiederholt; sauberer Lauf steht aus (CI); `security-reviewer` ohne Blocker; `pnpm audit --prod`: eine mittlere Lücke in `semver` unter Fastify, nicht aus diesem Paket; Abdeckungs-Lauf nicht gefahren
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Ausliefern, veröffentlichen und das Testgespräch, je mit eigenem Ja.
- An den Anwalt: Reicht die Kurzform der Begrüßung als KI-Hinweis? (Q71)

## Ergebnis

—

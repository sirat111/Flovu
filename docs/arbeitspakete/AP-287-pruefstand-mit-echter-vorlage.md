# AP-287 · Prüfstand mit der echten Telefon-Vorlage

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, freigegeben 2026-12-23)
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (ganzes Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.995965 — Risiko: Der Prüfstand prüfte einen anderen Ablauf als den, der mit Gästen spricht; ohne belastbare Zahl gibt es keine ehrliche Freigabe
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-29

## Ziel

> Als Sirat will ich eine Zahl, an der ich sehe, ob die Telefon-KI für echte Gäste reif ist, damit die Freigabe nicht auf Gefühl beruht.

Der Prüfstand lässt genau die Vorlage gegen gespielte Gäste laufen, die später veröffentlicht wird. Er rechnet die Kosten vorher aus, hält eine Obergrenze ein und sagt am Ende „bestanden“ oder „nicht bestanden“ mit Grund. Das ist eine Bedingung für echte Gäste, nicht die Erlaubnis.

**Vorführung:** `pnpm voice:bench` zeigt im Trockenlauf alle Fälle mit Zahl und geschätzten Höchstkosten. Danach nennt Sirat eine Obergrenze, und der vorbereitete Befehl startet den ersten echten Lauf.

## Einordnung

- **Berührt:** ADR 0068 (Repo ist die einzige Quelle der Vorlage) · [FEST] Regeln 2, 5, 8, 10 · [OFFEN] Q4, Q10, Q15, Q83: Fälle dazu warten und zählen nicht mit; Q120: C5 folgt der Vorlage
- **Business Brain:** kein Bezug
- **Stufe:** hoch (Telefon-KI)
- **Nicht Teil dieses Pakets:** echter Lauf, Testanruf, Änderungen an Vorlage oder Kern (AP-283, AP-284)

## Abnahmekriterien

- [x] Ein Test wird rot, sobald der Prüfstand eine andere Vorlage prüft als die veröffentlichte
- [x] Jeder Fall hat Priorität und Art; ein Lauf ergibt je Fall bestanden oder nicht, mit Grund
- [x] Freigabe-Zahl: drei Runden, Geld- und Datenfälle immer grün, Priorität 1 mindestens 90 %; nicht gelaufen oder abgebrochen zählt nie als bestanden
- [x] Ohne Obergrenze startet nichts; der Lauf hört auf, bevor sie überschritten wird; Vorgabe ist der Trockenlauf
- [x] Der Trockenlauf listet alle Fälle mit Zahl und Höchstkosten, ohne Schlüssel und ohne Netz
- [x] Preise mit Quelle; was fehlt, steht dabei
- [x] Prüfer ohne Vorwissen ohne offene Blocker, volle Prüfkette grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skills `retell-studio`, `fluvo-voice`, `fluvo-testlauf` | Plan, Tests, Bau |
| 2 | `code-reviewer`, `voice-integrator`, `compliance-guard`, `security-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Werkzeug `tools/voice-bench/` (Paket nur für den Rechner des Betreibers). Werkzeuge dürfen `@fluvo/module-voice` über den Paketnamen nutzen; Laufzeitcode importiert nie `tools/`. So bleibt jede Modulgrenze heil.
2. Vorlage aus `buildRetellSetup`/`buildFallbackSetup`; hochgeladen wird über denselben Adapter wie im Betrieb, danach zurückgelesen.
3. Antworten des Servers entstehen aus dem echten Handler `handleFunctionCall` mit einem erfundenen Restaurant im Speicher, nicht von Hand.
4. Fälle als Daten in `retell-ai/pruefstand/faelle/`, beim Laden mit Zod geprüft.
5. Urteil je Lauf: Bewertung des Anbieters **und** eigene Prüfung am Verlauf. Kosten, Obergrenze, Abbruch, Freigabe-Zahl als reine Funktionen.
6. Freigabe-Bedingung als Vorschlag in AP-230.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23 (ganzes Programm)
- [x] 2 · Testen zuerst
- [x] 3 · Bauen
- [x] 4 · Prüfen — vier Prüfer, ein Blocker gefunden und behoben (abgebrochener Lauf galt als bestanden), keiner offen
- [x] 5 · Verifizieren — `pnpm check:throwaway` am 2026-12-25 grün: 23.763 Unit- und 8.602 Datenbank-Tests, davon 284 für den Prüfstand
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 ohne eigene Vorführung abgeschlossen; Trockenlauf am 2026-12-28 gelaufen; nicht gelaufen: der erste echte Lauf, er braucht Sirats Obergrenze

## Braucht von Sirat

- **Obergrenze in Dollar** für den ersten echten Lauf. Sinnvoll erst mit Vorlage 12 (AP-284): Mit der heutigen Vorlage 11 sind W2, W3 und W7 nicht zu bestehen, der Trockenlauf sagt das selbst; auch W4, W6, W8, W10 und W11 fielen am Prüfsatz durch.
- **Was muss außer Geld, Daten und KI-Ansage noch in jedem Lauf stimmen?** Mit der heutigen Bedingung (90 % der wichtigsten Fälle) könnte die KI dreimal etwas Falsches über Allergene sagen, sich als Mensch ausgeben oder ohne klares Ja bestellen und trotzdem bestehen. Empfehlung: diese drei ebenfalls immer grün. Die KI-Ansage ist schon Bedingung, weil sie Pflicht ist (AI Act Art. 50).
- **Lieferung ohne Rufnummer:** Nennt der Gast keine Nummer, entsteht die Bestellung trotzdem (G14, so arbeitet der Server heute). Bleibt das so?
- **Für den Anwalt:** Genügt am Telefon „Dazu habe ich leider keine Angabe“, oder muss der Gast vor der Bestellung hören, wo er die Allergen-Angaben findet (ergänzt Q17, Q88)?

## Ergebnis

Gebaut: `tools/voice-bench/` (Befehl `pnpm voice:bench`), Fälle und Anleitung in [`retell-ai/pruefstand/`](../../retell-ai/pruefstand/README.md), Vorschlag zur Freigabe-Bedingung in AP-230.

| | Vorlage 11 (heute) | Vorlage 12 (AP-284, mit einer Kopie geprüft) |
|---|---|---|
| Fälle, davon zählend | 65, davon 52 | 65, davon 52 |
| Simulationen in drei Läufen | 156 | 156 |
| Übliche Kosten (geschätzt) | etwa 30 $ | etwa 32 $ |
| Vorgeschlagene Obergrenze | 64 $ | 67 $ |
| Nicht zu bestehen | W2, W3, W7 | keiner |

Vorbereiteter Befehl, erst nach Sirats Ja: `pnpm voice:bench --run --max-usd 67`

**Vorher rot:** Jede Prüfung entstand als Test vor dem Code. Bei den Funden der Prüfer waren es 45 von 178, 11 von 186, 25 von 209, 13 von 238 und 24 von 264 Tests.

**Nicht geprüft:** Kein Aufruf bei Retell. Deshalb offen: echte Kosten, Preis der Bewertung, Aufschlag für lange Verläufe je Chat-Nachricht, welche vorbereitete Antwort bei mehreren passenden gilt. Die Form der Verläufe ist an 116 früheren Simulationen geprüft.

**Reste:**

- C1 bis C3 (Einwilligung) und C7, C8 (gemerkter Gast) brauchen vor dem Scharfstellen mehr vom Prüfstand; Einzelheiten in der Anleitung.
- G3 und G10 warten auf die Regel für große Bestellungen (AP-230).
- Sobald die Vorlage an einen Menschen übergeben kann (Q4), sind C4, C10, C11, W6, W10 und W11 neu zu schreiben.

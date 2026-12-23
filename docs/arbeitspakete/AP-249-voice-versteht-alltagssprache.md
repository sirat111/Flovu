# AP-249 · Anrufmanager KI: Gäste verstehen, wie sie wirklich reden

- **Status:** in Arbeit
- **Angelegt:** 2026-12-23 · **Zuletzt geändert:** 2026-12-23
- **Herkunft:** Testgespräch von Sirat (2026-12-23) mit der Fassung aus AP-248; Idee „Karte ins Gedächtnis der KI“ von Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Sichern
- **Rang:** 2.995964 — Notwendigkeit: Alltagssprache führt sonst fast immer zu „nicht gefunden“ oder Stille; Pflicht vor den weiteren Testgesprächen
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** —

## Ziel

> Als Anrufer will ich so reden, wie mir der Schnabel gewachsen ist („einen grünen Salat, die Nummer vierundfünfzig“, „die Partygröße“), damit die KI mich versteht oder nachfragt, statt aufzugeben oder zu verstummen.

AP-248 findet Gerichte nur, wenn der Gast sie wie auf der Karte nennt. Andere Endungen, Nummer und Name zusammen, ein verhörter Buchstabe oder „die Partygröße“ scheitern. Nach einem ungültigen Aufruf ruft die KI ohne Grenze und ohne ein Wort erneut auf.

**Vorführung:** `pnpm demo:voice` stellt das Testgespräch mit einer erfundenen Karte nach; danach ein echtes Testgespräch mit dem Test-Restaurant, einmal mit und einmal ohne Namensliste.

## Einordnung

- **Berührt:** [FEST] Regeln 5, 9 · [STACK] ADR 0068 Punkt 3 (Namen im Prompt „wo nötig“; Nachtrag) · [OFFEN] Q5 (Messung mit und ohne Namensliste)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Zutaten im Prompt (nie, ADR 0068), Suche nach Zutaten („etwas mit Thunfisch“), Pizza mit Wunschbelag (V13), Auswahl der Hörhilfe-Namen, Suche am Tablet

## Abnahmekriterien

- [x] Andere Endungen: „einen grünen Salat“ findet „Grüner Salat“
- [x] Nummer und Name zusammen, in beiden Reihenfolgen; eine unverständliche Nummer („Nummer fruchtig“) stört den Namen nicht; passen Nummer und Name nicht zusammen, fragt die KI
- [x] Verhörte Namen: Rückfrage „Meinen Sie …?“, auch bei nur einem Kandidaten; nie still übernommen
- [x] Größen: „die Party“, „Partygröße“, „Familiengröße“ zu „Family“, „sechzig mal vierzig“
- [x] Höchstens ein stiller Wiederholungsversuch nach einem ungültigen Aufruf, danach spricht die KI mit dem Gast
- [x] Dieselbe Rückfrage kommt nicht endlos gleich: Der Gast bekommt einen Ausweg
- [x] Übliche Fehler der KI (Name und Kennung zugleich, leere Felder, Menge dabei) gelten als gültiger Aufruf
- [x] Vorlage v10: Namen der Gerichte und Größen in den Anweisungen, nie Zutaten, Preise, Allergene oder Verfügbarkeit; zu große Karten ohne Liste
- [x] Gegenrechnung mit einer echten Karte außerhalb des Repos: alle Gerichte in vielen Sprechweisen, kein falsches Gericht still übernommen
- [x] Zwei-Tenant-Test und `pnpm check` grün
- [ ] Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, `fluvo-voice`, `fluvo-core-domain` | Suche, Größen, Obergrenze (Tests zuerst) |
| 2 | `voice-integrator` | Namen in den Anweisungen, Vorlage v10, Prüfliste |
| 3 | `code-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `compliance-guard`, `security-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. `spoken-item.ts`: Endungen, Nummer plus Name; ohne Treffer die ähnlichsten Namen nur als Rückfrage (`similar`).
2. `spoken-size.ts` und `pickVariant`: Artikel und „-größe“ weglassen, zwei Maße vergleichen.
3. `handle-check-call.ts`: übliche Fehler der KI vor der Prüfung bereinigen; Zähler je Anruf (nur im Arbeitsspeicher) gegen Schleifen.
4. `AgentSpec` und Vorlage v10: Namen der Gerichte und Größen, Prüfliste, Nachtrag ADR 0068.
5. Gegenrechnung, Vorführung, Prüfung.

## Arbeitszyklus

- [x] 1 · Planen — Plan im Gespräch vorgestellt, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 91 (Suche und Größen), 73 (Schema, Handler, Zähler), 5 (Nachbesserung „29 mit Salami“), 6 (Meldung bei zu großer Karte), 6 (Befunde der Prüfer)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` am 2026-12-23 durch `code-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `compliance-guard`, `security-reviewer` (ohne Vorwissen), Blocker: keine; vier Hinweise behoben
- [x] 5 · Verifizieren — 2026-12-23: `pnpm check:throwaway` grün (21.271 Unit- und Oberflächen-, 8.528 Datenbank-Tests), `pnpm demo:voice` wie erwartet, `pnpm audit --prod` ohne Fund; Gesamt-Abdeckung im Arbeitsordner nicht messbar, Suche, Größen, Schleifen und Sätze einzeln gemessen: 95 bis 100 % der Zeilen
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Protokoll des Servers zum Testgespräch vom 2026-12-23 (angefragt 2026-12-23): Es zeigt, welche Aufrufe in der Schleife ungültig waren.
- Commit, Pull Request und Mergen bei grüner CI angesagt am 2026-12-23. Danach: ausliefern, dann dieselben Testsätze einmal ohne Namensliste (Vorlage 9 bleibt zuerst live) und einmal mit (Vorlage 10); dabei auch die Kosten je Gespräch bei Retell vergleichen.

## Ergebnis

Gebaut:

- **Suche:** Endungen, Nummer plus Name, Füllwörter; Ähnliches nur als Rückfrage „Meinen Sie …?“. Größen mit Artikel, „-größe“, zwei Kantenlängen.
- **Fehler der KI:** leere Felder, Menge, Name und Kennung zugleich gelten; meint der Name ein anderes Gericht als die Kennung, gilt der Name, und ist er nicht eindeutig, fragt der Server.
- **Schleifen:** zweiter ungültiger Aufruf → Satz an den Gast, fünfter → Übergabe; dritte gleiche Rückfrage → Ausweg.
- **Vorlage 10:** Namen der Gerichte und Größen im Aufnahme-Knoten; passt die Karte nicht, fehlt die Liste ganz, gemeldet von `voice:measure-menu`, `voice:sync-agent` und im Protokoll des Takts.
- **Gegenrechnung** mit einer echten Karte außerhalb des Repos: kein falsches Gericht still übernommen.

Offene Reste:

- Kosten: Mit einer großen Karte liegt die Anfrage über 4.000 Token, ab da rechnet Retell anteilig mehr ab. Erst der Vergleich mit und ohne Liste zeigt, wie viel.
- Im Testgespräch prüfen: Die KI leitet aus Namen keine Zutaten ab und liest die Liste nicht vor.
- Wächst eine Karte im Betrieb über die Grenze, steht das nur im Protokoll, nicht in einer Meldung an den Betreiber.
- Bei der Übergabe nach fünf ungültigen Aufrufen endet das Gespräch ohne Rückruf-Zettel, wie bei jeder Übergabe in dieser Vorlage.

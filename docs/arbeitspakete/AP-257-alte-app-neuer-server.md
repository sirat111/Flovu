# AP-257 · Alte App versteht den neuen Server: unbekannte Felder überlesen

- **Status:** in Arbeit
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-24
- **Herkunft:** Auftrag Sirat (Audit Dezember, Welle 1)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm des Audits)
- **Phase:** Sichern
- **Rang:** 2.954145 — Risiko: nach einer Auslieferung mit neuem Feld öffnen Liste und Bestellblatt auf dem Tablet nicht, bis die App sich erneuert (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** —

## Ziel

> Als Annahme will ich, dass das Tablet nach einer Auslieferung weiterarbeitet, auch wenn darauf noch die alte App läuft, damit Liste und Bestellblatt mitten im Betrieb nicht ausfallen.

Nach einer Auslieferung läuft auf dem Tablet noch einige Minuten die alte App, länger, solange „Neue Bestellung“ offen ist. Schickte der neue Server ein Feld, das sie nicht kennt, lehnte sie die ganze Antwort ab. Danach überliest sie solche Felder; alles andere an einer Antwort bleibt ein Fehler.

**Vorführung:** Sirat sieht den Browser-Test `e2e/neuerer-server.spec.ts`: Die App bekommt jede Antwort mit einem fremden Feld an jedem Objekt und meldet an, lädt die Liste, öffnet ein Bestellblatt und „Neue Bestellung“. Mit dem alten Lesen scheitert derselbe Test schon an der Anmeldung.

## Einordnung

- **Berührt:** [STACK] ADR 0025 Punkt 6 (Strenge an der HTTP-Grenze): Nachtrag zur Antwort-Seite, Status „vorgeschlagen“ · Regel „eine Definition je Datenform“ bleibt gewahrt · kein [FEST], kein [OFFEN]
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Prüfung der Migrationen auf „nur hinzufügen“, selbstheilendes Nachladen der Liste, Änderungen am App-Update, Gespeichertes im Browser

## Abnahmekriterien

- [x] Ein unbekanntes Feld ganz oben, in einer Bestellung der Liste und tief im Bestellblatt lässt die Antwort gelten und kommt nicht im Ergebnis an — geprüft (Unit-Tests, Browser-Test)
- [x] Fehlendes Pflichtfeld, falscher Typ und unbekannter Status bleiben ein Fehler — geprüft (Unit-Tests)
- [x] Bei mehreren Formen passt nicht die falsche: je Lese-Stelle mit mehreren Schemas und für Varianten eigens getestet — geprüft
- [x] Jede Lese-Stelle beider Oberflächen läuft über die gemeinsame Funktion; ein Test wird rot, wenn eine neue Stelle daran vorbei liest — geprüft
- [x] Der Server ist unverändert: kein Schema und keine Route geändert; seine Tests zu Fremdfeldern in Eingaben laufen in der Prüfkette mit — geprüft mit `pnpm check:throwaway`
- [ ] Sirat hat entschieden (Stufe „hoch“: Entscheidung vor dem Merge)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-offline-pwa`, `fluvo-testlauf`, `fluvo-core-domain` | Regeln der App, Testläufe, Schemas |
| 2 | `code-reviewer`, `react-reviewer`, `type-design-analyzer` | Prüfung ohne Vorwissen, nacheinander |

## Schritte

1. Tests zuerst: gemeinsame Funktion, Lese-Wege beider Oberflächen, Wächter-Test, Browser-Test.
2. `readReply` in `packages/schemas`, alle Lese-Stellen darauf umstellen.
3. Alte Tests, die das strenge Ablehnen verlangten, an die geänderte Anforderung anpassen.
4. Nachtrag in ADR 0025, Regel im Skill `fluvo-offline-pwa`.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Audit-Programm, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 32 Tests in 7 Dateien, dazu die Testdatei der neuen Funktion (lud nicht); der Browser-Test war mit dem alten Lesen rot
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `type-design-analyzer` (ohne Vorwissen, nacheinander), Blocker: keine; Variantenwahl nach einem Hinweis verschärft
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (960 Testdateien ohne Datenbank, 678 mit Datenbank); Browser-Test einzeln grün; voller Ende-zu-Ende-Lauf nur in der CI
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Entscheidung vor dem Merge (angefragt 2026-12-24): Die Oberfläche verwirft ein fremdes Feld, statt die Antwort abzulehnen. Davor, dass ein Feld versehentlich mitgeschickt wird, schützt dann allein der Server (Stand dort: siehe „Offen“).

## Ergebnis

- **Entstanden:** `packages/schemas/src/read-reply.ts` (`readReply`, eigener Einstieg `@fluvo/schemas/read-reply`); `readParsed` der Restaurant-App und alle Stellen, die einen Antwort-Körper selbst lesen, nutzen sie. Kein Schema, keine Route, keine neue Abhängigkeit. Nachtrag in ADR 0025.
- **Lese-Wege:** Restaurant-App: `readParsed` (alle Abfragen und Befehle, auch Live-Stand und Sitzung) und drei Dateien mit eigenem Lesen von Ablehnungen (Öffnungszeiten, Lieferzonen, Angebote). Betreiber-App: Sitzung, Kunden, Vertrag, Preisliste. Die offene Leitung der Live-Meldung trägt keine Daten, der Fehler-Meldeweg liest nur den Status.
- **Nicht umgestellt:** Gespeichertes im Browser und Prüfungen eigener Eingaben; der Wächter-Test führt sie einzeln auf.
- **Alte Tests:** Tests, die für ein fremdes Feld eine abgelehnte Antwort verlangten, verlangen jetzt, dass das Feld nicht im Ergebnis ankommt (Anforderung geändert).
- **Kein Hinweis bei überlesenem Feld:** begründet im Nachtrag zu ADR 0025.
- **Hinweis der Prüfer:** Die Funktion hängt daran, wie Zod Befunde meldet; die Fassung von Zod ist nicht fest gebunden. Die Tests der Funktion zeigen eine Änderung an.
- **Offen:** Vorführung; eine strenge Prüfung beim Senden für jede Antwort des Servers. Nachgezählt am 2026-12-24: Die großen Lese-Antworten haben sie; einige kleine sind nur über den Typ abgesichert und Feld für Feld gebaut, ein fremdes Feld trägt keine davon.

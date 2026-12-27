# AP-271 · Bons, die man glauben kann

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Vorschlag Jarvis (Audit Dezember 2026)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Sichern
- **Rang:** 2.95418 — Risiko: Die Küche kocht nach dem Papier; ein falscher oder doppelter Bon ohne Hinweis kostet ein Essen
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-27

## Ziel

> Als Koch will ich jedem Bon ansehen, ob ich danach kochen soll, damit nichts doppelt, veraltet oder umsonst gekocht wird.

Drei Fälle: Eine Bestellung ist schon fertig, ihr Bon kommt trotzdem. Der Drucker holt denselben Bon noch einmal, und niemand sieht es ihm an. Eine verspätete Rückmeldung des Druckers hakt den falschen Bon ab.

**Vorführung** (nur bei Code): siehe Ergebnis.

## Einordnung

- **Berührt:** [FEST] Mandantentrennung, Drucker hinter Adapter (beide unverändert) · [STACK] ADR 0056 Punkt 6, ADR 0058 · [OFFEN] nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** wann das Klingeln endet, obwohl kein Bon gedruckt ist (ADR 0076; Sirats Antwort fehlt).

## Abnahmekriterien

- [x] Endet eine Bestellung (übergeben, geliefert, nicht abgeholt), bevor ihr Bon gedruckt ist, druckt er nicht mehr; der wartende Auftrag wird zurückgezogen, das Abholen prüft es noch einmal.
- [x] Ein bewusst angeforderter Nachdruck einer beendeten Bestellung druckt weiter.
- [x] Holt der Drucker denselben Auftrag erneut und wurde die Bestellung inzwischen geändert, trägt der Bon „GEÄNDERT“.
- [x] Holt er ihn erneut und ist nichts geändert, trägt der Bon „NACHDRUCK“ und nennt die Zeit des früheren Abholens.
- [x] Eine Bestätigung mit Auftragskennung hakt nur den Auftrag ab, zu dem sie gehört, nie den eines anderen Druckers oder Restaurants.
- [x] Ein Drucker, der keine Kennung zurückgibt, druckt und bestätigt wie heute.
- [x] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-printing`, `fluvo-multi-tenant`, `fluvo-testlauf` | Regeln vor dem Bauen |
| 2 | `code-reviewer`, `database-reviewer` | Fehler, Abfragen, Sperren |
| 3 | `silent-failure-hunter`, `tenant-isolation-guard` | verschluckte Fehler am Drucker, Grenze zwischen Restaurants |

## Schritte

1. Rote Tests je Fall, dazu Zwei-Restaurant-Tests für Abholen und Bestätigen mit Kennung.
2. Eine Regel „will die Bestellung den Bon noch?“ für Rückzug, Abfrage und Abholen.
3. Kennzeichen beim erneuten Abholen.
4. Auftragskennung in Abfrage, Abholen und Bestätigen.

## Arbeitszyklus

- [x] 1 · Planen — Sirat hat das Programm am 2026-12-23 freigegeben; am 2026-12-24 entschieden, dass Bons fertiger Bestellungen entfallen („ja weglassen“)
- [x] 2 · Testen zuerst
- [x] 3 · Bauen
- [x] 4 · Prüfen — vier Agenten ohne Vorwissen, keine Blocker
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (22.420 Unit- und 8.598 DB-Tests), `security-reviewer` ohne Blocker, `pnpm audit --prod` ohne Fund; Abdeckung nicht gemessen (der Lauf braucht die Umgebungsdatei), je Pflichtbereich von Hand abgeglichen
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-27 ohne Vorführung abgeschlossen; nicht geprüft: echter Bondrucker, die Probe vor der Auslieferung bleibt Pflicht (siehe „Braucht von Sirat“)

## Braucht von Sirat

- Die Vorführung bestätigen.
- Eine Probe am echten Drucker **vor der Auslieferung** (Punkte unten).

## Ergebnis

**Gebaut und geprüft (2026-12-24), nicht vorgeführt, nicht am echten Drucker probiert, nicht ausgeliefert.**

- **Fertige Bestellung:** Wird eine Bestellung übergeben, geliefert oder „nicht abgeholt“, bevor ihr Bon gedruckt ist, wird der wartende Druckauftrag zurückgezogen, wie bisher nur beim Storno. Abfrage und Abholen prüfen es noch einmal, ebenso die Meldung „Papier leer“ nach dem Ende. Ein bewusst angeforderter Nachdruck druckt weiter. Eine Logzeile nennt jeden Rückzug.
- **Derselbe Bon noch einmal:** Er trägt „NACHDRUCK“, wenn nichts geändert ist, sonst „GEÄNDERT“ mit den gewohnten Markierungen, darunter „Vielleicht schon um 19:43 gedruckt“. Als geändert zählen auch Zeit, Notiz und nachgetragene Adresse. „NICHT QUITTIERT“ bleibt daneben stehen.
- **Bestätigung:** Der Server nennt dem Drucker eine Kennung je Auftrag. Gibt der Drucker sie zurück, wirken Abholen und Bestätigen nur auf diesen Auftrag. Gibt er keine oder eine unlesbare zurück, bleibt alles wie heute.
- Keine Migration, keine neue Abhängigkeit. Die Texte der App über zurückgezogene Bons stimmen weiter; dort war nichts zu ändern.

**Vorführung:**

1. Drucker aus. Bestellung zum Mitnehmen anlegen, auf „Übergeben“ tippen, Drucker an: Es kommt kein Bon.
2. Dieselbe Bestellung in „Heute“ öffnen, „Ausdrucken“: Der Bon kommt mit dem Balken „NACHDRUCK“.
3. Neue Bestellung anlegen; dem Drucker den Strom nehmen, sobald der Bon herauskommt, und wieder einschalten: Holt er ihn erneut, steht „NACHDRUCK“ und „Vielleicht schon um … gedruckt“ darauf. Wird die Bestellung vor dem Einschalten geändert, steht „GEÄNDERT“ darauf.

**Am echten Drucker zu prüfen, vor der Auslieferung:**

- Gibt er die Kennung beim Abholen und beim Bestätigen zurück, auch bei „Papier leer“ und nach einem Fehler?
- Nimmt er denselben Auftrag mit derselben Kennung nach „Papier leer“ noch einmal an? Lehnt er ihn als schon gesehen ab, hinge die Warteschlange an diesem Bon, bis seine Bestellung beendet ist; der Wächter meldet das.
- Kommen gewöhnliche Bons ohne Balken? Holte das Gerät jeden Bon zweimal, trüge jeder „NACHDRUCK“.
- Sehen Balken und Zeile auf Papier gut aus?

**Reste:**

- Wer eine Bestellung anlegt und sofort als übergeben meldet, bevor der Drucker sie geholt hat (wenige Sekunden), bekommt keinen Küchen-Bon mehr. Folge der Entscheidung, bitte im Betrieb beobachten.
- „GEÄNDERT“ zählt ab dem Anlegen des Druckauftrags. War die Änderung schon auf dem ersten Bon, trägt der zweite trotzdem „GEÄNDERT“, dann ohne Markierungen. Umgekehrt wäre es gefährlicher: Nach mehreren verlorenen Bestätigungen könnte in der Küche noch der älteste Bon liegen.
- Schon vorher so: Jedes erneute Abholen schreibt eine eigene Warnzeile, ohne Deckel.

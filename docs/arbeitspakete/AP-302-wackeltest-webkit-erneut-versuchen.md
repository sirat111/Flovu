# AP-302 · Wackeliger WebKit-Test „Erneut versuchen“ beim Ändern

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-27 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis (roter Wochenlauf zu [Flovu#440](https://github.com/sirat111/Flovu/pull/440))
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — nur Test oder die eine Ursache in der App; Merge von Sirat angesagt am 2026-12-28
- **Phase:** Sichern
- **Rang:** 2.954298 — Risiko: Bliebe „Erneut versuchen“ in Safari ohne Wirkung, wüsste die Annahme nicht, ob eine Änderung gilt
- **Epic:** —
- **In Arbeit seit:** 2026-12-27 · **Fertig am:** 2026-12-28

## Ziel

> Als Annahme will ich, dass „Erneut versuchen“ nach einer verlorenen Antwort auch in Safari immer wirkt, damit ich weiß, ob die Änderung gilt.

Der Test „Verlorene Antwort …“ in `e2e/bestellung-aendern.spec.ts` war am 2026-12-27 in WebKit einmal rot, derselbe Code am selben Tag zweimal grün. Danach ist belegt, warum, und ob dahinter ein Fehler der App steckt.

**Vorführung:** die grünen Wiederholungen in WebKit; liegt es an der App, zusätzlich der Fall am Bildschirm.

## Einordnung

- **Berührt:** nichts (ADR 0043, genau eine Fassung, bleibt)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** andere Wackeltests, neue Regeln für den Tipp-Schutz

## Abnahmekriterien

- [x] Die Ursache ist belegt, mit Messung in WebKit und Stelle im Code
- [x] Geklärt, ob der ältere Fall in `e2e/neue-bestellung.spec.ts` dieselbe Ursache hat
- [x] Liegt es an der App: ein Test belegt den Fehler zuerst rot
- [x] Der Test ist nicht abgeschwächt, übersprungen oder durch Wiederholen grün gemacht
- [x] Wiederholungen in WebKit grün, auch unter Last — mit einer Abweichung, die Sirat am 2026-12-28 akzeptiert hat: Die belegte Ursache kommt nicht mehr vor (479 Fälle kamen bis dorthin, alle grün); 1 von 480 blieb vorher aus einem anderen Grund hängen, siehe „Zweiter Befund“
- [x] `pnpm check:quick` und `pnpm test:affected` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skills `fluvo-testlauf`, `fluvo-offline-pwa` | Messung, Ursache, Korrektur |
| 2 | Prüfer laut `node tools/review-proof/cli.mjs plan` | Prüfen ohne Vorwissen |

## Schritte

1. Roten Lauf und Code auswerten, den älteren Fall nachprüfen.
2. In WebKit nachstellen: ein Wegwerf-Zweig auf GitHub wiederholt den Fall und schreibt Tipps, Anfragen und Zustand mit. Nur erfundene Testdaten.
3. Beheben, Wiederholungen zeigen, prüfen.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag vom 2026-12-27, Ursache belegt
- [x] 2 · Testen zuerst — 7 neue Tests, 6 davon ohne Korrektur rot; der siebte sichert, dass eine stehende Summe bleibt
- [x] 3 · Bauen —
- [x] 4 · Prüfen — code-reviewer, react-reviewer, a11y-architect: ok, keine Blocker
- [x] 5 · Verifizieren — grün: `check:quick`, `test:affected` (5.943 Tests), `e2e/bestellung-aendern.spec.ts` in Chromium (25), `security-reviewer` (ok), `pnpm audit --prod`; volle Kette an [Flovu#443](https://github.com/sirat111/Flovu/pull/443); WebKit mit einer Abweichung, siehe Ergebnis
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 abgenommen, anhand der Messungen und der Bilder vorher und nachher, nicht an einem echten Tablet

## Braucht von Sirat

- Für dieses Paket nichts mehr. Noch zu entscheiden: ob der zweite Befund ein eigenes Paket wird.

## Ergebnis

**Ursache (belegt): ein Fehler der App, kein Fehler des Tests.** Beim Ändern rechnet der Zettel 400 ms nach dem letzten Tipp die Summe neu (`POST /api/orders/preview`), auch wenn inzwischen gespeichert wurde oder der Zettel gesperrt ist. Hat der Server die Änderung schon, gilt die alte Fassung nicht mehr: Er lehnt mit 409 ab. Der Zettel zeigt dann „Summe gerade nicht verfügbar — Etwas ist schiefgelaufen“, und der Kasten schiebt „Erneut versuchen“ 138 Pixel nach unten. Fällt das zwischen Drücken und Loslassen, geht der Tipp ins Leere.

- **Messung in WebKit** (Lauf 52150015836, 480 Wiederholungen): 4 rot, alle ohne Zusatzlast. In allen 4 kommt die 409-Antwort während des Tipps, und die zweite Sendung geht nie hinaus. Im mitgeschriebenen Fall liegt der Druck auf dem Knopf, das Loslassen auf dem Text darüber.
- **Gegenprobe in Chromium** (drücken, 0,8 s halten, loslassen): ohne Korrektur 5 von 5 wirkungslos, mit ihr 5 von 5 wirksam. Der Fehler betrifft also nicht nur Safari; in WebKit fiel er nur zufällig in den Tipp.
- **Folge für die Annahme:** Ein verlorener Tipp lässt sich wiederholen, es entsteht nie eine zweite Fassung. Falsch und dauerhaft war der Fehlerkasten neben dem Sperrhinweis. Er kam auch, wenn die Verbindung beim Speichern abriss und zurückkehrte.
- **Mit Korrektur in WebKit** (Läufe 52176373050 und 52177517965): langsamer Tipp 30 von 30 wirksam, zur Kontrolle ohne Korrektur 25 von 30 wirkungslos. Der unveränderte Test: 479 von 480 grün, davon 119 von 120 unter Last; der rote Fall kam nicht bis zur Bestellung.
- **Korrektur:** Vom Speichern an ruht die Rechnung, eine laufende zählt nicht mehr (`amend/use-amend-preview.ts`, `new-order/use-order-preview.ts`, Zustand `held`). Eine Summe, die schon dasteht, bleibt. Der Test in `e2e/bestellung-aendern.spec.ts` ist unverändert.
- **Älterer Fall in `e2e/neue-bestellung.spec.ts`:** andere Ursache, die Erklärung dort trägt (Messung vom 2026-12-26, Lauf 51963121083): „Erneut versuchen“ liegt 9 Pixel neben dem vorigen Tipp und kommt 150 bis 282 ms danach, der Tipp-Schutz verwirft ihn.
- **Ausgeschieden:** Tipp-Schutz, Wechsel der Verbindung im Moment des Tipps, hängende Weiterleitung im Test, Server.

**Zweiter Befund (nicht behoben, eigenes Thema): Die Anmelde-Hilfe der Tests verliert in WebKit gelegentlich den Geräte-Code.** Eigene Messung nur des Einrichtens (Lauf 52181169382): 78 von 2.800 rot, auch ohne Last. In allen 78 blieb das Feld leer, und die App bat richtig um den Code. Erklärung aus dem Code, nicht mitgeschrieben: Playwright wählt das Feld an und gibt den Text in einem zweiten Schritt ein; dazwischen setzt die App den Fokus auf die Überschrift des neuen Bildschirms. Ein Mensch müsste binnen Millisekunden nach dem Erscheinen einfügen. Dieselbe Hilfe steht in 39 Dateien unter `e2e/`; der Wochenlauf kann deshalb weiter vereinzelt rot werden.

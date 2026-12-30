# AP-258 · Annahme-App: Liste erholt sich, ruhendes Tablet zeigt den Weg auf Papier

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat (Audit Dezember, Welle 1)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95417 — Risiko: Eine neue Bestellung fehlt nach einem einzigen gescheiterten Abruf minutenlang in der Liste, und ein ruhendes Tablet verschweigt einen Ausfall
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-29

## Ziel

> Als Annahme will ich, dass eine neue Bestellung auch nach einem kurzen Aussetzer von selbst in der Liste steht und das Tablet einen Ausfall selbst meldet, damit keine Bestellung liegen bleibt.

Scheitert das Nachladen nach einer gemeldeten Änderung, holt die App es von selbst nach. Fällt der Server aus, während niemand tippt, zeigt das Tablet den Weg auf Papier.

**Vorführung** (nur bei Code): `pnpm demo`, Server kurz anhalten und wieder starten, ohne das Tablet zu berühren: Papier-Hinweis erscheint und verschwindet, eine inzwischen eingespeiste Bestellung steht da.

## Einordnung

- **Berührt:** [STACK] ADR 0076 (Live-Meldung), ADR 0045 und ADR 0013 (Ausfall heißt Papier), ADR 0060 (Fehler melden). Keine Entscheidung geändert.
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Texte mit falscher Ursache auf den Inhaber-Seiten, App-Update, Server, unbekannte Felder in Antworten (AP-257), Klingel-Verhalten.

## Abnahmekriterien

- [x] Nach einem gescheiterten Abruf (Netz, 500, Zeitlimit, 429) steht die neue Bestellung ohne Zutun da — geprüft (`Shell.live-recover.test.tsx`).
- [x] Wachsender Abstand 2, 4, 8, dann 15 Sekunden; nach 429 mindestens die Wartezeit des Servers; nie zwei Wiederholungen zugleich — geprüft (`use-reload-on-revision.test.tsx`).
- [x] Keine Versuche nach abgelaufener Anmeldung und ohne feststehende Verbindung; der Ausbau beendet alle Zeitgeber — geprüft.
- [x] Eine neuere Kennung während des Ladens geht nicht verloren — geprüft.
- [x] Wiederholungen sind still: kein „Lädt …“, keine Ansage, Blatt und Fokus bleiben — geprüft.
- [x] „Alles quittiert“ und „Alles im Fluss“ stehen nicht da, solange die Liste nicht aktuell ist: nach einem gescheiterten Neuladen, bei einem Ausfall und ohne Live-Meldung auch ohne Tipp, bis die Liste wieder stimmt — geprüft (`OrdersView.keeps-list.test.tsx`, `App.live-outage.test.tsx`).
- [x] Rückruf-Zettel verhalten sich gleich — geprüft.
- [x] Scheitert die Abfrage des Stands etwa 20 Sekunden, erscheint der Papier-Hinweis ohne Tipp; ein kurzer Aussetzer löst ihn nicht aus; er verschwindet bei der Rückkehr — geprüft (`App.live-outage.test.tsx`, `e2e/ruhendes-tablet.spec.ts`).
- [ ] Am echten Tablet mit Vorleser — nicht geprüft; braucht Sirat.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-offline-pwa`, `fluvo-testlauf`, `fluvo-accessibility` | Regeln der App, Prüfläufe, Ansagen |
| 2 | `code-reviewer`, `react-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen, nacheinander |

## Schritte

1. Tests zuerst, rot.
2. Nachladen mit Wiederholung (`live/use-reload-on-revision.ts`), beide Nutzer angeschlossen.
3. Anstoß der Verbindungsprüfung aus der Live-Meldung.
4. Prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Audit, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 43 von 59
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine; Nachtrag 2026-12-28 von `code-reviewer`, `react-reviewer`, `a11y-architect` geprüft, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (Unit 21.834, DB 8.538), Browser-Test `e2e/ruhendes-tablet.spec.ts` grün, am alten Stand rot (kein Papier-Hinweis in 90 Sekunden); Nachtrag 2026-12-28: betroffene Tests grün (1.884), volle Kette auf GitHub steht aus
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 ohne eigene Vorführung abgeschlossen; Jarvis hat sie am 2026-12-28 im Browser durchgespielt; nicht geprüft: echtes Tablet mit Vorleser

## Braucht von Sirat

- Entscheidung vor dem Merge.
- Die neuen Sätze bei nicht aktueller Liste („Liste nicht aktuell. Neue KI-Bestellungen können hier fehlen.“ und „Liste nicht aktuell. Hier kann eine neue Bestellung fehlen.“) gegenlesen.

## Ergebnis

- Nachladen: Eine Kennung gilt erst als geladen, wenn das Laden geglückt ist; sonst folgt still ein neuer Versuch. Gilt für die Übersicht (`orders/use-open-orders.ts`, aus `OrdersView.tsx` herausgezogen) und die Rückruf-Zettel (`callbacks/use-callback-tickets.ts`). Auch ein gescheitertes erstes Laden wird nachgeholt, wenn die Live-Meldung läuft.
- Ausfall: Die Live-Meldung stößt nach 20 Sekunden ohne Antwort die vorhandene Verbindungsprüfung an, einmal je Störung.
- Wartezeit nach einer Bremse (429): Die App wartet die volle Zeit ab, die der Server nennt. Seine Bremse zählt in festen Fenstern von einer Minute; ein früherer Versuch würde nur wieder abgelehnt.
- Nachtrag 2026-12-28: Beim Durchspielen vor der Vorführung stand unter dem Papier-Hinweis weiter „Alles im Fluss“, weil nur ein gescheitertes Neuladen als „nicht aktuell“ zählte. Jetzt zählen auch der Ausfall selbst und eine ausgefallene Live-Meldung (`useMayMiss` in `orders/use-open-orders.ts`).
- Barrierefreiheit geprüft (`a11y-architect`), keine Blocker: Der Papier-Hinweis wird genau einmal angesagt, der Fokus bleibt, wo er ist.
- Offen seit dem Nachtrag: Fällt nur die Live-Meldung aus, bleibt „Liste nicht aktuell“ auch nach einem geglückten „Neu laden“ stehen, bis sie zurück ist. Die leeren Spalten daneben sagen weiter „Niemand wartet am Tresen“ und „Keine Lieferung offen“. An einem Tag ohne Bestellung geht der Fokus verloren, wenn er gerade auf der Überschrift des Leerzustands steht und die Spalten sie ersetzen (bei einem Ausfall schon vorher so). Umgekehrt ebenso: Wer nach der Rückkehr „Übergaben nachgetragen“ tippt, bevor die leere Liste geladen ist, verliert den Fokus auf „Quittieren“. Kommt die offene Liste leer vor der Zahl „Erledigt heute“ an, sagt die Seite kurz zu früh „Noch keine Bestellung heute“. Kein Neuversuch folgt, wenn ein Neuladen scheitert und die Kennung danach gleich ist oder wenn sie während des Ladens oder nach einem gescheiterten auf den alten Wert zurückspringt (bestand vorher): Der Hinweis bleibt dann bis zum nächsten Tipp oder zur nächsten Änderung, eine neue Bestellung geht nicht verloren.
- Offen, Frage ans Design-System: „Liste nicht aktuell“ steht in der Leiste auf derselben ruhigen Farbe wie „Alles im Fluss“; besser wäre die neutrale Fläche mit Hinweis-Zeichen.
- Offen: Ein still gescheitertes Nachladen und die Rückkehr zur aktuellen Liste werden Vorlesern nicht angesagt (wie bisher; neue KI-Bestellungen klingeln unabhängig davon). Ohne Verbindung steht „Liste nicht aktuell“ zusätzlich zum Papier-Hinweis da. Der Grundtakt der Rückruf-Zettel (30 Sekunden) beachtet eine 429-Wartezeit nicht (wie bisher). Voller Browser-Lauf nur in der CI.

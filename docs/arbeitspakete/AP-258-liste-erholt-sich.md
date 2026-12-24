# AP-258 · Annahme-App: Liste erholt sich, ruhendes Tablet zeigt den Weg auf Papier

- **Status:** in Arbeit
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-24
- **Herkunft:** Auftrag Sirat (Audit Dezember, Welle 1)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Verifizieren
- **Rang:** 2.95417 — Risiko: Eine neue Bestellung fehlt nach einem einzigen gescheiterten Abruf minutenlang in der Liste, und ein ruhendes Tablet verschweigt einen Ausfall
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** —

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
- [x] „Alles quittiert“ steht nicht da, solange die Liste nicht aktuell ist — geprüft.
- [x] Rückruf-Zettel verhalten sich gleich — geprüft.
- [x] Scheitert die Abfrage des Stands etwa 20 Sekunden, erscheint der Papier-Hinweis ohne Tipp; ein kurzer Aussetzer löst ihn nicht aus; er verschwindet bei der Rückkehr — geprüft (`App.live-outage.test.tsx`, `e2e/ruhendes-tablet.spec.ts`).
- [ ] Am echten Tablet mit Vorleser — nicht geprüft.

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
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (Unit 21.834, DB 8.538), Browser-Test `e2e/ruhendes-tablet.spec.ts` grün, am alten Stand rot (kein Papier-Hinweis in 90 Sekunden)
- [ ] 6 · Vorführen und Sichern — offen

## Braucht von Sirat

- Entscheidung vor dem Merge.
- Die neuen Sätze bei nicht aktueller Liste („Liste nicht aktuell. Neue KI-Bestellungen können hier fehlen.“ und „Liste nicht aktuell. Hier kann eine neue Bestellung fehlen.“) gegenlesen.

## Ergebnis

- Nachladen: Eine Kennung gilt erst als geladen, wenn das Laden geglückt ist; sonst folgt still ein neuer Versuch. Gilt für die Übersicht (`orders/use-open-orders.ts`, aus `OrdersView.tsx` herausgezogen) und die Rückruf-Zettel (`callbacks/use-callback-tickets.ts`). Auch ein gescheitertes erstes Laden wird nachgeholt, wenn die Live-Meldung läuft.
- Ausfall: Die Live-Meldung stößt nach 20 Sekunden ohne Antwort die vorhandene Verbindungsprüfung an, einmal je Störung.
- Wartezeit nach einer Bremse (429): Die App wartet die volle Zeit ab, die der Server nennt. Seine Bremse zählt in festen Fenstern von einer Minute; ein früherer Versuch würde nur wieder abgelehnt.
- Barrierefreiheit geprüft (`a11y-architect`), keine Blocker: Der Papier-Hinweis wird genau einmal angesagt, der Fokus bleibt, wo er ist.
- Offen: Ein still gescheitertes Nachladen und die Rückkehr zur aktuellen Liste werden Vorlesern nicht angesagt (wie bisher; neue KI-Bestellungen klingeln unabhängig davon). Ohne Verbindung steht „Liste nicht aktuell“ zusätzlich zum Papier-Hinweis da. Der Grundtakt der Rückruf-Zettel (30 Sekunden) beachtet eine 429-Wartezeit nicht (wie bisher). Voller Browser-Lauf nur in der CI.

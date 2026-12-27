# AP-298 · Doppeltipp bei „Quittieren“ und auf „Neue Bestellung“

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Vorschlag Jarvis (Rest aus AP-288)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Sichern
- **Rang:** 2.95429 — Risiko: Eine ungesehen quittierte Bestellung fällt niemandem auf, eine ungesehen angelegte geht sofort in die Küche
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** 2026-12-27

## Ziel

> Als Annahme-Kraft will ich, dass ein schneller zweiter Tipp nie etwas quittiert oder anlegt, das ich noch nicht gesehen habe, damit im Trubel keine Bestellung untergeht und keine falsche entsteht.

**Vorführung:** Sirat klickt beide Fälle am Rechner durch (unten).

## Einordnung

- **Berührt:** nichts ([FEST], [STACK] und [OFFEN] unberührt)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Anmeldung, Betreiber-App, Server

## Abnahmekriterien

- [x] Vorher gemessen: Beide Fälle treten im Browser auf (unten)
- [x] Ein Tipp auf „Quittieren“ quittiert nie eine Bestellung, die eben erst nachgerückt ist, auch wenn der Server langsam antwortet oder der Finger auf die nächste Zeile zielt
- [x] Wer die nächste Bestellung sieht und dann tippt, wird nicht gebremst: Rund zwei Tipps je Sekunde quittieren jede
- [x] Trifft beim „Ändern“ eine neue Bestellung ein, zählen schnelle Tipps auf „+“ trotzdem alle
- [x] Auf „Neue Bestellung“ legt der zweite Tipp auf „Weiter: Kunde“, „Fertig“, „Übernehmen“, „Weiter aufnehmen“ oder „Verwerfen“ nichts an; schnelles „+“ zählt weiter jeden Tipp
- [x] `pnpm check:throwaway` grün; Prüfer ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skills `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-testlauf` | Messen, Tests, Umbau |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Umbau, ohne Vorwissen |

## Schritte

1. Beide Fälle im Browser messen, vier Fenstergrößen.
2. Tests, rot.
3. Den vorhandenen Schutz (`use-tap-pause.ts`) erweitern und an beiden Stellen einsetzen.
4. Prüfen lassen, volle Kette, Entwurf.

## Arbeitszyklus

- [x] 1 · Planen — Teil des Verbesserungsprogramms, von Sirat freigegeben am 2026-12-23
- [x] 2 · Testen zuerst — Tests am alten Stand rot, aus dem richtigen Grund, auch der Browser-Test mit liegendem Finger
- [x] 3 · Bauen — alle Oberflächen-Tests grün
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect` ohne Blocker; ihre Funde sind eingearbeitet oder stehen unter „Reste“
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (33.343 Tests); alle Browser-Tests der Annahme-App gefahren, danach die geänderten Dateien am Endstand; der volle Browser-Lauf am Endstand kommt von GitHub
- [x] 6 · Vorführen und Sichern — zusammen mit AP-288 von Sirat am 2026-12-27 ohne Vorführung abgeschlossen

## Braucht von Sirat

- Vorführung (Schritte unten) und Merge. Dieser Zweig enthält AP-288 mit; [Flovu#426](https://github.com/sirat111/Flovu/pull/426) allein besteht die Browser-Tests auf GitHub nicht, weil dort die Skripte noch schneller tippen, als der Schutz zulässt

## Ergebnis

**Gemessen** (Fingertipps im Browser, vor dem Umbau):

- **„Quittieren“:** In der Leiste „Jetzt“ quittierte der zweite Tipp bei allen vier Breiten (1280, 1138, 800, 390) die nächste Bestellung mit, in der Spalte bei 1138. Antwortet der Server langsam, liegen zwischen den Tipps rund 0,7 Sekunden; dafür reichte der Schutz aus AP-288 nicht.
- **„Neue Bestellung“:** Fehlt der Bestellung nichts, legte der zweite Tipp sie ungesehen an: bei 1138 nach „Weiter: Kunde“, „Fertig“, „Übernehmen“ und „Weiter aufnehmen“, bei 1280 nach „Weiter: Kunde“ und „Fertig“. Hochkant und am Handy nicht.

**Umgebaut**, alles in `apps/web-staff`: Der Schutz aus AP-288 gilt jetzt auch hier, es gibt keinen zweiten. Er lässt an derselben Stelle einen Tipp aus, der dem vorigen binnen 0,4 Sekunden folgt oder binnen 0,3 Sekunden kommt, nachdem dort etwas Neues aufging. Rückt eine Bestellung nach oder verschiebt ein Rückruf die Spalte, zählt 0,3 Sekunden lang kein Tipp auf „Quittieren“. Es zählt, wann der Finger aufsetzt: Wer schon drückt, während die nächste Bestellung nachrückt, quittiert sie beim Abheben nicht (im Browser nachgestellt, vorher passierte das). Alles andere, Tastatur und Bedienhilfen wirken sofort.

**Browser-Tests:** Skripte tippen schneller als Menschen; rund ein Dutzend Dateien löst den Schritt vor einem Tipp an derselben Stelle jetzt mit der Taste aus. Geprüft ist an allen Tests der Annahme-App, dass dabei kein Tipp verloren ging, den ein Mensch so machen würde.

**Grenze:** Antwortet der Server langsam, rückt die nächste Bestellung spät nach; ein Tipp gleich danach zählt dann nicht und muss wiederholt werden. „Nie ungesehen“ geht vor „jeder Tipp zählt“.

### Vorführung

Start: `pnpm serve:callbacks:throwaway`, dann http://localhost:3000. Geräte-Code und PINs stehen im Terminal; alles erfunden.

1. Als Annahme anmelden → oben in „Jetzt“ schnell doppelt auf „Quittieren“ klicken: Eine Bestellung ist quittiert, die nächste steht da und wartet.
2. Zügig weiter quittieren, sobald die nächste dasteht: Jeder Klick zählt.
3. „Abholung“ → ein Gericht → Rufnummer → „Weiter: Kunde“ → Name → Reiter „Artikel“ → schnell doppelt auf „Weiter: Kunde“: Die Seite „Kunde“ steht da, nichts ist angelegt.
4. „Bestellung anlegen“ einmal klicken: Jetzt ist sie angelegt.

### Reste

- **Hinweise über der Spalte:** Erscheint dort ein Hinweis (etwa „nicht quittiert“), rutscht die Spalte, ohne dass der Schutz es merkt. Bestand schon vorher.
- **Takt am echten Server:** Braucht eine Bestellung vom Tipp bis zum Nachrücken der nächsten länger als etwa 0,2 Sekunden, geht bei ganz gleichmäßigem Tippen (alle 0,5 Sekunden) etwa jeder zweite Tipp verloren. Am Tablet beobachten.
- **Rückruf und Leiste:** Kommt oder geht ein Rückruf, zählt auch „Quittieren“ in der Leiste „Jetzt“ 0,3 Sekunden lang nicht, obwohl dort nichts rutscht. Geringe Wirkung.
- **Gerollte Seite:** Nach „Quittieren“ in der Leiste springt der Fokus auf „Neu laden“; auf einer gerollten Seite könnte sie dabei springen. Vermutet, bestand schon vorher.
- **Tastatur (als Nächstes sinnvoll):** Wer in der Spalte „Quittieren“ die Eingabetaste gedrückt hält, quittiert weiter eine nach der anderen; der Fokus springt mit. Am Tablet ohne Tastatur kommt das nicht vor.
- **Anmeldung:** Beim Wechsel von der Anmeldung in die Übersicht ist nur „Quittieren“ geschützt.
- **Von Hand offen:** am echten Tablet, je mit TalkBack, Schaltersteuerung und Sprachbedienung.

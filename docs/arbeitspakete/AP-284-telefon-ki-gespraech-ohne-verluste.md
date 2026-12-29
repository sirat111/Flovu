# AP-284 · Telefon-KI: Gespräch ohne stille Verluste

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, 2026-12-23)
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.99596 — Notwendigkeit: Ein Wunsch, den die KI annimmt und den niemand sieht, kostet das Restaurant den Gast
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-29

## Ziel

> Als Anrufer will ich, dass alles, was ich sage, in der Küche ankommt, oder dass die KI mir ehrlich sagt, dass es nicht geht, damit ich mich auf meine Bestellung verlassen kann.

Heute sagt die KI zu manchem „notiert“, obwohl es nirgends steht. Große Bestellungen liest sie nicht vor, und manche Gespräche enden mit einem Satz, der nicht zur Lage passt.

**Vorführung:** `pnpm demo:voice` mit einer erfundenen Karte: Notiz, große Bestellung in Teilen, Lieferung ohne Nummer, „doppelt Salami“. Danach ein echtes Testgespräch mit dem Test-Restaurant: Wunschzeit, Straße mit falscher Postleitzahl, zweiter Anruf.

## Einordnung

- **Berührt:** [FEST] Regeln 3, 5, 8, 9, 10, [FEST 14] (KI-Ansage unverändert) · [STACK] ADR 0068 (Nachtrag „Version 12“), ADR 0070 (Rufnummer) · FA-01 Schritte 5, 8a, 10
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Wunschzeit wirklich annehmen (AP-230 S7), Regel ab 31 Artikeln (AP-230 S6), unbekannte Extras als Notiz (AP-226), Weiterleiten an einen Menschen (AP-221)

## Abnahmekriterien

- [x] **Sicherheitsliste:** Ein Restaurant mit Punkt im Namen bekommt seinen Notfall-Agenten; beide Agenten benutzen dieselbe Liste; eine Rufnummer mit Punkten fällt auf — geprüft (Tests)
- [x] **Sonderwunsch:** steht in der Zusammenfassung, an der Bestellung und auf dem Bon; Wunschzeit sagt die KI ehrlich ab — geprüft (Tests)
- [x] **Große Bestellung:** bis 30 Artikel hört der Gast jedes Gericht vor dem Ja — geprüft (Tests)
- [x] **Postleitzahl:** passt sie nicht zur Straße, fragt die KI nach; der Gast hört sie vor dem Ja — geprüft (Tests)
- [x] **Keine Endlosschleife:** Kommt dieselbe Rückfrage zur Adresse zum fünften oder zu Name, Straße oder Ortsteil beim Angebot zum dritten Mal, endet das Gespräch ehrlich — geprüft (Tests)
- [x] **Schlusssätze:** je Lage ein eigener; keiner klingt nach geplatzter Bestellung, wenn es keine gab — geprüft (Tests)
- [x] **Ohne Nummer:** Bei Lieferung fragt die KI danach; ohne Angabe steht es an der Annahme — geprüft (Tests)
- [x] **Zweiter Anruf:** gleiche Nummer, gleiche Artikel binnen 15 Minuten ergibt einen Hinweis an der Annahme — geprüft (Tests)
- [x] **„Doppelt Salami“:** passender Satz — geprüft (Tests)
- [x] Jeder Punkt hat einen Test, der vorher rot war; die Handannahme ändert sich sonst nicht — geprüft (Tests)
- [x] Zwei-Restaurant-Tests und die volle Prüfkette grün — geprüft
- [ ] Echter Testanruf — nicht geprüft, läuft in AP-192 (V7)

## Neue Sätze zum Gegenlesen

Vom Server kommen Beträge, Orte und Namen; hier stehen Platzhalter in Klammern.

| Lage | Satz |
|---|---|
| Wunschzeit | „Eine Wunschzeit kann ich am Telefon gerade nicht annehmen. Passt es auch so schnell wie möglich?“ Nennt er noch einmal eine: „Eine Zeit kann ich leider nicht zusagen.“ |
| Sonderwunsch | „Das schreibe ich als Notiz dazu.“ In der Zusammenfassung: „Notiz: (Wunsch).“ Auch „ich habe nur einen Fünfziger“ wird so notiert. Sagt er, er habe schon bezahlt: „Das kann ich hier leider nicht vermerken.“ |
| Große Bestellung | „Ich lese Ihnen die Bestellung in Teilen vor: (Gerichte). Stimmt das so weit?“ Dann: „Weiter geht es mit (Gerichte). Stimmt das so weit?“ Am Ende: „Insgesamt (Zahl) Artikel …“ mit der Summe. Nur wenn selbst sechs Teile nicht reichen: „Beilagen, Extras und Weggelassenes sind notiert, aber nicht einzeln vorgelesen“ |
| Postleitzahl bestätigen | „Wir liefern nach (Ort), Postleitzahl 9 9 9 0 1.“ In der Zusammenfassung: „Postleitzahl …“, Ziffer für Ziffer |
| Straße passt nicht zur Postleitzahl | „Die Straße kenne ich nur unter der Postleitzahl (Ziffern). Welche Postleitzahl stimmt?“ Bei mehreren: „Die Straße kenne ich nur unter anderen Postleitzahlen. Wie ist die Postleitzahl?“ |
| Keine Nummer übermittelt | „Unter welcher Rufnummer erreichen wir Sie, falls wir Sie nicht finden?“ Unverständlich: „Die Rufnummer habe ich leider nicht richtig verstanden. Nennen Sie sie mir bitte noch einmal?“ In der Zusammenfassung: „Rufnummer (Ziffern)“ oder „ohne Rufnummer“ |
| Gast nennt eine andere Nummer als die übermittelte | „Danke.“ In der Zusammenfassung: „Rufnummer die, von der Sie anrufen“ |
| Gast nennt eine Allergie | „Spuren kann ich leider nicht ausschließen. Eine Allergie oder Unverträglichkeit kann ich leider nicht an die Küche weitergeben.“ Der zweite Satz nur einmal je Gespräch; auf die reine Frage „Sind da Nüsse drin?“ bleibt es bei „Dazu habe ich leider keine Angabe.“ |
| „Doppelt Salami“ | „Ein Extra geht am Telefon nur einmal. Einmal extra Salami?“ Hat er es schon einmal: „Ein Extra geht am Telefon nur einmal.“ vor der Bestätigung |
| Gericht beim Ja ausverkauft | „Das ging leider nicht durch. Bestellt ist noch nichts, ich prüfe kurz, woran es liegt.“ Dann der Grund, etwa: „(Gericht) ist gerade leider nicht verfügbar. Was möchten Sie stattdessen?“ |
| Hinweise, die bisher ohne Frage endeten | „Die Adresse liegt nicht im Liefergebiet. Haben Sie eine andere Adresse, oder möchten Sie abholen?“ · „Der Mindestbestellwert ist (Betrag). Es fehlen noch (Betrag). Was darf es noch sein?“ · „Für die (2.) Position fehlt noch eine Auswahl. Was möchten Sie dazu?“ |
| Preis hat sich beim Ja geändert | „Der Preis hat sich gerade geändert, bestellt ist noch nichts.“ Danach die neue Zusammenfassung |
| Server gibt auf | „Hier komme ich leider nicht weiter. Sind Sie noch dran?“ Dann: „Ihre Bestellung kann ich am Telefon leider nicht abschließen. Es ist nichts bestellt. Bitte rufen Sie später noch einmal an. Auf Wiederhören!“ |
| Laden schließt im Gespräch | „(Nächste Öffnung.) Die Bestellung kann ich deshalb nicht mehr annehmen. Es ist nichts bestellt. Auf Wiederhören!“ |
| Gast will einen Menschen | „Einen Mitarbeiter kann ich Ihnen hier leider nicht geben. Bestellt ist in diesem Gespräch noch nichts. Bitte rufen Sie später noch einmal an. Auf Wiederhören!“ |
| Frage nach dem Essen | „Zu einer schon aufgegebenen Bestellung kann ich hier leider nichts nachsehen und nichts ändern. Durch diesen Anruf ändert sich an ihr nichts, und neu bestellt ist auch nichts. Auf Wiederhören!“ |
| Beschwerde | „Das tut mir leid. Eine Beschwerde kann ich hier leider nicht aufnehmen oder weitergeben. Bestellt ist in diesem Gespräch noch nichts. Bitte rufen Sie später noch einmal an. Auf Wiederhören!“ |
| Nicht verstanden | „Ich habe Sie leider nicht richtig verstanden und möchte nichts Falsches aufnehmen. Es ist nichts bestellt. Bitte rufen Sie noch einmal an. Auf Wiederhören!“ |

An der Annahme: „ohne Rufnummer“ und „vielleicht doppelt, wie (Bestellnummer)“, in der Zeile und oben in der Leiste.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis mit `fluvo-voice`, `fluvo-core-domain`, `konzept-gespraechsdesign` | Plan, Tests zuerst, Bau |
| 2 | `code-reviewer`, `voice-integrator`, `compliance-guard`, `silent-failure-hunter`, `react-reviewer`, `tenant-isolation-guard`, `security-reviewer` | Prüfung ohne Vorwissen |

## Schritte

Reihenfolge nach Nutzen: Sicherheitsliste → Sonderwunsch und Wunschzeit → große Bestellung → Postleitzahl → Schleifen → Schlusssätze → ohne Nummer → zweiter Anruf → „doppelt“.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Umfang und Grenzen, Sirats Freigabe vom 2026-12-23
- [x] 2 · Testen zuerst — je Punkt eigene Tests, vorher rot; ebenso je Fund der Prüfer
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — durch die Prüfer aus „Team“ (ohne Vorwissen), Blocker: keine offen
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am ersten Commit; der Allergie-Satz danach nur gezielt (5.369 Tests, Typen, Lint). Kette: 1.011 Testdateien ohne Datenbank, 686 mit Datenbank; `pnpm audit --prod` ohne Fund; Abdeckung nicht gemessen; voller Browser-Lauf nur in der CI
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 ohne Vorführung abgeschlossen; nicht geprüft: echtes Gespräch bei Retell, die Testanrufe laufen gesammelt in AP-192 (V7); die neuen Sätze liest Sirat dort gegen

## Braucht von Sirat

- Neue Sätze gegenlesen. „Bitte rufen Sie später noch einmal an“ führt oft wieder zur KI; einen anderen Weg zu einem Menschen gibt es heute nicht (Q4).
- **Anwalt (offen, Q120):** Wortlaut des Satzes zur Allergie, auch zusammen mit einem vorgelesenen „ohne Nüsse“. Vor echten Gästen fehlt außerdem noch das Angebot zu verbinden (AP-230).
- **Ausliefern in dieser Reihenfolge:** Telefon-KI aus, Server ausliefern, Vorlage 12 veröffentlichen, Telefon-KI an. Mit Vorlage 11 am neuen Server brechen Lieferungen ohne übermittelte Nummer ab. Läuft auf einem Tablet noch eine App von vor AP-257, zeigt es bei einem der zwei neuen Hinweise die Liste nicht, bis es sich erneuert: dann außerhalb der Öffnungszeit ausliefern.
- Vorführung und ein echtes Testgespräch nach dem Merge.

**Entschieden (Sirat, 2026-12-25)**

- **Allergien:** Nennt ein Gast eine Allergie, sagt die KI einmal je Gespräch, dass sie das nicht an die Küche weitergeben kann. Die KI notiert sie nicht (gesichert durch ihre Anweisung, nicht durch den Server), rät und verspricht nichts; der Gast entscheidet. Nennt er sie zum ersten Mal zusammen mit seinem Ja, geht es erst zurück in die Aufnahme, damit er den Satz vor dem Bestellen hört.
- **Rufnummer bei Abholung:** Gefragt wird nur bei Lieferung, eine genannte Nummer bleibt immer erhalten. FA-01 ist angepasst.

## Ergebnis

Alle neun Punkte sind gebaut. Die Handannahme ändert sich nur um die zwei Hinweise; „vielleicht doppelt“ steht auch an einer von Hand aufgenommenen Bestellung, weil den zweiten Anruf oft ein Mensch annimmt.

**Reste**

- Notfall-Agent, letzter Satz vor dem Auflegen: gebaut in [AP-289](AP-289-telefon-andrang.md).
- Nach zweimal „nicht verstanden“ darf die KI das Gespräch beenden, bevor der Server anbietet, das eine Gericht wegzulassen.
- Lehnt der Kern eine Bestellung nach dem Ja ab und der Gast legt auf, meldet das niemand.
- Nennt der Gast die Straße erst auf die Rückfrage des Angebots, wird sie nicht mehr gegen die Postleitzahl geprüft; vorgelesen werden beide.
- Die Notiz eines Gastes sieht auf dem Bon aus wie eine des Personals; „Gast sagt:“ wäre deutlicher (Druck-Modul).
- An der Annahme ist nicht zu sehen, ob eine Rufnummer übermittelt oder nur genannt ist.
- „Vielleicht doppelt“ vergleicht Gerichte, Größen und Mengen, nicht Extras und Notizen.
- Sagt der Gast „Ja“, macht eine Pause und nennt erst dann eine Allergie, kann schon bestellt sein, ohne dass er den Satz hört. Im Testgespräch ausprobieren, ebenso „Ja, aber denken Sie an die Allergie“, wenn sie schon besprochen war.
- Ob 30 Artikel in die Höchstdauer von 10 Minuten passen, zeigt erst ein echter Anruf.

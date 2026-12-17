# AP-221 · Anrufmanager KI V5: Rückruf-Zettel, Einwilligung, gemerkte Adresse

- **Status:** in Arbeit
- **Angelegt:** 2026-12-12 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-11 und 2026-12-12; B1, B5, B6, B7 und die Routen nach seinem Ja vom 2026-12-14. Anzeige in `apps/web-staff` nach seinem „Ja, so bauen“ vom 2026-12-14 zum Entwurf, ohne Ton und Zähler; Texte im Inhaber-Bereich nach seinem „Ja, bauen“ vom 2026-12-14
- **Phase:** Vorführen und Sichern
- **Rang:** 2.99594 — Notwendigkeit: ohne Zettel geht ein abgebrochenes Gespräch verloren (ADR 0018)
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-12 · **Fertig am:** —

## Ziel

> Als Mitarbeiter will ich sehen, wenn die KI nicht weiterkommt, damit ich zurückrufen kann.

Gebaut sind Server und Anzeige (V5.1 bis V5.5d): Die KI kann einen Rückruf-Zettel anlegen, er steht am Tablet unter „Zurückrufen“, lässt sich dort in eine neue Eingabe übernehmen oder erledigen und löscht sich nach seiner Frist. Im Inhaber-Bereich steht er in der Datenauskunft und wird mit „Alles löschen“ mitgelöscht. Die Retell-Vorlage ruft es noch nicht auf.

**Vorführung** (nur bei Code): `pnpm serve:callbacks:throwaway` startet die App mit drei offenen und einem erledigten Rückruf (erfundene Daten).

## Einordnung

- **Berührt:** [FEST] Regeln 1, 3, 5, 6, 7, 8 · [OFFEN] Q4, Q10 · [ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md), Nachträge zu ADR 0060, 0066 und 0070
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Durchstellen und zweite Nummer (Twilio, ADR 0067), Wortlaut der Einwilligungsfrage (Anwalt)

## Teilscheiben

| Nr. | Inhalt | Stand | Braucht |
|---|---|---|---|
| V5.1 | Zettel im Kern: anlegen, Bestellung anhängen, erledigen; Löschweg, Auskunft, Löschregister | gebaut | — |
| V5.2 | `escalate_to_human` auf dem Server, 503 bei unklarem Ausgang | gebaut | V5.1 |
| V5.3 | Einwilligung in `create_order` (K20), Fassung der Frage im Nachweis | gebaut | — |
| V5.4 | Gemerkte Adresse (K21): Die KI bekommt nur die Straße, ein Merkmal an `quote_order` genügt (B5); ein „Ja“ am Telefon ersetzt keine andere gemerkte Adresse (B7) | gebaut | — |
| V5.5a | Löschfrist in der täglichen Durchsicht (B1); fehlende Nummer einmal nachtragen (B6) | gebaut | — |
| V5.5b | Routen für Annahme und Inhaber: Zettel lesen, erledigen | gebaut | — |
| V5.5c | Anzeige in der Annahme | gebaut, vorgeführt 2026-12-14 | — |
| V5.5d | Texte im Inhaber-Bereich: 503 beim Löschen, Hinweis auf die Bestellnummer, Zettel in Auskunft, Datei und Löschblatt | gebaut, vorgeführt 2026-12-14 | — |
| V5.6 | Retell-Vorlage: Übergabe-Knoten, Frage „merken?“, Durchstellen | gesperrt | V5.5a bis c ausgeliefert; zweite Nummer; Vorlagen v3 und v4 gemergt |

**Anzeige (V5.5c):** Der Entwurf liegt im Prototyp, `annahme-uebersicht/index.html?state=rueckruf` (eigener Pull Request). Abschnitt „Zurückrufen“ zwischen Jetzt-Leiste und Bestellungen, Einzelheiten im Seitenblatt, „Erledigt“ mit fünf Sekunden „Rückgängig“. Über den Entwurf hinaus: ein Hinweis, wenn die Liste nicht abrufbar ist; eine Meldung nach der Übernahme, was nicht mitkam; ein zweites Übernehmen führt zur selben Eingabe. Wer vor Ablauf von „Rückgängig“ die Ansicht wechselt, den nächsten Zettel öffnet oder die App schließt, hat sich entschieden: „Erledigt“ geht dann sofort hinaus.

## Abnahmekriterien

- [x] Je Gespräch entsteht höchstens ein Zettel, auch bei zwei gleichzeitigen Aufrufen
- [x] Angehängt wird die Bestellung, sonst das gültige Angebot, sonst der Entwurf der KI; keine Notiz und keine Kennung, die die Karte nicht kennt
- [x] Schlechte Argumente der KI kosten nie den Zettel; die Logzeile sagt, dass etwas fehlt
- [x] Ist unklar, ob der Zettel steht, antwortet der Server 503 und meldet es
- [x] Nur ein Mensch kann einen Zettel erledigen
- [x] Löschen und Auskunft per Rufnummer oder Bestellung erfassen den Zettel; das Löschregister kennt ihn bis zum zweiten Ort
- [x] Am Telefon merkt sich flovu eine Adresse nur bei klarem Ja, Lieferung, übermittelter Nummer und bekannter Fassung der Frage; die Bestellung entsteht immer
- [x] Zwei Restaurants sehen nichts voneinander; kein Personendatum in Log oder Meldung
- [x] `pnpm check:throwaway` grün mit der endgültigen Migrationsnummer 0063
- [x] Sirat hat ADR 0074 entschieden (2026-12-14)
- [x] Ein Zettel verschwindet 7 Tage nach „erledigt“, spätestens 30 Tage nach Anlage, mit Eintrag im Löschregister; war er noch offen, gibt es eine Meldung
- [x] Von einer gemerkten Adresse verlässt den Server nur die Straße; Hausnummer, Postleitzahl, Ort, Etage und Name nie
- [x] Eine fehlende Rückrufnummer lässt sich genau einmal nachtragen, nur am offenen Zettel; die Datenbank erzwingt das
- [x] Ein „Ja“ am Telefon lässt eine andere gemerkte Adresse unverändert
- [x] Annahme und Inhaber lesen und erledigen nur die Zettel ihres Restaurants

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Gelöst mit der Live-Meldung ([AP-067](AP-067-live-meldung.md)): Der Zettel erscheint nach rund einer Sekunde |
| 2 | `fluvo-core-domain`, `fluvo-voice`, `fluvo-multi-tenant`, `fluvo-compliance` | Fachregeln beim Testen und Bauen |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

1. Schema, Migration und Datenbank-Regeln des Zettels
2. Kern-Befehle, Löschweg, Auskunft
3. `escalate_to_human` und Einwilligung im Modul `voice` und in der Route
4. Löschregister im Sicherungs-Container und im Nachhol-Befehl
5. Doku, Prüfung, Entwurfs-PR

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; Code-Ansage von Sirat am 2026-12-11/12 für die Teile ohne neue Entscheidung
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 46 Datenbank-, 30 Unit-Tests, weil die Befehle fehlten
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — sechs Prüfer ohne Vorwissen, dazu Nachprüfungen nach den Korrekturen und nach dem Zusammenführen mit `main`; kein Blocker, wichtige Funde mit Test behoben
- [x] 4 · Prüfen (V5.4 bis V5.5b) — fünf Prüfer ohne Vorwissen, kein Datenleck; Funde mit Test behoben (Herkunft der Adresse am Zettel, Hausnummer im Straßenfeld, Teiladressen, Deckel der Liste, fehlende Zwei-Restaurant-Tests)
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün mit Migration 0063 auf dem Stand von `main` samt AP-217 bis AP-220 (2026-12-13: 17.119 Unit-, 6.908 Datenbank-Tests). `pnpm audit --prod`: drei bekannte Meldungen (zwei mittel, eine niedrig) in `@fastify/static`, unverändert zu `main`
- [x] 5 · Verifizieren (V5.4 bis V5.5b) — `pnpm check:throwaway` grün mit Migration 0064 auf dem Stand von `main` (2026-12-14: 17.162 Unit-, 6.973 Datenbank-Tests); `pnpm audit --prod` unverändert
- [x] 4 · Prüfen (V5.5c) — vier Prüfer ohne Vorwissen, kein Blocker; behoben mit Test: Zettel führte zur Eingabe eines anderen Kunden, alter Stand blieb bei kurzen Besuchen unbemerkt, „unvollständig“ und Gründe zum Ort fehlten nach der Übernahme, Fokus ging verloren oder rollte die Seite
- [x] 5 · Verifizieren (V5.5c) — `pnpm check:throwaway` grün (17.292 Einheits-, 6.982 Datenbank-Tests), Browser-Tests `rueckrufe`, `uebersicht`, `heute`, `zurueck-blaetter`, `mehrere-eingaben`, `shell` 87 von 87; nicht geprüft: echtes Tablet, TalkBack, Kontrastdesign. Einmal fielen zwei Tests in `callback-ticket.db.test.ts` an der Sperrfrist von 650 ms, allein und im nächsten vollen Lauf grün
- [x] 6 · Vorführen und Sichern (V5.5c) — von Sirat vorgeführt und bestätigt am 2026-12-14
- [x] 4 · Prüfen (V5.5d) — vier Prüfer ohne Vorwissen, kein Blocker; behoben mit Test: „Alles zu dieser Rufnummer zeigen“ führte bei umgeleitetem Anruf zur Nummer des Restaurants, Blatt und Meldung versprachen bei einem bloßen Rückruf zu viel, Frist der Rückrufe und fehlende Gerichte waren nicht genannt, Vorleser hörte den alten Treffer nach dem Löschen noch einmal, Fokus ging bei gescheiterter Folgesuche verloren
- [x] 5 · Verifizieren (V5.5d) — `pnpm check:throwaway` grün (2026-12-14: 17.312 Einheits-, 6.982 Datenbank-Tests), Browser-Tests `inhaber-kundendaten` und `rueckrufe` 15 von 15; nicht geprüft: echtes Tablet, Vorleser von Hand
- [x] 6 · Vorführen und Sichern (V5.5d) — von Sirat bestätigt am 2026-12-14
- [ ] 6 · Vorführen und Sichern (V5.6) — noch nicht gebaut

## Braucht von Sirat

Entschieden am 2026-12-14: [ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md) mit allen Empfehlungen (B1 bis B7, Entwurf auf dem Zettel); Annahme und Inhaber sehen und erledigen Zettel; die Anzeige wird im Prototyp entworfen. Offen:

| Nr. | Frage | Empfehlung |
|---|---|---|
| 1 | Die Annahme fragt alle 30 Sekunden ab. Ein durchgestellter Anruf kann klingeln, bevor der Zettel erscheint; Studio E6 sagt, er liegt vorher am Tablet | Für den Start 30 Sekunden hinnehmen und in der Schulung sagen; „vorher“ erfüllt erst die Live-Meldung (AP-067), spätestens mit dem Durchstellen |
| 2 | Eine Kombi steht auf dem Zettel nur als Einzelgerichte | So lassen: Der Zettel sagt „Angaben unvollständig“, der Mensch fragt nach. Nachbauen nur, wenn es im Piloten stört |
| 3 | Ist der Zettel gelöscht, führt eine nur für den Rückruf genannte Nummer nicht mehr zur Bestellung desselben Gesprächs | Nummer nicht an die Bestellung kopieren. Gesucht wird dann über die Bestellnummer, und die Frist der Bestellung gilt. Mit dem Anwalt klären (Q10) |
| 4 | Übergibt die KI im selben Anruf ein zweites Mal, nachdem jemand den Zettel schon auf „erledigt“ getippt hat, steht auf der offenen Liste nichts, obwohl die KI einen Rückruf zusagt. Heute zeigt das nur eine Logzeile | Vor dem Übergabe-Knoten (V5.6) einen zweiten Zettel erlauben, wenn der erste erledigt ist |
| 5 | Die Liste der erledigten Zettel zeigt 7 Tage lang auch Entwurf und Adresse | So lassen: Nach einem Fehltipp auf „erledigt“ braucht der Mensch genau diese Angaben |
| 6 | Soll ein neuer Rückruf einen Ton geben, und wie erfährt es, wer gerade eine Bestellung eingibt? | Entschieden (Sirat 2026-12-16) und mit [AP-067](AP-067-live-meldung.md) gebaut: kurzer, eigener Ton und Zähler an der Leiste, in jeder Ansicht |
| 7 | Womit wird im Laden zurückgerufen? Am Tablet ohne Telefonfunktion bewirkt ein Tipp auf die Nummer nichts | Beim Piloten fragen. Der Entwurf zeigt die Nummer deshalb groß zum Abtippen |
| 8 | Ist die Bestellung zu einem Rückruf angelegt und niemand tippt „Erledigt“, sieht der Zettel unberührt aus; jemand könnte ein zweites Mal anrufen | Im Piloten beobachten. Nachbauen ließe sich „schon übernommen“ am Zettel; dafür müsste der Server die Übernahme kennen |
| 9 | „Rückgängig“ wartet nur bei Bedienung mit der Tastatur; mit Vorleser am Tablet bleiben fünf Sekunden (Barrierefreiheit, WCAG 2.2.1) | Am echten Tablet mit TalkBack prüfen; reicht es nicht, einen Weg „wieder öffnen“ bauen (berührt ADR 0074 B4) |

**An den Anwalt:** Frist · muss die Auskunft die gewünschten Gerichte nennen · Grund „Allergie“ als Gesundheitsdatum · Anrufer, die nie bestellt haben · Einwilligung am Telefon ohne Audio · Vorlesen der Straße.

## Ergebnis

Entsteht mit dem Abschluss. Für das Zusammenführen gilt:

- **Migration 0063** folgt lückenlos auf 0062 (AP-218), die auf `main` liegt.
- **Ausrollen:** Programm, Betreiber-Image und Sicherungs-Container gemeinsam ausliefern, bevor der erste Zettel entsteht; danach nicht auf eine Fassung davor zurückrollen (ADR 0074).
- **Mit AP-217 verbunden:** Der Suchschlüssel trägt die Ortsvorwahl, `setTenantAreaCode` stellt auch Zettel um, und die eigene Nummer des Restaurants ist keine Rückrufnummer.
- **Migration 0064** (Nummer einmal nachtragen) folgt auf 0063. V5.1 bis V5.3 sind seit 2026-12-14 auf `main`.
- **Abweichung vom Studio:** Der Satz zur gemerkten Adresse heißt „Soll es wieder an die Adresse {Straße} gehen?“, damit er auch mit „Am Markt“ stimmt (Studio S18: „in die …“).
- **Inhaber-Bereich:** Die Auskunft nennt von einem Rückruf nur die Zahl der Positionen und sagt das offen; ob die Gerichte hineinmüssen, klärt der Anwalt (Q10). Einen Rückruf ohne Rufnummer und ohne Bestellung findet die Suche nicht, die Seite nennt dafür die Frist.
- **Folgen für V5.6:** eigene Drossel für `escalate_to_human`, Meldung beim zweiten gescheiterten Versuch, Form des Entwurfs in der Vorlage; Einzelheiten in ADR 0074 „Folgen“.
- **Offen seit AP-220:** Von einer Kombi stehen die Gerichte auf dem Zettel, nicht die Kombi selbst; Zettel und Logzeile sagen dann, dass etwas fehlt (`incomplete`, `ticket_incomplete`).

# AP-221 · Anrufmanager KI V5: Rückruf-Zettel, Einwilligung, gemerkte Adresse

- **Status:** in Arbeit
- **Angelegt:** 2026-12-12 · **Zuletzt geändert:** 2026-12-12
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-11 und 2026-12-12, für die Teile ohne neue Entscheidung
- **Phase:** Vorführen und Sichern
- **Rang:** 2.99594 — Notwendigkeit: ohne Zettel geht ein abgebrochenes Gespräch verloren (ADR 0018)
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-12 · **Fertig am:** —

## Ziel

> Als Mitarbeiter will ich sehen, wenn die KI nicht weiterkommt, damit ich zurückrufen kann.

Diese Runde baut nur den Server (V5.1 bis V5.3): Die KI kann einen Rückruf-Zettel anlegen, und die Antwort auf „Adresse merken?“ wird am Telefon sauber festgehalten. Sichtbar wird davon noch nichts, und die Retell-Vorlage ruft es noch nicht auf.

**Vorführung** (nur bei Code): Erst mit V5.5 am Tablet. Bis dahin zeigen es die Datenbank-Tests und ein selbst signierter Funktionsaufruf.

## Einordnung

- **Berührt:** [FEST] Regeln 1, 3, 5, 6, 7, 8 · [OFFEN] Q4, Q10 · [ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md) (vorgeschlagen), Nachträge zu ADR 0060, 0066 und 0070
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Durchstellen und zweite Nummer (Twilio, ADR 0067), Wortlaut der Einwilligungsfrage (Anwalt)

## Teilscheiben

| Nr. | Inhalt | Stand | Braucht |
|---|---|---|---|
| V5.1 | Zettel im Kern: anlegen, Bestellung anhängen, erledigen; Löschweg, Auskunft, Löschregister | gebaut | — |
| V5.2 | `escalate_to_human` auf dem Server, 503 bei unklarem Ausgang | gebaut | V5.1 |
| V5.3 | Einwilligung in `create_order` (K20), Fassung der Frage im Nachweis | gebaut | — |
| V5.4 | Gemerkte Adresse (K21) | offen | ADR 0074 B5; V11 und V12 gemergt |
| V5.5a | Löschfrist für Zettel in der täglichen Durchsicht | offen | ADR 0074 B1 |
| V5.5b | Routen: offene Zettel lesen, erledigen | offen | Frage 6 |
| V5.5c | Entwurf im Prototyp, dann Anzeige in der Annahme und in der Auskunft des Inhabers | offen | Sirat sieht den Entwurf |
| V5.6 | Retell-Vorlage: Übergabe-Knoten, Frage „merken?“, Durchstellen | gesperrt | V5.5a bis c ausgeliefert; zweite Nummer; Vorlagen v3 und v4 gemergt |

**Anzeige (Vorschlag für V5.5c, Design-System „Fokus“):** offene Zettel als eigener Abschnitt über der Bestellliste, mit Zähler. Karte mit Grund, Uhrzeit, Nummer als Anruf-Link, aufklappbarem Entwurf, „In Annahme übernehmen“, „Erledigt“. Zustände: offen · ohne Nummer · mit Bestellung statt Entwurf · Angaben unvollständig · erledigt (Liste der letzten) · kein Netz. Fester Hinweis am Entwurf: „Sonderwünsche sind nicht übernommen – bitte nachfragen.“

## Abnahmekriterien

- [x] Je Gespräch entsteht höchstens ein Zettel, auch bei zwei gleichzeitigen Aufrufen
- [x] Angehängt wird die Bestellung, sonst das gültige Angebot, sonst der Entwurf der KI; keine Notiz und keine Kennung, die die Karte nicht kennt
- [x] Schlechte Argumente der KI kosten nie den Zettel; die Logzeile sagt, dass etwas fehlt
- [x] Ist unklar, ob der Zettel steht, antwortet der Server 503 und meldet es
- [x] Nur ein Mensch kann einen Zettel erledigen
- [x] Löschen und Auskunft per Rufnummer oder Bestellung erfassen den Zettel; das Löschregister kennt ihn bis zum zweiten Ort
- [x] Am Telefon merkt sich flovu eine Adresse nur bei klarem Ja, Lieferung, übermittelter Nummer und bekannter Fassung der Frage; die Bestellung entsteht immer
- [x] Zwei Restaurants sehen nichts voneinander; kein Personendatum in Log oder Meldung
- [ ] `pnpm check:throwaway` grün mit der endgültigen Migrationsnummer 0063 (erst möglich, wenn 0062 aus AP-218 auf `main` liegt)
- [ ] Sirat hat ADR 0074 entschieden

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Teilscheiben, ADR 0074 |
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
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün mit vorläufiger Migrationsnummer 0062 (17.003 Unit-, 6.756 Datenbank-Tests); mit 0063 noch nicht möglich. `pnpm audit --prod`: drei bekannte Meldungen (zwei mittel, eine niedrig) in `@fastify/static`, unverändert zu `main`
- [ ] 6 · Vorführen und Sichern — mit V5.5 am Tablet

## Braucht von Sirat

Angefragt am 2026-12-12; Begründungen in [ADR 0074](../decisions/0074-rueckruf-zettel-im-kern.md).

| Nr. | Frage | Empfehlung |
|---|---|---|
| 1 | Löschfrist eines Zettels (B1, Anwalt bestätigt) | 7 Tage nach „erledigt“, spätestens 30 Tage nach Anlage |
| 2 | Speichern, wer „erledigt“ getippt hat (B2) | nein, nur der Zeitpunkt |
| 3 | Zettel als Ereignis im Bestellbuch (B3) | nein; die Annahme fragt alle 30 s nach |
| 4 | Erledigten Zettel wieder öffnen (B4) | nein |
| 5 | Gemerkte Adresse: Kennung oder einfaches Merkmal (B5) | Merkmal, der Server schlägt selbst nach |
| 6 | Wer sieht und erledigt Zettel | Annahme und Inhaber |
| 7 | Entwurf auf dem Zettel, obwohl FA-03 nur Nummer, Anliegen und Zeit nennt | ja, dem Studio folgen; FA-03 nachziehen |
| 8 | Fehlende Rückrufnummer beim zweiten Aufruf nachtragen (B6) | ja, einmal, vor V5.6 |
| 9 | „Ja“ am Telefon ersetzt eine andere, schon gemerkte Adresse (B7) | nein, gefälschte Anrufernummern wären sonst ein Einfallstor |
| 10 | Anzeige wie oben vorgeschlagen im Prototyp entwerfen | ja, als nächster Schritt |

**An den Anwalt:** Frist · Grund „Allergie“ als Gesundheitsdatum · Anrufer, die nie bestellt haben · Einwilligung am Telefon ohne Audio · Vorlesen der Straße.

## Ergebnis

Entsteht mit dem Abschluss. Für das Zusammenführen gilt:

- **Migration 0063** darf erst nach 0062 (AP-218) nach `main`; 0061 (AP-217) liegt schon dort. Geprüft wurde sie lokal vorübergehend als 0062; bis dahin kann die CI im Zweig nicht grün sein. Danach Snapshot 0063 auf den von 0062 stellen (`prevId` und Inhalt).
- **Ausrollen:** Programm, Betreiber-Image und Sicherungs-Container gemeinsam ausliefern, bevor der erste Zettel entsteht; danach nicht auf eine Fassung davor zurückrollen (ADR 0074).
- **Mit AP-217 verbunden:** Der Suchschlüssel trägt die Ortsvorwahl, `setTenantAreaCode` stellt auch Zettel um, und die eigene Nummer des Restaurants ist keine Rückrufnummer.
- **Offen für V5.5b:** Bricht eine Löschung ab, weil gerade eine Bestellung auf den Zettel kam, sieht der Inhaber heute einen Serverfehler; ein neuer Versuch klappt.
- **Folgen für V5.6:** eigene Drossel für `escalate_to_human`, Meldung beim zweiten gescheiterten Versuch, Form des Entwurfs in der Vorlage; Einzelheiten in ADR 0074 „Folgen“.
- **Nach AP-220 anzupassen:** Eine Kombi aus dem Angebot fehlt auf dem Zettel; die Logzeile trägt dann `ticket_incomplete`.

# AP-223 · Betreiber-Bereich: im Betrieb eines Kunden handeln (S2 · Schreiben und Zuschreibung)

- **Status:** in Arbeit
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-16
- **Phase:** Verifizieren
- **Rang:** 5.62 — Risiko: Handlungen des Betreibers landen im unveränderlichen Event-Log eines Kunden
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-16 · **Fertig am:** —

## Ziel

> Als Betreiber will ich im Betrieb eines Kunden handeln, damit ich beim Bedienen helfen kann und jede meiner Handlungen als Betreiber erkennbar bleibt.

Baut auf [AP-222](AP-222-betreiber-kundenzugriff.md) auf. Der Riegel „nur lesen“ wird zur Sperrliste aus [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md) Punkt 3.

**Vorführung** (nur bei Code): `pnpm serve:betreiber:throwaway`, hineingehen, eine Bestellung anlegen. Sirat findet sie im Verlauf als Handlung des Betreibers und sieht in der Ansicht des Inhabers, wann der Betreiber im Betrieb war. Eine gesperrte Handlung (PIN setzen) wird abgewiesen.

## Einordnung

- **Berührt:** [FEST] Regel 6, Regel 7 · [STACK] ADR 0075, ADR 0069, ADR 0071 · [OFFEN] Q116, Q112
- **Business Brain:** wie AP-222
- **Nicht Teil dieses Pakets:** „Verlassen“-Knopf, Notweg (AP-224); Nutzung an echten Kundendaten vor der Antwort auf Q116

## Abnahmekriterien

- [x] Jede Handlung des Betreibers steht im Event-Log mit Akteur `operator:<Konto-ID>`, nie als Person des Restaurants
- [x] Beginn und Ende des Zugriffs stehen als `operator.entered` und `operator.left` im Event-Log des Restaurants; der Inhaber sieht sie — geprüft über Tests und Vorführ-Skript, im Browser nicht angesehen
- [x] Jede Handlung der Sperrliste wird am Server abgewiesen, je Handlung ein Test
- [x] Eine ändernde Route ist für den Betreiber nur mit ausdrücklicher Freischaltung offen; ein Test vergleicht die freigeschalteten Routen mit der beschlossenen Liste
- [ ] Der Weg „Zugriff beenden“ bleibt für die Betreiber-Sitzung erreichbar — ungeprüft: die Route kommt mit AP-222 und liegt noch nicht auf `main`; ihre Zeile im Listen-Test folgt beim Nachziehen
- [x] Zwei-Tenant-Test: Ein Zugriff für Restaurant A schreibt nichts in Restaurant B (Schreiben und Lesen)
- [ ] `pnpm check` grün — alle Teile grün auf demselben Stand, aber in zwei Läufen; der Lauf nach dem Nachziehen von `main` steht aus

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Inventar der ändernden Routen, Schritte |
| 2 | `tdd-guide`, Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst je Schritt |
| 3 | `code-reviewer`, `security-reviewer` | jeder Schritt |
| 4 | `type-design-analyzer` | Schritt 1 und 3: Akteur, Ereignisarten, Formen des Inhaber-Protokolls |
| 5 | `tenant-isolation-guard`, `silent-failure-hunter` | Schritt 2 und 3: Freischaltungen, zwei Protokolle bei Teilausfall |
| 6 | `database-reviewer`, `compliance-guard` | Schritt 3: Einträge ohne Gästedaten, Abfrage des Inhaber-Protokolls |
| 7 | `react-reviewer`, `a11y-architect` | Schritt 1 und 3: Beschriftungen und Ansicht des Inhabers |
| 8 | `architect`, `doc-updater` | Nachtrag zu ADR 0075, Ereignis-Liste in der Doku |

## Schritte

Drei Schritte. Schritt 1 und 2 bauen auf dem heutigen `main`, Schritt 3 hängt an der Naht, die AP-222 gleichzeitig ändert. Keine Migration: Akteur und Ereignisart sind freier Text, das Inhaber-Protokoll liest Einträge ohne Bestellung schon über den vorhandenen Index.

1. **Akteur.** `operator:<Konto-ID>` in `ActorSchema`, Art `operator` in `HistoryActorKindSchema` und in der Präfix-Tabelle, alles in einem Zug, sonst werfen die Lesewege. `actorOf` liefert den Betreiber-Akteur. Lesewege geben für ihn weder Name noch Rolle heraus. Beschriftung „Betreiber“ im Verlauf, im Inhaber-Protokoll und in den Tageszahlen. Tests: Schema nimmt den Akteur an und weist Fremdes ab; `actorOf`; Verlauf und Inhaber-Protokoll mit gespeichertem Betreiber-Akteur liefern Art `operator` ohne Namen.
2. **Freischaltung statt Riegel.** Der Standard im Sitzungs-Hook bleibt: jede ändernde Anfrage der Betreiber-Sitzung wird abgewiesen. Die erlaubten Routen werden einzeln freigeschaltet (`operatorAccess: 'allow-write'`); die Sperrliste aus ADR 0075 Punkt 3 bleibt ohne Freischaltung und bekommt je Handlung einen Test. Ein Test zählt alle registrierten ändernden Routen und vergleicht die freigeschalteten mit der beschlossenen Liste. Tests gegen echtes PostgreSQL: die Bestell-Handlungen einzeln und je Pflege-Bereich mindestens eine Handlung schreiben als `operator:<Konto-ID>`; keine Route bildet einen Akteur an `actorOf` vorbei. Zwei Befehle brauchen heute eine Person als Urheber (Feiertag für Angebote, Schließtag); der Test je Route zeigt, ob sie für den Betreiber gehen, sonst bleiben sie gesperrt und stehen im Nachtrag.
3. **Einträge für den Inhaber.** Ereignisarten `operator.entered` und `operator.left` am Ende der Liste in `packages/schemas/src/order-event.ts`. Neuer Kern-Befehl schreibt sie ohne Bestellung, ohne Payload, mit Akteur `operator:<Konto-ID>`. Neue Datei `apps/api/src/restaurant-access-log.ts` ruft ihn unter `withTenant` (nicht im Ordner `staff-access`, der ohne Datenbankzugriff bleibt); `app.ts` setzt ihn hinter den Schreiber des Betreiber-Protokolls, die Typen der Naht bleiben. Beginn: scheitert einer der beiden Einträge, entsteht kein Zugriff; scheitert der Eintrag beim Restaurant, bekommt das Betreiber-Protokoll ein Ende als Ausgleich. Ende: beide Einträge werden versucht, ein Fehlschlag wird gemeldet und hält nichts auf. Inhaber-Protokoll: beide Arten samt Anzeige in `apps/web-staff`. Tests: Zwei-Tenant (Einträge und Bestellung nur in A), Einträge ohne Gästedaten im Inhaber-Protokoll, Beginn ohne schreibbaren Eintrag ergibt keinen Zugriff, `operator-isolation` unverändert. Vorführ-Skript um eine Bestellung als Betreiber erweitert.

Dateien, die andere Sitzungen gleichzeitig ändern: `apps/api/src/app.ts` (AP-222, AP-067), `packages/schemas/src/order-event.ts` und `apps/web-staff/src/today/history-labels.ts` (AP-229). Nicht angefasst werden `session-store.ts`, `sweep-loop.ts`, `live-access.ts`, `customer-access-audit.ts` (AP-224), `plugins/security-headers.ts` und `packages/core/src/operator-auth/` (AP-222). Vor dem Pull Request: `origin/main` nachziehen, Feld `restaurantOrigin` aus AP-222 in den Tests ergänzen, Prüfkette erneut.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, 2026-12-16), **Sirat hat freigegeben** am 2026-12-16
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Schema wies den Akteur ab, `actorOf` warf, keine Route war freigeschaltet, Lesewege ließen die Zeile fallen; Ereignisarten, Kern-Befehl, Schreiber und Bereich im Inhaber-Protokoll fehlten; Kombi-Wahl des Betreibers wurde abgewiesen. Schon grün waren die Tests der Sperrliste und der Personen-Ausnahmen, weil der Stand sie erfüllt
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; 64 Routen freigeschaltet, 17 gesperrt; vier Alt-Tests hielten „der Betreiber ändert nichts“ fest und prüfen jetzt eine weiterhin gesperrte Handlung bzw. genau die Einträge zum Zugriff (Anforderung geändert)
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `type-design-analyzer`, `compliance-guard`, `react-reviewer`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine. Behoben nach Test zuerst: Fehler des Restaurant-Protokolls ist benannt und trägt den Fehlercode der Datenbank bis in die Meldung; Beginn-Fehlschlag durch die ganze App geprüft; Lesen über die Restaurant-Grenze geprüft; Akteur-Präfixe aus einer Quelle. Nachprüfung der Nachbesserung ohne Blocker
- [ ] 5 · Verifizieren — `/verify`: Standards (`pnpm check:throwaway`: im vollen Lauf alles grün bis auf 3 Datenbank-Tests der Telefon-KI unter Last; der ganze Datenbank-Teil danach allein grün) · Sicherheit (`security-reviewer` ohne Blocker, keine Geheimnisse, `pnpm audit --prod`: eine mittlere Lücke in `semver` über `fastify`, nicht aus diesem Paket) · Abdeckung (Akteur, `createOrder`, Mandantentrennung, Event-Log je mit Tests; von Hand geprüft, `pnpm test:coverage` nicht gelaufen). Offen: ein voller grüner Lauf nach dem Nachziehen von `main`. Commit auf Sirats Ansage vom 2026-12-16 auf diesem Stand
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-12-16.

- Code-Ansage und Freigabe des Pakets: erteilt am 2026-12-16
- Bau-Platz: Sirat hat am 2026-12-16 angesagt, AP-223 und AP-224 neben den laufenden Paketen parallel zu bauen; damit sind bewusst mehr als zwei Pakete `in Arbeit` (ADR 0018)
- Planfreigabe: erteilt am 2026-12-16, samt Bauform, Freischaltungen und Ansicht des Inhabers wie empfohlen
- Bauform: Standard bleibt „abgewiesen“, erlaubte Routen werden einzeln freigeschaltet (statt alles offen und einzelne gesperrt)
- Freischaltungen je Gruppe, entschieden wie in Klammern:
  - Bestellungen anlegen, weiterschalten, quittieren, ändern, stornieren, Notiz, Zeit, Adresse nachtragen (ja)
  - Pflege von Karte, Angeboten, Liefergebiet, Abholzeit, Öffnungszeiten (ja)
  - Suche und Vorschau, die nichts ändern: Bestellsuche, Vorschau der Summe, Kartensuche, Straßensuche (ja; ohne sie lässt sich keine Bestellung anlegen)
  - Nachdruck, Entscheidung zum Nachdruck, geänderter Bon (ja)
  - Kontaktdaten des Restaurants ändern; Hinweis auf unvollständig gespeicherte Bestellung als gesehen markieren (ja)
  - Kundensuche in der Annahme (nein, bis Q116 beantwortet ist)
  - Auskunftssuche zu Kundendaten (nein; gehört zu den Betroffenenrechten)
  - Schicht beginnen und beenden, Fehler-Meldeweg (nein; beide brauchen eine Person oder ein Gerät des Restaurants)
- Ansicht des Inhabers: eigener Bereich „Betreiber-Zugriff“ im Inhaber-Protokoll
- Feiertage für Angebote (eintragen, entfernen) bleiben gesperrt: Der Kern verlangt dort eine Person des Restaurants als Urheber; das zu ändern bräuchte eine Migration
- Kombis: beantwortet am 2026-12-16 — der Betreiber darf bei einer Bestellung Kombis wählen wie Personal und Telefon-KI (eine Kombi ist ein Preis der Karte)
- Personen-Ausnahmen: beantwortet am 2026-12-16 — Gesamtpreis von Hand, Mindestbestellwert erlassen und Straße oder Hausnummer offen lassen bleiben einer Person des Restaurants vorbehalten ([FEST 11])
- Antwort des Anwalts auf Q116, bevor der Schalter in Produktion angeht (wie AP-222)
- Vorführung über `pnpm demo:betreiber:throwaway` (Abschnitte zum Betreiber-Zugriff); im Browser erst, wenn AP-222 auf `main` liegt
- Ansage für Commit, Push und Pull Request; Reihenfolge beim Zusammenführen: AP-222, dann AP-223, dann AP-224
- Symbol im Inhaber-Protokoll: der Bereich „Betreiber-Zugriff“ benutzt das Schild, das schon für Kundendaten steht; ein eigenes wäre eine Entscheidung im Design-System

## Ergebnis

Gebaut, geprüft und auf dem Zweig committet (nicht gepusht); die Vorführung und der Lauf auf aktuellem `main` stehen aus.

- Der Betreiber handelt im Betrieb als `operator:<Konto-ID>`; Verlauf, Inhaber-Protokoll und Tageszahlen zeigen „Betreiber“ ohne Name.
- Standard „abgewiesen“ mit Freischaltung je Route: 64 Routen offen, 17 gesperrt; lesende Routen sind pauschal offen und verändern nichts (durchgesehen 2026-12-16).
- Beginn und Ende stehen im Ereignis-Protokoll des Restaurants und im Inhaber-Protokoll, Bereich „Betreiber-Zugriff“. Keine Migration.
- Entscheidungen im Nachtrag 2026-12-16 zu [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md).

Offene Reste:

- „begonnen“ ohne „beendet“ ist möglich (Neustart, gescheitertes Ende); ein Abgleich der Paare gehört zu AP-224.
- Die Logzeile beim gescheiterten Ende nennt im Text nur das Betreiber-Protokoll; welches betroffen war, sagt die Fehlerklasse (Datei gehört AP-224).
- Kein Test fängt eine künftige lesende Route mit Nebenwirkung.
- Mehrere Betreiber-Konten ergäben mehrere Zeilen „Betreiber“ in den Tageszahlen.

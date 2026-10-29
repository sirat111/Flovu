# AP-070 · Bestellung von Hand (Oberfläche) gegen createOrder

- **Status:** in Arbeit
- **Angelegt:** 2026-10-27 · **Zuletzt geändert:** 2026-10-28
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** Teil D1 · 6 Sichern (verifiziert 2026-10-29, Vorführung angenommen bis auf Mindestwert-Ausnahme → D1b) · danach D1b, D2, E
- **Rang:** 2.89 — Notwendigkeit: erste Seite, auf der die Annahme selbst eine Bestellung aufnimmt; baut auf AP-069
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-27 · **Fertig am:** —

## Ziel

> Als Aushilfe am Tresen will ich am Tablet eine Bestellung von Hand aufnehmen — Lieferung, Abholung oder Mitnehmen — und dabei Summe, Liefergebiet und Mindestwert sofort vom Server sehen, damit ich dem Anrufer verlässliche Beträge nenne und die Bestellung genau einmal angelegt wird.

Die Seite „Neue Bestellung“ nutzt die Lesewege aus AP-069 (Karte, Suche, Orte, Straßen, Vorschau) und legt über `POST /api/orders` (`createOrder`) an. Das Tablet rechnet nie selbst einen Betrag.

**Vorführung** (je Teil-Scheibe): am Tablet gegen den echten Server mit erfundenen Testdaten — siehe Plan.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang), Regel 5 (Beträge vom Server), Regel 8 (keine Personendaten in Logs/URLs), Regel 9 (eine Speisekarte) · [STACK] ADR 0013 (Internetausfall: Papier statt Warteschlange im Piloten), 0029 (Straßenliste/ODbL), 0032 (Design-System „Fokus“), 0034, 0037, 0038, 0040 · [OFFEN] Q48, Q57, Q62, Q63, Q69, Q70
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Bon-Druck (AP-002/Druckmodul), Anlage ohne Netz (ADR 0013), Lieferzeit-/Abholzeit-Raster (AP-073), Ändern/Stornieren (AP-071), gemerkte Kunden, Gesamtpreis von Hand, „trotzdem liefern“ (Q48), Öffnungszeit für Abholung/Mitnehmen (L54, eigenes Server-Paket)

## Abnahmekriterien

- [ ] Abholung, Mitnehmen und Lieferung lassen sich am Tablet aufnehmen und anlegen; die Bestellung erscheint in der Übersicht.
- [ ] Zeilensummen, Warenwert, Gebühr, Fehlbetrag und Summe kommen nur vom Server — mit Test, der absichtlich abweichende Server-Zahlen anzeigt; ohne aktuelle Vorschau steht kein Euro-Betrag als Summe da.
- [ ] Genau eine Bestellung auch bei Netzabbruch nach dem Absenden (e2e mit verlorener Antwort).
- [ ] Jede Ablehnung beim Anlegen ist sichtbar und führt zum betroffenen Feld oder zur betroffenen Position.
- [ ] Ohne Netz: Hinweis „auf Papier aufnehmen“, keine Summe, keine Anlage-Anfrage.
- [ ] OpenStreetMap-Quellenhinweis sichtbar unter dem Adressfeld, sobald Straßenvorschläge angezeigt werden.
- [ ] WCAG 2.2 AA: axe hell/dunkel je Zustand, Tastatur-Durchgang, 320/360/800 px, Vorleser-Durchgang von Hand.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung je Teil bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan, Gegenprüfung (T1, Idempotenz, Skill-Abgleich) |
| 2 | Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility` | Bausteine, Offline-Muster, Barrierefreiheit |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter` | Prüfung ohne Vorwissen (ohne DB-Tests) |
| 5 | `security-reviewer`, `compliance-guard` | Anlage-Body, Schlüssel, Name/Rufnummer/Adresse, ODbL-Hinweis |
| 6 | `doc-updater`, `code-erklaerer` | Sichern |

## Plan (Phase 1, 2026-10-27)

Erstellt von `planner`, gegengeprüft von `architect` (kein [FEST]/[STACK]-Verstoß; Anpassungen eingearbeitet). Teil-Scheiben nacheinander, je ein PR, Barrierefreiheit in jedem Teil:

| Teil | Inhalt | Vorführung |
|---|---|---|
| 0 | Testdaten ergänzen (mehrere Zonen, Ort mit Ortsteil, Mindestwert, Extras, Artikel „aus“) — erkennbar erfunden | `pnpm seed` liefert alle Fälle · Teil A: `pnpm check` grün 2026-10-27 (2153 Unit/Web, 1228 DB), `pnpm test:e2e` 85/85 grün; kein Browser-Speicher, keine Konsolen-Ausgabe im neuen Code; offen von Hand: Vorleser-Durchgang (NVDA), Tablet in der Sonne für die Vorführungen |
| A | Seite `/neu` (Kopfknöpfe Lieferung/Abholung/Mitnehmen öffnen sie), Karte, Bestellzettel, Live-Vorschau für Abholung/Mitnehmen (Tipp-Pause, Fassungszähler, 429) | Artikel auf den Zettel, Summe erscheint vom Server; „aus“ nicht wählbar mit Grund |
| B | Abholung/Mitnehmen anlegen: Kunde (Name, Rufnummer, Notiz), Idempotenz-Schlüssel je Entwurf, Sperre nach unklarem Ausgang, „Erneut versuchen“ mit gleichem Body, neuer Schlüssel nach sicherer Ablehnung, 401 während des Wiederholens, Bestätigung mit Summe aus `GET /api/orders/:id` (Abweichung zur Vorschau sichtbar) | Abholung anlegen; ohne Name markiert der Server das Feld; Netzabbruch → genau eine Bestellung |
| C | Artikelsuche (Nummer/Name, `available`), Extras je Größe, Positionsnotiz | „23“ tippen, Extra wählen, Summe vom Server |
| D1 | Lieferung mit Ortswahl; Beträge erst mit Ort („Summe nach Ortswahl“, T1 = (c)); Zone, Gebühr, Mindestwert/Fehlbetrag, Lieferzeit, Ablehnungen ohne Summe | Lieferung mit Ort, unter Mindestwert, anlegen |
| D1b | Ausnahme Mindestbestellwert (FA-05 4b): `createOrder` nimmt eine ausdrückliche Ausnahme an, nur von angemeldeter Annahme/Inhaber, protokolliert im Event-Log (Person, Uhrzeit, Bestellung); Feld im Anlage-Body; Blatt „Unter dem Mindestbestellwert — trotzdem anlegen?“ | Lieferung unter Mindestwert anlegen, Protokolleintrag sichtbar im Test |
| D2 | Straßenvorschläge als Combobox, eindeutiger Ort wird übernommen, nie der Ortsteil des Vorschlags gesendet, `OPENSTREETMAP_ATTRIBUTION` sichtbar | „Lin“ tippen, Straße wählen, Ort steht, Hinweis sichtbar |
| R | Mehrere Eingaben parallel wie im Prototyp (F5): bis zu 3 offene Eingaben als Umschalter im Kopf, „+ Neue Bestellung“ öffnet eine weitere ohne die erste zu verlieren, Beschriftung „Bestellart · Stand“ (mit Rufnummer deren letzte Ziffern), je Eingabe eigener Idempotenz-Schlüssel und eigene Sperre | A anfangen, B dazwischen anlegen, zurück zu A — nichts verloren, nichts doppelt |
| E | Robustheit: offline „auf Papier aufnehmen“, „Eingabe verwerfen?“, Zoom/Breiten/forced-colors, Vorleser-Durchgang | WLAN aus: Hinweis, nichts doppelt |

Wichtige Befunde: Replay in `createOrder` prüft den Body nicht — nach unklarem Ausgang muss der Entwurf gesperrt sein (Test). Antwort von `POST /api/orders` enthält keine Summe → Bestätigung per GET. Skill `fluvo-offline-pwa` widerspricht ADR 0013 und Regel 5 („vorläufige Summe“) → angleichen. AP-060 nennt noch das Android-Handgerät als Druckziel → auf ADR 0039 ziehen.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-10-27 (inkl. Kern-Änderung Name und Teil R)
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: Kern-Änderung Name (Q62) 2026-10-27 — 17 Unit- und 12 DB-Fälle rot aus dem richtigen Grund (`name_required` noch Ablehnung, `contact_name_expected` fehlt in der Vorschau); Teil 0 (Testdaten) 2026-10-27 — 9 neue Fälle in `seed.db.test.ts` rot aus dem richtigen Grund; Teil A 2026-10-27 — Vorschau, Zettel, Karte, Hülle, e2e rot (Module fehlten); nach den Prüfrunden je neuer Fall erst rot; Teil D1 2026-10-28 — 78 Fälle rot aus dem richtigen Grund (`getDeliveryPlaces`, `setPlace`, `setAddressField` fehlen, Schritt 2 bei Lieferung gesperrt), von Jarvis nachgeprüft; 6 bestehende Erwartungen geändert, weil Lieferung freigegeben wird; e2e `e2e/lieferung.spec.ts` (4) ungeprüft rot; Teile D2, E folgen
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen — Kern-Änderung Name: grün 2026-10-27 · Teil 0: grün 2026-10-27 · Teil A: grün 2026-10-27 · Teil B, R, C: grün 2026-10-28
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine — Kern-Änderung Name: `code-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` 2026-10-27, keine Blocker; Nachbesserungen umgesetzt (Umbenennung `expectsContactName`, Kommentare, Fehlermeldung, Testwert ausdrücklich) · Teil 0: `code-reviewer` 2026-10-27, keine Blocker; Hinweise behoben (Cookie-Konstante, `afterAll`, Artikelzahl); Seed hängt an der Namens-Änderung → gemeinsamer Zweig/PR · Teil A: `code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, dann Nachprüfung `a11y-architect` + `react-reviewer`, Schlussprüfung `code-reviewer` (2026-10-27); 2 a11y-Blocker (gewählte Bestellart/Kategorie nur über Fläche) behoben, alle Muss-Punkte behoben; keine Blocker offen
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung — Kern-Änderung Name: `pnpm check` grün 2026-10-27 (2018 Unit, 1218 DB, 11 übersprungen wie bisher); keine Geheimnisse im Diff; `pnpm audit --prod` meldet die bekannten 10 Funde (1 hoch) aus AP-048, durch diese Änderung unverändert · Teil 0: `pnpm check` grün 2026-10-27 (2018 Unit, 1228 DB), `pnpm test:e2e` 74/74 grün, `pnpm seed` liefert alle Fälle · Teil D1: `/verify` 2026-10-29 — `pnpm check` grün (2850 Unit/Web, 1232 DB, 11 übersprungen), `npx playwright test` 125/125, `pnpm test:coverage` new-order 97 % Zeilen / 92 % Zweige, `security-reviewer` + `compliance-guard` ohne Blocker/Muss, `pnpm audit --prod` unverändert (AP-048), keine Geheimnisse
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen — Kern-Änderung Name: Vorführung (Testlauf gegen echte DB) von Sirat bestätigt 2026-10-27 · Teil 0: bestätigt 2026-10-27, gemergt (PR #29, Doku PR #30) · Teil A: Vorführung im Browser 2026-10-28, von Sirat angenommen („weiter mit den Arbeitspaketen“) · Teil D1: von Sirat selbst ausprobiert 2026-10-29, angenommen („Ja, D1 committen“), Befund Mindestwert-Ausnahme → D1b

**Entscheidungen während Teil A (2026-10-27/28):**
- Sirat: Offene Bestellungen bleiben auf dem Tablet erhalten, auch bei „Person wechseln“ und neuer Anmeldung — nur im Arbeitsspeicher, nie im Browser-Speicher. Beim Neu-Einrichten des Geräts wird geleert (Jarvis, folgt aus „Personenwechsel“, nicht „Gerätewechsel“).
- Jarvis nach Prototyp: Artikel „aus“ heißt „momentan aus“; `/neu` direkt geöffnet → Lieferung vorgewählt; Kopfknopf bei offenem Entwurf wechselt nur die Bestellart (zweiter Entwurf erst in Teil R); Shell-Kopf bleibt bis Teil R; schmale Zettel-Leiste (`.mbar`) in Teil E; jede Ablehnung im Urteil zeigt keine Summe.
- Doku nachgezogen 2026-10-28: Skill `fluvo-offline-pwa` an Regel 5/ADR 0013 angeglichen (keine vorläufige Summe), Skill `fluvo-accessibility` um Lehren aus Teil A ergänzt, AP-060 auf ADR 0039 (Druckweg) gezogen, neue Fragen Q75 (Entwürfe über Neuladen) und Q76 (Fehlerüberwachung der Tablet-App).
- Teil B (Jarvis, 2026-10-28): Jede unverstandene Antwort beim Anlegen gilt als unklar und sperrt den Entwurf (sichere Seite); ein dauerhafter 403/fremder 4xx bleibt gesperrt bis „Eingabe verwerfen“ (Teil E). Ist die Vorschau unbekannt, gilt der Name als erwartet. Abgelehnte Position: Vorschau neu fragen statt Kern-Änderung. Schema prüft Name/Rufnummer/Notiz mit `.trim().min(1)`; Grenzen und 400-Antwort als Schema in `packages/schemas`.
- Sirat 2026-10-28: Eine offene Bestellung mit Kundenangaben bleibt höchstens bis zum Ende des Geschäftstags auf dem Tablet; gesperrte (unklare) Entwürfe nur durch bewusstes „Eingabe verwerfen“. Reihenfolge geändert: **Teil R vor Teil C** (eine festhängende Bestellung darf die Annahme des nächsten Anrufers nicht blockieren).
- Teil B nach Prüfung (6 Prüfer, keine Blocker): Ausweg aus „unklar“ („Übersicht öffnen“ / „Eingabe verwerfen“ mit Rückfrage) aus Teil E vorgezogen; nach einem unklaren Ausgang gilt keine Ablehnung beim erneuten Senden mehr als sicher; nach `created` werden Kundenangaben im Entwurf verworfen; Anfangsfokus im Blatt auf der Überschrift.
- Sirat 2026-10-28: Teil A wird zusammen mit Teil B in einem Commit/PR eingecheckt.
- Teil B Nachprüfung (2026-10-28): 2 Blocker (silent-failure-hunter) — gesperrte Eingabe außerhalb `/neu` unsichtbar; App-Absturz löscht Entwürfe → dauerhafter Hinweis in der Hülle, Fehlergrenze unterhalb des Entwurfsspeichers. Bekanntes Restrisiko: Beendet das Betriebssystem die App im Hintergrund, ist ein gesperrter Entwurf weg; Schutz ist dann nur „erst in der Übersicht prüfen“. Geschäftstag-Wechsel wird erst bei der nächsten Sitzungsabfrage (Start, Anmeldung, Fokus) bemerkt.
- Jarvis 2026-10-28: Wird eine wegen abgelaufener Sitzung gesperrte Eingabe nach einem Personenwechsel von einer anderen Person erneut gesendet, ist diese Person der Akteur im Event-Log (sie hat den Anlage-Befehl ausgelöst). `.trim()` an den Kontaktfeldern gilt für alle Kanäle — künftige Adapter (Voice) lassen leere Angaben weg statt Leerraum zu senden.
- Befund bei der Vorführung Teil B (2026-10-28): Der Browser lief nach einem Tag noch mit der alten App-Fassung aus dem Service-Worker-Speicher, obwohl der Server die neue auslieferte — genau Q63. Vor dem Piloten muss geklärt und gebaut sein, wie eine neue Fassung auf das dauerhaft laufende Tablet kommt.
- Teil B nach Schlussrunde: `pnpm check` grün (2381 Unit/Web, 1232 DB), `pnpm test:e2e` 99/99 grün; Vorführung im Browser: Abholung ohne Namen → Blatt „Name leer“ → „Trotzdem anlegen“ → „Bestellung 11 angelegt“, Summe 11,50 € vom Server, genau einmal in der Übersicht. Offen: erledigte Bestellungen vom Vortag sind in der Annahme nicht auffindbar (Lesepfad fehlt).
- Sirat bei der Vorführung Teil B (2026-10-28): Kundenangaben gehören wie im Prototyp in einen eigenen **Schritt 2 „Kunde“** (Name, Zahlungshinweis, Notiz, Anlegen); im Zettel steht nur die Rufnummer, Schritt 1 endet mit „Weiter: Kunde“. Gebaut war es im Zettel — Abweichung vom Prototyp, wird vor dem Commit korrigiert. Abholzeit/„Fertig in“ bleibt bei AP-073.
- Prototyp-Abgleich (2026-10-28, ab jetzt fester Teil jeder Prüfrunde für Oberflächen): Abweichungen behoben (Rufnummer bei Mitnehmen weg, Rufnummer schmal über der Karte, Formathinweis, Texte bei Lieferung, Blatt bei leerer Rufnummer für Abholung). Bewusst anders als Prototyp: „(freiwillig)“ statt „· freiwillig“ (Vorleser), „Bestellung anlegen“ ohne Drucker (F4), Häkchen an der Wahl (a11y), Ablehnung im Zettel, Beträge nur vom Server.
- Sirat 2026-10-28 zu Teil R: Kopfknopf in der Übersicht öffnet immer eine neue Eingabe (Ausnahme: aktive Eingabe ist leer), ersetzt die Teil-A-Regel „nur Bestellart wechseln“. „Eingabe verwerfen“ mit Rückfrage für jede offene Eingabe schon mit Teil R (aus Teil E vorgezogen). Kopfleiste auf `/neu` ersetzt den Kopf der Hülle wie im Prototyp; Beschriftung „Bestellart · Stand · …letzte 3 Ziffern“.
- Teil R Prüfung (2026-10-28, 5 Prüfer): Blocker — Bestätigung zeigte beim Umschalten die Summe einer anderen Bestellung → Seite je Eingabe neu eingehängt. Nach Prototyp entschieden (Jarvis): letzte Eingabe verworfen → zurück zur Übersicht; „Offene Eingabe(n)“ zählt nur änderbare mit Inhalt; Umschalter mit Bestellart-Symbol; Umschalter 52 px (Annahme-Tippziel statt 44 px aus dem Prototyp); Rückfrage beim Verwerfen mit „Weiter aufnehmen“ als Hauptknopf. Angelegte Eingabe behält nur die letzten 3 Ziffern zur Unterscheidung. Querformat: Haupthandlung 52 statt 64 px (Prototyp, Sirat 2026-10-18) — Abweichung vom Design-System bewusst. Rechtlich zu klären (zu Q10): unbegrenzte Haltedauer gesperrter Entwürfe mit Kundenangaben auf dem Tablet.
- Teil C (Jarvis nach Prototyp, 2026-10-28): Suche per Nummer/Name vom Server, Begriff und Treffer bleiben nach dem Aufnehmen stehen (markiert); Enter nimmt nichts auf; Positionsblatt mit Extras je Größe und Positionsnotiz, Extras in Kartenreihenfolge; Notiz geht nie in die Vorschau; gleiche Positionen werden zusammengefasst (nicht über 99 Stück); Fokus nach „+ Neue Bestellung“ ins Suchfeld. **Neue Scheibe C2** (später): Stücke einzeln bearbeiten und Größe ändern im Positionsblatt. „Ohne“-Zutaten nicht gebaut (Backend fehlt, Q62) — bis dahin über die Notiz.
- Teil C Prüfung (2026-10-28, 4 Prüfer, keine Blocker): u. a. Fokus nach letztem Extra, Trefferliste ohne Flackern, „Tippen bleibt Tippen“ (Tastatur bleibt offen) aus dem Prototyp übernommen, gestrichene/preislose Extras sichtbar. **Nach Teil E verschoben:** feste Tablet-Höhe (nur Liste und Positionen scrollen) und Modus „Tastatur offen“ (`kb-open`) aus dem Prototyp.
- Stand 2026-10-28 Sitzungsende: A+B in PR #32, R in PR #33 (gestapelt auf #32), C fertig/geprüft/vorgeführt auf Zweig `feat/ap-070-c-search-extras`, **nicht committet**. `pnpm check` grün (2680 Unit/Web, 1232 DB), `npx playwright test` 118/118. Offen: C2, D1, D2, E. Bekannt für E: nach Schließen des Positionsblatts braucht „Zurück“ einen Tipp mehr (neutralisierter Verlaufseintrag); Pfeiltasten in der Extras-Auswahl nur in jsdom geprüft.
- Neue ADRs 2026-10-28: [0042](../decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md) (Entwürfe nur im Arbeitsspeicher, ein Geschäftstag), [0043](../decisions/0043-genau-einmal-anlegen-tablet-app.md) (genau einmal anlegen), [0044](../decisions/0044-prototyp-abgleich-in-jeder-oberflaechen-pruefung.md) (Prototyp-Abgleich, **vorgeschlagen**). Neue Frage Q77 (kein Leseweg zu erledigten Bestellungen vom Vortag).
- Stand 2026-10-28 abends: A+B (PR #32), R und C (PR #35, nach Fehl-Merge von #33/#34 in die gestapelten Zweige) sind in `main`; alte Zweige gelöscht.
- Sirat 2026-10-28: **C2 wird ein eigenes AP** (nicht Teil von AP-070). AP-070 endet mit D1 → D2 → E.
- Sirat 2026-10-28 zu Teil D1: **Stockwerk (freiwillig)** gleich mit (wie Prototyp); Hinweis „Nicht im Liefergebiet? Als Abholung aufnehmen“ mit Knopf **immer** unter dem Feld „Ort“ (nicht erst nach Ablehnung); **kein Zahlungsabschnitt** bei Lieferung (wie Prototyp, Fahrer kassiert). Jarvis: 409 unter Mindestwert führt zu Schritt „Artikel“ mit Fokus im Suchfeld wie „Artikel ergänzen“; Texte „Orte nicht geladen“ / „Orte neu laden“ angenommen; fehlende Straße/Hausnummer/Ort sperren das Anlegen hart (das Schema verlangt sie).
- Teil D1 Prüfung (2026-10-28, 5 Prüfer ohne Vorwissen: `code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, `compliance-guard`): 1 Blocker (Zonenbox als Live-Region liest Beträge vor), 7 Muss (Ortsauswahl im gesperrten Entwurf nicht nur lesbar; Fokusverlust nach „Orte neu laden“; Orts-Ablehnung bleibt nach Wechsel zu Abholung; Mindestwert-Ablehnung bleibt nach dem Ergänzen; unvollständige Orte still verworfen; fehlende Adresse ohne Fehlerkennzeichnung am Feld; alte Summe bleibt nach Ablehnung während Bremse/`closed`/`invalid_input`) → zurück nach Phase 2/3 mit Sollte-Punkten. Jarvis: „Zu Abholung wechseln“ leert die Adresse (Datensparsamkeit), der allgemeine Umschalter behält sie. `.claude/launch.json` (rechnerbezogen) kommt nicht in den D1-Commit.
- Teil D1 Nachprüfung (2026-10-28, 4 neue Prüfer): alle Erstbefunde behoben bestätigt; neu 2 Blocker (Betrag in der Ansage beim gesperrten Knopf unter Mindestwert; alte Summe aus dem Vorschau-Speicher, wenn die Eingabe während des Sendens gewechselt wurde) und Muss zu Ansagen/Ortshinweisen → zurück nach 2/3. **Jarvis revidiert:** „Zu Abholung wechseln“ leert die Adresse nicht (Fehltipp-Risiko, Knopf liegt neben dem Ort); Begrenzung bleibt über „nie gesendet bei Abholung“, Verwerfen nach Anlegen und Geschäftstag-Ende. Offene Punkte für später: Meldung von Schema-Verletzungen aus der Tablet-App an Sirat (zu Q76), Sperrgrund am Anlegen-Knopf für alle Vorschau-Urteile (Produktentscheidung).
- Teil D1 Runden 3 und 4 (2026-10-28/29): Prüfrunde 3 (3 Prüfer) und Schlussprüfung (3 Prüfer) ohne Blocker; verbleibende Muss zu Ansagen und zur Ablehnung über Ansichts-/Eingabewechsel. Jarvis: Die offene Ablehnung wird Teil des Vorschau-Schlüssels (abgeleitet beim Zeichnen statt über Callbacks/Merklisten), Fokus nur bei Wechsel während eingehängter Seite. e2e 2026-10-29 00:00: 118 grün, 1 rot (mehrdeutiger Locator in der neuen Lieferungs-Spec, kein Produktfehler), 6 dahinter nicht gelaufen. **Befund nebenbei:** Die Testdaten öffnen das Test-Restaurant 00:00–23:59; Läufe in der Minute 23:59 scheitern („closed“) — Uhrzeit-Abhängigkeit entgegen `testing.md`, eigene kleine Reparatur.
- Teil D1 Abschluss Prüfen/Verifizieren (2026-10-29): Ansagen bei Lieferung auf **einen** abgeleiteten Stand-Satz vereinfacht (statt zwei gekoppelter Ansagen); Vorschau-Fassung = Body + Sendeversuch (`previewRoundOf`), dadurch nach jeder Ablehnung keine alte Summe in jeder Reihenfolge. Letzter Gegencheck (`code-reviewer`, `a11y-architect`) ohne Blocker; Phase 5: `pnpm check` grün (2845 Unit/Web, 1232 DB, 11 übersprungen), `npx playwright test` 125/125, `pnpm audit --prod` unverändert 10 Funde (1 hoch, AP-048), keine Geheimnisse im Diff; `security-reviewer` und `compliance-guard` ohne Blocker/Muss. Mini-Runde: Adresse beim Absenden einer Abholung leeren, `redirect: 'error'` bei GETs. **Für D2 vorgemerkt:** `display_name` der Orte im Schema mit Längengrenze und ohne Steuerzeichen (Server, mit Test). **Für E vorgemerkt:** `role="alert"` einer gesperrten Eingabe spricht ggf. beim Einhängen; Vorleser-Durchgang von Hand.
- **Befund bei der Vorführung D1 (Sirat, 2026-10-29):** Unter dem Mindestwert muss man trotzdem anlegen können. Das ist schon entschieden in FA-05 Ausnahme 4b (Sirat 2026-09-22): Die Annahme darf unter dem Mindestbestellwert anlegen, ohne Begründung, mit Protokolleintrag (Person, Uhrzeit, Bestellung). D1 hatte das fälschlich als „fehlt im Backend, also gesperrt“ behandelt. **Sirat:** eigene Scheibe **D1b** (Kern `createOrder` + Schnittstelle + Blatt „Trotzdem anlegen?“ am Tablet), D1 wird vorher eingecheckt; Ausnahme **nur im Protokoll**, kein Vermerk in der Übersicht. Außerhalb des Liefergebiets bleibt gesperrt (Q48).
- Bewusste Abweichungen vom Prototyp in D1 (ADR 0044): keine Straßenvorschläge (D2), kein „Anderer Ort“ (F3), kein „Trotzdem liefern/anlegen“ (Q48, Backend), keine Lieferzeit-Auswahl (AP-073), Ausweg „Zu Abholung wechseln“ immer sichtbar (Sirat), fehlende Adresse sperrt hart (Schema), Beträge ohne Ort nicht angezeigt (T1 = c).
- Hinweis für Teil B: Sobald Name/Rufnummer/Adresse im Entwurf stehen, sieht die nächste Person sie nach dem Personenwechsel → `compliance-guard` prüft Teil B.

## Braucht von Sirat

Angefragt 2026-10-27, jeweils mit Empfehlung. **Antworten Sirat 2026-10-27:**

- F1 Name bei Lieferung/Abholung Pflicht wie heute (Q62)? — **Entschieden: „Pflicht“ heißt Hinweis, keine Sperre.** Fehlt der Name, zeigt die Oberfläche beim Anlegen einen deutlichen Hinweis; das Anlegen bleibt möglich. Folge: `createOrder` darf bei fehlendem Namen nicht mehr mit `name_required` ablehnen → kleine Kern-Änderung mit Tests zuerst (eigener Schritt vor Teil B); Bon und Übersicht müssen ohne Namen auskommen. Beantwortet den Namens-Teil von Q62.
- F2 Öffnungszeit sperrt auch Abholung/Mitnehmen (L54)? — **ja**, als eigenes kleines Server-Paket (nicht Teil von AP-070).
- F3 „Anderer Ort“ außerhalb der Ortsliste? — **nein**; Hinweis „Nicht im Liefergebiet — als Abholung aufnehmen?“.
- F4 Text nach dem Anlegen ohne Drucker — **ja**: „Bon-Druck ist noch nicht eingerichtet — Bestellung steht in der Übersicht.“
- F5 Eine offene Eingabe je Tablet? — **Entschieden: nein, mehrere parallel wie im Prototyp** (`prototyp/annahme-bestellung/`, höchstens 3, Umschalter im Kopf neben „+ Neue Bestellung“). Neu als Teil R im Plan; ab Teil A wird jede Eingabe als eigener Entwurf geführt.
- F6 Nach dem Anlegen: Bestätigung — **ja**, Knöpfe „Neue Bestellung“ und „Zur Übersicht“ (statt „Fertig“).
- F7 Rufnummer freiwillig wie heute? — **ja**.
- F8 Q63 (neue App-Fassung am Tablet) vor der nächsten Pilot-Vorführung klären? — **ja**.

## Ergebnis

—

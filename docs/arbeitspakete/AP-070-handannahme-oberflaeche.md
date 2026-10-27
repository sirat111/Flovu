# AP-070 · Bestellung von Hand (Oberfläche) gegen createOrder

- **Status:** in Arbeit
- **Angelegt:** 2026-10-27 · **Zuletzt geändert:** 2026-10-27
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** Vorführen (Teil 0)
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
| 0 | Testdaten ergänzen (mehrere Zonen, Ort mit Ortsteil, Mindestwert, Extras, Artikel „aus“) — erkennbar erfunden | `pnpm seed` liefert alle Fälle für die Vorführungen |
| A | Seite `/neu` (Kopfknöpfe Lieferung/Abholung/Mitnehmen öffnen sie), Karte, Bestellzettel, Live-Vorschau für Abholung/Mitnehmen (Tipp-Pause, Fassungszähler, 429) | Artikel auf den Zettel, Summe erscheint vom Server; „aus“ nicht wählbar mit Grund |
| B | Abholung/Mitnehmen anlegen: Kunde (Name, Rufnummer, Notiz), Idempotenz-Schlüssel je Entwurf, Sperre nach unklarem Ausgang, „Erneut versuchen“ mit gleichem Body, neuer Schlüssel nach sicherer Ablehnung, 401 während des Wiederholens, Bestätigung mit Summe aus `GET /api/orders/:id` (Abweichung zur Vorschau sichtbar) | Abholung anlegen; ohne Name markiert der Server das Feld; Netzabbruch → genau eine Bestellung |
| C | Artikelsuche (Nummer/Name, `available`), Extras je Größe, Positionsnotiz | „23“ tippen, Extra wählen, Summe vom Server |
| D1 | Lieferung mit Ortswahl; Beträge erst mit Ort („Summe nach Ortswahl“, T1 = (c)); Zone, Gebühr, Mindestwert/Fehlbetrag, Lieferzeit, Ablehnungen ohne Summe | Lieferung mit Ort, unter Mindestwert, anlegen |
| D2 | Straßenvorschläge als Combobox, eindeutiger Ort wird übernommen, nie der Ortsteil des Vorschlags gesendet, `OPENSTREETMAP_ATTRIBUTION` sichtbar | „Lin“ tippen, Straße wählen, Ort steht, Hinweis sichtbar |
| R | Mehrere Eingaben parallel wie im Prototyp (F5): bis zu 3 offene Eingaben als Umschalter im Kopf, „+ Neue Bestellung“ öffnet eine weitere ohne die erste zu verlieren, Beschriftung „Bestellart · Stand“ (mit Rufnummer deren letzte Ziffern), je Eingabe eigener Idempotenz-Schlüssel und eigene Sperre | A anfangen, B dazwischen anlegen, zurück zu A — nichts verloren, nichts doppelt |
| E | Robustheit: offline „auf Papier aufnehmen“, „Eingabe verwerfen?“, Zoom/Breiten/forced-colors, Vorleser-Durchgang | WLAN aus: Hinweis, nichts doppelt |

Wichtige Befunde: Replay in `createOrder` prüft den Body nicht — nach unklarem Ausgang muss der Entwurf gesperrt sein (Test). Antwort von `POST /api/orders` enthält keine Summe → Bestätigung per GET. Skill `fluvo-offline-pwa` widerspricht ADR 0013 und Regel 5 („vorläufige Summe“) → angleichen. AP-060 nennt noch das Android-Handgerät als Druckziel → auf ADR 0039 ziehen.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-10-27 (inkl. Kern-Änderung Name und Teil R)
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: Kern-Änderung Name (Q62) 2026-10-27 — 17 Unit- und 12 DB-Fälle rot aus dem richtigen Grund (`name_required` noch Ablehnung, `contact_name_expected` fehlt in der Vorschau); Teil 0 (Testdaten) 2026-10-27 — 9 neue Fälle in `seed.db.test.ts` rot aus dem richtigen Grund; Teile A–E folgen
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen — Kern-Änderung Name: grün 2026-10-27 · Teil 0: grün 2026-10-27
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine — Kern-Änderung Name: `code-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` 2026-10-27, keine Blocker; Nachbesserungen umgesetzt (Umbenennung `expectsContactName`, Kommentare, Fehlermeldung, Testwert ausdrücklich) · Teil 0: `code-reviewer` 2026-10-27, keine Blocker; Hinweise behoben (Cookie-Konstante, `afterAll`, Artikelzahl); Seed hängt an der Namens-Änderung → gemeinsamer Zweig/PR
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung — Kern-Änderung Name: `pnpm check` grün 2026-10-27 (2018 Unit, 1218 DB, 11 übersprungen wie bisher); keine Geheimnisse im Diff; `pnpm audit --prod` meldet die bekannten 10 Funde (1 hoch) aus AP-048, durch diese Änderung unverändert · Teil 0: `pnpm check` grün 2026-10-27 (2018 Unit, 1228 DB), `pnpm test:e2e` 74/74 grün, `pnpm seed` liefert alle Fälle
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen — Kern-Änderung Name: Vorführung (Testlauf gegen echte DB) von Sirat bestätigt 2026-10-27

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

# AP-070 · Bestellung von Hand (Oberfläche) gegen createOrder

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-27 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** Sichern
- **Rang:** 2.89 — Notwendigkeit: erste Seite, auf der die Annahme selbst eine Bestellung aufnimmt; baut auf AP-069
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-27 · **Fertig am:** 2026-11-05

## Ziel

> Als Aushilfe am Tresen will ich am Tablet eine Bestellung von Hand aufnehmen — Lieferung, Abholung oder Mitnehmen — und dabei Summe, Liefergebiet und Mindestwert sofort vom Server sehen, damit ich dem Anrufer verlässliche Beträge nenne und die Bestellung genau einmal angelegt wird.

Die Seite „Neue Bestellung“ nutzt die Lesewege aus AP-069 (Karte, Suche, Orte, Straßen, Vorschau) und legt über `POST /api/orders` (`createOrder`) an. Das Tablet rechnet nie selbst einen Betrag.

**Vorführung** (je Teil-Scheibe): am Tablet gegen den echten Server mit erfundenen Testdaten.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang), Regel 5 (Beträge vom Server), Regel 8 (keine Personendaten in Logs/URLs), Regel 9 (eine Speisekarte) · [STACK] ADR 0013 (Internetausfall: Papier statt Warteschlange im Piloten), 0029 (Straßenliste/ODbL), 0032 (Design-System „Fokus“), 0034, 0037, 0038, 0040 · [OFFEN] Q48, Q57, Q62, Q63, Q69, Q70; später entstanden Q75, Q76, Q77, Q78, Q79, Q80
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Bon-Druck (AP-002/Druckmodul), Anlage ohne Netz (ADR 0013), Lieferzeit-/Abholzeit-Raster (AP-073), Ändern/Stornieren (AP-071), gemerkte Kunden (AP-080), Gesamtpreis von Hand (AP-077), Positionen bearbeiten/„ohne“ (AP-075), Lieferadresse weich (AP-078), „trotzdem liefern“ außerhalb Liefergebiet (Q48), Öffnungszeit für Abholung/Mitnehmen (AP-084)

## Abnahmekriterien

- [x] Abholung, Mitnehmen und Lieferung lassen sich am Tablet aufnehmen und anlegen; die Bestellung erscheint in der Übersicht.
- [x] Zeilensummen, Warenwert, Gebühr, Fehlbetrag und Summe kommen nur vom Server — mit Test, der absichtlich abweichende Server-Zahlen anzeigt; ohne aktuelle Vorschau steht kein Euro-Betrag als Summe da.
- [x] Genau eine Bestellung auch bei Netzabbruch nach dem Absenden (e2e mit verlorener Antwort).
- [x] Jede Ablehnung beim Anlegen ist sichtbar und führt zum betroffenen Feld oder zur betroffenen Position.
- [x] Ohne Netz: Hinweis „auf Papier aufnehmen“, keine Summe, keine Anlage-Anfrage.
- [x] OpenStreetMap-Quellenhinweis sichtbar unter dem Adressfeld, sobald Straßenvorschläge angezeigt werden.
- [ ] WCAG 2.2 AA: axe hell/dunkel je Zustand, Tastatur-Durchgang, 320/360/800 px — geprüft; **Vorleser-Durchgang von Hand nicht gemacht** (E-e, siehe Ergebnis); braucht Sirat am Tablet.
- [x] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung je Teil bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan, Gegenprüfung (T1, Idempotenz, Skill-Abgleich) |
| 2 | Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility` | Bausteine, Offline-Muster, Barrierefreiheit |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter` | Prüfung ohne Vorwissen (ohne DB-Tests) |
| 5 | `security-reviewer`, `compliance-guard` | Anlage-Body, Schlüssel, Name/Rufnummer/Adresse, ODbL-Hinweis |
| 6 | `doc-updater`, `code-erklaerer` | Sichern |

## Plan

Plan von `planner`, gegengeprüft von `architect` (kein [FEST]/[STACK]-Verstoß), **freigegeben Sirat 2026-10-27** (inkl. Kern-Änderung Name und Teil R). Umsetzung in Teil-Scheiben nacheinander, je ein PR, Barrierefreiheit in jedem Teil. Scheibe C2, Preis von Hand und Lieferadresse weich wurden als eigene APs ausgegliedert (AP-075/077/078). Teilpläne (D1b, D2, Teil E, E-b2, E-c1/E-c2, E-d1, Rest E-d2/E-d3/E-e) je vor der Scheibe von Sirat freigegeben (Daten unter „Entscheidungen“).

## Stand je Teil

Eine Zeile je Scheibe, eine PR-Nummer je Scheibe.

- Kern-Änderung Name (Q62) · in `main` (PR #29) · `createOrder` lehnt fehlenden Namen nicht mehr ab (`name_required` entfällt), Name ist Hinweis.
- Teil 0 Testdaten · in `main` (PR #29) · mehrere Zonen, Ortsteil, Mindestwert, Extras, Artikel „momentan aus“ — erkennbar erfunden.
- Teil A Seite `/neu`, Karte, Zettel, Live-Vorschau (Tipp-Pause, Fassungszähler, 429) · in `main` (PR #32).
- Teil B Abholung/Mitnehmen anlegen, Idempotenz-Schlüssel je Entwurf, Sperre nach unklarem Ausgang, Schritt 2 „Kunde“, Bestätigung per GET · in `main` (PR #32).
- Teil R mehrere Eingaben parallel (≤ 3, Umschalter im Kopf), je eigener Schlüssel und eigene Sperre · in `main` (PR #35).
- Teil C Artikelsuche (Nummer/Name, `available`), Extras je Größe, Positionsnotiz · in `main` (PR #35).
- Teil D1 Lieferung mit Ortswahl; Zone, Gebühr, Mindestwert/Fehlbetrag, Lieferzeit; Beträge erst mit Ort · in `main`.
- Teil D1b Mindestwert-Ausnahme (FA-05 4b), nur bei Person-Akteur, nur im Ereignisprotokoll · in `main`.
- Teil D2 Straßenvorschläge (Combobox WAI-ARIA 1.2, OSM-Hinweis als Fußzeile) · in `main` (PR #39; Server-Teil Schutzregel `display_name` PR #38).
- E-a Test-Infrastruktur (e2e-Port `FLUVO_E2E_PORT`, Seed ganztägig, erfundene PLZ) · in `main` (PR #40).
- E-b1 kein Netz: „auf Papier aufnehmen“, `/api/health`, keine Summe/Anlage · in `main` (PR #41).
- E-b2 Fehlerwege und Ansagen · in `main` (Paket 1 Anmeldeseite/Start PR #42, Paket 2 `/neu` PR #43, Paket 3 Übersicht/Heute PR #45).
- E-c1 Tipp-Schutz · in `main` (PR #48).
- E-c2 PR 1 Zurück schließt Blätter, Pfeiltasten in der Extras-Liste · in `main` (PR #51).
- E-c2 PR 2 Fokus ins Suchfeld beim Kopfknopf · in `main` (PR #50).
- E-d1 PR 1 feste Tablet-Höhe (ADR 0047) · in `main` (PR #52).
- E-d1 PR 2 Modus „Tastatur offen“ · in `main` (PR #54).
- E-d3 Zoom 200 % und Kontrastmodus (forced-colors) · in `main` (PR #60).
- E-f Abgleich gegen den Prototyp · in `main` (PR #61), von Sirat gesehen 2026-11-05.
- E-e Gerätedurchgang (installierte App, TalkBack, NVDA) · nicht gemacht, AP-070 auf Sirats Ansage 2026-11-05 abgeschlossen; vor dem Piloten nachholen (Roadmap).
- E-d2 Zettel-Leiste `.mbar` ≤ 760 px · entfällt in AP-070 (nur Hochformat/kleine Geräte), für ein späteres Hochformat- oder Zweitgerät vorgemerkt.

## Offene Teile

**E-f (von Sirat gesehen 2026-11-05).** Abgleich „Neue Bestellung“ gegen den Prototyp, vor E-e gebaut, damit E-e den Endstand prüft. Inhalt (Sirat 2026-11-03):
- Straße: Vorschlag übernehmen, oder Enter springt zur Hausnummer (Enter ohne Vorschlag ist Sirats Wunsch über den Prototyp hinaus).
- Knopf „Zu Abholung wechseln“ entfernt (ersetzt die D1-Entscheidung; benannte Abweichung vom Prototyp).
- Knöpfe am Zettel nehmen dem Suchfeld den Fokus nicht, die Tastatur bleibt offen (am Gerät bestätigen).
- Bestätigung nennt je Bestellart Adresse oder Name und Summe; die Zeit kommt mit AP-073.
- „Bestellung anlegen“ bei einem Artikel „momentan aus“ vorab gesperrt, Hinweis am Feld.
- „Fertig“ bleibt entfallen: „Nächste Bestellung“ und „Zur Übersicht“ (F6).

**E-e (kein Code, nicht gemacht, vor dem Piloten nachholen).** Gerätedurchgang in der installierten App (F16), Websitedaten vorher löschen (Q63). Fund → eigene Fix-Scheibe, Tests zuerst. Checkliste: Vorleser (Extras, gesperrte Eingabe, Summen-Knopf, Betrag → Merkmal, `select()`, Verbindungsverlust im Blatt, Fokus-Umriss, Ansagen); Tipp-Schutz (Doppeltipp TalkBack, Schaltersteuerung, Handballen); Straßenvorschläge (Tastatur, langsames Gerät); feste Höhe und Tastatur-Modus; Zurück-Geste; Zoom; Tastatur bleibt bei „+“, „−“, „Entfernen“ und beim Sprung zur Hausnummer offen.

**Noch offen / vorgemerkt:** F13 (Fokus ins Suchfeld offline vereinheitlichen) offen; Q57 (ODbL-Pflicht) beim Anwalt; Q63 (neue App-Fassung aufs Tablet) vor dem Piloten; Q75 (Entwürfe über Neuladen), Q76 (Fehlerüberwachung Tablet-App), Q77 (kein Leseweg zu erledigten Bestellungen vom Vortag), Q78 (installiert/Browser — Punkt 2 als installierte App beantwortet), Q80 (Zoom/kleines Fenster schaltet Tastatur-Modus; `3 px + 3 px` Fokus-Umriss ohne Token) für den Piloten hingenommen. Rechtsfragen zu Q10: Haltedauer gesperrter Entwürfe mit Kundenangaben, Akteur einer Mindestwert-Ausnahme im 10-Jahres-Trail.

## Fund-Liste (Audit-Spur)

Was die Prüfungen gefunden haben, je ein Halbsatz.

- Replay in `createOrder` prüft den Body nicht → Entwurf nach unklarem Ausgang sperren (Test).
- `POST /api/orders` liefert keine Summe → Bestätigung per `GET /api/orders/:id`, Abweichung zur Vorschau sichtbar.
- Skill `fluvo-offline-pwa` widersprach Regel 5/ADR 0013 (vorläufige Summe) → angeglichen.
- Jede unverstandene Anlege-Antwort gilt als unklar und sperrt den Entwurf (sichere Seite, ADR 0043).
- Name/Rufnummer/Notiz im Entwurf sind nach Personenwechsel sichtbar → `compliance-guard`; nach `created` verworfen; `.trim().min(1)` an den Kontaktfeldern.
- Q63: neue Fassung bleibt im Service Worker wartend, bis die installierte App ganz geschlossen wird; der Asset-Hash im Serverlog belegt die aktive Fassung nicht.
- E-c1: Zeiger-ID-Abgleich kann ein Gerät ganz aussperren → Regel ohne ID-Abgleich; Bedienhilfe-Klicks (`pointerId < 0`) zählen immer, `detail > 1` wird zuerst verworfen.
- Straßenkasten: Klick ohne Marke konnte eine nie angetippte Straße übernehmen (falsche Adresse) → ohne Marke zählt nur `detail 0`/`pointerId < 0`.
- E-c2: „Eingabe verwerfen“ bei weiteren offenen Eingaben verschluckte das nächste Zurück → modulweiter Rücksprung-Merker; `history.state` trägt nie Daten (Regel 8).
- E-d1: Pilotmaß gemessen (Q79: Bildschirm 1280 × 800, Dichte 1,5; installiert ≈ 1280 × 755, mit Tastatur ≈ 1280 × 400); feste Höhe nur > 1100 × > 520 px, sonst Seiten-Scroll; Umbruch „1 Artike / l“ behoben.
- Zwei-Finger-Zoom und kleines Fenster ohne Tastatur schalten den Tastatur-Modus ein (bekannte Grenze, für den Piloten hingenommen).
- Health: `/api/health` prüft die DB (`select 1`, single-flight, Bremse 120/min je IP); halb offene Verbindungen bleiben nach Zeitlimit liegen → AP-076; vor Internet-Deployment `trustProxy` eng, IPv6-Bremsschlüssel auf /64 (ADR 0035).
- Testdaten öffneten 00:00–23:59 (Uhrzeit-Abhängigkeit, Verstoß gegen `testing.md`) → Seed auf zwei ganztägige Fenster, erfundene PLZ 99910.
- DB-Tests und e2e teilen eine DB → nie gleichzeitig; DB-Tests setzen die Vorführ-DB zurück (danach Server neu starten, neuer Geräte-Code).
- Mindestwert und fehlende Angaben zugleich → ein Blatt mit allen Punkten (Doppeltipp-Gefahr am Tablet), Inhalt beim Öffnen festgehalten.
- Rollenbindung vorgemerkt: `POST /orders`-Mindestwert-Ausnahme an `owner`/`annahme` binden, sobald weitere Rollen kommen; Voice-Adapter darf `waive_minimum_order` nicht im Function-Call-Schema haben.

## Entscheidungen

**ADRs:** ADR 0042 (Entwürfe nur im Arbeitsspeicher, höchstens ein Geschäftstag; gesperrte nur per „Eingabe verwerfen“), ADR 0043 (genau einmal anlegen: Schlüssel je Entwurf, Sperre nach unklarem Ausgang), ADR 0044 (Prototyp-Abgleich in jeder Oberflächen-Prüfung, benannte Abweichungen dort geführt — **vorgeschlagen**), ADR 0045 (Verbindungs- und Störungserkennung, E-b1), ADR 0047 (feste Tablet-Höhe „Neue Bestellung“ — **vorgeschlagen**). Bezug: ADR 0040 (`quoteOrder`, eine Rechnung, Beträge vom Server), ADR 0046/AP-077 (Gesamtpreis von Hand ausgelagert), ADR 0020 (`occurred_at` = Schreibzeit der DB).

**Sirat bestätigt, mit Datum:**
- 2026-10-27 · Plan freigegeben (inkl. Kern-Änderung Name, Teil R); F1–F8 beantwortet (siehe „Braucht von Sirat“). Kern-Änderung Name als Testlauf gegen echte DB bestätigt.
- 2026-10-28 · Teil A angenommen; Teil B angenommen — Kundenangaben in eigenen Schritt 2 „Kunde“; Reihenfolge Teil R vor Teil C; eine offene Bestellung mit Kundenangaben bleibt höchstens bis Geschäftstagsende; C2 wird eigenes AP (→ AP-075), AP-070 endet mit D1 → D2 → E.
- 2026-10-28 · zu D1: Stockwerk freiwillig, Hinweis „als Abholung aufnehmen“ immer unter „Ort“, kein Zahlungsabschnitt bei Lieferung.
- 2026-10-29 · D1 ausprobiert und angenommen; Befund: unter Mindestwert muss anlegbar sein (FA-05 4b) → Scheibe D1b, Ausnahme nur im Protokoll; D1b-Plan freigegeben und D1b ausprobiert/angenommen; D2-Plan freigegeben, Straßenvorschläge „passt soweit“ (OSM-Hinweis Pflicht, Q57 offen); Plan Teil E freigegeben.
- 2026-10-30 · Gerätetest E-b1 vollständig „passt alles“; „Server gestört“ = wie offline; E-b2-Plan freigegeben.
- 2026-10-31 · fünf Entscheidungen zu Übersicht/„Heute“ im Ausfall (eine Ansage, Liste bleibt stehen, nur Papier-Hinweis).
- 2026-11-01 · E-b2 am Tablet „passt“; Gerät = Android-Tablet mit TalkBack (Q53), iPad/VoiceOver nachrangig; E-c1/E-c2-Plan freigegeben; E-e0 am Gerät; E-c1, E-c2 PR 1 und E-c2 PR 2 vorgeführt und angenommen; F12 entschieden: Lieferadresse weich (Straße/Hausnummer Hinweis, PLZ/Ort Pflicht) → AP-078.
- 2026-11-02 · F16 = installierte App (Abnahme E-d1/E-e dort); E-d1 PR 1 (Vorführung 2) und E-d1 PR 2 bestanden.
- 2026-11-03 · Rest-Plan freigegeben (E-d2 entfällt, E-d3, E-e); E-d3 vorgeführt „Passt, committen“ (Q80 für Pilot hingenommen); E-f freigegeben „Ja, E-f zuerst“.
- 2026-11-05 · E-f: „den ganzen Abgleich gesehen“. AP-070 abschließen, ohne den Gerätedurchgang E-e.

**Bewusste Prototyp-Abweichungen (ADR 0044):** Beträge nur vom Server, keine Summe bei Ablehnung; „(freiwillig)“ statt „· freiwillig“; „Bestellung anlegen“ ohne Drucker (F4); OSM-Hinweis als Fußzeile mit tippbarem Link; Fokus ins Suchfeld beim Kopfknopf; NavBar im Tastatur-Modus aus; feste Höhe erst > 1100 × > 520 px; alle Summen-Hinweise im Tastatur-Modus sichtbar; Straßenvorschläge nicht in D1 (erst D2); keine Lieferzeit-Auswahl (AP-073).

## Arbeitszyklus

- [x] 1 · Planen — Plan freigegeben Sirat 2026-10-27 (inkl. Kern-Änderung Name, Teil R); Teilpläne je vor der Scheibe freigegeben (Daten oben).
- [x] 2 · Testen zuerst — je Scheibe Tests zuerst rot aus dem richtigen Grund (Kern-Name, 0, A, B, R, C, D1, D1b, D2, E-a…E-f), Rot-Grund je im Commit.
- [x] 3 · Bauen — je Scheibe Tests grün (A–D2, E-a…E-f), keine Hook-Blockade offen.
- [x] 4 · Prüfen — `/review` ohne Vorwissen je Scheibe (`code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter`; bei Server-Code zusätzlich `security-reviewer`, `compliance-guard`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`); Befunde behoben, offene Blocker: keine.
- [x] 5 · Verifizieren — `/verify` je Scheibe grün; zuletzt E-f: `pnpm check` grün (4119 Unit/Web, 1423 DB), `pnpm test:e2e` 381/381, `pnpm audit --prod` ohne Funde.
- [x] 6 · Vorführen und Sichern — Sirat hat die Scheiben A–E-f je bestätigt (Daten oben); E-e entfällt auf seine Ansage.

## Braucht von Sirat

Angefragt 2026-10-27, **Antworten Sirat 2026-10-27:**

- F1 Name Pflicht (Q62)? — Hinweis, keine Sperre; `createOrder` lehnt fehlenden Namen nicht mehr ab.
- F2 Öffnungszeit sperrt auch Abholung/Mitnehmen? — ja, eigenes Server-Paket (→ AP-084).
- F3 „Anderer Ort“ außerhalb der Ortsliste? — nein; Hinweis „als Abholung aufnehmen“.
- F4 Text nach dem Anlegen ohne Drucker? — ja: „Bon-Druck ist noch nicht eingerichtet — Bestellung steht in der Übersicht.“
- F5 Eine Eingabe je Tablet? — nein, mehrere parallel (≤ 3) wie im Prototyp (Teil R).
- F6 Nach dem Anlegen? — Bestätigung mit „Neue Bestellung“ und „Zur Übersicht“ (statt „Fertig“).
- F7 Rufnummer freiwillig? — ja.
- F8 Q63 vor der nächsten Pilot-Vorführung klären? — ja.

Spätere Fragen F9–F16 in den Scheiben-Entscheidungen beantwortet (F12 → AP-078, F14/F15 ja, F16 installierte App); F13 (Fokus ins Suchfeld offline vereinheitlichen) offen.

## Ergebnis

Abgeschlossen 2026-11-05 auf Sirats Ansage. Die Seite „Neue Bestellung“ steht in `main`, alle Teile bis E-f hat er gesehen. **Nicht geprüft:** Vorleser, Tipp-Schutz und Tastatur am echten Tablet in der installierten App (E-e, Checkliste oben). Das bleibt vor dem Piloten offen und steht in der Roadmap.

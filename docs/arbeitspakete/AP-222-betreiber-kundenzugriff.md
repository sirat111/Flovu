# AP-222 · Betreiber-Bereich: in den Betrieb eines Kunden hineingehen (S1 · Übergabe und Sitzung, lesend)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-14
- **Phase:** —
- **Rang:** 5.61 — Risiko: hebt den Grundsatz „Betreiber sieht keine Restaurant-Daten“ auf (ADR 0069); ein Fehler öffnet jedes Restaurant
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-14 · **Fertig am:** 2026-12-17

## Ziel

> Als Betreiber will ich von der Kundenseite aus in die App eines Restaurants hineingehen, damit ich sehe, was dort gerade läuft.

Sirat hat am 2026-12-14 den vollen Zugriff gewählt (wie der Inhaber, auch schreibend), Bauform nach [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md). Dieses Paket ist die erste Scheibe: hineingehen und **ansehen**. Schreiben folgt in [AP-223](AP-223-betreiber-kundenzugriff-schreiben.md), die restliche Härtung in [AP-224](AP-224-betreiber-kundenzugriff-haertung.md).

**Vorführung** (nur bei Code): `pnpm serve:betreiber:throwaway` (Wegwerf-Datenbank, Schalter an). Anmelden, Kundenseite öffnen, „In den Betrieb gehen“, Code erneut eingeben. Sirat landet in der Restaurant-App dieses Kunden, sieht durchgehend den Hinweisbalken und die Bestellungen, kann nichts ändern. Im Betreiber-Protokoll stehen Beginn und Ende. Abmelden im Betreiber-Bereich beendet den Zugriff sofort; ein zweites Restaurant beendet das erste.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Mandantentrennung), Regel 7 (Event-Log), Regel 8 (keine Personendaten in Logs und URLs) · [STACK] ADR 0069, ADR 0071, ADR 0025, ADR 0075 · [OFFEN] Q116, Q112
- **Business Brain:** Auftragsverarbeitung und Support-Zugriff — `wiki/syntheses/DSGVO & Regulierung Deutschland — Tiefenrecherche.md`
- **Nicht Teil dieses Pakets:** jede schreibende Handlung des Betreibers im Restaurant, Akteur `operator:<id>`, Sperrliste, Einträge für den Inhaber (AP-223); „Verlassen“-Knopf, Notweg (AP-224); dauerhafter Link ohne Anmeldung; Recht der Betreiber-Rolle auf Restaurant-Tabellen

## Abnahmekriterien

- [x] Der Zugriff entsteht nur aus einer angemeldeten Betreiber-Sitzung nach erneuter Code-Abfrage, gilt für genau ein Restaurant und läuft ab (15 min Leerlauf, 60 min absolut)
- [x] Je Konto ist höchstens ein Restaurant gleichzeitig offen; das Ende der Betreiber-Sitzung und ein gesperrtes Konto beenden den Zugriff
- [x] Beginn und Ende stehen unveränderlich im Betreiber-Protokoll (Konto, Restaurant, Zeit), ohne Gästedaten
- [x] Die Restaurant-App zeigt während des Zugriffs durchgehend den Hinweisbalken und die Bestellungen; sie speichert im Betreiber-Zugriff nichts auf dem Rechner
- [x] Der Server weist jede ändernde Anfrage der Betreiber-Sitzung ab (403), als Standard auch für künftige Wege; einzige Ausnahme ist das Beenden des Zugriffs
- [x] Zwei-Tenant-Test: Ein Zugriff für Restaurant A liest nichts in Restaurant B
- [x] Abgelaufenes, fremdes und wiederverwendetes Ticket öffnen nichts
- [x] Die Rolle `fluvo_operator` hat weiterhin kein Recht auf Restaurant-Tabellen (bestehender Test unverändert grün)
- [x] Im Zugriff auf Restaurant A erscheint nichts, was der Browser von Restaurant B gespeichert hat
- [x] Kein Ticket und kein Sitzungswert steht in URL, Log oder Fehlermeldung
- [x] Der Schalter für den Zugriff ist ohne Eintrag aus; dann gibt es weder Knopf noch Wege
- [x] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Nachtrag zu ADR 0075: Formular-Feld statt JSON, neutraler Sitzungsspeicher, vorgezogene Code-Abfrage, Schalter |
| 2 | `tdd-guide`, Skills `fluvo-multi-tenant`, `fluvo-offline-pwa`, `fluvo-design-system`, `fluvo-accessibility` | Tests zuerst je Schritt |
| 3 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | jeder Schritt |
| 4 | `database-reviewer`, `type-design-analyzer`, `compliance-guard` | Schritt 1 und 2: Migration, Datenformen, Protokoll ohne Gästedaten |
| 5 | `tenant-isolation-guard` | Schritt 3 und 4: Zwei-Tenant, RLS-Weg |
| 6 | `react-reviewer`, `a11y-architect`, `e2e-runner` | Schritt 4 und 5: Knopf, Balken, Ablauf als Ganzes |

## Schritte

Fünf Schritte, je ein Pull Request. Bis Schritt 5 bleibt der Weg durch den Schalter dunkel.

1. **Datenformen, Migration, Speicher.** Migration 0065 nimmt `operator.customer_access_started` und `operator.customer_access_ended` ins Betreiber-Protokoll auf. Ein neutraler Speicher im Arbeitsspeicher (`apps/api/src/staff-access/`) hält Ticket und Zugriffs-Sitzung nur als Hash. Tests: Liste und Datenbank-Regel stimmen überein, Kunden-Kennung Pflicht; Ticket einmalig, 60 s, an ein Restaurant gebunden; Leerlauf und absolute Dauer mit hereingereichter Uhr; neues Ticket beendet die alte Sitzung des Kontos; kein Klartext im Speicher.
2. **Sitzung in zwei Arten, Riegel „nur lesen“.** Erkennt auch schon das eigene Cookie über eine hereingereichte Funktion (aus Schritt 3 vorgezogen, noch nicht eingehängt); beide Cookies zugleich ergeben 401. `RequestAuth` wird eine unterscheidbare Vereinigung (`staff` mit Person und Gerät, `operator` mit Konto), ohne Platzhalter-Werte; der Compiler zeigt jede Stelle, die Person oder Gerät liest. Drossel-Schlüssel je Konto über einen gemeinsamen Zugang. `actorOf` wirft für den Betreiber, bis AP-223 den Akteur bringt. Tests: Betreiber-Sitzung auf ändernde Methode 403, auf lesende durch; Restaurant-Sitzungen unverändert.
3. **Einlösen und Erkennen.** `POST /api/staff-access/redeem` auf dem Restaurant-Namen (nicht unter `/api/operator*`) tauscht das Ticket gegen ein eigenes `__Host-`-Cookie und leitet per 303 in die App. Drossel je Adresse, Herkunftsprüfung, kein Ticket in Log, Antwort oder Fehlermeldung. Der Sitzungs-Hook erkennt das Cookie; `/session` liefert eine Betreiber-Variante ohne Person. Die Kontoprüfung reicht die Einhängestelle `app.ts` herein, damit der Hook keinen Betreiber-Code importiert. Der Schalter `FLOVU_OPERATOR_CUSTOMER_ACCESS` (Standard aus) ist aus Schritt 4 hierher vorgezogen; die Protokoll-Einträge und der Aufräum-Takt sind ein eigener Teilschritt vor Schritt 4: Beginn und jedes Ende stehen im Betreiber-Protokoll, ohne geschriebenen Beginn entsteht kein Zugriff, ein nicht schreibbares Ende beendet den Zugriff trotzdem und wird gemeldet. Tests: Zwei-Tenant, abgelaufenes, fremdes, wiederverwendetes Ticket, gesperrtes Konto, Ende der Betreiber-Sitzung, `operator-isolation` unverändert, `pnpm depcruise`.
4. **Betreiber-Seite.** Knopf „In den Betrieb gehen“ auf der Kundenseite, erneute Code-Abfrage, Ticket anlegen, selbst-absendendes Formular zum Restaurant-Namen. Die Betreiber-Seite muss dafür das Absenden eines Formulars an den Restaurant-Namen erlauben (`form-action`). Tests: ohne oder mit falschem Code kein Ticket, Code nur einmal gültig, Schalter aus ergibt 404, kein Ticket in Adresse oder Konsole. Braucht die Kundenseite aus AP-215.
5. **Hinweisbalken, Protokoll, Ablauf als Ganzes.** Balken in der Restaurant-App bei Betreiber-Zugriff, Speichern auf dem Rechner aus, „Zugriff beenden“. Ein gespeicherter Ausfall-Stand eines anderen Restaurants wird im Zugriff nie gezeigt. Scheitert das Einlösen, erscheint eine verständliche Seite statt der nackten Server-Antwort, und der Server hält es fest. Tests: Balken bleibt über alle Ansichten, axe, kein Eintrag im Browser-Speicher, Playwright-Lauf der Vorführung; Vorführ-Skript schaltet den Schalter an.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, 2026-12-14), **Sirat hat freigegeben** am 2026-12-14
- [x] 2 · Testen zuerst — Schritt 1 bis 3: Tests geschrieben, waren rot (Handlungen und Speicher fehlten; der Hook kannte die Betreiber-Sitzung nicht; Einlöse-Weg und Schalter fehlten); ein Fall zu einer Pfad-Schreibweise mit `..` entfernt, weil der Test-Client sie vor dem Absenden auflöst; Protokoll-Teilschritt ebenso (Einträge und Aufräum-Takt fehlten); Schritt 4: 129 neue Fälle, waren rot (Weg, Schema-Felder, Code-Abfrage und Knopf fehlten); Schritt 5: Tests für Balken, Schreibsperre je Seite, Merker, Beenden, Fehlerseiten und Zwei-Tenant-Fälle, waren rot (Wege, Merker und Sperren fehlten); je Prüfbefund ein Test zuerst
- [x] 3 · Bauen — Schritt 1 bis 3: Tests grün, keine Hook-Blockade offen; Protokoll-Teilschritt ebenso; Schritt 4 ebenso, dazu Playwright-Lauf der Übergabe grün; Schritt 5: Tests grün, auf den aktuellen Hauptzweig gebracht, im Zugriff keine Live-Meldung
- [x] 4 · Prüfen — Schritt 1: `code-reviewer`, `security-reviewer`, `database-reviewer`, `type-design-analyzer`; Schritt 2: `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` (alle ohne Vorwissen), Blocker: keine; behoben: Sitzungsbeginn war von außen veränderbar, Personenliste war für den Betreiber lesbar; Schritt 3: `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, Blocker: keine; behoben: Personen-Anmeldung nach einem Zugriff sperrte den Browser aus, Abweisungen am Einlöse-Weg ohne Logzeile, Neuanmeldung im Betreiber-Bereich beendete den Zugriff nicht; Protokoll-Teilschritt: `security-reviewer`, `code-reviewer`, `compliance-guard`, Blocker: keine; benannt: Ende vor Beginn im Protokoll möglich, wenn Abmelden und Einlösen zusammenfallen (kein Zugriff entsteht); Schritt 4: `code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect`, Blocker: keine; behoben: ein vom Browser gesperrtes Formular sah aus wie Erfolg, falscher Code markierte das Feld nicht als fehlerhaft, gelöschte Restaurants waren betretbar; Browser-Test nach Rot geändert (Ursache: Playwright wartet auf das gesperrte Formular wie auf eine Navigation, die nie endet; Beleg: gleicher Befund auf einer Minimalseite ohne flovu-Code; `code-reviewer` ohne Vorwissen: prüft weiter die echte Seite, kein Blocker, danach strenger gefasst; Zeitgrenze verdreifacht wegen des Umfangs: fünf Zustände, drei Breiten, hell und dunkel); Schritt 5: `code-reviewer`, `security-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, `tenant-isolation-guard`, `compliance-guard`, zwei Browser-Läufe; behoben: Nachdruck-Dialog öffnete sich im Zugriff ungesperrt, Personen-Cookie blieb beim Einlösen liegen (Zugriff sofort ungültig), App-Takt hielt den Leerlauf wach, liegengebliebener Merker sperrte den Browser, Restaurantwechsel in anderem Tab unbemerkt, alter Tab beendete einen neueren Zugriff, „Zugriff beenden“ schickte zwei Anfragen, kein Zwei-Tenant-Test fürs Beenden; Nachprüfung (`code-reviewer`, `security-reviewer`, `database-reviewer`): Blocker keine; bekannter Rest: ohne Netz nennen „Heute“ und gesperrte Seiten im Zugriff weiter das Papier; der Grund steht im Zugriff nur einmal im Balken, in Blättern im Blatt-Kopf; „KI an/aus“ im Zugriff gesperrt; leere Annahme sagt im Zugriff noch „Eine Bestellung von Hand beginnt oben.“
- [x] 5 · Verifizieren — Schritt 1 bis 3: `pnpm check:throwaway` grün in einem Lauf; Protokoll-Teilschritt ebenso; Schritt 4: `pnpm check:throwaway` grün in einem Lauf (2026-12-16), Browser-Ablauf grün und seine Gegenprobe rot; nicht geprüft: Vorleser, Windows-Kontrastdesign, 200 % Zoom; Schritt 5: `pnpm check:throwaway` grün in einem Lauf (2026-12-17, auf main 831dd802), Browser-Lauf `betreiber-*` 14 von 14 grün (Deckel der Betreiber-Anmeldung im Testprofil angehoben, `security-reviewer` ohne Befund); nicht geprüft: Vorleser, Kontrastdesign, 200 % Zoom, echtes Ablaufen nach 15/60 min
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung von Schritt 5 bestätigt am 2026-12-17; Schritte 1 bis 4 je einzeln vorgeführt

## Braucht von Sirat

Angefragt 2026-12-14.

- Entscheidungsvorlage: beantwortet am 2026-12-14 — alle sechs Punkte wie empfohlen (ADR 0075)
- Planfreigabe und Code-Ansage: erteilt am 2026-12-14, samt der drei Abweichungen unten
- Bau-Platz: frei seit 2026-12-14 (Sirat hat AP-215 vorgeführt bekommen und den Platz freigegeben)
- Ja zu drei Abweichungen vom Scheiben-Vorschlag in ADR 0075:
  - S1 bleibt am Server rein lesend. Grund: Ohne Akteur `operator:<id>` stünde eine Handlung als Person des Restaurants im Event-Log und ließe sich nie berichtigen (Regel 7); die Sperrliste fehlt noch.
  - Erneute Code-Abfrage und „ein Restaurant gleichzeitig“ wandern aus S3 nach S1. Grund: Der Code läuft nach dem Merge auf dem Produktions-Server; ohne sie wäre ein gestohlenes Betreiber-Cookie allein der Schlüssel zu jedem Restaurant.
  - Das Ticket reist als Formular-Feld, nicht als JSON. Grund: Ein Formular, das der Browser selbst abschickt, kann kein JSON senden.
- Personenliste und Tageszahlen: beantwortet am 2026-12-17 — der Betreiber darf die Personenliste (Namen, wer eine PIN hat) und die Tageszahlen samt Tagesabschluss lesen; Ändern bleibt gesperrt. Umsetzung in Schritt 5
- Code mit ausgeschaltetem Schalter auf dem Produktions-Server, solange Q116 offen ist: durch Auslieferung beantwortet. Sirat hat die Schritte 1 bis 3 am 2026-12-16 nach Hinweis auf diese Frage selbst ausgeliefert, ein ausdrückliches Ja gibt es nicht. Der Schalter bleibt aus
- Rückruf-Zettel der Telefon-KI: beantwortet am 2026-12-14 — für den Betreiber im Zugriff lesbar wie die Bestellungen; Erledigen bleibt gesperrt
- Zeile `FLOVU_OPERATOR_CUSTOMER_ACCESS=` in `.env.example` ergänzen (Agenten fassen die Datei nicht an)
- Ja oder Nein: Sollen Suche und Vorschau (Bestell-, Kunden- und Auskunftssuche) für den Betreiber lesbar werden? Sie sind als ändernde Anfragen gebaut und deshalb bis AP-223 gesperrt
- **Der Schalter geht in Produktion erst an, wenn alles davon steht:** Antwort des Anwalts auf Q116; Hinweisbalken in der Restaurant-App (Schritt 5); Eintrag im Protokoll des Restaurants, den der Inhaber sieht (AP-223); Lücken im Betreiber-Protokoll bewertet (AP-224: Ende bei Neustart fehlt, kein Grund des Endes, Ablauf bis zu einem Takt verspätet; läuft die Betreiber-Sitzung durch Leerlauf ab, endet der Zugriff nicht mit, auch nicht durch Abmelden danach; meldet sich im selben Browser eine Person an oder ab, steht das Ende erst nach Leerlauf im Protokoll); Q112 zur Aufbewahrung geklärt. Einen technischen Riegel dafür gibt es nicht, nur die Einstellung auf dem Server
- Sperr-Hinweis: beantwortet am 2026-12-17 — unter „Code stimmt nicht.“ steht, dass fünf falsche Codes in Folge das Konto sperren. Umsetzung in Schritt 5
- Schritt 5, beantwortet am 2026-12-17: Merker-Cookie ohne Geheimnis, damit die App im Zugriff nichts auf dem Rechner ablegt; Geräteliste lesbar wie die Personenliste; **alle Seiten des Inhaber-Bereichs lesend**, jeder Bearbeiten-Knopf mit sichtbarem Grund gesperrt; Hinweisbalken aus dem vorhandenen Baustein `Notice` (`note--info`), kein neuer Baustein
- Abgrenzung zu AP-224 (Vorschlag, Text dort zieht die Sitzung von AP-224 nach): AP-222 baut „Zugriff beenden“ am Server, den Knopf, den Eintrag im Betreiber-Protokoll und die Seite „Zugriff beendet“; AP-224 baut den Eintrag im Restaurant-Protokoll und den Rückweg zur Kundenseite
- Vorschlag zur Ergänzung von Q116: Im Inhaber-Protokoll stehen auch Namen von Mitarbeitern; die Frage nennt bisher nur Gästedaten
- Antwort des Anwalts auf Q116, bevor der Schalter in Produktion angeht. Wortlaut Q116: Der Betreiber geht in die App eines Restaurants und handelt dort wie der Inhaber; dabei sieht er Gästedaten. Offen: Grundlage im Auftragsvertrag, nur mit Anlass oder jederzeit, Zustimmung oder Information des Restaurants, Protokollpflicht und Frist, wer für Handlungen des Betreibers im Kassen-Protokoll haftet

## Ergebnis

Fertig in fünf Pull Requests; der letzte bringt Balken, Schreibsperre mit sichtbarem Grund, „Zugriff beenden“, deutsche Fehlerseiten und den Browser-Lauf. Der Schalter bleibt in Produktion aus (siehe „Braucht von Sirat“).

Offene Reste: Texte ohne Netz und in der leeren Annahme passen im Zugriff noch nicht; Knopf in `note--info` mit schwachem Kontrast (Design-System); kein Test hält das 60-s-Fenster der Betreiber-Anmeldung fest; von Hand ungeprüft: Vorleser, Kontrastdesign, 200 % Zoom, echtes Ablaufen.

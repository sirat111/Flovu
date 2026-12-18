# AP-224 · Betreiber-Bereich: Zugriff auf den Kundenbetrieb härten (S3)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-16
- **Phase:** Sichern
- **Rang:** 5.63 — Risiko: ein gekapertes Betreiber-Konto erreicht jedes Restaurant
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-16 · **Fertig am:** 2026-12-18

## Ziel

> Als Betreiber will ich einen Zugriff sichtbar beenden können und sicher sein, dass er auch bei Störungen endet, damit ein gekapertes Konto wenig Schaden anrichtet.

Baut auf [AP-222](AP-222-betreiber-kundenzugriff.md) und [AP-223](AP-223-betreiber-kundenzugriff-schreiben.md) auf. Die erneute Code-Abfrage und „ein Restaurant gleichzeitig“ liegen schon in AP-222. Sirat hat am 2026-12-16 angesagt, AP-223 und AP-224 gleichzeitig zu bauen; damit liegen bewusst mehr als zwei Pakete `in Arbeit` (Abweichung von der WIP-Regel, ADR 0018).

**Vorführung** (nur bei Code): `pnpm serve:betreiber:throwaway`, hineingehen, „Zugriff beenden“ drücken; Sirat landet auf der Kundenseite und sieht das Ende in beiden Protokollen. Für Schritt 2 allein: Testlauf, der jedes Ende ohne Zutun mit seinem Grund zeigt.

## Einordnung

- **Berührt:** [FEST] Regel 6, Regel 7, Regel 8 · [STACK] ADR 0075, ADR 0071 · [OFFEN] Q116, Q112
- **Business Brain:** wie AP-222
- **Nicht Teil dieses Pakets:** mehrere Betreiber-Konten oder mehrere Programm-Instanzen (ADR 0075 „Wann neu bewerten“); Akteur, Sperrliste und Einträge im Protokoll des Restaurants (AP-223); Knopf, Ticket-Anlage, Hinweisbalken und der Weg „Zugriff beenden“ selbst (AP-222)

## Abnahmekriterien

- [x] „Verlassen“ beendet den Zugriff, schreibt das Ende in beide Protokolle und führt zurück auf die Kundenseite — geprüft: Datenbank-Tests (Ende mit Grund in beiden Protokollen, nie im Protokoll eines anderen Restaurants) und Browser-Test (5 von 5 grün: Zwischenseite samt axe hell und dunkel, Ankunft auf der Kundenseite, Betreiber bleibt angemeldet, „Zurück“ führt nicht in den Zugriff). Nicht geprüft: Vorleseprogramm; der Browser-Test hält den automatischen Wechsel an und kommt über den Link der Zwischenseite an
- [x] Verhalten beim Notweg des Betreiber-Zugangs (ADR 0071) ist festgelegt und getestet — geprüft: festgelegt in ADR 0075 (Nachtrag 2026-12-16) und in der Ernstfall-Anleitung; Tests grün für „abgeschaltetes Konto beendet den Zugriff im nächsten Takt“ und „Einlösen verlangt weiter die Herkunft des Betreiber-Bereichs“. Nicht geprüft: der Türsteher selbst am Server
- [x] Jedes Ende ohne Zutun (Ablauf, Neustart) hinterlässt einen Protokoll-Eintrag oder ist als Lücke benannt — geprüft: Ablauf, Herunterfahren und ungültiges Konto je mit Test; Absturz und die übrigen Lücken sind unter „Schritte“ benannt
- [x] Läuft die Betreiber-Sitzung von selbst ab oder wird sie verdrängt, endet auch der Zugriff im Restaurant — geprüft: Tests für Leerlauf, absoluten Deckel, Verdrängung, Abmelden und Anmelden mit altem Cookie; nach stillem Ablauf lässt sich weder ein Ticket einlösen noch im Zugriff handeln, auch nicht während der Beginn geschrieben wird. Gekoppelt je Konto (Sirat 2026-12-18)
- [x] `pnpm check` grün — geprüft: `pnpm check:throwaway` am 2026-12-18 mit Exit 0 (20.317 Unit-Tests, 8.091 Datenbank-Tests), zuletzt nach dem Satz im Hinweisbalken. Zwei frühere Läufe waren rot: Vier neue Testdateien verletzten die Importregel für Betreiber-Code (behoben, in den Betreiber-Testordner verschoben); danach ein Test der Betreiber-App aus AP-222, der den Fokus ohne Warten abfragt (einzeln dreimal grün, nicht angefasst, Folgepunkt)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Schritte, Verhalten beim Notweg |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfen, jeder Teilschritt |
| 4 | `database-reviewer`, `compliance-guard` | Abgleich beim Start, Spalte für den Grund, Inhalt der Logzeile |
| 5 | `react-reviewer`, `a11y-architect` | „Verlassen“ (Schritt 1) |

## Schritte

Gebaut wird zuerst Schritt 2, in Teilschritten auf einem Zweig; ein Pull Request, nach AP-222 (Schritt 4 und 5) und AP-223. Neue Tests liegen in neuen Dateien.

1. **„Verlassen“ in der Restaurant-App.** Kein zweiter Knopf und kein zweiter Weg: Der Weg „Zugriff beenden“ aus AP-222 bekommt den Grund „verlassen“ und den Rückweg zur Kundenseite im Betreiber-Bereich. Wartet auf AP-222 Schritt 5 und AP-223.
2. **Notweg und Ende ohne Zutun.**
   - **2a · Eine Stelle für jedes Ende, mit Grund.** Neue Datei `apps/api/src/staff-access/end-of-access.ts`; jede Stelle, die einen Zugriff beendet, reicht ihn mit ihrem Grund dorthin. Die bestehende Ende-Funktion behält ihre Signatur. Dort hängt AP-223 den Eintrag im Protokoll des Restaurants ein. Der Grund steht in einer Logzeile (Restaurant, nie Konto oder Sitzungswert). Tests: jede Stelle gibt ihren Grund weiter; ein scheiterndes Schreiben hält die anderen nicht auf; jedes Ende genau einmal.
   - **2b · Herunterfahren.** Beim geordneten Beenden des Programms steht jedes laufende Ende im Betreiber-Protokoll. Tests: genau ein Ende je Zugriff; ein hängendes Schreiben hält das Beenden nicht über die Frist auf; kein doppeltes Ende mit einem laufenden Aufräum-Takt.
   - **2c · Konto im Aufräum-Takt prüfen, Verhalten beim Notweg.** Ein gesperrtes oder abgeschaltetes Konto oder ein neu gesetzter Zugang beendet den Zugriff spätestens nach einem Takt, auch ohne Anfrage. Tests: Ende mit Grund; die Prüfung verlängert den Leerlauf nicht; eine scheiternde Prüfung beendet nichts und wird geloggt; der Einlöse-Weg verlangt weiter die Herkunft des Betreiber-Bereichs. Dazu ein Satz in `docs/betrieb-ernstfall.md` Abschnitt 10.
   - **2d · Betreiber-Sitzung läuft ab.** Entschieden am 2026-12-16 (Frage 2): wörtlich koppeln, also endet der Zugriff bei jedem Ende der Betreiber-Sitzung, auch bei Ablauf und Verdrängung, mit dem Grund „Betreiber-Sitzung beendet“. Gebaut wird frühestens nach dem Merge von AP-222 oder in Absprache, wer es baut: Die Behebung liegt im Sitzungsspeicher des Betreiber-Bereichs (`packages/core/src/operator-auth/`, `apps/api/src/operator/routes.ts`). Befund aus der Prüfung von AP-222 (2026-12-16, am Code gelesen, nicht nachgestellt): Ist die Betreiber-Sitzung abgelaufen oder von einer sechsten Anmeldung verdrängt, vergisst der Speicher sie still; auch „Abmelden“ oder eine neue Anmeldung danach beenden den Zugriff dann nicht, obwohl die Seite „abgemeldet“ zeigt. Test dazu: Uhr über 30 Minuten stellen, Zugriff wach halten, abmelden, der Zugriff muss 401 geben.
   - **2e · Grund im Betreiber-Protokoll.** Nach Frage 3: eine Spalte für den Grund (Migration, Nummer erst kurz vor dem Pull Request aus dem dann aktuellen `main`). Ein Nachtragen beim Start gibt es nach Frage 4 nicht.
   - **2f · Einlösen gegen Takt und Herunterfahren.** Erst nach AP-223 auf `main`, weil die Behebung an der gemeinsamen Stelle `redeem-route.ts` liegt, an der AP-223 seinen Eintrag einhängt: Eine frisch eingelöste Sitzung liegt schon im Speicher, während ihr Beginn noch geschrieben wird. Beendet der Takt oder das Herunterfahren sie in diesem Augenblick, steht das Ende vor dem Beginn im Protokoll oder, wenn der Beginn scheitert, ohne Beginn. Ein Zugriff entsteht dabei nicht.
3. **Meldung an den Wächter** bei jedem Beginn eines Zugriffs (Frage 6), ohne Restaurant und ohne Konto; dazu ein Nachtrag zu ADR 0060, weil der Meldeweg bisher nur Fehler meldet.

**Plan für den Rest** (`planner` und `architect`, 2026-12-18; von Sirat freigegeben am 2026-12-18). Reihenfolge, je Punkt ein Commit mit Tests zuerst:

- **M · Stapeln.** Der lokale Zweig von AP-223 (enthält `main` samt AP-222) wird in diesen Zweig gemergt; Konflikte in `apps/api/src/app.ts`, der Übersicht und ADR 0075. Danach nennt jede Stelle, die einen Zugriff beendet, ihren Grund; der bestehende Schreiber für beide Protokolle hängt als die eine Senke an der Ende-Stelle. Weicht von der Absprache „erst wenn AP-223 auf `main` liegt“ ab, weil AP-223 vorerst nicht gepusht wird. Test: jedes Ende steht genau einmal in beiden Protokollen, nie im Protokoll eines anderen Restaurants.
- **2e · Grund im Betreiber-Protokoll.** Liste der Gründe nach `packages/schemas`; Spalte `end_reason` mit zwei eigenen Bedingungen und Schreibrecht nur auf diese Spalte, nach dem Muster der Migration 0067; die Liste der Handlungen bleibt unberührt. Nummer voraussichtlich 0070. Neuer Grund für das ausgleichende Ende, wenn der Beginn im Protokoll des Restaurants scheitert. Alte Enden bleiben ohne Grund; ins Protokoll des Restaurants geht kein Grund.
- **2d · Betreiber-Sitzung endet.** Der Sitzungsspeicher des Betreiber-Bereichs meldet Ablauf und Verdrängung; `app.ts` legt ihn an und koppelt ihn an die Ende-Stelle; der Aufräum-Takt räumt auch abgelaufene Betreiber-Sitzungen. Gekoppelt wird je Konto, wie heute beim Abmelden.
- **2f · Einlösen.** Die Sitzung kommt erst in den Speicher, wenn ihr Beginn geschrieben ist.
- **1 · „Zugriff beenden“.** Grund „verlassen“; eine schon abgelaufene Sitzung bekommt „abgelaufen“. Der Rückweg zur Kundenseite kommt als feste Adresse vom Server (keine offene Weiterleitung); die Restaurant-App geht nach dem Klick dorthin.
- **3 · Meldung bei jedem Beginn.** Eigene Art, die weder gebündelt noch gedeckelt wird, damit auch ein zweiter Beginn sofort ankommt; scheitert die Meldung, beginnt der Zugriff trotzdem. Voraussetzung vor dem Einschalten in Produktion: Die Rücksetz-Adresse des Wächters ist gesetzt (von hier nicht prüfbar).
- **Doku.** Nachträge zu ADR 0075 und ADR 0060, Ernstfall-Anleitung, Code-Übersicht. Die volle Prüfkette läuft einmal am Ende.

Benannte Toleranz: Ein Ablauf steht bis zu einem Takt (30 s) später im Protokoll; handeln lässt sich in dieser Zeit nicht, weil der Speicher die abgelaufene Sitzung schon abweist.

Benannte Lücken (maßgeblich: ADR 0075, Nachtrag 2026-12-18, Punkt 8): Ein Absturz oder ein hartes Beenden des Programms hinterlässt einen Beginn ohne Ende; das bleibt nach Frage 4 so. Reißt die Verbindung zur Datenbank ab, nachdem ein Beginn schon geschrieben ist, bleibt im betroffenen Protokoll ein Beginn ohne Ende, den keine Meldung als offen benennt. Eine Anfrage, die beim Ende eines Zugriffs schon bearbeitet wird, läuft zu Ende; ihre Handlung kann zeitlich nach dem Ende im Protokoll stehen. Ohne gesetzte Rücksetz-Adresse bleibt der Wächter nach dem ersten Beginn eines Zugriffs auf „gestört“.

Folgepunkt außerhalb dieses Pakets (bestand schon vorher): Die Einzelfristen aller Schleifen beim Herunterfahren ergeben zusammen mehr als die harte Grenze von 10 Sekunden in `server.ts`; bei einer gestörten Datenbank endet der Prozess dann, bevor der Meldeweg geleert ist.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, `architect`), **Sirat hat freigegeben** am 2026-12-16 (Schritt 2a bis 2c samt Notweg-Festlegung) und am 2026-12-18 (Rest)
- [x] 2 · Testen zuerst — je Schritt Tests zuerst (`tdd-guide`), waren rot: Es fehlten die Ende-Stelle, der Grund im Protokoll, die Kopplung an die Betreiber-Sitzung, die Reihenfolge beim Einlösen, der Rückweg und die Meldung beim Beginn
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; bestehende Erwartungen nur geändert, wo sich die Anforderung geändert hat (Antwort, wenn ein Zugriff während seines Beginns endet; Fehlerart vor dem Aufräum-Durchlauf; Ziel nach „Zugriff beenden“ im Browser-Test), je im Commit begründet
- [x] 4 · Prüfen — jeweils frische Prüfer ohne Vorwissen, Blocker: keine. Schritt 2a bis 2c: `code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `compliance-guard`. Rest: dazu `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect`; danach zwei Nachprüfungen der Nachbesserungen. Funde, zurück nach 2 und 3: Zwischenseite sagte nicht, wohin es geht, und bot keinen Link; Zugriff überlebte eine still abgelaufene Betreiber-Sitzung bis zum nächsten Takt, zuletzt noch während der Beginn geschrieben wird; ein Ende während des Beginns löste eine falsche Störungsmeldung aus; ein Beginn ohne Ende blieb unbenannt; zwei Störungen meldeten sich unter einer Art; ein werfender Logger konnte Meldungen verdrängen; Rückweg wartete im Ablauf-Fall auf das Aufräumen
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (Exit 0, siehe Abnahmekriterien); Browser-Test `e2e/betreiber-zugriff.spec.ts` 5 von 5 grün; Sicherheit: `security-reviewer` ohne Blocker, kein Geheimnis im Diff, keine neue Abhängigkeit; `pnpm audit --prod` meldet eine mittlere Lücke in `semver` über `fastify`, die schon vorher bestand; Pflicht-Bereich Mandantentrennung: `tenant-isolation-guard` ohne Leck
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-18 („Ja, passt“); `/handoff` geschrieben, ADRs und Code-Übersicht nachgezogen, Ist-Architektur unverändert

## Braucht von Sirat

Angefragt 2026-12-16.

- Planfreigabe für Schritt 2 (2a bis 2c) samt der Absprachen mit AP-222 und AP-223: erteilt am 2026-12-16
- Frage 1 · Notweg: beantwortet am 2026-12-16 — der Notweg am Türsteher lässt einen laufenden Zugriff unberührt und sperrt von selbst neue Zugriffe; bei Verdacht auf ein übernommenes Konto beendet der Befehl `disable` den Zugriff spätestens nach einem Takt
- Frage 2 · Ablauf der Betreiber-Sitzung: beantwortet am 2026-12-16 — wörtlich koppeln. Der Zugriff endet, sobald die Betreiber-Sitzung endet, auch durch Ablauf (meist 30 Minuten nach dem letzten Klick im Betreiber-Bereich) oder Verdrängung; ADR 0075 bleibt dazu unverändert
- Frage 3 · Grund des Endes: beantwortet — „Ja, ohne Nachtrag“: Der Grund steht dauerhaft im Betreiber-Protokoll, als eigene Spalte (eine Migration) (am 2026-12-18 in der koordinierenden Sitzung gewählt, von dort im Wortlaut übermittelt)
- Frage 4 · Absturz: beantwortet mit derselben Antwort — kein Nachtragen beim Start; ein Beginn ohne Ende nach einem Absturz bleibt eine benannte Lücke
- Frage 5 · „Verlassen“: beantwortet — „Zurück zur Kundenseite“: „Zugriff beenden“ beendet den Zugriff, das Ende steht in beiden Protokollen, die Betreiber-Sitzung bleibt bestehen (am 2026-12-18 in der koordinierenden Sitzung gewählt, von dort im Wortlaut übermittelt)
- Frage 6 · Meldung an den Wächter: beantwortet — „Ja, bei jedem Beginn“ eines Zugriffs (am 2026-12-18 in der koordinierenden Sitzung gewählt, von dort im Wortlaut übermittelt)
- Commit, Push und Pull Request: „Nur committen, nicht pushen“ (2026-12-18, in dieser Sitzung bestätigt); Push und Pull Request erst auf eigene Ansage
- Planfreigabe für den Rest (Stapeln auf den Zweig von AP-223, Schritte 2d bis 2f, 1 und 3): erteilt am 2026-12-18, samt der Annahmen „gekoppelt wird je Konto“ und „abgelaufen statt verlassen bei schon abgelaufenem Zugriff“
- Frage 7 · Kopplung je Konto oder je Betreiber-Sitzung: beantwortet am 2026-12-18 — „Je Konto lassen“: Endet irgendeine Betreiber-Sitzung des Kontos, auch eine vergessene auf einem anderen Gerät, endet der Zugriff
- Frage 8 · Hinweisbalken: beantwortet am 2026-12-18 — „Ja, dazusagen“: Neben der Uhrzeit steht „Er endet früher, wenn deine Anmeldung im Betreiber-Bereich abläuft.“
- Vor dem Einschalten in Produktion: Rücksetz-Adresse des Wächters setzen (`FLOVU_ERROR_REPORT_RESET_URL`), sonst bleibt er nach dem ersten Beginn auf „gestört“; Q116 bleibt offen, der Schalter bleibt aus

## Ergebnis

Gebaut, geprüft, verifiziert und vorgeführt. Alles liegt lokal auf dem Zweig, gestapelt auf den Zweig von AP-223; nichts ist gepusht.

- **Gebaut:** Jedes Ende eines Zugriffs läuft über eine Stelle und trägt seinen Grund im Betreiber-Protokoll (Spalte `end_reason`). Der Zugriff endet mit jedem Ende der Betreiber-Sitzung, je Konto. Eine Sitzung entsteht erst nach geschriebenem Beginn. „Zugriff beenden“ führt zurück zur Kundenseite. Jeder Beginn geht als Meldung an den Wächter. Entscheidungen in ADR 0075 und ADR 0060, Nachträge 2026-12-18.
- **Vor dem Pull Request:** `main` nachziehen und die Migration umnummerieren (0070 und 0071 sind auf `main` inzwischen vergeben), danach die Prüfkette erneut.
- **Vor dem Einschalten in Produktion:** Q116 beantwortet; Rücksetz-Adresse des Wächters gesetzt.
- **Nicht geprüft:** Vorleseprogramm, echter Wächter, Türsteher am Server.
- **Folgepunkte außerhalb des Pakets:** wackelnder Fokus-Test in `apps/web-operator/src/areas/customers/enter-restaurant.test.tsx` (AP-222); Warnung `LOG_WRITE_FAILED` in den Unit-Läufen der API; Gesamtfrist der Schleifen beim Herunterfahren.

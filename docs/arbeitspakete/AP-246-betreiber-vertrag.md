# AP-246 · Betreiber-Bereich S3d: Vertrag je Kunde mit Verlauf

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-22 · **Zuletzt geändert:** 2026-12-22
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-22 (Schritt 2 und 3)
- **Phase:** Sichern
- **Rang:** 5.605 — Notwendigkeit: Abrechnung und Marge rechnen später mit dem Vertrag
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-22 · **Fertig am:** 2026-12-22

## Ziel

> Als Betreiber will ich je Kunde festhalten, welche Module er zu welchem Preis gebucht hat, damit die Abrechnung später weiß, was ab wann vereinbart war.

Der Vertrag entsteht aus der Preisliste und lässt sich je Kunde anpassen. Jede Änderung ist eine neue Fassung mit „gültig ab“; alte Fassungen bleiben stehen. Es wird noch nichts abgerechnet und nichts freigeschaltet.

**Vorführung:** je Schritt mit Code eine.
Schritt 2 im Terminal (`pnpm demo:betreiber:throwaway`): Vertrag für Restaurant A anlegen, zweite Fassung anfügen, B bleibt leer; Ändern und Löschen weist die Datenbank ab; das Protokoll nennt den Kunden, keine Beträge.
Schritt 3 im Browser (`pnpm serve:betreiber:throwaway`): Vertrag aus der Preisliste ableiten, einen Preis ändern, zweite Fassung anlegen, Verlauf ansehen; eine neue Preisliste ändert den Vertrag nicht. Alle Beträge erkennbar erfunden.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Stichtag und Vorbelegung sind Code), Regel 6 (Schreibrecht auf eine weitere Tabelle mit Kunden-Kennung: keine Ausnahme, aber Sirats Ja vom 2026-12-10 galt nur den Rechnungsdaten), Regel 8 · [STACK] ADR 0069 (Nachtrag nötig), ADR 0071, ADR 0032 · [OFFEN] Q98, Q112, Q114; Q113 erst beim Monatsblatt
- **Business Brain:** A31 `[Entschieden]`, Akzeptanz beim Wirt `[Unvalidated]`; Seite `Preismodell fluvo`. Echte Preise und Sätze stehen nie im Repo, in der Vorführung oder in Commits
- **Nicht Teil dieses Pakets:** Freischaltung aus dem Vertrag (`hasEntitlement` bleibt unverändert, [FEST] Nr. 5), Sperren eines Restaurants (FA-21), Abrechnungszeilen, Monatsblatt, Kosten, Marge, Notizen, Eingabemaske für Rechnungsdaten (S4b), Löschen, das unterschriebene Papier

## Abnahmekriterien

- [x] Nachtrag zu ADR 0069 gilt: Der Betreiber darf Vertrags-Fassungen anfügen, gebunden an genau einen Kunden
- [x] `fluvo_operator` liest alle Verträge und fügt nur für den Kunden der Transaktion an; ändern, löschen und leeren weist die Datenbank ab; `fluvo_app` hat kein Recht
- [x] Zwei-Kunden-Test: Mit Kunde A bleibt B unverändert, die Antwort zu A enthält nie B, das Protokoll nennt A, ein unbekannter Kunde ergibt 404
- [x] Der Rechte-Wächter kennt die Tabelle; Gegenproben schlagen an, darunter eine Änderungs-Policy auf einer Tabelle, die nur Anfügen erlaubt
- [x] Fassung und genau ein Protokolleintrag `operator.contract_versioned` entstehen in einer Transaktion; scheitert das eine, fehlt auch das andere
- [x] Je Modul ist „nicht gebucht“ von „gebucht für 0 Euro“ unterscheidbar; Beträge sind ganze Cent, der Satz ganze Hundertstel Prozent
- [x] Stichtag: Es gilt das späteste „gültig ab“ bis zu diesem Tag, bei gleichem Datum die zuletzt angelegte Fassung; Tests für „vor der ersten Fassung“, Grenztag, gleiches Datum, rückdatierte Fassung
- [x] Die erste Fassung ist aus der Preisliste vorbelegt, jede weitere aus der Fassung, die am gewählten Datum gilt; ein anderes Datum füllt nur, was nicht angefasst ist; eine spätere Preisliste ändert keinen Vertrag
- [x] Doppelklick oder zweites Fenster: Auf veraltetem Stand entsteht keine Fassung (409); Kennung im Auftrag anders als im Pfad ergibt 409
- [x] GET schreibt nie; ohne Sitzung 401, ohne gültige Herkunft 403, ungültige Eingabe 400
- [x] Schalter: Ohne ausdrückliche Einstellung gibt es die Wege nicht (404) und auf der Kundenseite keinen Vertrags-Block; Tests für an und aus
- [x] Beträge, Sätze und Status stehen nur in der Antwort an den angemeldeten Betreiber, nie in Log, Fehlermeldung, Protokoll, Adresse oder Fenstertitel
- [x] Sirat hat den Entwurf im Prototyp gesehen, bevor die Oberfläche gebaut wird
- [x] Block und Formular zeigen normal, leer, Fehler und „Server nicht erreichbar“; Tastatur, axe hell und dunkel ohne Befund; Browser-Lauf grün; ganzer Bildschirm gegen den Prototyp geprüft
- [x] Datenwörterbuch nennt Klasse und offenen Löschweg; eine Sicherung mit Verträgen lässt sich zurückspielen (`pnpm check:restore`)
- [x] `hasEntitlement` ist unverändert; `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, `compliance-guard` | Zerlegung, Schreibrecht, Schalter (erledigt 2026-12-22) |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility`, `a11y-architect` | Schritt 1: Entwurf im Prototyp |
| 3 | `architect` | Schritt 2: Nachtrag zu ADR 0069, nach Sirats Ja |
| 4 | `tdd-guide`, Skills `fluvo-multi-tenant`, `fluvo-compliance` | Schritt 2: Tests zuerst für Rechte, zwei Kunden, Stichtag, Protokoll, Log |
| 5 | `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer`, `code-reviewer` | Schritt 2: Prüfung ohne Vorwissen |
| 6 | `tdd-guide`, `react-reviewer`, `a11y-architect`, `code-reviewer`, `e2e-runner` | Schritt 3: Oberfläche und Browser-Lauf |
| 7 | `doc-updater`, `code-erklaerer`, `architektur-chronist` | Sichern |

## Schritte

Drei Schritte, zwei Pull Requests. Schritt 1 und 2 können nebeneinander laufen; Schritt 3 braucht beide.

1. **Entwurf im Prototyp** (kein Code). Der Prototyp kennt heute nur Kundenliste und Preisliste, keine Kundenseite und keinen Vertrag. Neuer Ordner `docs/konzept/oberflaechen/prototyp/betreiber-vertrag/`: Kundenseite mit Vertrags-Block (ohne Vertrag, mit gültiger Fassung, mit Verlauf und künftiger Fassung), Formular für erste und weitere Fassung, Fehlerfälle; hell, dunkel, schmal. Zu klären ist dort, wie sich „Status des Vertrags“ (aktiv) und „Stand der Fassung“ (gültig, künftig, abgelöst, ersetzt) unterscheiden. Das Formular bekommt eine eigene Adresse unter dem Kunden, wie bei der Preisliste. Fehlt ein Baustein, zuerst im Design-System ergänzen.
2. **Server** (Pull Request 1). Vorschlag für den ADR-Nachtrag und den Bau:
   - Tabelle `operator_contract_versions`: Kunden-Kennung mit Verweis auf `tenant_directory`, laufende Nummer je Kunde (eindeutig, zugleich erwarteter Stand), „gültig ab“, Status, je Modul eine Preisspalte (leer = nicht gebucht), Anzahl weiterer Küchenstationen, Provisionssatz, Einrichtungsgebühr, optionaler Mindestbetrag. Werte werden aus der Preisliste kopiert, nie nachgeschlagen.
   - Rechte: lesen über alle Kunden, anfügen nur gebunden an `app.operator_customer_id` über `withOperatorCustomer`. Keine Änderungs- oder Lösch-Policy für irgendeine Rolle.
   - Schema `@fluvo/schemas/operator-contract`, zwei Wege unter `/api/operator/customers/:tenantId/contract` (Verlauf lesen, Fassung anfügen), eigener Schalter `FLOVU_OPERATOR_CONTRACT`.
   - Nachziehen: Rechte-Wächter, Rückspielprobe, Vorführ-Abschnitt, Datenwörterbuch, `security.md`, Skill `fluvo-multi-tenant`, Zusatz zu Q112 im [Konzept](../konzept/betreiber-bereich.md) §7: „Auch für den Vertrag je Kunde: Welche Frist gilt nach Vertragsende, und wie wird gelöscht, obwohl Fassungen nur angefügt werden?“
3. **Oberfläche** (Pull Request 2). Block „Vertrag“ in `CUSTOMER_BLOCKS`, Seite für das Formular, Browser-Lauf. Zwei Stellen im heutigen Code müssen mit: `CustomerPage.tsx` nimmt hinter `/kunden/` nur eine Kennung an, und ein Block lässt sich heute nicht ausblenden, wenn sein Schalter aus ist; dafür nennt die Antwort zum Kunden den Vertrag wie heute den Weg in den Betrieb (`can_enter`). Aus der Prüfung des Entwurfs (`a11y-architect`, 2026-12-22, kein Blocker) mitzunehmen: Erscheinen oder verschwinden Felder, sagt es die dauerhafte Live-Region der App an, auch wenn „Weitere Küchenstation“ mit dem Küchenmanager wegfällt; nach einem Eingabefehler geht der Fokus zum ersten falschen Feld, einen Konflikt sagt die Live-Region an; jedes Preisfeld nennt für Vorleser sein Modul.

Technische Vorgaben ohne Rückfrage: Vorbelegt wird aus der Preisliste, die am „gültig ab“ gilt; gibt es für diesen Tag keine, aus der heutigen, und das Formular sagt, aus welcher. Ein geändertes Datum überschreibt nichts, was schon eingetippt ist. Die Einrichtungsgebühr steht in jeder Fassung; dass sie nur einmal berechnet wird, regelt das Abrechnungs-Paket. Berichtigt wird mit einer neuen Fassung desselben Datums.

**Risiken**

- Ein eingetragener echter Vertrag lässt sich ohne neue Migration nicht löschen und steht in den Sicherungen. Gegenmittel: Schalter aus.
- Eine rückdatierte Fassung könnte später in einen abgeschlossenen Monat greifen. Heute rechnet nichts damit; das Monatsblatt-Paket muss abgeschlossene Monate schützen.
- Einen falsch gewählten Kunden erkennt die Datenbank nicht. Gegenmittel: Zwei-Kunden-Test, Kennung im Auftrag.
- Vertrag und Freischaltung laufen auseinander, bis die Freischaltung aus dem Vertrag kommt (Bauregel im Konzept §3). Heute sind alle Module für alle frei.
- Migrationsnummer: 0073, geprüft gegen `origin/main` am 2026-12-22 ([AP-224](AP-224-betreiber-kundenzugriff-haertung.md) ist gemergt und trägt 0072). Kurz vor dem Pull Request erneut prüfen.
- Auf dem Rechner läuft nur ein schwerer Testlauf gleichzeitig (Skill `fluvo-testlauf`); parallele Sitzungen kosten Wartezeit.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, `architect`, `compliance-guard`, 2026-12-22), **Sirat hat freigegeben** am 2026-12-22
- [x] 2 · Testen zuerst — Tests für Schritt 2 geschrieben (`tdd-guide`, 2026-12-22), waren rot, weil Schema, Tabelle, Funktionen und Wege fehlten; Schritt 3 ebenso (Block, Formular und Seiten fehlten)
- [x] 3 · Bauen — Schritt 2 und 3: gezielte Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — Schritt 2 durch `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer`, `code-reviewer` (ohne Vorwissen, 2026-12-22), Nachbesserungen und Migration 0073 gegengelesen; Schritt 3 durch `react-reviewer`, `a11y-architect`, `code-reviewer`, Nachbesserungen gegengelesen; Blocker: keine
- [x] 5 · Verifizieren — Schritt 2: `pnpm check:throwaway` grün (2026-12-22), `pnpm audit --prod` ohne Fund, Rückspielprobe grün, beides auf dem Stand mit AP-224; Abweichung: `test:coverage` im Arbeitsordner nicht lauffähig, Regel-Dateien zu 100 % gemessen, Pflichtbereiche von Hand geprüft; Schritt 3: `pnpm check:throwaway` und Browser-Lauf zum Vertrag grün auf dem Stand mit AP-247 (2026-12-22), `pnpm audit --prod` ohne Fund, `security-reviewer` und `tenant-isolation-guard` ohne Befund, dieselbe Abweichung
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-22 („Passt so“); `/handoff` geschrieben, Code-Übersicht nachgezogen, Ist-Architektur unverändert

## Braucht von Sirat

Entschieden von Sirat am 2026-12-22, alles nach Empfehlung („Ja, alles so bauen“):

- **Schreibrecht:** Der Betreiber darf Vertrags-Fassungen anfügen, je Vorgang für genau einen Kunden; ändern und löschen nie
- **Schalter:** eigener Schalter, in der Produktion aus, bis Q112 und Q114 beantwortet sind
- **„Gültig ab“** darf in der Vergangenheit liegen; das Formular weist darauf hin
- **Vertragsbeginn** ist kein eigenes Feld, sondern der erste Tag mit Status „aktiv“ (weicht vom Konzept §3 ab). Kommt ein gekündigter Kunde zurück, zählt der neue Beginn (Sirat 2026-12-22: „Der neue Beginn“); eine Pause unterbricht den Vertrag nicht
- **Regeln für Module:** Basis ist immer dabei; „Weitere Küchenstation“ nur mit Küchenmanager und mit Anzahl; Mindestbetrag nur, wenn KI-Telefon oder WhatsApp gebucht ist
- **Status:** Einrichtung, aktiv, pausiert, gekündigt; jeder Wechsel ist eine neue Fassung; „gekündigt“ gilt ab dem ersten Tag ohne Vertrag. Ob Einrichtung und Pause etwas kosten, bleibt offen bis zum Abrechnungs-Paket
- **Kopf der Kundenseite** bleibt, wie er ist; Beginn und Status stehen im Vertrags-Block
- **Vorbelegung einer weiteren Fassung:** aus der Fassung, die am gewählten Datum gilt (Sirat 2026-12-22 auf „Soll das Formular die Fassung übernehmen, die am gewählten Datum gilt?“: „Ja, die am Datum gilt“). Verworfen: heute gültig, zuletzt angelegt. Der erwartete Stand beim Speichern bleibt die zuletzt angelegte
- **Vorführung von Schritt 3** bestätigt („Passt so“), samt den neuen Sätzen: Gilt am gewählten Datum noch keine Fassung, kommt die Vorbelegung aus der ersten; am Datum steht der Hinweis, dass eine spätere Fassung unverändert bleibt
- **Planfreigabe und Code-Ansage** für Schritt 2 und 3: erteilt; Entwurf der Kundenseite bestätigt, Schritt 3 beginnt, sobald der Server steht
- **Commit, Push und Pull Request** für Schritt 2: von Sirat angesagt am 2026-12-22

Offen:

- Commit, Push und Pull Request für Schritt 3 brauchen eine eigene Ansage
- Zeile `FLOVU_OPERATOR_CONTRACT=` in `.env.example` (leer = aus, sonst `on` oder `off`; Agenten fassen die Datei nicht an)

## Ergebnis

Schritt 1: Entwurf liegt unter `docs/konzept/oberflaechen/prototyp/betreiber-vertrag/`, Kontraste grün, kein Überlauf bei 1280, 800, 390 und 320 px; von Sirat am 2026-12-22 bestätigt („Ja, so bauen“). Schritt 2: ADR-Nachtrag steht, vom `architect` gegengelesen; Server gebaut, auf dem Stand von `main` mit AP-223; sechs unabhängige Prüfungen ohne Blocker; zwei Nachbesserungen erledigt, volle Prüfkette grün, gemergt als [Pull Request 371](https://github.com/sirat111/Flovu/pull/371). Schritt 3: Block, Verlauf und Formular gebaut, Prüfungen ohne Blocker, Prüfkette grün, Vorführung bestätigt. Nicht geprüft: echtes Vorleseprogramm, echtes Kontrastdesign von Windows, 200 % Zoom von Hand (640 px als Ersatz geprüft).

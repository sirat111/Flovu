# Betreiber-Bereich: Abrechnung und Marge je Kunde

- **Status:** abgenommen (Sirat, 2026-12-08) — nach Kreuzverhör und Gegenlesen durch `compliance-guard`; Q111–Q114 bleiben offen
- **Paket:** [AP-204](../arbeitspakete/AP-204-betreiber-bereich-abrechnung.md) · **ADR:** [0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md)
- **Gebaut wird** als Scheibe direkt nach dem Voice-Modul. Bis dahin gilt nur die Messvorgabe (Abschnitt 4).

Der Betreiber-Bereich ist Sirats eigene Oberfläche. Er beantwortet zwei Fragen: Was stelle ich diesem Kunden für den Monat in Rechnung? Verdiene ich an diesem Kunden?

Preise, Sätze und Kosten stehen nicht in diesem Dokument. Sie liegen im Business Brain (`Preismodell fluvo`) und später als Daten im System; Kostensätze in einer Datei auf dem Server, nie im Repo.

## 1. Entscheidungen (Sirat, 2026-12-01)

| # | Thema | Entscheidung |
|---|---|---|
| 1 | Hauptaufgabe | Abrechnung und Marge je Kunde, mit schlanker Kundenliste. Kein Vertriebs-CRM, keine Betriebsüberwachung (die ist FA-22). |
| 2 | Rechnungsgrundlage | Monats-Abo je gebuchtem Modul plus Provision in Prozent auf den Warenwert jeder Bestellung über KI-Telefon und WhatsApp (ohne Liefergebühr und Zuschläge). Minuten und Nachrichten werden zusätzlich gemessen, als Kosten. |
| 3 | Ergebnis am Monatsende | Ein Abrechnungsblatt je Kunde und Monat (Ansicht, PDF, CSV). Die Rechnung mit Nummer und Steuer entsteht außerhalb von flovu. |
| 4 | Provision ab wann | Ab Anlage der Bestellung durch die KI. Ein späteres Storno ändert nichts. |
| 5 | Übergabe an einen Menschen | Keine Provision; die Bestellung entsteht über die Annahme (Kanal „manuell“). Barzahlung ist provisionspflichtig: Es zählt der Kanal, nicht die Zahlart. |
| 6 | Kosten | Selbst gemessene Menge mal Kostensatz mit Gültig-ab-Datum; die Sätze liegen als Datei auf dem Server, außerhalb des Repos. Einmal im Monat Handabgleich mit der Anbieter-Rechnung. |
| 7 | Preise | Preisliste als Vorgabe, je Kunde ein überschreibbarer Vertrag. Jede Änderung mit Gültig-ab-Datum. |
| 8 | Form | Eigener Bereich im Browser, im selben System. Erst die Rechenlogik, dann die Oberfläche. |
| 9 | Startseite | Siehe Abschnitt 5. |
| 10 | Kundenseite | Acht Blöcke, gestaffelt gebaut. Siehe Abschnitt 5. |
| 11 | Monatsblatt | Laufender Monat ist Vorschau. Abschluss per Klick friert ein. Fehler nur über ein Korrekturblatt. |
| 12 | Zugang | Nur Sirat, ein Konto, Passwort plus zweiter Faktor, getrennt von den Restaurant-Logins. |
| 13 | Zeitpunkt | Jetzt festlegen, mit dem Voice-Modul bauen. |
| 14 | Fixkosten | Feste Kosten je Kunde zählen in die Marge. Gemeinkosten werden nicht umgelegt. |
| 15 | Sicht des Wirts | Erste Version nur für Sirat. Das Blatt trennt von Anfang an, was der Wirt sehen darf, von internen Zahlen. Richtung: Anzeige im Inhaber-Bereich. |

## 2. Rechenregeln

**Provisionspflichtig** ist eine Bestellung, wenn alle Punkte zutreffen:

- Sie wurde über den Kanal KI-Telefon oder WhatsApp angelegt.
- Sie ist keine Testbestellung (FA-22: Testbestellungen zählen nirgends).
- Sie fällt nach Ortszeit des Restaurants in den Monat. Maßgeblich ist der Zeitpunkt der Anlage.

**Bemessungsgrundlage** ist der Warenwert bei Anlage, nach Angebots-Rabatten, ohne Liefergebühr und Zuschläge. Er wird bei Anlage fest abgelegt. Spätere Änderungen, ein Teil-Storno oder eine Hand-Summe ändern die Provision nicht (Sirat, 2026-12-08).

**Provision** = Warenwert mal Provisionssatz des Vertrags, der am Tag der Anlage gilt. Rundung je Bestellung auf ganze Cent, die Regel wird beim Bau festgelegt und im Blatt genannt.

**Abo** = Summe der Modulpreise des Vertrags. Wird ein Modul mitten im Monat gebucht oder abbestellt, wird tagesgenau gerechnet (FA-21).

**Mindestbetrag** (optional im Vertrag): Liegt die Provision des Monats darunter, wird die Differenz als eigener Posten ausgewiesen.

**Kosten** je Kunde und Monat = Voice-Sekunden mal Satz, plus gebührenpflichtige WhatsApp-Nachrichten mal Satz, plus feste Kosten je Kunde. Es gilt jeweils der Satz, der am Tag der Nutzung gültig war.

**Marge** = Abo plus Provision minus Kosten, in Euro und Prozent. Die Marge ist eine interne Zahl.

Alle Beträge sind ganze Cent. Der Server rechnet, die Oberfläche zeigt nur an.

## 3. Daten des Betreiber-Bereichs

Eigene Daten des Betreibers, keine Daten eines Restaurants:

- **Preisliste:** Vorgabe je Modul, Provisionssatz, Setup-Gebühr.
- **Vertrag je Kunde:** Status (Einrichtung, aktiv, pausiert, gekündigt), gebuchte Module mit Preis, Provisionssatz, Setup-Gebühr, optionaler Mindestbetrag. Jede Fassung hat ein Gültig-ab-Datum; alte Fassungen bleiben erhalten. Der Vertragsbeginn ist kein eigenes Feld, sondern der erste Tag mit Status „aktiv“ im laufenden Vertrag; nach einer Kündigung zählt der neue Beginn ([ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) Nachtrag 2026-12-22).
- **Rechnungsdaten je Kunde:** Firmenname (einzige Pflichtangabe), Rechnungsanschrift, Steuernummer und USt-ID getrennt, Ansprechpartner mit E-Mail und Telefon.
- **Kostensätze:** je Kostenart (Voice je Minute, WhatsApp je Nachricht, feste Posten je Kunde und Monat) mit Gültig-ab-Datum; feste Posten je Kunde überschreibbar.
- **Monatsblatt:** je Kunde und Monat; Zustand Vorschau, abgeschlossen oder Korrektur; nach Abschluss unveränderlich und in sich vollständig (alle Posten, Sätze und Rechnungsdaten als Kopie). „Rechnung gestellt“ (mit externer Rechnungsnummer und Datum) und „bezahlt“ (mit Datum) sind angefügte Ereignisse zum Blatt; das eingefrorene Blatt selbst wird nie geändert.
- **Notizen je Kunde:** Freitext mit Datum.
- **Verzeichnis der Restaurants** (`tenant_directory`): Kennung, Anzeigename, Anlagedatum. Daraus kennt der Bereich seine Kunden, nicht aus `tenants`. Die Zeile entsteht beim Anlegen des Restaurants, überlebt seine Löschung; ändern lässt sich nur eines: der Name kann geleert werden ([ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) Nachtrag 2026-12-10).

**Bauregel:** Ein Modul freischalten (Entitlement im Kern) und es berechnen geschieht in einem Vorgang. Es darf kein freigeschaltetes Modul ohne Vertragszeile geben.

**Schutzregeln:**

1. Der Betreiber-Bereich liest keine direkten Gästedaten: keinen Namen, keine Rufnummer, keine Adresse, keinen Freitext, keine Artikel.
2. Er schreibt nie in Daten eines Restaurants.
3. Das Monatsblatt hat zwei Sichten. Für den Wirt bestimmt: Posten, Warenwert, Provision, Abo. Intern: Kosten und Marge. Die interne Sicht verlässt den Betreiber-Bereich nie.

Einzelposten je Bestellung sieht der Betreiber nur als Abrechnungsfelder: Bestellnummer, Zeit (auf die Minute), Kanal, Warenwert, Status (Sirat, 2026-12-01; Nachtrag in FA-22).

**Einordnung:** Posten- und Kosten-Zeilen tragen keine direkten Kennungen. Über Restaurant, Bestellnummer und Zeit sind sie aber auf einen Gast rückführbar und gelten deshalb als pseudonyme Personendaten. Sie sind eigene Unterlagen von flovu für die Abrechnung mit dem Wirt (eigene Datenklasse „Betreiber-Abrechnung“, Frist nach Q112), keine Daten der Klassen (a), (b) oder (c) des Restaurants. Ob flovu das als Auftragsverarbeiter darf oder dafür selbst verantwortlich wird, klärt der Anwalt (Q114).

**Tabellen ohne Restaurant-Zuordnung:** Preisliste, Betreiber-Konto und Betreiber-Protokoll gehören zu keinem Restaurant. Das ist eine Ausnahme von Regel 6 (Sirat, 2026-12-08). Nur der Betreiber-Zugang darf sie lesen und schreiben; der Restaurant-Zugang hat keinerlei Rechte darauf. Daten je Restaurant (Verzeichnis, Rechnungsdaten, Vertrag, später Posten) tragen dagegen `tenant_id` mit RLS; der Betreiber-Zugang liest sie über alle Restaurants. Schreiben darf er davon nur die Rechnungsdaten und neue Vertrags-Fassungen, je Vorgang für genau einen Kunden ([ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) Nachträge 2026-12-16 und 2026-12-22).

## 4. Messvorgabe für Voice und WhatsApp

Diese Vorgabe gilt ab der ersten Zeile des jeweiligen Moduls. Was am Anfang nicht mitgeschrieben wird, fehlt für immer.

**Voice, je Anruf:**

- Restaurant, Beginn, Dauer in Sekunden
- Ausgang: Bestellung angelegt · an einen Menschen übergeben · ohne Bestellung beendet (Auskunft, Aufleger, Abbruch)
- Verweis auf die angelegte Bestellung, falls es eine gibt
- Kennung des Anrufs beim Anbieter (für den Abgleich) — sie bleibt im Voice-Modul und wandert nicht in die Abrechnungszeile
- Kosten laut Anbieter, falls er sie mitliefert (Kontrollzahl)
- Testanruf ja/nein

**WhatsApp, je Unterhaltung:**

- Restaurant, Beginn, Ende
- Anzahl gebührenpflichtiger Nachrichten und ihre Gebührenart laut Anbieter
- Ausgang: Bestellung angelegt · an einen Menschen übergeben · abgebrochen
- Verweis auf die angelegte Bestellung, falls es eine gibt
- Kennung beim Anbieter, nur wenn sie keine Rufnummer ist oder enthält (vor dem WhatsApp-Modul prüfen); bleibt im WhatsApp-Modul
- Test ja/nein

**Nie gespeichert:** Rufnummer, Name, Audio, Transkript, Nachrichtentext. Die Verbrauchsdaten tragen nur Kennungen (Regel 8).

**Abrechnungszeile:** Sie trägt nur die interne Kennung von Anruf oder Unterhaltung, das Datum in Ortszeit und die Menge. Anbieter-Kennung und genaue Zeiten bleiben im Kanal-Modul und folgen dessen Löschfrist (Q10).

**Kern:** Der Kanal jeder Bestellung wird schon festgehalten. Zusätzlich muss der Warenwert bei Anlage als fester Wert auffindbar bleiben, auch wenn die Bestellung später geändert oder storniert wird.

## 5. Oberfläche

Aufbau nach einer üblichen Verwaltungs-Vorlage (Seitenleiste, Kopfzeile mit Suche, Kacheln, Diagramm, Ranglisten). Farben, Schrift und Bausteine kommen aus dem Design-System „Fokus“ (ADR 0032); kein Code und keine Baustein-Bibliothek der Vorlage. Fehlt ein Baustein (Diagramm, Kennzahl-Kachel), wird er zuerst im Design-System ergänzt.

**Seitenleiste:** Übersicht · Kunden · Monatsblätter · Preisliste · Kostensätze (nur Anzeige)

**Übersicht (Startseite):**

| Platz | Inhalt |
|---|---|
| Kachel 1 | Erlös laufender Monat (Abo plus Provision), Vergleich zum Vormonat |
| Kachel 2 | Kosten (Voice, WhatsApp, feste Kosten je Kunde) |
| Kachel 3 | Marge in Euro und Prozent |
| Kachel 4 | KI-Bestellungen und Übergabequote |
| Diagramm | Erlös und Kosten im Zeitverlauf, umschaltbar Tag, Monat, Jahr |
| Liste 1 | Kunden nach Marge, schlechteste zuerst |
| Liste 2 | Kunden nach Übergabequote und Anrufen ohne Bestellung |
| Liste 3 | Anzahl Bestellungen nach Kanal; Warenwert nur für KI-Telefon und WhatsApp |

**Kundenseite:**

| # | Block | Stufe |
|---|---|---|
| 1 | Kopf: Name, Status, Kunde seit, Marge laufender Monat | erste Scheibe |
| 2 | Vertrag mit Verlauf | erste Scheibe |
| 3 | Rechnungsdaten | erste Scheibe |
| 4 | Nutzung KI-Telefon: Anrufe, Minuten, Bestellungen, Übergaben, Anrufe ohne Bestellung, Kosten, Erlös | mit dem Voice-Modul |
| 5 | Nutzung WhatsApp: Unterhaltungen, gebührenpflichtige Nachrichten, Bestellungen, Abbrüche, Kosten, Erlös | mit dem WhatsApp-Modul |
| 6 | Bestellungen gesamt: Anzahl je Kanal; Warenwert nur für KI-Telefon und WhatsApp | erste Scheibe |
| 7 | Monatsblätter: ansehen, herunterladen, abschließen, Merker | erste Scheibe |
| 8 | Notizen | zuletzt |

**Monatsblatt (Sicht für den Wirt):** Kopf mit Rechnungsdaten und Monat · Abo-Posten je Modul · Provisions-Posten · Stornierte KI-Bestellungen sichtbar gekennzeichnet (sie bleiben provisionspflichtig) · Mindestbetrag-Differenz, falls vereinbart · Summe · die angewendeten Regeln in zwei Sätzen.

**Nicht enthalten:** Vertriebs-Pipeline, E-Mail-Versand, Aufgaben und Erinnerungen, Bank-Anbindung, technischer Zustand der Restaurants (FA-22), echte Rechnungen.

## 6. Zugang

- Ein Betreiber-Konto, angelegt und zurückgesetzt per Befehl auf dem Server. Keine Registrierung, kein Zurücksetzen per E-Mail.
- Anmeldung mit Passwort und zweitem Faktor (Code aus einer Authenticator-App).
- Vollständig getrennt von Inhaber- und Mitarbeiter-Zugängen. Ein Restaurant-Konto kann nie Betreiber werden.
- Strenge Drossel gegen Durchprobieren.
- Protokolliert wird nur anfügend, als feste Liste von Handlungen ([ADR 0071](../decisions/0071-betreiber-zugang.md) Punkt 6 und Nachtrag 2026-12-10), ohne Personendaten und ohne Inhalte: Anmeldung und Fehlversuche, Konto-Befehle auf dem Server (darunter Zurücksetzen von Passwort und zweitem Faktor), neue Fassung der Preisliste (`operator.price_list_versioned`) und eines Vertrags (`operator.contract_versioned`), Änderung der Rechnungsdaten (`operator.billing_details_changed`); mit den Monatsblättern Abschluss, Korrektur, Export und Merker (`operator.statement_*`). Ein Eintrag nennt das Konto und bei Vertrag und Rechnungsdaten das Restaurant, beide nur als Kennung; bei Rechnungsdaten dazu die Namen der geänderten Felder, nie deren Inhalt.
- Geht das Gerät mit dem zweiten Faktor verloren, wird er nur per Befehl auf dem Server zurückgesetzt.
- So gebaut, dass ein zweites Konto später möglich ist, ohne heute Rollen zu entwerfen.

## 7. Offen

| Frage | Inhalt |
|---|---|
| Q108 | beantwortet 2026-12-01: Briefing Nr. 21 lautet jetzt „Abo plus Provision“ |
| Q109 | beantwortet 2026-12-01: Ausnahme für Abrechnungsfelder (Nummer, Zeit, Kanal, Warenwert, Status), Nachtrag in FA-22 |
| Lesezugang | zugestimmt 2026-12-01: eigener Datenbank-Zugang liest nur die Abrechnungszeilen ohne Gästedaten, über alle Restaurants (ADR 0069, Punkt 2) |
| Kostensätze: Tabelle oder Datei | entschieden 2026-12-08: Datei mit Gültig-ab auf dem Server, außerhalb des Repos; im Repo nur ein Muster ohne echte Werte; die Datei gehört in die Sicherung (ADR 0069 Punkt 3) |
| Q110 | beantwortet 2026-12-08: es zählt der Warenwert bei Anlage, nach Rabatten; spätere Änderungen zählen nicht |
| [Q111](../open-questions.md) | Startwerte der Kostensätze |
| [Q112](../open-questions.md) | Aufbewahrung von Monatsblättern, Verbrauchsdaten, Betreiber-Protokoll und der Verzeichniszeile nach Löschung des Restaurants. Auch für die Rechnungsdaten je Kunde: Welche Frist gilt, auch nach Vertragsende und neben der Kopie im Monatsblatt? Muss die Zeile gelöscht werden, oder genügt es, Felder zu leeren? Auch für den Vertrag je Kunde: Welche Frist gilt nach Vertragsende, und wie wird gelöscht, obwohl Fassungen nur angefügt werden? |
| [Q113](../open-questions.md) | Vertragstext: Provision bleibt bei Storno |
| [Q114](../open-questions.md) | Rolle von flovu bei der eigenen Abrechnung mit pseudonymen Bestell- und Anrufdaten, Klausel im Auftragsvertrag, Datenschutzinformation des Restaurants, Verarbeitungsverzeichnis; sind Anrufbeginn und -dauer Verkehrsdaten? Auch für die Rechnungsdaten je Kunde: Welche Rolle hat flovu dabei, und wie laufen Auskunft und Information gegenüber dem Ansprechpartner, der nicht der Wirt sein muss? Die Vertragsfrage Q113 umfasst auch „keine Provision bei Übergabe an einen Menschen“. Q112 umfasst: Frist für Blatt und versandte PDF, Verbleib der Einzelposten nach Vertragsende |
| Tabellen ohne Restaurant-Zuordnung | zugestimmt 2026-12-08: Preisliste, Betreiber-Konto, Betreiber-Protokoll als Ausnahme von Regel 6 |
| Warenwert der anderen Kanäle | entschieden 2026-12-08: für „manuell“ und Website nur die Anzahl, kein Warenwert; FA-22 bleibt unverändert |
| Zuschläge | offen: Konzept nimmt „Liefergebühr und Zuschläge“ aus, Briefing Nr. 21 nur die Liefergebühr |

## 8. Vorgaben für das Bau-Paket (aus dem Gegenlesen)

- **Löschung:** Abrechnungszeilen hängen nicht per Fremdschlüssel an Bestellung oder Anruf; das Löschen eines Gasts und der Frist-Lauf arbeiten unverändert. Jede Betreiber-Tabelle bekommt eine Frist als Einstellung (Q112). Verdichten auf Monatssummen muss möglich bleiben, ohne ein Blatt zu ändern.
- **Beleg:** Beim Abschluss wird die PDF erzeugt, unverändert abgelegt und ihr Prüfwert im Blatt gespeichert; spätere Downloads liefern genau diese Datei. Die CSV bleibt maschinell auswertbar.
- **Rechnungsdaten und Notizen** sind Personendaten in flovus eigener Verantwortung: eigene Auskunft und Löschung, Feldnamen in die Schwärzungsliste der Logs, Hinweis „keine Gästedaten in Notizen“.
- **Adressen und Export:** in URLs nur Kennungen, Suche nicht über die Adresszeile, Dateinamen ohne Firmennamen, CSV gegen Formel-Einschleusung gesichert, eigenes Sitzungs-Cookie, Geheimnis des zweiten Faktors verschlüsselt.
- **Zugang zur Datenbank:** Pflicht-Tests, dass der Betreiber-Zugang keine Restaurant-Tabelle lesen und Posten wie Blätter nicht ändern oder löschen kann; `security.md` und Skill `fluvo-multi-tenant` nachziehen; Prüfung durch `tenant-isolation-guard`.
- **Freischaltung:** Briefing §2 Nr. 5 und §5.2 führen Freischaltungen am Restaurant. Wird der Vertrag die Quelle, berührt das [FEST] Nr. 5 → `architect` vor dem Bau.
- **Status am Posten** nur als angefügtes Ereignis; der Warenwert bei Anlage kommt aus dem Anlage-Ereignis der Bestellung.
- **Test:** Die Sicht für den Wirt enthält nie Kosten oder Marge.

## 9. Bezug

- FA-21 (Module schalten) spricht noch vom Minutenpaket und wird mit Q108 nachgezogen.
- FA-22 (Gesundheitszustand) bleibt ein eigener Fall; der Betreiber-Bereich übernimmt davon nichts. Nachzuziehen dort: Nachbedingung und Testszenario „keine Bestellnummern“ auf Gesundheits-Übersicht und Support einschränken; „Minutenpaket 80 %“ entfällt mit dem neuen Preismodell.
- Briefing §2 Nr. 21, §4 (SaaS-Abrechnung), §5.4 (Metering).

# Übergabe-Checkliste: ein neues Restaurant einrichten

Je Kunde einmal von oben nach unten. Abhaken im Kunden-Ordner (Kopie dieser Liste dort), nicht hier: Name und Daten des Kunden gehören nie ins Repo. Befehle und Meldungen im Einzelnen: [entwicklung.md §5](entwicklung.md#ein-restaurant-aus-einem-kunden-ordner-einrichten-pnpm-onboard).

Die Reihenfolge lehnt sich an die Lesart aus Q21 an, weicht aber ab: Stammdaten, Öffnungszeiten, Liefergebiet und Speisekarte kommen in einem Schritt über `pnpm onboard`; Telefon und Drucker folgen danach; die Einladung geht nicht per E-Mail (Q65). Der Probelauf steht vor der Unterschrift, damit der Kunde nie eine Fassung bestätigt, die sich nicht einrichten lässt. Sirat hat die Reihenfolge im Ganzen noch nicht bestätigt.

**Ein Punkt mit „offen“ ist nicht erledigt**, auch wenn alles andere abgehakt ist. Vor der ersten echten Bestellung sind alle Punkte aus Abschnitt 1 bis 7 abgehakt. Einzelne Punkte kann Sirat bewusst anders entscheiden, mit Datum im Kunden-Ordner, nicht aber die aus Abschnitt 5: Fehlt dort einer, gibt es keine echte Bestellung.

## 1. Erfassen

- [ ] Kunden-Ordner außerhalb des Repos angelegt, mit einem Kurznamen ohne den Namen des Kunden, z. B. `C:\Users\<du>\Kunden\kunde-07\`. Die Zuordnung Kurzname → Kunde führt Sirat außerhalb des Repos. Der Ordner liegt von Anfang an auf einem verschlüsselten Laufwerk.
- [ ] Vorlage gefüllt: aus öffentlichen Kartenteilen mit dem Skill `karte-erfassen` (`pnpm --silent onboard:fill`) oder von Hand in einer leeren Kopie (`pnpm --silent onboard:template --out "<Kunden-Ordner>\erfassung.xlsx"`).
- [ ] Interne Unterlagen des Kunden (Preislisten, Kassenauszüge) nur von Hand eingetragen, nie einer Agenten-Sitzung gegeben, solange Q100 offen ist.
- [ ] Jede Lücke gelb, jedes „geht so nicht“ rot, zu beidem eine Frage im Blatt „Offene Fragen“.

## 2. Klären

- [ ] Offene Fragen mit dem Kunden durchgegangen, jede Antwort und das Datum in der Vorlage eingetragen, gelbe und rote Zellen berichtigt.
- [ ] **Durchstellnummer** eingetragen (Blatt Stammdaten, Pflicht): die zweite Nummer, an die die Telefon-KI Gäste durchstellt. Deutsche Handy- oder Festnetznummer, keine Sondernummer, nicht das Telefon des Restaurants. Nur die Nummer in die Zelle, alles andere in die Spalte „Hinweis“, dort ohne Personennamen (etwa „Handy Schichtleitung“). Sie kann ein privates Handy sein: Sirat trägt sie selbst in Excel ein, nie über eine Agenten-Sitzung (Q121). In die Spalte „Antwort“ gehört dazu nur „eingetragen“, nicht die Nummer.
- [ ] Wem die Durchstellnummer gehört, der weiß und ist einverstanden: Dort landen Gäste, wenn das Tablet nicht erreichbar ist, die Telefon-KI ausgeschaltet oder überlastet ist oder an einen Menschen übergibt, derzeit auch außerhalb der Öffnungszeit, also auch nachts (Q15, Q83). Die Nummer liegt bei flovu, in den Sicherungen und beim Telefon-Dienst in den USA (Q121).

## 3. Umwandeln und Probelauf — vor der Unterschrift

- [ ] `pnpm --silent onboard:convert --file "<Kunden-Ordner>\erfassung.xlsx" --dir "<Kunden-Ordner>"` meldet für jede Datei „geschrieben“ oder „weggelassen“. Fehlt eine Pflichtangabe oder stimmt eine Pflichtangabe der Stammdaten nicht, nennt er Blatt, Zelle und Spalte und schreibt nichts. Alles Übrige prüft der Probelauf.
- [ ] `pnpm --silent onboard --dir "<Kunden-Ordner>"` (Probelauf, schreibt nichts) ohne Fehler. Hinweise gelesen: genannte Ruhetage stimmen mit dem Kunden überein.

## 4. Bestätigen lassen

- [ ] Kunde hat die **Bestätigung** unten unterschrieben, und zwar für genau die Fassung, die den Probelauf bestanden hat. Die unterschriebene Fassung als PDF oder Ausdruck im Kunden-Ordner ablegen. Ändert sich die Datei danach: Abschnitt 3 wiederholen und neu bestätigen lassen. Ob eine E-Mail statt Papier genügt und wie lange die Bestätigung aufbewahrt wird, klärt Q17.
- [ ] Steuersätze: von der Steuerberatung des Restaurants geprüft (Kreuz „geprüft“). Steht nur „übernommen wie vorgeschlagen“, entscheidet Sirat, ob trotzdem eingerichtet wird (Q17).
- [ ] Kunden-Ordner mit der Bestätigung liegt verschlüsselt und ist in einer Sicherung; ohne ihn fehlt der Nachweis.

## 5. Rechtliches — ohne diese Punkte keine echte Bestellung

AVV, Verarbeitungsverzeichnis und DSFA verlangt das [Briefing §6](briefing.md); den Datenschutzhinweis verlangt [FA-20, Schritt 10](konzept/anwendungsfaelle/FA-20-restaurant-aufnehmen.md) (Vorschlag, bis der Anwalt antwortet, Q10). Die Texte kommen vom Anwalt; nichts davon selbst formulieren oder von einem Agenten schreiben lassen.

- [ ] **AVV** (Vertrag zur Auftragsverarbeitung: Das Restaurant beauftragt flovu, die Daten seiner Gäste zu verarbeiten) unterschrieben, am besten schon mit dem Vertrag, spätestens bevor in Abschnitt 6 die ersten Daten auf den Server kommen. Kopie im Kunden-Ordner. **Offen:** Im Repo liegt kein Vertragstext. Ob der AVV des ersten Kunden auch für weitere gilt, klärt Sirat mit dem Anwalt.
- [ ] **Datenschutzhinweis „Telefonische Bestellung“** steht auf der Website des Restaurants. Seite selbst öffnen und lesen, Adresse der Seite und Datum im Kunden-Ordner notieren. Fragt ein Gast nach dem Datenschutz, sagt die Telefon-KI fest: „Mehr zum Datenschutz steht auf der Webseite des Restaurants.“ Steht dort nichts, ist die Auskunft falsch. **Offen:** Der Text wartet auf den Anwalt (Q10); eine Vorlage gibt es noch nicht. Hat das Restaurant keine Website, klärt Sirat mit dem Anwalt, wo der Hinweis stehen darf; bis dahin nimmt das Restaurant keine echte Bestellung über flovu an, auch nicht von Hand.
- [ ] **Verarbeitungsverzeichnis und Datenschutz-Folgenabschätzung (DSFA)** (die Liste, was mit welchen Daten geschieht, und die Prüfung der Risiken für die Gäste): geklärt, was davon flovu und was das Restaurant braucht; Ergebnis mit Datum im Kunden-Ordner. **Offen:** ob das Restaurant selbst eine DSFA und einen Datenschutzbeauftragten braucht (Q10).

## 6. Einrichten — Sirat selbst, im eigenen Terminal

Nicht über Jarvis: Die Einladung erscheint als Link in der Ausgabe und darf nie in eine Agenten-Sitzung.

- [ ] Auf dem Server eingerichtet und Inhaber eingeladen (`onboard:pack` … `--stdin --apply`, danach `--tenant … --invite`, [entwicklung.md, „Auf dem Server einspielen“](entwicklung.md#auf-dem-server-einspielen)). Tenant-ID im Kunden-Ordner notiert. Den Einladungs-Link nirgends speichern.
- [ ] Straßenliste der Liefer-PLZ eingespielt (`streets:import`, erst nach `onboard`) und Bondrucker angemeldet (`printer:register`), auf dem Server wie `onboard` über den Betreiber-Container. Ein Probebon gedruckt.
- [ ] Ortsvorwahl gesetzt (`pnpm tenant:area-code`, auf dem Server über den Betreiber-Container), mit dem Kunden abgeglichen. **Pflicht vor dem ersten echten KI-Anruf:** Fehlt sie, erkennt die KI ohne Vorwahl gemerkte Stammkunden nicht, ohne Fehlermeldung. Vor der Eingabe zweimal prüfen: Das Setzen stellt gespeicherte Nummern um und führt doppelte Kundeneinträge zusammen.
- [ ] Telefon: Rufumleitung und Telefon-KI eingerichtet, sobald es dafür einen Weg gibt (AP-001, AP-192). Bis dahin: entfällt.

## 7. Übergabe und Einweisung — Sirat selbst

- [ ] Einladungs-Link persönlich übergeben (vor Ort oder Anruf mit Rückfrage), nicht per Messenger an eine unbekannte Nummer. Mail-Versand gibt es noch nicht (Q65).
- [ ] Inhaber hat den Link eingelöst, sein Handy ist registriert, er sieht Karte, Lieferzonen und Öffnungszeiten.
- [ ] Inhaber hat Mitarbeiter mit PIN angelegt und das Annahme-Tablet registriert.
- [ ] **Testbestellung:** Q44 ist offen — eine Bestellung lässt sich noch nicht als Test kennzeichnen und zählt wie eine echte; die steuerliche Behandlung eines Stornos ist ebenfalls offen (Q44, Q2). Sirat entscheidet je Kunde: weglassen, oder anlegen und sofort mit Grund „Testbestellung“ stornieren. Dabei nur erfundene Angaben (Name „Test“, Rufnummer `+49 30 23125 xxx`), keine echte Adresse.
- [ ] Inhaber weiß: Ab jetzt gilt die Datenbank, nicht die Vorlage. Änderungen an Karte, Preisen, Allergenen, Zonen und Zeiten macht er im Inhaber-Bereich.
- [ ] **Personal eingewiesen**, jeder, der ans Tablet oder ans Telefon geht: Bestellung annehmen und ändern, „Adresse merken?“ erst antippen, wenn der Gast gefragt wurde, fehlenden Bon nachdrucken, Ausfall auf Papier, Gast fragt nach seinen Daten. Wer wann eingewiesen wurde, notiert der Inhaber bei sich.
- [ ] **Inhaber weiß, was er tut, wenn ein Gast nach seinen Daten fragt:** Inhaber-Bereich, Seite „Kundendaten“, Suche nach Rufnummer oder Bestellnummer, dort Auskunft als Datei oder Löschen. Er bearbeitet jeden Zettel sofort und selbst. Vorschlag bis zur Antwort des Anwalts: nur unter der Rufnummer zurückrufen, zu der die Daten gespeichert sind. **Offen:** Frist und wie er prüft, wer fragt (Q10). Im Zweifel ruft er Sirat an.
- [ ] **Bon-Regel** erklärt: Jeder Bon kann Name, Rufnummer und Notiz des Gastes tragen, bei einer Lieferung auch die Adresse; dort bleibt ein Exemplar an der Station. Papier löscht flovu nicht. Dasselbe gilt für ersetzte Bons, für Zettel aus einem Ausfall und für Zettel mit Fragen von Gästen. Alles wird abends eingesammelt und weggeschlossen. **Offen:** Aufbewahrung und Vernichtung klären Anwalt und Steuerberaterin (Q20, Q10). Bis dahin gilt als Zwischenregel, nicht als Rechtsauskunft: nichts wegwerfen und keine Frist nennen.
- [ ] **Durchstellnummer** einmal angerufen: Es nimmt jemand ab, der Bestellungen annehmen darf, und er weiß, dass es auch außerhalb der Öffnungszeit klingeln kann.
- [ ] **[Blatt für den Tresen](vorlagen/tresen/tresen-blatt.html)** im Browser geöffnet, gedruckt, von Hand ausgefüllt (wen das Restaurant bei Problemen anruft) und am Tresen befestigt, nur für das Personal sichtbar. Die Nummer nie in die Datei im Repo eintragen.

---

## Bestätigung der Speisekarte (Vorlage)

> **Intern, nicht an den Kunden:** Entwurf, keine Rechtsberatung. Offen in Q17 (Anwalt, Steuerberaterin): Haftung von flovu für Erfassungsfehler und Wirkung von Punkt 7, ob eine E-Mail genügt, ob Gruppenbezeichnungen der Allergene genügen, ob flovu einen Steuersatz vorschlagen darf. Die Vorlage erst nach Durchsicht durch den Anwalt einem echten Kunden geben — oder Sirat entscheidet bewusst anders. Bis zur Klärung gibt flovu Allergene über keinen Kanal an Gäste aus.

**Restaurant:** ______________________ **Ansprechpartner:** ______________________

Ich habe die Erfassung der Speisekarte (Datei `erfassung.xlsx`, Stand vom __________, ____ Seiten im Ausdruck) geprüft und bestätige:

1. **Preise:** Alle Gerichte, Größen, Extras und Aufpreise sind vollständig und mit den heute gültigen Preisen erfasst.
2. **Allergene:** Die Allergene je Gericht sind vollständig und richtig. Bringt ein Extra oder eine Auswahl ein weiteres Allergen mit, ist es beim Gericht genannt.
3. **Zusatzstoffe, Kennzeichnung und Beschreibungen** stehen nur in dieser Datei. flovu übernimmt sie derzeit nicht und zeigt sie nirgends an; ihre Angabe gegenüber Gästen bleibt Sache des Restaurants.
4. **Steuersätze** in der Spalte „Steuersatz“ sind ein Vorschlag von flovu: ☐ von meiner Steuerberatung geprüft ☐ übernommen wie vorgeschlagen.
5. **Lieferzonen und Öffnungszeiten** sind richtig erfasst.
6. Die offenen Fragen im Blatt „Offene Fragen“ sind beantwortet.
7. Änderungen pflege ich ab der Einrichtung selbst im Inhaber-Bereich; für die Richtigkeit von Preisen und Allergenen bleibe ich verantwortlich.

Ort, Datum: ______________________ Unterschrift: ______________________

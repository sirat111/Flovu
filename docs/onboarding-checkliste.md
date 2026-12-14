# Übergabe-Checkliste: ein neues Restaurant einrichten

Je Kunde einmal von oben nach unten. Abhaken im Kunden-Ordner (Kopie dieser Liste dort), nicht hier: Name und Daten des Kunden gehören nie ins Repo. Befehle und Meldungen im Einzelnen: [entwicklung.md §5](entwicklung.md#ein-restaurant-aus-einem-kunden-ordner-einrichten-pnpm-onboard).

Die Reihenfolge lehnt sich an die Lesart aus Q21 an, weicht aber ab: Stammdaten, Öffnungszeiten, Liefergebiet und Speisekarte kommen in einem Schritt über `pnpm onboard`; Telefon und Drucker folgen danach; die Einladung geht nicht per E-Mail (Q65). Sirat hat die Reihenfolge noch nicht bestätigt.

## 1. Erfassen

- [ ] Kunden-Ordner außerhalb des Repos angelegt, mit einem Kurznamen ohne den Namen des Kunden, z. B. `C:\Users\<du>\Kunden\kunde-07\`. Die Zuordnung Kurzname → Kunde führt Sirat außerhalb des Repos.
- [ ] Vorlage gefüllt: aus öffentlichen Kartenteilen mit dem Skill `karte-erfassen` (`pnpm --silent onboard:fill`) oder von Hand in einer leeren Kopie (`pnpm --silent onboard:template --out "<Kunden-Ordner>\erfassung.xlsx"`).
- [ ] Interne Unterlagen des Kunden (Preislisten, Kassenauszüge) nur von Hand eingetragen, nie einer Agenten-Sitzung gegeben, solange Q100 offen ist.
- [ ] Jede Lücke gelb, jedes „geht so nicht“ rot, zu beidem eine Frage im Blatt „Offene Fragen“.

## 2. Klären und bestätigen lassen

- [ ] Offene Fragen mit dem Kunden durchgegangen, jede Antwort und das Datum in der Vorlage eingetragen, gelbe und rote Zellen berichtigt.
- [ ] Kunde hat die **Bestätigung** unten unterschrieben, und zwar für genau die Fassung, die umgewandelt wird. Die unterschriebene Fassung als PDF oder Ausdruck im Kunden-Ordner ablegen. Ändert sich die Datei danach, neu bestätigen lassen. Ob eine E-Mail statt Papier genügt und wie lange die Bestätigung aufbewahrt wird, klärt Q17.
- [ ] Steuersätze: von der Steuerberatung des Restaurants geprüft (Kreuz „geprüft“). Steht nur „übernommen wie vorgeschlagen“, entscheidet Sirat, ob trotzdem eingerichtet wird (Q17).
- [ ] Kunden-Ordner mit der Bestätigung liegt verschlüsselt und ist in einer Sicherung; ohne ihn fehlt der Nachweis.

## 3. Umwandeln und Probelauf

- [ ] `pnpm --silent onboard:convert --file "<Kunden-Ordner>\erfassung.xlsx" --dir "<Kunden-Ordner>"` meldet für jede Datei „geschrieben“ oder „weggelassen“.
- [ ] `pnpm --silent onboard --dir "<Kunden-Ordner>"` (Probelauf, schreibt nichts) ohne Fehler. Hinweise gelesen: genannte Ruhetage stimmen mit dem Kunden überein.

## 4. Einrichten — Sirat selbst, im eigenen Terminal

Nicht über Jarvis: Die Einladung erscheint als Link in der Ausgabe und darf nie in eine Agenten-Sitzung.

- [ ] Auf dem Server eingerichtet und Inhaber eingeladen (`onboard:pack` … `--stdin --apply`, danach `--tenant … --invite`, [entwicklung.md, „Auf dem Server einspielen“](entwicklung.md#auf-dem-server-einspielen)). Tenant-ID im Kunden-Ordner notiert. Den Einladungs-Link nirgends speichern.
- [ ] Straßenliste der Liefer-PLZ eingespielt (`streets:import`, erst nach `onboard`) und Bondrucker angemeldet (`printer:register`), auf dem Server wie `onboard` über den Betreiber-Container. Ein Probebon gedruckt.
- [ ] Ortsvorwahl gesetzt (`pnpm tenant:area-code`, auf dem Server über den Betreiber-Container), mit dem Kunden abgeglichen. **Pflicht vor dem ersten echten KI-Anruf:** Fehlt sie, erkennt die KI ohne Vorwahl gemerkte Stammkunden nicht, ohne Fehlermeldung. Vor der Eingabe zweimal prüfen: Das Setzen stellt gespeicherte Nummern um und führt doppelte Kundeneinträge zusammen.
- [ ] Telefon: Rufumleitung und Telefon-KI eingerichtet, sobald es dafür einen Weg gibt (AP-001, AP-192). Bis dahin: entfällt.

## 5. Übergabe an den Inhaber — Sirat selbst

- [ ] Einladungs-Link persönlich übergeben (vor Ort oder Anruf mit Rückfrage), nicht per Messenger an eine unbekannte Nummer. Mail-Versand gibt es noch nicht (Q65).
- [ ] Inhaber hat den Link eingelöst, sein Handy ist registriert, er sieht Karte, Lieferzonen und Öffnungszeiten.
- [ ] Inhaber hat Mitarbeiter mit PIN angelegt und das Annahme-Tablet registriert.
- [ ] **Testbestellung:** Q44 ist offen — eine Bestellung lässt sich noch nicht als Test kennzeichnen und zählt wie eine echte; die steuerliche Behandlung eines Stornos ist ebenfalls offen (Q44, Q2). Sirat entscheidet je Kunde: weglassen, oder anlegen und sofort mit Grund „Testbestellung“ stornieren. Dabei nur erfundene Angaben (Name „Test“, Rufnummer `+49 30 23125 xxx`), keine echte Adresse.
- [ ] Inhaber weiß: Ab jetzt gilt die Datenbank, nicht die Vorlage. Änderungen an Karte, Preisen, Allergenen, Zonen und Zeiten macht er im Inhaber-Bereich.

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

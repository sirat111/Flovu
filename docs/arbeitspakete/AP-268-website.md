# AP-268 · Website: Bestell-Website je Restaurant (Epic)

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 6
- **Entsteht Code?** ja — je Scheibe; S1 von Sirat angesagt am 2026-12-24
- **Phase:** Planen
- **Rang:** 6.5 — Nutzen: eigener Bestellkanal je Restaurant; von Sirat am 2026-12-24 vor Fahrer-App und Küchendisplay gezogen
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** —

## Ziel

> Als Inhaber will ich eine eigene Website, die nach meinem Laden aussieht und Bestellungen direkt auf meinen Bon bringt, damit Stammgäste bei mir bestellen.

Eine gemeinsame Bestellstrecke für alle Restaurants, ein eigener Auftritt je Restaurant. Alles läuft über den Kern: dieselbe Speisekarte, derselbe Befehl `createOrder`. Die Entscheidungen stammen aus dem Kreuzverhör mit Sirat am 2026-12-24.

**Vorführung:** je Scheibe, siehe Tabelle.

## Einordnung

- **Berührt:** [FEST] 19 ([ADR 0077](../decisions/0077-website-eine-bestellstrecke-auftritt-je-restaurant.md)), Regel 3, Regel 9, Regel 10 · [STACK] Astro ([ADR 0078](../decisions/0078-website-im-einen-deployment.md)), Türsteher für Kundendomains, Online-Zahlung · [OFFEN] Q2, Q3, Q7 (Anbieter gewählt, ADR folgt), Q17, Q57, Q88, Q123, Q65 (Mail-Dienst)
- **Business Brain:** A15 `[In Progress]`, A18 `[Validated]`; Seiten `Assumptions Log`, `Agentur-Falle`, `Preismodell fluvo`
- **Nicht Teil dieses Epics:** Gastkonto mit Anmeldung, Baukasten zum Selbstgestalten, eine Karte neben der flovu-Karte, zweiter Drucker-Adapter, SMS-Bestätigung der Rufnummer

## Entscheidungen (Sirat, 2026-12-24)

| # | Thema | Entscheidung |
|---|---|---|
| E1 | Zweck | Das Gerüst ist kundenneutral |
| E2 | Grenze | Auftritt je Restaurant individuell (Startseite, Bildwelt, Schrift, Farben, Texte, Zusatzseiten); Bestellstrecke für alle gleich (Auswahl mit Größen und Extras, Warenkorb, Adresse, Checkout, Allergen-Anzeige, Rechtstexte) |
| E3 | Auftritt | Code je Restaurant. Was flovu weiß (Karte, Preise, Öffnungszeiten, Adresse, Liefergebiet), kommt immer aus flovu. Ein automatischer Vertrags-Test prüft je Auftritt die Pflichtteile |
| E4 | Karte | Ein Auftritt darf die Karte frei darstellen; die Daten kommen aus flovu. Annahme Jarvis, von Sirat mit der Zusammenfassung bestätigt |
| E5 | Ein System | Alles läuft über flovu. Das Tablet ist freiwillig: „nur Website mit Bondrucker“ ist ein Restaurant in flovu ohne Annahme-Gerät |
| E6 | Druck | „Ohne Bestätigen drucken“ ist eine Einstellung je Restaurant und gilt für alle Kanäle |
| E7 | Drucker nicht bereit | Arbeitet ein Restaurant ohne Bestätigen, schließt die Website die Bestellung, solange der Drucker nicht bereit ist. Der Gast liest „angekommen“ erst, wenn der Drucker den Bon bestätigt hat |
| E8 | Bezahlen | Online-Zahlung gehört zur ersten verkaufbaren Fassung |
| E9 | Geldfluss | Jedes Restaurant hat ein eigenes Konto beim Zahlungsanbieter; über flovu fließt kein Geld |
| E10 | Anbieter | Mollie als erster Anbieter hinter einem Adapter; vor dem Bau ein Risikotest im Testmodus |
| E11 | Zahlarten | Einstellung je Restaurant: nur online, nur bei Übergabe oder beides. Der Bon zeigt „bezahlt“ oder „kassieren“ |
| E12 | Missbrauch | Technische Grenzen (Bremse je Anschluss und Rufnummer, Rufnummer Pflicht, Höchstbetrag für unbezahlte Bestellungen) und eine Warnung bei „ohne Bestätigen“ plus „bei Übergabe“. SMS-Code erst bei Bedarf |
| E13 | Repos | Gerüst und erfundene Beispiel-Auftritte im öffentlichen Repo; echte Kunden-Auftritte in einem privaten zweiten Repo; eine Auslieferung |
| E14 | Domain | Jedes Restaurant bekommt eine eigene Domain. flovu kauft sie, richtet sie ein und ist Inhaber |
| E15 | Gast | Kein Konto; bestellt wird als Gast |
| E16 | Bestätigung | Bestätigungsseite mit geheimem Link; E-Mail erst nach Auskunft des Anwalts |

Abweichend von der Empfehlung: E8 (Empfehlung: zuerst nur Zahlung bei Übergabe) und E14 (Empfehlung: Domain gehört dem Restaurant).

## Scheiben

| # | Paket | Inhalt | Vorführung |
|---|---|---|---|
| S1 | [AP-269](AP-269-website-schaufenster.md) | Schaufenster: `apps/site`, erfundene Beispiel-Auftritte, Karte live aus flovu, Plätze für Rechtstexte, Vertrags-Test. Kein Bestellen. Fertig (geprüft) am 2026-12-28 | Zwei Beispiel-Websites im Browser; Preisänderung im Inhaber-Bereich erscheint nach dem Neuladen |
| S2a | [AP-306](AP-306-website-bestell-eingang.md) | Bestell-Eingang: Kanal `website`, öffentliche Wege für Vorschau und Bestellung, Grenzen gegen Missbrauch als Einstellung je Restaurant. In Arbeit seit 2026-12-29; die Schritte 1, 3, 4 und 6 sind in `main` | Website-Bestellung per Befehl, am Tablet quittiert, Bon am Drucker |
| S2b | folgt | Bestellen für den Gast: Warenkorb, Checkout mit „Zahlen bei Übergabe“, Bestätigungsseite | Bestellung auf der Website, Bon am Drucker |
| S3 | folgt | Betrieb ohne Tablet: Einstellung „ohne Bestätigen drucken“, Website schließt bei nicht bereitem Drucker | Bon ohne Tablet; Drucker aus, Website zeigt den Hinweis |
| S4 | folgt | Online-Zahlung mit Mollie: Konto verbinden, Zahlschritt, Meldung „bezahlt“, Bon-Angabe, Zahlarten je Restaurant | Testzahlung, Bon mit „bezahlt“ |
| S5 | folgt | Eigene Domains: Türsteher für Kundendomains, Ablauf zum Kaufen und Schalten | Beispiel-Auftritt unter eigener Domain |
| S6 | folgt | Erster Kunden-Auftritt aus dem privaten Repo | Auftritt eines echten Restaurants |

Reihenfolge S1 → S2a → S2b → S3. S4 braucht den Risikotest und die Antwort der Steuerberaterin. S5 braucht den ADR zum Türsteher. S6 braucht S5 und den ADR zu den zwei Repos.

## Abnahmekriterien

- [ ] S1 bis S6 sind einzeln vorgeführt und von Sirat bestätigt
- [x] ADR „eine Bestellstrecke, Auftritt je Restaurant“ liegt vor und ist von Sirat angenommen — [ADR 0077](../decisions/0077-website-eine-bestellstrecke-auftritt-je-restaurant.md), 2026-12-24
- [ ] ADR zur Online-Zahlung (Mollie, eigenes Konto, Zahlarten) samt Nachtrag zu ADR 0033 ist angenommen
- [ ] ADR zu den zwei Repos bei einer Auslieferung ist angenommen
- [ ] ADR zum Türsteher für Kundendomains ist angenommen
- [ ] Keine Scheibe legt eine zweite Kopie der Speisekarte an
- [ ] Annahme am Tablet und Telefon-KI laufen unverändert

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | ADRs zu E2 bis E5 und E13 vor S1; Zahlung, Druck ohne Bestätigen und Domains vor der jeweiligen Scheibe |
| 2 | `planner` | Zerlegung je Scheibe |
| 3 | je Scheibe | siehe Scheiben-Paket |

## Offene Punkte für die Planung

- Restaurant hat schon eine eigene Domain: umstellen oder übertragen
- Betrieb ohne Tablet: Karte pflegen, „momentan aus“, früher schließen vom Handy aus
- Günstigerer Bondrucker als zweiter Adapter hinter `PrintProvider`
- Lieferzeit-Angabe für den Gast
- Fristen in Sekunden für „Drucker nicht bereit“ und „Bestätigung bleibt aus“: am echten Gerät messen
- Kunden-Seiten und Vorschau-Adressen nicht unter der Hauptadresse der Anmeldung (`security-reviewer` bestätigt)
- Risikotest Mollie: Konto verbinden, PayPal-Zahlung im Namen eines Test-Restaurants
- Mit dem Bestellen (S2): Wortlaut der Pflicht-Auswahl, damit erkennbar ist, dass der Gast wählen muss
- Vor dem ersten echten Auftritt (S6): Der Vertrag an der fertigen Seite läuft heute nur in den Tests über die Beispiele; er muss auch über den privaten Ordner laufen. Die Texte eines Auftritts dürfen die Wörter „Preis“ und „Euro“ nicht enthalten, das kann bei echten Texten zu eng sein. Farbnamen wie „white“ erkennt der Vertrag nicht
- Vor dem ersten echten Auftritt (S6): Ein Auftritt wird nur gebaut, wenn echte Angaben für Impressum und Datenschutz vorliegen; heute tragen die Seiten für jeden Auftritt denselben Platzhalter (Q123)
- Vor dem ersten echten Auftritt: Wortlaut bei fehlender Allergen-Angabe (Q17), Zusatzstoffe (Q88), Hinweis zur Mehrwertsteuer, Grundpreis bei Getränken und Pfand klären (Anwalt, Steuerberaterin); Plätze dafür in der Karte vorsehen

## Braucht von Sirat

- **Anwalt** (offen seit 2026-12-24): Inhaberschaft der Domains und Vertragsklausel; genügt die Bestätigungsseite oder ist eine E-Mail Pflicht; Pflichttexte im Checkout; Q17 (Allergene auf der Website); Q57 (Straßenliste); Q123 (Pflichtangaben für Impressum und Datenschutz); vor dem ersten echten Restaurant außerdem: welche Zusatzstoffe zu zeigen sind (Q88), ob Extras eigene Allergen-Angaben brauchen (Q88), wie ein Gericht ohne Allergen-Angabe auszuweisen ist, ob Grundpreis und Pfand Pflicht sind
- **Steuerberaterin** (offen seit 2026-12-24): Aufzeichnungspflichten bei Online-Zahlung (Q2); Storno nach Zahlung (Q3)
- **Konten:** Mollie-Testkonto (Risikotest), Anbieter für Domains, privates zweites Repo
- **Neue Unterauftragsverarbeiter, je eigene Zustimmung:** Mollie, Domain-Anbieter, bei Bedarf ein Mail-Dienst

## Ergebnis

Offen.

Aufträge für den Business Brain: an Sirat übergeben (2026-12-24), stehen nicht im Repo.

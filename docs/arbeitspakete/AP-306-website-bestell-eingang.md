# AP-306 · Website S2a: Bestell-Eingang

- **Status:** in Arbeit
- **Angelegt:** 2026-12-28 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 6
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-29
- **Phase:** Verifizieren
- **Rang:** 6.52 — Notwendigkeit: ohne sicheren Eingang gibt es keinen Bestellknopf auf der Website
- **Epic:** AP-268
- **In Arbeit seit:** 2026-12-29 · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass eine Bestellung von meiner Website wie jede andere am Tablet ankommt und auf dem Bon steht, damit ich keinen zweiten Ablauf brauche.

Danach nimmt flovu Website-Bestellungen an, mit Grenzen gegen Missbrauch. Warenkorb, Checkout und Bestätigungsseite folgen in S2b. Beides zusammen ist die Scheibe S2 „Bestellen bis zum Bon“ aus [AP-268](AP-268-website.md).

**Vorführung:** Ein Befehl schickt Website-Bestellungen eines erfundenen Restaurants. Sirat sieht sie am Tablet unter „Quittieren“, quittiert, und der Bon kommt mit „Website“ und der Zeit, die dem Gast genannt wurde. Danach: zu hoher Betrag, zu viele wartende Bestellungen, eine doppelt geschickte Bestellung und ein Tablet, das sich nicht meldet. Zuletzt ändert er als Inhaber eine Grenze, und sie gilt sofort.

## Einordnung

- **Berührt:** [FEST] 19, Regel 3, 5, 6, 8, 9 · [STACK] Website ([ADR 0078](../decisions/0078-website-im-einen-deployment.md)); [ADR 0081](../decisions/0081-website-bestellweg-kanal-und-grenzen.md) · [OFFEN] Q57 (keine Straßenvorschläge), Q83 (geschlossen heißt: keine Bestellung), Q17, Q88 und Q123 (vor dem ersten echten Restaurant)
- **Baut auf:** Großbestellung je Restaurant und stilles Tablet aus [AP-230](AP-230-voice-vor-echten-gaesten.md) (S2 bis S6, in `main`)
- **Business Brain:** A15 `[In Progress]`, A18 `[Validated]`
- **Nicht Teil dieses Pakets:** Warenkorb, Checkout und Bestätigungsseite (S2b); ohne Bestätigen drucken (S3); Online-Zahlung (S4); Auslieferung; Kombis, „Ohne“-Zutaten, Wunschzeit, Straßenvorschläge, „Adresse merken?“, E-Mail

## Entscheidungen (Sirat, 2026-12-29)

| Frage | Antwort |
|---|---|
| Welche Grenzen gelten für unbezahlte Website-Bestellungen? | **Die Inhaber entscheiden selbst:** Einstellungen je Restaurant, keine festen Zahlen |
| Was tut die Website, wenn sich das Annahme-Tablet seit 2 Minuten nicht meldet? | **Nichts annehmen:** Karte zeigen, um einen Anruf bitten; gleiche Regel wie am Telefon. Restaurants ohne Tablet regelt S3 |
| Darf der Warenkorb ein eigenes Skript im Browser nutzen? | **Ja**, nur von der eigenen Seite |

**Startwerte, solange ein Inhaber nichts ändert** (von Sirat am 2026-12-29 mit ADR 0081 angenommen, nicht gemessen): 100 € je unbezahlter Bestellung, 3 offene Bestellungen je Rufnummer, 10 wartende je Restaurant (nur Bestellungen von der Website, [ADR 0081](../decisions/0081-website-bestellweg-kanal-und-grenzen.md) Punkt 6). Für die Zahl der Artikel gilt die Einstellung „Großbestellung“, die das Restaurant schon hat (Startwert 30). Die Bremse je Internetanschluss (5 Versuche in 10 Minuten) schützt den Server aller Restaurants und bleibt deshalb fest.

## Abnahmekriterien

- [x] `website` ist ein Bestellkanal und ein eigener Akteur; er darf keinen Preis setzen, keinen Mindestbestellwert erlassen und keine Kombi wählen
- [x] Die öffentliche Karte trägt die Kennungen, die eine Bestellung braucht, dazu Liefergebiete mit Gebühr und Mindestbestellwert und ob gerade geöffnet ist; sonst keine internen Felder
- [x] Ohne eingestellten Dienst-Schlüssel gibt es die Wege für Vorschau und Bestellung nicht (404); mit falschem Schlüssel kommt eine neutrale Ablehnung
- [ ] Der Gast-Adresse glaubt die API nur mit gültigem Schlüssel; Schlüssel, Adresse und Rufnummer stehen in keiner Logzeile
- [ ] Summe, Gebühr und Zeit rechnet der Server; weicht Summe oder Zeit von der gezeigten ab, entsteht nichts
- [ ] Die Rufnummer ist Pflicht; bei Lieferung auch Straße und Hausnummer
- [ ] Die Grenzen greifen: je Anschluss, je Rufnummer, Höchstbetrag und Zahl der Artikel je Bestellung, wartende Bestellungen je Restaurant; die letzte auch bei zwei gleichzeitigen Bestellungen
- [ ] Der Inhaber sieht und ändert die Grenzen seines Restaurants; nur er darf das, jede Änderung steht im Protokoll
- [ ] Meldet sich kein Annahme-Tablet, entsteht keine Website-Bestellung; meldet es sich wieder, geht es von selbst weiter
- [ ] Der Kern verzweigt nirgends nach dem Kanal
- [ ] Die Bestellung kommt unquittiert an; der Bon kommt nach dem Quittieren, sonst als Notdruck nach 2 Minuten
- [ ] Der Bon zeigt „Website“ und die dem Gast genannte Zeit
- [ ] Dieselbe Bestellung zweimal geschickt ergibt eine Bestellung, auch wenn inzwischen eine Grenze greift oder das Tablet still ist; ein geratener Schlüssel gibt nichts über fremde Bestellungen preis
- [ ] Jeder neue Weg hat einen Zwei-Tenant-Test
- [ ] Ein Skript der Website läuft als eigene Datei, ohne die Sicherheits-Kopfzeilen für fremde Quellen oder eingebettete Skripte zu öffnen — im Versuch belegt (Ergebnis, Schritt 2); der dauerhafte Test kommt mit dem ersten Skript in S2b
- [ ] Telefon-KI und Annahme von Hand laufen unverändert
- [x] Die Anleitung zum Ausliefern sagt: Dienst-Schlüssel erst setzen, wenn jedes Annahme-Tablet die neue Fassung zeigt; sonst verliert ein altes Tablet die ganze Bestellliste ([ADR 0081](../decisions/0081-website-bestellweg-kanal-und-grenzen.md) Punkt 9)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | ADR 0081: Schreibweg, Kanal und Akteur, Kennungen in der Karte, Grenzen, gezeigte Zeit |
| 2 | `security-reviewer` | vor Schritt 4: Dienst-Schlüssel und Vertrauen in die Gast-Adresse |
| 3 | `tdd-guide` | Tests zuerst je Schritt |
| 4 | Umsetzung mit Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-compliance`, `fluvo-printing` | Bau |
| 5 | je Schritt, siehe Tabelle | Prüfen ohne Vorwissen |
| 6 | `doc-updater`, `code-erklaerer`, `architektur-chronist` | Sichern |

## Schritte

| # | Schritt | Tests zuerst | Prüfer | Merge-Stufe | Braucht |
|---|---|---|---|---|---|
| 1 | Kanal und Akteur `website`: Schemas, Migration, Beschriftung am Tablet und auf dem Bon | Schema nimmt `website` an; Personen-Ausnahme und Kombi werden abgelehnt; Bon zeigt „Website“ | `type-design-analyzer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer` | hoch | ADR 0081 |
| 2 | Beweis: Skript der Website als eigene Datei (`apps/site`) | Bau enthält kein eingebettetes Skript; Kopfzeilen bleiben eng; axe ohne Verstoß | `security-reviewer`, `a11y-architect` | normal | — |
| 3 | Bestell-Karte: Kennungen, Liefergebiete, Öffnungszustand (`packages/schemas`, `packages/core`, `apps/api`) | Kennungen führen zu einer annehmbaren Bestellung; keine internen Felder; Zwei-Tenant-Test | `type-design-analyzer`, `tenant-isolation-guard`, `compliance-guard` | normal | ADR 0081 |
| 4 | Dienst-Schlüssel zwischen Website und API, Bremse je Anschluss | ohne oder mit zu kurzem Schlüssel 404; falscher Schlüssel samt Bremse; zwei gültige Schlüssel beim Wechsel; Gast-Adresse nur mit Schlüssel; nichts davon im Log | `security-reviewer`, `silent-failure-hunter` | hoch | Klärung durch `security-reviewer` |
| 5 | Öffentliche Vorschau: Summe, Gebühr, Zeit | Artikel aus; außerhalb des Liefergebiets; unter Mindestbestellwert; geschlossen; Zwei-Tenant-Test | `code-reviewer`, `tenant-isolation-guard`, `security-reviewer` | hoch | 1, 3, 4 |
| 6 | Grenzen im Kern, als Vorgabe der Eingangsschicht; stilles Tablet; gezeigte Zeit an der Bestellung | Betrag über der Grenze; zwei gleichzeitige Bestellungen am Deckel; Tablet still; ohne Vorgabe unverändert für Telefon und Annahme | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard` | hoch | 1 |
| 6a | Grenzen als Einstellung je Restaurant: Schemas, Migration, Inhaber-Route, Protokoll | nur der Inhaber ändert; Bereich; Zwei-Tenant-Test; Eintrag im Protokoll | `database-reviewer`, `tenant-isolation-guard`, `security-reviewer` | hoch | ADR 0081 |
| 6b | Seite im Inhaber-Bereich für die Grenzen, vorher als Prototyp | Laden, Ändern, Fehler, Rechte; axe ohne Verstoß | `react-reviewer`, `a11y-architect`, `code-reviewer` | normal | 6a, Prototyp |
| 7 | Öffentlicher Bestell-Weg samt Bremse je Rufnummer | unquittiert angelegt; Wiederholung; geänderte Summe; Rufnummer fehlt; Zwei-Tenant-Test | `security-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` | hoch | 5, 6, 6a |
| 8 | Durchstich und Vorführung gegen eine Wegwerf-Datenbank (`demo:site:throwaway`) | Website-Bestellung → Quittieren → Bon; ohne Quittieren Notdruck | `e2e-runner`, `code-reviewer` | hoch | 7 |

Schritte 1 und 2 laufen nebeneinander, danach 3, 4, 6 und 6a; dann 5, 6b, 7, 8. Die neuen Wege kommen in `.claude/hooks/lib/high-risk-paths.json`.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-29
- [ ] 2 · Testen zuerst — je Schritt; Schritte 1, 3, 4, 5, 6 und 6a ✓
- [ ] 3 · Bauen — je Schritt; Schritte 1, 3, 4, 5, 6 und 6a ✓
- [ ] 4 · Prüfen — je Schritt; Schritte 1, 3, 4, 5, 6 und 6a ✓, keine Blocker
- [ ] 5 · Verifizieren — `/verify`: betroffene Tests · Sicherheit · volle Kette grün am Pull Request …
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Für S2a nichts mehr: Fragen, ADR 0081 und Startwerte sind seit 2026-12-29 geklärt.

Für S2b: Wortlaut der Pflicht-Auswahl. Vorschlag: „Soße: bitte eine auswählen“ statt „zur Wahl“.

## Ergebnis

**Schritt 1, 2026-12-29:** gebaut und geprüft, in `main`. `website` ist Kanal und Akteur, Tablet und Bon nennen die Herkunft. 32 neue Testfälle waren zuerst rot. Sieben Prüfer und `security-reviewer` ohne Blocker; hier grün: Kurzprüfung, betroffene Tests, 66 Browser-Tests.

**Schritt 3, 2026-12-29:** gebaut und geprüft, in `main`. `GET /api/public/menu` trägt jetzt die Kennungen von Gericht, Größe, Extra, Wahlgruppe und Wahl, die Liefergebiete der Annahme mit Gebühr und Mindestbestellwert, den Öffnungszustand und die Zeitzone. Ein Test bestellt mit genau diesen Angaben und vergleicht die Summe. Sechs Prüfer ohne Blocker. Die Website zeigt davon noch nichts; das kommt mit S2b. API und Website gehen zusammen hinaus: Die ältere Website lehnt die neue Antwort ab und umgekehrt.

**Schritt 4, 2026-12-29:** gebaut und geprüft, in `main`. Der Bereich `/api/public/site/*` besteht nur mit `FLOVU_SITE_KEYS`; Vorschau und Bestellen kommen dort hinein (Schritte 5 und 7). Die Tür steht über dem ganzen Bereich, damit kein neuer Weg die Prüfung vergisst. Abgelehnte Schlüssel bremst sie je Absender, der richtige zählt nie. Acht Prüfer ohne Blocker. Die Bremse je Internet-Anschluss ist gebaut und getestet, greift aber erst mit den Wegen. Für S2b: Die Website setzt die Gast-Adresse aus der eigenen Verbindung und verwirft eine mitgeschickte. Für Schritt 7: Ist `FLOVU_SITE_KEYS` gesetzt, aber unbrauchbar (Tippfehler, zu kurz), fehlen die Wege, und das steht nur in den Startzeilen; es gehört auch in die Fehlermeldungen.

**Schritt 6, 2026-12-29:** gebaut und geprüft, in `main`. Der Kern-Befehl `createWebsiteOrder` prüft in fester Reihenfolge: Wiederholung, Tablet, Rufnummer, wartende Bestellungen, offene je Rufnummer, Zahl der Artikel, Rechnung, Höchstbetrag, Summe, Zeit. Danach schreibt er über denselben Weg wie jede Bestellung. Eine Sperre je Restaurant hält den Deckel auch bei zwei gleichzeitigen Bestellungen; Telefon und Annahme nehmen sie nie. Kein Weg ruft den Befehl auf, das kommt mit Schritt 7, darum bleiben die Kriterien oben offen. Für Schritt 7: Die Bremse je Anschluss greift, bevor eine Datenbank-Verbindung belegt ist. Läuft die Sperrfrist ab, antwortet die Route mit 503. `phone_limit_reached` verrät, dass eine Nummer offene Website-Bestellungen hat; die Antwort an den Gast bleibt darum neutral.

**Schritte 5 und 6a, 2026-12-30:** gebaut und geprüft, zusammen als Entwurf auf GitHub, weil die Vorschau die Grenzen braucht.

- **6a:** `GET`/`PUT /api/owner/website-limits` liest und ändert die drei Grenzen, nur für den Inhaber; der Betreiber darf lesen, nicht ändern. Bereiche gegen Tippfehler: Höchstbetrag 0,01 € bis 10.000 €, je Rufnummer und wartend 1 bis 100. Migration 0081. Die Spalte je Rufnummer heißt `website_max_open_per_guest`, weil „phone“ im Namen in der Personendaten-Prüfung anschlägt. Eine Seite dafür fehlt bis 6b.
- **5:** `POST /api/public/site/preview` nennt Summe, Gebühr und Zeit oder genau einen Grund, warum es nicht geht. Ein Test bestellt mit genau diesen Angaben, und die Bestellung nimmt sie unverändert an. Sie fragt weder Name noch Rufnummer noch Straße; die Grenzen je Rufnummer und für wartende Bestellungen prüft darum erst die Bestellung (Schritt 7). Ein Aufruf darf höchstens 64 KB groß sein, der größte erlaubte Warenkorb braucht rund 37 KB.
- **Für Schritt 7:** dieselbe Größengrenze am Bestell-Weg.

**Schritt 2, Versuch am 2026-12-29** (im echten Browser; nicht für `main`, weil ein Skript ohne Aufgabe dort nicht hingehört). Für S2b gilt:

- In der Standard-Einstellung bettet Astro kleine Skripte in die Seite ein; die Kopfzeile würde sie blockieren. `vite.build.assetsInlineLimit: 0` macht daraus eine eigene Datei unter `/_astro/`.
- `script-src 'self'` genügt: Das eigene Skript lief, ein eingebettetes wurde blockiert.
- Offen für S2b: Dateien unter `/_astro/` gehen an der Middleware vorbei und tragen kein `X-Content-Type-Options: nosniff`.

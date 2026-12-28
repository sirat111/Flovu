# AP-269 · Website S1: Schaufenster

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 6
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-24
- **Phase:** Sichern
- **Rang:** 6.51 — Notwendigkeit: legt die Trennung von Auftritt und Bestellstrecke fest, auf der alle weiteren Scheiben stehen
- **Epic:** AP-268
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-28

## Ziel

> Als Betreiber will ich eine Website, die die echte Karte eines Restaurants aus flovu zeigt und je Restaurant anders aussieht, damit das Gerüst für alle weiteren Scheiben steht.

Danach gibt es `apps/site` mit erfundenen Beispiel-Auftritten. Die Karte kommt live aus dem Kern. Bestellt wird noch nicht.

**Vorführung** in drei Stufen, je nach Abschnitt:

- **A:** Zwei Vorschau-Adressen liefern zwei verschiedene Karten als Daten; eine unbekannte Adresse bekommt eine neutrale Antwort. Preis im Inhaber-Bereich ändern, erneut abrufen.
- **B:** Eine Beispiel-Website im Browser mit echter Karte; Preis im Inhaber-Bereich ändern, nach dem Neuladen sichtbar.
- **C:** Zwei Beispiel-Websites mit sichtbar verschiedenem Aufbau; der Vertrags-Test wird rot, wenn ein Pflichtteil fehlt.

Start jeweils über `pnpm demo`.

## Einordnung

- **Berührt:** [FEST] 19 ([ADR 0077](../decisions/0077-website-eine-bestellstrecke-auftritt-je-restaurant.md)), Regel 2, Regel 6, Regel 8, Regel 9 · [STACK] Astro ([ADR 0078](../decisions/0078-website-im-einen-deployment.md)) · [OFFEN] Q17 (Allergene auf der Website), Q88 (Zusatzstoffe fehlen im Datenmodell), Q123 (Pflichtangaben für Impressum und Datenschutz)
- **Business Brain:** A18 `[Validated]`; Seite `Agentur-Falle`
- **Nicht Teil dieses Pakets:** Warenkorb, Checkout, Kanal `website`, jeder öffentliche Schreibweg, Online-Zahlung, eigene Domains, privates zweites Repo, echte Kunden-Auftritte, Auslieferung auf den Server, vollständige Pflichtangaben für Impressum und Datenschutz

## Abnahmekriterien

- [x] `apps/site` ist Teil des Monorepos; `pnpm check` prüft es mit; `apps/site` importiert nie `@fluvo/core` oder `@fluvo/db` — geprüft: volle Kette am Pull Request 439 grün, Grenze durch Test und Importregel
- [x] Die öffentliche Antwortform der Karte ist ein eigenes Schema, gefüllt aus dem vorhandenen Leseweg `readOrderingMenu`; sie trägt Kategorien, Größen mit Preis, Extras, die Pflicht-Auswahl samt Aufpreis, Allergene und Beschreibung, aber keine `tenant_id`, keinen Steuersatz und keine internen Zustände — geprüft: Tests
- [x] Archivierte Artikel erscheinen nicht; „momentan aus“ wird als solches gezeigt (FA-12) — geprüft: Tests, „momentan aus“ in der Vorführung gesehen
- [x] Jede Adresse sieht nur die Karte ihres Restaurants (Zwei-Tenant-Test in Datenbank und über HTTP); eine unbekannte Adresse bekommt eine neutrale Antwort ohne Echo — geprüft: Tests, Fehlseite in der Vorführung gesehen; zwei Restaurants nebeneinander nur im Test, nicht in der Vorführung
- [x] Die Auflösung Adresse → Restaurant nutzt keine Rolle mit erhöhten Rechten und glaubt keiner mitgeschickten Weiterleitungs-Kopfzeile — geprüft: Tests und Prüfer
- [x] Der öffentliche Leseweg ist gebremst, nur lesend, ohne Personendaten; Sicherheits-Kopfzeilen eng, keine externen Schriften, keine Tracker — geprüft: Tests und Browser-Lauf (kein fremder Ursprung, kein Cookie)
- [x] Beide Beispiel-Auftritte zeigen die Karte über die gemeinsamen Bausteine; im Code der Auftritte steht kein Gericht und kein Preis (Vertrags-Test) — geprüft: Vertrags-Test
- [x] Der Vertrags-Test wird an einer Gegenprobe rot, wenn ein Pflichtteil fehlt: Link und Platz für Impressum und Datenschutz, Allergen-Anzeige je Artikel — geprüft: Gegenproben im Vertrags-Test, zur Vorführung erneut gelaufen
- [x] Impressum und Datenschutz haben je Restaurant eine Seite und einen sichtbaren Link; gefüllt mit dem, was flovu heute kennt (Name, Anschrift, Telefon), sonst Platzhalter der erfundenen Beispiele — geprüft: Seite und Link; der Inhalt ist für jeden Auftritt derselbe Platzhalter, das Füllen aus Angaben des Restaurants wartet auf Q123
- [x] axe meldet auf Startseite und Karte beider Auftritte keinen Verstoß — geprüft: Browser-Lauf am Pull Request 439
- [x] Eine Preisänderung im Inhaber-Bereich erscheint nach dem Neuladen auf der Website (Vorführung) — geprüft: Vorführung 2026-12-28
- [x] Die zwei Auftritte sind sichtbar verschieden aufgebaut (Vorführung, Sichtprüfung) — geprüft: Vorführung 2026-12-28
- [x] Es gibt keinen Warenkorb und keinen öffentlichen Schreibweg — geprüft: Tests und Prüfer

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | ADR 0077 und 0078 (angenommen 2026-12-24) |
| 2 | `planner` | Zerlegung (erledigt 2026-12-24) |
| 3 | `security-reviewer` | vor A2: Weg, auf dem die Datenbank die Zuordnungszeile freigibt; Form der Vorschau-Adressen |
| 4 | `tdd-guide` | Tests zuerst je Schritt |
| 5 | Umsetzung mit Skills `fluvo-multi-tenant`, `fluvo-core-domain`, `fluvo-accessibility`, `fluvo-compliance` | Bau |
| 6 | je Schritt, siehe Tabelle | Prüfen ohne Vorwissen |
| 7 | `e2e-runner` | Beide Auftritte im Browser samt axe |
| 8 | `doc-updater`, `code-erklaerer`, `architektur-chronist` | Sichern |

## Schritte

| # | Schritt | Tests zuerst | Prüfer | Merge-Stufe | Braucht |
|---|---|---|---|---|---|
| A1 | Öffentliche Antwortform der Karte und Leseweg (`packages/schemas`, `packages/core`) | Allergene und Beschreibung enthalten; Archiviertes fehlt; keine internen Felder | `code-reviewer`, `type-design-analyzer`, `compliance-guard`, `tenant-isolation-guard` | normal | — |
| A2 | Zuordnung Adresse → Restaurant mit Migration und Resolver (`packages/db`) | Zwei-Tenant-Test; unbekannte Adresse gibt nichts preis | `database-reviewer`, `security-reviewer`, `tenant-isolation-guard` | hoch | Sirats Wahl der Tabelle; Klärung durch `security-reviewer` |
| A3 | Öffentliche Leseroute (`apps/api`) | Zwei-Tenant-Test über HTTP; Bremse; neutrale Antwort; kein Schreibweg | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `compliance-guard` | hoch | A1, A2 |
| B1 | Gerüst `apps/site` mit einem Auftritt, Plätze für Rechtstexte, neutrale Fehlseite | Karte aus der Antwortform gezeichnet; Adresse wählt den Auftritt; fehlerhafte Antwort wird nicht durchgereicht | `code-reviewer`, `a11y-architect`, `security-reviewer`, `compliance-guard` | hoch | A3; Freigabe von `astro` und `@astrojs/node` |
| C1 | Zweiter Auftritt und Vertrags-Test | Vertrags-Test rot an der Gegenprobe; Kontrast der Markenfarben je Auftritt nachgerechnet, Fokus-Rahmen und Link-Kennzeichnung nicht abschaltbar | `code-reviewer`, `compliance-guard`, `a11y-architect` | normal | B1 |
| C2 | axe über beide Auftritte; `pnpm demo` um die Website erweitert | axe ohne Verstoß | `a11y-architect`, `e2e-runner` | normal | C1 |

A1 und A2 laufen nebeneinander, danach der Reihe nach. Ohne React-Inseln; die Seiten sind rein server-gerendert. Die Wahl des Auslieferungswegs (ADR 0078 Punkt 1) wird für dieses Paket nicht gebraucht.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-24
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: A1 (samt Pflicht-Auswahl), A2, A3, B1, C1 und C2
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen: A1, A2, A3, B1, C1 und C2
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `type-design-analyzer`, `tenant-isolation-guard`, `compliance-guard`, `database-reviewer`, `security-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine bei A1, A2, A3 und B1; nach dem Umzug auf den Stand von `main` und der Einbindung ins Dockerfile erneut durch `code-reviewer`, `security-reviewer` und `database-reviewer` (2026-12-27), Blocker: keine; auf dem eingecheckten Stand alle sieben Prüfer, Blocker: keine, Prüf-Nachweis am Pull Request 439; C1 durch `code-reviewer`, `a11y-architect`, `compliance-guard` und `security-reviewer` (2026-12-27), Blocker: keine, drei Nachbesserungen eingebaut; auf dem eingecheckten Stand von C1 sechs Prüfer (dazu `silent-failure-hunter` und `type-design-analyzer`), Blocker: keine, Prüf-Nachweis am Pull Request 439 vollständig; C2 durch `code-reviewer`, `a11y-architect`, `tenant-isolation-guard`, `security-reviewer` und `compliance-guard` (2026-12-27), Blocker: keine, sechs Nachbesserungen am Browser-Test eingebaut; auf dem eingecheckten Stand samt `main` vier Prüfer (`code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `type-design-analyzer`), Blocker: keine, Prüf-Nachweis am Pull Request 439 vollständig
- [x] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung — A1 bis A3 und B1 auf dem Stand von `main` (2026-12-27): `pnpm check:throwaway` grün, `pnpm audit --prod` ohne Fund; Abdeckung gemessen (gesamt 97,3 % der Zeilen; neue Dateien in `packages` und `apps/api` zwischen 95,8 und 100 %), `apps/site` erfasst die Messung nicht (ihre Liste nennt nur Backend und Tablet-App); C1 samt Startsperre für die Einstellungen der Website (2026-12-27): `pnpm check:throwaway` grün, Abdeckung nicht neu gemessen; C2 (2026-12-27): `pnpm check:throwaway` grün, Browser-Lauf der Website 16 von 16 und eine Gegenprobe der Restaurant-App 14 von 14 grün, `pnpm audit --prod` ohne Fund, Abdeckung nicht neu gemessen, voller Browser-Lauf nur auf GitHub; am Pull Request 439 auf dem Stand samt `main` (2026-12-27): volle Kette, voller Browser-Lauf, Abdeckung, Image-Bau, Türsteher-, Auslieferungs- und Server-Prüfung grün, die WebKit-Auswahl im zweiten Versuch (siehe Reste)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-28 (beide Auftritte, Rechtstexte, Fehlseite und Preisänderung im Browser gegen eine Wegwerf-Datenbank; `pnpm demo` lief nicht, es braucht die `.env`); `/handoff`, Doku nachgezogen

## Braucht von Sirat

Erhalten 2026-12-24: Annahme von ADR 0077 und 0078 (eigene Tabelle für Adresse → Restaurant), Freigabe von `astro` und `@astrojs/node`, Freigabe des Plans; die Website zeigt die Pflicht-Auswahl eines Gerichts samt Aufpreis.

Erhalten 2026-12-27: Einchecken als Entwurf (Pull Request 439, Zweig `feat/ap-269-website-schaufenster`). Den Image-Bau fährt GitHub erst, wenn der Pull Request kein Entwurf mehr ist.

Offen: Wortlaut der Pflicht-Auswahl. Die Karte schreibt „zur Wahl“, das liest sich freiwillig; spätestens mit dem Bestellen (S2) muss erkennbar sein, dass der Gast wählen muss.

Erhalten 2026-12-27: Zwischenlösung für das Server-Image. Das Dockerfile kennt `apps/site` (Manifest), baut es aber in kein Image ein; die Image-Prüfung führt es als begründete Ausnahme. Beide Auslieferungswege (ADR 0078 Punkt 1) bleiben offen.

Offen: Wortgrenze von `docs/architektur/ist.md`. Die Datei steht nach dem neuen Baustein bei 1198 von 1200 Wörtern; zwei kleine Abläufe der Telefon-KI sind dafür zu je einem Satz verdichtet (alle Verweise erhalten). Der nächste Baustein passt nicht mehr hinein.

Später, bevor ein echtes Restaurant online geht: Antwort des Anwalts zu Q17 und zu den Pflichtangaben für Impressum und Datenschutz, auch ob die Fehlseite unter einer Adresse ohne Restaurant eine eigene Anbieterkennung braucht; Entscheidung zu Q88, denn Zusatzstoffe kennt flovu heute nicht und die Website kann sie deshalb nicht zeigen.

## Ergebnis

Entstanden: `apps/site` (Astro, rein server-gerendert) mit zwei erfundenen Beispiel-Auftritten, den gemeinsamen Bausteinen für Karte und Seitenrahmen, Plätzen für Impressum und Datenschutz und einer neutralen Fehlseite; der öffentliche Karten-Leseweg `GET /api/public/menu` samt eigener Antwortform; die Zuordnung Adresse → Restaurant (`site_hosts`, Migration 0077); der Vertrags-Test je Auftritt; der Browser-Lauf `website`; [ADR 0077](../decisions/0077-website-eine-bestellstrecke-auftritt-je-restaurant.md) und [ADR 0078](../decisions/0078-website-im-einen-deployment.md). Alles liegt im Pull Request 439 als Entwurf; den Merge macht Sirat (Stufe „hoch“). Ausgeliefert ist nichts.

Offen für Sirat: wann der Pull Request aus dem Entwurf kommt; Wortlaut der Pflicht-Auswahl (Empfehlung: mit S2); Wortgrenze von `ist.md`; ob die Abdeckung `apps/site` mitmessen soll. Folge-Paket: S2, Bestellen bis zum Bon (Epic AP-268).

Reste aus dem Abschluss:

- WebKit-Auswahl am Pull Request 439: `e2e/anmelden.spec.ts` („Code nicht prüfbar: weiter zur Bereichswahl mit Hinweis“, hell) fand im ersten Versuch die Überschrift nicht in fünf Sekunden, im zweiten Versuch auf demselben Stand lief alles grün (86 von 86). Der Test berührt die Website nicht; die Ursache ist nicht geklärt. Tritt er wieder auf: eigenes Paket.
- Selbstprobe der Mess-Hilfen (`e2e/website-messung.spec.ts`): Ein Fall erwartet nur das Wort „Kontrast“ statt der genauen Meldung; ohne eigenen Fall sind altes `clip`, Schriftgröße null, Abschneiden durch einen Vorfahren, Mittelpunkt außerhalb und eine unlesbare Farbe.
- In der Vorführung zeigte der Inhaber-Bereich „Aktualisierung klemmt, bitte melden.“ (Restaurant-App, lokal gegen die Wegwerf-Datenbank). Nicht untersucht.
- Die Testdaten tragen keine Allergene; die Allergen-Zeile zeigte in der Vorführung überall „keine Angabe“.

Reste vor der ersten Auslieferung auf den Server (aus der Prüfung von A3, hängen am Auslieferungsweg aus ADR 0078 Punkt 1):

- Bremse am Türsteher für den öffentlichen Karten-Leseweg und Entscheidung über einen kurzen Zwischenspeicher: Jede Anfrage liest die Karte aus der Datenbank, die Bremse in der API hat keinen Deckel über alle Absender.
- Bei Weg 1 ist `apps/site` für die API ein einziger Absender; die Bremse je Gast muss dann vor `apps/site` sitzen.
- Die Grenze der Bremse (Startwert) am Server nachstellen. Der Browser-Lauf braucht zwei Karten-Abrufe und hat sie nicht berührt.
- Der Türsteher setzt die Sicherheits-Kopfzeilen auch auf statische Dateien; die liefert der Server von `apps/site` an der eigenen Prüfung vorbei aus.
- `apps/site` ist nur für den Türsteher erreichbar und läuft nur als gebauter Server, nie im Entwicklungsmodus.

- Eine länger gestörte Verbindung der Website zu flovu steht nur im Protokoll der Website, nicht im Meldeweg.
- Der Türsteher reicht die `Host`-Kopfzeile unverändert und nur aus vertrauenswürdiger Quelle an `apps/site` durch; die Website wählt danach Auftritt und Karte.
- Ein echter Image-Bau unter Linux mit dem neuen Paket: ob die Installation in der Bau-Stufe durchläuft und die Tablet-App unverändert herauskommt, ist ohne Bau nicht belegt (die CI baut das Image).
- Entsteht je ein Löschweg für ganze Restaurants, muss er `site_hosts` mit abräumen (Fremdschlüssel ohne Mitlöschen, wie bei allen Restaurant-Tabellen).

Reste aus C2:

- Der Browser-Lauf misst Kontrast nur bei deckenden Farben; bei halbdurchsichtigen Farben, Verläufen und Hintergrundbildern wird er rot, statt zu rechnen. Den Fokus-Rahmen und den Kontrast-Modus von Windows prüft kein Werkzeug.
- `e2e/zoom-kontrast.spec.ts` rechnet den Kontrast noch selbst; die gemeinsame Formel liegt in `e2e/kontrast-messung.ts`.
- `pnpm demo` zeigt die Stufe A (Abschnitte 94 bis 96) und braucht die `.env`; eine Einzel-Vorführung für den Arbeitsordner gibt es nicht.
- Der Website-Server erbt im Browser-Lauf die ganze Umgebung des Laufs, wie der Server der Restaurant-App.

Reste vor einem Release der Website (aus der Prüfung von B1, kein Werkzeug findet sie): Bedienung nur mit Tastatur, Vorleser (Aufpreis hörbar, Preis zur Größe), 200 % Vergrößerung am echten Gerät, Fokus-Rahmen, Kontrast-Modus von Windows.

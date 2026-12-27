# AP-262 · Neuer Kunde ohne Lücken

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Audit Dezember, Welle 1)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Sichern
- **Rang:** 2.95411 — Notwendigkeit: Ein neuer Kunde darf erst unterschreiben, was sich auch einrichten lässt, und Personal und Gäste dürfen am ersten Tag nicht ohne Auskunft dastehen (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-27

## Ziel

> Als Sirat will ich vor dem ersten Tag eines neuen Restaurants sicher sein, dass keine Pflichtangabe fehlt und das Personal weiß, was bei Problemen zu tun ist, damit der Start nicht an einer vergessenen Nummer oder einem fehlenden Hinweis scheitert.

Erste Scheibe: alles vor dem ersten Tag. Das Umwandeln der Erfassungsvorlage lehnt fehlende und falsche Pflichtangaben ab, die Übergabe-Checkliste setzt den Probelauf vor die Unterschrift und führt die Pflichtpunkte, und am Tresen hängt ein Blatt für den Ernstfall.

**Vorführung:** `onboard:convert` mit leerer Durchstellnummer und mit einem Hinweistext im Nummernfeld (beide Male abgelehnt, mit Blatt, Zelle und Spalte), dann mit richtiger Nummer bis zum Probelauf; `docs/vorlagen/tresen/tresen-blatt.html` im Browser öffnen und drucken.

## Einordnung

- **Berührt:** [FEST] Regeln 5, 6 und 8 eingehalten · [STACK] Import (ADR 0057), unverändert · [OFFEN] Q10, Q17, Q20, Q121 bleiben offen, nichts beantwortet
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets** (Rest des Audit-Pakets, eigene Scheiben): Oberflächen-Texte in der App · Auskunft für Gäste als Funktion · Einrichten eines Tablets ohne langen Code. Ebenso nicht: Rechtstexte (AVV, Datenschutzhinweis), sie kommen vom Anwalt.

## Abnahmekriterien

- [x] Umwandeln lehnt eine leere Durchstellnummer ab: Fehlercode 1, nichts geschrieben, Meldung nennt Blatt, Zelle, Spalte und „Pflichtangabe fehlt“ — geprüft (Unit)
- [x] Umwandeln lehnt einen Hinweistext im Nummernfeld ab und sagt, wohin er gehört — geprüft (Unit)
- [x] Ebenso Sondernummer, Telefon des Restaurants als Durchstellnummer, falsche Zeitzone, Tagesgrenze oder falscher Name; keine Meldung wiederholt einen Zelleninhalt — geprüft (Unit)
- [x] Leere Pflichtzellen fallen in allen sieben Blättern auf, ebenso ein Gericht ohne Preis; der Umwandler ist nie strenger als der Probelauf — geprüft (Unit, Abgleich mit den Prüfregeln des Imports)
- [x] Checkliste: Probelauf vor der Unterschrift; AVV, Datenschutzhinweis „Telefonische Bestellung“ auf der Website, Verarbeitungsverzeichnis und DSFA, Einweisung samt Bon-Regel, Durchstellnummer als Pflichtpunkte; was der Inhaber mit der Frage eines Gastes tut — geschrieben
- [x] Skill `karte-erfassen` kennt die Durchstellnummer; sie kommt nie in eine Agenten-Sitzung — geschrieben
- [x] Blatt für den Tresen, eine Seite A4, ohne echte Nummer, in der Checkliste verlinkt — geprüft (als PDF gedruckt, eine Seite)
- [x] Ein erfundener Kunde ganz durchgespielt: Vorlage füllen, umwandeln, Probelauf und Einrichten an einer Wegwerf-Datenbank — geprüft; dazu `pnpm demo:onboarding:throwaway` (49 Schritte, alle wie erwartet)
- [x] `pnpm check:throwaway` grün — geprüft am 2026-12-24 (22.091 Unit-Tests, 8.552 Datenbank-Tests)
- [ ] Mit einem echten neuen Kunden erprobt — nicht geprüft, erst beim nächsten Kunden möglich

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `karte-erfassen`, `fluvo-testlauf` | Ablauf der Erfassung, Testläufe |
| 2 | `code-reviewer` | Fehler, Regeln, Tests |
| 3 | `compliance-guard` | Durchstellnummer, Checkliste, Sätze am Tresen |
| 4 | `security-reviewer` | Personendaten in Meldungen, präparierte Dateien, Anweisungen am Tresen |

## Schritte

1. Tests für Pflichtangaben, dann die Prüfung im Umwandler; Anleitung im ersten Blatt der Vorlage.
2. Checkliste, Skill, Blatt für den Tresen.
3. Durchspielen, Prüfer nacheinander, volle Kette.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Abnahmekriterien, **Sirat hat freigegeben** am 2026-12-23 (Verbesserungsprogramm des Audits)
- [x] 2 · Testen zuerst — 36 Tests waren rot: Der Umwandler meldete zu leeren und falschen Pflichtangaben nichts
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `compliance-guard` nacheinander (ohne Vorwissen), Blocker: keine; wichtige Funde behoben
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün; `security-reviewer` ohne Blocker; `pnpm audit --prod` ohne Fund; Abdeckung der geänderten Dateien 95 bis 100 % der Zeilen
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-27; offen bleibt die Erprobung mit einem echten neuen Kunden

## Braucht von Sirat

- Beim Anwalt: Datenschutzhinweis „Telefonische Bestellung“, auch für ein Restaurant ohne Website; ob der vorhandene AVV für weitere Kunden gilt; wie der Inhaber prüft, wer nach Daten fragt; die drei Sätze auf dem Tresen-Blatt (Q10).
- Beim Anwalt und bei der Steuerberaterin: Aufbewahrung und Vernichtung der Bons an der Station (Q20).
- Entscheidung: Soll die Telefon-KI außerhalb der Öffnungszeit weiter an die Durchstellnummer durchstellen? Heute klingelt sie auch nachts (Q15, Q83).
- Je Kunde: die Nummer, unter der das Restaurant flovu erreicht, von Hand auf das gedruckte Blatt.

## Ergebnis

**Entstanden:** `tools/onboard-sheet/src/required-values.ts` (Pflichtangaben je Zeile, Regeln aus `@fluvo/schemas`), neue Meldungen in `convert.ts`, Anleitung und Vorlage neu erzeugt, Checkliste in sieben Abschnitten, Skill `karte-erfassen` ergänzt, `docs/vorlagen/tresen/tresen-blatt.html`.

**Ursache der Lücke:** Der Skill nannte die Spalte „Durchstellnummer“ nicht. Eine Zeile mit acht statt neun Zellen schob den Hinweis ins Nummernfeld, und erst der Probelauf hätte es gemerkt, damals nach der Unterschrift.

**Geändert an bestehenden Tests:** Zwei Tests in `convert.test.ts` trugen genau diesen Fehler in ihren Testdaten (Hinweis in der Spalte der Durchstellnummer) und galten als gültig. Sie haben jetzt eine Nummer und den Hinweis in seiner Spalte; was sie prüfen, ist gleich geblieben.

**Funde der Prüfer, behoben:** Eine Zeile nur mit Hinweis ergab vier falsche Meldungen, jetzt eine · ein Gericht ohne Preis fiel erst im Probelauf auf · die Checkliste ließ zu, den AVV „bewusst anders“ zu entscheiden · „während der Öffnungszeiten“ stimmte für die Durchstellnummer nicht · der dritte Satz am Tresen fragte nach einer beliebigen Rückrufnummer, damit hätte ein Fremder an Daten kommen können; jetzt gilt nur die Nummer der Bestellung · eine überlange Nummer in vielen Zeilen ließ den Umwandler rund eine Minute rechnen.

**Offen:**

- Dass eine Agenten-Sitzung `erfassung.xlsx` und `restaurant.csv` nach dem Eintragen der Durchstellnummer nicht mehr öffnet, steht nur im Skill; ein Hook sperrt es nicht. Ebenso nimmt `onboard:fill` eine gefüllte Durchstellnummer ohne Meldung an.
- Ein Wochentag ohne Zeiten und eine zweite Zeile in den Stammdaten fallen erst im Probelauf auf, also weiterhin vor der Unterschrift.
- `docs/entwicklung.md` (liegt bei einer anderen Sitzung) braucht einen Satz: `onboard:convert` lehnt auch fehlende und falsche Pflichtangaben ab.

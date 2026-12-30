# AP-307 · Tag wieder öffnen nach versehentlichem Tagesabschluss

- **Status:** in Arbeit
- **Angelegt:** 2026-12-28 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-28 (Plan freigegeben am 2026-12-28)
- **Phase:** Sichern
- **Rang:** 2.9542 — Risiko: Ein Fehlklick sperrt ein Restaurant bis 04:00 Uhr für jede neue Bestellung, am Telefon und von Hand, und es gibt keinen Rückweg
- **Epic:** —
- **In Arbeit seit:** 2026-12-28 · **Fertig am:** —

## Ziel

> Als Inhaber will ich einen aus Versehen abgeschlossenen Tag wieder öffnen, damit mein Restaurant am selben Abend weiter Bestellungen annimmt.

Der erste Abschluss bleibt stehen, das Öffnen kommt als eigener Eintrag dazu. Am Abend schließt der Inhaber den Tag ganz normal noch einmal ab.

**Vorführung:** Tag abschließen, eine Bestellung wird abgelehnt. „Tag wieder öffnen“ tippen, Grund wählen, bestätigen: Dieselbe Bestellung geht durch. Tag erneut abschließen. Im Protokoll stehen alle drei Schritte mit Name und Uhrzeit.

## Einordnung

- **Berührt:** [FEST] Regel 7 (nur anfügen) und Regel 4 (Server entscheidet) · [STACK] ADR 0023 Punkt 5 (ein Abschluss je Tag) · FA-16 Schritt 10 und Q50 („Tag ist zu“) · [OFFEN] Q2 Punkt 2
- **Business Brain:** keine Annahme betroffen. Die Einordnung des Abschlusses hängt an der Steuerberaterin (`outputs/fluvo/recht/Fragenkatalog Steuerberaterin & Finanzen.md`); die Frage zum Öffnen steht dort noch nicht.
- **Nicht Teil dieses Pakets:** vergangene Tage öffnen; Korrektur oder Erstattung alter Belege; automatisches Öffnen; Änderungen am Telefon-Modul; der Text „KI an · geschlossen“, der den Abschluss nicht als Grund nennt (die Übersicht des Inhabers zeigt nach dem Abschluss sogar weiter „geöffnet“: `day-summary.ts` fragt nur die Öffnungszeiten). Das zweite ist ein eigenes kleines Paket, sinnvoll erst nach AP-230, weil es dieselben Dateien trifft.

## Klärung vor dem Code

Geprüft an `main` (`9d089653`) von `architect` und `compliance-guard`, unabhängig voneinander.

1. **Nur anfügen (ADR 0023, Regel 7): verträglich.** Löschen oder Ändern ist ausgeschlossen, ein Trigger weist es auch der Eigentümer-Rolle ab (Migration 0076). Ein Gegen-Eintrag ist der vorgesehene Weg (Skill `fluvo-fiscal`, „Unveränderlichkeit“). Heute steht dem ein zweiter Abschluss im Weg: `business_day_closings` erlaubt genau eine Zeile je Tag, und `closeBusinessDay` meldet bei vorhandener Zeile „schon abgeschlossen“ (`close-business-day.ts:54-60`). Das ändert ADR 0023 Punkt 5, deshalb ein eigener ADR.
2. **Q50: Die Zusage ändert sich.** „Ein abgeschlossener Tag nimmt nichts an“ bleibt. Neu ist: Der Inhaber kann den Abschluss am selben Tag zurücknehmen. AP-137 hatte das Wiederöffnen ausdrücklich ausgeklammert. → entschieden, siehe unten.
3. **Q2 Punkt 2 (geldfreier Abschluss): Es hängt daran.** Der `architect` sieht keine Sperre, weil flovu nicht kassiert (ADR 0033); der `compliance-guard` sieht eine, weil das Öffnen genau das Tor aufhebt, nach dem dort gefragt wird. Im Zweifel hängt es ab, also lag die Entscheidung bei Sirat. → entschieden, siehe unten.
4. **Was am Abschluss hängt:**

| Stelle | Nach dem Öffnen |
|---|---|
| Neue Bestellung, Telefon-KI, Öffnungsstand | lesen `readBusinessDayClosed` (`business-day-gate.ts:35`); folgen von selbst. Kein Code im Telefon-Modul |
| Storno erledigter Bestellungen | eigene Abfrage in `cancel-order.ts:83-86`; muss mit umziehen, sonst bliebe Storno gesperrt |
| Seite Tagesabschluss | `business-day-closing.ts:77-90`; muss mit umziehen, sonst zeigt sie weiter „abgeschlossen“ |
| Hinweis „Vortag noch nicht abgeschlossen“ | `business-day-reads.ts:19-49`; muss mit umziehen, sonst fehlt der Hinweis am nächsten Morgen, wenn der geöffnete Tag vergessen wurde |
| Zahlen des Tages, Namen (ADR 0052) | werden beim Lesen gerechnet, nichts gespeichert: nichts doppelt |
| Abschluss je Mitarbeiter (`cash_settlements`) | ruht (ADR 0033), unberührt |
| Betreiber-Abrechnung, Löschlauf | lesen den Abschluss nicht |
| Sicherung | die Sicherungsrolle liest neue Tabellen von selbst |
| Betreiber im Kundenbetrieb (ADR 0075) | bleibt gesperrt. Seine Sitzung trägt die Rolle „Inhaber“, deshalb lehnt zusätzlich der Kern ihn ab |
| Anzeige „KI an · geschlossen“ am Tablet | frischt sich beim Zurückkehren in die App oder nach spätestens 5 Minuten auf; annehmen kann der Server sofort |

5. **Reicht eine deutlichere Sicherung vorher?** Nein, nur als Ergänzung. Die Rückfrage nennt die Sperre schon heute (`ClosingSheets.tsx`, „auch nicht über die KI am Telefon“). Ein Satz „Ihr habt heute noch bis 22:00 Uhr geöffnet“ ist klein (keine Migration, der Öffnungsstand liegt im Kern vor) und senkt die Zahl der Fehlklicks. Passiert er doch, bleibt das Restaurant bis 04:00 Uhr zu.

## Vorschlag

- **Daten:** Jeder Abschluss ist eine eigene Zeile mit laufender Nummer je Tag. Das Öffnen ist eine eigene Zeile in einer neuen Tabelle und verweist auf genau einen Abschluss. „Zu“ heißt: Es gibt einen Abschluss ohne Öffnung. Früher abgeschlossene Tage bleiben damit ohne Nachtrag richtig zu.
- **Verworfen:** eine Schrittliste neben der heutigen Tabelle (alle früher abgeschlossenen Tage gälten als offen); nur ein Ereignis im Log (sechs Lesestellen müssten Freiform-Daten durchsuchen); eine Zusatztabelle nur für spätere Schritte (geht, aber ein zweiter Abschluss wäre kein vollwertiger Abschluss mehr).
- **Grenzen:** nur der Inhaber, nur der laufende Geschäftstag (bis zur Tagesgrenze), Rückfrage mit den Folgen, Grund aus fester Liste (kein Freitext, er könnte Personendaten tragen), keine Obergrenze je Tag.
- **Storno:** Nach dem Öffnen gilt der Tag wie jeder offene Tag, auch für Stornos. Ein Zwischending „offen, aber ohne Storno“ wäre ein dritter Zustand, und eine Reklamation am selben Abend ließe sich nicht eintragen.
- **Protokoll:** Abschluss und Öffnen stehen beide im Inhaber-Protokoll, mit Name (ADR 0052). Heute fehlt dort auch der Abschluss.
- **Bindung:** Der ADR hält fest, dass das Öffnen nur gilt, solange flovu nicht kassiert. Kommen Kasse oder TSE (Signaturgerät fürs Finanzamt) dazu, wird es neu entschieden.

## Abnahmekriterien

- [x] Nach dem Öffnen nimmt flovu für diesen Tag wieder Bestellungen an, von Hand und über den Weg der Telefon-KI; Storno erledigter Bestellungen geht wieder — `reopen-business-day.db.test.ts`
- [x] Der Tag lässt sich danach erneut abschließen; beide Abschlüsse und das Öffnen stehen unverändert in der Datenbank, Ändern und Löschen scheitern auch als Eigentümer-Rolle — `reopen-business-day.db.test.ts`, `operator-evidence-protection.db.test.ts`
- [ ] Vor der Umstellung abgeschlossene Tage bleiben zu; die vorige Programm-Fassung läuft mit der neuen Datenbank weiter — geprüft: Ein Abschluss, wie ihn die vorige Fassung schreibt, schließt den Tag und lässt sich öffnen; nicht geprüft: die vorige Fassung als Ganzes gegen die neue Datenbank
- [x] Nur der Inhaber: Annahme und Betreiber werden abgelehnt, der Betreiber auch im Kern — `close-business-day-operator.db.test.ts`, `business-days-reopen.db.test.ts`
- [x] Nur der laufende Geschäftstag, auch wenn die Tagesgrenze zwischen Anzeigen und Tippen liegt — geprüft um 03:59 und 04:00 Uhr
- [x] Doppeltipp und verspätete Wiederholung wirken einmal und öffnen nie einen inzwischen neu gemachten Abschluss — `reopen-business-day.db.test.ts`
- [x] Öffnen, Abschließen, Anlegen und Stornieren gleichzeitig: nie eine Bestellung in einem geschlossenen Tag, keine gegenseitige Blockade — `reopen-business-day-concurrency.db.test.ts`
- [x] Zwei-Tenant-Test für Route und Abfragen; Ereignis und Protokoll ohne Personendaten im Speicher — `business-days-reopen.db.test.ts`, `owner-log-business-day.db.test.ts`
- [x] Wird ein geöffneter Tag vergessen, meldet flovu ihn am nächsten Tag als nicht abgeschlossen — `reopen-business-day.db.test.ts`
- [ ] Knopf und Rückfrage sind mit Tastatur und Vorleser bedienbar, ohne Verbindung und im Betreiber-Zugriff gesperrt mit Grund; kein Text behauptet mehr, die Zahlen stünden endgültig fest — geprüft: Fokusführung, Sperren mit Grund und Texte (`OwnerClosing.*.test.tsx`); nicht geprüft: Durchgang nur mit Tastatur und mit einem Vorleser

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | ADR schreiben, ändert ADR 0023 Punkt 5 |
| 2 | `tdd-guide`; Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-fiscal` | Tests zuerst, dann Server |
| 3 | Skills `fluvo-offline-pwa`, `fluvo-design-system`, `fluvo-accessibility` | Knopf, Rückfrage, Texte |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `silent-failure-hunter`, `type-design-analyzer`; Oberfläche: `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `architektur-chronist`, `code-erklaerer` | FA-16, Ist-Architektur, Alltagssprache |

## Schritte

Zwei Pull Requests, beide als Entwurf. Der erste enthält eine Migration (Umbau der Datenbank), den mergt nur Sirat.

1. **ADR und Frage:** ADR anlegen, Zusatzfrage in Q2 eintragen.
2. **PR 1, Server.** Tests zuerst rot: Öffnen und erneut Abschließen, Grenzen, Wiederholung, Gleichzeitigkeit, Altbestand, Zwei-Tenant, Protokoll. Dann: eine Lesestelle „ist der Tag zu?“ für alle, Migration, Kern-Befehl, Ereignis `business_day.reopened`, Route, Protokoll.
3. **PR 2, Oberfläche.** Tests zuerst rot. Dann: Knopf und Rückfrage auf der Seite Tagesabschluss, berichtigte Texte, Hinweis „noch bis … geöffnet“ vor dem Abschließen, `pnpm demo` Abschnitt 14 erweitert.
4. `/review`, `/verify` (volle Kette auf GitHub), Vorführung, `/handoff`.

**Überschneidung:** AP-221 und AP-230 ändern keine Datei des Tagesabschlusses, aber dieselben Sammellisten (Ereignisarten, Rechte-Tabelle, Exporte). Der Umbau von AP-230 ging als Migration 0078 zuerst in `main`; dieser trägt deshalb 0079.

## Arbeitszyklus

- [x] 1 · Planen — Plan mit `architect`, `compliance-guard` und `planner`; **Sirat hat freigegeben** am 2026-12-28 („Ja, so bauen“)
- [x] 2 · Testen zuerst — Server und Oberfläche, je rot aus dem richtigen Grund
- [x] 3 · Bauen — Server ([Flovu#457](https://github.com/sirat111/Flovu/pull/457)) und Oberfläche ([Flovu#463](https://github.com/sirat111/Flovu/pull/463), baut darauf auf)
- [x] 4 · Prüfen — Server: neun Prüfer, Oberfläche: sieben; kein Blocker. Behoben: Die Meldung nach dem Öffnen steht jetzt in einem dauerhaften Bereich, den ein Vorleser zuverlässig ansagt
- [x] 5 · Verifizieren — hier grün: `check:quick`, `test:affected`, die betroffenen Browser-Tests, `pnpm demo` Abschnitt 14 gegen eine Wegwerf-Datenbank; volle Kette auf GitHub grün für Flovu#457 (`f66412cb`) und Flovu#463 (`28f62ca3`)
- [ ] 6 · Vorführen und Sichern — beide Pull Requests am 2026-12-29 gemergt, vor der Vorführung (siehe „Entschieden“ Nr. 5); die Vorführung steht aus

## Entschieden von Sirat (2026-12-28, „Ja, so bauen“)

1. **Bauen, obwohl Q2 Punkt 2 offen ist:** ja, gebunden an „flovu kassiert nicht“. Sagt die Steuerberaterin nein, wird der Knopf abgeschaltet, ohne Daten zu verlieren. Hingenommenes Restrisiko: Stuft sie den Abschluss doch als Kassenabschluss ein, waren einzelne Öffnungen bis dahin erklärungsbedürftig.
2. **Grenzen wie im Vorschlag:** nur Inhaber, nur der laufende Geschäftstag, Grund aus fester Liste, Storno nach dem Öffnen wieder möglich.
3. **Bau-Platz (ADR 0018):** AP-307 nimmt den Platz von AP-221, das bis zu seiner Vorführung ruht.
4. **Zwei Ausnahmen von „Umbauten nur hinzufügend“** (ADR 0064 §2): ja, am 2026-12-29. Die Regel „ein Abschluss je Tag“ fällt weg, „eine Nummer je Tag“ kommt dafür. Folge bei einem Rückroll: Ein wieder geöffneter Tag gilt der vorigen Fassung bis zur Tagesgrenze als abgeschlossen; verloren geht nichts (ADR 0082 Punkt 6).
5. **Merge vor der Vorführung:** ja, am 2026-12-29. Risiko: Was erst beim Vorführen auffällt, ist dann schon in `main`.

## Braucht von Sirat

- Zusatzfrage an die Steuerberaterin weitergeben (Wortlaut unten).
- Vorführung: Er hat den Knopf noch nicht gesehen. Schnellster Weg, geschätzt zehn Minuten, am 2026-12-30 von Jarvis so durchgespielt:
  1. `pnpm serve:throwaway` starten, http://127.0.0.1:3000 öffnen, Geräte-Code aus dem Fenster eintippen, „Inhaber“ mit der gezeigten PIN.
  2. „Tagesabschluss“: die sechs offenen Testbestellungen beenden, dann abschließen.
  3. Im Fenster `b` + Enter: Es meldet „nicht angelegt (day_closed)“.
  4. „Tag wieder öffnen“, Grund wählen, bestätigen. `b` + Enter: Es meldet „angelegt“.
  5. Seite neu laden, die neue Bestellung beenden, noch einmal abschließen. Unter „Protokoll“, Bereich „Tagesabschluss“, stehen die drei Schritte.

**Zusatzfrage an die Steuerberaterin (zu Q2 Punkt 2):** „flovu kassiert nicht; der Tagesabschluss sperrt nur neue Bestellungen und Stornos. Darf der Inhaber einen versehentlichen Abschluss am selben Geschäftstag wieder öffnen und den Tag später erneut abschließen, wenn beide Abschlüsse und das Öffnen mit Person, Uhrzeit und Grund unveränderlich gespeichert bleiben? Ändert das die Einordnung des Abschlusses? Was müsste gelten, sobald flovu kassiert?“

## Ergebnis

Gebaut und in `main`, noch nicht vorgeführt. Zum Abschluss fehlt die Vorführung (Sirat). Ungeprüft: Durchgang nur mit Tastatur und mit Vorleser (NVDA, VoiceOver), 200 % Vergrößerung am Gerät, die vorige Programm-Fassung als Ganzes gegen die neue Datenbank.

**Nebenbefund, nicht Teil dieses Pakets:** `pnpm demo` brach in Abschnitt 61 ab, weil dort die Angabe des Betreiber-Zugriffs fehlte; behoben mit Flovu#465.

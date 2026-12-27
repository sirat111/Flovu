# AP-282 · Betreiber-Zugriff ohne Verwechslung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95431 — Risiko: Mit zwei offenen Fenstern könnte eine Änderung im falschen Restaurant landen; vor dem Einschalten des Betreiber-Bereichs nötig
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-27

## Ziel

> Als Betreiber will ich im Zugriff eines Restaurants sicher sein, dass jede Änderung dort landet, wo ich hinschaue, und als Inhaber will ich lückenlos sehen, was der Betreiber getan hat, damit niemand dem anderen blind vertrauen muss.

Erste Hälfte von „Vor dem Einschalten des Betreiber-Bereichs“. Der Bereich ist in Produktion aus und bleibt es.

**Vorführung** (nur bei Code): `pnpm demo`, zwei Fenster nebeneinander: In Fenster 1 in Restaurant A gehen, in Fenster 2 in Restaurant B, dann in Fenster 1 etwas speichern. Fenster 1 sagt „Dieses Fenster gilt nicht mehr“, in beiden Restaurants ist nichts geändert. Danach als Inhaber „Protokoll“ → „Betreiber“: Betreten, jede Handlung und Verlassen stehen untereinander.

## Einordnung

- **Berührt:** [FEST] Mandantentrennung, Event-Log nur anfügen (unverändert) · [STACK] ADR 0075, 0071, 0025 (Nachträge angenommen, Sirat 2026-12-25) · [OFFEN] Q116 (Einschalten) bleibt offen
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Betreiber-App (`apps/web-operator`), Startdatei und Nachladen der Tablet-App, Telefon-KI, Verträge und Preisliste; ob der Betreiber eine Bestellung unter den Mindestbestellwert verkleinern darf (offene Frage an Sirat)

## Abnahmekriterien

- [x] Zwei Fenster: Eine Anfrage aus dem Fenster von Restaurant A wird abgelehnt, bevor etwas geschrieben wird, sobald der Browser im Zugriff von B ist; die App sagt es auf einer eigenen Seite. Auch als Browser-Test.
- [x] Der Server nimmt das Restaurant weiter nur aus der Sitzung; die Angabe der App ist allein Gegenprobe.
- [x] Jede Handlung des Betreibers steht im Protokoll des Inhabers und ist über „Betreiber“ zu finden; ein Test wird rot, wenn eine neue Handlung fehlt.
- [x] Meldet sich im selben Browser eine Person an, endet der Zugriff auch am Server und steht als „verlassen“ im Protokoll; was mit der Sitzung einer Person beim Hineingehen passiert, ist festgehalten.
- [x] Unter dem Betreiber-Namen antwortet kein Restaurant-Weg und umgekehrt, gleich wie die Adresse geschrieben ist.
- [x] Jeder angefragte Zugriff steht mit Konto und Restaurant im Betreiber-Protokoll, auch wenn er nie benutzt wird.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-multi-tenant`, `fluvo-offline-pwa`, `fluvo-testlauf` | Mandant, App-Zugang, Testläufe |
| 2 | `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `database-reviewer`, `react-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. **Fenster-Angabe:** Die App nennt im Zugriff mit jeder Anfrage in einer Kopfzeile, zu welchem Zugriff das Fenster gehört (Restaurant und Beginn). Der Sitzungs-Hook vergleicht mit der Sitzung: anderer Zugriff oder andere Sitzungsart → 412; Anfrage im Zugriff ohne Angabe → 428, auch lesend. Einzige Ausnahme ist die Sitzungsabfrage, sonst käme die App beim Start nicht an ihren Zugriff. „Zugriff beenden“ aus dem alten Fenster beendet den neuen Zugriff nicht.
2. **App und Server verschieden alt:** Alte App an neuem Server: Sie startet, bekommt im Zugriff aber keine Daten; ein Neuladen holt die neue App. Neue App an altem Server: Die Kopfzeile wird überlesen, Verhalten wie bisher.
3. **Inhaber-Protokoll:** Alle Ereignisse mit dem Betreiber als Akteur stehen darin; eigener Filter; eigener kleiner Index. Der einzige Schreibweg weist eine Betreiber-Handlung ab, die das Protokoll nicht kennt.
4. **An- und Abmeldung einer Person** beendet den Zugriff über die eine Ende-Stelle mit dem Grund „verlassen“.
5. **Adressen:** Verglichen wird der Weg, wie ihn der Verteiler der Anfragen sieht, nicht die geschriebene Adresse.
6. **Anfrage im Betreiber-Protokoll:** neue feste Handlung, geschrieben vor dem Ticket; ohne Eintrag kein Ticket. Migration, nur hinzufügend.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Verbesserungsprogramm, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — je Punkt zuerst rot, ebenso die Korrekturen aus der Prüfung
- [x] 3 · Bauen — gezielte Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — fünf Prüfer ohne Vorwissen, danach zwei am Endstand (Mandantentrennung, Code); offene Blocker: keine
- [x] 5 · Verifizieren — auf dem gemeinsamen Stand mit AP-283 und `main` 42ff60aa: `pnpm check:throwaway` grün am 2026-12-25 (23.642 Unit- und Oberflächen-Tests, 8.726 DB-Tests), 19 Browser-Tests zum Betreiber-Zugriff grün, `pnpm audit --prod` ohne Fund. Abdeckung nicht gemessen; voller Browser-Lauf nur in der CI
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-27 bestätigt; die Schritte mit zwei Fenstern und das Protokoll des Inhabers liefen in der Vorführ-Umgebung nicht

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Alle fünf Punkte sind gebaut, Einzelheiten im Nachtrag 2026-12-25 zu [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md).

**Reste, bewusst offen:**

- Kommt die Ablehnung des Servers binnen weniger Millisekunden nach dem Schließen der Rückfrage, trägt die Seite „Dieses Fenster gilt nicht mehr“ noch die Adresse `/neu` (bekannte Grenze in `use-sheet-history.ts`). Ein Neuladen zeigt dann, was im Browser gerade läuft.
- Fragt das Fenster einer Person bei der Rückkehr in den Tab zuerst seine Sitzung ab, beginnt es still im Zugriff neu statt „Dieses Fenster gilt nicht mehr“ zu zeigen (nur im Browser des Betreibers).
- Ein Ereignis mit nicht mehr lesbarem Inhalt fehlt im Protokoll des Inhabers und steht nur im Server-Log.
- Der Prototyp `inhaber-protokoll` kennt den Filter „Betreiber“ noch nicht.
- Ungeprüft: Vorleser (NVDA, TalkBack), echtes Tablet.

# AP-290 · Datenbank schützt die Nachweise

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95432 — Risiko: Ein Fehler in einer Migration oder einem Betreiber-Befehl könnte Nachweise still ändern oder leeren
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** 2026-12-27

## Ziel

> Als Inhaber will ich mich darauf verlassen, dass Bestell-Protokoll, Kassendaten und Anruf-Minuten so bleiben, wie sie geschrieben wurden, damit sie als Nachweis taugen, auch wenn beim Umbau der Datenbank ein Fehler passiert.

Bisher war nur die App selbst ausgesperrt. Danach lehnt die Datenbank Ändern, Löschen und Leeren auch bei der Wartungsrolle ab.

**Vorführung** (nur bei Code): Auf einer Wegwerf-Datenbank als Wartungsrolle eine Zeile des Bestell-Protokolls ändern wollen: Die Datenbank lehnt ab, die Zeile steht unverändert da. Anlegen geht weiter.

## Einordnung

- **Berührt:** [FEST] Event-Log unveränderlich (nur strenger abgesichert) · [STACK] ADR 0069, ADR 0066 (je ein Nachtrag, angenommen am 2026-12-26) · [OFFEN] Q10, Q112 (Löschfristen, bleiben offen)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** `apps/web-staff`, `packages/modules/voice`, Kern-Befehle, Preise, Verträge

## Abnahmekriterien

- [x] Bestell-Ereignisse, Bestell-Fassungen samt Positionen, Tagesabschlüsse, Kassendaten, Löschregister, Betreiber-Protokoll und Preisliste lassen sich mit keiner Rolle der Software ändern, löschen oder leeren; Anfügen geht weiter.
- [x] Löschlauf, Rückspielen einer Sicherung, Vorführ-Daten und Tests laufen nachweislich weiter.
- [x] Beginn, Ende und Dauer eines beendeten Anrufs stehen fest; ein fehlender Beginn und eine fehlende Dauer lassen sich einmal nachtragen.
- [x] Bestellungen eines Gastes werden über Kundeneintrag und Rufnummern-Schlüssel mit Index gefunden; vorher und nachher gemessen.
- [x] Tests werden rot, wenn an einer geschützten Tabelle der Schutz fehlt, wenn eine neue Tabelle „nur anfügen“ ohne Schutz dazukommt oder wenn einem Verweis auf eine Tabelle, aus der gelöscht wird, der Index fehlt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-compliance`, `fluvo-testlauf` | Regeln für Event-Log, Mandant, Löschen, Testläufe |
| 2 | `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, dazu was der Prüfplan nennt | Prüfung ohne Vorwissen |

## Schritte

1. Klären, welche Wege die Tabellen heute berechtigt ändern.
2. Tests: feste Liste, Versuche je Rolle, Vollständigkeit, Anruf-Zeiten, Index je Verweis.
3. Eine Migration: zwei Indizes, Schutz je Tabelle, Entzug des Rechts bei Preisliste und Betreiber-Protokoll, Schutz am beendeten Anruf.
4. Messen: Abfragen vorher und nachher, Dauer der Schreibsperre.
5. Rückspiel-Probe und Löschlauf gegen den neuen Stand.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Verbesserungsprogramm, **Sirat hat freigegeben** am 2026-12-26
- [x] 2 · Testen zuerst — 24 Tests rot aus dem richtigen Grund (Änderung ging durch, Index fehlte); dazu einer zur offenen Liste
- [x] 3 · Bauen — gezielte Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `database-reviewer`, `tenant-isolation-guard`, `code-reviewer`, `compliance-guard` (ohne Vorwissen), Blocker am Code: keine offen
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün, Rückspiel-Probe grün, `pnpm audit --prod` ohne Fund
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-27 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- **Erledigt am 2026-12-26, Sirats Ja zu den Rückroll-Ausnahmen:** `pnpm check:migrations` verlangt sie für 10 neue Trigger und einen Entzug von Rechten. Begründung je Zeile in Migration 0076: Die vorige App-Fassung fügt in diese Tabellen nur an und schreibt weiter.
- **Erledigt am 2026-12-26, Sirats Ja zu zwei Nachträgen:** [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) (Schutz auch vor der Wartungsrolle) und [ADR 0066](../decisions/0066-kundeneintrag-und-loeschweg.md) (zwei Indizes, bisher bewusst weggelassen).
- **Zur Kenntnis, nichts entschieden:** Muss später doch etwas aus einem Nachweis weichen, braucht das eine eigene Migration. Betroffen sind Q10 und Q112 (Fristen, Löschen eines Restaurants nach Vertragsende), Q46 (Zonenbezug) und S3 (Freitext im Kassenabschluss); siehe ADR 0069, Nachtrag Punkt 6.

## Ergebnis

**Geschützt** (Migration 0076), Ändern, Löschen und Leeren lehnt die Datenbank jetzt auch bei der Wartungsrolle ab:

| Tabellen | Wie |
|---|---|
| Bestell-Ereignisse, Fassungen samt Positionen und Kombi-Gruppen, Kassierungen, Abschlüsse mit Bestätigung, Tagesabschlüsse, Löschregister | Trigger je Anweisung |
| Betreiber-Protokoll, Betreiber-Preisliste (Verträge seit 0073) | Recht entzogen, weil keine Tabelle darauf verweist |
| Beginn, Ende, Dauer eines beendeten Anrufs | Trigger; nur Fehlendes lässt sich einmal nachtragen |

Positionen, Kombi-Gruppen und Kassendaten standen nicht im Auftrag. Ohne die Positionen wäre die Fassung nicht geschützt; Kassendaten sind laut Regel ebenfalls nur anfügbar. Beim Betreiber-Protokoll wurde statt eines Triggers das Recht entzogen: Ein bestehender Test verbietet Trigger an Betreiber-Tabellen.

**Berechtigte Wege:** Kein Weg im Produktionscode ändert, löscht oder leert eine dieser Tabellen, eine Ausnahme war nicht nötig. Der Löschweg entfernt nur Personendaten und fügt in Ereignisse und Löschregister an. Sechs bestehende Tests änderten gespeicherte Positionen, um kaputte Zeilen zu simulieren; sie hängen jetzt eine kaputte Zeile an. Geprüft wird dasselbe.

**Gemessen** (Wegwerf-Datenbank, 200.000 erfundene Bestellungen, 800.000 Ereignisse):

| Abfrage | vorher | nachher |
|---|---|---|
| Bestellungen eines Gastes zum Löschen finden | 12 ms | 0,1 ms |
| Kundeneintrag löschen | 10 ms | 0,2 ms |
| Einträge zusammenführen | 10 ms | 0,2 ms |
| Offene Liste, 60 offene, eine Nummer an jeder zehnten Bestellung | 14 ms | 576 ms, nach Umstellung der Abfrage 15 ms |
| Auskunft über einen Gast | 42 ms | 55 ms (Abfrage nutzt in dieser Form keinen Index) |

Die Messung deckte eine Nebenwirkung auf: Der Hinweis „womöglich doppelt bestellt“ hätte den neuen Index falsch benutzt. Behoben in `packages/core/src/call-marks.ts`, ein Test hält es fest.

**Ausliefern**

- **Dauer:** rund 0,3 Sekunden bei dieser Menge, zusammen mit dem vorigen Umbau 0075 ebenfalls (0,35). So lange warten neue Bestellungen und laufende KI-Anrufe, Lesen geht weiter.
- **Außerhalb der Öffnungszeit ausliefern.** Bekommt der Umbau eine Sperre nicht binnen 0,5 Sekunden, bricht er ganz ab, ändert nichts und lässt sich wiederholen. Mit 0075 im selben Lauf passiert das eher: Beide brauchen dieselben Tabellen wie eine gerade entstehende Bestellung, aber in anderer Reihenfolge. Auch die Aufräumarbeit der Datenbank kann ihn einmal abbrechen lassen; dann wiederholen. Ein KI-Anruf kann in dieser Zeit einmal „belegt“ melden.
- **Rückweg:** Die vorige App-Fassung läuft mit der neuen Datenbank weiter; nichts zurückzubauen. Nur die offene Liste kann dann langsamer laden, wenn eine Nummer an sehr vielen Bestellungen steht.

**Reste**

- Der Kopf einer Bestellung (Summe, Geschäftstag) bleibt für die Wartungsrolle änderbar; der Stand jeder Fassung ist geschützt.
- Schutz vor Versehen, nicht vor Absicht: Die Wartungsrolle kann einen Trigger ausdrücklich abschalten oder sich ein Recht zurückgeben.
- Ganze Anruf-Zeilen kann die Wartungsrolle weiter löschen oder leeren; ihre Aufbewahrung ist offen (Q10).

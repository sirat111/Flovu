# AP-086 · Nachdruck aus „Heute“: Bon einer Bestellung erneut ausdrucken

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-04 · **Zuletzt geändert:** 2026-11-04
- **Herkunft:** Auftrag Sirat (2026-11-04)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060)
- **Phase:** —
- **Rang:** 2.95 — Nutzen: Ein verlorener oder unleserlicher Bon lässt sich ersetzen; hängt am Druck-Modul, das noch fehlt
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich auf der Seite „Heute“ eine Bestellung erneut ausdrucken können, damit ein verlorener oder unleserlicher Bon sofort ersetzt ist.

Auf „Heute“ bekommt eine Bestellung einen sichtbaren Knopf zum Ausdrucken, nicht in der Übersicht (Sirat, 2026-11-04). Der Nachdruck ist in [FA-06](../konzept/anwendungsfaelle/FA-06-bon-druck.md) schon vorgesehen (Ablauf 4d): eine ausdrückliche, protokollierte Aktion des Personals, je Exemplar. Das Blatt auf „Heute“ ist bisher reines Lesen; der Knopf ist dort die erste Aktion und ändert nichts an der Bestellung.

**Vorführung:** Auf „Heute“ eine Bestellung wählen, „Drucken“ tippen, der Bon kommt aus dem echten Drucker; der Verlauf nennt den Nachdruck.

## Einordnung

- **Berührt:** [STACK] [ADR 0039](../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md) (Star CloudPRNT, Druck am Android-Gerät verworfen), [ADR 0008](../decisions/0008-fahrer-teil-spaeter-zwei-bons.md) (zwei Exemplare bei Lieferung) · Regel 7 (Nachdruck als Ereignis), Regel 8 (Bon-Auftrag ohne Personendaten) · FA-06 4d, Datenwörterbuch `print_jobs` (`bon_type = reprint`) · [OFFEN] Q8
- **Business Brain:** —
- **Voraussetzung:** Das Druck-Modul (`packages/modules/printing`) gibt es noch nicht und hat noch kein eigenes Arbeitspaket; AP-002 ist nur der Gerätetest und wartet auf den Drucker.
- **Nicht Teil dieses Pakets:** Erstdruck und Notdruck (Druck-Modul), „Fahrer-Bon neu drucken?“ nach einer Adressänderung (FA-11), Knopf in der Übersicht

## Abnahmekriterien

- [ ] „Heute“ zeigt je Bestellung einen sichtbaren Knopf zum Ausdrucken, in Zeile oder Blatt nach Prototyp; bedienbar mit Tastatur und Vorleser
- [ ] Der Nachdruck legt genau einen Druckauftrag `reprint` an und schreibt ein Ereignis mit Akteur und Zeit, ohne Personendaten
- [ ] Lieferung: Es lässt sich wählen, welches Exemplar; nicht automatisch beide (FA-06-T9)
- [ ] Doppeltipp erzeugt keinen zweiten Auftrag; Ausfall oder Drucker-Störung nennt den Grund
- [ ] Zwei-Tenant-Test; `pnpm check` und e2e grün; am echten Star TSP143IV geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-printing`, `planner` | Einordnung nach dem Druck-Modul |
| 2 | Prototyp `annahme-heute` | Sirat sieht den Knopf vor dem Bau |
| 3 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

1. Sirat entscheidet den Weg (siehe unten).
2. Knopf im Prototyp zeigen.
3. Bau nach dem Druck-Modul.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

**Stand 2026-11-04, Sirat:** Es soll die Option zum Ausdrucken geben. Der Star TSP143IV ist bestellt und noch nicht da. Kein Browser-Druck als Zwischenlösung ausdrücklich beauftragt; es bleibt beim echten Bon nach ADR 0039.

**Noch zu entscheiden nach dem Prototyp:** Ob der Knopf in der App schon vor dem Druck-Modul erscheint (gesperrt, mit Grund) oder erst mit ihm. Empfehlung Jarvis: erst mit dem Druck-Modul, ein Knopf ohne Wirkung täuscht im Betrieb.

**Offen:** Das Druck-Modul braucht ein eigenes Arbeitspaket.

## Ergebnis

—

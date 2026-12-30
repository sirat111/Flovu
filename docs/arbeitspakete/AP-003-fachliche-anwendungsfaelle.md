# AP-003 · Konzept K1: Fachliche Anwendungsfälle für den Piloten

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-09-18 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** K1
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 6 — Notwendigkeit: restliche K1-Durchstich-Fälle, sobald eine Scheibe sie braucht
- **Epic:** —
- **In Arbeit seit:** 2026-10-06 · **Fertig am:** 2026-10-06

> **Abgeschlossen am 2026-10-06 (ADR 0014/0018):** Alle Durchstich-Fälle für AP-017…AP-023 sind nach Kreuzverhör abgenommen — FA-01 (Runde 51), FA-05 (58), FA-12 (59), FA-17 (60), FA-18 (61), FA-15 (62), FA-16 (63), FA-11 (64). Die übrigen Fälle (u. a. FA-02, 03, 04, 06, 13, 14, 19–24) bleiben „mit Sirat durchgegangen" und werden fallweise abgenommen, wenn eine Scheibe sie braucht — dafür entsteht dann ein eigenes AP.

## Ziel

Die fachlichen Anwendungsfälle (FA-xx) für den Piloten-Durchstich liegen im Advansure-Format vor — mit Ausnahmeabläufen, „Darf nicht“ und Testszenarien. Sie sind die Grundlage für alle weiteren Artefakte.

## Einordnung

- **Berührt:** [FEST] Entlastungs-MVP, ein Eingang `createOrder`, Overflow-Modus, BYOD · [OFFEN] Q1, Q3, Q4
- **Business Brain:** `Entlastungs-MVP` (A11b), `Overflow-Modus`, `Fahrer-Bargeldabrechnung` (A2), Pilot-Seite — Status im Assumptions Log vor Beginn nachlesen
- **Nicht Teil dieses Pakets:** Küchendisplay, Website, Abrechnung der fluvo-Kunden, technische Anwendungsfälle

## Abnahmekriterien

- [x] Schnitt und Liste der Anwendungsfälle von Sirat bestätigt (FA-01 … FA-17, FA-20 … FA-22 in `docs/konzept/README.md`; bestätigt 2026-09-18)
- [x] Jeder Anwendungsfall hat Ziel, Akteur, Auslöser, Vor-/Nachbedingungen, Normalablauf, Ausnahmeabläufe, „Darf nicht“ — an allen 23 Dateien geprüft
- [ ] Je Anwendungsfall eine Testszenario-Tabelle mit Normalfall, jeder Ausnahme und einem Grenzfall — nicht belegt: FA-01 fehlen Szenarien zu 3c, 10a und 10b, FA-24 der Grenzfall; die übrigen sind nur nach Überschriften verglichen; kann `requirements-engineer` liefern
- [ ] Ist-Ablauf (heute mit Zetteln) je Fall einmal von Sirat erzählt und festgehalten — fehlt in FA-02, FA-04, FA-15, FA-16, FA-18 und FA-19; braucht Sirat
- [ ] Alle Regeln tragen Stufe und Quelle; Unbekanntes steht als Frage, nicht als Annahme — geprüft: Stufe und Quelle in allen 23 Regeltabellen; FA-20 führt die Reihenfolge des Onboardings als entschieden, obwohl die Bestätigung aussteht; braucht Sirat
- [ ] Einmal ins Kreuzverhör genommen, danach von Sirat abgenommen — abgenommen sind acht (FA-01, 05, 11, 12, 15, 16, 17, 18); die übrigen 15 folgen fallweise mit Sirat (ADR 0014)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | jarvis | Gespräch mit Sirat führen (`/konzept K1`) |
| 2 | konzept-anwendungsfall (Skill) | Format, Fragenfolge, Checkliste |
| 3 | requirements-engineer | Entwürfe schreiben, gegen Briefing und Business Brain prüfen |
| 4 | grilling (Skill) | Kreuzverhör vor der Abnahme |

## Schritte

1. `/konzept K1` — nachlesen, was Briefing und Business Brain schon sagen.
2. Im Gespräch mit Sirat klären, was nur er weiß.
3. Entwurf, Gegenprüfung gegen Nachbar-Artefakte, Kreuzverhör, Abnahme.

## Braucht von Sirat

Zeit für das Gespräch (je Anwendungsfall ca. 15–20 Minuten) · Wissen über den heutigen Ablauf beim Piloten — ggf. ein Termin vor Ort

## Ergebnis

Die fachlichen Anwendungsfälle (FA-01 … FA-24; FA-07 entfällt im Piloten-Schnitt) liegen im Advansure-Format in `docs/konzept/anwendungsfaelle/` vor; die Landkarte mit Status je Fall steht in `docs/konzept/README.md`, maßgeblich sind die einzelnen FA-Dateien. Aus den Durchsichten mit Sirat gingen **ADR 0006–0012** hervor (u. a. Piloten-Schnitt K1, Storno und Kundenstamm, Fahrer-Teil später, Storno ohne Bon / Annahmestopp, Bon nach Quittierung, Wechselgeld außerhalb des Systems) sowie die neuen Fälle **FA-19** (Schicht beginnen) und **FA-24** (bekannte Lieferorte). Die Durchstich-Fälle für AP-017…AP-023 sind abgenommen (siehe Box oben); die übrigen Fälle bleiben „mit Sirat durchgegangen" und werden fallweise abgenommen, wenn eine Scheibe sie braucht — dafür entsteht dann ein eigenes AP. Die Entstehungsgeschichte (Runden, Kreuzverhöre, Lesarten) bewahren die Mitschrift `docs/archiv/_gespraechsnotizen-K1.md` und Git.

**Für K3 vorgemerkt (berührt [FEST 2], Sirat entscheidet nach Vorschlag `architect`):** Weg ohne „Unterwegs" für Abholung/Tresen · „In Küche"/„Fertig" werden im Piloten nicht von Hand gesetzt · Scan lösen vs. nur Vorwärts-Übergänge · Ende „nicht zustellbar" / „nie abgeholt" · Storno-Pfad · Lebenszyklus des Restaurants (in Einrichtung → startklar ↔ gesperrt).

**Für K9 vorgemerkt:** Betreiber sieht nur Gesundheitswerte, keine Bestellungen — wie das ohne Umgehung der Mandantentrennung geht, prüft `tenant-isolation-guard`.

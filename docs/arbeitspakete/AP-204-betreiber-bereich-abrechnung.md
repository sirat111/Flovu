# AP-204 · Betreiber-Bereich: Abrechnung und Marge je Kunde (Konzept)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** —
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 5.5 — Notwendigkeit: ohne Rechenregeln und Messvorgabe lässt sich weder abrechnen noch die Marge sehen
- **Epic:** —
- **In Arbeit seit:** 2026-12-01 · **Fertig am:** 2026-12-30

## Ziel

> Als Betreiber will ich je Kunde und Monat sehen, was ich in Rechnung stelle und was mich der Kunde kostet, damit ich korrekt abrechne und Verlust-Kunden früh erkenne.

Dieses Paket legt nur fest: Rechenregeln, Daten, Messvorgabe für Voice und WhatsApp, Aufbau der Oberfläche, Zugang. Gebaut wird in einem eigenen Paket direkt nach dem Voice-Modul.

## Einordnung

- **Berührt:** [FEST] Briefing §2 Nr. 21 (Minutenkontingent, Q108), Regel 6 (Lesen über alle Restaurants), Regel 8 · [STACK] Stripe Billing mit Meters (Briefing §4) · [ENTSCHIEDEN] FA-22 (Betreiber sieht keine Bestellnummern, Q109), FA-21 (Minutenpaket) · [OFFEN] Q9, Q10, Q108–Q114
- **Business Brain:** A31 `[Entschieden]` (Provision statt Minutenpauschale), Akzeptanz beim Wirt `[Unvalidated]`; Seite `Preismodell fluvo`; Vault-Fragen Q17, Q26
- **Nicht Teil dieses Pakets:** Bau des Betreiber-Bereichs; echte Rechnungen; Betriebsüberwachung (FA-22); Anzeige der Provision im Inhaber-Bereich; Änderung des Briefings

## Abnahmekriterien

- [x] Kreuzverhör mit Sirat geführt, 15 Entscheidungen festgehalten ([Konzept](../konzept/betreiber-bereich.md))
- [x] Messvorgabe für Voice und WhatsApp steht im Konzept
- [x] ADR-Entwurf [0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) von `architect` liegt vor, von Jarvis gelesen
- [x] `compliance-guard` hat Konzept und ADR gegengelesen (2026-12-08: vier Blocker, alle eingearbeitet)
- [x] Sirat hat den Betreiber-Tabellen ohne Restaurant-Zuordnung zugestimmt (2026-12-08)
- [x] Sirat hat den Warenwert der anderen Kanäle entschieden (2026-12-08, nur Anzahl)
- [x] Sirat hat Q108 entschieden (2026-12-01, Briefing nachgezogen)
- [x] Sirat hat Q109 entschieden (2026-12-01, Weg a, Nachtrag in FA-22)
- [x] Sirat hat dem Lesezugang über alle Restaurants zugestimmt (2026-12-01, ADR 0069 Punkt 2)
- [x] Sirat hat die Ablage der Kostensätze entschieden (2026-12-08, Datei auf dem Server, außerhalb des Repos)
- [x] Sirat hat Q110 entschieden (2026-12-08, Warenwert bei Anlage)
- [x] Sirat hat Konzept und ADR abgenommen (2026-12-08)
- [x] Messvorgabe ist in die Planung des Voice-Moduls übernommen (Skill `fluvo-voice`) — [AP-210](AP-210-voice-angebot-anlegen.md) V4.4, [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) Nachtrag 2026-12-10; umgesetzt für Voice; was noch nicht gemessen wird, steht unter „Ergebnis“

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `grilling` | Kreuzverhör mit Sirat |
| 2 | `architect` | ADR-Entwurf: Lesezugriff neben der Mandantentrennung, Wechsel auf Provision |
| 3 | `compliance-guard` | Gegenlesen: Betreiber-Sicht auf Bestelldaten, Aufbewahrung |
| 4 | `doc-updater` | Nach Sirats Entscheidung: FA-21, Skill `fluvo-voice`, auf Ansage das Briefing |

## Schritte

1. Kreuzverhör (erledigt 2026-12-01).
2. Konzept und ADR-Entwurf schreiben.
3. Sirat entscheidet Q108 und Q109.
4. Gegenlesen durch `compliance-guard`, dann Abnahme.
5. Messvorgabe in das Voice-Paket übernehmen; Bau-Paket für den Betreiber-Bereich anlegen.

## Braucht von Sirat

- Kostensätze aus den Anbieter-Abrechnungen, Q111 — angefragt 2026-12-01
- Q112, Q113, Q114 an Steuerberaterin und Anwalt weiterleiten

## Ergebnis

Konzept und ADR 0069 sind abgenommen (2026-12-08). Der Bau läuft im Epic [AP-205](AP-205-betreiber-bereich-bau.md).

**Aus der Messvorgabe für Voice fehlt noch** (ADR 0069, Nachtrag 2026-12-10): die Kosten des Anbieters je Anruf und das Merkmal „technisch abgebrochen“. Beide brauchen ein eigenes Paket, bevor die Marge je Kunde stimmt. Für WhatsApp gilt die Vorgabe, sobald das Modul gebaut wird. Offen bleiben auch Q111 bis Q114.

Auftrag für den Business Brain (führt Sirat dort aus):

Ergänzung vom 2026-12-08: Es zählt der Warenwert bei Anlage, nach Angebots-Rabatten; spätere Änderungen und Teil-Storno ändern die Provision nicht.

> Trage in `Preismodell fluvo` und `meta/open-questions.md` (Q26) ein, Angabe Sirat vom 2026-12-01: (1) Die Provision entsteht mit der Anlage der Bestellung durch die KI; ein späteres Storno ändert sie nicht. (2) Übergibt die KI an einen Menschen, fällt keine Provision an. (3) Barzahlung ist provisionspflichtig, es zählt der Kanal. (4) Testbestellungen zählen nicht. (5) Der Wirt bekommt je Monat ein Abrechnungsblatt; die Rechnung entsteht außerhalb des Systems. (6) Die Marge je Kunde rechnet Voice- und WhatsApp-Kosten plus feste Kosten je Kunde, ohne Umlage der Gemeinkosten. Weiter offen: Warenwert bei Teil-Storno, Vertragstext zur Provision bei Storno (Anwalt), echte Kosten je Minute (Q17).

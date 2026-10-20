# AP-043 · Prototyp: Annahme · Übergeben und nie abgeholt

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-10-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (Prototyp)
- **Phase:** —
- **Rang:** 4.23 — Notwendigkeit: fünfte Seite der Annahme; ohne sie endet keine Abholung sauber und Schwund wird nicht sichtbar
- **Epic:** AP-038
- **In Arbeit seit:** 2026-10-19 · **Fertig am:** 2026-10-19

## Ziel

> Als Annahme will ich eine Bestellung mit einem Tipp als übergeben, abgeholt oder geliefert abschließen und eine, die nie abgeholt oder nicht zugestellt wurde, mit Grund beenden, damit am Tagesende nichts lautlos offen bleibt.

Ohne Geld (ADR 0033): fluvo kassiert nicht, die Übergabe ist ein reiner Statuswechsel. „Nie abgeholt“ / „Nicht zugestellt“ endet als `ended_unpaid` mit Pflichtgrund, getrennt vom Storno.

## Einordnung

- **Berührt:** FA-15 (Nachtrag ADR 0033), K3 (`received → handed_over | delivered | ended_unpaid`, Grundliste `ended_unpaid`, K3-T3/T4/T7), FA-16 (Tagesabschluss zeigt `ended_unpaid` je Mitarbeiter) · Schemas `advance-order.ts`, `order-end-reason.ts` · Route `POST /orders/:id/advance`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Tagesabschluss (Scheibe 8), Nachtragen nach Internetausfall (Scheibe 7), Produktionscode

## Abnahmekriterien

- [x] Übergabe: Abgeholt / Übergeben / Geliefert mit einem Tipp; im Detailblatt steht bei Abholung und Mitnehmen „fluvo kassiert nicht“ mit der Summe
- [x] Fehltipp: 5 Sekunden „Rückgängig“ (Sirat 2026-10-19)
- [x] Nie abgeholt (Abholung, Mitnehmen) und Nicht zugestellt (Lieferung): Seitenblatt mit Pflichtgrund aus der festen Liste, Freitext nur bei „Sonstiges“, Hinweis „kein Storno“
- [x] Danach unter „Erledigt“ mit dem Grund als Wort
- [x] Nur Felder und Zustände, die es im Backend gibt; Lücken markiert
- [x] Prüfungen wie in AP-038 (Kontrast, Überlauf, Tippziele bei 1280/800/390/360, hell und dunkel; `a11y-architect`)
- [x] Sirat hat die Seite gesehen und bestätigt (2026-10-19)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Seite aus Bausteinen entwerfen |
| 2 | `a11y-architect` | Barrierefreiheit |
| 3 | Sirat | Durchsicht und Bestätigung |

## Braucht von Sirat

- Durchsicht (2026-10-19).

## Ergebnis

Abgenommen von Sirat am 2026-10-19 („Passt beides.“).

- **Bausteine übernommen (Sirat 2026-10-19):** „Meldung mit Rückgängig“ (`toast--undo`, Toast-README und Vorschau) und die zweite Ansicht „Heute“ in der Navigationsleiste (NavBar-README und Vorschau) — im Repo `design-system/bausteine.css` und im Artifact „fluvo Fokus“ Version 8, Referenz-Screen auf den Stand der Übersicht gebracht; Repo ↔ Artifact maschinell gleich, `kontrast.mjs` grün.

- **Übergabe** bleibt ein Tipp in Zeile, Jetzt-Leiste oder Detailblatt („Abgeholt“, „Übergeben“, „Geliefert“; `advanceOrder` → `handed_over`/`delivered`). Neu im Detailblatt bei Abholung und Mitnehmen: „fluvo kassiert nicht: 15,00 € an der Kasse des Restaurants“ (die Annahme nennt dem Kunden die Summe).
- **Nie abgeholt / Nicht zugestellt** als Nebenhandlung im Detailblatt, jetzt für jede Bestellart (Abholung und Mitnehmen „Nie abgeholt“, Lieferung „Nicht zugestellt“ für zurückgekommene Lieferungen, K3-T7). Seitenblatt wie beim Stornieren: Hinweis „Kein Storno … zählt im Tagesabschluss getrennt“, Grund Pflicht aus der festen Liste (`EndedUnpaidReasonSchema`), je Art gefiltert (Tresen: Nicht abgeholt · Kunde verweigert Annahme oder Zahlung · Sonstiges; Lieferung: Nicht zustellbar · Kunde verweigert … · Sonstiges), Freitext nur bei „Sonstiges“, Haupthandlung „Als nie abgeholt beenden“ / „Als nicht zugestellt beenden“. Danach unter „Erledigt“ mit dem Grund als Wort („0417 · Nicht abgeholt · 15,00 €“).
- **Vorführ-Zustände** in der Explorations-Leiste der Übersicht: Stornieren, Nie abgeholt, Nicht zugestellt (Blatt offen).
- **Geprüft:** maschinell 2 Themen × 4 Breiten × 4 Zustände (32 Ansichten, 456 Texte im Blatt): Grund-Knöpfe sprengten das Blatt auf dem Handy (auch beim Stornieren, in AP-042 nicht erkannt, weil nur die Seite gemessen wurde) — behoben, sie brechen jetzt um; sonst Tippziele ≥ 44 px, Schrift ≥ 15 px, Kontrast ≥ 4,5:1, Haupthandlung immer sichtbar.
- **Schutz vor Fehltipp — Entscheidung Sirat 2026-10-19: „Kurz rückgängig“.** Ein Tipp auf „Abgeholt/Übergeben/Geliefert“ schließt ab; 5 Sekunden lang steht „Rückgängig“ in der Meldung, erst danach geht `advanceOrder` an den Server (die Zustandsmaschine bleibt nur vorwärts, kein Backend-Umbau; die Verzögerung liegt in der App). Fokus springt auf „Rückgängig“, danach zurück in die Übersicht; der Vorleser sagt „… Rückgängig ist 5 Sekunden lang möglich.“ Baustein-Kandidat „Meldung mit Rückgängig“ (`toast--undo`, in `annahme-uebersicht/screen.css`), geht nach Sirats Ja ins Design-System. Folge für den Code: Befehl erst nach Ablauf senden; offline greift ohnehin ADR 0013 (Papier).
- **`a11y-architect`:** kein Blocker; behoben: Rückkehr-Fokus nach „Zurück“/Escape landete beim neuen Blatt auf „Stornieren“ statt auf „Nie abgeholt“; Summe-Hinweis jetzt per `aria-describedby` an „Abgeholt/Übergeben“; „Sonstiges“ steht unter „Erledigt“ als „Beendet (Sonstiges)“. Die Meldung mit Rückgängig maschinell geprüft: 1280/390/360 hell und dunkel, über der Navigationsleiste, Knopf 44 px, Text 14:1 bzw. 15:1.

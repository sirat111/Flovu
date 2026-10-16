# Kritik der Annahme-Bausteine (AP-031 Stufe 1)

Stand 2026-10-15 · Gegenstand: `ItemPicker`, `QuantityStepper`, `CartLine`, `OrderTotals`, `AddressField`, `SearchField`, `ActionBar` (Arbeitskopie des Design-System-Artefakts) · Verfahren: `/design` Prüfschritt, drei unabhängige Prüfungen, zusammengeführt von Jarvis.

- **A (Design-Urteil, ohne § 7b):** Nielsen 26/40. „Im Detail fachlich, im Ablauf eine Shop-Vorlage." Stärken: Server rechnet überall, Hinweise statt Sperren, Zonenergebnis als Zustand, Entfernen getrennt von Menge.
- **B (mechanisch gegen § 5/6/7/7b):** 25 Verstöße (2 × P1, 11 × P2, 12 × P3), 8 bewusste Ausnahmen, 9 Lücken.
- **a11y-architect:** 1 Blocker, 4 wichtig, 5 Hinweise; alle neuen Farbpaare bestanden.

## Übereinstimmend gefunden (B + a11y)

- **Blocker:** gewählte Lieferzeit in `AddressField` unsichtbar (Selektor `aria-pressed`, Markup `aria-checked`).
- „Preis fehlt"-Extra entgegen README wählbar; Pflichtfelder ohne `required`; Hilfetext nicht verknüpft.

## Nur B

„ca." auf dem Hauptknopf ≈ 1:1 (P1); Stepper-Nachbau ohne Fokusstil; fehlender Haken an gewählter Größe; Kante ohne Status am Band „entfernt"; Hinweis in Bernstein statt Info; doppeltes „×" im Suchfeld; freie Werte. → handwerklich, an `ui-designer`.

## Nur A — fachlich, Entscheidung Sirat

1. **Stammkunde in der Handannahme (P0 laut A).** Die Rufnummer kommt zuerst, löst aber nichts aus; eine bekannte Adresse kostet wieder 35–45 Anschläge. FA-02 beschreibt die Erkennung bisher nur für die KI und hängt an der Rufnummernübermittlung (AP-001, zurückgestellt) und an Q10 (Löschfristen/Anwalt).
2. **Suche nach Speisekarten-Nummer (P1).** Kunden bestellen „die 23, groß". Der Kern kennt **keine Artikelnummer** (`packages/schemas/src/menu.ts`).
3. **„Ohne Zutat" / Notiz je Position (P1).** Der Kern kennt nur Extras (`option_ids`) und **eine Notiz je Bestellung** (`note`, max. 500). Die Vorschau „ohne Zwiebel" war erfunden und wird entfernt.
4. **Standardgröße** — nicht im Kern; Lösung ohne Fachfrage: Fehler erst nach Tipp auf „Größe wählen", keine Vorbelegung.

Einhändig gezählt (A): „1 große Pizza, 2 Extras, Lieferung, bekannte Adresse" ≈ 9–10 Tipps + 50–60 Anschläge heute; mit Stammkunden-Abruf ≈ 9 Tipps + Rufnummer.

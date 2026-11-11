# 0055 · Pflicht-Auswahl am Gericht (AP-114)

- **Status:** angenommen
- **Stufe:** [STACK] — ergänzt FA-12 (Speisekarte) und FA-01 (Bestellung). Respektiert [FEST] Regel 3 (`createOrder` bleibt der eine Eingang), Regel 5 (Preise sind deterministischer Code), Regel 6 (neue Tabellen mit `tenant_id`, RLS mit FORCE) und Regel 9 (eine Speisekarte). Kein neues bewegliches Teil.
- **Datum:** 2026-11-10
- **Entschieden von:** Sirat am 2026-11-10 (Vorführung Inhaberbereich; Plan des `architect`)

## Anlass

Eine Pasta mit drei Nudelsorten heißt heute drei Gerichte. Die Karte wird lang, und die Annahme kann die Sorte nicht erzwingen.

## Entscheidung

1. **Wahlgruppe am Gericht:** Tabellen `menu_item_choice_groups` (z. B. „Nudelsorte“) und `menu_item_choices` (Spaghetti, Rigatoni, Tagliatelle). Mehrere Gruppen je Gericht (höchstens 5), je Gruppe höchstens 20 Optionen. Namen eindeutig je Gericht bzw. je Gruppe unter den aktiven.
2. **Genau eine Wahl je aktiver Gruppe ist Pflicht.** `createOrder`, Vorschau und Ändern lehnen ab: fehlt sie `choice_missing`, zwei aus derselben Gruppe `choice_conflict`, unbekannt, fremd, entfernt oder von einem anderen Gericht `not_found` — je mit `item_index`.
3. **Aufpreis pauschal je Option** (0 erlaubt), nicht je Größe.
4. **Die Wahl ist kein Extra:** Der „Ohne“-Ausgleich gleicht nur Extras aus, nie den Aufpreis der Wahl (ADR 0049 bleibt).
5. **Einfrieren:** Die Position trägt `choices_snapshot` (`{group, name, surcharge_cents}`); `line_total = (Einzelpreis + Σ Wahl + Σ Extras − Ausgleich) × Menge`. Bon und Bestellung zeigen nur den Namen der Wahl („Rigatoni“) hinter Gericht und Größe, ohne „+“.
6. **Entfernen heißt archivieren.** Die letzte Option einer aktiven Gruppe bleibt (`last_choice`, mit der Pflege in AP-114b). Ein Gericht mit einer Gruppe ohne aktive Option bietet die Karte nicht an (wie ein Gericht ohne Preis).
7. **Ändern einer Bestellung** löst die Wahl über Gruppen- und Optionsnamen auf. Fehlt sie inzwischen, bleibt die Position mit offener Wahl stehen, statt verworfen zu werden.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Wahlgruppe am Gericht (gewählt)** | eine Pasta statt drei; Wahl erzwingbar | zwei neue Tabellen, Pflege je Gericht |
| Ein Gericht je Sorte | kein neues Modell | lange Karte, keine Pflicht |
| Wahl als Extra mit Pflicht-Kennzeichen | eine Tabelle | Aufpreis je Größe und „Ohne“-Ausgleich passen nicht zur Wahl |

## Folgen

- Neue Ablehnungen `choice_missing`, `choice_conflict` im Ergebnis von `createOrder` und der Vorschau.
- Die KI muss später nach der Wahl fragen (eigenes Paket).
- **Nachzuziehen (nicht hier):** FA-12, Datenwörterbuch, ER-Modell.

## Wann neu bewerten

- Wenn viele Gerichte dieselbe Wahl brauchen (dann Vorlage je Kategorie) oder ein Aufpreis je Größe gebraucht wird.

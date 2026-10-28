# 0044 · Abgleich mit dem Prototyp ist fester Teil jeder Prüfrunde für Oberflächen

- **Status:** vorgeschlagen
- **Datum:** 2026-10-28
- **Stufe:** [STACK] — ergänzt ADR [0004](0004-arbeitszyklus.md) (Arbeitszyklus, Phase 4) und [0032](0032-design-system-fokus.md) (Design-System „Fokus“). **Keine [FEST]-Entscheidung wird neu verhandelt.** Entscheidung liegt bei Sirat.
- **Entschieden von:** — (Vorschlag Jarvis nach AP-070 Teil B, 2026-10-28)

## Anlass

Bei der Vorführung von AP-070 Teil B fiel Sirat auf, dass die Kundenangaben im Zettel gebaut waren statt wie im Prototyp in einem eigenen Schritt „Kunde“. Die Prüfrunde davor enthielt keinen ausdrücklichen Abgleich mit dem Prototyp. Weitere Abweichungen (Texte, Reihenfolge, Felder je Bestellart) fanden sich erst bei einem nachgezogenen Abgleich.

## Entscheidung

1. Jede Prüfrunde für Oberflächen enthält einen **Abgleich mit dem Prototyp** (Epic AP-038).
2. Der Prototyp ist **verbindlich für Aufbau, Reihenfolge und Texte**.
3. Ausnahmen sind erlaubt, werden aber im AP vermerkt — insbesondere: **Beträge nur vom Server** (Regel 5) und **Vorgaben der Barrierefreiheit gehen vor** (z. B. „(freiwillig)“ statt „· freiwillig“, größere Tippziele).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Abgleich als fester Prüfschritt (vorgeschlagen)** | Abweichungen fallen vor der Vorführung auf | jede Prüfrunde wird länger |
| Abgleich nur bei der Vorführung durch Sirat | kein Mehraufwand im Ablauf | Abweichungen kommen spät, Nacharbeit nach der Prüfung |
| Prototyp nur als Anregung | Freiheit im Bau | Aufbau und Texte driften auseinander; was Sirat abgenommen hat, gilt nicht mehr |

## Folgen

- In AP-070 ab Teil B gelebt; die bewussten Abweichungen stehen dort unter „Entscheidungen“.
- Nach Annahme durch Sirat: `.claude/agents/jarvis.md` (Prüfphase) und ggf. die Prüfer-Agenten für Oberflächen ergänzen — nicht vorher.

## Wann neu bewerten

- Wenn der Prototyp für eine Oberfläche fehlt oder veraltet ist.
- Wenn die Oberflächen nach dem Piloten von Rückmeldungen statt vom Prototyp getrieben werden.

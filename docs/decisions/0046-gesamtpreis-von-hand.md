# 0046 · Gesamtpreis einer Bestellung von Hand: wer, wie weit, Mindestbestellwert gegen die berechnete Summe (Q62, AP-077)

- **Status:** angenommen (Produktregeln); technische Umsetzung in [ADR 0048](0048-preis-ausnahme-merkmal-im-anlege-ereignis.md) und AP-077. Liefergebühr: **im gesetzten Preis enthalten** (Sirat 2026-11-02)
- **Datum:** 2026-10-30
- **Stufe:** [STACK] — Produktregel innerhalb von [FEST] Regel 5 (Beträge rechnet der Server), Regel 7 (Event-Log nur anfügen) und [FEST 11] (die KI sagt nichts zu, was Geld kostet). **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat, 2026-10-30 (am Gerät, beantwortet den Punkt „Gesamtpreis von Hand“ aus [Q62](../open-questions.md#q62--handannahme-prototyp-ap-039-offene-produktregeln-vor-dem-code-ap))

## Anlass

Der Handannahme-Prototyp (AP-039) sah vor, dass die Annahme die Gesamtsumme einer Bestellung von Hand ändern kann (Kulanz, Stammkunde, Korrektur am Telefon). Rechte, Obergrenze und Gründe waren offen (Q62). Sirat hat sie beim Ausprobieren der Handannahme am 2026-10-30 entschieden; daraus entsteht [AP-077](../arbeitspakete/AP-077-gesamtpreis-von-hand.md).

## Entscheidung

1. **Wer:** jede angemeldete Annahme-Kraft und der Inhaber. Die KI (Voice) und die Website dürfen keinen Gesamtpreis setzen ([FEST 11]).
2. **Wie weit:** **keine Obergrenze**, **billiger und teurer** erlaubt.
3. **Grund:** **nicht nötig** (ein Grund-Feld höchstens freiwillig).
4. **Mindestbestellwert gilt gegen die bestellte (berechnete) Summe**, nicht gegen die gesetzte. Eine von Hand gesetzte Summe ändert das Mindestwert-Urteil nicht.
5. **Unverändert:** Der Server rechnet und speichert berechnete **und** gesetzte Summe; das Tablet schickt den gewünschten Gesamtpreis nur als ausdrückliche Ausnahme mit. Das Event-Log hält Person, Zeit, berechnete und gesetzte Summe fest (GoBD, nur anfügen).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Jede Annahme, ohne Grenze und Grund (gewählt)** | am Telefon schnell, keine Rückfrage beim Inhaber | Missbrauch nur im Protokoll erkennbar |
| Nur Inhaber | geringes Missbrauchsrisiko | Inhaber ist in der Stoßzeit selten am Tablet |
| Obergrenze (Betrag oder Prozent) | begrenzt Fehler und Missbrauch | Grenze willkürlich; Sirat will freie Hand |
| Pflicht-Grund aus einer Liste | Auswertung nach Grund | zusätzlicher Tipp unter Zeitdruck |
| Mindestwert gegen die gesetzte Summe | „was der Kunde zahlt“ zählt | Mindestwert ließe sich durch Senken umgehen bzw. durch Erhöhen erfüllen; Sirat: gegen die bestellte Summe |

## Folgen

- Kern: `createOrder` bekommt eine optionale Preis-Ausnahme, nur für Akteure vom Typ Person (Muster wie die Mindestwert-Ausnahme aus AP-070 D1b, ADR [0040](0040-quoteorder-eine-rechnung.md) Nachtrag); der Voice-Adapter darf das Feld nicht im Function-Call-Schema haben.
- ~~Offen in AP-077: ob die Liefergebühr im gesetzten Gesamtpreis enthalten ist oder oben drauf kommt.~~ **Entschieden 2026-11-02 (Sirat):** Die Liefergebühr ist **im gesetzten Gesamtpreis enthalten** — der gesetzte Betrag ist das, was der Kunde zahlt.
- **Umsetzung (Nachtrag 2026-11-02):** Technik in [ADR 0048](0048-preis-ausnahme-merkmal-im-anlege-ereignis.md) (`total_cents` = zahlbar, `manual_total_cents`, Merkmal in `order.created`, Berechtigung über den Akteur). Gebaut in [AP-077](../arbeitspakete/AP-077-gesamtpreis-von-hand.md): A1 Kern (PR #55), A2 Lesewege (PR #56), B1 Tablet (am Pilot-Tablet vorgeführt 2026-11-02); B2 offen. Sirats Detailentscheidungen F1–F8 (2026-11-02) stehen in ADR 0048. Zu Punkt 3: es gibt **auch kein** freiwilliges Grund-Feld (F8 — Freitext dürfte nie ins Ereignis). Steuerliche Folgefrage: [Q82](../open-questions.md).
- Vormerken: Auswertung „Preisänderungen je Person“ für den Inhaber (einzige Erkennung von Missbrauch).
- Rechtlich: Die Person einer Preisänderung im 10-Jahres-Trail ist ein Beschäftigtendatum → bei Q10 vermerkt. Steuerlich: Beleg mit geänderter Summe → mit Q2/Q3 an die Steuerberaterin, sobald Bons und TSE anstehen.

## Wann neu bewerten

- Wenn das Protokoll Missbrauch oder auffällig viele Preisänderungen zeigt (dann Obergrenze, Rolle oder Pflicht-Grund).
- Wenn weitere Rollen (Küche, Fahrer) kommen: das Recht an die Rollen Annahme/Inhaber binden.
- Wenn fluvo wieder kassiert (ADR 0033) oder eine TSE nötig wird.

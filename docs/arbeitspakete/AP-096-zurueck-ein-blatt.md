# AP-096 · Zurück-Taste schließt immer nur das oberste Blatt

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (Entscheidung 2026-11-09 nach der Prüfung von AP-090 Schritt 4)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060)
- **Phase:** —
- **Rang:** 2.98 — Nutzen: einheitliche Bedienung am Tablet; eine Zurück-Geste schließt nie mehr, als die Annahme erwartet
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme will ich, dass die Zurück-Taste am Tablet immer nur das oberste Blatt schließt, damit ich nicht versehentlich die ganze Bestellung zumache.

Heute schließt „Zurück“ beim Storno-Blatt nur dieses Blatt (seit AP-090), bei Notiz, Ändern, Zeit und Adresse aber Blatt und Bestellung zusammen.

**Vorführung:** Sirat öffnet am Tablet eine Bestellung, dann Notiz, Zeit, Adresse und Ändern nacheinander; „Zurück“ schließt jeweils nur das Blatt, die Bestellung bleibt offen; ein zweites „Zurück“ schließt die Bestellung.

## Einordnung

- **Berührt:** [FEST] Regel 8 (Verlauf trägt nur die Bestell-ID) · [OFFEN] nichts
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Grund-Auswahl als Auswahlgruppe statt Umschaltknöpfe (Design-System)

## Abnahmekriterien

- [ ] Notiz, Zeit, Adresse und Ändern legen wie das Storno-Blatt einen eigenen Verlaufseintrag an; „Zurück“ schließt nur das Blatt, der Fokus geht auf den Auslöser
- [ ] Schließen per Knopf, Escape oder Schleier hinterlässt keinen Rest im Verlauf; nach erfolgreichem Speichern sind beide Einträge weg
- [ ] Vorwärts-Taste in einen Blatt-Eintrag ohne offenes Blatt wird normalisiert (Test, fehlt heute auch beim Storno-Blatt)
- [ ] Beim Wechsel zur Anmeldung (Sitzung abgelaufen, Abmelden) bleibt kein Blatt- oder Bestell-Eintrag im Verlauf stehen
- [ ] Am echten Tablet geprüft (Android-Zurück-Geste)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst, Muster aus dem Storno-Blatt (`OrdersView.tsx`, `order-url.ts`) |
| 2 | `react-reviewer` + `a11y-architect` + `code-reviewer` | Prüfung |

## Braucht von Sirat

Code-Ansage.

## Ergebnis

Wird beim Abschluss ausgefüllt.

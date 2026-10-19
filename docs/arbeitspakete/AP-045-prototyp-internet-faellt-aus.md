# AP-045 · Prototyp: Annahme · Internet fällt aus

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-10-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (Prototyp)
- **Phase:** —
- **Rang:** 4.25 — Risiko: ohne klare Anzeige arbeitet die Annahme beim Ausfall am Tablet weiter, statt auf Papier umzusteigen; danach fehlen Übergaben
- **Epic:** AP-038
- **In Arbeit seit:** 2026-10-19 · **Fertig am:** 2026-10-19

## Ziel

> Als Annahme will ich sofort und unmissverständlich sehen, dass das Internet weg ist und was ich jetzt tun soll, und nach der Rückkehr nachtragen, was während des Ausfalls übergeben wurde, damit nichts verloren geht und nichts doppelt gekocht wird.

Zwei Zustände der Übersicht: **Offline** (Pflicht-Meldung, Stand der letzten Verbindung, Anleitung „Papier, KI pausiert, Bon abhaken, Zettel für die Küche“, Handlungen gesperrt mit Grund) und **Wieder verbunden** (Dauer des Ausfalls, KI nimmt wieder an, nachgedruckte Bons, Übergaben aus dem Ausfall mit ungefährer Uhrzeit nachtragen, „Alles nachgetragen“).

## Einordnung

- **Berührt:** FA-14 (Runden 45/46/62), ADR 0013 (Papier statt Warteschlange, automatische KI-Pause, Bon ohne lokalen Druck → Nachdruck), FA-15 4d (Nachtrag bestehender Bestellungen, markiert „nachgetragen nach Ausfall“), FA-06 (Bon), Q8/AP-002 (lokaler Druck offen) · Backend: automatische KI-Pause, Nachtrag-Markierung an `advanceOrder` (heute nur `collected_late` am stillgelegten Kassieren), Nachdruck
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** KI an/aus und Annahmestopp (Scheibe 13), Druckweg (AP-002), Produktionscode

## Abnahmekriterien

- [x] Offline: Pflicht-Meldung oben mit Zeit und Stand, Anleitung in vier Schritten, laufende Bestellungen weiter sichtbar, alle Handlungen gesperrt mit Grund
- [x] Wieder verbunden: Dauer des Ausfalls, KI nimmt wieder an, Hinweis auf nachgedruckte Bons (Küche hat schon einen Zettel), Nachtragen „wann übergeben?“ mit Uhrzeit aus dem Ausfall, „Alles nachgetragen“
- [x] Nachgetragenes steht unter „Erledigt“ als „nachgetragen, ca. …“
- [x] Nur Felder und Zustände, die es im Backend gibt; Lücken markiert
- [x] Prüfungen wie in AP-038 (Kontrast, Überlauf, Tippziele bei 1280/800/390/360, hell und dunkel; `a11y-architect`)
- [x] Sirat hat die Seite gesehen und bestätigt (2026-10-19)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Zustände aus Bausteinen entwerfen |
| 2 | `a11y-architect` | Barrierefreiheit |
| 3 | Sirat | Durchsicht und Bestätigung |

## Braucht von Sirat

- Durchsicht (2026-10-19).

## Ergebnis

Abgenommen von Sirat am 2026-10-19 („Passt.“). Neue Bausteine: keine (Hinweis mit Schritten und Knopf nutzt `Notice` mit `.note__acts`; die nummerierte Liste ist Seitenlayout). Der Referenz-Screen im Artifact zeigt den Stand vor AP-045; beim nächsten Abgleich nachziehen.

- **Offline** (Übersicht, Zustand „Offline“): Pflicht-Meldung ganz oben, über der Jetzt-Leiste: „Keine Verbindung seit 19:41 · Angezeigt ist der Stand von 19:41. Jetzt auf Papier weiterarbeiten:“ mit vier Schritten (1 neue Bestellungen auf Papier, werden nicht nachgetragen · 2 die KI sagt ab, solange das Tablet offline ist · 3 Übergaben auf dem Bon abhaken und danach nachtragen · 4 druckt ein Bon nicht, Küche bekommt einen Zettel, Bon kommt nach). Laufende Bestellungen bleiben sichtbar; alle Handlungen gesperrt mit Grund „Offline: auf dem Bon abhaken und nach der Rückkehr hier nachtragen.“; „+ Lieferung …“ verweist auf Papier. Die Bestellung von Hand zeigt offline schon „auf Papier aufnehmen“ (AP-039).
- **Wieder verbunden** (Zustand „Wieder verbunden“): Hinweis „Wieder verbunden seit 20:12 · 31 Min offline · die KI nimmt wieder an · nachtragen … · Papier-Bestellungen bleiben auf Papier“ mit Knopf **„Alles nachgetragen“**; Hinweis „Bon 0418 wird jetzt nachgedruckt … Küche hat schon einen Zettel: nicht doppelt kochen“; die Zeile trägt „Bon kommt nach“.
- **Nachtragen:** Solange „Alles nachgetragen“ nicht getippt ist, fragt „Geliefert/Abgeholt/Übergeben“ zuerst im Blatt **„Bestellung 0412: wann geliefert?“** — Uhrzeit aus dem Ausfall im 5-Minuten-Raster (markiert „nachgetragen, ca. 19:55“) oder „Gerade eben geliefert“ (dann wie sonst mit 5 s Rückgängig). Unter „Erledigt“ und in „Heute“ steht „Geliefert (nachgetragen, ca. 19:55)“.
- **Lücken im Backend** (markiert): automatische KI-Pause bei nicht erreichbarem Gerät (FA-14 1a); Nachtrag mit Uhrzeit an `advanceOrder` (`collected_late` hängt am stillgelegten Kassieren, ADR 0033); Nachdruck nach der Rückkehr (Druckweg AP-002/Q8).
- **Geprüft:** maschinell 2 Themen × 4 Breiten × 3 Zustände (24 Ansichten, 1352 Texte) ohne Befund: kein Überlauf, Tippziele ≥ 44 px, Schrift ≥ 15 px, Kontrast ≥ 4,5:1, Haupthandlung im Blatt sichtbar.
- **`a11y-architect`:** kein Blocker, Fokusführung des Nachtrag-Blatts und nach „Alles nachgetragen“ in Ordnung. Behoben: Die Pflicht-Meldung „Keine Verbindung …“ bzw. „Wieder verbunden …“ stand schon beim Laden da und wurde deshalb nicht vorgelesen — jetzt zusätzlich einmal über die dauerhafte Live-Region angesagt (für `apps/web-staff` verbindlich); der gesperrte Hauptknopf im Detailblatt nennt seinen Grund per `aria-describedby`. Offen als Hinweis: Die Offline-Meldung liest Titel und vier Schritte am Stück (Rolle alert) — beim echten Durchgang mit Vorleser prüfen.

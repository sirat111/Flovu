# AP-042 · Prototyp: Annahme · Bestellung ändern oder stornieren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-10-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (Prototyp)
- **Phase:** —
- **Rang:** 4.22 — Notwendigkeit: vierte Seite der Annahme; ohne sie bleiben Kundenanrufe mit Änderung oder Absage auf Papier
- **Epic:** AP-038
- **In Arbeit seit:** 2026-10-18 · **Fertig am:** 2026-10-19

## Ziel

> Als Annahme will ich eine offene Bestellung ändern oder mit Grund stornieren, damit Betrag, Bon und Tagesübersicht immer zur tatsächlichen Bestellung passen.

**Ändern** öffnet die Eingabe von Hand (AP-039) mit der bestehenden Bestellung im Zettel: Positionen ändern, Bestellart wechseln; der Server rechnet neu. Danach wird der geänderte Bon angeboten. Bei Lieferung mit gedrucktem Bon und geändertem Betrag kommt der nicht wegklickbare Hinweis „Fahrer-Bon neu drucken?“. **Stornieren** ist ein Seitenblatt in der Übersicht: Grund aus der festen Liste ist Pflicht, Freitext nur bei „Sonstiges“, kein Storno-Bon.

## Einordnung

- **Berührt:** FA-11 (abgenommen; Nachträge Runde 56/64, ADR 0033), K3 (Änderung = kein Statuswechsel, nur `received`), ADR 0022 (Fassungen), ADR 0007 (Rechte: Annahme storniert offene Bestellungen; aus Endzustand nur Inhaber bis Tagesabschluss) · Schemas `amend-order.ts`, `cancel-order.ts`, `order-end-reason.ts` · Routen `POST /orders/:id/amend`, `POST /orders/:id/cancel`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Storno aus einem Endzustand und „Reklamation“ (Inhaber-Bereich), Bon-Layout „GEÄNDERT“ (später), Produktionscode

## Abnahmekriterien

- [x] Ändern: Zettel vorbefüllt, Positionen ändern, Bestellart wechseln, Speichern; Warnung unter Mindestbestellwert speichert trotzdem; Ablehnungen (außerhalb Liefergebiet, nicht mehr änderbar) als Satz
- [x] Nach dem Speichern: geänderter Bon angeboten („Drucken“ oder „Zettel von Hand ergänzen“); Lieferung mit gedrucktem Bon und neuem Betrag → nicht wegklickbarer Hinweis mit „Drucken“ / „Fahrer anders informiert“
- [x] Stornieren: Grund Pflicht (feste Liste ohne „Reklamation“), Freitext nur bei „Sonstiges“ mit Datenschutz-Hinweis, kein Storno-Bon, Hinweis „Küche zurufen“; danach unter „Erledigt“ als storniert
- [x] Nur Felder und Zustände, die es im Backend gibt; Lücken markiert
- [x] Nur Tokens und Bausteine; neue Bausteine erst nach Sirats Ja
- [x] Prüfungen wie in AP-038 (Kontrast, Überlauf, Tippziele bei 1280/800/390/360, hell und dunkel; `a11y-architect`)
- [x] Sirat hat die Seite gesehen und bestätigt (2026-10-19, mit Adresse ändern und Pflicht-Hinweis bei neuer Adresse)
- [x] Adresse ändern (Sirat 2026-10-19)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Seite aus Bausteinen entwerfen |
| 2 | `a11y-architect` | Barrierefreiheit |
| 3 | Sirat | Durchsicht und Bestätigung |

## Braucht von Sirat

- Durchsicht (2026-10-18).

## Ergebnis

Abgenommen von Sirat am 2026-10-19 („Passt.“).

- **Stornieren** (Übersicht → Details → „Stornieren“): Seitenblatt mit Bestellung (Nummer, Art, Adresse, Summe), Hinweis „Vorher mit der Küche klären. Es gibt keinen Storno-Bon“, Grund als Pflicht aus der festen Liste ohne „Reklamation“ (Kunde hat abgesagt · Fehleingabe oder doppelt angelegt · Artikel nicht lieferbar · Restaurant kann nicht liefern · Sonstiges), Freitext nur bei „Sonstiges“ (freiwillig, 200 Zeichen, „Bitte keine Namen, Telefonnummern oder Adressen“). „Stornieren“ bleibt beim Scrollen unten stehen (`sheet--line`). Danach unter „Erledigt“ als „Storniert (Grund)“.
- **Ändern** (Details → „Ändern“ → `annahme-bestellung/?amend=0414`): dieselbe Eingabe wie „Bestellung von Hand“, Kopf „Bestellung 0414 ändern“, Zettel vorbefüllt; Kontakt nur zum Lesen. Bestellart wechselbar. **Adresse ändern (Sirat 2026-10-19, FA-11 3d):** bei jeder Lieferung gibt es Schritt 2 „Adresse“ (Straße mit Vorschlägen, Hausnummer, Ort, Stockwerk, Liefergebiet live); im Zettel steht die Adresse mit „Ändern“, eine geänderte trägt „neu“. Der Server rechnet Zone, Liefergebühr und Mindestbestellwert neu; bei gedrucktem Liefer-Bon kommt der Pflicht-Hinweis „Fahrer-Bon neu drucken?“ **auch, wenn sich nur die Adresse ändert** (Sirat 2026-10-19, der Fahrer hätte sonst die alte Adresse; FA-11 Nachtrag, T33) — der Hinweis nennt Betrag und/oder Adresse alt → neu. Beim Wechsel zu Lieferung ist Schritt 2 Pflicht. Fuß: Warenwert, Liefergebühr, „Neue Summe“, „Bisher …“; unter dem Mindestbestellwert nur Warnung (gesagt und angezeigt), speichern geht. „Änderung speichern“ gesperrt mit Grund (nichts geändert, keine Position, außerhalb, Adresse fehlt, offline).
- **Nach dem Speichern:** Bon schon gedruckt → „Geänderten Bon drucken“ oder „Zettel von Hand ergänzen“ (FA-11 Variante B); KI-Bestellung noch unquittiert → „druckt beim Quittieren schon mit der neuen Fassung“. Lieferung mit gedrucktem Bon und neuem Betrag → nicht wegklickbares Blatt „Betrag geändert: alt → neu. Fahrer-Bon neu drucken?“ mit „Drucken“ / „Fahrer anders informiert“ (Escape, Schleier und Zurück-Geste schließen nicht). Zurück in der Übersicht steht die neue Fassung mit „geändert“ in der Zeile.
- **Lücken im Backend** (auf der Seite markiert): HTTP-Route für `recordReprintDecision` (Kern-Befehl gebaut; sein Ereignis kennt nur Beträge, der Auslöser „Adresse“ fehlt); reine Adressänderung (amendOrder nimmt `delivery_address` nur beim Wechsel zu Lieferung, FA-11 3d/T14 — Prototyp zeigt sie mit Marke „Backend fehlt“); Kontakt, Notiz und Zeit ändern; Druck des geänderten Bons („GEÄNDERT“).
- **Geprüft:** maschinell 2 Themen × 4 Breiten × (6 Ändern-Zustände + Storno-Blatt) = 56 Ansichten, 2368 Texte — ein Überlauf auf dem Handy im Abschluss („Geänderten Bon drucken“) gefunden und behoben (Knöpfe brechen unter 640 px um); sonst Tippziele ≥ 44 px, Schrift ≥ 15 px, Kontrast ≥ 4,5:1. `a11y-architect`: kein Blocker; behoben: Escape im Storno-Blatt schloss auch die Details, Warnung „unter Mindestwert“ wurde nicht angesagt (Ansagen eines Tipps werden jetzt zusammengefasst), verwaistes tabpanel ohne Reiter, Fokusziel nach Storno. Offen für `apps/web-staff`: Grund-Chips als Radiogruppe statt `aria-pressed`, Erstfokus auf Dialogtitel, Fokus-Umlauf im nicht wegklickbaren Blatt, einheitliches Schleier-Markup.
- **Baustein übernommen (Sirat 2026-10-19):** Der Abschluss (`Confirmation`, `.done__acts`) bricht lange Knöpfe unter 640 px um und nimmt die volle Breite — im Repo `design-system/bausteine.css` und im Artifact „fluvo Fokus“ Version 7 (`bundle.css`, Confirmation-README mit Abschluss nach dem Ändern); Seitenregel im Prototyp entfernt; Repo ↔ Artifact maschinell gleich, `kontrast.mjs` grün.

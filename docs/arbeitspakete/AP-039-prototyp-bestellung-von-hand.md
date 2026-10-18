# AP-039 · Prototyp: Annahme · Bestellung von Hand

- **Status:** freigegeben
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-10-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (Prototyp)
- **Phase:** —
- **Rang:** 4.19 — Notwendigkeit: zweite Seite der Annahme; ohne sie kein Telefon- und Tresen-Ablauf von Hand
- **Epic:** AP-038
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Aushilfe am Tresen will ich eine Bestellung von Hand so schnell aufnehmen, wie der Kunde spricht, damit ich nebenbei telefonieren und kassieren kann.

Prototyp-Seite `prototyp/annahme-bestellung/` aus dem Design-System „Fokus“: Bestellart wählen, Artikel per Nummer oder Name suchen, Größe und Extras, Positionsnotiz, Kunde mit Straßenvorschlägen, Liefergebiet, Summe vom Server (im Prototyp vorgerechnet), anlegen.

## Einordnung

- **Berührt:** FA-05 (abgenommen), FA-17 (Zonen), AP-032 (Artikelnummer, Positionsnotiz), AP-034 (Straßenvorschläge), ADR 0010 (von Hand = direkt quittiert, Bon sofort) · Schemas `create-order.ts`, `menu.ts`, `delivery-address.ts`, `street.ts`, `delivery-zone.ts`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Stammkunde (FA-02, noch Entwurf), Vorbestellung mit Wunschzeit (Backend speichert keine Zeit), Produktionscode

## Abnahmekriterien

- [ ] Alle drei Bestellarten; Pflichtangaben je Art wie in FA-05
- [ ] Zustände: leer, Suche mit Treffern, Artikel momentan aus, außerhalb des Liefergebiets, unter Mindestbestellwert, geschlossen, vom Server abgelehnt, offline, angelegt
- [ ] Fehlende Bausteine (z. B. Suchfeld mit Nummern-Treffern, Warenkorb, Adressfeld, Mengenwahl) zuerst im Design-System ergänzt
- [ ] Prüfungen wie in AP-038; Sirat hat die Seite bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + `fluvo-design-system` | Entwurf |
| 2 | `a11y-architect` | Barrierefreiheit |

## Braucht von Sirat

- Start-Ansage und Durchsicht.

## Ergebnis

—

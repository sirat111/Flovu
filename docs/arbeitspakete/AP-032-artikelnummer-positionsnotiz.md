# AP-032 · Speisekarte und Bestellposition: Artikelnummer und Notiz je Position

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-15 · **Zuletzt geändert:** 2026-10-15
- **Herkunft:** Vorschlag Jarvis — Entscheidung Sirat in AP-031 Runde 2 (2026-10-15)
- **Roadmap-Schritt:** 1 (Vorbereitung Bauschritt 2: manuelle Annahme)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.13 — Notwendigkeit: Telefonkunden bestellen nach Nummer („die 23, groß") und mit Sonderwünschen („ohne Zwiebel"); ohne beides bildet die Annahme den Alltag des Piloten nicht ab
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Mitarbeiter an der Annahme will ich einen Artikel über seine Speisekarten-Nummer finden und zu jeder Position einen kurzen Wunsch notieren, damit eine Telefonbestellung so schnell und genau aufgenommen wird, wie der Kunde sie sagt.

Danach kennt die Speisekarte eine optionale **Artikelnummer** je Artikel — **Text, nicht Zahl** (Pilot nutzt Buchstaben: „23a", „P12"), eindeutig je Restaurant, Suche per Präfix —, und eine Bestellposition kann eine kurze **Notiz** tragen, die eingefroren wird, im Event-Log steht und auf dem Bon an der richtigen Position erscheint.

**Vorführung:** Test bzw. kurzer Ablauf — Artikel mit Nummer anlegen, per Nummer finden, Bestellung mit Positionsnotiz anlegen; die Notiz steht an der Position, auch nach einer Änderung (Fassung).

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang `createOrder`), Regel 7 (Event-Log), Regel 9 (eine Speisekarte) · Schemas `menu.ts`, `create-order.ts` (`CreateOrderItem`), `amend-order.ts` · DB-Migration (neue Spalten, kein Ändern bestehender Migrationen) · Bon-Inhalt (später, Druck-AP)
- **Personendaten:** Freitext an der Position kann Personendaten enthalten → Hinweis „ohne Namen" wie bei der Storno-Notiz, Längengrenze, nie in Logs; `compliance-guard` prüft
- **Business Brain:** keine Seite berührt
- **Nicht Teil dieses Pakets:** Oberfläche (AP-031 / AP-012), Bon-Layout, KI-Gesprächsführung (die KI darf die Nummer später ebenfalls nutzen — eigenes Thema)

## Abnahmekriterien

- [ ] Test zuerst: Artikelnummer optional, eindeutig je Tenant (Zwei-Tenant-Test: gleiche Nummer in zwei Restaurants erlaubt)
- [ ] Test zuerst: Position mit Notiz wird angelegt, eingefroren, im Event `order.created` gespeichert; Längengrenze greift; leere Notiz wird abgelehnt
- [ ] Notiz bleibt bei `amendOrder` erhalten bzw. ist änderbar (Fassung)
- [ ] Schemas sind die eine Definition (`z.infer`), Migration neu, RLS unverändert wirksam
- [ ] `compliance-guard` ohne Blocker (Freitext)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte, Datei-Liste |
| 2 | `tdd-guide`, Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst |
| 3 | Umsetzung | kleinste Änderung |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer` | Prüfen |

## Braucht von Sirat

- 2026-10-15: Freigabe und Code-Ansage
- Länge der Positionsnotiz → **140 Zeichen** (Sirat, 2026-10-15)
- Form der Artikelnummer → **mit Buchstaben** (Sirat, 2026-10-15); kein Artikelname beginnt mit einer Ziffer

## Ergebnis

—

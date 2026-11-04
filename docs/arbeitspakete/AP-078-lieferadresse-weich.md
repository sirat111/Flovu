# AP-078 · Lieferadresse weich: Straße und Hausnummer als Hinweis, Nachtragen in der Übersicht

- **Status:** freigegeben (Bau nach dem Merge von #63 bis #67)
- **Angelegt:** 2026-11-01 · **Zuletzt geändert:** 2026-11-04
- **Herkunft:** Auftrag Sirat (am Gerät, 2026-11-01, Befund aus AP-070 E-e0; Entscheidung F12)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-04 (Epic AP-060)
- **Phase:** Planen
- **Rang:** 2.891 — Nutzen: Annahme kann eine Lieferung anlegen, auch wenn der Kunde Straße oder Hausnummer erst später nennt; heute sperrt das Anlegen. Vor AP-075, weil es jeden Lieferanruf betrifft
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich eine Lieferung auch ohne vollständige Straße/Hausnummer anlegen und die Adresse später nachtragen, damit das Telefonat nicht an einem Pflichtfeld hängt.

Heute verlangt das Anlegen einer Lieferung Straße, Hausnummer und PLZ (`DeliveryAddressSchema`, `packages/schemas`). **Entscheidung Sirat 2026-11-01 (F12 in AP-070):** Straße und Hausnummer werden **weich** wie der Name — Hinweis im Rückfrage-Blatt statt Sperre. **PLZ/Ort bleiben Pflicht**, weil Zone, Liefergebühr und Summe daraus gerechnet werden (Regel 5, [ADR 0040](../decisions/0040-quoteorder-eine-rechnung.md)). Eine Bestellung mit unvollständiger Adresse trägt sichtbar „Adresse nachtragen“ (Übersicht, Detailblatt, Bon), und das Detailblatt bekommt einen Weg, die Adresse nachzutragen — als eigenes Ereignis im Protokoll, nie als Änderung eines alten Ereignisses (Regel 7).

**Vorführung:** Lieferung ohne Straße anlegen → Rückfrage-Blatt zeigt den Hinweis, Bestellung steht in der Übersicht mit „Adresse nachtragen“; im Detailblatt Straße und Hausnummer nachtragen → Kennzeichnung verschwindet, Verlauf zeigt den Nachtrag.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Beträge nur vom Server — PLZ bleibt deshalb Pflicht), Regel 7 (Nachtrag als Ereignis), Regel 8 (Adresse nie in Logs/Ereignis-Payload — Klasse a nach [ADR 0016](../decisions/0016-datenklassen-und-ereignisinhalt.md)) · [STACK] [ADR 0040](../decisions/0040-quoteorder-eine-rechnung.md), [ADR 0043](../decisions/0043-genau-einmal-anlegen-tablet-app.md) · Konzept FA-05 (Pflichtangaben), FA-06 (Bon mit Lieferadresse) · [OFFEN] Q62 (weiche Felder, Fortsetzung)
- **Business Brain:** — (Ablauf am Telefon, Angabe Sirat)
- **Nicht Teil dieses Pakets:** PLZ/Ort weich machen (nein — Regel 5); Voice-Kanal (die KI fragt die volle Adresse ab, FA-01/FA-02); Löschkonzept der Adresse (Q10/Q45); Positionen bearbeiten (AP-075)

## Abnahmekriterien

- [ ] Schema: `DeliveryAddressSchema` erlaubt beim Anlegen leere Straße/Hausnummer; `postal_code` bleibt Pflicht; Zod bleibt die eine Definition (keine zweite Form in der App)
- [ ] `createOrder`: Lieferung ohne Straße/Hausnummer wird angelegt und als „Adresse unvollständig“ gekennzeichnet; Zone und Gebühr unverändert aus PLZ/Ort
- [ ] Neuer Kern-Befehl „Adresse nachtragen“ mit Ereignis (z. B. `order.delivery_address_completed`) — nur Anfügen, Adresse nur in `order_customer_details`, nie im Ereignis-Payload; Zwei-Tenant-Test
- [ ] Tablet: Rückfrage-Blatt nennt die fehlenden Felder als Hinweis im selben Blatt wie Mindestwert/Name (ein Blatt, [ADR 0043](../decisions/0043-genau-einmal-anlegen-tablet-app.md)); Übersicht und Detailblatt zeigen „Adresse nachtragen“; Nachtragen im Detailblatt, Beträge weiterhin nur vom Server
- [ ] Bon-Vertrag (FA-06, Modul printing, sobald gebaut): „ADRESSE NACHTRAGEN“ sichtbar statt leerer Zeile — als Anforderung festgehalten
- [ ] Nutzerreise E-e-tauglich: Vorleser liest den Hinweis und die Kennzeichnung; axe grün hell/dunkel
- [ ] FA-05 und Datenwörterbuch nachgezogen; `pnpm check` grün, e2e grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Scheiben: Server (Schema, Kern, Ereignis) · Tablet (Blatt, Kennzeichnung, Nachtragen) |
| 2 | `architect` | kurz: neuer Kern-Befehl und Ereignis, Abgleich FA-05/FA-06, ADR-Nachtrag zu 0040/0043 falls nötig |
| 3 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: Schema, `createOrder`, Nachtrag-Befehl, Zwei-Tenant |
| 4 | Umsetzung + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility` | Tablet-Teil nach Prototyp |
| 5 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` (Adresse Klasse a), `react-reviewer`, `a11y-architect`, `type-design-analyzer` (Schema) | Prüfen ohne Vorwissen |
| 6 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

1. `planner` zerlegt in zwei Scheiben (Server zuerst, dann Tablet); Sirats Freigabe.
2. Arbeitszyklus je Scheibe.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Entscheidung F12 — **erteilt 2026-11-01:** Straße/Hausnummer weich mit Hinweis, PLZ/Ort bleiben Pflicht.
- Ansage, dass Code entstehen darf — **erteilt 2026-11-04:** nach dem Merge der offenen PRs, vor „Ohne“.
- Offen: Darf der Fahrer eine Bestellung mit „Adresse nachtragen“ überhaupt annehmen, oder sperrt das die Übergabe an den Fahrer? (Empfehlung: Hinweis, keine Sperre — wie überall in der Annahme; Fahrer-Teil kommt erst nach dem Piloten, ADR 0008.)

## Ergebnis

—

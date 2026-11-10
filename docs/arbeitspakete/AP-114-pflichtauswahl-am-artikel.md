# AP-114 · Pflicht-Auswahl am Artikel

- **Status:** freigegeben
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-10
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Planen
- **Rang:** 2.26 — Nutzen: eine Pasta mit Nudelsorte statt vieler Einzelartikel; Karte bleibt kurz
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich an einem Artikel eine Pflicht-Auswahl festlegen (z. B. Nudelsorte: Spaghetti, Rigatoni, Tagliatelle, wahlweise mit Aufpreis), damit die Annahme beim Aufnehmen die Sorte wählen muss.

Sirats Entscheidung 2026-11-10: Pflicht-Auswahl am Artikel statt eigener Artikel je Sorte. Unterschied zu Extras: genau eine Wahl ist Pflicht. Größer als die anderen Pakete; der `planner` prüft, ob es in zwei Scheiben (Pflege, Aufnahme) geteilt wird.

**Vorführung:** An einer Pasta die Auswahl „Nudelsorte“ anlegen, eine Sorte mit Aufpreis; in der Annahme lässt sich die Pasta erst mit gewählter Sorte hinzufügen; Summe und Bon zeigen Sorte und Aufpreis; Ändern der Bestellung behält die Wahl.

## Einordnung

- **Berührt:** Regel 3 (`createOrder`) · Regel 5 (Preise im Kern) · Bon · Bestellung ändern (`amend`) · Annahme-Positionsblatt · Regel 9 (spätere KI muss nach der Sorte fragen) · Prototyp `inhaber-speisekarte`, `annahme-bestellung`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Abfrage der Sorte durch die KI am Telefon

## Abnahmekriterien

- [ ] 1 · `architect` hat das Modell entschieden (Abgrenzung zu Extras, Aufpreis, Größen aus AP-113)
- [ ] 2 · Tests zuerst für `createOrder`, Preise und Zustand: ohne Wahl abgelehnt (typisiertes Ergebnis), genau eine Wahl, Aufpreis in der Summe
- [ ] 3 · Bon und Bestellung ändern zeigen bzw. behalten die Wahl
- [ ] 4 · Zwei-Tenant-Test für jede neue Route und Abfrage
- [ ] 5 · Prototyp `inhaber-speisekarte` und `annahme-bestellung` zuerst ergänzt; ganzer Bildschirm dagegen abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Modell, Folgen für Kern, Bon, KI |
| 2 | `planner` | Schritte, Teilung in Scheiben prüfen |
| 3 | `tdd-guide` | Tests zuerst (Zustand, Preise, `createOrder`), Zwei-Tenant-Tests |
| 4 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 5 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `database-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 6 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

Vom `planner` nach der Entscheidung des `architect` und Sirats Freigabe.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

—

## Ergebnis

—

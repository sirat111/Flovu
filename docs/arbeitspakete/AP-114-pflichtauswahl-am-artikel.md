# AP-114 · Pflicht-Auswahl am Artikel

- **Status:** in Arbeit
- **Angelegt:** 2026-11-10 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (Vorführung Inhaberbereich 2026-11-10)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-10 (Kette, ohne Freigabe je Paket)
- **Phase:** Vorführen und Sichern (114a und 114b)
- **Rang:** 2.26 — Nutzen: eine Pasta mit Nudelsorte statt vieler Einzelartikel; Karte bleibt kurz
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-11 · **Fertig am:** —

## Ziel

> Als Inhaber will ich an einem Artikel eine Pflicht-Auswahl festlegen (z. B. Nudelsorte: Spaghetti, Rigatoni, Tagliatelle, wahlweise mit Aufpreis), damit die Annahme beim Aufnehmen die Sorte wählen muss.

Sirats Entscheidung 2026-11-10: Pflicht-Auswahl am Artikel statt eigener Artikel je Sorte. Unterschied zu Extras: genau eine Wahl ist Pflicht. Größer als die anderen Pakete; der `planner` prüft, ob es in zwei Scheiben (Pflege, Aufnahme) geteilt wird.

**Vorführung:** An einer Pasta die Auswahl „Nudelsorte“ anlegen, eine Sorte mit Aufpreis; in der Annahme lässt sich die Pasta erst mit gewählter Sorte hinzufügen; Summe und Bon zeigen Sorte und Aufpreis; Ändern der Bestellung behält die Wahl.

## Einordnung

- **Berührt:** Regel 3 (`createOrder`) · Regel 5 (Preise im Kern) · Bon · Bestellung ändern (`amend`) · Annahme-Positionsblatt · Regel 9 (spätere KI muss nach der Sorte fragen) · Prototyp `inhaber-speisekarte`, `annahme-bestellung`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Abfrage der Sorte durch die KI am Telefon

## Abnahmekriterien

- [x] 1 · `architect` hat das Modell entschieden (Abgrenzung zu Extras, Aufpreis, Größen aus AP-113)
- [x] 2 · Tests zuerst für `createOrder`, Preise und Zustand: ohne Wahl abgelehnt (typisiertes Ergebnis), genau eine Wahl, Aufpreis in der Summe
- [x] 3 · Bon und Bestellung ändern zeigen bzw. behalten die Wahl
- [x] 4 · Zwei-Tenant-Test für jede neue Route und Abfrage
- [ ] 5 · Prototyp `inhaber-speisekarte` und `annahme-bestellung` zuerst ergänzt; ganzer Bildschirm dagegen abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt — Pflege-Seite abgeglichen (114b), Annahme bei der Vorführung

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

- [x] 1 · Planen — ADR 0055, Entscheidungen Sirat 2026-11-10; Schnitt 114a (Kern und Aufnahme) / 114b (Pflege)
- [x] 2 · Testen zuerst — DB, Schemas, Kern (`choice_missing`/`choice_conflict`, Preis, Zwei-Tenant), Annahme rot; einzelne Absicherungstests per Gegenprobe belegt
- [x] 3 · Bauen — Migration 0032, `choices_snapshot`, Positionsblatt mit Radiogruppe
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer` (zweimal) ohne Vorwissen; Blocker: keine. 114b: `code-reviewer`, `tenant-isolation-guard`, `react-reviewer`; ein Blocker (Zwei-Tenant-Test Protokollnamen) behoben
- [x] 5 · Verifizieren — `pnpm check` grün, E2E 611/611 (114a); 114b: `pnpm check` grün, E2E Wahlgruppen, Pflichtauswahl, neue Bestellung grün
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Beantwortet 2026-11-10: Aufpreis pauschal je Option; Gruppe je Gericht mit „Übernehmen von“; Blatt öffnet mit Wahl, ohne Wahl gesperrt; Bon nur Optionsname.
- Beantwortet 2026-11-11: Gruppe entsteht nur mit mindestens einer Option; „Übernehmen von“ kopiert alle aktiven Gruppen eines Gerichts auf der Karte.

## Ergebnis

114a: Pflicht-Auswahl im Kern, in Bestellung, Ändern, Detail und Ausfall; „Standard“ wird nirgends mehr angezeigt. Gruppen kommen bis 114b nur aus Testdaten. Offen: 114b (Pflege im Inhaberbereich); Fokus nach Doppelklick-Öffnen im echten Browser nicht auf der Überschrift (nichts wird gewählt); Bildschirm-Abgleich bei der Vorführung.

114b: Pflege der Wahlgruppen im Gericht-Blatt (anlegen, umbenennen, Aufpreis, entfernen, „Übernehmen von“ mit Idempotenz-Schlüssel), Grenzen 5/20, `last_choice`, Protokoll; Migration 0033 (Umbenennen erlaubt). Umbenennen löst bei späterem Ändern einer älteren Bestellung deren Wahl nicht mehr auf (ADR 0055 Nr. 7). Ungeprüft: echtes Tablet, Bildschirmleser.

—

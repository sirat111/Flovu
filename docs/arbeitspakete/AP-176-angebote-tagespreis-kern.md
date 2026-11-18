# AP-176 · Angebote S1: Tagespreis im Kern

- **Status:** in Arbeit
- **Angelegt:** 2026-11-17 · **Zuletzt geändert:** 2026-11-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-17 (nach Planfreigabe)
- **Phase:** Sichern
- **Rang:** 2.93991 — Notwendigkeit: Grundlage aller weiteren Angebots-Scheiben
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-17 · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass ein Tagespreis am passenden Tag automatisch gilt, damit niemand in der Annahme den Preis von Hand ändern muss.

Der Kern kennt Angebote der Art „Tagespreis“ und rechnet sie in der einen Rechnung (`quoteOrder`), die Vorschau und `createOrder` teilen. Noch keine Oberfläche.

**Vorführung:** `pnpm demo` legt einen „Pizzatag“ an und zeigt dieselbe Bestellung an einem Angebotstag und an einem anderen Tag mit unterschiedlichem Preis; auf der Bestellung steht der Angebotsname.

## Einordnung

- **Berührt:** [FEST] Regel 4–7 (Server entscheidet, Preise sind Code, Mandantentrennung, Event-Log), ADR 0022, ADR 0048, ADR 0054 (Größen je Kategorie)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Oberflächen, Kombi-Angebote, Feiertage, Voice

## Abnahmekriterien

- [ ] Ein Tagespreis hat Name, Wochentage (oder täglich), Preis, Bestellarten und eine Auswahl von Gerichten: Kategorie + Größe mit Ausnahmen oder einzelne Gerichte
- [ ] Am Angebotstag ersetzt der Angebotspreis den Kartenpreis der Variante; Wahl, Extras und Ausgleich rechnen unverändert darauf
- [ ] Maßgeblich ist der Betriebstag, an dem das Essen rausgeht: ohne Wunschzeit der laufende, mit Wunschzeit der Betriebstag der Wunschzeit, in der Zeitzone des Restaurants; nach Mitternacht zählt noch der Vortag (ADR 0065)
- [ ] Beim Ändern werden neue Positionen gegen den Betriebstag der Bestellung bepreist, nicht gegen heute
- [ ] Treffen mehrere Angebote zu, gilt der niedrigste Preis; ein Angebot über dem Kartenpreis wirkt nicht
- [ ] Die Bestellzeile friert Angebotsname und Kartenpreis mit ein; spätere Änderung des Angebots ändert keine bestehende Bestellung
- [ ] `amendOrder` lässt eingefrorene Zeilen unverändert
- [ ] Vorschau und `createOrder` liefern denselben Betrag
- [ ] Zwei-Tenant-Test: Angebote eines Restaurants wirken nie auf ein anderes
- [ ] Ausgeschaltete und entfernte Angebote wirken nicht
- [ ] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Schritte; ADR 0065, weil Angebote im Briefing fehlen |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: Preise und Mandantentrennung sind Pflichtbereiche |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` | neue Tabellen, Schema, Preisweg |
| 4 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Plan vom `planner` (2026-11-17), je Schritt ein Pull Request, Tests zuerst. Grundlage: ADR 0065.

1. ✅ **Tabellen `offers` und `offer_items`** mit RLS, Rechten ohne DELETE und Seed-Helfer für Tests — Zwei-Tenant-Test, CHECKs (Wochentag, Bestellart, Preis). Prüfer: `database-reviewer`, `tenant-isolation-guard`.
2. ✅ **Spalten an `order_items`** für Angebotsname, Angebots-ID und Kartenpreis, noch leer; Schreib- und Kopierweg der Zeile trägt sie mit. Prüfer: `database-reviewer`, `compliance-guard`.
3. ✅ **Reine Preisregel und Preistag** (`offer-pricing.ts`): niedrigster Preis gewinnt, Angebot ab Kartenpreis wirkt nicht, fester Gleichstand; Preistag = Betriebstag. Prüfer: `code-reviewer`, `type-design-analyzer`.
4. ✅ **Einhaken in `resolveOrderLines` und `quoteOrder`** für Vorschau und `createOrder`; Angebote einmal je Bestellung geladen. Prüfer: `code-reviewer`, `tenant-isolation-guard`, `database-reviewer`.
5. ✅ **Ändern:** `amendOrder` und `previewAmendment` bepreisen neue Positionen am Betriebstag der Bestellung; übernommene Zeilen bleiben wortgleich. Prüfer: `code-reviewer`, `tenant-isolation-guard`.
6. ✅ **Vorführung** in `pnpm demo` (auch einzeln: `pnpm demo:angebote:throwaway`) (Pizzatag: Montag, Dienstag, Ausnahme, Vorbestellung, ausgeschaltet, zweites Restaurant) und Code-Übersicht.

Nicht in dieser Scheibe: die Kern-Befehle zum Anlegen und Ändern von Angeboten. Sie entstehen nach dem Prototyp der Inhaber-Seite (S2), weil erst er die Eingabeform klärt. Angebotsname in Vorschau, Detail und Bon folgt mit S3; der Betrag stimmt dort schon ab dieser Scheibe.

Schritt 1 geprüft am 2026-11-17: `database-reviewer`, `tenant-isolation-guard`, `code-reviewer` ohne Blocker; Laufzeitrolle nur mit Leserecht (Schreibrechte mit S2); `pnpm check:throwaway` grün.

Schritt 2 geprüft am 2026-11-17: `database-reviewer`, `compliance-guard`, `code-reviewer` (zweimal) ohne Blocker; kein Index auf das Angebot nötig; Namensregel deckungsgleich mit der Datenbank.

Schritt 3 geprüft am 2026-11-17: `code-reviewer`, `type-design-analyzer` ohne Blocker; Preistag an einer Stelle, `createOrder` nutzt sie.

Schritt 4 geprüft am 2026-11-18: `code-reviewer`, `tenant-isolation-guard`, `database-reviewer` ohne Blocker; Preistag kommt aus einer Quelle; bis Schritt 5 kosten neue Positionen beim Ändern den Kartenpreis.

Schritt 5 geprüft am 2026-11-18: `code-reviewer`, `tenant-isolation-guard` ohne Blocker; Bestellart nach der Änderung zählt; Fund außerhalb des Pakets → AP-177.

Schritt 6 geprüft am 2026-11-18: `code-reviewer` ohne Blocker; Einzel-Lauf grün. Ungeprüft: `pnpm demo` als Ganzes (braucht `.env`).

Größe: rund 1.400 Zeilen, gut die Hälfte Tests; 3–4 Arbeitstage.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner`, ADR 0065 vom `architect`; **Sirat hat freigegeben** am 2026-11-17
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- —

## Ergebnis

—

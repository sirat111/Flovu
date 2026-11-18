# AP-176 · Angebote S1: Tagespreis im Kern

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-17 · **Zuletzt geändert:** 2026-11-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-17 (nach Planfreigabe)
- **Phase:** Sichern
- **Rang:** 2.93991 — Notwendigkeit: Grundlage aller weiteren Angebots-Scheiben
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-17 · **Fertig am:** 2026-11-18

## Ziel

> Als Inhaber will ich, dass ein Tagespreis am passenden Tag automatisch gilt, damit niemand in der Annahme den Preis von Hand ändern muss.

Der Kern kennt Angebote der Art „Tagespreis“ und rechnet sie in der einen Rechnung (`quoteOrder`), die Vorschau und `createOrder` teilen. Noch keine Oberfläche.

**Vorführung:** `pnpm demo` legt einen „Pizzatag“ an und zeigt dieselbe Bestellung an einem Angebotstag und an einem anderen Tag mit unterschiedlichem Preis; auf der Bestellung steht der Angebotsname.

## Einordnung

- **Berührt:** [FEST] Regel 4–7 (Server entscheidet, Preise sind Code, Mandantentrennung, Event-Log), ADR 0022, ADR 0048, ADR 0054 (Größen je Kategorie)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Oberflächen, Kombi-Angebote, Feiertage, Voice

## Abnahmekriterien

- [x] Ein Tagespreis hat Name, Wochentage (oder täglich), Preis, Bestellarten und eine Auswahl von Gerichten: Kategorie + Größe mit Ausnahmen oder einzelne Gerichte
- [x] Am Angebotstag ersetzt der Angebotspreis den Kartenpreis der Variante; Wahl, Extras und Ausgleich rechnen unverändert darauf
- [x] Maßgeblich ist der Betriebstag, an dem das Essen rausgeht: ohne Wunschzeit der laufende, mit Wunschzeit der Betriebstag der Wunschzeit, in der Zeitzone des Restaurants; nach Mitternacht zählt noch der Vortag (ADR 0065)
- [x] Beim Ändern werden neue Positionen gegen den Betriebstag der Bestellung bepreist, nicht gegen heute
- [x] Treffen mehrere Angebote zu, gilt der niedrigste Preis; ein Angebot über dem Kartenpreis wirkt nicht
- [x] Die Bestellzeile friert Angebotsname und Kartenpreis mit ein; spätere Änderung des Angebots ändert keine bestehende Bestellung
- [x] `amendOrder` lässt eingefrorene Zeilen unverändert
- [x] Vorschau und `createOrder` liefern denselben Betrag
- [x] Zwei-Tenant-Test: Angebote eines Restaurants wirken nie auf ein anderes
- [x] Ausgeschaltete und entfernte Angebote wirken nicht
- [x] `pnpm check` grün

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
- [x] 2 · Testen zuerst — je Schritt rot belegt (fehlende Tabellen, Spalten, Funktionen; Preis-Erwartungen)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — je Schritt `code-reviewer` plus Wächter nach betroffenen Dateien (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` je Schritt grün, CI grün für #198–#204; `security-reviewer` und `pnpm audit` nicht gelaufen (keine Route, keine Abhängigkeit)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-18; Code-Übersicht nachgezogen

## Braucht von Sirat

- —

## Ergebnis

Der Kern rechnet Tagespreis-Angebote in Anlegen, Vorschau und Ändern und friert Angebot, Namen und Kartenpreis auf der Bestellzeile ein. Pull Requests #198, #199, #201–#204 (Sirat mergt). Entscheidung: [ADR 0065](../decisions/0065-angebote-im-kern.md).

- **Geprüft:** `pnpm check:throwaway` und CI je Schritt; Vorführung `pnpm demo:angebote:throwaway` (16 Prüfzeilen), von Sirat bestätigt.
- **Nicht geprüft:** `pnpm demo` als Ganzes (braucht `.env`).
- **Offen:** Q91 (Steuerberaterin); Bauannahmen F6 in ADR 0065; Folgen in AP-175 „Mitzunehmen“; AP-177 (Tenant-Filter an zwei älteren Lesestellen, Ansage steht aus).
- **Folge-Pakete:** AP-178, AP-179.

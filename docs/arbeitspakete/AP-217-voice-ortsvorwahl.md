# AP-217 · Anrufmanager KI V9: Ortsvorwahl im Rufnummern-Schlüssel

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-11 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-11
- **Phase:** Sichern
- **Rang:** 2.99562 — Notwendigkeit: vor echten Anrufen, sonst erkennt die KI einen am Tablet ohne Vorwahl gemerkten Stammkunden nicht
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-11 · **Fertig am:** 2026-12-14

## Ziel

> Als Annahme-Kraft will ich, dass ein Stammkunde auch dann erkannt wird, wenn ich seine Nummer ohne Vorwahl getippt habe, damit die KI und ich denselben Kunden finden.

Der Suchschlüssel `phone_key` ergänzt beim Schreiben die Ortsvorwahl des Restaurants, wenn die Nummer weder mit 0 noch mit + beginnt; eine Migration stellt alte Schlüssel um. Gesucht wird weiter nur ein genauer Treffer. Die eigene Nummer des Restaurants zählt als „keine Nummer“ (Kern-Punkt K5, Studio-Entscheidung E16, Q93, Q104).

**Vorführung** (nur bei Code): Am Tablet einen Kunden mit „23125 077“ merken, danach findet die Stammkunden-Suche der KI ihn unter „+49 30 23125 077“; Auskunft und Löschung treffen ihn unter beiden Schreibweisen.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Schlüssel ist deterministischer Code), Regel 6 (Zwei-Tenant-Test), Regel 8 (keine Rufnummer in Logs) · ADR 0066 Abschnitt 2 und F8 (Nachtrag in derselben Datei) · [OFFEN] Q93 (woher die Ortsvorwahl kommt), Q104 (eigene Nummer)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Formular für die Ortsvorwahl im Inhaber-Bereich (mögliche Folge-Scheibe, D1 = A2); Sperrliste (V10, K38), Retell-Vorlage, Gesprächsende, `quote_order`; eine Suche „mit und ohne Vorwahl“ (von E16 ausgeschlossen)

## Abnahmekriterien

- [x] `phoneKeyOf` ergänzt die Ortsvorwahl des Restaurants bei Nummern ohne 0 und ohne +; ohne bekannte Ortsvorwahl bleibt das bisherige Verhalten — geprüft
- [x] Merken, Suchen (Tablet und KI), Auskunft und Löschung bilden den Schlüssel mit derselben Regel und derselben Vorwahl — geprüft
- [x] Neue Migration legt die Ortsvorwahl je Restaurant an (leer); das Setzen der Vorwahl per Befehl stellt die alten Schlüssel dieses Restaurants in `customers` und `order_customer_details` in derselben Transaktion um (D2); Test mit Altzeilen — geprüft
- [x] Doppelte Einträge nach dem Umstellen: der mit der jüngeren Einwilligung bleibt, Bestellungen werden umgehängt, der ältere läuft über den Löschweg (D5) — geprüft
- [x] Die eigene Nummer des Restaurants (Telefonnummer der Stammdaten, D3) ergibt keinen Kundeneintrag und keinen Treffer bei der Suche; Auskunft und Löschung schließen sie nicht aus (D4) — geprüft
- [x] Zwei-Tenant-Test: zwei Restaurants mit verschiedener Vorwahl, kein Treffer über die Grenze — geprüft
- [x] Nachtrag in ADR 0066; `pnpm demo` um einen Schritt erweitert — geprüft
- [x] `pnpm check:throwaway` grün, Prüfung ohne offene Blocker — geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte und Sirat-Fragen finden |
| 2 | Jarvis mit Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-compliance` | Tests zuerst: Schlüsselregel, Migration, Zwei-Tenant |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` | unabhängige Prüfung: Code, Migration, Mandantentrennung, Löschweg und Auskunft |

## Schritte

Vom `planner` erzeugt; siehe Arbeitszyklus.

## Arbeitszyklus

**Abkürzung:** Die Planfreigabe gilt pauschal durch Sirats Ansage vom 2026-12-11 („mach weiter mit den anderen Paketen …“); der Inhalt stammt aus der Studio-Übergabe (`retell-ai/flow/bestellung/uebergabe.md`, freigegeben 2026-12-04). Risiko: ein Planfehler fällt erst in der Prüfung auf.

- [x] 1 · Planen — Plan des `planner` (S1–S4, Formular S5 entfällt), **Sirat hat freigegeben** am 2026-12-11 (pauschal, Fragen D1–D5 am selben Tag beantwortet)
- [x] 2 · Testen zuerst — Schlüsselregel (7 rot) und Kern-DB-Tests (15 rot: Befehl fehlte) vor dem Bau; Tests des Betreiber-Befehls und die Nachträge aus der Prüfung ohne beobachteten Rotlauf
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` ohne Vorwissen; ein Blocker (Zwei-Tenant-Test der neuen Spaltenrechte) behoben, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün; `pnpm demo:voice:throwaway` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-14 (Konsolen-Vorführung auf `main`, ohne echtes Gespräch und ohne Tablet)

## Braucht von Sirat

Angefragt und entschieden am 2026-12-11. Sirat: „A2 wie empfohlen“ — D1 = A2, D2 bis D5 wie vorgeschlagen.

- **D1 · Woher kommt die Ortsvorwahl?** Nirgends festgelegt; einziger Hinweis AP-039 („Ortsvorwahl als Einstellung je Restaurant; Server ergänzt sie“). (A) neue Einstellung je Restaurant, vom Inhaber im Kontakt-Formular gepflegt, Vorschlag aus der Restaurant-Telefonnummer · (A2) wie A, aber zunächst ohne Formular, Wert per Befehl · (B) aus der Restaurant-Telefonnummer ableiten — brüchig, eine Handynummer ergäbe eine falsche Vorwahl und damit fremde Treffer · (C) keine Vorwahl, E16 entfällt. **Empfehlung: A** (oder A2 für den schnellen Weg).
- **D2 · Umstellen alter Schlüssel:** Die Migration kennt die Vorwahl nicht (sie ist beim Ausrollen leer und gehört nicht ins öffentliche Repo). Vorschlag: Das Setzen der Vorwahl stellt die Schlüssel dieses Restaurants in derselben Transaktion um; Abnahmekriterium entsprechend umformulieren.
- **D3 · Welche ist „die eigene Nummer“ (Q104)?** Vorschlag: vorerst die Restaurant-Telefonnummer aus den Stammdaten; eigene Angabe erst, wenn AP-001 zeigt, dass die umgeleitete Nummer abweicht. Q104 in `open-questions.md` anlegen.
- **D4 · Reichweite von „keine Nummer“:** Vorschlag: kein Kundeneintrag und kein Treffer bei Tablet- und KI-Suche, aber Auskunft und Löschung schließen die eigene Nummer nicht aus.
- **D5 · Doppelte Einträge beim Umstellen** („23125077“ und „+49 30 23125077“ gibt es beide): Vorschlag: der mit der jüngeren Einwilligung bleibt, Bestellungen werden umgehängt, der ältere wird über den Löschweg entfernt.

## Ergebnis

Abgeschlossen am 2026-12-14: Sirat hat die Vorführung bestätigt (`pnpm demo:voice:throwaway`).

- **Entstanden:** `phoneKeyOf` mit Ortsvorwahl (`packages/schemas/src/phone-key.ts`), Regel je Restaurant samt eigener Nummer (`packages/core/src/phone-key-rule.ts`) in Merken, Suche, Auskunft und Löschung, Befehl `setTenantAreaCode` mit Umstellen und Zusammenführen, Betreiber-Befehl `pnpm tenant:area-code`, Migration 0061, Schritt in `pnpm demo`, Nachtrag ADR 0066, Q93 erledigt, Q104 und Q115 neu.
- **Funde der Prüfung, eingearbeitet:** Zwei-Tenant-Test der neuen Spaltenrechte; Sperren `for no key update`/`for share` gegen Verklemmung mit dem Löschweg; Sortierung im SQL; jüngste Bestellung geht beim Zusammenführen mit; Tests für Kette, Gleichstand, erneutes Merken, Zusammenführen bei zwei Restaurants.
- **Offen:** kein Nebenläufigkeitstest (Setzen parallel zu Bestellung oder Löschfrist); vor dem Setzen unter der eigenen Nummer gemerkte Einträge bleiben bis zur Frist; „4930 …“ ohne + trifft „+49 30 …“ nach dem Setzen nicht mehr; Österreich (Vorwahl 1) nicht abgedeckt; Q115 (Anwalt).
- **Folge-Scheibe:** Feld „Ortsvorwahl“ im Inhaber-Bereich (D1 = A2) — **später**, wenn weitere Restaurants dazukommen (Sirat 2026-12-14). Bis dahin setzt der Betreiber die Vorwahl; Pflichtschritt in der [Onboarding-Checkliste](../onboarding-checkliste.md).

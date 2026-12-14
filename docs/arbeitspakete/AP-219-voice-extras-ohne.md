# AP-219 · Anrufmanager KI V8: Extras und „ohne“ am Telefon

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-11 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-11
- **Phase:** Sichern
- **Rang:** 2.99561 — Nutzen: am Telefon dasselbe bestellen können wie im Laden
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-11 · **Fertig am:** 2026-12-14

## Ziel

> Als Anrufer will ich Extras dazu bestellen und Zutaten weglassen können, damit ich am Telefon dasselbe bestellen kann wie im Laden.

Die Prüf-Funktion `check_menu_item` nennt Extras und abwählbare Zutaten als Kandidaten mit Kennung und fragt bei Mehrdeutigkeit nach, statt zu raten. Danach nimmt `quote_order` `option_ids` und `removed_ingredient_ids` an; Preise, Pflichtgruppen und Grenzen rechnet allein der Server über denselben Weg wie die Annahme. Die Zusammenfassung nennt Extras und „ohne“. Die Retell-Vorlage bekommt die neuen Argumente und Texte (Version 3), nur im Repo.

**Vorführung** (nur bei Code): In `pnpm demo` (Abschnitt Telefonbestellung) bestellt die KI eine Pizza mit Extra und „ohne“; Sirat hört die Zusammenfassung mit beidem und sieht die Bestellung mit Aufpreis vom Server in der Annahme.

## Einordnung

- **Berührt:** [FEST] Regeln 3 und 5 (ein Eingang, Preise nur vom Server) — eingehalten, nicht geändert · [STACK] Retell hinter `VoiceProvider` · [OFFEN] Q17 (Allergene am Telefon), Q88 (Allergene zu Extras)
- **Business Brain:** keine Zahl nötig; Inhalt aus der Studio-Übergabe (`retell-ai/flow/bestellung/uebergabe.md`, K6, K23)
- **Nicht Teil dieses Pakets:** Freitext-Notizen der KI (`note`, `order_note`), Gesprächsende `call_ended`, tägliche Läufe und Meldearten (V11), `phone_key` und Kundeneintrag (V9), Kombis (V12), Wunschpizza und Beläge (V13), Hochladen zu Retell

## Abnahmekriterien

- [x] `check_menu_item` ordnet gesprochene Extras und „ohne“ eindeutig zu oder fragt mit Kandidaten und Kennungen nach; fremde Kennungen enden bei einer Person — geprüft
- [x] `quote_order` nimmt `option_ids` und `removed_ingredient_ids` an; Aufpreis, Ausgleich, Pflichtgruppen und Grenzen kommen allein aus der Rechnung des Kerns — geprüft
- [x] Zwei-Tenant-Test: Kennungen eines anderen Restaurants werden nicht angenommen — geprüft
- [x] Nach dem Ja legt `create_order` die Bestellung mit Extras und „ohne“ an; eine Wiederholung legt keine zweite an — geprüft
- [x] Die Zusammenfassung nennt Extras und „ohne“ und bleibt in der Längengrenze — geprüft
- [x] Allergen-Satz nach K23: nur „keine Angabe“, nie „frei von“ — geprüft
- [x] Vorlage Version 3: neue Argumente und Texte, Prüfliste und Kanten-Prüfstand decken sie ab; Nachtrag in ADR 0068 — geprüft
- [x] `pnpm check:throwaway` grün, `pnpm demo` Telefonbestellung grün — geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skill `fluvo-voice` | Plan in Schritten |
| 2 | `tdd-guide` + Skills `fluvo-voice`, `fluvo-core-domain` | Tests zuerst, dann Bau |
| 3 | `code-reviewer`, `voice-integrator`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer` | unabhängige Prüfung ohne Vorwissen |

## Schritte

1. Plan durch `planner`.
2. Tests zuerst, dann Bau, Prüfung, `pnpm check:throwaway`.
3. Commit, Zweig `feat/ap-219-voice-extras-ohne`, Pull Request.

## Arbeitszyklus

- [x] 1 · Planen — Plan des `planner` in vier Schritten (Prüfung Artikel, Angebot, Vorlage v3, Vorführung); **Abkürzung:** Planfreigabe pauschal durch Sirats Ansage vom 2026-12-11 („mach weiter mit den anderen Paketen …“), Inhalt aus der von Sirat freigegebenen Studio-Übergabe (2026-12-04)
- [x] 2 · Testen zuerst — Tests zu Zuordnung, Rückfragen, fremden Kennungen, Zwei-Tenant, Angebot, Zusammenfassung und Vorlage v3 zuerst rot
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer` (dreimal), `voice-integrator`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer` ohne Vorwissen; drei Blocker (Endlosschleife, stilles Verschlucken, „doppelt Käse“) behoben, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün, Telefon-Vorführungen grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-14 (Konsolen-Vorführung auf `main`, ohne echtes Gespräch und ohne Tablet)

## Braucht von Sirat

- Vorführung und Merge: erledigt (2026-12-12 gemergt, 2026-12-14 vorgeführt).
- **Wartet auf** den Anwalt (Q120): Ist ein vorgelesenes „ohne Nüsse“ eine Allergen-Aussage? Heute liest die Zusammenfassung jede abgewählte Zutat mit „ohne“ vor (Befund `compliance-guard`).
- Entscheidung: „ohne“ geht nur für Zutaten, die an der Karte gepflegt sind; sonst sagt die KI, dass sie es nicht findet. Reicht das ohne Notizen für den Piloten? **Nein (Sirat 2026-12-14):** Was die Karte nicht kennt, kommt in die Notiz, mit dem Vermerk, dass der Preis von Hand zu rechnen ist → [AP-226](AP-226-voice-notizen.md).
- Abweichung von K23 bestätigen: Die Allergen-Sätze stehen als feste Sätze im Prompt, ohne „Soll ich Sie verbinden?“, bis es ein Durchstell-Werkzeug gibt. **Bestätigt (Sirat 2026-12-14)**; mit dem Durchstellen kommt „Soll ich Sie verbinden?“ dazu, Pflicht vor echten Gästen (AP-230).

## Ergebnis

Abgeschlossen am 2026-12-14, Vorführung von Sirat bestätigt (`pnpm demo:voice-order:throwaway`): `check_menu_item` ordnet Extras und „ohne“ zu oder fragt nach (`ask_extra`), `quote_order` nimmt die Kennungen an, die Zusammenfassung nennt beides, Vorlage v3 (nur im Repo), Nachtrag ADR 0068, Vorführung in `pnpm demo:voice-order`. Draußen: Notizen, Allergen-Argument in F1 (nach Q17), Stückpreis aus `found` entfernen (E29, eigene Scheibe). Ungeprüft: Verhalten des Sprachmodells bei Retell (Web-Call).

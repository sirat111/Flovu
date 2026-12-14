# AP-227 · Anrufmanager KI: Gerichte auch mit „die“ oder „eine“ finden

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Vorschlag Jarvis (Fund aus AP-220), dazu ein Satz von Sirat 2026-12-14
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Sirat 2026-12-14
- **Phase:** —
- **Rang:** 2.995955 — Notwendigkeit: so reden Gäste; ohne das scheitern schon einfache Sätze im Web-Call
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-14 · **Fertig am:** 2026-12-14

## Ziel

> Als Anrufer will ich „die Margherita“ oder „eine Cola“ sagen können, damit die KI mein Gericht findet.

`check_menu_item` sucht das Wort „die“ heute im Gerichtsnamen mit und antwortet dann `not_found`. Die Suche nach Kombis lässt solche Wörter schon weg.

**Vorführung:** In `pnpm demo:voice` fragt die KI nach „die Margherita“ und „eine Limonade“ und bekommt das richtige Gericht.

## Einordnung

- **Berührt:** [FEST] Regeln 5, 9 · `packages/core/src/check-menu-item.ts`, `combo-lookup.ts`, Sätze in `packages/modules/voice/src/speech/`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Retell-Vorlage (arbeitet die Sitzung zu AP-210 V4.5b), Suche am Tablet, Mengen aus „eine“ ableiten

## Abnahmekriterien

- [x] „die Margherita“, „eine Cola“, „den Salat“ finden dasselbe wie der Name allein
- [x] Eine Suche ohne diese Wörter liefert dasselbe wie vorher; ein Gericht, dessen Name selbst so beginnt („Die Scharfe“), bleibt auffindbar
- [x] Nur „eine“ allein findet nichts („die“ trifft wie bisher ein Gericht, das so beginnt); der Vorrang Gericht vor Kombi bleibt
- [x] Eine Wortliste für Gerichte und Kombis, keine zweite
- [x] Neuer Satz: „Das Angebot gilt gerade leider nicht. Möchten Sie die Gerichte zum normalen Preis?“ (Sirat 2026-12-14)
- [x] Zwei-Tenant-Test bleibt grün; `pnpm check` grün
- [x] Sirat hat die Vorführung bestätigt (2026-12-14)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide`, `fluvo-voice` | Tests zuerst |
| 2 | `code-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |

## Schritte

1. Rote Tests für die Suche mit Artikel und für den Satz.
2. Gemeinsame Wortliste, Suche ohne Artikel nur als zweiter Versuch.
3. Vorführung erweitern, Prüfung, Pull Request.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-14
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 6 Fälle „Artikel vor dem Namen“
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-14 (17.127 Unit-, 6.917 Datenbank-Tests); `pnpm audit --prod`: drei Meldungen (zwei mittel, eine niedrig), keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat das Ergebnis am 2026-12-14 bestätigt; Doku nachgezogen

## Braucht von Sirat

Nur noch das Mergen.

## Ergebnis

Findet die Suche mit dem gesagten Namen nichts, sucht der Server ohne die Wörter davor. `pnpm demo:voice` zeigt beide Beispiele.

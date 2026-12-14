# AP-226 · Anrufmanager KI: Unbekannte Extras und „ohne“ als Notiz

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Auftrag Sirat (2026-12-14, Durchsicht der offenen Fragen aus AP-219)
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.99599 — Nutzen: der Gast bekommt seinen Wunsch auch dann, wenn die Karte die Zutat nicht kennt
- **Epic:** AP-192
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Anrufer will ich eine Zutat dazu oder weg bestellen können, auch wenn sie nicht an der Karte gepflegt ist, damit mein Wunsch in der Küche ankommt.

Heute sagt die KI, dass sie die Zutat nicht findet, und der Wunsch fällt weg. Künftig kommt er als Notiz an das Gericht, mit dem Vermerk, dass ein Mensch den Preis prüft.

**Vorführung:** Eine Telefonbestellung mit unbekanntem Extra und unbekanntem „ohne“; beides steht in der Zusammenfassung, in der Annahme und auf dem Bon, mit dem Vermerk zum Preis.

## Entscheidungen

- **Notiz statt Absage (Sirat 2026-12-14):** Lässt sich eine Zutat nicht als Extra oder „ohne“ zuordnen, kommt sie in die Notiz. Dort steht, dass der Preis von Hand zu rechnen ist. Das ändert die Regel aus FA-01 (2026-09-23) „kostenpflichtige Wünsche nie in die Notiz“ für unbekannte Zutaten; was die Karte kennt, bleibt ein bepreistes Extra.
- **Ansage zum Preis (Sirat 2026-12-14: „Ja, ansagen“):** Vor dem Ja sagt die KI, dass ein unbekanntes Extra noch zur Summe dazukommen kann. Vorschlag: „Die Ananas gebe ich als Notiz weiter. Falls sie extra kostet, kommt das noch zur Summe dazu.“ Einen Betrag nennt sie nie. Bei „ohne“ entfällt der Satz, weil Weglassen nicht billiger macht (Q62).

## Einordnung

- **Berührt:** [FEST] Regeln 3, 5, 8 (der Server rechnet, die KI nennt nie einen Preis für die Notiz) · FA-01, FA-06 · ADR 0046/0048 (Gesamtpreis von Hand), ADR 0068 · Studio E29, P2, P8
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Wunschpizza (V13), Zusagen zu Allergenen

## Abnahmekriterien

- [ ] Zuerst sucht der Server in der Karte; nur was er sicher nicht findet, wird Notiz. Ein bekanntes Extra landet nie in der Notiz
- [ ] Die Zusammenfassung liest die Notiz vor; angelegt wird genau das Bestätigte
- [ ] Bei einem unbekannten Extra hört der Gast vor dem Ja, dass der Preis noch dazukommen kann; bei „ohne“ nicht
- [ ] Annahme und Bon zeigen deutlich „Preis prüfen“, auch beim Notdruck (AP-229)
- [ ] Der Vermerk kommt vom Server, nicht vom Sprachmodell; Notiztext in fester Länge und ohne Steuerzeichen
- [ ] Die KI sagt nichts über Allergene zu und schreibt keinen gesundheitlichen Grund in die Notiz
- [ ] Notiztext nie in Log, Ereignis oder Fehlermeldung; Löschweg und Auskunft erfassen ihn; Zwei-Tenant-Test
- [ ] `pnpm check` grün, Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `fluvo-voice`, `fluvo-core-domain` | Plan, Merkmal „Preis prüfen“ |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `compliance-guard`, `voice-integrator`, `tenant-isolation-guard`, `react-reviewer` | Prüfung ohne Vorwissen |

## Schritte

Folgt vom `planner`.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Planfreigabe und Code-Ansage.

## Ergebnis

—

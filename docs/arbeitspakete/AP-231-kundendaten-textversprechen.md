# AP-231 · Kundendaten: Texte sagen, was beim Löschen wirklich geschieht

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis (Befund der Datenschutz-Prüfung von AP-221)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-14 („Ja, nachbauen“, übermittelt durch die Sitzung „KI Telefonsystem Stand“)
- **Phase:** Sichern
- **Rang:** 2.995945 — Risiko: Der Inhaber gibt Kunden falsche Auskunft über gelöschte Daten
- **Epic:** —
- **In Arbeit seit:** 2026-12-14 · **Fertig am:** 2026-12-28

## Ziel

> Als Inhaber will ich auf der Seite „Kundendaten“ lesen, was beim Löschen wirklich geschieht, damit ich einem Kunden richtig Auskunft gebe.

**Vorführung:** Eine Bestellung löschen, das Blatt lesen, danach den Beleg im Protokoll öffnen: Dort steht „Kundendaten gelöscht“.

## Einordnung

- **Berührt:** [FEST] nichts · [STACK] [ADR 0062](../decisions/0062-sicherung-zugang-ort-zeitplan.md) (Aufbewahrung), [ADR 0066](../decisions/0066-kundeneintrag-und-loeschweg.md) Abschnitte 4 und 7, beide unverändert · [OFFEN] Q10 (Fristen; der Text nennt deshalb keine Zahl)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Löschungen als Einträge im Inhaber-Protokoll; Vermerk auf dem Nachdruck; Vermerk in den Listen „Heute“ und „Erledigt“; Aufbewahrung der Sicherungen; die Angabe „10 Jahre“

## Befund

| Text heute | Wirklichkeit | Vorschlag |
|---|---|---|
| „Die Belege bleiben und zeigen ‚Kundendaten gelöscht‘“ | Der Server liefert `customer_data_erased`, in `apps/` liest es niemand. Das Detailblatt lässt den Kundenblock ohne Hinweis weg. | Anzeige nachbauen, wie in ADR 0066 Abschnitt 4 entschieden |
| „Auch aus den Sicherungen“ unter „Wird gelöscht“ | Sicherungen laufen nur ab; nach einem Rückspielen wird über das Löschregister erneut gelöscht. | Unter „Bleibt“: „Kopien in älteren Sicherungen, bis diese ablaufen. Wird eine zurückgespielt, wird erneut gelöscht.“ |
| „Im Protokoll steht die Löschung“ und „… der Widerruf“ | Beides steht im Ereignis-Log, die Seite „Protokoll“ zeigt diese Arten nicht. | „flovu hält fest, dass gelöscht wurde, ohne Personendaten.“ und „flovu hält den Widerruf fest, ohne Personendaten.“ |

## Abnahmekriterien

- [x] Eine Bestellung mit gelöschten Kundendaten zeigt im Detailblatt der Annahme und in der Lese-Ansicht des Inhabers „Kundendaten gelöscht“, auch wenn der Kundenblock leer mitkommt; sonst steht es nirgends.
- [x] „Wird gelöscht“ nennt keine Sicherungen; „Bleibt“ nennt sie in beiden Löschblättern, auch wenn es keine Bestellung gibt.
- [x] Die Erfolgsmeldung nennt die Sicherungen ebenso.
- [x] Kein Text verspricht einen Eintrag auf der Seite „Protokoll“.
- [x] App und Prototyp tragen dieselben Texte.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `fluvo-design-system`, `fluvo-compliance` | Bauvorgaben |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `compliance-guard` | Prüfen ohne Vorwissen |

## Schritte

1. Prototyp: Texte und Beispiel-Beleg 0344 (entworfen, Zustände „Alles löschen?“, „Nur Eintrag löschen?“, „Gelöscht“ und im Protokoll „Bestellung · Kundendaten gelöscht“).
2. Rote Tests: `detail-content`, `OwnerOrder`, Löschblätter und Erfolgsmeldung.
3. `detail-content.tsx`: das Merkmal statt des Kundenblocks. `CustomerDataSheets.tsx`, `CustomerDataPanels.tsx`: Texte.
4. Prüfen, `pnpm check:throwaway`, Pull Request.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-14
- [x] 2 · Testen zuerst — sechs Tests rot: fehlende Anzeige, falsche Texte
- [x] 3 · Bauen — Tests grün
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect`, `compliance-guard` ohne Vorwissen; Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün; Browser-Test der Seite samt axe grün (8 von 8)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am 2026-12-28 bestätigt

## Braucht von Sirat

- Beantwortet 2026-12-14: Anzeige nachbauen, Texte zu Sicherungen und Protokoll berichtigen.
- Sonst nichts mehr.

## Ergebnis

Das Detailblatt (Übersicht, „Heute“, Lese-Ansicht des Inhabers) zeigt „Kundendaten gelöscht“. Beide Löschblätter nennen die Sicherungen unter „Bleibt“, die Erfolgsmeldung ebenso; das Blatt liest „Bleibt“ beim Öffnen mit vor. Kein Text verweist mehr auf die Seite „Protokoll“. Der Browser-Test löscht am echten Server und öffnet danach den Beleg.

Bleibt offen: Löschungen stehen nicht auf der Seite „Protokoll“; Listen und Nachdruck tragen keinen Vermerk. Die Lese-Ansicht des Inhabers zeigte den Vermerk am 2026-12-28 auch im Browser (einmalig durchgespielt); dauerhaft prüft sie nur der Komponententest.

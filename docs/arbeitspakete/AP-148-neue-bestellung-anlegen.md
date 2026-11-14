# AP-148 · Neue Bestellung: Anlegen, Senden und Sperrgründe herauslösen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S8)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.80 — Notwendigkeit: bringt die längste Funktion der Seite „Neue Bestellung“ unter 600 Zeilen
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Annahme-Kraft will ich, dass Anlegen, Senden und Sperrgründe der Seite „Neue Bestellung“ eigene, einzeln prüfbare Teile sind, damit die Seite nur noch verdrahtet und Änderungen am Sendeweg klein bleiben.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt; Idempotenz-Schlüssel, Inhalt der Anfrage und Schutz vor doppeltem Senden bleiben unverändert in `use-create-order.ts` und `order-draft.ts`)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** sichtbare Texte, Verhalten; ob „Bestellung anlegen“ bei gescheiterter Vorschau gesperrt sein soll (Q89)

## Abnahmekriterien

- [x] Sperrgründe, Mindestwert-Prüfung und Sende-Optionen sind reine Funktionen, Senden und Anlegen ein eigenes Modul, jeweils außerhalb von `apps/web-staff/src/new-order/NewOrderPage.tsx`
- [x] Die längste Funktion in `NewOrderPage.tsx` liegt unter 600 Zeilen (955 → 595, Komplexität 116 → 51)
- [x] DOM, Fokus und gesendete Anfragen sind in 87 Zuständen alt gegen neu gleich
- [x] Kein bestehender Test wurde geändert
- [x] Prüfkette grün (CI des Pull Requests)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent | heutiges Verhalten mit Tests festhalten, dann herauslösen |
| 2 | `code-reviewer`, `react-reviewer` | Prüfung ohne Vorwissen, getrennt nach Sendeweg und Darstellung |
| 3 | Jarvis | Prüfkette, Pull Request |

## Schritte

1. Vorhandene Tests grün laufen lassen; wo Verhalten ungetestet ist, zuerst einen Test dafür.
2. Herauslösen, Größenwerte neu messen.
3. Prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Scheibenplan im Epic AP-138; Sirat: „jetzt als Epic“ (2026-11-13)
- [x] 2 · Testen zuerst — 63 neue Tests (14 über die Oberfläche: Inhalt und Schlüssel der Anfrage, Schlüssel bei Wiederholung und neuem Entwurf, Doppeltipp, jeder Sperrgrund; 49 Einheitentests der reinen Funktionen); die über die Oberfläche zuerst am alten Code grün, elf absichtliche Fehler alle erkannt
- [x] 3 · Bauen — herausgelöst nach `create-block.ts`, `create-actions.ts`, `CreateSheet.tsx`, `DraftSheets.tsx`, `DraftActions.tsx`, `CustomerPanel.tsx`, `customer-edits.ts`, `ticket-lines.ts`; bestehende Tests unverändert grün
- [x] 4 · Prüfen — zwei unabhängige Prüfungen ohne Vorwissen (Sendeweg; Darstellung, Hooks, Fokus): keine Verhaltensänderung, keine Blocker
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün; ein einmaliger Ende-zu-Ende-Ausfall (Positionsblatt bei offener Bildschirmtastatur) war nicht reproduzierbar und gilt als Wackler
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.
- Q89 entscheiden: „Bestellung anlegen“ bei gescheiterter Vorschau sperren oder weiter den Server entscheiden lassen (angefragt 2026-11-13).

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** unter `apps/web-staff/src/new-order/` die reinen Funktionen für Sperrgründe, Mindestwert und Sende-Optionen in `create-block.ts`, Senden, Anlegen, Erneut-Versuchen und die Knöpfe der Rückfrage in `create-actions.ts`, dazu `CreateSheet.tsx` (Rückfrage-Blatt), `DraftSheets.tsx` (Blatt-Kette), `DraftActions.tsx` (Knöpfe am Zettel), `CustomerPanel.tsx` und `customer-edits.ts` (Schritt „Kunde“), `ticket-lines.ts` (Zettelzeilen); 63 neue Tests.
- **Größe:** längste Funktion von `NewOrderPage.tsx` 955 → 595 Zeilen, Komplexität 116 → 51.
- **Offen:** Text einer Ablehnung am Ort nur locker geprüft; Verbindungsverlust bei offener Rückfrage ohne Test; zwei Einheitentests prüfen eine von außen nicht sichtbare Reihenfolge; fünf schon vorher ungenutzte Importe in `NewOrderPage.tsx`; der Wackler im Positionsblatt.
- **Altverhalten, unverändert:** Scheitert die Vorschau, ist „Bestellung anlegen“ nicht gesperrt, der Server entscheidet — Produktfrage Q89.

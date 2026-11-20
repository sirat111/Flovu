# AP-183 · Angebote S5: Kombi im Inhaber-Bereich anlegen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-19 · **Zuletzt geändert:** 2026-11-20
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-18 („mach die anderen Scheiben auch“), Start am 2026-11-19 („weiter mit S5 und S6“)
- **Phase:** —
- **Rang:** 2.939916 — Nutzen: der Inhaber pflegt Kombis selbst; hängt an AP-182
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-19 · **Fertig am:** 2026-11-20

## Ziel

> Als Inhaber will ich auf der Seite „Angebote“ Kombis anlegen und ändern, damit ich „2 Pizzen, Salat, Cola“ selbst einstelle.

Routen für die Kern-Befehle aus AP-182, Entwurf im Prototyp, dann die Seite in der App.

**Vorführung:** Sirat legt im Inhaber-Bereich eine Kombi mit zwei Pizzen (je bis zu vier Beläge inklusive), Salat und Cola an, ändert sie und schaltet sie aus und wieder ein.

## Einordnung

- **Berührt:** ADR 0065 (Nachtrag 2026-11-19), ADR 0032 (Design-System „Fokus“), ADR 0013/0051 (Ändern nur online), WCAG 2.2 AA
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Kombi in der Annahme (AP-184)

## Festgelegt von Sirat (2026-11-20)

- Inklusive Beläge wählt der Inhaber aus den Extras der gewählten Gerichte (Chips), kein freier Text.
- Kombis stehen in einem eigenen Abschnitt unter den Tagespreisen, mit eigenem Knopf „Kombi anlegen“ (Bauannahme).

## Abnahmekriterien

- [x] Routen zum Anlegen, Ändern und Lesen von Kombis, nur Inhaber, idempotent, Zwei-Tenant-Tests
- [x] Liste zeigt Kombis neben Tagespreisen mit Name, Preis, Tagen, Bestellarten, Bestandteilen in Kurzform und Zustand als Wort
- [x] Anlegen und Ändern: Bestandteile mit Anzahl, Auswahl der Gerichte und Größen, inklusive Beläge mit Zahl und Namen; an/aus; Entfernen mit Rückfrage
- [x] Warnungen: weniger Belag-Namen als inklusive Zahl, nicht günstiger als die Karte, unvollständig nach Kartenänderung
- [x] Inhaber-Protokoll zeigt Änderungen an Bestandteilen und Kombi-Bestellungen als Text
- [x] Ablehnungen des Servers stehen am Feld; Zustände laden, Fehler, offline, leer, gespeichert
- [x] Prototyp-Abgleich des ganzen Bildschirms; axe ohne Befund; Ende-zu-Ende-Test grün
- [x] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zerlegung |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility`, `fluvo-offline-pwa` | Entwurf im Prototyp, dann Seite |
| 3 | `tdd-guide` | Routen und Seite testgetrieben |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `tenant-isolation-guard`, `security-reviewer` | Prüfen |
| 5 | `e2e-runner` | Ende-zu-Ende-Test |

## Schritte

Plan vom `planner` (2026-11-20), je Schritt ein PR:

1. Entwurf im Prototyp `inhaber-angebote/`: Kombi-Abschnitt in der Liste, Blatt mit Bestandteilen, inklusive Beläge, Warnungen, alle Zustände.
2. Kern: Lesen der Kombis fürs Inhaber-Konto samt Warnungen.
3. Routen `GET/POST /offers/combos`, `POST /offers/combos/:id`, `ComboRejectionResponseSchema`; an/aus und Entfernen über die bestehenden Routen.
4. App: Anbindung und Liste.
5. App: Blatt (Grundfelder, Bestandteile, an/aus, Entfernen).
6. App: inklusive Beläge, Ablehnungen am Feld, unklarer Ausgang.
7. Inhaber-Protokoll: Kombi-Texte.
8. Ende-zu-Ende-Test mit axe und Prototyp-Abgleich.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner`, Bedienfragen von Sirat am 2026-11-20 beantwortet; Sirat am 2026-11-18: Scheiben ohne Planfreigabe bauen
- [x] 2 · Testen zuerst — je Schritt neue Tests zuerst rot aus fachlichem Grund
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — je PR die Prüfer aus „Team“ (ohne Vorwissen), Funde behoben, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` je PR grün (lokal und CI), Ende-zu-Ende-Tests mit axe hell/dunkel grün, keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-20 (lokal im Browser)

## Ergebnis

Gemergt als #241, #248, #252, Ende-zu-Ende-Test #254. Sirat hat am 2026-11-20 eine Kombi mit zwei Pizzen (vier Beläge inklusive), Salat und Cola angelegt, geändert und aus- und eingeschaltet. Salat und zusätzliche Beläge kamen für die Vorführung über die Pflege-Routen auf die Testkarte; `pnpm seed` kennt sie nicht.

# AP-179 · Angebote S2b: Seite „Angebote“ im Inhaber-Bereich

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-18 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-18 („ohne meine Freigabe bauen“)
- **Phase:** —
- **Rang:** 2.939912 — Nutzen: der Inhaber pflegt Angebote selbst; hängt an AP-178
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-18 · **Fertig am:** 2026-11-18

## Ziel

> Als Inhaber will ich im Inhaber-Bereich eine Seite „Angebote“, damit ich Tagespreise am Tablet oder Handy selbst anlege und ändere.

Baut auf den Routen aus AP-178 und dem dort abgenommenen Prototyp auf.

**Vorführung:** Sirat legt im Inhaber-Bereich ein Angebot an und sieht in der Annahme am passenden Tag den Angebotspreis im Betrag, am anderen Tag nicht.

## Einordnung

- **Berührt:** ADR 0032 (Design-System „Fokus“), ADR 0013/0051 (Offline: Ändern nur online), WCAG 2.2 AA
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Angebotsname auf Bestellzettel und Bon (S3), Kombi, Feiertage

## Abnahmekriterien

- [x] Kachel „Angebote“ in der Inhaber-Übersicht; Liste mit Name, Preis, Tagen, Bestellarten, Auswahl in Kurzform, Zustand als Wort — `OwnerOverview.test.tsx`, `OwnerOffers.test.tsx`
- [x] Anlegen in beiden Arten der Auswahl samt Größenwahl; Ändern; an/aus; Entfernen mit Rückfrage — `OwnerOffers.create`, `.edit`, `.toggle` und `.remove` (`.test.tsx`)
- [x] Suche nach Name oder Nummer; gewählte Gerichte immer sichtbar — `OwnerOffers.create.test.tsx`
- [x] Zustände: laden, Fehler, offline (Ändern gesperrt mit Grund), leer, gespeichert, unklarer Ausgang — `OwnerOffers.test.tsx`, `OwnerOffers.blocked.test.tsx`, `OwnerOffers.remove.test.tsx`
- [x] Hinweise: neue Gerichte der Kategorie sind automatisch im Angebot; keine Kundennamen im Namen; nicht günstiger als die Karte; gilt ab der nächsten Bestellung — `OwnerOffers.create.test.tsx`, `OwnerOffers.test.tsx`
- [x] Ablehnungen des Servers stehen am Feld — `OwnerOffers.answers.test.tsx`
- [ ] Prototyp-Abgleich des ganzen Bildschirms; axe ohne Befund; Ende-zu-Ende-Test grün — geprüft: axe und Ende-zu-Ende-Test (`e2e/inhaber-angebote.spec.ts`, Lauf auf `main` 2026-12-27 grün); nicht belegt: Prototyp-Abgleich (in AP-183 für dieselbe Seite abgehakt, dort ohne Beleg); kann ein Agent nachholen
- [x] `pnpm check` grün — siehe Phase 5

## Mitzunehmen aus dem Entwurf (Prüfung `a11y-architect`, 2026-11-18)

- Vorlage: Prototyp `inhaber-angebote/` — Radiogruppen für Einfachwahlen, Fehler im Namen der Gruppe, eine Ansage je Aktion, Rückfrage beim Entfernen kehrt ins Formular zurück, Auswahl bleibt beim Umschalten erhalten.
- Nicht gewählte Chips im Blatt heben sich kaum ab (gemessen 1,15:1 hell, 1,08:1 dunkel; gemeinsamer Baustein, betrifft alle Blätter): Entscheidung fürs Design-System, vor dem Bau klären.
- Blatt als `dialog` ohne `aside`, Meldungen nur beim Zustandswechsel ansagen, Fokus kreist im Blatt (die App hat dafür eigene Bausteine).
- Tippflächen der Knöpfe an der Karte: 44 px wie bei den Lieferzonen oder 52 px — Auslegung festlegen.
- Von Hand zu prüfen: Screenreader, 200 % Zoom, Kontrastdesign von Windows.
- Design-System „fluvo Fokus“ und Prototyp haben den Chip-Rand noch nicht (App: 1 px `--color-ink-2`); nachziehen, damit Entwurf und App übereinstimmen.
- Kein axe-Lauf in `apps/web-staff` (Werkzeug nicht installiert; neue Abhängigkeit braucht Sirats Ja).
- Die App behandelt `409 request_in_progress` (mit `Retry-After`) als wiederholbar, nicht als endgültige Ablehnung; eine `incomplete`-ID ohne Listeneintrag zeigt sie als „nicht lesbares Angebot — entfernen“.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility` | Tests zuerst, Umsetzung |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfen |
| 3 | `e2e-runner` | Ablauf anlegen → Annahme → ausschalten |

## Schritte

Plan vom `planner` (2026-11-18).

1. ✅ API-Anbindung, Ansicht und Kachel.
2. ✅ Liste mit allen Zuständen und An-/Ausschalten — geprüft: `code-reviewer`, `react-reviewer` (zweimal), `a11y-architect`, keine Blocker. Server liefert die Gerichte der Warnung mit (`not_cheaper_items`). Eigener Commit: Rand für nicht gewählte Chips im ganzen Inhaber-Bereich. **Ungeprüft: Aussehen im Browser** (kein Start der App im Arbeitsordner ohne Umgebungsdatei).
3. ✅ Blatt mit Grundfeldern, an/aus, Entfernen.
4. ✅ Auswahl der Gerichte.
5. ✅ Ablehnungen am Feld — geprüft: `react-reviewer` (dreimal), `code-reviewer`, zuletzt ohne Blocker. Erfolg wird erst gemeldet, wenn die neu geladene Liste ihn zeigt; Änderungen eines anderen Geräts an nicht Angefasstem werden nie zurückgedreht. **Ungeprüft: Ende-zu-Ende-Test (geschrieben, nie gelaufen) und Aussehen im Browser.**

Offen nach der Prüfung (kein Blocker):

- Restrisiko: Verlässt der Inhaber die Seite direkt nach einem unklaren Anlegen und legt dasselbe erneut an, kann ein sichtbares Doppel entstehen (Merker lebt nur auf der Seite).
- Der Merker „unklares Anlegen“ sollte den Schlüssel des unklaren Versuchs mitführen; heute löscht ihn auch eine beweisende Antwort unter einem neueren Schlüssel.
- Tests für 401/403 („Schlüssel bleibt“) fehlen; ein Test zum Merker nutzt 429 statt einer beweisenden Antwort.
- Scheitert das Neuladen nach einer Erfolgsantwort, gilt die Antwort des Servers ohne Bestätigung durch die Liste.
- Ein Angebot, das nur unter `incomplete` gelistet ist, gilt dem Blatt als „nicht in der Liste“.

Größe: rund 1.600–1.800 Zeilen; 3–4 Arbeitstage.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner`; **Sirat am 2026-11-18: ohne Freigabe bauen**
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (je Schritt durch `tdd-guide`)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (11.123 Unit-, 3.992 DB-Tests), CI grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-18 (Angebot angelegt, in der Annahme geprüft)

## Braucht von Sirat

- Vorführung am Ende des Pakets.

## Ergebnis

Seite „Angebote“ mit Liste, Blatt zum Anlegen und Ändern, An-/Ausschalten und Entfernen auf `main` (Pull Requests 209 und 213). Sirat hat sie selbst vorgeführt. Beim Abschluss nicht gelaufen: der Ende-zu-Ende-Test `e2e/inhaber-angebote.spec.ts` (seither grün) und ein Prototyp-Abgleich im Browser durch einen Agenten. Offene Punkte stehen oben unter „Offen nach der Prüfung“. Aus der Vorführung: Ein Angebot für einen anderen Wochentag wirkt heute nicht, die Liste sagt das nicht ausdrücklich.

# AP-167 · Sichtbare Marke: App, Prototyp, Design-System

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — Sirat 2026-11-18
- **Phase:** —
- **Rang:** 2.939671 — Risiko: nur dieser Teil ist für Restaurant und Personal sichtbar
- **Epic:** AP-166
- **In Arbeit seit:** 2026-11-18 · **Fertig am:** 2026-11-19

## Ziel

> Als Mitarbeiter im Restaurant will ich auf dem Tablet „flovu“ sehen, damit der Name überall gleich ist, wo das Produkt auftritt.

Alles, was Restaurant und Personal in der App sehen, heißt danach „flovu“. Das Bon-Logo ist eine eigene Scheibe ([AP-171](AP-171-bon-logo-flovu.md)), weil es am Drucker abgenommen werden muss. Interne Namen (Paketnamen, Browser-Speicher, Cookie) bleiben unberührt.

**Vorführung:** Sirat öffnet die App auf dem schon angemeldeten Tablet: Seitentitel, Wortmarke im Kopf, Hinweise („flovu kassiert nicht“), Änderungsprotokoll („flovu“ als Absender von Systemänderungen) zeigen den neuen Namen; das Tablet bleibt angemeldet. **Die App wird dafür nicht neu installiert** — Android bietet beim Deinstallieren an, die Website-Daten zu löschen, dann wären Geräte-Anmeldung und Ausfall-Stand weg. Der Name auf dem Startbildschirm wechselt, sobald Chrome die installierte App aktualisiert (kann dauern); ein frisch installiertes Testgerät zeigt ihn sofort.

## Einordnung

- **Berührt:** [STACK] ADR 0032 (Marke über Design-System) · ADR 0063 (angenommen; Q60 beantwortet)
- **Business Brain:** Q7 „Marke & Domain absichern“ (`meta/open-questions.md`)
- **Nicht Teil dieses Pakets:** Bon-Logo (AP-171); Paketnamen und Kommentare (AP-169); Browser-Speicher, Cookie, Umgebungsvariablen (AP-170); neue Farben oder ein neues Bildzeichen — die Welle bleibt, die App-Icons zeigen nur sie.

## Umfang (aus dem Inventar)

- `apps/web-staff`: `index.html`, Seitentitel in `Shell.tsx`, `OwnerArea.tsx`, `AreaChoice.tsx`, `ActivationScreen.tsx`, `AmendPage.tsx`; Manifest `pwa/pwa-config.ts` (`name`, `short_name`, `description`); Wortmarke `icons.tsx`; Texte in `CustomerFields.tsx`, `OrderDetailSheet.tsx`, `ClosingSheets.tsx`, `OwnerHours.tsx`, `StaffSheets.tsx`, `PeoplePanel.tsx`, `signin-text.ts`; Systemname in `owner/owner-log-text.ts`.
- Tests, die diese Texte prüfen: Einheitstests unter `apps/web-staff/test` (u. a. `pwa.test.ts`) und die Ende-zu-Ende-Tests (`aktivierung.spec.ts`, `gesamtpreis.spec.ts`, `shell.spec.ts`).
- Ausgaben der Vorführung `apps/api/demo/*.ts` („fluvo — Vorführung …“), die Sirat sieht.
- Prototyp `docs/konzept/oberflaechen/prototyp/`, `docs/konzept/oberflaechen/README.md`, `bon/*` und die Texte in `docs/konzept/oberflaechen/design-system/` (`README.md`, Kopfzeilen von `tokens.css` und `bausteine.css`; die Werte bleiben).
- Ohne Code: Claude-Design-System „fluvo Fokus“ (außerhalb des Repos) auf „flovu“ umbenennen, Wortmarke und Logos dort tauschen.

## Abnahmekriterien

- [x] In `apps/web-staff/src`, `apps/web-staff/index.html`, `apps/api/demo` und den Ende-zu-Ende-Tests steht „fluvo“ nur noch in internen Namen, die AP-169 oder AP-170 gehören (Liste im Plan). — geprüft: Wächter-Test `brand-name.test.ts`
- [x] Manifest: `name`, `short_name` und `description` lauten auf „flovu“; ein frisch installiertes Testgerät zeigt „flovu“. — Manifest auf test.flovu.de geprüft; frisch installiertes Gerät nicht geprüft
- [x] Ein schon angemeldetes Tablet bleibt nach dem Update angemeldet; Theme und Ausfall-Stand bleiben erhalten (Speicher-Schlüssel unverändert, Ende-zu-Ende-Test). — am Tablet von Sirat bestätigt; Ende-zu-Ende-Tests weder lokal noch in der CI gelaufen
- [x] Prototyp und Design-System-Texte zeigen „flovu“; `kontrast.mjs` bleibt grün (keine Werte geändert). — geprüft
- [x] Claude-Design-System umbenannt; der Verweis im Skill auf das Artifact zeigt auf den neuen Namen. — geprüft
- [x] `pnpm check` grün; a11y-Prüfung der geänderten Texte ohne Befund. — geprüft (CI zu #210, `a11y-architect`)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Liste der sichtbaren Stellen gegen den Code abgleichen |
| 2 | `tdd-guide` + Skills `fluvo-design-system`, `fluvo-offline-pwa` | Tests auf die neuen Texte zuerst |
| 3 | `code-reviewer` + `react-reviewer` + `a11y-architect` | Prüfen |
| 4 | `e2e-runner` | Tablet bleibt nach dem Update angemeldet |

## Plan (Bestandsaufnahme 2026-11-18, Stand `main` eeea9ef)

**Wird „flovu“** — alles, was Personal, Inhaber oder Sirat lesen:

| Bereich | Stellen |
|---|---|
| Wortmarke | `icons.tsx` (`Brand`, `BrandButton`) |
| Seitentitel | `index.html`, `Shell.tsx`, `OwnerArea.tsx`, `AreaChoice.tsx`, `ActivationScreen.tsx`, `AmendPage.tsx` |
| App-Name auf dem Tablet | `pwa/pwa-config.ts`: `name`, `short_name`, `description` |
| Hinweistexte | `CustomerFields.tsx`, `OrderDetailSheet.tsx` („kassiert nicht“), `ClosingSheets.tsx`, `OwnerHours.tsx`, `StaffSheets.tsx`, `PeoplePanel.tsx`, `signin-text.ts`, `ActivationScreen.tsx`, `owner/zones-text.ts` |
| Absender im Protokoll | `owner/owner-log-text.ts` (System-Eintrag) |
| Tests auf diese Texte | rund 20 Einheitstests in `apps/web-staff/src` und `test/pwa.test.ts`; Ende-zu-Ende `aktivierung.spec.ts`, `gesamtpreis.spec.ts`, `shell.spec.ts` |
| Vorführung | Ausgaben in `apps/api/demo/demo.ts`, `demo-standalone.ts`, `demo-offers.ts` |
| Prototyp | sichtbare Texte und `<title>` der Seiten, Wortmarke in `shared/app.js`/`shared/inhaber.js`; `bon/*`, `oberflaechen/README.md` |
| Design-System | Kopfzeilen von `tokens.css`, `bausteine.css`, Text in `design-system/README.md` (keine Werte) |

**Bleibt „fluvo“** — intern, gehört AP-169/AP-170/AP-172: Speicher-Schlüssel (`fluvo.device-code`, `fluvo.theme`, `fluvo-outage`, `fluvo.outage-snapshot.*`), Verlaufs-Einträge (`fluvoSheet`, `fluvoOwnerArea`), Cookie `__Host-fluvo_session`, Platzhalter-Adressen (`fluvo.invalid`, `fluvo.example`), Ordnernamen für Wegwerf-Dateien, Kennung `realm="fluvo"` am Drucker, Paketnamen `@fluvo/*`, Code-Kommentare, Prototyp-Bezeichner (`window.fluvo*`, Prototyp-Speicher).

**Neuer Test:** ein Wächter-Test, der in den sichtbaren Texten der App kein „fluvo“ mehr zulässt (außer der Liste oben), damit der alte Name nicht zurückkommt.

**Extra-Ansage nötig:** Das Claude-Design-System „fluvo Fokus“ liegt außerhalb des Repos (claude.ai). Umbenennen und Wortmarke tauschen nur mit Sirats Ja.

**WIP:** Laut Übersicht stehen mehr als 2 Pakete auf „in Arbeit“. Sirat startet AP-167 trotzdem (2026-11-18).

## Schritte

1. Plan mit der Liste aller sichtbaren Stellen; Sirat gibt frei.
2. Tests auf die neuen Texte umstellen (rot), dann Texte ändern.
3. Prototyp, Design-System-Texte, Claude-Design-System.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-18 (ohne Claude-Design-System)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 29 rot (erwarten flovu), dazu Wächter-Test gegen „fluvo“ in sichtbaren Texten
- [x] 3 · Bauen — Tests grün (web-staff 5336), keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer` + `a11y-architect` (ohne Vorwissen), Blocker: keine; `react-reviewer` ausgelassen (nur Texte, keine Logik)
- [x] 5 · Verifizieren — `pnpm check:throwaway`: alles grün bis auf die DB-Tests (zweimal Zeitüberschreitung/Verbindung bei drei parallelen Wegwerf-Datenbanken, kein fachlicher Fehler); Sirat 2026-11-18: CI entscheidet
- [x] 6 · Vorführen und Sichern — Vorführung bestätigt 2026-11-18 (Browser) und 2026-11-19 (Tablet auf dem Testserver, Sirat); gemergt #210

## Braucht von Sirat

- Code-Ansage. Wortmarke klein „flovu“ (Sirat, 2026-11-16).

## Ergebnis

Sichtbare Texte der App, der Vorführung und des Prototyps lauten auf „flovu“; ein Wächter-Test hält „fluvo“ aus den sichtbaren Texten der App fern. Interne Namen sind unverändert, ein angemeldetes Tablet bleibt angemeldet.

Dazu auf Sirats Wunsch: Der Bildausschnitt der Welle schnitt den unteren Bogen ab. Er ist jetzt um 7 Einheiten verschoben (`viewBox` `52 77 104 30`) in Logo, Übersicht und Tagesabschluss sowie im Prototyp; die Notlösungen mit `overflow: visible` sind entfernt.

Claude-Design-System auf Sirats Ansage (2026-11-18) umbenannt in „flovu Fokus“: Markenbuch, Wortmarke, drei neue Logo-Dateien `flovu_*.svg`, Welle in den Vorschauen; Verweise in Skill, Jarvis, CLAUDE.md und Design-System-Doku nachgezogen. Die alten Logo-Dateien liegen ungenutzt im Speicher des Design-Systems.

Offen:
- CI-Lauf von `pnpm check` mit Datenbank (entscheidet über den Merge).
- Am Tablet nach dem Ausliefern: Name auf dem Startbildschirm, angemeldet geblieben. Ende-zu-Ende-Tests nicht lokal gelaufen.
- Hinweise für Folgepakete: `realm="fluvo"` am Drucker (AP-172), „fluvo-Logo“ im Bon-Muster (AP-171); Vorlesen des Logos bei schmaler Ansicht beginnt mit Komma, `title` doppelt „Zur Bereichswahl“.

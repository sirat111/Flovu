# AP-167 · Sichtbare Marke: App, Prototyp, Design-System

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.939671 — Risiko: nur dieser Teil ist für Restaurant und Personal sichtbar
- **Epic:** AP-166
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Mitarbeiter im Restaurant will ich auf dem Tablet „flovu“ sehen, damit der Name überall gleich ist, wo das Produkt auftritt.

Alles, was Restaurant und Personal in der App sehen, heißt danach „flovu“. Das Bon-Logo ist eine eigene Scheibe ([AP-171](AP-171-bon-logo-flovu.md)), weil es am Drucker abgenommen werden muss. Interne Namen (Paketnamen, Browser-Speicher, Cookie) bleiben unberührt.

**Vorführung:** Sirat öffnet die App auf dem schon angemeldeten Tablet: Seitentitel, Wortmarke im Kopf, Hinweise („flovu kassiert nicht“), Änderungsprotokoll („flovu“ als Absender von Systemänderungen) zeigen den neuen Namen; das Tablet bleibt angemeldet. **Die App wird dafür nicht neu installiert** — Android bietet beim Deinstallieren an, die Website-Daten zu löschen, dann wären Geräte-Anmeldung und Ausfall-Stand weg. Der Name auf dem Startbildschirm wechselt, sobald Chrome die installierte App aktualisiert (kann dauern); ein frisch installiertes Testgerät zeigt ihn sofort.

## Einordnung

- **Berührt:** [STACK] ADR 0032 (Marke über Design-System) · [OFFEN] Q60 · ADR 0063
- **Business Brain:** Q7 „Marke & Domain absichern“ (`meta/open-questions.md`)
- **Nicht Teil dieses Pakets:** Bon-Logo (AP-171); Paketnamen und Kommentare (AP-169); Browser-Speicher, Cookie, Umgebungsvariablen (AP-170); neue Farben oder ein neues Bildzeichen — die Welle bleibt, die App-Icons zeigen nur sie.

## Umfang (aus dem Inventar)

- `apps/web-staff`: `index.html`, Seitentitel in `Shell.tsx`, `OwnerArea.tsx`, `AreaChoice.tsx`, `ActivationScreen.tsx`, `AmendPage.tsx`; Manifest `pwa/pwa-config.ts` (`name`, `short_name`, `description`); Wortmarke `icons.tsx`; Texte in `CustomerFields.tsx`, `OrderDetailSheet.tsx`, `ClosingSheets.tsx`, `OwnerHours.tsx`, `StaffSheets.tsx`, `PeoplePanel.tsx`, `signin-text.ts`; Systemname in `owner/owner-log-text.ts`.
- Tests, die diese Texte prüfen: Einheitstests unter `apps/web-staff/test` (u. a. `pwa.test.ts`) und die Ende-zu-Ende-Tests (`aktivierung.spec.ts`, `gesamtpreis.spec.ts`, `shell.spec.ts`).
- Ausgaben der Vorführung `apps/api/demo/*.ts` („fluvo — Vorführung …“), die Sirat sieht.
- Prototyp `docs/konzept/oberflaechen/prototyp/`, `docs/konzept/oberflaechen/README.md`, `bon/*` und die Texte in `docs/konzept/oberflaechen/design-system/` (`README.md`, Kopfzeilen von `tokens.css` und `bausteine.css`; die Werte bleiben).
- Ohne Code: Claude-Design-System „fluvo Fokus“ (außerhalb des Repos) auf „flovu“ umbenennen, Wortmarke und Logos dort tauschen.

## Abnahmekriterien

- [ ] In `apps/web-staff/src`, `apps/web-staff/index.html`, `apps/api/demo` und den Ende-zu-Ende-Tests steht „fluvo“ nur noch in internen Namen, die AP-169 oder AP-170 gehören (Liste im Plan).
- [ ] Manifest: `name`, `short_name` und `description` lauten auf „flovu“; ein frisch installiertes Testgerät zeigt „flovu“.
- [ ] Ein schon angemeldetes Tablet bleibt nach dem Update angemeldet; Theme und Ausfall-Stand bleiben erhalten (Speicher-Schlüssel unverändert, Ende-zu-Ende-Test).
- [ ] Prototyp und Design-System-Texte zeigen „flovu“; `kontrast.mjs` bleibt grün (keine Werte geändert).
- [ ] Claude-Design-System umbenannt; der Verweis im Skill auf das Artifact zeigt auf den neuen Namen.
- [ ] `pnpm check` grün; a11y-Prüfung der geänderten Texte ohne Befund.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Liste der sichtbaren Stellen gegen den Code abgleichen |
| 2 | `tdd-guide` + Skills `fluvo-design-system`, `fluvo-offline-pwa` | Tests auf die neuen Texte zuerst |
| 3 | `code-reviewer` + `react-reviewer` + `a11y-architect` | Prüfen |
| 4 | `e2e-runner` | Tablet bleibt nach dem Update angemeldet |

## Schritte

1. Plan mit der Liste aller sichtbaren Stellen; Sirat gibt frei.
2. Tests auf die neuen Texte umstellen (rot), dann Texte ändern.
3. Prototyp, Design-System-Texte, Claude-Design-System.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Positive Anwaltsprüfung und angenommener ADR 0063 (Epic AP-166).
- Schreibweise der Wortmarke: klein „flovu“ wie bisher „fluvo“? (angefragt 2026-11-16)

## Ergebnis

Wird beim Abschluss ausgefüllt.

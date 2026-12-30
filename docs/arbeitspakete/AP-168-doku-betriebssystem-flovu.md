# AP-168 · Doku und Betriebssystem: CLAUDE.md, Agenten, Skills, Hooks, Cockpit

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — Sirat 2026-12-08 (nur Hooks, Cockpit, Konzept-HTML)
- **Phase:** fertig
- **Rang:** 2.939672 — Notwendigkeit: Agenten schreiben sonst weiter „fluvo“ in neue Texte
- **Epic:** AP-166
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** 2026-12-08

## Ziel

> Als Sirat will ich, dass Jarvis, die Fachagenten und die Doku vom Produkt „flovu“ sprechen, damit neue Texte, Pakete und Oberflächen von Anfang an den richtigen Namen tragen.

Der Produktname in Fließtext und in den Namen der Skills wird „flovu“. Technische Namen aus Teil C und D, die in der Doku stehen (`@fluvo/core`, `fluvo_app`, `FLUVO_PORT` …), bleiben, bis ihre Scheibe sie ändert — die jeweilige Scheibe zieht ihre Namen in der Doku selbst nach.

**Vorführung:** Eine neue Sitzung zeigt „flovu — Stand zu Sitzungsbeginn“, eine blockierte Aktion meldet „flovu-Hook“, das Cockpit trägt den neuen Titel, Jarvis lädt `flovu-design-system`. Ein Versuch, die Pilot-Kopie zu lesen, wird weiter blockiert.

**Bleibt in den Hooks unverändert** (gehört zu Teil D bzw. C): `PILOT_NAME` und `BACKUP_DIR_NAME` in `.claude/hooks/lib.mjs`, `FLUVO_BACKUP_DIR` in `pre-bash-guard.mjs`, `@fluvo/module-` in `pre-write-guard.mjs`, die Kennzeichen `fluvo-pii-ok` und `fluvo-money-ok` in `post-edit-checks.mjs`. Nur Meldungstexte ändern sich.

## Einordnung

- **Berührt:** Betriebssystem (`CLAUDE.md`, `.claude/`), `docs/` ohne Archiv · [STACK] ADR 0032 (Skill-Name) · `docs/briefing.md` ändert nur Sirat (Liste der Stellen in ADR 0063)
- **Business Brain:** keine Annahme; Verweise auf Vault-Seiten mit „fluvo“ im Namen (z. B. `[[Preismodell fluvo]]`) bleiben, bis der Vault-Agent sie umbenennt.
- **Nicht Teil dieses Pakets:** `docs/briefing.md` (Sirat); Historie (Teil E, AP-166); technische Namen (AP-169, AP-170).

## Umfang (aus dem Inventar)

- `CLAUDE.md`, `.claude/agents/*` (18 Dateien), `.claude/rules/*`, `.claude/commands/*`, `.claude/hooks/*` (Meldungen wie „fluvo-Hook“), `.claude/settings.json`, `tools/cockpit/`.
- 9 Skill-Ordner `.claude/skills/fluvo-*` → `flovu-*` samt Feld `name:` im Kopf jeder `SKILL.md`, dazu alle Verweise in `CLAUDE.md`, `.claude/` und `docs/` ohne Teil E. Skill-Namen in Code-Kommentaren zieht AP-169 nach; in Migrationen bleiben sie.
- `docs/` ohne Teil E: offene APs (fertige APs und Testprotokolle bleiben als Historie), `konzept` (ohne Oberflächen, die gehören zu AP-167), `entwicklung.md`, `open-questions.md`, `roadmap.md`, `code-uebersicht.md`, `betrieb-*.md`, `betrieb-deployment.html`, `berichte/`; dazu `README.md` an der Wurzel und der Titel in `tools/konzept-html/build.mjs`.
- `FLUVO_BUSINESS_BRAIN` (Sitzungs-Hook, nur Sirats Rechner): mit Sirat entscheiden, ob er mit umbenannt wird.
- Hinweissatz in `docs/archiv/README.md` und `CLAUDE.md` (Zeile zu `docs/decisions/`). Die Nachträge in ADR 0032 und ADR 0059 stehen schon (2026-11-16).
- Neuer Abschnitt in `docs/entwicklung.md`: „Namen, die bewusst `fluvo` bleiben“ (aus ADR 0063).

## Abnahmekriterien

- [ ] (teilweise) `git grep -i fluvo -- CLAUDE.md .claude tools/cockpit docs ':!docs/archiv' ':!docs/handoffs' ':!docs/decisions' ':!docs/briefing.md'` findet nur technische Namen aus Teil C/D, Vault-Seitennamen und fertige APs. — offen: Der alte Name steht noch im Fließtext, vor allem in `open-questions.md` und `code-uebersicht.md`; kann Jarvis nachziehen, spätestens mit AP-169
- [ ] (verschoben zu AP-169, Sirat 2026-12-08) Die 9 Skills heißen `flovu-*` (Ordner und `name:`); jeder Verweis in `CLAUDE.md`, `.claude/` und `docs/` ohne Teil E zeigt auf einen existierenden Skill (Prüfskript, kein toter Name).
- [x] `.claude/hooks/test/pilot-guards.test.mjs` ist **unverändert** und grün; die übrigen Hook-Tests sind grün.
- [x] Cockpit startet und zeigt die APs wie vorher.
- [x] Hinweissätze stehen; der Abschnitt „Namen, die bleiben“ steht in `docs/entwicklung.md`.
- [x] `pnpm check` grün, `pnpm check:docs` grün.

## Plan (von Sirat freigegeben 2026-12-08, mit den vier Empfehlungen)

**Inventar (origin/main, 2026-12-08), ohne Teil E:** rund 700 Stellen „fluvo“ im Fließtext. Am meisten in `docs/konzept` (271), offenen und fertigen APs (169), `.claude/agents` (44), `.claude/skills` (33), `docs/open-questions.md` (32), `retell-ai` (23), `docs/entwicklung.md` (17), Hooks (15 Meldungen und Kommentare), Cockpit und Konzept-HTML (8). Dazu 400 Verweise auf Skill-Namen `fluvo-*` und viele technische Namen, die bleiben.

**Vorschläge zur Entscheidung (Empfehlung zuerst):**

1. **Skill-Ordner `fluvo-*` erst mit AP-169 umbenennen.** Offene PRs ändern gerade Skills (`fluvo-voice` in #285, `fluvo-multi-tenant` in #295); ein Umbenennen der Ordner jetzt erzeugt Konflikte. Im ruhigen Fenster von AP-169 laufen Ordner, `name:`, alle Verweise und das Prüfskript gegen tote Skill-Namen in einem Zug.
2. **`FLUVO_BUSINESS_BRAIN` bleibt.** Er gilt nur auf Sirats Rechner, die Startsperre nimmt ihn ausdrücklich aus, niemand sieht ihn. Er kommt auf die Liste „bleibt“.
3. **AP-Dateien bleiben unverändert**, auch offene. Sie sind Arbeitsprotokolle mit Zitaten und Verlauf; laufende Sitzungen schreiben darin. Neue Texte schreiben Agenten ab jetzt mit „flovu“. Ausnahme: das Epic AP-166 wird auf den heutigen Stand gebracht (Inventar, Bedingung 4, Stand der Scheiben).
4. **Ein Pull Request mit einer CI**, Doku und Code zusammen (Regel: Doku im Code-PR mitnehmen).

**Weg:**

1. **Testen zuerst (rot):** Ein Hook-Test prüft, dass eine Blockade mit „flovu-Hook“ meldet und der Sitzungsbeginn „flovu — Stand zu Sitzungsbeginn“ schreibt. `pilot-guards.test.mjs` bleibt unverändert.
2. **Code:** In den Hooks nur Meldungstexte und Kommentare (`lib.mjs` Meldung, `session-start.mjs` Titel, „flovu-Repo“ in zwei Wächtern). Die Muster `PILOT_NAME` und `BACKUP_DIR_NAME`, `FLUVO_BACKUP_DIR`, `@fluvo/module-` und die Kennzeichen bleiben. Cockpit: Titel und Startmeldung. Konzept-HTML: Titel (Speicher-Schlüssel `fluvo-konzept-tab` bleibt).
3. **Doku:** Ein Skript ersetzt nur das Wort „fluvo“ als Produktname im Fließtext. Ausgenommen sind technische Namen (Liste aus AP-170 „Bleibt“ und `@fluvo/*`, `FLUVO_*`, Skill-Namen, Pfade), Seitennamen im Vault (`[[… fluvo]]`, „Preismodell fluvo“ …), Teil E, AP-Dateien und alle Dateien, die ein offener PR ändert (Liste beim Bau, Stand heute #285, #295, #296). Zweifelsfälle zeigt das Skript zur Einzelprüfung. Das Skript liegt nur im Scratchpad, nicht im Repo.
4. **Hand:** Repo-Adresse `sirat111/Flovu` in `CLAUDE.md`, `rules/git.md`, Jarvis, `README.md`. Hinweissatz in `docs/archiv/README.md` und in `CLAUDE.md` an der Zeile zu `docs/decisions/` („bis 2026-11 hieß das Produkt fluvo“). Die Liste „Bleibt `fluvo`“ in `docs/entwicklung.md` steht schon (AP-170); dort kommt `FLUVO_BUSINESS_BRAIN` dazu.
5. **Prüfen:** `code-reviewer` und `security-reviewer` (Hooks sind Wächter) ohne Vorwissen; Stichproben im Doku-Diff.
6. **Verifizieren:** `pnpm check:throwaway`, Hook-Tests, Cockpit startet und zeigt die APs.
7. **Vorführen:** Sirat startet eine neue Sitzung und sieht „flovu — Stand zu Sitzungsbeginn“; eine blockierte Aktion meldet „flovu-Hook“; das Cockpit heißt „flovu Cockpit“; ein Leseversuch auf die Pilot-Kopie wird weiter blockiert.

**Vorbedingung:** Im Hauptordner liegen seit ~2026-11-30 nicht eingecheckte Änderungen, u. a. an `CLAUDE.md`, `rules/git.md`, Jarvis, `README.md` (dieselbe Repo-Adresse), Briefing, Roadmap, AP-191/194/195, ADR 0067. Sie müssen vor dem Merge dieses PRs nach `main` oder verworfen werden, sonst lässt sich `main` dort nicht nachziehen. Das klärt die Sitzung im Hauptordner mit Sirat.

**Nicht in diesem Paket:** Skill-Ordner (AP-169), Briefing (Sirat), Vault (Auftrag an den Vault-Agenten), Agenten-Gedächtnis (ändert sich erst mit den Skill-Namen).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `doc-updater` | Doku und Betriebssystem umstellen |
| 2 | `code-reviewer` + `security-reviewer` | Hooks (Wächter) und Cockpit |

## Schritte

1. Skill-Ordner umbenennen, Verweise nachziehen, Prüfskript auf tote Skill-Namen.
2. Fließtext in Betriebssystem und Doku; technische Namen stehen lassen.
3. Hinweissätze, Abschnitt „Namen, die bleiben“.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-08 (mit den vier Empfehlungen)
- [x] 2 · Testen zuerst — `.claude/hooks/test/brand-name.test.mjs` (3 Tests), rot: Hooks meldeten „fluvo-Hook“ und „# fluvo — Stand zu Sitzungsbeginn“ (Skill-Prüfskript gehört mit den Skill-Ordnern zu AP-169)
- [x] 3 · Bauen — Hooks, Cockpit, Konzept-HTML umgestellt; Doku per Skript (231 Stellen in 73 Dateien, nur Fließtext, ohne Dateien offener Pull Requests) und von Hand; alle Hook-Tests grün
- [x] 4 · Prüfen — `code-reviewer` und `security-reviewer` ohne Vorwissen: keine Befunde; Wächter-Muster und `pilot-guards.test.mjs` unverändert
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (5513 Tests), `pnpm check:docs` grün, 231 Hook-Tests grün; Cockpit startet als „flovu Cockpit“ und zeigt die APs
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-08 (Hooks direkt ausgelöst: Sitzungstitel, Business-Brain-Sperre, Pilot-Sperre); Epic AP-166 nachgezogen

## Braucht von Sirat

- Code-Ansage. Briefing ist schon umgestellt (2026-11-16).
- Sein Agenten-Gedächtnis außerhalb des Repos verweist auf Skill-Namen; Jarvis passt die Einträge an, wenn Sirat zustimmt.

## Ergebnis

Pull Request 299. Hooks, Cockpit und Konzept-HTML nennen „flovu“; 231 Stellen Fließtext in 73 Dateien umgestellt, Repo-Adresse `sirat111/Flovu`, Hinweissätze in CLAUDE.md und Archiv. Wächter-Muster unverändert, neuer Test `brand-name.test.mjs`.

**Offene Reste:** Fließtext in Dateien, die beim Bau offene Pull Requests änderten (`docs/open-questions.md`, `docs/code-uebersicht.md`, `er-durchstich.md`, `datenwoerterbuch.md`, `betreiber-bereich.md`, FA-22, Skills `fluvo-multi-tenant` und `fluvo-voice`) — mit AP-169 nachziehen, ebenso Skill-Ordner und Prüfskript gegen tote Skill-Namen.

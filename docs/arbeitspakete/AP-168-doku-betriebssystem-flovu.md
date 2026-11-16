# AP-168 · Doku und Betriebssystem: CLAUDE.md, Agenten, Skills, Hooks, Cockpit

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — Ansage steht aus (nur Hooks und Cockpit)
- **Phase:** —
- **Rang:** 2.939672 — Notwendigkeit: Agenten schreiben sonst weiter „fluvo“ in neue Texte
- **Epic:** AP-166
- **In Arbeit seit:** — · **Fertig am:** —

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
- Hinweissatz in `docs/archiv/README.md` und `CLAUDE.md` (Zeile zu `docs/decisions/`); Nachträge in ADR 0032 und ADR 0059 (Frage 5) mit Verweis auf ADR 0063.
- Neuer Abschnitt in `docs/entwicklung.md`: „Namen, die bewusst `fluvo` bleiben“ (aus ADR 0063).

## Abnahmekriterien

- [ ] `git grep -i fluvo -- CLAUDE.md .claude tools/cockpit docs ':!docs/archiv' ':!docs/handoffs' ':!docs/decisions' ':!docs/briefing.md'` findet nur technische Namen aus Teil C/D, Vault-Seitennamen und fertige APs.
- [ ] Die 9 Skills heißen `flovu-*` (Ordner und `name:`); jeder Verweis in `CLAUDE.md`, `.claude/` und `docs/` ohne Teil E zeigt auf einen existierenden Skill (Prüfskript, kein toter Name).
- [ ] `.claude/hooks/test/pilot-guards.test.mjs` ist **unverändert** und grün; die übrigen Hook-Tests sind grün.
- [ ] Cockpit startet und zeigt die APs wie vorher.
- [ ] Hinweissätze und ADR-Nachträge stehen; der Abschnitt „Namen, die bleiben“ steht in `docs/entwicklung.md`.
- [ ] `pnpm check` grün, `pnpm check:docs` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `doc-updater` | Doku und Betriebssystem umstellen |
| 2 | `code-reviewer` + `security-reviewer` | Hooks (Wächter) und Cockpit |
| 3 | `architect` | Nachträge zu ADR 0032 und 0059 |

## Schritte

1. Skill-Ordner umbenennen, Verweise nachziehen, Prüfskript auf tote Skill-Namen.
2. Fließtext in Betriebssystem und Doku; technische Namen stehen lassen.
3. Hinweissätze, Nachträge, Abschnitt „Namen, die bleiben“.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Prüfskript für Skill-Verweise geschrieben, war rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Positive Anwaltsprüfung (Epic AP-166).
- Briefing selbst ändern (Liste in ADR 0063).
- Sein Agenten-Gedächtnis außerhalb des Repos verweist auf Skill-Namen; Jarvis passt die Einträge an, wenn Sirat zustimmt.

## Ergebnis

Wird beim Abschluss ausgefüllt.

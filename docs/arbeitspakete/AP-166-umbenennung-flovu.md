# AP-166 · Umbenennung fluvo → flovu

- **Status:** vorgeschlagen (Epic)
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start, AP-159)
- **Entsteht Code?** ja — Ansage steht aus (je Scheibe)
- **Phase:** —
- **Rang:** 2.93967 — Risiko: unter „fluvo“ droht ein Markenkonflikt; je später umbenannt wird, desto mehr Server, Drucker und Geräte tragen den alten Namen
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Gründer will ich, dass das Produkt überall „flovu“ heißt, damit ich es ohne Konflikt mit einer eingetragenen Marke anbieten kann.

Sirat hat am 2026-11-16 entschieden, das Produkt umzubenennen. Anlass und Registerbefunde stehen im [ADR 0063](../decisions/0063-produktname-flovu.md) (vorgeschlagen). Dieses Epic zerlegt die Umbenennung in sechs Scheiben, die einzeln gebaut und vorgeführt werden.

**Vorführung** (je Scheibe, Einzelheiten dort): Tablet und Bon zeigen „flovu“; alte Tablets bleiben angemeldet; Server und Pilot-Kopie starten mit den neuen Namen, und mit alten Namen verweigern sie den Start.

## Einordnung

- **Berührt:** Q60 beantwortet (Anwalt hat „flovu“ freigegeben, 2026-11-16) · [STACK] ADR 0032 (Marke im Design-System) · ADR 0059 Frage 5 (Domain) · Regel 7 und „Migrationen nie ändern“ (Teil D, Teil E) · keine [FEST]-Entscheidung
- **Business Brain:** offene Frage Q7 „Marke & Domain absichern“ in `meta/open-questions.md` nennt noch „fluvo“; Seitennamen wie „Preismodell fluvo“. Nachziehen ist Sache des Vault-Agenten (Auftrag unten).
- **Nicht Teil dieses Pakets:** Kauf der Domain (AP-152); Logo-Neugestaltung über den Schriftzug hinaus; Änderung der Historie (Teil E).

## Bedingungen für den Bau

1. **Anwaltsprüfung positiv, ADR 0063 angenommen** (Sirat, 2026-11-16): Option 2 einschließlich C, Wortmarke klein „flovu“.
2. **Je Scheibe nur, wenn keine andere Arbeit parallel denselben Bereich ändert.** Vor der Freigabe prüft Jarvis die offenen Zweige und Pull Requests (`gh pr list`, `git branch -r`).
3. **AP-169 (Paketnamen) ist ein mechanischer Großumbau** über rund 1050 Dateien. Er läuft allein, in einem ruhigen Fenster, ohne andere offene Zweige; alles danach zweigt vom umbenannten `main` ab.
4. **AP-170 zwischen AP-155 und AP-156:** AP-155 wird fertig gebaut, dann AP-170, dann AP-156 (Sirat, 2026-11-16: „AP-155 fertig, dann 170“). Vor AP-156 läuft kein Server, also nie einer mit alten Namen. AP-170 stellt die Vorlagen aus AP-155 mit um. AP-172 kommt vor dem Dienst des Testservers und vor AP-159.
5. **Wächter für echte Daten werden nie mechanisch umbenannt.** Hooks und `tools/db-guard` erkennen Pilot-Kopie und Sicherungen am Namen; benennt man Muster und Tests zusammen um, bleiben die Tests grün und der Schutz ist weg.

## Inventar (origin/main, 2026-11-16)

6277 Treffer für „fluvo“ (ohne Groß-/Kleinschreibung) in 1557 Dateien, dazu 15 Pfade mit „fluvo“ im Namen. Zählweise: jeder Treffer genau einer Gruppe; Namen aus Teil D, die in Doku stehen, zählen bei B.

| Gruppe | Treffer | Dateien | Wichtigste Stellen | Scheibe |
|---|---:|---:|---|---|
| **A · Sichtbar** | 210 | 60 | Prototyp `docs/konzept/oberflaechen/prototyp/` (182, Texte und Wortmarke); App: Seitentitel (`Shell.tsx`, `OwnerArea.tsx`, `AreaChoice.tsx` …), PWA-Manifest (`pwa-config.ts`), Wortmarke (`icons.tsx`), Texte wie „fluvo kassiert nicht“, Systemname im Änderungsprotokoll (`owner-log-text.ts`), `index.html` (28); Design-System-Texte; **Bon-Logo** als Bild mit Schriftzug (`packages/modules/printing/src/logo.ts`, kein Texttreffer) | [AP-167](AP-167-sichtbare-marke-flovu.md), [AP-171](AP-171-bon-logo-flovu.md) |
| **B · Doku und Betriebssystem** | 1133 | 200 | `docs/arbeitspakete` (446), `.claude` (301; davon 9 Skill-Ordner `fluvo-*`), `docs/konzept` ohne Oberflächen (145), übrige Doku und Cockpit (241: `docs/entwicklung.md`, `docs/open-questions.md`, `CLAUDE.md`) | [AP-168](AP-168-doku-betriebssystem-flovu.md) |
| **C · Code-Bezeichner** | 2226 | 1056 | `@fluvo/*` in Paketnamen, Importen, `tsconfig`, `.dependency-cruiser.cjs`, `pnpm-lock.yaml`, Alias `@fluvo-ds` (1835); Kommentare (126); Test- und Hilfstexte (265) | [AP-169](AP-169-paketnamen-flovu.md) |
| **D · Betrieb und gespeicherte Namen** | 1741 | 269 | 66 Umgebungsvariablen `FLUVO_*`; Rollen `fluvo_app`/`fluvo_migrator`/`fluvo_backup`; Datenbanken `fluvo`, `fluvo_pilot`, `fluvo_test`, `fluvo_image_check`; Compose-Projekt `fluvo` und Volume `fluvo-pgdata`; Images `fluvo-app`/`fluvo-ops` (ghcr.io/sirat111); Proxy-Datei `deploy/proxy/dynamic/fluvo.yml`; Cookie `fluvo_session`; Browser-Speicher `fluvo.device-code`, `fluvo.theme`, `fluvo-outage` …; Sicherungsdateien `fluvo-<db>-<zeit>.dump.age`; Repo `sirat111/Fluvo` | [AP-170](AP-170-betriebsnamen-flovu.md), [AP-172](AP-172-images-tuersteher-flovu.md) |
| **E · Historie** | 967 | 155 | `docs/archiv` (538), `docs/decisions` (318), eingecheckte Migrationen `packages/db/migrations` (103), `docs/open-questions-erledigt.md` (6), `docs/handoffs` (2) | keine — bleibt |

Nicht im Repo, aber betroffen: Claude-Design-System „fluvo Fokus“ (Wortmarke, Logos), Sirats Agenten-Gedächtnis, der lokale Ordner `C:\Users\sirat\Projekte\fluvo` (bleibt; sein Name steckt im Pfad des Agenten-Gedächtnisses), GitHub-Pakete, der Business Brain.

## Teil E · Historie bleibt unverändert

Vorschlag: Archiv, Übergaben, angenommene ADRs, Migrationen, fertige APs und Testprotokolle, `docs/quality/` (Prüfbericht 2026-11-12), `tools/risikotests/` sowie dieses Epic, seine Scheiben und ADR 0063 behalten „fluvo“. Namen von Seiten im Business Brain bleiben, bis der Vault-Agent sie umbenennt. Gründe:

- **Migrationen dürfen nie geändert werden** (`.claude/rules/git.md`). Eine geänderte alte Migration läuft auf bestehenden Datenbanken nie wieder; frische Datenbanken (Tests, CI, neuer Server) und laufende (Pilot-Kopie) liefen auseinander — und die Rechte gehen wörtlich an `fluvo_app`.
- **ADRs und Übergaben sind Momentaufnahmen.** Sie belegen, was wann unter welchem Namen entschieden wurde. Spätere Änderungen laufen als Nachtrag oder neuer ADR, nie als Umschreiben.
- **Das Archiv ist „nicht maßgeblich“** (`CLAUDE.md`). Agenten lesen es nicht als Vorgabe; 967 Änderungen ohne Nutzen erzeugen nur Konflikte.
- **Links bleiben gültig**, z. B. auf `0033-fluvo-kassiert-vorerst-nicht.md` aus 10 Stellen.

Ausgleich: AP-168 setzt je einen Hinweissatz in `docs/archiv/README.md` und `CLAUDE.md` (Zeile zu `docs/decisions/`) („bis 2026-11 hieß das Produkt fluvo“; bei den ADRs Pflicht, weil sie anders als das Archiv als Vorgabe gelten); die Nachträge in ADR 0032 und ADR 0059 stehen seit 2026-11-16.

## Scheiben

| Rang | AP | Scheibe | Code? |
|---|---|---|---|
| 2.93945 | [AP-170](AP-170-betriebsnamen-flovu.md) | D1 · Umgebungsvariablen mit Startsperre; Liste „bleibt“ | ja — Ansage steht aus |
| 2.939671 | [AP-167](AP-167-sichtbare-marke-flovu.md) | A1 · Sichtbare Marke: App, Prototyp, Design-System | ja — Ansage steht aus |
| 2.9396715 | [AP-171](AP-171-bon-logo-flovu.md) | A2 · Bon-Logo mit Schriftzug „flovu“ (Abnahme am Drucker) | ja — Ansage steht aus |
| 2.939672 | [AP-168](AP-168-doku-betriebssystem-flovu.md) | B · Doku und Betriebssystem: CLAUDE.md, Agenten, Skills, Hooks, Cockpit | ja — Ansage steht aus (Hooks, Cockpit) |
| 2.9396735 | [AP-172](AP-172-images-tuersteher-flovu.md) | D2 · Images, Türsteher, Repo-Name | ja — Ansage steht aus |
| 2.939674 | [AP-169](AP-169-paketnamen-flovu.md) | C · Paketnamen und Code-Bezeichner `@fluvo/*` → `@flovu/*` | ja — Ansage steht aus |

Reihenfolge (Sirat, 2026-11-16): D1 zuerst, zwischen AP-155 und AP-156, damit kein Server je mit alten Namen läuft. Danach A, weil nur sie Restaurant und Gäste sehen, und B, damit Agenten den neuen Namen kennen. Dann D2 vor dem Dienst des Testservers. C zuletzt und allein.

## Abnahmekriterien (Epic)

- [x] Anwaltsprüfung von „flovu“ liegt vor und ist positiv; ADR 0063 ist angenommen (2026-11-16).
- [ ] Alle Scheiben sind `fertig (geprüft)` oder bewusst `verworfen`.
- [ ] Ein Prüfskript vergleicht alle Treffer von `git grep -i fluvo` mit einer Liste erlaubter Muster (Teil E, „Bleibt `fluvo`“ aus AP-170, Startsperre, Umbenennungs-Skript); jeder Name auf „bleibt“ kommt genauso oft vor wie vorher. Die Liste steht in `docs/entwicklung.md`.
- [ ] Kein laufendes Gerät hat durch die Umbenennung seine Anmeldung oder seine Offline-Daten verloren.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | ADR 0063, Übergangsweg für Teil D |
| 2 | `planner` | Zerlegung gegenlesen, Plan je Scheibe |
| 3 | je Scheibe | siehe Scheiben-APs |

## Braucht von Sirat

- Entschieden 2026-11-16: Anwaltsprüfung positiv; Option 2 mit C; AP-170 zuerst; Startsperre dauerhaft; Wortmarke klein; Briefing durch Jarvis umgestellt.
- Code-Ansage je Scheibe (offen).
- Repo auf GitHub umbenennen (AP-172, Sirat).
- Domain „flovu“ kaufen (ADR 0059 Frage 5 Weg A, AP-152).

## Ergebnis

Wird beim Abschluss ausgefüllt.

**Auftrag an den Vault-Agenten (führt Sirat im Business Brain aus):** „Produktname ab 2026-11-16 ‚flovu‘ (Anwalt hat ihn freigegeben). Offene Frage Q7 ‚Marke & Domain absichern‘ auf flovu umstellen: Kollision ‚fluvo‘ mit eingetragener Marke eines Schwimmbadtechnik-Herstellers (DPMA, EUIPO, Software-Klassen), flovu.de/.eu/.ch/.io/.app frei, .com geparkt, .net belegt; Nähe zu FLOVUE (Philips, Kl. 9) und FLOV (flov technologies) zur Anwaltsprüfung. Seiten mit ‚fluvo‘ im Namen umbenennen.“

# Prompt: Codebase-Audit

> In eine neue Sitzung kopieren, alles ab der Linie. Vorgänger: Audit 2026-10-13, umgesetzt in AP-029.

---

Mach als unbestechlicher Senior Engineer ein **Audit der ganzen fluvo-Codebase**: Code, Tests, Datenbank, Werkzeuge, Doku und `.claude/`. Fragen: Gibt es KI-Slop, unnötige Komplexität, technische Schulden, Widersprüche oder Risiken? Würde ein Senior-Team das so führen? Ich will ausdrücklich **mehrere Subagenten parallel** (Multi-Agent-Orchestrierung, höchstens etwa 14). Subagenten laufen mit dem Modell aus meinem Memory.

## Regeln für dich und alle Agenten

- **Nur lesen.** Nichts ändern, nichts installieren, nichts committen. Git nur lesend, also kein `git rm`, `restore` oder `checkout --`.
- `pnpm test:db` und `pnpm demo` fassen die lokale Test-DB an. Sie laufen nur im Mess-Schritt, einmal, nie parallel.
- Agenten kommen sich nicht in die Bereiche. Kein Agent prüft, was er selbst gefunden hat.
- **Jeder Befund braucht einen Beleg:** `Datei:Zeile` mit kurzem Zitat oder eine Befehlsausgabe. Unbelegtes fällt raus. Lieber 25 belegte Befunde als 80 vermutete.
- [FEST]-Entscheidungen aus `CLAUDE.md` und `docs/briefing.md` nicht neu diskutieren. Verstößt der Code dagegen, ist das ein Befund.
- Business Brain darf gelesen werden. Keine Zahlen und kein Piloten-Name in den Bericht.

## 1. Messen (zuerst, ein Agent)

Halte reproduzierbare Kennzahlen fest, jede mit dem Befehl dazu. Vergleiche sie mit dem Stand nach AP-029 (`docs/arbeitspakete/AP-029-codebase-aufraeumen.md`, `docs/handoffs/2026-10-15-ap029-aufraeumen.md`):

- `pnpm check`, Abdeckung (Unit und DB), `pnpm audit --prod`, `pnpm demo`. Rotes ehrlich festhalten.
- Zeilen für `src` je Paket, Tests, Migrationen, `tools/`, Doku. Verhältnis Doku zu Code und Tests zu Code.
- **Prozess-Spuren** in Code und Tests: `AP-0xx`, Prüfrunden, Review-Tags, Namen oder Daten, „Phase n", „rot aus dem richtigen Grund". Kommentaranteil je Datei, Top 10.
- Ungenutzte Exporte, also Nutzer per Grep, getrennt nach Produktionscode und Tests. Abhängigkeiten: deklariert gegenüber importiert.
- Git: Zweige, ungetrackte Dateien, generierte Dateien im Repo. Letzter CI-Lauf auf `main`, falls erreichbar.
- **Doku-Inventar:** Erfasse jede Datei unter `docs/`, `.claude/` sowie `CLAUDE.md` und `README.md` mit diesen Angaben:
  - Wörter
  - letzte Änderung (`git log -1`)
  - wie oft sie von anderen Dateien verlinkt oder erwähnt wird (Grep)
  - ob ein Hook, ein Befehl oder der Agenten-Start sie automatisch lädt

  Dazu die Summe je Ordner und die Tokens, die zu Sitzungsbeginn automatisch in den Kontext gehen (CLAUDE.md, Regeln, Hook-Ausgabe, Jarvis).

## Werkzeug: graphify (gerne nutzen)

Du darfst den Skill **`graphify`** gerne einsetzen. Er baut aus Code und Doku einen Wissensgraphen.

**Lies zuerst, was schon da ist.** Ein Graph vom 2026-10-19 liegt in `graphify-out/` (nicht im Git): `GRAPH_REPORT.md`, `graph.json`, `graph.html`.

**Bring ihn nur inkrementell auf den Stand:** mit `/graphify . --update`. Kein voller Neuaufbau, der kostet über eine Million Tokens. Wenn nötig, nur auf Teilordnern.

Wofür er hilft:
- **Doku-Inventar:** Dokumente ohne eingehende Kanten, also verwaist und von nichts verlinkt. Communities, in denen mehrere Dokumente dasselbe Thema tragen, also Doppelungen. Verbindungen Doku ↔ Code.
- **Architektur:** „God Nodes" (Dateien oder Funktionen, an denen zu viel hängt), unerwartete Abhängigkeiten, Kopplung zwischen Modulen. Dazu `graphify path "A" "B"` und `graphify explain "X"`.
- **Gezielte Fragen:** `graphify query "…"` statt breiter Grep-Suchen.

Grenzen:
- **Der Graph ist ein Hinweis, kein Beleg.** Jeder Befund wird trotzdem am Code oder an der Datei mit `Datei:Zeile` belegt.
- **Kanten mit dem Vermerk INFERRED oder AMBIGUOUS** gelten nur als Verdacht.
- **Nie auf den Business Brain anwenden.**
- **`graphify-out/` nicht einchecken.**

## 2. Prüfen (parallel, je Bereich ein frischer Agent ohne Vorwissen)

| # | Bereich | Agent | Schwerpunkt |
|---|---|---|---|
| 1 | Kern | `general-purpose` | `packages/core/src`: Design, Reinheit (Uhr und Zufall hereingereicht), Ergebnis-Typen statt Würfen, Kopien, lange Funktionen, Benennung |
| 2 | Typen und Schemas | `type-design-analyzer` | `packages/schemas`: eine Definition je Datenform, `as`-Casts ohne Begründung, ungeparste Ergebnis-Schemas |
| 3 | Datenbank und Mandantentrennung | `tenant-isolation-guard` + `database-reviewer` | Migrationen, RLS, Lookup-Modi, Indizes, Abfragen. Aktiv nach Wegen suchen, wie ein Restaurant Daten eines anderen sieht |
| 4 | API und Sicherheit | `security-reviewer` | `apps/api`: Login, Tokens, Betreiber-Schlüssel, Cookies, Fehlerantworten, Rollen-Gates, kopierte Handler, gemischte Feldnamen |
| 5 | Stille Fehler und Compliance | `silent-failure-hunter` + `compliance-guard` | verschluckte Fehler, Würfe, die zu 500 werden, Idempotenz-Pfade, Personendaten in Logs, Events oder Fehlermeldungen, append-only |
| 6 | Tests | `general-purpose` | Wert gegenüber Redundanz, Tests auf Umsetzung statt Verhalten, Zeitbomben (feste Daten gegen die echte Uhr), kopierte Helfer, Lücken in den Pflicht-Testbereichen (`rules/testing.md`) |
| 7a | Projekt-Doku | `general-purpose` | `docs/` (Briefing, Roadmap, AP-Dateien, ADRs, Konzept, offene Fragen, Übergaben, Archiv, Code-Übersicht): Einordnung jedes Dokuments, siehe Abschnitt „Doku-Schwerpunkt" |
| 7b | Agenten-Betriebssystem | `general-purpose` | `.claude/` (Agenten, Skills, Befehle, Regeln, Hooks) und `CLAUDE.md`: Einordnung wie 7a; dazu Agenten oder Skills ohne Gegenstand, Überlappungen, Hooks mit Beispiel-Eingabe testen |
| 7c | Doku ↔ Code | `general-purpose` | Behauptet die Doku etwas, das der Code nicht tut (Routen, Tabellen, Befehle, Testzahlen, Status)? Stichprobe von mindestens 30 konkreten Aussagen aus Code-Übersicht, `entwicklung.md`, ADRs und Skills, jede am Code geprüft |
| 8 | Werkzeuge, Repo und Oberflächen-Prototyp | `general-purpose` | Scripts, Lint- und depcruise-Regeln (fehlt etwas?), CI, `tools/`, Git-Hygiene; `docs/konzept/oberflaechen/` mit Tokens als eine Quelle, Kontrastprüfung ausführen, kopierter JS-Code |

Bereichsübergreifend achtet jeder auf **KI-Slop**: Kommentare, die das Was statt das Warum erklären, Kommentare, die dem Code widersprechen, Wrapper ohne Mehrwert, defensive Prüfungen ohne Grund, Überdokumentation.

## Doku-Schwerpunkt: Was ist nötig, was ist wirklich irrelevant?

Das ist mir besonders wichtig. Am letzten Audit kam heraus: rund fünf Wörter Doku je Wort Code, derselbe AP-Abschluss an fünf bis sechs Stellen, mehrere Widersprüche. Prüf, ob das wiedergekommen ist, und geh diesmal **jedes Dokument einzeln** durch.

**Für jedes Dokument beantworten:**
1. **Wer liest es wirklich?** Mögliche Antworten:
   - Sirat
   - ein Agent bei der Arbeit (welcher, wann?)
   - automatisch bei jedem Sitzungsstart
   - der Code oder das Cockpit
   - niemand

   Beleg: Verweise, Hooks, Befehle, Agenten-Anweisungen.
2. **Welche Information steht nur hier?** Steht sie auch an anderer Stelle, ist das die Kopie, und welche Stelle ist das Original?
3. **Stimmt es noch?** Prüfe es am Code, an neueren ADRs und am aktuellen Status.
4. **Was kostet es?** Wörter, und Kontext, falls es automatisch geladen wird.

**Dann genau eine Einordnung je Dokument, mit einem Satz Begründung:**
- **Behalten:** nötig, aktuell, einzige Quelle.
- **Kürzen:** nötig, aber aufgebläht. Zielgröße nennen und sagen, was wegfällt.
- **Zusammenlegen mit X:** gleiche Information an mehreren Orten.
- **Archivieren:** abgeschlossene Historie, die niemand mehr braucht, die aber belegt, wie Entscheidungen zustande kamen.
- **Löschen:** keine Information, die nicht anderswo steht, und kein Leser. Oder generiert, oder leer, oder ein reines Ritual.

**Ziel-Bild „eine Information, ein Ort":** Schreib auf, welche Quelle wofür maßgeblich sein soll.
- Status und Ergebnis eines APs
- Entscheidungen
- Regeln
- Baureihenfolge
- offene Fragen
- Erklärung des Codes für Sirat
- Anleitung für Entwickler
- Agenten-Anweisungen

Nenne jede Stelle, die heute davon abweicht.

**Achte besonders auf:**
- Prosa, die dasselbe mehrfach erzählt.
- Ritual-Abschnitte ohne Inhalt.
- Riesen-Tabellenzellen.
- Abgeschlossene APs mit seitenlangem Verlauf.
- Übergaben, die nur wiederholen.
- Konzept-Artefakte, die laut ADR 0014 „dünn" bleiben sollten, aber gewachsen sind.
- Skills für Code, den es nicht gibt.
- Anweisungen, die sich zwischen `CLAUDE.md`, `jarvis.md`, Regeln und Skills doppeln.

Halte dagegen, was ein schlanker Agent-Workflow wirklich braucht. Der Maßstab: Ein neuer Agent soll in fünf Minuten wissen, was gilt.

## 3. Gegenprüfen

Jeder Befund der Schwere **Blocker** oder **Hoch** geht an einen zweiten, frischen Agenten. Der bekommt nur Befund und Beleg und soll ihn widerlegen: Stimmt er am Code? Ist er schon bekannt oder akzeptiert (ADR, offene Frage, AP)? Passt die Schwere?

- Bestätigt: kommt in den Bericht.
- Widerlegt: fällt raus, mit Notiz im Anhang.
- Unklar: kommt rein, markiert als „ungeprüft".

Mittlere Befunde prüfst du stichprobenartig selbst.

## 4. Bewertung

- **Schwere:**
  - Blocker: Sicherheit, Mandantentrennung, Datenverlust, Bruch einer [FEST]-Regel
  - Hoch: echter Fehler, Zeitbombe, falsche Doku an kritischer Stelle
  - Mittel: Schulden, die jede Scheibe verteuern
  - Niedrig: Kosmetik
- **Je Befund:** `Schwere · Bereich · Datei:Zeile · Beleg · warum es zählt · Vorschlag · Aufwand S/M/L · bekannt? (ADR/Qn/AP)`
- **Noten 1–10 je Bereich**, mit Begründung und Vergleich zum letzten Audit. Anker:
  - 10: würde ein Staff-Engineer so übernehmen
  - 7: solide
  - 5: bremst deutlich
  - 3: riskant
- Dazu eine Gesamtnote. Keine Höflichkeitsnoten. Je Bereich auch, was ausdrücklich gut ist.

## 5. Bericht und Vorschlag

Schreib `docs/audits/JJJJ-MM-TT-codebase-audit.md` (nicht committen) mit:

1. Gesamturteil
2. Kennzahlen mit Vergleich
3. Noten
4. **Top 10 nach Hebel** (Risiko mal Häufigkeit geteilt durch Aufwand)
5. Befunde nach Bereich
6. **Rückfälle seit AP-029**, je mit einer Regel, einem Hook oder einem Lint-Check, der sie künftig verhindert
7. **Doku-Inventar** als Tabelle mit diesen Spalten:
   - Datei
   - Wörter
   - Leser
   - einzige Quelle für …
   - Einordnung (Behalten / Kürzen / Zusammenlegen / Archivieren / Löschen)
   - Begründung

   Darunter das Ziel-Bild „eine Information, ein Ort" und die erwartete Ersparnis in Wörtern und in Kontext-Tokens zu Sitzungsbeginn. Bei **Löschen** und **Archivieren** zusätzlich prüfen, dass keine Information verloren geht und keine Verweise brechen.
8. Code: Löschen und Zusammenlegen, mit geschätzter Ersparnis
9. **Aufräumvorschlag** als AP-Entwurf nach `docs/arbeitspakete/_vorlage.md`: Schritte, die einzeln committbar sind, Sicherheit zuerst, Test zuerst, wo Verhalten berührt wird. Das AP nicht anlegen.
10. Was du **nicht** geprüft hast und warum

Im Chat gibst du mir eine kurze Fassung in Alltagssprache: Gesamturteil, Notentabelle, Top 5, die Doku-Bilanz (wie viele Dokumente behalten, kürzen, zusammenlegen, archivieren, löschen und wie viel das spart), was ich entscheiden muss, und den nächsten Schritt. Geprüftes und Ungeprüftes trennst du. Danach wartest du auf mein Ja, bevor etwas umgesetzt wird.

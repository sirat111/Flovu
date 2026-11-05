# Codebase-Audit fluvo · 2026-10-19

**Stand:** Zweig `docs/design-archiv`, HEAD `74baa27`; Arbeitsbaum mit uncommitteten Änderungen (7 geänderte, 4 ungetrackte Einträge). Vergleichsstand: `5e895c5` (AP-029, 2026-10-15). **Methode:** ein Mess-Agent und 14 Bereichs-Prüfer auf Modell `claude-opus-4-8`; nur Blocker/Hoch sowie die Lösch-/Archiv-Vorschläge wurden gegengeprüft (Anhang C). **Dieser Bericht ist nicht committet** — er liegt als Arbeitsdatei unter `docs/audits/`; es wurde sonst nichts im Repo geändert.

## 1 Gesamturteil

**Gesamtnote 8,0 von 10.** Ja — ein Senior-Team könnte fluvo so weiterführen: Der Code-Kern ist auf Staff-Niveau, und die sicherheitskritischen Teile (Mandantentrennung, Zustandsmaschine, unveränderliches Event-Log, Auth) sind sauber und doppelt abgesichert. Es gibt keinen Blocker und keinen überlebenden Hoch-Befund; die beiden ursprünglich als Hoch gemeldeten Punkte wurden nach Gegenprüfung auf Mittel herabgestuft, weil jeweils eine zweite, maßgebliche Quelle die richtige Antwort trägt. Die 23 Mittel-Befunde sind fast alle Doku-Drift, bewusst vertagte Vor-Pilot-Pflichten (stilles 500, DSGVO-Löschweg, Kassieren stilllegen) oder kleine Testlücken — nichts, was das Fundament in Frage stellt. Wo es bremst, ist die Doku: Die Konzept-Schicht trägt über 1.600 Verhandlungs-Verweise und widerspricht sich an compliance-relevanten Stellen, und sechs Stellen holen Prozess-Prosa zurück, die AP-029 gerade entfernt hatte — die Aufräum-Disziplin ist noch nicht maschinell gesichert. Das eigentliche „in fünf Minuten verstehen"-Problem sind dabei nicht die Wörter, sondern die Widersprüche: AP-Status an fünf bis sechs Stellen, veraltete roadmap/briefing, ein Prüf-Tor (`/verify`), das nicht auf ADR 0028 steht. Die größten Hebel sind billig — ein Grep-Guard im CI gegen die Prosa-Klasse, Status- und Fahrplandateien aktuell halten (sie landen in jedem Sitzungskontext) und die Gate-Befehle auf `pnpm check` nachziehen; vor dem Pilot muss ein Team drei bewusst offene Pflichten schließen (Fehler-Sichtbarkeit per Log/Sentry, den Löschweg für Personendaten, das Stilllegen des Kassierens laut ADR 0033). Unterm Strich ein ungewöhnlich diszipliniert gebautes Fundament mit einer Doku-Schicht, die der Qualität des Codes hinterherhinkt.

## 2 Kennzahlen mit Vergleich

Alle ausführbaren Prüfungen grün; kein roter Punkt. Die einzigen Kennzahlen, die sich verschlechtern, sind die Doku-Masse und das Doku:Code-Verhältnis (⚠ markiert) — Ausdruck der konzept- und prototyplastigen Phase seit AP-037/038.

| Kennzahl                             | heute                  | nach AP-029 | Δ                      | Befehl                      |
| ------------------------------------ | ---------------------- | ----------- | ---------------------- | --------------------------- |
| Gesamttor (6 Prüfungen)              | **grün (6/6)**         | grün        | =                      | `pnpm check`                |
| Typecheck                            | 0 Fehler               | grün        | =                      | `pnpm typecheck`            |
| Lint                                 | 0 Fehler/Warnungen     | grün        | =                      | `pnpm lint`                 |
| Modulgrenzen                         | 398 Module, 0 Verstöße | 355, 0      | +43 Module             | `pnpm depcruise`            |
| Tests gesamt                         | 1505 grün              | 1377        | +128                   | `vitest run`                |
| — Unit                               | 620/620                | 554/554     | +66                    | `vitest run --project unit` |
| — DB (echtes PostgreSQL)             | 885/885                | 823/823     | +62                    | `vitest run --project db`   |
| Abdeckung src-Zeilen (merged)        | 97,48 %                | 97,4 %      | +0,08                  | merge `cov-unit`+`cov-db`   |
| Abdeckung gesamt merged (Zeilen)     | 96,76 %                | —           | —                      | coverage-v8                 |
| Sicherheits-Audit                    | 0 Lücken               | 0           | =                      | `pnpm audit --prod`         |
| Durchstich-Demo                      | Exit 0                 | Exit 0      | =                      | `pnpm demo`                 |
| Produktionscode src (Codezeilen)     | 6793                   | 6371        | +422                   | `count-lines.js`            |
| Tests (Codezeilen)                   | 23.143                 | 21.601      | +1542                  | `count-lines.js`            |
| Doku-Prosa (Wörter)                  | 368.962                | 270.830     | **⚠ +98.132**          | `wc -w`                     |
| — davon `docs/archiv`                | 89.043                 | 31.099      | +57.944                | `wc -w`                     |
| Doku-Prosa : src-Wörter (mit Archiv) | 9,61 : 1               | 7,68 : 1    | **⚠ +1,93**            | —                           |
| Test-Codezeilen : src-Codezeilen     | 3,41 : 1               | 3,39 : 1    | +0,02                  | —                           |
| Kontext zu Sitzungsbeginn            | ≈ 14.073 T             | —           | statisch +655 T (+6 %) | `context-measure.js`        |

### Zeilen je Paket (Produktionscode src)

apps/api/src 668 Codezeilen (±0) · packages/core/src 2950 (+147) · packages/db/src 1380 (+127) · packages/schemas/src 1795 (+148) · packages/modules/src 0 (nur Fixtures/Test). Dazu Migrationen 676 (+43), Demo 841 (+320), tools/osm-streets 531 (neu, AP-034), tools/cockpit 511 (±0).

### Prozess-Spuren (src vs. Tests)

In src praktisch keine Ticket-/Phasen-/Runden-Prosa (AP-029 hält); `AP-\d{3}` 10×, `ADR` 105× (gewolltes „Warum"). In Tests weiterhin Entscheidungs-Herkunftskommentare (`Sirat`+Datum ~21×) und Konzept-Runden-Zitate (5×). Die Rückfälle (Abschnitt 6) liegen in Post-AP-029-Arbeit.

### Kommentaranteil (Top 10)

Aggregat src ≈ 15,4 %, Tests ≈ 8,3 %. Die Spitzenwerte sind durchweg winzige depcruise-Fixtures/Index-Dateien (1–5 Codezeilen, Header dominiert) — kein echter Kommentar-Wildwuchs.

### Ungenutzte Exporte

483 Exporte analysiert; 47 von keiner anderen Datei per Name referenziert. Davon 12 Drizzle-Tabellen (kein toter Code — via `import * as schema` an drizzle gereicht) und ~35 reine Export-Oberfläche (Options-/http-result-Typen, `MAX_*`-Konstanten). 5 nur von Tests genutzt. Die 19 `*ResultSchema` gelten hier als genutzt (als Typ referenziert); Q54 fragt strenger nach `.parse()`.

### Abhängigkeiten

Im Wesentlichen sauber; alle Flaggen sind bekannte False-Positives (hochgezogene Dev-Deps, Paket-Selbstimporte, ambiente Typpakete). Keine echten fehlenden oder überflüssigen Laufzeit-Deps.

### Git

Worktrees: `fluvo` (`docs/design-archiv`) und `fluvo-annahme` (`feat/annahme-app`, nicht auf origin). origin/main `8d1dc27`; lokales `main` 12 Commits hinter origin/main; HEAD 4 unveröffentlichte Commits. Keine generierten Build-Artefakte getrackt. 5 der 10 größten getrackten Dateien sind drizzle-kit-Snapshots (gewollt getrackt). Jüngster main-CI-Lauf grün.

### Kontext zu Sitzungsbeginn

≈ 14.073 Tokens projektgesteuerter Anteil; größter Posten jarvis.md (6.175 T, +716 T seit AP-029). Statischer Anteil +655 T (+6 %). Einziger auto-geladener Kürzen-Kandidat ist jarvis.md (siehe Abschnitt 7, Ersparnis ≈ −1.805 T).

## 3 Noten

| Bereich                                            | Note  | Begründung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Vergleich zum letzten Audit (2026-10-13)                                                                                                                                                            | ausdrücklich gut                                                                                                                                                              |
| -------------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 Kern**                                         | **9** | Die zehn FEST-Regeln sitzen am Kern sauber: ein Eingang `createOrder` ohne Kanal-Verzweigung, eine Vorwärts-Übergangstabelle mit eigenem Storno-Pfad, Status+Ereignis atomar, Preise/Zonen deterministisch in Cent, Uhr/Zufall hereingereicht. Keine verbotenen Suppressions/Casts. Abzug nur für zwei kopierte Insert-Blöcke mit beginnender Drift (1-01) und lange Orchestratoren.                                                                                                                                                                                                                  | Prozess-Prosa in `src` bleibt minimal (AP-029 hält), Helfer werden genutzt statt umgangen. Gehalten.                                                                                                | Fehlerdisziplin (typisierte Ergebnisse, Würfe nur bei Invarianten), dokumentierte deadlockfreie Sperr-Reihenfolge, timing-sichere Auth.                                       |
| **2 Typen und Schemas**                            | **9** | Falsche Zustände werden unmöglich gemacht: Geld durchweg `NonNegativeCentsSchema`, Status/Rollen als Literal-Unions an je einer Stelle, unmögliche Kombinationen per `discriminatedUnion`, HTTP-Bodies per `.omit().strict()` abgeleitet. Kein `as`-Cast ohne Begründung. Abzug für generische Event-Payload (2-01) und 19 ungeparste `*ResultSchema` (2-02).                                                                                                                                                                                                                                         | Stabil bis leicht besser; `as`-Freiheit hält (ADR 0028). Leicht schlechter nur bei Q54: 19 statt 18 ungeparste Schemas.                                                                             | DB-Werte werden geparst statt gecastet; strenge `tsconfig` (noUncheckedIndexedAccess, exactOptionalPropertyTypes).                                                            |
| **3 Datenbank und Mandantentrennung** (3a=9, 3b=8) | **8** | Kein Weg gefunden, wie Tenant A Daten von B sieht: RLS+FORCE auf allen 30 App-Tabellen, Laufzeitrolle ohne BYPASSRLS, Tenant nur aus Sitzung/Token-Hash, Pfad-IDs → 404 statt 403, append-only per exakten Grants. DB-Handwerk stark (zusammengesetzte FK, parametrisiertes SQL, Migrationen nur vorwärts). Note nicht 9, weil 3b vier Niedrig-Lücken trägt (fehlende `>=0`-CHECKs 3B-02, N+1 3B-04, ungenutztes PostGIS 3B-03) **und** eine AP-029-Regression (3B-01). Der schwerste bestätigte Befund ist Niedrig; die Mandantentrennung allein wäre 9, das DB-Handwerk mit Regression zieht auf 8. | Besser/stabil: Token-Lookup-Härtung (Migration 0010) eingespielt und getestet, drei neue Tabellen tragen RLS nach Muster. Schlechter: AP-Nummern in src-Kommentaren zurück (3B-01).                 | Token-Lookup gehärtet + getestet, katalog-getriebener RLS-Wächter, spaltengenaue UPDATE-Grants frieren Beleg-Spalten ein.                                                     |
| **4 API und Sicherheit**                           | **8** | Zeitkonstante Vergleiche, 256-Bit-Token nur als Hash, scrypt-PIN mit Obergrenzen, atomare Sperre vor PIN-Prüfung, generische Fehler ohne Leak, strict-Bodies, enge CORS. Abzug: HTTP-Rate-Limit fehlt (akzeptiert, Q52), Owner-Gate erst nach Body-Parse in zwei Routen (4-02), Cookie ohne `__Host-` (4-03), kein HSTS (4-04), Routen-Handler stark dupliziert.                                                                                                                                                                                                                                      | Quellcode seit AP-029 unverändert, keine Regression; nur `demo.ts` wuchs. Prosa in `src` bereinigt.                                                                                                 | Betreiber-Schlüssel fail-closed, Owner-Gate in `staff-admin` vorbildlich vor Body-Parse, alle authentifizierten Routen mit `requireSession`.                                  |
| **5 Stille Fehler und Compliance** (5a=8, 5b=8)    | **8** | Idempotenz-/Wettlauf-Pfade einheitlich und laut (erster gewinnt, Kollision → bestehende Zeile nachlesen); `assertAffected`/`assertRecorded` machen stille No-Ops laut; keine Personendaten in Logs/Fehlern/Payloads; kein Audio. Der definierende Mittel-Befund: jeder unerwartete Fehler wird ein nacktes 500 ohne Log/Sentry (5A-01). Dazu Code widerspricht der entschiedenen ADR 0033 (Kassier-Routen live, 5B-01) und Personendaten ohne Löschweg (5B-02).                                                                                                                                       | Besser: AP-030 behoben (verspätete `createOrder`-Wiederholung wirft nicht mehr). Schlechter: Prosa-Rückfall in osm-streets/demo (5A-02).                                                            | Kein stilles 0-EUR (`price_missing`), Zeitlimits gesetzt (lock/statement_timeout), Demo prüft aktiv, dass Notiztext nie ins Protokoll geht.                                   |
| **6 Tests**                                        | **8** | Keine Mocks, alles gegen echtes PostgreSQL mit Laufzeitrolle `fluvo_app` (RLS greift wirklich), Uhr hereingereicht, katalogweiter RLS-Wächter, Zeilenabdeckung 97,48 %, keine `.skip/.only/todo`. Abzug: `beginShift` als einziger Kern-Befehl ohne Concurrency-Test (6-01), Rest-Prozess-Spuren (6-03/6-04), kopierte `sha256Hex` (6-05).                                                                                                                                                                                                                                                            | Besser: per-Tabelle-Grant-Prüfungen in `grants-matrix`/`rls-catalogue` zusammengeführt, +128 Tests. Schlechter: `Pruefrunde 1`-Kommentare nach AP-029-Merge neu in Tests (6-04).                    | Architektur-Fitness-Tests sichern die zehn Regeln, Rennen über `Promise.all` statt Sleeps, bewusste Begründung für echte Uhr in der Sitzung.                                  |
| **7a Projekt-Doku** (7a1=6, 7a2=5, 7a3=7)          | **6** | ADR-/Archiv-Governance stark (7a3), Status-Struktur okay (7a1), aber die Konzept-Schicht (7a2) zieht: 1.631 „Runde N"-Verweise, gestapelte Nachträge, echte Widersprüche an kritischen Stellen (ADR 0033 nicht in FA-Rümpfe nachgezogen 7A2-01, K5-Datenmodell weicht von Migration 0007 ab 7A2-02, Datenwörterbuch verletzt eigene Regel 7A2-03). Status-Doku driftet sichtbar (AP-015 7A1-01, Roadmap 5 APs veraltet 7A1-03) und wird so in jeden Sitzungskontext geladen. Schwerster bestätigter Befund: Mittel (7A2-01, war Hoch).                                                                | Schlechter in 7a2: AP-029 reinigte `src`/Tests, `docs/konzept` nie — Doku-Prosa:src von 7,7:1 auf 9,6:1. Besser: SessionStart-Hook funktioniert wieder, beantwortet-nach-erledigt-Disziplin greift. | architektur.md (K0) laienlesbar und ehrlich bei der Skalierung; ADR-Status-Markierungen und beidseitige Querverweise exzellent; Archiv klar als „nicht maßgeblich" gekapselt. |
| **7b Agenten-Betriebssystem**                      | **7** | Alle 23 Hook-Proben korrekt (blockieren Gefahr, lassen Legitimes durch), Wächter-Agenten scharf und widerspruchsfrei abgegrenzt, AP-029 hält in `.claude`, kein echtes Geheimnis. Abzug: `/verify` widerspricht ADR 0028 und lässt DB-Tests aus (7B-01), Jarvis-Prompt dopplungslastig (7B-02), Geheimnis-Wächter überspringen `.claude/` (7B-03), ungetracktes graphify als stehender Schritt verdrahtet (7B-04).                                                                                                                                                                                    | Besser: AP-029 hält auch in `.claude`, gemeinsame Hook-Helfer. Schlechter: jarvis.md +716 Token, graphify-Verdrahtung, `/verify` nicht auf ADR 0028 nachgezogen.                                    | Hook-Prüfstand ohne Fehltreffer, Agenten laufen auf `claude-opus-4-8` (MEMORY-konform), WCAG-Versionen sind kein Widerspruch (begründet).                                     |
| **7c Doku ↔ Code**                                 | **8** | Primäre Referenz `code-uebersicht.md` auffallend genau: von 22 geprüften konkreten Aussagen stimmen alle bis auf eine kleine Fehlzuordnung. ADRs und die Kern-Skills decken sich bis auf Zeilenebene mit dem Code. Abzug: `entwicklung.md` (Stand 2026-10-14) trägt zwei glatt falsche Aussagen, die ein Neuling direkt befolgt — apps/api „nur eine Hülle" (7C-01), Demo „16 Schritte" (7C-02). Keine Sicherheits-/Mandanten-Aussage falsch.                                                                                                                                                         | Deutlich besser für Doku↔Code: Sicherheits-/Mandanten-Aussagen stimmen durchweg. Relativ schlechter nur `entwicklung.md` (seit AP-027-Stand nicht nachgezogen).                                     | Skill-Code-Schnipsel (withTenant, Übergangstabelle, pg_advisory_xact_lock) wortwörtlich wie die Quelle; 52-Punkte-Stichprobe fast durchweg „stimmt".                          |
| **8 Werkzeuge, Repo und Oberflächen-Prototyp**     | **8** | `.dependency-cruiser.cjs` sichert die Modulgrenze (Regel 2 FEST) voll ab plus no-direct-pg/no-maintenance/no-testing-helpers/no-circular; CI pinnt Actions per SHA und nutzt dasselbe Postgres-Image wie lokal; strenges `tsconfig`; Kontrastprüfung grün. Abzug: Copy-Paste im Prototyp (LOGO ×5, gapTag ×4 8-01), ein Nicht-Token-Rohwert (8-03), mehrere Regeln nur per Disziplin gesichert (8-02). Alles Niedrig.                                                                                                                                                                                 | Besser: eslint+pnpm check+CI als Gate, depcruise erweitert, zehn Demo-Skripte zu einem zusammengelegt. Neu: Prototyp-Schicht mit kleiner Copy-Paste-Schuld (in `docs/`, nicht `src`).               | Reproduzierbare CI, token-disziplinierte `bausteine.css`, osm-streets ist echtes TS mit Tests (98,75 %), lokale Server nur-lesend auf 127.0.0.1 mit Traversal-Guard.          |

### Gesamtnote: **8,0**

Gewichtet nach „Sicherheit, Mandantentrennung und Kern wiegen schwerer als Doku" ergibt sich rechnerisch ~8,1; auf **8,0** gerundet, weil die Breite der Mittel-Befunde (23, viele in der Doku) und die sechs Rückfälle das Bild drücken. Der Code-/Sicherheitskern ist auf Staff-Niveau (Kern 9, Schemas 9, Mandantentrennung 9); er wird von Doku-Drift (7a=6) und einer Handvoll operativer Mittel-Befunde gebremst, nicht von einem einzigen schweren Fehler. Es gibt keinen Blocker und keinen überlebenden Hoch-Befund — das rechtfertigt deutlich über „solide" (7), aber die zwei von Hoch herabgestuften Befunde (ADR-0033-Doku-Drift, `/verify`-Gate) und das 9,6:1-Doku-Verhältnis halten unter 8,5.

---

## 4 Top 10 nach Hebel

Hebel = Risiko × Häufigkeit ÷ Aufwand. Nur nicht-widerlegte Befunde. Doppelte Bereichs-Befunde zusammengeführt (beide IDs genannt).

| Rang | Befund                                                                                                       | Schwere           | Bereich     | Datei:Zeile                                                                                                           | Aufwand | Prüfstatus              | warum hoher Hebel                                                                                                                                                                                                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------ | ----------------- | ----------- | --------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | roadmap.md ist 5 APs veraltet und wird in jeden Sitzungskontext geladen                                      | Mittel            | 7a          | `docs/roadmap.md:3,:65`                                                                                               | S       | nicht gegengeprüft      | Der SessionStart-Hook zieht die Roadmap-Zeilen in **jede** Sitzung; ein 5-AP-veralteter Stand wird so als „aktuell" gezeigt. Eine Zeile korrigieren wirkt bei jedem Start. (bestätigt: AP-041..046 fehlen in roadmap.md)                                                                                            |
| 2    | `/verify` (Phase-5-Gate) weicht von ADR 0028 ab, lässt die DB-Tests aus                                      | Mittel (war Hoch) | 7b          | `.claude/commands/verify.md:9-13`                                                                                     | S       | gegengeprüft: bestätigt | Das Qualitäts-Tor nennt nicht existierende Skripte und ruft `pnpm test:db` nicht auf — der sicherheitskritischste Testteil fehlt im Gate-Befehl. Entschärft, weil `jarvis.md:127` und `git.md:8` vor dem Commit weiter `pnpm check` (inkl. DB-Tests) verlangen; reine Doku-Drift, aber zentral und in S zu beheben. |
| 3    | Prozess-Prosa-Rückfall in `src` und Tests (AP-029 zurück)                                                    | Niedrig           | 3b / 5a / 6 | `packages/db/src/schema/menu-items.ts:36`; `tools/osm-streets/test/*:2`; `packages/schemas/test/street-csv.test.ts:2` | S       | nicht gegengeprüft      | Genau die Prosa, die AP-029 entfernt hat, ist in Post-AP-029-Arbeit (AP-032/033/034) zurück. **Ein** billiger Grep-/Lint-Guard im CI killt die ganze wiederkehrende Klasse auf einmal. (zusammengeführt 3B-01 + 5A-02 + 6-04)                                                                                       |
| 4    | `beginShift` ist der einzige Kern-Befehl ohne Concurrency-Test                                               | Mittel            | 6           | `packages/core/src/begin-shift.ts:72-86`                                                                              | S       | nicht gegengeprüft      | Zwei Tablets/Doppel-Submit sind real; der Renn-Wiederherstellungspfad läuft in **keinem** Test, eine Regression (500 statt `changed:false`) bliebe grün. Idempotenz ist Pflicht-Testbereich. Ein Test nach bestehendem Muster schließt es.                                                                          |
| 5    | Geheimnis-Wächter überspringen den Ordner `.claude/`                                                         | Mittel            | 7b          | `.claude/hooks/pre-write-guard.mjs:18-25`; `pre-bash-guard.mjs:48`                                                    | S       | nicht gegengeprüft      | Das ganze Operating System wird nach origin/main gepusht; ein echtes Geheimnis in einer `.claude/`-Datei würde weder beim Schreiben noch beim Commit erkannt. Latent, aber die Scope-Verengung (nur `lib.mjs` ausnehmen) ist billig.                                                                                |
| 6    | `entwicklung.md` beschreibt apps/api als „nur eine Hülle mit /health"                                        | Mittel            | 7a / 7c     | `docs/entwicklung.md:231`                                                                                             | S       | nicht gegengeprüft      | Glatt falsch (tatsächlich 7 Routendateien, bestätigt) in der Orientierungs-Tabelle, die ein neuer Agent/Neuling zuerst liest — unterschätzt den wichtigsten App-Teil massiv. Eine Zeile. (zusammengeführt 7A3-01 + 7C-01)                                                                                           |
| 7    | Kassier-/Schicht-/Abschluss-Routen live; Demo führt Kassieren vor — widerspricht ADR 0033                    | Mittel            | 5b          | `apps/api/src/app.ts:52-54`; `routes/orders.ts:86`; `demo.ts:790-798`                                                 | M       | nicht gegengeprüft      | ADR 0033 (entschieden) legt fest: fluvo kassiert im Piloten nirgends, Routen stillgelegt. Solange die API kassieren kann, bleibt die fiskalische Frage (Q2) real und die Außendarstellung widersprüchlich. Reine Code-Aufgabe (AP-040), wartet nur auf Sirats Ansage.                                               |
| 8    | Jeder unerwartete Fehler wird ein nacktes 500 ohne Log/Sentry                                                | Mittel            | 5a          | `apps/api/src/app.ts:35,:40`                                                                                          | L       | nicht gegengeprüft      | Im kritischen Pfad (Lock-/Statement-Timeout, Invarianten-Wurf) sieht **niemand** etwas — eine gescheiterte Bestellung verschwindet spurlos. Der definierende stille Fehler. Bekannt/vertagt (Q52), aber hoher Schaden; ein personenfreier `console.error` im 500-Zweig ist sofort billig.                           |
| 9    | Klasse-a-Personendaten gespeichert, aber ohne Löschweg/Auskunft/Löschfrist                                   | Mittel            | 5b          | `packages/core/src/create-order.ts:176-188`                                                                           | L       | nicht gegengeprüft      | Briefing §6 verlangt Auskunft/Export/Löschung per Rufnummer „ab Tag 1". Name/Telefon/Adresse/Notiz werden geschrieben; Löschlauf/Frist fehlen. Vor dem Pilot ein Muss (DSGVO), nicht Nice-to-have. (Q45/Q10)                                                                                                        |
| 10   | ADR 0033 nur per Kopf-Box angeflanscht — FA-15/16-Rümpfe und ganz FA-20 behaupten weiter „in fluvo kassiert" | Mittel (war Hoch) | 7a          | `FA-15:40`, `FA-16:41`, `FA-20:51`                                                                                    | M       | gegengeprüft: bestätigt | Abgenommene Durchstich-Artefakte, aus denen gebaut wird; ein Agent, der den Rumpf liest, baut die compliance-relevante Produktfrage falsch. Herabgestuft, weil Kopf-Box + ADR + Roadmap die richtige Antwort oben tragen und Code hinter AP-040 gated ist.                                                          |

---

## 5 Befunde nach Bereich

Schwere nach Gegenprüfung. Sortierung je Bereich: Schwere, dann Hebel. Widerlegte NICHT hier (es gibt keine). Doppelte zusammengeführt.

### Bereich 1 — Kern

| ID   | Schwere | Datei:Zeile                                          | Beleg / warum es zählt                                                                                                                                                                                                                                                                                                  | Vorschlag                                                                                         | Aufw. | bekannt | Prüfstatus         |
| ---- | ------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----- | ------- | ------------------ |
| 1-01 | Mittel  | `create-order.ts:150-174` / `amend-order.ts:333-357` | `create-order.ts:158 "...options_snapshot)::jsonb,"` vs. `amend-order.ts:343 "...options_snapshot ?? [])::jsonb..."` — identische 13-/11-Spalten-Inserts in `order_items`/`order_revisions` von Hand doppelt, Snapshot-Serialisierung läuft bereits auseinander. Jede neue Spalte muss an zwei Stellen gepflegt werden. | Je einen internen Helfer `insertRevisionItems`/`insertRevisionHead`; Zeilenform vereinheitlichen. | S     | nein    | nicht gegengeprüft |

Niedrig: **1-02** deutsche Bezeichner gegen Regel „Bezeichner Englisch" (`menu-edit-role.ts:20 ANNAHME_ALLOWED`, `settle-shift.ts:76,86 soll/sollRes`); **1-03** mehrere Orchestratoren über ~60-Zeilen-Leitlinie (`amendOrder` ~170, `createOrder` ~154) — reine Länge, keine Verschachtelung.

### Bereich 2 — Typen und Schemas

| ID   | Schwere | Datei:Zeile                              | Beleg / warum es zählt                                                                                                                                                                                                                                                                                                             | Vorschlag                                                                                                                                                            | Aufw. | bekannt      | Prüfstatus         |
| ---- | ------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------ | ------------------ |
| 2-01 | Mittel  | `packages/schemas/src/order-event.ts:46` | `payload: z.record(z.string(), z.unknown()).optional()` — `order_events` ist der unveränderliche GoBD-Trail und muss personenfrei bleiben (ADR 0016), aber das Payload-Schema schließt Personenfelder nicht aus; der Schutz liegt allein im Code jedes Befehls. Ein versehentliches `contact_name`/`phone` käme ungeprüft ins Log. | Payload je Ereignistyp als `discriminatedUnion('type', …)` zentral, am Writer geparst; nur IDs/Rollen/Beträge/Zeiten. Berührt ADR 0016 → architect/compliance-guard. | L     | Q39 / AP-017 | nicht gegengeprüft |

Niedrig: **2-02** 19 ungeparste `*ResultSchema` (Q54: war 18) — Laufzeit-Schemas ohne Verwender, nur von Tests geparst; **2-03** `.nullable().optional()` erlaubt zwei Darstellungen desselben Zustands (`order.ts:54,77-79`); **2-04** kleine doppelte Literal-Listen statt Ableitung aus der Union (`amend-order.ts:34`, `advance-order.ts:21`).

### Bereich 3 — Datenbank und Mandantentrennung

| ID    | Schwere                | Datei:Zeile                                                                             | Beleg / warum es zählt                                                                                                                                                                                  | Vorschlag                                                                                 | Aufw. | bekannt                           | Prüfstatus         |
| ----- | ---------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----- | --------------------------------- | ------------------ |
| 3B-01 | Niedrig · **Rückfall** | `packages/db/src/schema/menu-items.ts:36`; `order-item-notes.ts:6`                      | `menu-items.ts:36 "// Artikelnummer der Karte (AP-032)…"` — AP-Nummern als Ticketspuren aus AP-032/034 zurück in src-Kommentaren; AP-029 hatte genau das entfernt.                                      | AP-Nummern streichen, nur ADR-Nummern/technisches Warum behalten.                         | S     | nein (AP-029 bereinigte dies)     | nicht gegengeprüft |
| 3B-02 | Niedrig                | `menu-item-variants.ts:15`; `order-items.ts:32`                                         | `price_cents`/`tax_cents` ohne `check()`, während jede andere Cent-Spalte einen `>=0`-CHECK trägt — die Defense-in-Depth-Linie ist inkonsistent (roher UPDATE-Pfad schreibt `price_cents`).             | `>=0`-CHECKs in neuer Vorwärts-Migration.                                                 | S     | nein                              | nicht gegengeprüft |
| 3B-03 | Niedrig                | `docker/postgres/init/20-fluvo-roles.sh:33-60`; `ADR 0017:16` vs. `delivery-zones.ts:5` | PostGIS provisioniert, aber keine geometry-Spalte; ADR 0017 („PostGIS, weil Liefergebiet auf räumlichen Abfragen beruht") durch PLZ-Design (ADR 0029) widerlegt — veraltete Begründung kann fehlleiten. | ADR 0017 um Nachtrag ergänzen ODER auf reines postgres-Image umstellen. Mit Sirat klären. | M     | ADR 0017/0029 (Widerspruch offen) | nicht gegengeprüft |
| 3B-04 | Niedrig                | `packages/core/src/order-lines.ts:66-91`                                                | Pro-Position-N+1 beim Auflösen der Bestellzeilen (je Position 1-2 Abfragen); durch Positionsobergrenze beschränkt, aber widerspricht „keine N+1".                                                       | Optional per IN-Liste auflösen, nur bei großen Bestellungen.                              | M     | nein                              | nicht gegengeprüft |

Niedrig (3a): **3A-01** Prozess-Prosa in Migrations-Kommentaren (AP-Nummern/Namen/Daten in 0001/0008/0009; Migrationen sind immutabel → nur Konvention für künftige); **3A-02** `spatial_ref_sys` ist die einzige public-Tabelle ohne RLS (harmlose PostGIS-Referenz, Ausnahme dokumentieren).

Positiv und ausdrücklich bestätigt: alle 30 App-Tabellen RLS+FORCE, Laufzeitrolle ohne BYPASSRLS, Token-Lookup gehärtet (Migration 0010) und mit Zwei-Tenant-Test abgesichert.

### Bereich 4 — API und Sicherheit

Alle Niedrig.

| ID   | Schwere | Datei:Zeile                                      | Beleg / warum es zählt                                                                                                                                                                                         | Vorschlag                                                                       | Aufw. | Prüfstatus         |
| ---- | ------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----- | ------------------ |
| 4-02 | Niedrig | `settlements.ts:24-26`; `business-days.ts:23-25` | Owner-Gate erst **nach** `parseBody` — `staff-admin.ts:34` begründet ausdrücklich das Gegenteil. Kein Authz-Loch (Kern prüft die Rolle selbst), aber ein minimaler Form-Leak und Bruch der eigenen Konvention. | Rollen-Gate vor `parseBody` (wie `staff-admin`) oder `requireOwner`-preHandler. | S     | nicht gegengeprüft |
| 4-03 | Niedrig | `plugins/auth.ts:15`; `auth.ts:12-17`            | Sitzungs-Cookie ohne `__Host-`-Präfix, obwohl Secure+path=/+kein Domain alle Bedingungen erfüllen. Reine Härtung.                                                                                              | `COOKIE_NAME` → `__Host-fluvo_session`.                                         | S     | nicht gegengeprüft |
| 4-04 | Niedrig | `plugins/security-headers.ts:45-51`              | Kein `Strict-Transport-Security`. Für reine JSON-API gut gewählter Satz, HSTS fehlt — typischerweise Edge-Sache (Caddy).                                                                                       | Bestätigen, dass HSTS am Edge gesetzt wird; sonst ergänzen.                     | S     | nicht gegengeprüft |

Niedrig: **4-01** Herkunfts-/Datum-Kommentare in API-Tests (`users-create.db.test.ts:12 "// Sirat, 2026-10-13: …"`).

Nicht als Befund gewertet: HTTP-Rate-Limit fehlt — von Sirat ausdrücklich akzeptiert (Q52, ADR 0025/0026), nicht schlechter geworden.

### Bereich 5 — Stille Fehler und Compliance

| ID    | Schwere | Datei:Zeile                                                | Beleg / warum es zählt                                                                                                                                                                                                                                                                                               | Vorschlag                                                                                                                                     | Aufw. | bekannt           | Prüfstatus         |
| ----- | ------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ----------------- | ------------------ |
| 5A-01 | Mittel  | `apps/api/src/app.ts:35,:40`                               | `fastify({ logger: false })` + `reply.code(500).send({ error: 'internal_error' })` — alle lauten Kern-Würfe (Invarianten, Lock/Statement-Timeout) landen in einem inhaltslosen 500 ohne Log/Sentry. Niemand sieht es: Personal nicht, Anrufer nicht, Sirat nicht. Eine gescheiterte Bestellung verschwindet spurlos. | Q52 schließen: personenfreier Logger + Sentry (EU) im 500-Zweig; der 500-Pfad braucht einen Test. Kurzfristig personenfreier `console.error`. | L     | Q52 / AP-026/015  | nicht gegengeprüft |
| 5B-01 | Mittel  | `app.ts:52-54`; `routes/orders.ts:86`; `demo.ts:790-798`   | Vier Kassier-/Schicht-/Abschluss-Routen registriert und erreichbar, Demo zeigt Barkassieren mit 200 — ADR 0033 §3: „die Routen sind nicht mehr erreichbar". Solange die API kassiert, bleibt die fiskalische Frage (Q2) real.                                                                                        | AP-040 umsetzen (Routen stilllegen, `closeBusinessDay` auf reines Tor, Demo umwidmen); Kern/Tabellen unangetastet. Wartet auf Sirats Ansage.  | M     | AP-040 / ADR 0033 | nicht gegengeprüft |
| 5B-02 | Mittel  | `create-order.ts:176-188`; `order-customer-details.ts:5-8` | `insert into order_customer_details (contact_name, contact_phone, note, delivery_street, …)` — Klasse-a-Daten werden geschrieben, aber es gibt kein privacy-Modul, keinen Löschlauf, keine Löschfrist, keine Auskunft per Rufnummer (Briefing §6 „ab Tag 1"). Architektur korrekt vorbereitet, Funktion fehlt.       | Eigene Scheibe (Q45): regelscharfe Löschung, Auskunft/Export per Rufnummer, Löschfristen als Job. Hängt an Anwalt A1-A6/Q10.                  | L     | Q45 / Q10         | nicht gegengeprüft |

Niedrig: **5A-02** (**Rückfall**) Ticket-/Prozess-Prosa in osm-streets src+Tests und demo (`read-limited-json.test.ts:2 "// Nachbesserung Phase 5 (AP-034, security-reviewer SOLLTE)…"`); **5A-03** Cockpit verschluckt kaputte `settings.json` und unlesbare Event-Zeilen still (`server.mjs:68,:130`); **5B-03** `orders.is_test` fest `false` — Onboarding-/Testbestellungen landen als echte Belege (`create-order.ts:139-143`, Q44).

### Bereich 6 — Tests

| ID   | Schwere | Datei:Zeile                                                                           | Beleg / warum es zählt                                                                                                                                                                                                                                                                        | Vorschlag                                                                                                                                                                       | Aufw. | Prüfstatus         |
| ---- | ------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------ |
| 6-01 | Mittel  | `begin-shift.ts:72-86` (ungetestet); `begin-shift.db.test.ts:94-95` (nur sequenziell) | `catch (error) { if (isUniqueViolation(…)) { const raced = await findOpen();` — merged coverage lässt Z.73-86 ungedeckt; es gibt **kein** `begin-shift-concurrency.db.test.ts`, während jeder andere Befehl eins hat. Zwei gleichzeitige `beginShift` sind real; eine Regression bliebe grün. | `begin-shift-concurrency.db.test.ts` nach Muster `create-invitation-concurrency`: `FLUVO_PG_POOL_MAX=2`, `Promise.all` zweier `beginShift`, erwartet genau eine offene Schicht. | S     | nicht gegengeprüft |

Niedrig: **6-02** deterministische Options-Sortierung des GoBD-Snapshots ungetestet (`order-pricing.ts:48-55`); **6-03** `Sirat+Datum`-Herkunftskommentare 16× in 9 Testdateien (eingefügt vor AP-029-Merge, daher kein Rückfall, aber dieselbe Linie); **6-04** (**Rückfall**) `Pruefrunde 1`-Prosa nach AP-029-Merge neu in Tests (AP-034, git blame 2026-10-16); **6-05** `sha256Hex` 4× lokal statt aus `@fluvo/db/testing`.

### Bereich 7a — Projekt-Doku

| ID     | Schwere               | Datei:Zeile                                      | Beleg / warum es zählt                                                                                                                                                                                                                                                    | Vorschlag                                                                                                      | Aufw. | bekannt                                      | Prüfstatus                                                                                                                                      |
| ------ | --------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 7A2-01 | Mittel (war **Hoch**) | `FA-15:40`, `FA-16:41`, `FA-20:51`               | `FA-15:40 "…wird jedoch in fluvo kassiert"`; `FA-20:51` ebenso, grep `0033` = 0 Treffer. ADR 0033 nur per Kopf-Box in FA-15/16, Rumpf im Präsens „kassiert", FA-20 gar nicht. Abgenommene Durchstich-Artefakte → Agent baut die compliance-relevante Produktfrage falsch. | Rümpfe am Ort der Aussage nachziehen (wie FA-05 per Durchstreichung vorbildlich), statt Kopf-Boxen zu stapeln. | M     | ADR 0033 „Folgen" (FA-20 dort nicht genannt) | **gegengeprüft: bestätigt; Hoch → Mittel** (Kopf-Box+ADR+Roadmap tragen die richtige Antwort oben, Code hinter AP-040 gated, FA-20 ist Entwurf) |
| 7A1-01 | Mittel                | `AP-015-kern-durchstich.md:3` vs. `README.md:21` | AP-015 (zentrales Kern-Epic) Status „vorgeschlagen" in der cockpit-gelesenen Datei, „in Arbeit" in README/Roadmap; Scheiben-Liste AP-017…022 vs. …027. Je nach Quelle anderer Stand des wichtigsten Pakets.                                                               | AP-015-Kopf auf echten Stand, Scheiben-Liste angleichen, veralteten Blockquote entfernen.                      | S     | nein                                         | nicht gegengeprüft                                                                                                                              |
| 7A1-02 | Mittel                | `AP-002-drucker-test.md:53` vs. `:9`             | „Einen Star-Drucker zum Testen (kaufen oder leihen)" — dagegen `:9 "Der Pilot hat keinen Star-Netzwerkdrucker, sondern ein Android-Handgerät". Schickt Sirat zum Kauf unnötiger Hardware.                                                                                 | „Braucht von Sirat" auf Android-Handgerät umschreiben, Star-Kauf streichen.                                    | S     | nein                                         | nicht gegengeprüft                                                                                                                              |
| 7A1-03 | Mittel                | `docs/roadmap.md:3,:65`                          | Stand 2026-10-18; K10-Zeile beschreibt nur bis AP-039, AP-041..046 fehlen ganz (bestätigt). SessionStart-Hook zieht die „in Arbeit"-Zeilen in jede Sitzung → Agent bekommt 5-AP-veralteten Stand als „aktuell".                                                           | K10-Zeile + Stand nachziehen; Roadmap beim `/handoff` mitpflegen.                                              | S     | nein                                         | nicht gegengeprüft                                                                                                                              |
| 7A1-05 | Mittel                | `docs/roadmap.md:65,:47,:54,:56`                 | Riesen-Tabellenzellen (K10 ein ganzer Absatz) + PR-/Merge-Commit-Prosa. Der Hook beschneidet die Zelle auf 300 Zeichen → Agent sieht Abgeschnittenes; PR/Merge-Commits gehören in Git.                                                                                    | Zellen auf einen Satz + Link kürzen, PR-/Merge-Prosa entfernen.                                                | S     | nein                                         | nicht gegengeprüft                                                                                                                              |
| 7A1-06 | Mittel · **Rückfall** | `docs/roadmap.md:5` vs. `:38-52,:54`             | Z.5 „nur die großen Stufen, einen Satz je Schritt" — dennoch wiederholt die Scheiben-Tabelle je Scheibe „fertig (geprüft) <Datum>"; AP-027-Abschluss an 5 Stellen. Genau der AP-029-Vorbefund.                                                                            | Scheiben-Tabelle auf Inhalt+Link, Datum/Status streichen; maßgeblich = AP-Datei + README.                      | M     | nein                                         | nicht gegengeprüft                                                                                                                              |
| 7A2-02 | Mittel                | `er-durchstich.md:283-288,:431`                  | K5-ER-Diagramm und maßgebliche Wort-Tabelle zeigen `collected_*`/`shift_id` an ORDERS — Migration 0007 hat dafür `order_collections`; `:503` gibt selbst zu „nicht die Wahrheit". Meistverlinkter Modell-Artefakt führt überholtes Datenmodell.                           | Diagramm + Wort-Tabelle auf `order_collections` umstellen, Fußnoten-Beichte durch Korrektur ersetzen.          | M     | teilweise (Selbst-Nachtrag)                  | nicht gegengeprüft                                                                                                                              |
| 7A2-03 | Mittel                | `datenwoerterbuch.md:5`                          | „Sobald Code entsteht … ist das Schema maßgeblich … Nie beides pflegen." Code existiert (Migrationen 0000-0013), die 10.544-W-Datei wird trotzdem gepflegt UND ist gedriftet (`order_collections`/`order_item_notes`/`item_number` fehlen).                               | Für gebaute Tabellen auf `packages/schemas` verweisen; nur Ungebautes + DSGVO-Klassen ausführen.               | L     | nein                                         | nicht gegengeprüft                                                                                                                              |
| 7A2-04 | Mittel                | `docs/konzept/*`                                 | 1.631 „Runde N"-Verweise, gestapelte „Nachtrag Runde …"-Blockquotes, „Beantwortet"-Blöcke. Doku-Prosa:src von 7,7:1 auf 9,6:1; dieselbe Prosa, die AP-029 aus src entfernt hat, unberührt in `docs/konzept`.                                                              | Status-Köpfe auf „abgenommen (Datum) + Vorbehalte" kürzen; Doku-Bereinigungs-Scheibe analog AP-029.            | L     | Audit 2026-10-13 (allgemein)                 | nicht gegengeprüft                                                                                                                              |
| 7A2-06 | Mittel                | `FA-16-tagesabschluss-tresen.md:1`               | 7.552 W / 36 Testszenarien für ein Feature, das ADR 0014 zurückstellte und ADR 0033 stilllegte. Voll ausgekreuzt für einen ruhenden Pfad, wird bei jeder Scheibe mitgepflegt.                                                                                             | Auf aktiven Tagesabschluss-Teil eindampfen, Kassier-Teil ruhend knapp halten.                                  | M     | ADR 0014/0033                                | nicht gegengeprüft                                                                                                                              |
| 7A3-01 | Mittel                | `docs/entwicklung.md:231`                        | „apps/api … aktuell nur eine Hülle mit einem /health-Endpunkt" — tatsächlich 7 Routendateien (bestätigt). Orientierungs-Tabelle für Einsteiger. **Identisch mit 7C-01.**                                                                                                  | Zeile aktualisieren oder auf `code-uebersicht.md §3` verweisen.                                                | S     | nein                                         | nicht gegengeprüft                                                                                                                              |
| 7A3-02 | Mittel · **Rückfall** | `code-uebersicht.md:228,:195`                    | `:228 "drei Prüfrunden… In Runde 1 fanden drei Reviewer…"`, 21× „neu in AP-0xx", derselbe Fakt 6×. Prozess-Historie/AP-Marken in der Sirat-Erklärung — das AP-029-Muster in der Doku zurück.                                                                              | §6-Testzahlen/§9-Verlauf raus, Prüfrunden-Prosa/AP-Marken streichen, je Fakt eine Stelle.                      | M     | nein                                         | nicht gegengeprüft                                                                                                                              |

Niedrig (7a): **7A1-04** Q58 beantwortet, steht noch in `open-questions.md:430` → Hook zählt als offen; **7A1-07** (**Rückfall**) Testzahlen/Prüfrunden 3-4× je AP-Datei (`AP-026:37,:80,:97`); **7A2-05** README „Stand 2026-10-12" veraltet + K1-Riesenzelle; **7A2-07** architektur.md:83 nennt PostGIS „für Liefergebiete", K5 nutzt bewusst keins; **7A3-03** Demo 16 vs 18 Schritte (= 7C-02); **7A3-04** veraltete Coverage-Zahl (`entwicklung.md:131 "91 %/75 %"`); **7A3-05** code-uebersicht-Kopf „noch nicht committet" falsch + ADR 0033 nicht eingearbeitet; **7A3-06** Briefing §7/§8 nicht auf ADR 0014/0006/0008 nachgezogen; **7A3-07** Briefing Regel 12 verweist auf repo-fremden Vault-Pfad; **7A3-08** Briefing WCAG 2.1 vs. gelebte 2.2.

### Bereich 7b — Agenten-Betriebssystem

| ID    | Schwere               | Datei:Zeile                                                     | Beleg / warum es zählt                                                                                                                                                                                                                                                | Vorschlag                                                                                                                  | Aufw. | Prüfstatus                                                                                                                                                                                   |
| ----- | --------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7B-01 | Mittel (war **Hoch**) | `.claude/commands/verify.md:9-13`                               | Einzelschritte `pnpm typecheck/lint/prettier --check/depcruise/test --coverage` statt `pnpm check`; `pnpm test:db` fehlt — Phase-5-Gate lässt die DB-/Mandantentrennungs-Tests aus. `durchstich-test.md:6` dieselbe Drift.                                            | `verify.md`/`durchstich-test.md` auf `pnpm check` (+`audit --prod`); stehende Regel: Befehle bei Prüfketten-ADR mitziehen. | S     | **gegengeprüft: bestätigt; Hoch → Mittel** (jarvis.md:127 + git.md:8 erzwingen vor Commit weiter `pnpm check` inkl. DB-Tests; reine Doku-Drift, kein echtes Auslassen des Sicherheitsnetzes) |
| 7B-02 | Mittel                | `jarvis.md:121-128,:35` vs. `CLAUDE.md:45-51`, `rules/git.md:6` | 6-Phasen-Tabelle, Git-Ablauf und Repo-Landkarte dreifach (rules + CLAUDE.md + jarvis.md). jarvis.md (6.175 T) + CLAUDE.md laden bei jeder Hauptsitzung — größter vermeidbarer statischer Kontextposten, läuft leicht auseinander.                                     | jarvis.md auf Jarvis-Spezifisches kürzen, für Regeln/Phasen/Git verweisen.                                                 | M     | nicht gegengeprüft                                                                                                                                                                           |
| 7B-03 | Mittel                | `pre-write-guard.mjs:18-25`; `pre-bash-guard.mjs:48`            | `const isHookOrSkill = file.startsWith(".claude/")` + Commit-Scan `:(exclude).claude` — ein echtes Geheimnis in `.claude/` wird weder beim Schreiben noch beim Commit erkannt, obwohl das OS nach origin/main gepusht wird. Latent (aktuell kein Geheimnis gefunden). | Nur `lib.mjs`/Hooks-Ordner ausnehmen statt ganz `.claude/`; Commit-Scan nicht pauschal ausklammern.                        | S     | nicht gegengeprüft                                                                                                                                                                           |
| 7B-04 | Mittel                | `jarvis.md:39,:197` (uncommittet)                               | Verdrahtet das ungetrackte `graphify` (git ls-files leer) als stehenden „erst den Graphen fragen"-Schritt, dessen Werkzeug selbst „veraltet still" heißt; +716 Token je Sitzung. Beim Committen zeigt das OS auf einen Skill/CLI, die nicht im Repo liegen.           | Entscheiden: graphify einchecken ODER Verdrahtung auf optionalen Ein-Zeiler zurücknehmen.                                  | S     | nicht gegengeprüft                                                                                                                                                                           |

Niedrig (7b): **7B-05** Q55 gegenstandslose Agenten/Skills (voice/printing/fiscal für leere Module) ~0,5k Token/Sitzung; **7B-06** Statuszeile liest alle 10 s die ganze `events.jsonl` (~3 MB); **7B-07** jarvis.md `model: fable` statt `claude-opus-4-8` (MEMORY); **7B-08** Herkunftsstempel im Hook-Kommentar (`pre-write-guard.mjs:35 "(Sirat 2026-10-08)"`); **7B-09** `journal.md` mechanisches Sitzungs-Journal ohne Rotation.

### Bereich 7c — Doku ↔ Code

Ergebnis der Stichprobe (52 Aussagen gegen Code): **49 stimmen, 2 stimmen nicht, 1 teilweise.** Die falschen/teilweisen:

- **stimmt nicht:** `null-mail-provider.ts` gibt den Link „nur zurück" und habe „ein Zeitlimit" (code-uebersicht.md:56) — tatsächlich gibt er `'manual'` zurück, Timeout+Link liegen in `routes/invitations.ts:33-47` (= 7C-03).
- **stimmt nicht:** apps/api „nur eine Hülle mit /health" (entwicklung.md:231) — 7 Routendateien (= 7C-01).
- **stimmt nicht:** Demo „16 Schritte" (entwicklung.md:206) — 18 (= 7C-02).
- **teilweise:** `@fluvo/db` exportiere „nur withTenant und appendOrderEvent" (Skill `fluvo-multi-tenant`:28) — zusätzlich `pgError`, `sql`, `Tx`, 4 Token-Resolver, `hashAuthToken` (= 7C-04).
- **teilweise:** ADR 0032 nennt `bausteine.md`, fehlt im Live-Ordner (= 7C-05).
- **teilweise:** Tresen-Routen „nicht mehr erreichbar" (ADR 0033:18) — noch aktiv; ADR scopt die Stilllegung als künftiges AP (Überschneidung mit 5B-01).
- **teilweise:** Coverage „91 %/75 %" (entwicklung.md:131) — als historische AP-017-Zahl ausgewiesen, heute merged 96,76 %/84,4 %.

| ID    | Schwere | Datei:Zeile               | Beleg / warum es zählt                                                                                                                      | Vorschlag                                           | Aufw. | Prüfstatus         |
| ----- | ------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----- | ------------------ |
| 7C-01 | Mittel  | `docs/entwicklung.md:231` | apps/api „nur eine Hülle mit /health" — glatt falsch (Rest aus AP-014-Gerüst), unterschätzt den wichtigsten Teil. **Identisch mit 7A3-01.** | Ist-Stand oder Verweis auf `code-uebersicht.md §3`. | S     | nicht gegengeprüft |

Niedrig (7c): **7C-02** Demo 16 vs 18 (= 7A3-03); **7C-03** Null-Mail-Adapter-Fehlzuordnung; **7C-04** `@fluvo/db`-Exportliste veraltet; **7C-05** `bausteine.md` im ADR 0032 genannt, fehlt im Ordner.

Ausdrücklich gut: Routen-Tabelle 1:1, Skill-Code-Schnipsel wortwörtlich wie Quelle, Zahlenwerte (PIN 4-6, 5 Versuche/5 min, Cent-Obergrenzen, Tagesgrenze 04:00) auf die Konstante genau.

### Bereich 8 — Werkzeuge, Repo und Oberflächen-Prototyp

Alle Niedrig.

| ID   | Schwere | Datei:Zeile                                      | Beleg / warum es zählt                                                                                                                                                                                                                                               | Vorschlag                                                                                 | Aufw. | Prüfstatus                 |
| ---- | ------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----- | -------------------------- |
| 8-01 | Niedrig | `docs/konzept/oberflaechen/prototyp/*/render.js` | LOGO byte-identisch in 5 `render.js`, `readTheme/applyTheme` doppelt (switcher.js besitzt es schon), `gapTag` 4× (eine ohne `aria-hidden` → bereits Drift), `.gap`-CSS 5×. Dieselbe Kopien-Klasse wie AP-029, nun im Prototyp; Blaupausen-Risiko für apps/web-staff. | LOGO/gapTag/Theme nach `shared/app.js`, `.gap` einmal in `shared/base.css`.               | S     | nicht gegengeprüft         |
| 8-02 | Niedrig | `eslint.config.mjs:35-44`                        | enum-Verbot, no-empty, Guard gegen bare `new Date()`/`Date.now()` im Kern, ban-ts-comment fehlen — nur per Disziplin gehalten. Eine Regression (nicht-deterministische Uhr) fiele erst im Review/als Flaky-Test auf.                                                 | `no-restricted-syntax`-Guard gegen bare `new Date()`/`Date.now()` in `packages/core/src`. | S     | ADR 0028 (bewusst minimal) | nicht gegengeprüft |

Niedrig: **8-03** Rohwert `rgb()` statt Token (`bausteine.css:324`, gegen eigene Nur-Token-Regel); **8-04** `annahme-bestellung/render.js` 2623 Zeilen (Prototyp, vertretbar); **8-05** Prozess-Spuren (23× AP-nnn, 35× Sirat+Datum) im Prototyp-JS — wandern in die echte App, falls Vorlage.

---

## 6 Rückfälle seit AP-029

AP-029 (Merge 5e895c5, 2026-10-15) hatte Prozess-Prosa aus src/Tests entfernt, Kopien durch gemeinsame Helfer ersetzt, den AP-Abschluss auf wenige Stellen reduziert. Sechs Befunde holen Teile davon zurück. Alle entstanden in Post-AP-029-Arbeit (AP-032/033/034, Commits ab 2026-10-16).

### R1 — Ticket-/Prozess-Prosa zurück in src und Tests (3B-01, 5A-02, 6-04)

Zurückgekommen: AP-Nummern, „Pruefrunde", „Phase n", „security-reviewer SOLLTE", „Nachbesserung Bn" in neuem src/Test-Code.

- Beleg: `menu-items.ts:36 "// Artikelnummer der Karte (AP-032)"`; `read-limited-json.test.ts:2 "// Nachbesserung Phase 5 (AP-034, security-reviewer SOLLTE)"`; `street-csv.test.ts:2 "// Nachbesserung S2 (AP-034, Pruefrunde 1)"` (git blame 2026-10-16, nach dem Merge).
- **Vorbeugung (Lint/CI):** ESLint-Regel `no-restricted-syntax` mit Kommentar-Matcher ODER — zuverlässiger für Kommentare — ein Grep-Schritt in `.github/workflows/ci.yml`, der über `packages/**/src`, `packages/**/test`, `apps/**/{src,demo}`, `tools/**/src` läuft und bei `AP-\d{3}`, `Pruefrunde`, `Phase \d`, `Runde \d`, `Nachbesserung [A-Z]?\d`, `security-reviewer`, `(Sirat|Jarvis),? \d{4}-\d{2}-\d{2}` in `.ts`-Kommentaren mit Exit 1 abbricht (ADR-Nummern `ADR \d{4}` ausgenommen). Zusätzlich eine Zeile in `.claude/rules/typescript.md`: „Kommentare tragen nur technisches Warum; keine AP-Nummern, Prüfrunden, Phasen, Namen oder Daten in src/Tests — ADR-Verweise erlaubt."

### R2 — Per-AP-Abschluss wieder an mehreren Stellen (7A1-06)

Zurückgekommen: derselbe AP-Status/Abschluss (AP-027: 5 Stellen) entgegen der eigenen Roadmap-Ansage „ein Satz je Schritt".

- Beleg: `roadmap.md:5` vs. `:38-52,:54` (Scheiben-Tabelle wiederholt „fertig (geprüft) <Datum>").
- **Vorbeugung (Regel + Hook):** Regel in `.claude/commands/handoff.md` + Agent `doc-updater`: „Status = AP-Datei (einzige Quelle), Backlog-Zeile = README; Roadmap trägt je Scheibe nur Inhalt+Link, kein Datum/Status, keine PR-/Merge-Commits." Ergänzend ein `/handoff`-Schritt, der per Grep prüft, dass eine AP-Nummer mit „fertig (geprüft)" höchstens in AP-Datei + README steht.

### R3 — Testzahlen/Prüfrunden mehrfach je AP-Datei (7A1-07)

Zurückgekommen: dieselben Testzahlen 3-4× in einer AP-Datei (Abnahmekriterien + Arbeitszyklus + Ergebnis).

- Beleg: `AP-026:37,:80,:97,:99` (Testzahl „538/568" vierfach).
- **Vorbeugung (Regel):** In `docs/arbeitspakete/_vorlage.md` festhalten: Testzahlen/Prüfrunden nur einmal unter „geprüft:" der Abnahmekriterien; der Ergebnis-Abschnitt nennt nur Neues (Dateien/ADRs/offene Reste). Keine maschinelle Prüfung nötig, aber vom `doc-updater` beim Abschluss durchzusetzen.

### R4 — code-uebersicht.md mit Prozess-Spuren aufgebläht (7A3-02)

Zurückgekommen: Prüfrunden-Anekdoten, AP-Testzahlen, 21× „neu in AP-0xx" in der Sirat-Code-Erklärung.

- Beleg: `code-uebersicht.md:228 "drei Prüfrunden… In Runde 1 fanden drei Reviewer…"`, `:195` AP-Testzahlen.
- **Vorbeugung (Regel):** `code-uebersicht.md` erklärt den **Code-Stand**, nicht seine Entstehung — Regel im Agent `code-erklaerer`: kein Änderungsverlauf, keine AP-Marken, keine Prüfrunden; je Fakt eine Stelle. Derselbe Grep-CI-Schritt aus R1 kann optional auf `docs/code-uebersicht.md` ausgeweitet werden (`neu in AP-`, `Prüfrunde`).

### Nicht als Rückfall gewertet (aber dieselbe Linie)

`6-03`/`4-01` (Sirat+Datum in Tests, ~16-21×) und `3A-01` (Prosa in Migrations-Kommentaren) tragen dieselbe Prosa-Klasse, wurden aber **vor** dem AP-029-Merge eingefügt bzw. liegen in immutablen Migrationen — die R1-Grep-Regel fängt künftige Fälle, die Alt-Bestände bleiben (Migrationen werden nie nachträglich geändert).

## 7 Doku: Inventar, Ziel-Bild, Ersparnis

284 Doku-Dateien (`docs/`, `.claude/`, `CLAUDE.md`, `README.md`), 522.402 Wörter. Nach der Gegenposition (zweite Runde, Unterabschnitt unten) lassen die Prüfer 177 so, kürzen 43 und archivieren 64 — gelöscht wird nichts (erste Runde: 182/38/64; jeder Lösch-Hinweis wurde verworfen oder liegt als Sirat-Entscheidung vor). Maßstab (Sirat): ein neuer Agent muss in fünf Minuten wissen, was gilt. Einordnung je Datei unten, danach Bilanz, Ziel-Bild „eine Information, ein Ort", erwartete Ersparnis, die Lösch-/Archiv-Prüfung und die Gegenposition (zweite Runde).

### Doku-Inventar

Spalten: Datei (Basisname unter der Ordner-Überschrift) · Wörter · Leser · einzige Quelle für … · Einordnung · Begründung. Ordner alphabetisch, Wurzel zuerst.

#### `(Wurzel)` — 2 Dateien, 1.336 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `CLAUDE.md` | 1032 | automatisch bei Sitzungsstart (jeder Agent) | die zehn Regeln, Verbindlichkeitsstufen [FEST]/[STACK]/[OFFEN] | Kürzen → 905 (nach Gegenposition) | Kanonische Projektanweisung, in jeden Systemprompt geladen; einzige Quelle der zehn Regeln — die bleiben unberührt. Nach Gegenposition: der Durchstich-Spur-Abschnitt (Z.59-61) ist die dritte Kopie derselben Regel (schon Z.16 und jarvis.md §4b) und wird auf zwei Zeilen + Verweis auf ADR 0014/jarvis §4b gekürzt. Workflow-Tabelle/Git-Ablauf doppeln jarvis.md (Befund). (erste Runde: Behalten) |
| `README.md` | 304 | Sirat und jeder neue Entwickler/Agent beim Einstieg (in=55) | Repo-Einstieg: Zweck, Starten, Wo-was-liegt | Behalten | Knapper, aktueller Repo-Einstieg (304 W), einzige Einstiegsseite; Starten-Block überlappt mit entwicklung.md, bleibt aber als Kurzfassung vertretbar. |

#### `.claude` — 2 Dateien, 263 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `launch.json` | 35 | Code (preview_start) | Dev-Server-Konfigurationen (cockpit, prototyp) | Behalten | Aktuell (prototyp 2026-10-18), knapp. |
| `settings.json` | 228 | Code (Harness beim Start) | Hook-/Agent-/Statusline-Verdrahtung | Behalten | Maßgebliche Verdrahtung; agent=jarvis, alle Hooks registriert. |

#### `.claude/agents` — 19 Dateien, 10.109 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `a11y-architect.md` | 883 | Agent (Jarvis, bei Oberflaechen/K10) | Barrierefreiheits-Review (WCAG 2.2) + UX-Liste | Behalten | Oberflaechen-Code fehlt, aber aktiv fuer K10-Prototypen (AP-038 ff.). Groeßter Nicht-Jarvis-Agent; UX-Liste aus MIT-Quelle. |
| `architect.md` | 241 | Agent (von Jarvis bei [FEST]/[STACK]/ADR) | Architektur-Hueter-Checkliste, ADR-Anlage | Behalten | Aktiv, scharf abgegrenzt, aktuell. |
| `build-error-resolver.md` | 177 | Agent (Jarvis, bei rotem Build) | Minimal-Fix-Vorgehen | Behalten | Aktiv, duenn, aktuell. |
| `code-erklaerer.md` | 701 | Agent (Jarvis, Phase 6) | Aufbau von docs/code-uebersicht.md | Behalten | Aktiv, aktuell; einmalige Quelle fuer die Sirat-Uebersicht. |
| `code-reviewer.md` | 249 | Agent (Jarvis, Phase 4) | Code-Review-Checkliste | Behalten | Aktiv, aktuell; enthaelt React/PWA-Punkte fuer noch fehlenden Code. |
| `compliance-guard.md` | 293 | Agent (Jarvis, Phase 4) | Compliance-Bauvorgaben-Checkliste | Behalten | Aktiv; Body nennt WCAG 2.1 (bewusst, Rechtsbasis), a11y-Skill 2.2 — reconciled, kein Widerspruch. |
| `database-reviewer.md` | 277 | Agent (Jarvis, Phase 4 bei DB) | DB-Review-Checkliste | Behalten | Aktiv, aktuell. |
| `doc-updater.md` | 216 | Agent (Jarvis, Phase 6) | Doku-Pflege-Zustaendigkeiten | Behalten | Aktiv, aktuell. |
| `e2e-runner.md` | 246 | Agent (geplant, derzeit ungenutzt) | Fach-Checkliste fuer kuenftigen Code | Behalten | Noch gegenstandslos (Q55): zugehoeriger Code existiert nicht. Behalten fuer spaeter; Beschreibung kostet je Sitzung Kontext. |
| `jarvis.md` | 3391 | automatisch bei Sitzungsstart (nur Hauptsitzung) | Rolle+Werkzeugkasten des Generalagenten, Business-Brain-Landkarte | Kürzen → 2400 | 6.175 Token je Jarvis-Sitzung, groeßter statischer Kontextposten (+716 T seit AP-029). Repo-Landkarte, Git-Ablauf und 6-Phasen-Tabelle doppeln CLAUDE.md/rules — auf Verweise kuerzen. |
| `planner.md` | 225 | Agent (Jarvis, Phase 1) | Planer-Format (PR-Scheiben) | Behalten | Aktiv, duenn, aktuell. |
| `react-reviewer.md` | 637 | Agent (geplant, derzeit ungenutzt) | Fach-Checkliste fuer kuenftigen Code | Behalten | Noch gegenstandslos (Q55): zugehoeriger Code existiert nicht. Behalten fuer spaeter; Beschreibung kostet je Sitzung Kontext. |
| `requirements-engineer.md` | 526 | Agent (Jarvis, Konzeptphase) | Konzept-Entwurfsregeln | Behalten | Aktiv in Konzeptphase, aktuell (ADR 0014). |
| `security-reviewer.md` | 257 | Agent (Jarvis, Phase 4/5) | Sicherheits-Pruefpunkte | Behalten | Aktiv, aktuell, klare Abgrenzung zu tenant-isolation-guard. |
| `silent-failure-hunter.md` | 233 | Agent (Jarvis, Webhooks/Druck/Jobs) | Liste verschluckter Fehler | Behalten | Aktiv, aktuell. |
| `tdd-guide.md` | 257 | Agent (Jarvis, Phase 2) | Pflicht-Testbereiche-Tabelle | Behalten | Aktiv, aktuell; ueberlappt leicht mit rules/testing.md (gewollt, Rollenebene). |
| `tenant-isolation-guard.md` | 319 | Agent (Jarvis, Phase 4 bei DB/Routen) | Mandantentrennungs-Angriffsliste | Behalten | Aktiv, exzellent abgegrenzt (delegiert Rest an security-reviewer). |
| `type-design-analyzer.md` | 669 | Agent (Jarvis, Schemas/Kern-Typen) | Typ-Design-Pruefung (vier Fragen) | Behalten | Aktiv, aktuell; MIT-Herkunftszeile legitim. |
| `voice-integrator.md` | 312 | Agent (geplant, derzeit ungenutzt) | Fach-Checkliste fuer kuenftigen Code | Behalten | Noch gegenstandslos (Q55): zugehoeriger Code existiert nicht. Behalten fuer spaeter; Beschreibung kostet je Sitzung Kontext. |

#### `.claude/commands` — 7 Dateien, 1.179 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `council.md` | 351 | Agent (Jarvis bei /council) | Rat-der-vier-Stimmen-Ablauf | Behalten | Aktuell, eigenstaendiger Mehrwert. |
| `durchstich-test.md` | 92 | Agent (Jarvis bei /durchstich-test) | Gesamtstand-Pruefablauf | Behalten | Korrigieren (Befund): pnpm test (nur unit) statt pnpm check; ruft dormant e2e-runner. |
| `handoff.md` | 154 | Agent (Jarvis bei /handoff) | Ablauf Phase 6 + Retro | Behalten | Aktuell (2026-10-06), passt zum Zyklus. |
| `konzept.md` | 177 | Agent (Jarvis bei /konzept) | Konzeptarbeit-Ablauf | Behalten | Aktuell (ADR 0014), passt. |
| `plan.md` | 75 | Agent (Jarvis bei /plan) | Ablauf des /plan-Befehls | Behalten | Passt zum Arbeitszyklus Phase 1, aktuell. |
| `review.md` | 124 | Agent (Jarvis bei /review) | Reviewer-Auswahl Phase 4 | Behalten | Aktuell (2026-10-14), dedupliziert Waechter; nennt dormant react/a11y/voice bedingt (harmlos). |
| `verify.md` | 206 | Agent (Jarvis bei /verify) | Ablauf Phase 5 | Behalten | MUSS korrigiert werden (Befund): listet Einzelschritte statt pnpm check, laesst test:db aus — widerspricht ADR 0028. |

#### `.claude/hooks` — 8 Dateien, 2.946 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `lib.mjs` | 416 | Code (von allen Hooks importiert) | Geheimnis-Muster + Hilfsfunktionen | Behalten | Gemeinsame Helfer, sauber, getestet funktionsfaehig. |
| `log-event.mjs` | 237 | Code (Hook-Ereignisse) -> Cockpit | Cockpit-Ereignisstrom (nur Metadaten) | Behalten | Schreibt events.jsonl fuer das Cockpit; maskiert Geheimnisse, keine Personendaten. |
| `post-edit-checks.mjs` | 442 | Code (PostToolUse Write/Edit) | Format/Typen/PII-Nachpruefung | Behalten | Funktioniert; feuert aber auch auf Dateien außerhalb des Repos (Scratch) — kosmetisch. |
| `pre-bash-guard.mjs` | 302 | Code (PreToolUse Bash/PowerShell) | Befehls-Waechter (Push/Audit-Log/Vault/Schema) | Behalten | Blockiert im Test alle 11 Gefahren-Proben korrekt; laesst Harmloses durch. Commit-Scan ueberspringt .claude (Befund). |
| `pre-write-guard.mjs` | 608 | Code (PreToolUse Write/Edit) | Datei-Waechter (Vault/Geheimnis/RLS/Modulgrenze) | Behalten | Blockiert im Test alle Verstoß-Proben korrekt, Legitimes passt durch. Geheimnis-Scan ueberspringt .claude (Befund). |
| `session-end.mjs` | 214 | Code (SessionEnd) -> journal.md | mechanisches Sitzungs-Journal | Behalten | Schreibt git-status-Auszug; redundant mit /handoff, aber lokal und billig. |
| `session-start.mjs` | 470 | Code (SessionStart) -> Kontext | Sitzungs-Startkontext (Stand/Fragen/Uebergabe) | Behalten | ~2.160 T je Sitzung; nur lesend, nuetzlicher Stand. Business Brain nur Log-Ueberschriften. |
| `statusline.mjs` | 257 | Code (Statuszeile alle 10 s) | Statuszeilen-Inhalt | Behalten | Funktioniert; liest je Refresh die ganze events.jsonl (~3 MB) — I/O-Smell (Befund). |

#### `.claude/rules` — 4 Dateien, 744 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `git.md` | 157 | automatisch bei Sitzungsstart (@Import) | Git-Konventionen (Zweig/Commit/Push) | Behalten | Maßgebliche Git-Regel; jarvis.md:35 und CLAUDE.md wiederholen den Ablauf (Befund). |
| `security.md` | 189 | automatisch bei Sitzungsstart (@Import) | Sicherheits-/Datenschutz-Code-Regeln | Behalten | Maßgeblich, von 24 Dateien referenziert, aktuell. |
| `testing.md` | 175 | automatisch bei Sitzungsstart (@Import) | Test-Standard (Pflicht-Testbereiche) | Behalten | Maßgeblich; nennt pnpm check als Gate (ADR 0028), aktuell. |
| `typescript.md` | 223 | automatisch bei Sitzungsstart (@Import in CLAUDE.md) | TypeScript-Code-Standard | Behalten | Maßgeblicher Code-Standard, von 17 Dateien referenziert, duenn und aktuell. |

#### `.claude/skills/fluvo-accessibility` — 1 Dateien, 942 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 942 | Agent (bei Oberflaechen, vor Review) | Barrierefreiheits-Bauvorgaben (WCAG 2.2) | Behalten | Aktiv fuer K10-Prototypen; reconciled 2.1/2.2 sauber. |

#### `.claude/skills/fluvo-compliance` — 1 Dateien, 701 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 701 | Agent (Personendaten/Logging/Website) | Compliance-Umsetzungs-Checkliste | Behalten | Aktiv, aktuell. |

#### `.claude/skills/fluvo-core-domain` — 1 Dateien, 3.656 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 3656 | Agent (bei Arbeit in packages/core) | Domaenenmodell-Referenz des Kerns | Behalten | Aktiv, groeßter Skill; 20 AP-Verweise. Inhaltstiefe gehoert zu 7c; strukturell noetig und einmalige Quelle. |

#### `.claude/skills/fluvo-design-system` — 1 Dateien, 594 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 594 | Agent (bei Oberflaechen/K10) | Design-System Fokus (Tokens-Verweis, Markenregeln) | Behalten | Aktiv fuer K10-Prototypen, aktuell (ADR 0032). |

#### `.claude/skills/fluvo-fiscal` — 1 Dateien, 529 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 529 | Agent (geplant, derzeit ungenutzt) | Fachwissen fuer fiscal-Modul | Behalten | Gegenstandslos (Q55): fiscal-Modul existiert nicht. Behalten fuer spaeter; Beschreibung kostet Kontext. |

#### `.claude/skills/fluvo-multi-tenant` — 1 Dateien, 1.483 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 1483 | Agent (neue Tabellen/Routen/Jobs) | Mandantentrennungs-Muster | Behalten | Aktiv, zentral; ueberlappt bewusst mit database-reviewer/Hook (Rollen- vs. Referenzebene). |

#### `.claude/skills/fluvo-offline-pwa` — 1 Dateien, 475 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 475 | Agent (geplant, derzeit ungenutzt) | Fachwissen fuer apps/web-staff | Behalten | Gegenstandslos (Q55): apps/web-staff existiert nicht. Behalten fuer spaeter; Beschreibung kostet Kontext. |

#### `.claude/skills/fluvo-printing` — 1 Dateien, 436 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 436 | Agent (geplant, derzeit ungenutzt) | Fachwissen fuer printing-Modul | Behalten | Gegenstandslos (Q55): printing-Modul existiert nicht. Behalten fuer spaeter; Beschreibung kostet Kontext. |

#### `.claude/skills/fluvo-voice` — 1 Dateien, 535 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 535 | Agent (geplant, derzeit ungenutzt) | Fachwissen fuer voice-Modul | Behalten | Gegenstandslos (Q55): voice-Modul existiert nicht. Behalten fuer spaeter; Beschreibung kostet Kontext. |

#### `.claude/skills/graphify` — 2 Dateien, 5.819 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `.graphify_version` | 1 | Code (graphify-CLI) | graphify-Versionsstempel | Behalten | Werkzeug-Metadatei (0.9.92), ungetrackt. |
| `SKILL.md` | 5818 | Agent (bei Wissensgraph-Fragen) | Bedienung des graphify-Werkzeugs | Behalten | Fremdwerkzeug (v0.9.92), lokal installiert, aber UNGETRACKT. Wird von jarvis.md verdrahtet (Befund): entweder committen oder Verdrahtung zuruecknehmen. |

#### `.claude/skills/graphify/references` — 8 Dateien, 6.100 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `add-watch.md` | 395 | Agent (graphify-Skill bei Bedarf) | Detail-Referenz des graphify-Werkzeugs | Behalten | Fremdwerkzeug-Referenz, ungetrackt, nur bei Bedarf geladen. |
| `exports.md` | 694 | Agent (graphify-Skill bei Bedarf) | Detail-Referenz des graphify-Werkzeugs | Behalten | Fremdwerkzeug-Referenz, ungetrackt, nur bei Bedarf geladen. |
| `extraction-spec.md` | 1038 | Agent (graphify-Skill bei Bedarf) | Detail-Referenz des graphify-Werkzeugs | Behalten | Fremdwerkzeug-Referenz, ungetrackt, nur bei Bedarf geladen. |
| `github-and-merge.md` | 271 | Agent (graphify-Skill bei Bedarf) | Detail-Referenz des graphify-Werkzeugs | Behalten | Fremdwerkzeug-Referenz, ungetrackt, nur bei Bedarf geladen. |
| `hooks.md` | 193 | Agent (graphify-Skill bei Bedarf) | Detail-Referenz des graphify-Werkzeugs | Behalten | Fremdwerkzeug-Referenz, ungetrackt, nur bei Bedarf geladen. |
| `query.md` | 1815 | Agent (graphify-Skill bei Bedarf) | Detail-Referenz des graphify-Werkzeugs | Behalten | Fremdwerkzeug-Referenz, ungetrackt, nur bei Bedarf geladen. |
| `transcribe.md` | 418 | Agent (graphify-Skill bei Bedarf) | Detail-Referenz des graphify-Werkzeugs | Behalten | Fremdwerkzeug-Referenz, ungetrackt, nur bei Bedarf geladen. |
| `update.md` | 1276 | Agent (graphify-Skill bei Bedarf) | Detail-Referenz des graphify-Werkzeugs | Behalten | Fremdwerkzeug-Referenz, ungetrackt, nur bei Bedarf geladen. |

#### `.claude/skills/konzept-anwendungsfall` — 1 Dateien, 696 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 696 | Agent (requirements-engineer/Jarvis in Konzeptphase) | Format des jeweiligen Konzept-Artefakts | Behalten | Aktiv in Konzeptphase (ADR 0014), aktuell. |

#### `.claude/skills/konzept-diagramme` — 1 Dateien, 596 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 596 | Agent (requirements-engineer/Jarvis in Konzeptphase) | Format des jeweiligen Konzept-Artefakts | Behalten | Aktiv in Konzeptphase (ADR 0014), aktuell. |

#### `.claude/skills/konzept-gespraechsdesign` — 1 Dateien, 763 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 763 | Agent (requirements-engineer/Jarvis in Konzeptphase) | Format des jeweiligen Konzept-Artefakts | Behalten | Aktiv in Konzeptphase (ADR 0014), aktuell. |

#### `.claude/skills/konzept-vertraege` — 1 Dateien, 782 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 782 | Agent (requirements-engineer/Jarvis in Konzeptphase) | Format des jeweiligen Konzept-Artefakts | Behalten | Aktiv in Konzeptphase (ADR 0014), aktuell. |

#### `.claude/skills/new-module` — 1 Dateien, 338 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 338 | Agent (beim ersten Anlegen eines Moduls) | Modul-Geruest-Anleitung | Behalten | Aktiv, wird mit erstem Modul gebraucht. |

#### `.claude/state` — 2 Dateien, 100.163 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `events.jsonl` | 97586 | Code/Cockpit + statusline | Maschinen-Ereignislog fuers Cockpit | Behalten | Gitignored, rotiert bei 5 MB, nur Metadaten. Noetig fuers Cockpit; nicht im Kontext. |
| `journal.md` | 2577 | Sirat (selten) / faktisch niemand | mechanisches git-status-Journal je Sitzung | Behalten | Gitignored, vom session-end-Hook erzeugt; redundant mit /handoff, waechst ohne Rotation. Geringer Wert, aber billig und lokal. |

#### `docs` — 6 Dateien, 26.990 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `briefing.md` | 2335 | Agent vor nicht-trivialer Aufgabe (laut CLAUDE.md), Sirat (in=21) | Produktvision, [FEST]-Produktentscheidungen, [STACK]-Techwahl, Architektur-Überblick, Compliance-Bauvorgaben | Behalten | Deklarierte Quelle der Wahrheit und einzige Stelle für Vision/FEST/STACK; nicht archivierbar, aber §7/§8 brauchen eine Nachzieh-Notiz auf die neueren ADRs (siehe Befunde). |
| `code-uebersicht.md` | 7893 | Sirat (Leser laut Dateikopf; in=19) | zusammenhängende Erklärung des gebauten Codes in Alltagssprache für Sirat | Kürzen → 3500 | Nötig als Sirat-Erklärung, aber auf ~7900 W aufgebläht: 21 'neu in AP-xxx'-Marken, §9 Änderungsverlauf (dubliert Roadmap/AP), §6 AP-Testzahlen und §4 Prüfrunden-Prosa raus; derselbe Fakt (z. B. Positionsnotiz) 6× — auf einen Ort je Fakt kürzen. |
| `entwicklung.md` | 2122 | Sirat und neuer Entwickler/Agent beim Aufsetzen (in=18) | Entwickler-Anleitung: Setup, Prüfkette, DB, Migrationen, Fehlerbehebung | Behalten | Einzige Entwickler-Anleitung, inhaltlich gebraucht, aber mehrere Falschaussagen korrigieren (siehe Befunde). |
| `open-questions-erledigt.md` | 2746 | Agent/Sirat beim Nachschlagen einer geschlossenen Frage; verlinkt aus open-questions.md | Archiv der beantworteten Fragen mit ADR-Verweis | Behalten | Sauberes Archiv (Q13..Q42), verhindert Wieder-Diskussion; Kopf Stand 2026-10-14 veraltet und Q58 fehlt noch. |
| `open-questions.md` | 10802 | SessionStart-Hook (Frage-Ueberschriften) + Cockpit + Jarvis + Sirat | alle offenen/teilbeantworteten [OFFEN]-Fragen Q1..Q62 mit Entscheidungs-Spur | Behalten | Register mit funktionierender beantwortet->erledigt-Disziplin; nur Q58 ist beantwortet, aber nicht ausgelagert (Hook zaehlt es als offen). |
| `roadmap.md` | 1092 | SessionStart-Hook (in-Arbeit-Zeilen) + Jarvis + Sirat | die grossen Bau-Stufen (Briefing 7) und ihre Reihenfolge | Kürzen → 650 (nach Gegenposition) | Stufen-Uebersicht noetig, aber 5 APs veraltet, Riesen-Zellen (K10/AP-024) und die Scheiben-Tabelle wiederholen den Per-AP-Status entgegen der eigenen Ansage (Z.5). Nach Gegenposition: beide Status-Tabellen (Scheiben + Konzept-Fortschritt, Z.34-65) ganz streichen, nur Verweis; Stufen-/Bauschritte-Tabellen (Hook-Signal) bleiben (erste Runde: 700). |

#### `docs/arbeitspakete` — 46 Dateien, 52.915 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `_vorlage.md` | 410 | Jarvis/planner beim Anlegen eines AP; Format-Vorbild fuers Cockpit | das AP-Dateiformat (Kopffelder, Arbeitszyklus) das das Cockpit parst | Behalten | Aktuelle, einzige Formatquelle; alle AP-Dateien folgen ihr und das Cockpit parst genau diese Felder. |
| `AP-001-rufumleitung-test.md` | 393 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Stand/Reste des Rufumleitungs-Risikotests (R1) | Behalten | Aktiver Risikotest (freigegeben); Rang-Halbsatz Ergebnis fehlt leicht veraltet ggue. README, inhaltlich aber korrekt offen. |
| `AP-002-drucker-test.md` | 515 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Entscheidungsvorlage Druckweg am Annahme-Geraet (R2) | Behalten | 2026-10-06 korrekt auf Android-Handgeraet umgebaut, aber Braucht von Sirat (Z.53) verlangt noch einen Star-Drucker zu kaufen - widerspricht dem Umbau. |
| `AP-003-fachliche-anwendungsfaelle.md` | 2459 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Abnahme-Stand K1 (welche FA-Faelle abgenommen/offen) | Kürzen → 700 (nach Gegenposition) | Einzige AP-seitige Zusammenfassung des K1-Abnahmestands. Nach Gegenposition: Der Ergebnis-Abschnitt (Z.55-91) ist ein Runden-Protokoll, kein FA-Katalog (den fuehrt konzept/README Z.42-67); Abnahmestand steht kompakt in der Abschluss-Box (Z.13), ADR 0006-0012 und der Archiv-Mitschrift. Abschluss-Box, Verweise, Vormerkungen K3/K9 bleiben (erste Runde: Behalten). |
| `AP-004-prozessmodell.md` | 275 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Konzept K2 | Behalten | Duenn gehalten wie von ADR 0014 gefordert (vorgeschlagen, waechst mit dem Code). |
| `AP-005-zustandsmodell.md` | 811 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Abnahme-Stand K3 (Zustandsmodell) | Behalten | Abgenommenes Konzept-AP, einzige AP-seitige Zusammenfassung von K3. |
| `AP-006-gespraechsdesign.md` | 334 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Konzept K4 | Behalten | Duenn, vorgeschlagen (ADR 0014); entsteht mit der Voice-Scheibe. |
| `AP-007-datenmodell.md` | 826 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Abnahme-Stand K5 (Datenmodell) | Behalten | Abgenommenes Konzept-AP, einzige AP-seitige Zusammenfassung des K5-Ausschnitts. |
| `AP-008-vertraege.md` | 296 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Konzept K6 | Behalten | Duenn, vorgeschlagen (ADR 0014); Vertraege entstehen als Zod-Schemas. |
| `AP-009-technische-anwendungsfaelle.md` | 264 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Konzept K7 | Behalten | Duenn, vorgeschlagen (ADR 0014). |
| `AP-010-nfa.md` | 281 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Konzept K8 | Behalten | Duenn, vorgeschlagen (ADR 0014). |
| `AP-011-kontext-ausfaelle-rollen.md` | 305 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Konzept K9 | Behalten | Duenn, vorgeschlagen (ADR 0014). |
| `AP-013-pilot-erfolgskriterien.md` | 265 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Konzept K11 | Behalten | Duenn, vorgeschlagen (ADR 0014); vor erster Vorfuehrung nachzuschaerfen. |
| `AP-014-monorepo-geruest.md` | 1267 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis Monorepo-Geruest (Stufe 0b) | Kürzen → 850 (nach Gegenposition) | Abgeschlossenes Fundament-AP, einzige AP-seitige Ergebnisquelle. Nach Gegenposition: Testzahlen/Pruefrunden stehen dreifach (Abnahmekriterien, Arbeitszyklus Z.57-64, Ergebnis Z.78) — identischer Befund wie bei den schon gekuerzten Scheiben AP-017..024; Versionen (Z.80) und Entscheidungen (Z.82) bleiben (erste Runde: Behalten). |
| `AP-015-kern-durchstich.md` | 1166 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Gesamtsicht/Abnahmekriterien des Kern-Epics | Behalten | Zentrales Epic muss bleiben - aber Kopf veraltet: Status vorgeschlagen/Epic:-/Phase:- widerspricht README/Roadmap in Arbeit; Scheiben-Liste nennt nur 017-022 statt 017-027; Datei nennt sich selbst Veraltet gegenueber K3/K5. |
| `AP-016-cockpit-durchlaufzeit.md` | 374 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Cockpit-Erweiterung | Behalten | Vorgeschlagen, klein; kein Problem. |
| `AP-017-kern-tenant-waende-eventlog.md` | 1379 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 1 | Kürzen → 827 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-018-speisekarte-und-preisrechnung.md` | 1469 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 2 | Kürzen → 881 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-019-createorder-abholung.md` | 1871 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 3 | Kürzen → 1122 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-020-lieferung-zonen-oeffnungszeiten.md` | 1905 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 4 | Kürzen → 1143 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-021-varianten-extras-aufpreise.md` | 1469 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 5 | Kürzen → 881 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-022-zustandsmaschine-endzustaende.md` | 1956 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 6 | Kürzen → 1173 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-023-bestellung-aendern.md` | 1242 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 7 | Kürzen → 745 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-024-tagesabschluss-tresen.md` | 1511 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 8 | Kürzen → 906 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-025-whatsapp-klaerung.md` | 811 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Klaer-Scope WhatsApp als Bestellkanal | Behalten | Pausierte Klaer-Aufgabe; haelt das offene WhatsApp-Risiko fest. |
| `AP-026-http-grenze-anmeldung-rollen.md` | 2723 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 9 | Kürzen → 1633 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-027-inhaber-zugang-einladung.md` | 1906 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Scheibe 10 | Kürzen → 1143 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-029-codebase-aufraeumen.md` | 1445 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis/Bilanz der Aufraeum-Scheibe | Behalten | Abgeschlossener Querschnitt; dokumentiert, was AP-029 bereinigt hat - Vergleichsbasis fuer dieses Audit. |
| `AP-030-createorder-wiederholung.md` | 895 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis createOrder-Wiederholung | Behalten | Abgeschlossen, kompakt (895 W), einzige AP-Quelle. |
| `AP-032-artikelnummer-positionsnotiz.md` | 1295 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Artikelnummer/Notiz | Kürzen → 777 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-033-strassenvorschlaege-osm-test.md` | 1542 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis OSM-Machbarkeit | Kürzen → 925 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-034-strassenliste-bauen.md` | 1343 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis-/Pruefnachweis Strassenliste | Kürzen → 805 | Abgeschlossene Code-Scheibe; Testzahlen und Pruefrunden stehen mehrfach in einer Datei (Abnahmekriterien geprueft:, Arbeitszyklus, Ergebnis) - der Verlauf kann aufs Ergebnis eingedampft werden. |
| `AP-035-strassenliste-aktualisierung.md` | 993 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | AP-Scope Quartals-Aktualisierung Strassenliste | Behalten | Vorgeschlagene Folgeaufgabe aus AP-034; klein. |
| `AP-037-design-system-fokus.md` | 519 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Ergebnis Festschreibung Design-System Fokus | Behalten | Abgeschlossen, kompakt, einzige AP-Quelle. |
| `AP-038-prototyp-oberflaechen.md` | 1031 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Gesamtsicht Prototyp-Epic K10 | Behalten | Aktives Epic der laufenden Prototyp-Phase; Status konsistent mit README. |
| `AP-039-prototyp-bestellung-von-hand.md` | 2306 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Prototyp-Ergebnis/Scope Bestellung von Hand | Kürzen → 1500 (nach Gegenposition) | Juengste Prototyp-Phase, einzige AP-Quelle. Nach Gegenposition: ~900 W Entscheidungs-Narration (Z.47-73) doppeln FA-05/Q62/ADR 0033/Design-System; Ziel 1500 scope-gerecht (deckt ~5-6 Teilseiten, nicht die mechanische Haelfte). Inline-Backend-Luecken (Z.65/69/71) vor dem Kuerzen in die Luecken-Liste Z.74 ueberfuehren (erste Runde: Behalten). |
| `AP-040-kassieren-stilllegen.md` | 701 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Prototyp-Ergebnis/Scope Kassieren stilllegen (vorgeschlagen) | Behalten | Juengste Prototyp-Phase, Status konsistent, Ergebnis kompakt und einzige AP-Quelle. |
| `AP-041-prototyp-anmelden.md` | 844 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Prototyp-Ergebnis/Scope Anmelden | Behalten | Juengste Prototyp-Phase, Status konsistent, Ergebnis kompakt und einzige AP-Quelle. |
| `AP-042-prototyp-aendern-stornieren.md` | 916 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Prototyp-Ergebnis/Scope Aendern/Stornieren | Behalten | Juengste Prototyp-Phase, Status konsistent, Ergebnis kompakt und einzige AP-Quelle. |
| `AP-043-prototyp-uebergeben-nie-abgeholt.md` | 744 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Prototyp-Ergebnis/Scope Uebergeben/nie abgeholt | Behalten | Juengste Prototyp-Phase, Status konsistent, Ergebnis kompakt und einzige AP-Quelle. |
| `AP-044-prototyp-heute.md` | 725 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Prototyp-Ergebnis/Scope Heute | Behalten | Juengste Prototyp-Phase, Status konsistent, Ergebnis kompakt und einzige AP-Quelle. |
| `AP-045-prototyp-internet-faellt-aus.md` | 765 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Prototyp-Ergebnis/Scope Internet faellt aus | Behalten | Juengste Prototyp-Phase, Status konsistent, Ergebnis kompakt und einzige AP-Quelle. |
| `AP-046-prototyp-tagesabschluss.md` | 773 | Cockpit (liest docs/arbeitspakete), Jarvis beim Arbeiten am AP, Sirat | Prototyp-Ergebnis/Scope Tagesabschluss | Behalten | Juengste Prototyp-Phase, Status konsistent, Ergebnis kompakt und einzige AP-Quelle. |
| `README.md` | 1692 | Cockpit + SessionStart-Hook + Jarvis + Sirat (Hook liest offene AP-Zeilen) | Backlog/Rang-Reihenfolge aller APs | Kürzen → 1300 | Zentrales Backlog, Status-Matrix stimmt fuer 33/34 APs; Prosa-Kopf (Z.15) und zwei Tabellen (Uebersicht+Fertig) je Sitzung von Hand zu pflegen. |
| `testprotokoll-AP-001-rufumleitung.md` | 3195 | Sirat/Agent beim Durchfuehren des R1-Tests (nicht Cockpit, Dateiname-Schutz) | detaillierte Testdurchfuehrung R1 inkl. Ergebnis 2026-09-25 | Behalten | Lange, aber einzige Schritt-Anleitung fuer den noch offenen Rufumleitungstest; von AP-001/open-questions verlinkt. |
| `testprotokoll-AP-002-bondruck.md` | 2708 | Sirat/Agent - derzeit faktisch niemand (Ansatz ueberholt) | CloudPRNT/WebPRNT-Testaufbau mit Star-Netzwerkdrucker | Behalten (nach Gegenprüfung) | Gegenprüfer widerlegt das Archivieren: Test laut Kopf nie durchgeführt, Eltern-AP AP-002 ist freigegeben (R2, Rang 5, Ergebnis offen) und Q8 nennt den Star-Drucker-Test weiter als Klärungsweg. Einzige Repo-Quelle der CloudPRNT/Chrome-142-Recherche. Also aktives Arbeitsmaterial, nicht Historie — bleibt; AP-002 wieder darauf verlinken. |

#### `docs/archiv` — 6 Dateien, 24.574 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `_gegenlesen-K1.md` | 2128 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs); von ADR 0007 referenziert | Gegenlese-Protokoll K1 (Herkunft ADR 0007) | Archivieren | Abgeschlossenes Prüfprotokoll, Ergebnisse in ADRs eingearbeitet. |
| `_gegenlesen-K3.md` | 1836 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs); von ADR 0015 referenziert | Gegenlese-Protokoll K3 (Herkunft ADR 0015) | Archivieren | Abgeschlossenes Prüfprotokoll, Ergebnis in ADR 0015. |
| `_gegenlesen-K5-compliance.md` | 1270 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs); von ADR 0016 referenziert | Gegenlese-Protokoll K5 Compliance (Herkunft ADR 0016, Befund B1) | Archivieren | Abgeschlossen, Befund B1 in ADR 0016 aufgelöst. |
| `_gegenlesen-K5-db.md` | 1715 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Gegenlese-Protokoll K5 Datenmodell | Archivieren | Abgeschlossenes DB-Gegenlesen, in Kern/ADRs eingeflossen. |
| `_gespraechsnotizen-K1.md` | 17476 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs); als Mitschrift von ADR 0006–0015 referenziert | Roh-Mitschrift der K1-Gesprächsrunden (Herkunft der Produktentscheidungen) | Archivieren | 17.476 W Roh-Mitschrift; Ergebnisse stecken in den ADRs, dies ist die Herkunfts-Spur — bleibt archiviert, wird nicht gelesen. |
| `README.md` | 149 | Agent/Sirat, der das Archiv einordnet | Index und 'nicht maßgeblich'-Etikett des Archivs | Behalten | Klarer Archiv-Index; macht explizit, dass nichts hier aktuelle Wahrheit ist — genau richtig. |

#### `docs/archiv/design-2026-10/arbeitspakete` — 4 Dateien, 4.268 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `AP-012-oberflaechen.md` | 399 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `AP-028-design-framework.md` | 1549 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `AP-031-design-bausteine-annahme.md` | 1395 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `AP-036-design-systeme-vergleich.md` | 925 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/claude/agents` — 1 Dateien, 1.264 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `ui-designer.md` | 1264 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/claude/commands` — 1 Dateien, 563 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `design.md` | 563 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/claude/skills/fluvo-design-system` — 1 Dateien, 1.129 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 1129 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/claude/skills/fluvo-ui-design` — 1 Dateien, 1.531 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `SKILL.md` | 1531 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/decisions` — 2 Dateien, 1.334 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `0027-design-framework.md` | 966 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `0030-design-system-b-impeccable-stimmungen.md` | 368 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/konzept-oberflaechen` — 3 Dateien, 7.717 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `design-system.md` | 6847 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `kritik-2026-10-15-annahme-bausteine.md` | 302 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `kritik-2026-10-15-bausteine.md` | 568 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/konzept-oberflaechen/varianten` — 3 Dateien, 2.305 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `kritik-blind-2026-10-16.md` | 1289 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `test-auftrag-tablet.md` | 234 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `test-auftrag.md` | 782 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/konzept-oberflaechen/varianten/b-impeccable` — 7 Dateien, 24.736 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `bausteine.md` | 3927 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `design.json` | 5178 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Design-Tokens/Spezifikation der verworfenen Variante B (JSON) | Archivieren | Maschinelle Spezifikation einer per ADR 0031 verworfenen Designrichtung (1156 Z.); rückholbar aufbewahrt, Löschkandidat sobald ADR 0032 stabil. |
| `DESIGN.md` | 8114 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `HERKUNFT.md` | 1167 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `PRODUCT.md` | 1237 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `pruefverfahren.md` | 3411 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `surface-annahme.md` | 1702 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/konzept-oberflaechen/varianten/c-uiuxpromax` — 3 Dateien, 10.630 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `HERKUNFT.md` | 2082 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `MASTER.md` | 6088 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `pruefverfahren.md` | 2460 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-2026-10/konzept-oberflaechen/varianten/c-uiuxpromax/pages` — 3 Dateien, 5.213 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `annahme.md` | 2688 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `inhaber.md` | 793 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |
| `website.md` | 1732 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | Teil der verworfenen Design-Arbeit bis 2026-10-16 (ADR 0031) | Archivieren | Per ADR 0031 bewusst rückholbar archiviert; wird laut 'Neuanfang von null' nicht weiterverwendet — Löschkandidat, sobald das neue Design (ADR 0032) steht. |

#### `docs/archiv/design-system-fokus-lokal` — 6 Dateien, 5.963 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `bausteine.css` | 1118 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `bausteine.md` | 1001 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `index.html` | 1497 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `README.md` | 1363 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `serve.mjs` | 138 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `tokens.css` | 846 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Design-Token-Stand vor dem Claude-Artifact (abgelöst) | Archivieren | Veralteter lokaler Token-Snapshot; aktive Quelle liegt in docs/konzept (ADR 0032-Nachtrag). |

#### `docs/archiv/design-system-fokus-lokal/pruefung` — 1 Dateien, 557 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `audit.mjs` | 557 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |

#### `docs/archiv/design-system-fokus-lokal/referenz/annahme-uebersicht` — 3 Dateien, 1.603 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `index.html` | 70 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `render.js` | 1209 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `screen.css` | 324 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |

#### `docs/archiv/design-system-fokus-lokal/referenz/shared` — 4 Dateien, 2.864 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `app.js` | 750 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `base.css` | 94 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `data.js` | 1876 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |
| `switcher.js` | 144 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | lokaler Stand des Design-Systems 'Fokus' vom 18.10. (abgelöst durch Claude-Artifact) | Archivieren | Lokaler Snapshot (CSS/HTML/JS/mjs), per ADR 0032-Nachtrag durch das Claude-Design-System ersetzt; als Rückfall-Stand archiviert. |

#### `docs/archiv/handoffs` — 8 Dateien, 6.593 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `2026-09-18-k1-anwendungsfaelle-entwurf.md` | 865 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | historische Sitzungs-Übergabe (vor 2026-10-06) | Archivieren | Abgeschlossener Handoff, nur Nachvollziehbarkeit — bleibt archiviert. |
| `2026-09-21-k1-gegenlesen-runden-15-26.md` | 1235 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | historische Sitzungs-Übergabe (vor 2026-10-06) | Archivieren | Abgeschlossener Handoff, nur Nachvollziehbarkeit — bleibt archiviert. |
| `2026-09-21-rufumleitung-recherche-testprotokolle.md` | 533 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | historische Sitzungs-Übergabe (vor 2026-10-06) | Archivieren | Abgeschlossener Handoff, nur Nachvollziehbarkeit — bleibt archiviert. |
| `2026-09-22-k1-einzeldurchsicht-16-faelle-adr-0011-0012.md` | 1216 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | historische Sitzungs-Übergabe (vor 2026-10-06) | Archivieren | Abgeschlossener Handoff, nur Nachvollziehbarkeit — bleibt archiviert. |
| `2026-09-22-k1-einzeldurchsicht-fa01-fa06-fa15.md` | 890 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | historische Sitzungs-Übergabe (vor 2026-10-06) | Archivieren | Abgeschlossener Handoff, nur Nachvollziehbarkeit — bleibt archiviert. |
| `2026-09-23-ap014-geruest-k3-k5-durchgang.md` | 885 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | historische Sitzungs-Übergabe (vor 2026-10-06) | Archivieren | Abgeschlossener Handoff, nur Nachvollziehbarkeit — bleibt archiviert. |
| `2026-09-23-fa01-abnahme-durchstich-spur-k0-k3-k5.md` | 935 | niemand im Alltag; Agent nur zur Nachvollziehbarkeit (als Herkunft von ADRs/Handoffs) | historische Sitzungs-Übergabe (vor 2026-10-06) | Archivieren | Abgeschlossener Handoff, nur Nachvollziehbarkeit — bleibt archiviert. |
| `README.md` | 34 | Agent/Sirat beim Stöbern in alten Handoffs | 'nicht maßgeblich'-Etikett der alten Handoffs | Behalten | 34 W, erklärt den Ordner; sinnvoll zu behalten. |

#### `docs/decisions` — 32 Dateien, 35.494 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `0000-vorlage.md` | 115 | Agent (doc-updater/architect beim Anlegen eines neuen ADR) | ADR-Vorlage (Gerüst für neue ADRs) | Behalten | Aktive Vorlage, nötig und schlank. |
| `0001-agentic-operating-system.md` | 372 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Agentic Operating System als Grundlage | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0002-jarvis-generalagent.md` | 316 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Jarvis als Generalagent | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0003-cockpit.md` | 339 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: lokales Cockpit | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0004-arbeitszyklus.md` | 273 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: sechsphasiger Arbeitszyklus | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0005-konzeptphase.md` | 464 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Historie: Konzeptphase feste Reihenfolge (ersetzt durch 0014) | Behalten | Durch 0014 ersetzt und im Status klar so markiert; bleibt nach ADR-Konvention als Historie an Ort und Stelle. |
| `0006-piloten-schnitt-k1.md` | 1043 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Piloten-Schnitt K1 (FA-Fälle) | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0007-storno-annahme-und-kundenstamm.md` | 1221 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Storno/Annahme/Kundenstamm | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0008-fahrer-teil-spaeter-zwei-bons.md` | 943 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Fahrer-Teil später, zwei Bons bei Lieferung | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0009-storno-ohne-bon-annahmestopp-statt-bestellschluss.md` | 780 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Storno ohne Bon, Annahmestopp | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md` | 1217 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Bon nach Quittierung, Bestellarten, nie abgeholt | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0011-wechselgeld-inhaber-handy-storno-sichtbarkeit.md` | 1029 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Wechselgeld/Inhaber-Handy/Storno-Sichtbarkeit | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0012-wechselgeld-ausserhalb-des-systems.md` | 650 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Wechselgeld außerhalb des Systems | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md` | 1155 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Internetausfall = Papier (Pilot) | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0014-vorgehen-durchstich-spur.md` | 918 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Durchstich-Spur (ersetzt 0005) | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0015-zustandskette-bestellung-pilot.md` | 2122 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Zustandskette Bestellung (Pilot) | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0016-drei-datenklassen.md` | 735 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: drei Datenklassen | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0017-werkzeug-grundlagen-monorepo.md` | 642 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Werkzeug-Grundlagen Monorepo | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0018-agiles-arbeiten-kanban-review.md` | 611 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: agiles Arbeiten (Kanban/Review) | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0019-anpassbar-je-restaurant.md` | 1218 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Leitlinie: anpassbar je Restaurant | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0020-abhaengigkeitsrichtung-core-db.md` | 422 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Abhängigkeitsrichtung core→db | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0021-veraenderlicher-bestellkopf-spaltengrant.md` | 800 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: veränderlicher Bestellkopf (Spaltengrant) | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0022-bestellung-aendern-fassungen-spaltengrant.md` | 1034 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Bestellung ändern über Fassungen | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0023-tresen-zahlung-und-tagesabschluss-append-only.md` | 1281 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Tresen-Zahlung/Tagesabschluss append-only (durch 0033 für Pilot ruhend) | Behalten | Einzige Quelle der Entscheidung; sauber mit Nachtrag auf ADR 0033 (ruhend) rück-verlinkt. |
| `0024-whatsapp-bestellkanal.md` | 4251 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidungsvorlage: WhatsApp als Bestellkanal (noch nicht entschieden) | Behalten | Einzige Aufzeichnung der WhatsApp-Analyse; korrekt als 'vorgeschlagen' markiert — groß (4257 W), aber Entscheidungsvorlage, bleibt bis zur Entscheidung. |
| `0025-http-grenze-sitzung-geraet-pin.md` | 4797 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: HTTP-Grenze Sitzung/Gerät/PIN | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0026-inhaber-zugang-einladung.md` | 3798 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Inhaber-Zugang per Einladung | Kürzen → 3619 (nach Gegenposition) | Einzige Quelle der Entscheidung. Nach Gegenposition: nur der Fuenf-Punkte-Block '## Entscheidungen Sirat' (Z.143-151) wiederholt die Teilentscheidungen 1-7 (Z.16-100) wortgleich und entfaellt; H2-Ueberschrift, die Planer/Jarvis-Notiz (Z.153-156) und N1-N3 bleiben. Nebenbefund: Z.180 'Migration 0009 (noch nicht committet)' ist veraltet. (erste Runde: Behalten) |
| `0028-qualitaetswerkzeuge-lint-check-ci.md` | 634 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Qualitätswerkzeuge Lint/check/CI | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0029-strassenliste-ohne-tenant-id.md` | 764 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Straßenliste ohne tenant_id | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0031-design-archiviert-neuanfang.md` | 215 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Design archiviert, Neuanfang | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0032-design-system-fokus.md` | 705 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: Design-System Fokus | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |
| `0033-fluvo-kassiert-vorerst-nicht.md` | 630 | Agent (architect/planner/jarvis, wenn eine Aufgabe die Entscheidung berührt) und Sirat; von Code-Kommentaren und Tests als Warum-Beleg referenziert (nicht autogeladen) | Entscheidung: fluvo kassiert vorerst nicht | Behalten | Einzige Quelle der jeweiligen Entscheidung, aktuell, sauber im Status markiert und in beide Richtungen quer-referenziert. |

#### `docs/handoffs` — 14 Dateien, 12.183 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `2026-10-06-agil-kreuzverhoere-ap017.md` | 883 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-06-ap018-speisekarte-preise.md` | 840 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-06-ap019-ap020-createorder-lieferung.md` | 985 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-07-ap020-abschluss-ap021-extras.md` | 697 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-08-ap022-zustandsmaschine.md` | 960 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-08-ap023-bestellung-aendern.md` | 1036 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-12-ap024-tagesabschluss-abschluss.md` | 1149 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-13-ap026-http-grenze.md` | 953 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-13-ap028-design-framework.md` | 1083 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | historischer Sitzungs-Trail | Archivieren | Abgeschlossene Sitzungshistorie vor der aktuellen Phase; Entscheidungen leben in ADR/AP, nicht automatisch geladen - gehoert zu docs/archiv/handoffs. |
| `2026-10-15-ap029-aufraeumen.md` | 661 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | Sitzungs-Trail (Retrospektive, Ungeprueft, Naechster Schritt) dieser Sitzung | Behalten | Juengste Uebergaben; Retrospektive/ungeprueft/Naechster-Schritt sind echter Sitzungswert, keine blosse AP-Wiederholung. |
| `2026-10-16-ap032-artikelnummer-notiz.md` | 633 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | Sitzungs-Trail (Retrospektive, Ungeprueft, Naechster Schritt) dieser Sitzung | Behalten | Juengste Uebergaben; Retrospektive/ungeprueft/Naechster-Schritt sind echter Sitzungswert, keine blosse AP-Wiederholung. |
| `2026-10-16-ap034-strassenliste.md` | 564 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | Sitzungs-Trail (Retrospektive, Ungeprueft, Naechster Schritt) dieser Sitzung | Behalten | Juengste Uebergaben; Retrospektive/ungeprueft/Naechster-Schritt sind echter Sitzungswert, keine blosse AP-Wiederholung. |
| `2026-10-18-ap039-bestellung-von-hand.md` | 884 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | Sitzungs-Trail (Retrospektive, Ungeprueft, Naechster Schritt) dieser Sitzung | Behalten | Juengste Uebergaben; Retrospektive/ungeprueft/Naechster-Schritt sind echter Sitzungswert, keine blosse AP-Wiederholung. |
| `2026-10-18-design-system-fokus.md` | 855 | Jarvis/Sirat als Sitzungs-Trail; SessionStart-Hook laedt NUR die juengste; Cockpit listet nur Dateinamen | Sitzungs-Trail (Retrospektive, Ungeprueft, Naechster Schritt) dieser Sitzung | Behalten | Juengste Uebergaben; Retrospektive/ungeprueft/Naechster-Schritt sind echter Sitzungswert, keine blosse AP-Wiederholung. |

#### `docs/konzept` — 1 Dateien, 2.071 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `README.md` | 2071 | Agent (requirements-engineer/Jarvis beim Navigieren der Konzept-Artefakte) und Sirat; nicht automatisch geladen; Cockpit liest es nicht | Artefakt-Landkarte K0–K11 mit Ort/Status/Paket und die FA-Statusliste | Kürzen → 1000 | Nützliche Landkarte, aber K1-Zelle (Zeile 18) ist ein Prozess-Verlauf von Runde 15–64; 'Stand: 2026-10-12' ist veraltet (Datei zuletzt 2026-10-18). Zelle auf Status+Link kürzen, Stand aktualisieren. |

#### `docs/konzept/anwendungsfaelle` — 25 Dateien, 80.586 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `_vorlage-FA.md` | 210 | Agent (requirements-engineer beim Anlegen eines neuen FA) | Struktur-Vorlage fachlicher Anwendungsfall | Behalten | Schlanke, aktuelle Vorlage; definiert das FA-Format. |
| `_vorlage-TU.md` | 166 | Agent (requirements-engineer beim Anlegen eines TU, K7) | Struktur-Vorlage technischer Anwendungsfall | Behalten | Schlanke Vorlage; K7 ist noch leer, Vorlage wird aber gebraucht, sobald TU entstehen. |
| `FA-01-ki-nimmt-bestellung-auf.md` | 6739 | Agent (requirements-engineer bei Konzeptarbeit; voice-/core-Agenten beim Bau von FA-01) ; nicht auto-geladen | KI-Gesprächsannahme-Anforderung + Testszenarien FA-01 | Kürzen → 3500 | Abgenommener Durchstich-Fall, inhaltlich nötig; aber 93 Runde-Verweise und 4 gestapelte Nachtrags-Blockquotes blähen auf — Gesprächshistorie entfernen, Entscheidung als Satz behalten. |
| `FA-02-stammkunde.md` | 1788 | Agent (requirements-engineer; voice-Agent bei Stammkunden-Scheibe); nicht auto-geladen | Stammkunden-Erkennung per Rufnummer + Tests FA-02 | Behalten | Entwurf, schlank (9 Runde-Verweise), hängt an AP-001/Q4; keine Widersprüche gefunden. |
| `FA-03-eskalation-an-menschen.md` | 2463 | Agent (requirements-engineer; voice-Agent); nicht auto-geladen | Eskalations-/Übergabe-Anforderung + Tests FA-03 | Kürzen → 1800 | Entwurf; Prozesshistorie (19 Runde-Verweise) entfernbar, Sachinhalt behalten. |
| `FA-04-abbruch-vor-bestaetigung.md` | 1191 | Agent (requirements-engineer; voice-Agent); nicht auto-geladen | Abbruch-vor-Bestätigung-Anforderung + Tests FA-04 | Behalten | Schlank und sauber (0 Runde-Verweise), Entwurf, kein Widerspruch. |
| `FA-05-annahme-von-hand.md` | 6433 | Agent (requirements-engineer; intake-/core-Agent beim Bau Handannahme); nicht auto-geladen | Handannahme-Anforderung (drei Bestellarten) + Tests FA-05 | Kürzen → 3500 | Abgenommen, nötig; ADR 0033 vorbildlich inline nachgezogen (Durchstreichungen). Aber 109 Runde-Verweise + Durchstreichungs-Altlasten — Historie raus, korrigierte Fassung stehen lassen. |
| `FA-06-bon-druck.md` | 5086 | Agent (requirements-engineer; printing-Agent beim Bau); nicht auto-geladen | Bon-Druck-Anforderung (Quittierung/Notdruck/zwei Exemplare) + Tests FA-06 | Kürzen → 2800 | Durchgegangen, nötig für printing; 95 Runde-Verweise und Mitschrift-Zitate blähen auf. |
| `FA-08-fahrer-liefert-und-kassiert.md` | 2226 | Agent (requirements-engineer, später Fahrer-App); nicht auto-geladen | Fahrer-Liefer-/Kassier-Anforderung (zurückgestellt ADR 0008) | Behalten | Zurückgestellt (ADR 0008), schlank (26 Runde-Verweise); dokumentiert den Fahrer-Teil für später, kein Widerspruch zum Durchstich. |
| `FA-09-kunde-nicht-angetroffen.md` | 1705 | Agent (requirements-engineer, später Fahrer-App); nicht auto-geladen | 'Kunde nicht angetroffen'-Anforderung (zurückgestellt ADR 0008) | Behalten | Zurückgestellt, schlank (14 Runde-Verweise), kein Widerspruch. |
| `FA-10-kassensturz-fahrer.md` | 2894 | Agent (requirements-engineer, später Fahrer-App); nicht auto-geladen | Fahrer-Kassensturz-Anforderung (zurückgestellt ADR 0008) | Behalten | Zurückgestellt (ADR 0008); FA-16 verweist als 'gleiches Muster' darauf. Vom ruhenden Kassieren (ADR 0033) mittelbar betroffen, aber als zurückgestellter Entwurf kein akuter Widerspruch. |
| `FA-11-aendern-und-stornieren.md` | 7066 | Agent (requirements-engineer; core-Agent, AP-023 gebaut); nicht auto-geladen | Ändern/Stornieren-Anforderung + Tests FA-11 | Kürzen → 3800 | Abgenommen, gebaut (AP-023), ADR 0033 sauber nachgezogen. Aber 134 Runde-Verweise und 49 Mitschrift-Zitate — größtes Prozess-Historie-Aufkommen; Historie raus. |
| `FA-12-speisekarte-und-preise.md` | 4102 | Agent (requirements-engineer; core-Agent Speisekarte/Preise); nicht auto-geladen | Speisekarten-/Preis-Pflege-Anforderung + Tests FA-12 | Kürzen → 2500 | Abgenommen, nötig; 102 Runde-Verweise + 6 Beantwortet-Blockquotes blähen auf. |
| `FA-13-ki-an-aus.md` | 3252 | Agent (requirements-engineer; voice-Agent); nicht auto-geladen | KI-Annahme-an/aus (Overflow)-Anforderung + Tests FA-13 | Kürzen → 2000 | Durchgegangen; Prozesshistorie (41 Runde-Verweise) entfernbar. |
| `FA-14-internetausfall.md` | 2758 | Agent (requirements-engineer; offline-PWA-Agent); nicht auto-geladen | Internetausfall-Papierbetrieb-Anforderung + Tests FA-14 | Kürzen → 1800 | Durchgegangen; 37 Runde-Verweise/Mitschrift entfernbar. |
| `FA-15-abholung-und-tresen.md` | 4076 | Agent (requirements-engineer; core-/intake-Agent); nicht auto-geladen | Abholung/Tresen-Übergabe-Anforderung + Tests FA-15 | Kürzen → 2200 | Abgenommen, aber Rumpf widerspricht ADR 0033: Titel, Ziel, Normalablauf Schritt 4, Zeile 40/84 ('in fluvo kassiert') präsentieren Kassieren als aktiv, während die Kopf-Box es für raus erklärt. Rumpf nachziehen und Historie (80 Runde-Verweise) raus. |
| `FA-16-tagesabschluss-tresen.md` | 7552 | Agent (requirements-engineer; core-Agent AP-024); nicht auto-geladen | Mitarbeiter-/Tagesabschluss-Anforderung + Tests FA-16 | Kürzen → 2500 | Größte Datei; beschreibt ein Feature, das ADR 0014 zurückstellte UND ADR 0033 stilllegte, mit 36 Testszenarien und 158 Runde-Verweisen. Rumpf (Zeile 41 'in fluvo kassiert', Schritt a) widerspricht der eigenen ADR-0033-Kopf-Box. Auf Tagesabschluss-Tor + ruhend-Hinweis eindampfen. |
| `FA-17-lieferzonen-und-lieferzeit.md` | 3742 | Agent (requirements-engineer; core-Agent Zonen); nicht auto-geladen | Lieferzonen/-zeit-Anforderung + Tests FA-17 | Kürzen → 2300 | Abgenommen, nötig; 83 Runde-Verweise/6 Beantwortet-Blockquotes entfernbar. |
| `FA-18-oeffnungszeiten-ruhetage-urlaub.md` | 3294 | Agent (requirements-engineer; core-Agent Öffnungszeiten); nicht auto-geladen | Öffnungszeiten/Ruhetage-Anforderung + Tests FA-18 | Kürzen → 2000 | Abgenommen, nötig; 68 Runde-Verweise/4 Beantwortet-Blockquotes entfernbar. |
| `FA-19-schicht-beginnen.md` | 2370 | Agent (requirements-engineer; core-Agent AP-026); nicht auto-geladen | Schicht-/Anmelde-Anforderung + Tests FA-19 | Kürzen → 1600 | ADR-0033-Kopf-Box vorhanden (Schicht ruht), aber Rumpf (Ziel, Schritt 3/5, Regeln) beschreibt Kassieren weiter als aktiv. Historie (28 Runde-Verweise) + Kassier-Rumpf nachziehen. |
| `FA-20-restaurant-aufnehmen.md` | 3638 | Agent (requirements-engineer; später Onboarding); nicht auto-geladen | Onboarding-Anforderung + Tests FA-20 | Kürzen → 2200 | Durchgegangen (Onboarding, laut ADR 0014 zurückgestellt). Zeile 51/86 behaupten 'Bargeld … wird in fluvo kassiert' ohne jeden ADR-0033-Hinweis (0 Verweise) — veraltet. Nachziehen + Historie raus. |
| `FA-21-module-und-paket-schalten.md` | 1590 | Agent (requirements-engineer; später billing/entitlements); nicht auto-geladen | Modul-/Paket-Schalten-Anforderung + Tests FA-21 | Kürzen → 1200 | Durchgegangen, schlank (26 Runde-Verweise); leichte Historie-Kürzung. |
| `FA-22-gesundheitszustand-ueberwachen.md` | 2241 | Agent (requirements-engineer; später Betreiber-Monitoring); nicht auto-geladen | Betreiber-Monitoring-Anforderung (tenant_health) + Tests FA-22 | Kürzen → 1500 | Durchgegangen (laut ADR 0014 zurückgestellt), 51 Runde-Verweise/35 Mitschrift entfernbar. |
| `FA-23-annahmestopp.md` | 2513 | Agent (requirements-engineer; core-Agent); nicht auto-geladen | Annahmestopp-Anforderung + Tests FA-23 | Kürzen → 1600 | Durchgegangen; 46 Runde-Verweise/3 Beantwortet-Blockquotes entfernbar. |
| `FA-24-bekannte-lieferorte.md` | 1491 | Agent (requirements-engineer); nicht auto-geladen | Bekannte-Lieferorte-Anforderung + Tests FA-24 | Behalten | Entwurf, schlank (18 Runde-Verweise), laut ADR 0014 bewusst nicht in der Spur; kein Widerspruch. |

#### `docs/konzept/gespraech` — 1 Dateien, 0 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `.gitkeep` | 0 | niemand (hält den leeren K4-Ordner im Git) | nichts (Platzhalter) | Behalten | Struktureller Platzhalter für K4 (Gesprächsdesign), laut ADR 0014 bewusst leer/dünn bis zum Voice-Bau. |

#### `docs/konzept/modelle` — 3 Dateien, 15.618 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `architektur.md` | 2941 | Agent (architect beim Bau; Sirat als Übersicht); nicht auto-geladen | K0 Architekturbild (laienlesbar) mit Stack- und Skalierungsaussage | Behalten | Gut geschrieben, aktuell (Stand AP-024), für Sirat verständlich. Mini-Mangel: Zeile 83 nennt PostGIS 'für Liefergebiete', während K5 (er-durchstich) bewusst kein PostGIS nutzt — eine Zeile angleichen; vor ADR 0033 abgenommen, Kassier-Erwähnung als gebauter Kern noch korrekt. |
| `er-durchstich.md` | 7300 | Agent (architect/database-reviewer beim Bau von db/schemas); nicht auto-geladen | K5 ER-Beziehungen/Kardinalitäten des Durchstich-Datenmodells | Kürzen → 4500 | Abgenommen, nötig; aber Status-Kopf (Zeile 3) ist ein AP-019..023-Verlaufsblock, und ORDERS zeigt collected_*/shift_id als Spalten, die laut Migration 0007 in order_collections liegen — die eigene Fußnote (Z.503) nennt das 'nicht die Wahrheit', die maßgebliche Wort-Tabelle (Z.431/458) aber nicht. Diagramm+Wort-Tabelle angleichen, Verlauf raus. |
| `zustand-bestellung.md` | 5377 | Agent (core-Agent/tdd-guide beim Bau der Zustandsmaschine); nicht auto-geladen | K3 Zustandsmodell (maßgebliche Übergangstabelle) | Kürzen → 3200 | Abgenommen, maßgeblich; ADR 0033 bei handed_over/Übergangstabelle sauber nachgezogen. Aber Status-Kopf (Zeile 3) ist ein riesiger Runde-56..64/AP-022/023-Verlaufsblock und 'Zahlung erfasst'-Merkmal/Storno-nach-Zahlung bleiben für den Piloten unter ADR 0033 gegenstandslos — Verlauf raus, Rest knapp. |

#### `docs/konzept/oberflaechen` — 2 Dateien, 1.370 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `README.md` | 95 | Agent (Design-/Prototyp-Agenten) und Sirat; verlinkt aus konzept/README.md | K10-Einstieg: Verweis auf Design-System und Prototyp-Stand | Behalten | Kurzer, aktueller Index (ADR 0031/0032); kein Ballast. |
| `ux-analyse-2026-10-18.md` | 1275 | Agent (Prototyp-Agent AP-038/AP-039); verlinkt aus AP-039 und einem Handoff | UX-Befunde Annahme-Prototyp mit Messwerten (Zeitpunktanalyse) | Behalten | Konkrete, belegte Zeitpunktanalyse, aktiv von AP-039 referenziert; nach Abschluss AP-038 ins Archiv. Jetzt behalten. |

#### `docs/konzept/oberflaechen/design-system` — 3 Dateien, 5.333 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `bausteine.css` | 4269 | Prototyp-Seiten (eingebunden) + spaeter App, Agent | Baustein-CSS (Knopf, Jetzt-Leiste, Zeile, Blatt, Eingabe) fuer den Code | Behalten | Noetig und token-diszipliniert (0 Hex), aktuell; ein Rohwert rgb(127 127 127/0.08) Zeile 324 weicht von der Nur-Token-Regel ab (Befund 8W-03). |
| `README.md` | 196 | Sirat/Agent als Einstieg in das Design-System | Verweis auf das Claude-Artifact + Rolle der drei Code-Dateien, Aenderungsregel | Behalten | Knapp (196 W), aktuell, einzige Landkarte des Ordners; kein Kuerzen noetig. |
| `tokens.css` | 868 | Code (spaeter apps/web-staff bindet ein), Agent (Skill fluvo-design-system), Sirat | Design-Werte (Farben/Abstaende/Schrift/Masse) als CSS-Variablen fuer den Code | Behalten | Einzige Code-Quelle der Design-Tokens, aktuell, Kontrastpruefung gruen; genau das von ADR 0032/Regel 9 geforderte Eine-Quelle-Muster. |

#### `docs/konzept/oberflaechen/design-system/pruefung` — 1 Dateien, 571 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `kontrast.mjs` | 571 | Agent (a11y-architect, design-Review) vor jedem Website-Release; manuell von Sirat | WCAG-AA-Pruefung aller erlaubten Token-Farbpaare in hell und dunkel | Behalten | Reiner Leser (nur stdout, schreibt nichts), Lauf heute gruen (0 Befunde, Exit 0); automatisierbares Sicherheitsnetz fuer Kontrast. |

#### `docs/konzept/oberflaechen/prototyp` — 2 Dateien, 737 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `index.html` | 566 | Sirat (Prototyp-Startseite), Agent bei K10-Arbeit | Uebersicht/Startseite aller Prototyp-Screens mit Status je Screen | Behalten | Aktive Landkarte des Prototyps; derzeit uncommittete Aenderung (Tagesabschluss-Verlinkung, AP-046) noch offen. |
| `serve.mjs` | 171 | Code (.claude/launch.json Startbefehl 'prototyp'), Sirat beim Ansehen | lokaler statischer Prototyp-Server (nur 127.0.0.1, mit Pfad-Guard) | Behalten | Klein, abhaengigkeitsfrei, einziger Weg den Prototyp lokal zu zeigen; Pfad-Traversal-Guard vorhanden. |

#### `docs/konzept/oberflaechen/prototyp/annahme-anmelden` — 3 Dateien, 2.162 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `index.html` | 70 | Sirat (Screen ansehen), Agent bei K10-Arbeit (AP-041) | Seiten-Huelle des Anmelde-Screens (laedt shared + screen-Dateien) | Behalten | Duenne Huelle, noetig; laedt Google-Fonts (taste-skill-ignore, im Produkt selbst hosten). |
| `render.js` | 1711 | Sirat (Screen ansehen), Agent (AP-041) | Darstellung + Logik des Anmelde-Screens (PIN, Personen) | Behalten | Screen-spezifischer Renderer, aktuell; enthaelt kopiertes LOGO (Befund 8W-01). |
| `screen.css` | 381 | Sirat/Agent (nur ueber den Screen) | Styling des Anmelde-Screens | Behalten | Screen-spezifisch, token-basiert; enthaelt die kopierte .gap-Regel + Hex #111/#eee (taste-skill-ignore Prototyp-Marke). |

#### `docs/konzept/oberflaechen/prototyp/annahme-bestellung` — 3 Dateien, 14.207 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `index.html` | 73 | Sirat (Screen ansehen), Agent (AP-039/042) | Seiten-Huelle der Eingabe von Hand (laedt menu.js statt nav.js) | Behalten | Duenne Huelle, noetig; aktuell. |
| `render.js` | 12775 | Sirat (Screen ansehen), Agent (AP-039/042) | Darstellung + Logik der Eingabe von Hand (Suche, Zettel, Lieferung, Aendern) | Behalten → 12775 | Komplexester Screen; mit 2623 Zeilen die zweitgroesste getrackte Datei (Befund 8W-04). Behalten, da Wegwerf-Prototyp; bei weiterem Wachstum Schritt 1/2 trennen. Kopiertes LOGO/gapTag/Theme (8W-01). |
| `screen.css` | 1359 | Sirat/Agent (nur ueber den Screen) | Styling der Eingabe von Hand | Behalten | Screen-spezifisch, ganz ueberwiegend token-basiert; enthaelt kopierte .gap-Regel. |

#### `docs/konzept/oberflaechen/prototyp/annahme-heute` — 3 Dateien, 2.060 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `index.html` | 72 | Sirat (Screen ansehen), Agent (AP-044) | Seiten-Huelle des Heute-Screens | Behalten | Duenne Huelle, noetig; aktuell. |
| `render.js` | 1422 | Sirat (Screen ansehen), Agent (AP-044) | Darstellung + Logik des Heute-Screens (alle Bestellungen des Tags, Suche) | Behalten | Screen-spezifischer Renderer, aktuell; kopiertes LOGO/gapTag (8W-01). |
| `screen.css` | 566 | Sirat/Agent (nur ueber den Screen) | Styling des Heute-Screens | Behalten | Screen-spezifisch, token-basiert; enthaelt kopierte .gap-Regel + Hex (taste-skill-ignore). |

#### `docs/konzept/oberflaechen/prototyp/annahme-uebersicht` — 3 Dateien, 2.679 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `index.html` | 72 | Sirat (Haupt-Screen ansehen), Agent (AP-038 ff.) | Seiten-Huelle des Bestelluebersicht-Screens (Referenz-Screen) | Behalten | Duenne Huelle des Referenz-Screens, noetig; aktuell. |
| `render.js` | 2110 | Sirat (Haupt-Screen ansehen), Agent (AP-038/042/043/045) | Darstellung + Logik der Bestelluebersicht (Spalten, Jetzt-Leiste, Storno, Ausfall) | Behalten | Zentraler Screen-Renderer, aktuell (uncommittete Aenderung AP-046); kopiertes LOGO/gapTag/readTheme/applyTheme/THEME_KEY (8W-01). |
| `screen.css` | 497 | Sirat/Agent (nur ueber den Screen) | Styling der Bestelluebersicht | Behalten | Screen-spezifisch, token-basiert; enthaelt kopierte .gap-Regel + Hex (taste-skill-ignore). |

#### `docs/konzept/oberflaechen/prototyp/inhaber-tagesabschluss` — 3 Dateien, 2.581 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `index.html` | 70 | Sirat (Screen ansehen), Agent (AP-046, in Arbeit) | Seiten-Huelle des Inhaber-Tagesabschluss-Screens | Behalten | Neuer Screen in Arbeit (AP-046); ungetrackt, gehoert nach Abschluss committet. |
| `render.js` | 1929 | Sirat (Screen ansehen), Agent (AP-046, in Arbeit) | Darstellung + Logik des Tagesabschluss-Screens (offene beenden, Zahlen, Tag schliessen) | Behalten | Neuer Screen-Renderer in Arbeit (AP-046), ungetrackt; kopiertes LOGO/gapTag (8W-01). |
| `screen.css` | 582 | Sirat/Agent (nur ueber den Screen) | Styling des Tagesabschluss-Screens | Behalten | Screen-spezifisch, token-basiert, in Arbeit (AP-046); enthaelt kopierte .gap-Regel + Hex. |

#### `docs/konzept/oberflaechen/prototyp/shared` — 6 Dateien, 8.709 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `app.js` | 1961 | alle Uebersichts-Prototyp-Seiten (eingebunden), Sirat/Agent | gemeinsamer Klick-/Paint-Controller + Markup-Helfer (window.h, fluvoIcon, fluvoPhone) | Behalten | Echte gemeinsame Schicht der Uebersichts-Screens; LOGO/gapTag/Theme-Logik sollten hierher statt in die render.js kopiert werden (Befund 8W-01). |
| `base.css` | 94 | alle Prototyp-Seiten (eingebunden) | Reset und Hilfsklassen (visually-hidden, icon) ohne Aussehen | Behalten | Minimaler gemeinsamer Grundstock; passender Ort fuer die kopierte .gap-Regel (Befund 8W-01). |
| `data.js` | 3157 | Prototyp-Seiten (eingebunden), Sirat/Agent | erfundene Demo-Bestelldaten + Ansichtsberechnung des Prototyps | Behalten | Noetig fuer den Prototyp; Testdaten erkennbar unecht (+49 30 23125 0xx, Musterstrasse) konform rules/testing.md; uncommittete Aenderung (AP-046) offen. |
| `menu.js` | 1585 | nur annahme-bestellung (eingebunden), Sirat/Agent | erfundene Demo-Speisekarte des Prototyps (Artikel, Groessen, Extras) | Behalten | Noetig fuer die Eingabe-von-Hand-Seite; nicht von Produktionscode/Tests importiert (Boundary sauber). |
| `nav.js` | 221 | Uebersicht/Heute/Anmelden-Seiten (eingebunden), Sirat/Agent | untere Navigationsleiste (Baustein NavBar) des Prototyps | Behalten | Klein, einzige Quelle der Prototyp-Navigation; aktuell. |
| `switcher.js` | 1691 | alle Prototyp-Seiten (eingebunden), Sirat/Agent | Explorations-Leiste, Geraeterahmen (Handy/Tablet) und Theme-Umschalter | Behalten | Besitzt die Theme-Umschaltung (readTheme/applyTheme/THEME_KEY); dieselben Helfer sind in zwei render.js kopiert (Befund 8W-01). Geraeterahmen-Hex bewusst taste-skill-ignore. |

#### `docs/konzept/vertraege` — 1 Dateien, 10.544 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `datenwoerterbuch.md` | 10544 | Agent (database-reviewer/schemas-Agent beim Bau); nicht auto-geladen | Feld-Ebene (Typ/Pflicht/Datenklasse) — laut eigener Regel aber nur bis Code existiert, danach packages/schemas maßgeblich | Kürzen → 3000 (nach Gegenposition) | Größte Einzeldatei. Eigene Regel (Z.5): 'sobald Code entsteht, ist das Schema maßgeblich … nie beides pflegen'. Code existiert, trotzdem wird die Datei voll gepflegt UND ist gedriftet (order_collections, order_item_notes, menu_items.item_number fehlen; collected_cash_cents noch an orders). Auf gebaute Tabellen = Verweis auf packages/schemas reduzieren, nur Ungebautes/Datenklassen ausführen. Nach Gegenposition Ziel 3000 statt 4000: auch die Datenklasse ist in er-durchstich gespiegelt; erhalten bleiben Konventionen, ungebaute Tabellen (tenant_end_reasons, tenant_health), der Abschnitt 'Fragen zur Weiterleitung' (A1-A6/S1-S3, aus open-questions verlinkt) und der 'Kassieren ruht'-Hinweis (erste Runde: 4000). |

#### `docs/prompts` — 1 Dateien, 1.563 Wörter

| Datei | Wörter | Leser | einzige Quelle für … | Einordnung | Begründung |
|---|--:|---|---|---|---|
| `codebase-audit.md` | 1563 | Sirat (kopiert ihn in eine neue Audit-Sitzung); ungetrackt | wiederverwendbarer Audit-Prompt (Vorgehen, Bereiche, Ausgabeformat) | Behalten | Lebendes Werkzeug Sirats, einzige Quelle, aktuell (dieses Audit); nur Sirat liest es, kein Agent lädt es automatisch. |

### Bilanz

#### Gesamt (284 Dateien, 522.402 Wörter)

| Einordnung | Dateien (erste Runde) | Dateien (nach Gegenposition) | Wörter (nach Gegenposition) |
|---|--:|--:|--:|
| Behalten | 182 | 177 | 270.407 |
| Kürzen | 38 | 43 | 140.748 |
| Archivieren | 64 | 64 | 111.247 |
| **Summe** | **284** | **284** | **522.402** |

Die Gegenposition (zweite Runde, Unterabschnitt unten) verschiebt fünf Dateien von Behalten nach Kürzen — `CLAUDE.md`, `AP-003`, `AP-014`, `AP-039`, ADR `0026`, zusammen 10.862 Wörter; Archivieren bleibt bei 64.

`Zusammenlegen` und `Löschen` stehen weiter bei 0: es gibt nur die drei Töpfe Behalten/Kürzen/Archivieren, Doppelungen werden nicht als eigene Datei-Einordnung geführt, sondern innerhalb der Kürzen-Ziele abgebaut (siehe Ziel-Bild). Der einzige Lösch-Vorschlag (graphify) blieb in der Gegenprüfung unklar und liegt als Sirat-Entscheidung vor — vorerst Behalten, nichts gelöscht. `nicht eingeordnet` = 0 (alle 284 Dateien sind abgedeckt).

Die 522.402 Wörter sind die rohe Gesamt-Wortzahl aller 284 Dateien und enthalten viel Nicht-Prosa (Prototyp-Code unter `oberflaechen/prototyp`, vor allem `.claude/state/events.jsonl` als Maschinen-Log ≈ 97.600 Wörter) — nicht zu verwechseln mit den 368.962 reinen Prosa-Wörtern aus Abschnitt 2, auf denen das Doku:Code-Verhältnis und die Wort-Ersparnis rechnen.

#### Je Ordner

| Ordner | Dateien | Wörter | Behalten | Kürzen | Archivieren |
|---|--:|--:|--:|--:|--:|
| `(Wurzel)` | 2 | 1.336 | 1 | 1 | 0 |
| `.claude` | 2 | 263 | 2 | 0 | 0 |
| `.claude/agents` | 19 | 10.109 | 18 | 1 | 0 |
| `.claude/commands` | 7 | 1.179 | 7 | 0 | 0 |
| `.claude/hooks` | 8 | 2.946 | 8 | 0 | 0 |
| `.claude/rules` | 4 | 744 | 4 | 0 | 0 |
| `.claude/skills/fluvo-accessibility` | 1 | 942 | 1 | 0 | 0 |
| `.claude/skills/fluvo-compliance` | 1 | 701 | 1 | 0 | 0 |
| `.claude/skills/fluvo-core-domain` | 1 | 3.656 | 1 | 0 | 0 |
| `.claude/skills/fluvo-design-system` | 1 | 594 | 1 | 0 | 0 |
| `.claude/skills/fluvo-fiscal` | 1 | 529 | 1 | 0 | 0 |
| `.claude/skills/fluvo-multi-tenant` | 1 | 1.483 | 1 | 0 | 0 |
| `.claude/skills/fluvo-offline-pwa` | 1 | 475 | 1 | 0 | 0 |
| `.claude/skills/fluvo-printing` | 1 | 436 | 1 | 0 | 0 |
| `.claude/skills/fluvo-voice` | 1 | 535 | 1 | 0 | 0 |
| `.claude/skills/graphify` | 2 | 5.819 | 2 | 0 | 0 |
| `.claude/skills/graphify/references` | 8 | 6.100 | 8 | 0 | 0 |
| `.claude/skills/konzept-anwendungsfall` | 1 | 696 | 1 | 0 | 0 |
| `.claude/skills/konzept-diagramme` | 1 | 596 | 1 | 0 | 0 |
| `.claude/skills/konzept-gespraechsdesign` | 1 | 763 | 1 | 0 | 0 |
| `.claude/skills/konzept-vertraege` | 1 | 782 | 1 | 0 | 0 |
| `.claude/skills/new-module` | 1 | 338 | 1 | 0 | 0 |
| `.claude/state` | 2 | 100.163 | 2 | 0 | 0 |
| `docs` | 6 | 26.990 | 4 | 2 | 0 |
| `docs/arbeitspakete` | 46 | 52.915 | 29 | 17 | 0 |
| `docs/archiv` | 6 | 24.574 | 1 | 0 | 5 |
| `docs/archiv/design-2026-10/arbeitspakete` | 4 | 4.268 | 0 | 0 | 4 |
| `docs/archiv/design-2026-10/claude/agents` | 1 | 1.264 | 0 | 0 | 1 |
| `docs/archiv/design-2026-10/claude/commands` | 1 | 563 | 0 | 0 | 1 |
| `docs/archiv/design-2026-10/claude/skills/fluvo-design-system` | 1 | 1.129 | 0 | 0 | 1 |
| `docs/archiv/design-2026-10/claude/skills/fluvo-ui-design` | 1 | 1.531 | 0 | 0 | 1 |
| `docs/archiv/design-2026-10/decisions` | 2 | 1.334 | 0 | 0 | 2 |
| `docs/archiv/design-2026-10/konzept-oberflaechen` | 3 | 7.717 | 0 | 0 | 3 |
| `docs/archiv/design-2026-10/konzept-oberflaechen/varianten` | 3 | 2.305 | 0 | 0 | 3 |
| `docs/archiv/design-2026-10/konzept-oberflaechen/varianten/b-impeccable` | 7 | 24.736 | 0 | 0 | 7 |
| `docs/archiv/design-2026-10/konzept-oberflaechen/varianten/c-uiuxpromax` | 3 | 10.630 | 0 | 0 | 3 |
| `docs/archiv/design-2026-10/konzept-oberflaechen/varianten/c-uiuxpromax/pages` | 3 | 5.213 | 0 | 0 | 3 |
| `docs/archiv/design-system-fokus-lokal` | 6 | 5.963 | 0 | 0 | 6 |
| `docs/archiv/design-system-fokus-lokal/pruefung` | 1 | 557 | 0 | 0 | 1 |
| `docs/archiv/design-system-fokus-lokal/referenz/annahme-uebersicht` | 3 | 1.603 | 0 | 0 | 3 |
| `docs/archiv/design-system-fokus-lokal/referenz/shared` | 4 | 2.864 | 0 | 0 | 4 |
| `docs/archiv/handoffs` | 8 | 6.593 | 1 | 0 | 7 |
| `docs/decisions` | 32 | 35.494 | 31 | 1 | 0 |
| `docs/handoffs` | 14 | 12.183 | 5 | 0 | 9 |
| `docs/konzept` | 1 | 2.071 | 0 | 1 | 0 |
| `docs/konzept/anwendungsfaelle` | 25 | 80.586 | 8 | 17 | 0 |
| `docs/konzept/gespraech` | 1 | 0 | 1 | 0 | 0 |
| `docs/konzept/modelle` | 3 | 15.618 | 1 | 2 | 0 |
| `docs/konzept/oberflaechen` | 2 | 1.370 | 2 | 0 | 0 |
| `docs/konzept/oberflaechen/design-system` | 3 | 5.333 | 3 | 0 | 0 |
| `docs/konzept/oberflaechen/design-system/pruefung` | 1 | 571 | 1 | 0 | 0 |
| `docs/konzept/oberflaechen/prototyp` | 2 | 737 | 2 | 0 | 0 |
| `docs/konzept/oberflaechen/prototyp/annahme-anmelden` | 3 | 2.162 | 3 | 0 | 0 |
| `docs/konzept/oberflaechen/prototyp/annahme-bestellung` | 3 | 14.207 | 3 | 0 | 0 |
| `docs/konzept/oberflaechen/prototyp/annahme-heute` | 3 | 2.060 | 3 | 0 | 0 |
| `docs/konzept/oberflaechen/prototyp/annahme-uebersicht` | 3 | 2.679 | 3 | 0 | 0 |
| `docs/konzept/oberflaechen/prototyp/inhaber-tagesabschluss` | 3 | 2.581 | 3 | 0 | 0 |
| `docs/konzept/oberflaechen/prototyp/shared` | 6 | 8.709 | 6 | 0 | 0 |
| `docs/konzept/vertraege` | 1 | 10.544 | 0 | 1 | 0 |
| `docs/prompts` | 1 | 1.563 | 1 | 0 | 0 |

Die Zahlen zeigen den Stand nach Gegenposition. Drei Ordner-Zeilen haben sich gegenüber der ersten Runde geändert: `(Wurzel)` von 2/0/0 auf 1/1/0 (CLAUDE.md), `docs/arbeitspakete` von 32/14/0 auf 29/17/0 (AP-003/014/039), `docs/decisions` von 32/0/0 auf 31/1/0 (ADR 0026). Die Wort-Spalten je Ordner ändern sich nicht (Behalten/Kürzen/Archivieren sind Datei-Zahlen).


### Ziel-Bild „eine Information, ein Ort"

Für jede wiederkehrende Information: wo sie maßgeblich steht und wo sie heute ein zweites (oder drittes) Mal gepflegt wird. Die Abweichungen sind die Doppelpflege-Stellen, die ein neuer Agent in fünf Minuten auseinanderhalten können muss.

| Information                                          | maßgebliche Quelle                                                                                                                | heutige Abweichungen (Datei:Zeile)                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status und Ergebnis eines APs (inkl. Testzahlen)     | die AP-Datei `docs/arbeitspakete/AP-xxx.md` (Kopf-Status + Arbeitszyklus); Kurzstatus in `docs/roadmap.md`, den das Cockpit liest | `roadmap.md:38-52` (Scheiben-Tabelle wiederholt „fertig (geprüft) <Datum>" je Scheibe), `roadmap.md:54,56` (PR-/Merge-Prosa zu AP-027/029/030), `arbeitspakete/README.md:55-65` (Fertig-Tabelle führt das Datum doppelt), `AP-015:3` (Status vorgeschlagen/Epic:-/Phase:- widerspricht README/Roadmap „in Arbeit"), `code-uebersicht.md:308-314` (§9 Änderungsverlauf wiederholt AP-Ergebnisse), `code-uebersicht.md:195` (§6 AP-Testzahlen 620/885) |
| Backlog, Rang, WIP-Stand                             | `docs/arbeitspakete/README.md` (Backlog-Tabelle nach Rang)                                                                        | `README.md:15` (Prosa-Kopf „In Arbeit: 1 von 2…" je Sitzung von Hand), `roadmap.md:27,73` (in-Arbeit-Zeilen)                                                                                                                                                                                                                                                                                                                                         |
| Entscheidungen                                       | `docs/decisions/<ADR>.md` (eine Datei je Entscheidung)                                                                            | im ADR-Bereich keine echte Abweichung (Design-Detail-Nachträge in 0032 sind legitim). Aber die Produkt-Entscheidung „fluvo kassiert vorerst nicht" (ADR 0033) wird in Konzept-Rümpfen missachtet: `FA-15:40,84`, `FA-16:41` („in fluvo kassiert"), `FA-20:51,86` (kein ADR-0033-Hinweis), `FA-19` (Rumpf kassier-zentriert)                                                                                                                          |
| Verbindliche Regeln (zehn Regeln + Code-Standards)   | `CLAUDE.md` (die zehn Regeln) + `.claude/rules/*.md`                                                                              | `briefing.md:41-75` (§2 [FEST]) und `:242-256` (§9 „Regeln für jeden Agenten") wiederholen Regeln/FEST; `jarvis.md:65-80` und §4 wiederholen die Stufen; `jarvis.md:35` schreibt den Git-Ablauf aus statt zu verweisen; `architect.md:13-17` und `requirements-engineer` wiederholen die Stufen (rollenbedingt vertretbar)                                                                                                                           |
| Baureihenfolge / große Stufen                        | `docs/roadmap.md`                                                                                                                 | `roadmap.md:3,65` (selbst veraltet: Stand 2026-10-18, K10 endet bei AP-039, AP-041..046 fehlen), `AP-015` (nennt Scheiben 017-022 statt 017-027), `briefing.md:206-221` (§7 veralteter Vorschlag ohne Verweis auf ADR 0014/0006/0008)                                                                                                                                                                                                                |
| Offene Fragen                                        | `docs/open-questions.md`                                                                                                          | `open-questions.md:430` (Q58 ist beantwortet, gehört nach `-erledigt.md`; SessionStart-Hook zählt es noch als offen), `open-questions-erledigt.md:3` (Kopf „Stand 2026-10-14" veraltet), `briefing.md:225-239` (§8 [OFFEN]-Tabelle veraltet), FA-Artefakte führen eigene „Offene Fragen"- und „Beantwortet (Runde…)"-Blöcke parallel (z.B. `FA-15:129ff`, `FA-16:191ff`)                                                                             |
| Erklärung des Codes für Sirat                        | `docs/code-uebersicht.md`                                                                                                         | keine zweite Quelle für den Zweck selbst; §4 Werkzeuge (`:139-145`) und §5 Demo (`:164-189`) überlappen mit `entwicklung.md`                                                                                                                                                                                                                                                                                                                         |
| Anleitung für Entwickler (Setup, Prüfkette, Demo)    | `docs/entwicklung.md`                                                                                                             | `README.md:9-18` (Starten/Prüfkette als Kurzfassung — ok, aber überlappt), `code-uebersicht.md:139-145,164-189` (§4/§5 überlappen)                                                                                                                                                                                                                                                                                                                   |
| Agenten-Anweisungen (Rolle, Prüfliste je Fachagent)  | die Datei unter `.claude/agents/<name>.md` + `CLAUDE.md`                                                                          | `briefing.md:242-256` (§9 „Regeln für jeden Agenten" überlappt CLAUDE.md), `jarvis.md:154-174` (Team-Tabelle dupliziert die Agent-Beschreibungen — als Routing-Index akzeptabel)                                                                                                                                                                                                                                                                     |
| Datenform / Feld-Ebene einer gebauten Tabelle        | `packages/schemas` (Zod) + `packages/db/migrations` — so von `datenwoerterbuch.md:5` selbst festgelegt                            | `datenwoerterbuch.md` (volle Parallelpflege, gedriftet: order_collections/order_item_notes/item_number fehlen, collected_cash_cents noch an orders), `er-durchstich.md:283-288,431,458` (orders.collected_*/shift_id statt order_collections; Migration 0007)                                                                                                                                                                                        |
| Zustandsmodell der Bestellung (Übergänge, Rechte)    | `docs/konzept/modelle/zustand-bestellung.md` (K3) bzw. `packages/core/order-transitions`                                          | `zustand-bestellung.md:3` (Status-Kopf vermischt das Modell mit Runden-/AP-022/023-Realisierungshistorie)                                                                                                                                                                                                                                                                                                                                            |
| Entstehungsgeschichte / Verhandlungsverlauf (Runden) | `docs/archiv/_gespraechsnotizen-K1.md` (Roh-Mitschrift)                                                                           | 1.631 „Runde N"-Verweise plus gestapelte Nachtrags-Blockquotes über alle `docs/konzept`-Artefakte wiederholen die Historie im Artefakt selbst                                                                                                                                                                                                                                                                                                        |
| Laufmodell der Agenten                               | `MEMORY.md` (claude-opus-4-8)                                                                                                     | `jarvis.md:5` („model: fable"); die 18 übrigen Agenten sind konform                                                                                                                                                                                                                                                                                                                                                                                  |

Widersprüche zwischen zwei Prüfern zur selben Datei gibt es nicht (jede Datei liegt in genau einer Prüfer-Gruppe). Die Entscheidung bei der einen widerlegten Gegenprüfung (testprotokoll-AP-002-bondruck) steht im Abschnitt „Prüfung".

### Erwartete Ersparnis

#### In Wörtern

| Hebel                                | Dateien | Ersparnis (Wörter) | Rechnung                                                                                                                                                                                                          |
| ------------------------------------ | ------: | -----------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Löschen (ganze Datei)                |       0 |                  0 | keine Löschung umgesetzt; der einzige neue Lösch-Vorschlag (graphify) blieb in der Gegenprüfung unklar → Sirat-Entscheidung, vorerst Behalten. Die Löschkandidat-Hinweise der ersten Runde bleiben verworfen (Attribution/Compliance, rückholbar per ADR, einzige Quelle, Skill-Rückfall) |
| Kürzen (Ist − Zielgröße)             | 38 → **43** | 57.525 → **61.863** | Summe über die Kürzen-Dateien. Nach Gegenposition +5 Dateien (AP-003/014/039, ADR 0026, CLAUDE.md = +3.288) und geschärfte Ziele roadmap (700→650, +50) und datenwörterbuch (4000→3000, +1.000)                   |
| Zusammenlegen (geschätzte Doppelung) |       0 |        0 (separat) | kein eigener Topf; die Doppelungen aus dem Ziel-Bild werden **innerhalb** der Kürzen-Ziele abgebaut (z.B. AP-Testzahlen 5-6×, jarvis↔CLAUDE, code-uebersicht §9↔roadmap/AP) — separat zählen würde doppelt zählen |
| **Summe Wort-Ersparnis**             |         | 57.525 → **61.863** | erste Runde → nach Gegenposition                                                                                                                                                                                  |

Die Kürzen-Ersparnis verteilt sich:

| Block                                                                        | Ersparnis (Wörter) | Inhalt                                                                                                                                                       |
| ---------------------------------------------------------------------------- | -----------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| FA-Konzept-Artefakte (17 Dateien)                                            |             30.115 | „Runde N"-Verlaufsverweise und gestapelte Nachtrags-Blockquotes raus (Mitschrift lebt in `_gespraechsnotizen-K1.md`); Kassier-Rümpfe auf ADR 0033 nachziehen |
| Modelle + Datenwörterbuch (3 Dateien)                                        |    11.521 → 12.521 | er-durchstich Status-Kopf + Drift, zustand-bestellung Status-Kopf, datenwörterbuch für gebaute Tabellen auf `packages/schemas` verweisen; Ziel datenwörterbuch nach Gegenposition 4000 → 3000 (+1.000) |
| AP-Code-Scheiben 017–034 (13 Dateien)                                        |              8.650 | Testzahlen/Prüfrunden je Datei aufs Ergebnis eindampfen                                                                                                      |
| Projekt-Steuerung (code-uebersicht, roadmap, README, jarvis, konzept/README) |      7.239 → 7.289 | Änderungsverlauf/Doppel-Status raus, auf die maßgebliche Quelle verweisen; Ziel roadmap nach Gegenposition 700 → 650 (+50)                                   |
| Gegenposition: 5 neu auf Kürzen (zweite Runde)                               |              3.288 | AP-003 (1.759), AP-039 (806), AP-014 (417), ADR 0026 (179), CLAUDE.md (127) — je Runden-Protokoll/Entscheidungs-Narration aufs Ergebnis + Verweise eindampfen |
| **Summe**                                                                    | 57.525 → **61.863** | erste Runde → nach Gegenposition                                                                                                                             |

#### Archivieren (keine Wort-Ersparnis, senkt Suchrauschen — getrennt ausgewiesen)

64 Dateien / 111.247 Wörter sind „Archivieren". Davon liegen **55 Dateien / 102.661 Wörter schon in `docs/archiv/`** — die Einordnung bestätigt nur ihren Verbleib, kein Move, keine Rausch-Änderung. **Echte Verschiebungen: 9 Dateien / 8.586 Wörter** (die Alt-Handoffs in `docs/handoffs/`), die aus dem aktiven Suchraum nach `docs/archiv/handoffs/` wandern. Das ist die eigentliche Rausch-Senkung: der aktive `docs/handoffs/`-Ordner schrumpft von 14 auf 5 Dateien (nur noch die jüngsten Sitzungs-Trails).

#### In Kontext-Tokens zu Sitzungsbeginn (nur automatisch geladene Dateien/Beschreibungen)

|                                                      | Ist (Messung) | Soll (erste Runde) | Soll (nach Gegenposition) | Δ nach Gegenposition |
| ---------------------------------------------------- | ------------: | -----------------: | ------------------------: | -------------------: |
| Statischer Anteil (ohne SessionStart)                |      11.913 T |         ≈ 10.108 T |                 ≈ 9.877 T |           ≈ −2.036 T |
| davon `jarvis.md`                                    |       6.175 T |          ≈ 4.370 T |                 ≈ 4.370 T |             −1.805 T |
| davon `CLAUDE.md` (geschätzt)                        |     ≈ 1.879 T |          ≈ 1.879 T |                 ≈ 1.648 T |             ≈ −231 T |
| Sitzungsbeginn gesamt (inkl. SessionStart ≈ 2.160 T) |      14.073 T |         ≈ 12.268 T |                ≈ 12.037 T |       **≈ −2.036 T** |

Nach der Gegenposition sind zwei automatisch geladene Dateien auf Kürzen: `jarvis.md` (3391 → 2400 Wörter ≈ −29 %, auf 6.175 T angewandt ≈ −1.805 T, unverändert aus der ersten Runde) und neu `CLAUDE.md` (1032 → 905 Wörter; bei gleichem Wort-Token-Verhältnis wie jarvis.md ≈ −231 T — CLAUDE.md wird nicht separat gemessen, der Token-Wert ist daher geschätzt). CLAUDE.md lädt zusätzlich in jeden Subagenten; der tatsächliche kumulative Effekt ist also größer als dieser Sitzungsbeginn-Wert. Die Regeln und alle Agenten-/Skill-/Befehls-Beschreibungen bleiben Behalten, kosten also unverändert Kontext. Der SessionStart-Hook lädt nur einzelne Zeilen aus roadmap/open-questions/README; dessen Ausgabe schrumpft durch die roadmap-Kürzung minimal und ist nicht beziffert. **Mehr Token-Ersparnis läge weiter nur über eine Sirat-Entscheidung** (die ruhenden Modul-Skills und Agenten kosten je Sitzung Beschreibungs-Kontext — siehe Entscheidungen; die Gegenprüfung hat die Archivierungs-Vorschläge dazu allerdings als unklar bzw. widerlegt eingestuft).

#### Verhältnis Doku zu Code

|                                              |  vorher | nachher (erste Runde) | nachher (nach Gegenposition) |
| -------------------------------------------- | ------: | --------------------: | ---------------------------: |
| Doku-Prosa : src-Wörter (mit `docs/archiv`)  | 9,6 : 1 |             ≈ 8,1 : 1 |              **≈ 8,0 : 1**   |
| Doku-Prosa : src-Wörter (ohne `docs/archiv`) | 7,3 : 1 |             ≈ 5,8 : 1 |              **≈ 5,7 : 1**   |

(Nach Gegenposition: 368.962 − 61.863 = 307.099 Prosa-Wörter gegen 38.411 src-Wörter; erste Runde 368.962 − 57.525 = 311.437. Alle Kürzen-Dateien liegen außerhalb `docs/archiv`, daher sinkt die Ohne-Archiv-Quote stärker. Archivieren ändert die Quote nicht — die Dateien bleiben im Repo.)

### Prüfung Löschen und Archivieren

Keine Datei ist „Löschen" eingeordnet. 64 Dateien sind „Archivieren". Die Gegenprüfung hat 63 davon bestätigt und eine widerlegt.

#### Widerlegt — bleibt (kein Archivieren)

**`docs/arbeitspakete/testprotokoll-AP-002-bondruck.md`** (Prüfer: Archivieren → Gegenprüfer: **Behalten**). Verlorene Information bei Archivierung: ja — einzige Repo-Quelle der CloudPRNT/WebPRNT-Recherche (Chrome-142 „Local Network Access", Protokollfluss, Star-Modellvergleich, Ausfall-Matrix). Der Test wurde nie durchgeführt, der Eltern-AP AP-002 ist freigegeben (R2, Rang 5, Ergebnis offen) und Q8 nennt den Star-Drucker-Test weiter als Klärungsweg → aktives Arbeitsmaterial, keine Historie. **Umzuhängen:** AP-002 wieder auf das Protokoll verlinken (die Verbindung wurde beim Umbau am 2026-10-06 gekappt). Nicht verschieben.

#### Echte Verschiebungen — 9 Alt-Handoffs `docs/handoffs/` → `docs/archiv/handoffs/`

Bei allen neun gilt: **verlorene Information: nein** — die Datei bleibt git-getrackt im Repo, nur in `docs/archiv/handoffs/`. Die Entscheidungen leben in ADR/AP; nur die Sitzungs-Retrospektive ist handoff-eigen und bleibt als Historie erhalten. Kein programmatischer Leser hängt daran (SessionStart lädt nur den jüngsten Handoff, das Cockpit zeigt nur Dateinamen). Die Vorgänger-/Folge-Kette wandert geschlossen mit, bricht also nicht.

| Datei                                             | brechende Verweise                                                                                   | vor dem Verschieben umhängen                                                 |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `2026-10-06-agil-kreuzverhoere-ap017.md`          | eigener Vorgänger-Link auf `2026-09-23-ap014…` ist **bereits** tot (Ziel liegt schon im Archiv)      | nichts — der Move repariert diesen Link sogar                                |
| `2026-10-06-ap018-speisekarte-preise.md`          | nur Folge-Handoff ap019-ap020 (wandert mit)                                                          | nichts                                                                       |
| `2026-10-06-ap019-ap020-createorder-lieferung.md` | nur Folge-Handoff ap020-abschluss (wandert mit)                                                      | nichts                                                                       |
| `2026-10-07-ap020-abschluss-ap021-extras.md`      | nur Folge-Handoff ap022 (wandert mit)                                                                | nichts                                                                       |
| `2026-10-08-ap022-zustandsmaschine.md`            | **`AP-022:88`** (behalten) nennt inline den Pfad `docs/handoffs/2026-10-08-ap022…` → wird stale      | Pfad in `AP-022:88` auf `docs/archiv/handoffs/` anpassen                     |
| `2026-10-08-ap023-bestellung-aendern.md`          | nur Folge-Handoff ap024 (wandert mit)                                                                | nichts                                                                       |
| `2026-10-12-ap024-tagesabschluss-abschluss.md`    | nur Folge-Handoff ap026 (wandert mit)                                                                | nichts                                                                       |
| `2026-10-13-ap026-http-grenze.md`                 | nur Folge-Handoff ap028 (wandert mit)                                                                | nichts                                                                       |
| `2026-10-13-ap028-design-framework.md`            | **`2026-10-15-ap029-aufraeumen.md:3`** (behalten) verlinkt „Vorgänger: [2026-10-13-ap028…]" → bricht | diesen Vorgänger-Link in `2026-10-15-ap029` auf `../archiv/handoffs/` ziehen |

Also genau **zwei** aktive Links anzufassen: `AP-022:88` und `2026-10-15-ap029-aufraeumen.md:3`. Alles andere ist in sich geschlossen.

#### Bestätigt, schon archiviert — 55 Dateien, kein Move

Diese liegen bereits in `docs/archiv/`. **Verlorene Information bei Verbleib: nein** (alle git-getrackt, per ADR rückholbar). **Brechende Verweise: keine** — die aktiven Verweise (ADR 0006–0016, AP-003/005/007, open-questions, roadmap, AP-032/033, Skill `fluvo-design-system`) zeigen schon auf den Archiv-Pfad bzw. zitieren per ADR-/Runden-Nummer; der Cockpit scannt `docs/archiv` nicht (`server.mjs`). **Umzuhängen: nichts.** Nach Untergruppen:

- **Gegenlese-Protokolle K1/K3/K5 (4 Dateien)** — Herkunft von ADR 0007/0015/0016. Nicht löschen: die Einzelbefunde (K5-Compliance B2–B13, DB-Befundtabellen) stehen nur hier und sind teils noch offene Bauvorgaben.
- **`_gespraechsnotizen-K1.md` (17.476 W)** — Roh-Mitschrift, von ~10 ADRs per Runde zitiert. Kern-Herkunftsbeleg, nicht löschbar.
- **`design-2026-10/*` (viele Dateien)** — per ADR 0031 rückholbar archiviert. Nicht löschen: `HERKUNFT.md` tragen die Apache-2.0-/MIT-Attribution der abgeleiteten Design-Varianten (muss beim Werk bleiben — Compliance), ADRs 0027/0030 erklären die Nummernlücke in `docs/decisions/`.
- **`design-system-fokus-lokal/*` (viele Dateien)** — per ADR-0032-Nachtrag archiviert. Nicht löschen: der aktive Skill `fluvo-design-system` nennt den Ordner als nicht-maßgeblichen, aber lesbaren Rückfall; der Snapshot bleibt bewusst lauffähig (`base.css` ist zwar Duplikat, wird aber für die Lauffähigkeit gebraucht).
- **`archiv/handoffs/` alt (8 Dateien, vor 2026-10-06)** — schon unter AP-029 verschoben. Ein Vorgänger-Link (`2026-09-23-ap014…`) ist bereits tot — reine Doku-Hygiene, kein Blocker.

Der Prüfer hatte bei vielen `design-2026-10`- und `-fokus-lokal`-Dateien „Löschkandidat nach Design-Stabilisierung" notiert. Die Gegenprüfung hat das **durchgängig verworfen**: ADR 0031/0032 ordnen rückholbares Archiv an, mehrere Dateien tragen Pflicht-Attribution oder sind einzige Quelle, einer dient als Skill-Rückfall. Ergebnis: nirgends löschen, überall archivieren/belassen.

### Gegenposition: schlank (zweite Runde)

Die erste Runde hat nur die Wegnehm-Vorschläge gegengeprüft, nie das Behalten — diese Asymmetrie lässt einen Keep-Bias zu. Deshalb haben drei frische Agenten jedes Behalten ihres Bereichs angefochten (S1 Arbeitspakete/Workflow, S2 ADRs und Konzept-Modelle, S3 `.claude`-Betriebssystem), und jeder ihrer 19 Vorschläge wurde von einem weiteren frischen Agenten gegengeprüft; maßgeblich ist die Spalte `einordnung_final`.

**Bestätigte Änderungen (7):**

| Datei | bisher → neu | Begründung | Beleg (Datei:Zeile) | Ersparnis Wörter | Kontext zu Sitzungsbeginn? | Entscheidung Sirat? |
|---|---|---|---|--:|---|---|
| `CLAUDE.md` | Behalten → Kürzen → 905 | Durchstich-Spur-Abschnitt ist die dritte Kopie derselben Regel (schon Z.16 und jarvis §4b); auf zwei Zeilen + Verweis. | `CLAUDE.md:59-61` | 127 | ja (jeder Systemprompt + Subagenten) | nein |
| `AP-003-fachliche-anwendungsfaelle.md` | Behalten → Kürzen → 700 | Ergebnis Z.55-91 ist ein Runden-Protokoll, kein FA-Katalog; Abnahmestand in Abschluss-Box + ADR 0006-0012. | `AP-003:13` / `:55-91` | 1.759 | nein | nein |
| `AP-039-prototyp-bestellung-von-hand.md` | Behalten → Kürzen → 1500 | ~900 W Entscheidungs-Narration doppeln FA-05/Q62/ADR 0033/Design-System; Backend-Lücken Z.65/69/71 nach Z.74 retten. | `AP-039:47-73` / `open-questions.md:462` | 806 | nein | nein |
| `AP-014-monorepo-geruest.md` | Behalten → Kürzen → 850 | Testzahlen/Prüfrunden stehen dreifach (wie die schon gekürzten Scheiben AP-017..024); Z.78 fasst die Runden schon zusammen. | `AP-014:78` | 417 | nein | nein |
| `decisions/0026-inhaber-zugang-einladung.md` | Behalten → Kürzen → 3619 | Fünf-Punkte-Block wiederholt die Teilentscheidungen 1-7 wortgleich; Planer-Notiz Z.153-156 + N1-N3 bleiben. | `0026:143-151` (vs `:16-100`) | 179 | nein | nein |
| `roadmap.md` | Kürzen → 700 → Kürzen → 650 | Beide Status-Tabellen ganz streichen statt stutzen; die Datei verleugnet selbst den Per-AP-Status (Z.5). | `roadmap.md:5` / `:34-65` | 442 (e.R. 392) | teilweise (nur SessionStart-Zeilen) | nein |
| `vertraege/datenwoerterbuch.md` | Kürzen → 4000 → Kürzen → 3000 | Spaltentabellen gebauter Tabellen entfallen (Schema maßgeblich, Z.5/86); Datenklasse in er-durchstich gespiegelt. | `datenwoerterbuch.md:5` / `:86` | 7.544 (e.R. 6.544) | nein | nein |

Zusammen heben beide Runden **61.863 Wörter** (erste Runde 57.525, Gegenposition +4.338: +3.288 aus den fünf neuen Kürzen-Dateien, +50 roadmap, +1.000 datenwörterbuch) und zu Sitzungsbeginn zusätzlich ≈ **−231 T** über CLAUDE.md.

**Unklar — Sirat entscheidet (ungeprüft, bleibt vorerst Behalten):**

- `.claude/skills/graphify/SKILL.md` (Vorschlag Löschen): ungetracktes Werkzeug, aber fest in `jarvis.md:39/:197` verdrahtet und `graphify-out/` wird aktiv genutzt — committen **oder** aus der Verdrahtung nehmen, nicht einseitig löschen.
- `.claude/skills/fluvo-printing/SKILL.md` (Vorschlag Archivieren): Q55 (`open-questions.md:355`) nennt drei gleichwertige Wege (behalten / als ruhend kennzeichnen / entfernen) — Sirats offene Wahl, nicht einseitig Archivieren.

**Widerlegt — bleibt wie erste Runde:**

- `briefing.md` (Kürzen → **Behalten**): §8 ist aktiv zitierter [OFFEN]-Anker (Punkte ohne Q-Nummer), Regel-12-`build_deck.js` lebt im Vault, §7 trägt eine offene Sirat-Entscheidung — nur In-place-Nachzieh-Notiz.
- `er-durchstich.md` (Ziel 3500 → **bleibt 4500**): Wort-Tabelle 2.331 + Diagramme 1.401 = 3.732 W > 3.500, die Verschärfung ist arithmetisch unmöglich.
- `zustand-bestellung.md` (Ziel 2600 → **bleibt 3200**): der reine K3-Kern misst 3.580 W (Diagramm, Übergangstabelle, Sonderfälle, Testszenarien).
- `FA-16-tagesabschluss-tresen.md` (Ziel 1500 → **bleibt 2500**): Tagesabschluss ist aktiv (AP-046 prototypisiert ihn gerade), die Testszenarien allein 1.878 W.
- `FA-10-kassensturz-fahrer.md` (Kürzen → **Behalten**): ADR 0008 hält den Entwurf ausdrücklich als Grundlage der Fahrer-App, ADR 0033 lässt 0008 unberührt.
- `FA-08-fahrer-liefert-und-kassiert.md` (Kürzen → **Behalten**): wie FA-10 — Grundlage der Fahrer-App, offene PWA-/Scan-Fragen stehen nur hier.
- `decisions/0025-http-grenze-sitzung-geraet-pin.md` (Kürzen → **Behalten**): Z.177 ist die einzige Planer/Jarvis-Urheber-Zuordnung, und 4400 ist nur durch Schnitt in echten Inhalt erreichbar.
- `.claude/agents/voice-integrator.md` (Archivieren → **Behalten**): Q55 nennt ihn nicht, die Telefon-KI ist Kernprämisse (`CLAUDE.md:3`, Risikotest AP-001).
- `.claude/skills/fluvo-voice/SKILL.md` (Archivieren → **Behalten**): Q55 nennt ihn nicht, `open-questions.md:328` benennt den Skill aktiv für den Telefon-KI-Anschluss.
- `.claude/skills/fluvo-fiscal/SKILL.md` (Archivieren → **Behalten**): dokumentiert gebauten, getesteten Kern-Code (AP-024/ADR 0023, Test `cash-data-append-only`), Q55 nennt fiscal nicht.

**Die drei Anfechter in je einem Satz:**

- **S1 (Arbeitspakete/Workflow):** Das Protokoll-Problem steckt nicht in redundanten Dateien, sondern INNERHALB der Behalten-Dateien (AP-003 Runden-Protokoll, AP-039 Entscheidungs-Narration, AP-014 dreifacher Prüf-Verlauf), während die 9 Archiv-Handoffs, `testprotokoll-AP-002` und die dünnen Konzept-Stubs bewusst bleiben (63 Behalten bestätigt).
- **S2 (ADRs/Konzept-Modelle):** Die 32 ADRs sind das echte Entscheidungsgedächtnis — 30 bleiben voll, nur ADR 0026 trägt eine Protokoll-Doppelung; der Keep-Bias sitzt in den Verlaufsköpfen der Konzept-Modelle und im parallel gepflegten Datenwörterbuch (40 Behalten bestätigt).
- **S3 (`.claude`-Betriebssystem):** Der stärkste ehrliche Hebel ist die dritte Kopie der Durchstich-Spur in CLAUDE.md, dazu zwei Sirat-Entscheidungen (graphify, ruhende Modul-Fächer); die vier `rules`-Dateien, die unmittelbaren Oberflächen-Skills und die Hooks bleiben bewusst (61 Behalten bestätigt).

## 8 Code: Löschen und Zusammenlegen

Nur Code, Tests, Werkzeuge (Doku macht Abschnitte 5 und 7). „Bedingt" = braucht erst eine Entscheidung von Sirat (siehe Abschnitt 10).

| Was                                                                                                 | Orte                                                                                                                                                                                                                              | Ersparnis (Zeilen) | Begründung                                                                                                                                                                                | Quelle       |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `order_items`-INSERT in gemeinsamen Helfer                                                          | `create-order.ts:150-160` + `amend-order.ts:334-344`                                                                                                                                                                              | ~12                | Identische 13-Spalten-Insert zweimal von Hand; beseitigt zugleich die `options_snapshot`-Drift (create ohne, amend mit `?? []`).                                                          | 1-01         |
| `order_revisions`-INSERT in gemeinsamen Helfer                                                      | `create-order.ts:166-174` + `amend-order.ts:349-357`                                                                                                                                                                              | ~9                 | Zweimal dieselbe Fassungs-Kopfzeile; ein Helfer hält die Spaltenliste an einer Stelle.                                                                                                    | 1-01         |
| Doppelte Literal-Teillisten durch Ableitung ersetzen                                                | `amend-order.ts:34` (`z.enum(['pickup','takeaway'])`), `advance-order.ts:21`                                                                                                                                                      | ~2                 | `OrderTypeSchema.exclude(['delivery'])` statt Zweitquelle; Compiler zieht Union-Änderungen nach.                                                                                          | 2-04         |
| Fast identische Routen-Handler zu `withApp`-Helfer                                                  | `orders.ts:30-104`, `staff-admin.ts:45-111`, `shifts.ts:22-50`, `settlements.ts:22-42`, `business-days.ts:21-35`                                                                                                                  | ~40                | Gleiches Gerüst (auth → parseBody → withTenant → coreCmd → sendOutcome); nur Schema/Befehl/okStatus/Feld-Mapping variieren. Vorsicht: Mapping sicherheitsrelevant, muss sichtbar bleiben. | 4 (loeschen) |
| `sha256Hex`-Kopien durch Import aus `@fluvo/db/testing` ersetzen                                    | `register-device.db.test.ts:24`, `redeem-invitation.db.test.ts:55`, `create-invitation.db.test.ts:37`, `redeem-invitation-concurrency.db.test.ts:40`                                                                              | ~12                | Byte-identisch mit `seed-auth.ts:14`; eine Definition je Datenform.                                                                                                                       | 6-05         |
| Kopierten `countingRandomBytes`-deps-Block zu Test-Helfer bündeln                                   | 12 Testdateien (`auth-login`, `invitations-create/redeem`, `create-invitation-concurrency`, `sign-in(-concurrency)`, `redeem-invitation(-concurrency)`, `create-staff-user`, `deactivate-user`, `revoke-device`, `set-staff-pin`) | ~60                | Je ~8-10 Zeilen deterministischer Zähler, variiert nur im Füllbyte → `countingRandomBytes(fill?)`.                                                                                        | 6 (loeschen) |
| Prozess-/Herkunfts-Fragmente in Kommentaren kürzen                                                  | `tools/osm-streets/src/cli.ts:11,16`, `read-limited-json.ts:1`, `overpass-to-rows.ts:3`, 4 Test-Kopfkommentare; `demo.ts:184,285`; `order-item-notes.ts:5/6`                                                                      | ~12                | Reine Prozessspuren ohne technischen Wert; stellt AP-029-Regel wieder her (ADR-Verweise bleiben).                                                                                         | 5A-02        |
| Prototyp-Helfer bündeln (LOGO ×5, gapTag ×4, Theme ×2, `.gap`-CSS ×5)                               | `prototyp/*/render.js`, `prototyp/*/screen.css` → `shared/app.js`, `shared/base.css`                                                                                                                                              | ~90                | Beseitigt Drift (gapTag bereits uneinheitlich ohne `aria-hidden`) und Blaupausen-Risiko für apps/web-staff.                                                                               | 8-01         |
| `session-end`-Journal-Mechanik entfernen oder Rotation ergänzen                                     | `.claude/hooks/session-end.mjs:32`; `.claude/state/journal.md`                                                                                                                                                                    | ~20                | Reiner git-status-Abzug ohne Leser; `/handoff` liefert den inhaltlichen Stand; wächst ohne Rotation.                                                                                      | 7B-09        |
| **Bedingt (Q54/Q49):** 19 Laufzeit-Konstanten `*ResultSchema` streichen, nur `z.infer`-Typ behalten | `packages/schemas/src` (create-order:125, advance-order:74, shift:40, sign-in:36/44, staff-admin:30/56/86/112 u. a.)                                                                                                              | ~40                | Von keinem Produktionscode geparst (nur Tests). Erst nach Konvention entscheiden, nicht einzeln vorab.                                                                                    | 2-02         |
| **Bedingt (F3):** PostGIS-Provisionierung aus Init-Skript entfernen                                 | `docker/postgres/init/20-fluvo-roles.sh:33-60`                                                                                                                                                                                    | ~25                | Kein Feature nutzt Geometrie; Liefergebiet über PLZ (ADR 0029). Nur bei Umstieg auf reines postgres-Image.                                                                                | 3B-03        |
| **Bedingt (AP-040/ADR 0033):** Kassier-Vorführung + Route-Handler stilllegen                        | `demo.ts:790-798 ff.`; `orders.ts:86-104` (collect); `shifts.ts`; `settlements.ts`; Registrierung `app.ts:53-54`                                                                                                                  | ~80                | Per ADR 0033 stillzulegen (Kern/Tabellen/Migrationen bleiben). Nicht eigenmächtig — im Rahmen AP-040 auf Sirats Ansage.                                                                   | 5B-01        |

**Summe sofort committbar (ohne bedingte):** ~257 Zeilen. **Mit bedingten:** ~402 Zeilen.

## 9 Stichprobe Mittel-Befunde (Jarvis)

Jarvis hat 14 der 23 Mittel-Befunde selbst am Code bzw. an der Datei nachgeprüft (Befehle: `sed -n`, `grep`, `git diff`). **Alle 14 bestätigt, keiner widerlegt:** 1-01 (zwei Inserts, Drift `?? []`), 2-01 (`order-event.ts:46` generische Payload), 5A-01 (`app.ts:35` `logger: false`, `:40` nacktes 500), 5B-01 (Schicht-/Abrechnungs-/Abschluss-Routen in `app.ts` registriert), 5B-02 (kein Löschpfad für `order_customer_details`, nur Kommentar `orders.ts:19`), 6-01 (kein Test für gleichzeitigen Schichtbeginn, Grep leer), 7A1-01 (`AP-015:3` „vorgeschlagen" gegen `README.md:21` „in Arbeit"), 7A1-02 (`AP-002:53` Star-Drucker), 7A1-03 (`roadmap.md:3` Stand 2026-10-18, AP-041–046: 0 Treffer), 7A2-02 (ORDERS-Block mit `collected_*`, Migration 0007 hat `order_collections`), 7A3-01/7C-01 (`entwicklung.md:231`), 7A3-02 (21× „neu in AP-0xx", `:228` Prüfrunden), 7B-03 (`pre-write-guard.mjs:19` `isHookOrSkill`, `pre-bash-guard.mjs:48` `:(exclude).claude`), 7B-04 (uncommitteter graphify-Absatz in `jarvis.md`). Zusätzlich bestätigt: Rückfall R1 (`tools/osm-streets/test/*.ts:2` „Nachbesserung … Pruefrunde 1"), 7B-07 (`jarvis.md:5 model: fable`).

Nicht selbst nachgeprüft: 7A1-05, 7A1-06, 7A2-03, 7A2-04, 7A2-06, 7B-02 und die Niedrig-Befunde. Sie gelten als „nicht gegengeprüft".

**Neuer Befund (Jarvis, Niedrig):** `.claude/hooks/log-event.mjs:9` verspricht „Geheimnisse und der Business Brain haben im Log nichts verloren", schreibt aber die ersten 160 Zeichen jedes Shell-Befehls ungefiltert nach `.claude/state/events.jsonl` (`:44`). Der Name des Piloten steht dort deshalb 17-mal, eingeschleppt über Suchbefehle; die Vertraulichkeitsprüfung dieses Audits hat selbst weitere Einträge erzeugt. Die Datei ist in Git ignoriert (`.gitignore:29`) und wird vom Cockpit gelesen (`server.mjs:129`). Vorschlag: Befehle mit Begriffen aus dem Business Brain nicht mitschreiben oder `cmd` ganz weglassen. Aufwand S.

## 10 Aufräumvorschlag als AP-Entwurf

> Format nach `docs/arbeitspakete/_vorlage.md`. **Dieser AP ist nicht angelegt** — er ist ein Vorschlag aus diesem Audit; Nummer wird bei Anlage vergeben.

### AP-0xx · Audit-Nachlese 2026-10-19 (Entwurf)

- **Status:** Entwurf — nicht angelegt
- **Angelegt:** 2026-10-20 · **Zuletzt geändert:** 2026-10-20
- **Herkunft:** Vorschlag Jarvis (aus Codebase-Audit 2026-10-19)
- **Roadmap-Schritt:** Querschnitt (Nachlese, analog AP-029)
- **Entsteht Code?** teils — ja für die Schritte 1–12 (nur auf Sirats Ansage je Schritt), nein für die Doku-Schritte 13–31
- **Phase:** —
- **Rang:** hoch bei den billigen Prüf-Tor-/Sicherheits-Schritten (Risiko senken, jeden Start korrigieren); mittel bei den Kürzungen
- **Epic:** —

#### Ziel

> Als Team will ich die seit AP-029 entstandene Doku-Drift und die billigen Code-Hebel aus dem Audit schließen, damit ein neuer Agent in fünf Minuten den gültigen Stand kennt und die Rückfall-Klasse maschinell verhindert ist.

Danach: keine widersprüchlichen AP-Status mehr, SessionStart/Cockpit zeigen den echten Stand, die Gate-Befehle stehen auf `pnpm check` (ADR 0028), ein CI-Guard stoppt die Prozess-Prosa, und die größten Doku-Steuerdateien sind entschlackt.

#### Einordnung

- **Berührt:** [FEST] Regel 7 (Event-Log) über 2-01 nur mittelbar · [STACK] ESLint/CI · [OFFEN] Q10/Q39/Q45/Q52/Q54/Q55, F3
- **Nicht Teil dieses Pakets:** AP-040 (Kassieren stilllegen), der DSGVO-Löschweg (Q45) und die Fehler-Sichtbarkeit (Q52) — eigene Scheiben, hier nur als Vor-Pilot-Pflichten benannt.

#### Abnahmekriterien

- [ ] CI bricht bei Prozess-Prosa (`AP-\d{3}`, Pruefrunde, Phase, Nachbesserung, Name+Datum) in src/Tests ab; vorhandene Treffer entfernt.
- [ ] `verify.md` und `durchstich-test.md` rufen `pnpm check` (inkl. `test:db`); Geheimnis-Wächter prüfen auch `.claude/`.
- [ ] `begin-shift`-Concurrency- und Options-Sortier-Test existieren und waren zuerst rot; `>=0`-CHECKs als neue Vorwärts-Migration.
- [ ] roadmap.md, arbeitspakete/README.md, AP-015, open-questions (Q58) und jarvis.md (`model`) widerspruchsfrei; `pnpm check` grün.

#### Schritte

Jeder Schritt ist einzeln committbar. Sicherheit und Prüf-Tore zuerst; „Test zuerst" markiert, wo Verhalten berührt wird.

| #   | Commit                   | Schritt                                                                                                                                                                                                     | Test zuerst             | Prüfer                             | Ersparnis / Wirkung                                               | Befund                |
| --- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------- | ----------------------------------------------------------------- | --------------------- |
| 1   | `fix(os)`                | Geheimnis-Wächter nicht mehr pauschal `.claude/` ausnehmen (nur `lib.mjs`/Hooks-Ordner); Commit-Scan nicht pauschal `:(exclude).claude`                                                                     | nein                    | security-reviewer                  | schließt latentes Geheimnis-Leck auf dem gepushten OS             | 7B-03                 |
| 2   | `fix(os)`                | `verify.md` + `durchstich-test.md` auf `pnpm check` (ADR 0028), `test:db` einschließen, dormante e2e-Nennung bedingt halten                                                                                 | nein                    | code-reviewer                      | Phase-5-Tor deckt wieder die DB-/Mandanten-Tests                  | 7B-01                 |
| 3   | `chore(ci)`              | Grep-Guard im CI gegen Prozess-Prosa in src/Tests + Zeile in `rules/typescript.md`; vorhandene Treffer entfernen                                                                                            | nein                    | code-reviewer                      | ~24 Zeilen, stoppt die Rückfall-Klasse                            | R1 (3B-01/5A-02/6-04) |
| 4   | `chore(lint)`            | `no-restricted-syntax` gegen bare `new Date()`/`Date.now()` in `packages/core/src`                                                                                                                          | nein                    | code-reviewer                      | sichert „Uhr wird hereingereicht" maschinell                      | 8-02                  |
| 5   | `test(core)`+`fix(core)` | `begin-shift-concurrency.db.test.ts` (erst rot), dann Renn-Wiederherstellungspfad absichern                                                                                                                 | **ja**                  | tdd-guide + tenant-isolation-guard | deckt `begin-shift.ts:72-86`, einziger ungetesteter Kern-Rennpfad | 6-01                  |
| 6   | `test(core)`             | Options-Sortier-Test für den GoBD-Snapshot-Tiebreak bei gleichem `sort_order`                                                                                                                               | **ja**                  | tdd-guide                          | deckt `order-pricing.ts:50-54`                                    | 6-02                  |
| 7   | `test(db)`+`feat(db)`    | neue Vorwärts-Migration `>=0`-CHECK auf `menu_item_variants.price_cents`/`order_items.tax_cents` + CHECK-Test                                                                                               | **ja**                  | database-reviewer                  | schließt die Defense-in-Depth-Inkonsistenz                        | 3B-02                 |
| 8   | `refactor(core)`         | `order_items`- und `order_revisions`-INSERT in gemeinsame Helfer (beseitigt `options_snapshot`-Drift), bestehende Tests grün halten                                                                         | nein (verhaltensgleich) | code-reviewer + database-reviewer  | ~21 Zeilen                                                        | 1-01                  |
| 9   | `refactor(test)`         | vier `sha256Hex`-Kopien aus `@fluvo/db/testing` importieren; `countingRandomBytes`-deps zu einem Helfer bündeln                                                                                             | nein                    | code-reviewer                      | ~72 Zeilen                                                        | 6-05                  |
| 10  | `fix(api)`               | Owner-Gate vor `parseBody` (settlements/business-days); Sitzungs-Cookie auf `__Host-`-Präfix                                                                                                                | nein                    | security-reviewer                  | schließt Form-Leak, härtet das Cookie                             | 4-02/4-03             |
| 11  | `refactor(core)`         | deutsche Bezeichner englisch: `ANNAHME_ALLOWED`, `soll`/`sollRes`                                                                                                                                           | nein                    | code-reviewer                      | reine Konsistenz                                                  | 1-02                  |
| 12  | `refactor(os)`           | Prototyp-Helfer bündeln: LOGO, `gapTag` (einheitliches `aria-hidden`), Theme nach `shared/app.js`, `.gap`-CSS einmal                                                                                        | nein                    | react-reviewer + a11y-architect    | ~90 Zeilen, beseitigt `gapTag`-Drift                              | 8-01                  |
| 13  | `docs(os)`               | Gegenprüfung AP-002: `testprotokoll-AP-002-bondruck.md` bleibt, AP-002 wieder darauf verlinken                                                                                                              | —                       | doc-updater                        | stellt einen gekappten Verweis wieder her                         | B / 7A1-02            |
| 14  | `docs(os)`               | 9 Alt-Handoffs → `docs/archiv/handoffs/`; vorher die zwei aktiven Links (`AP-022:88`, `2026-10-15-ap029…:3`) umbiegen                                                                                       | —                       | doc-updater                        | aktiver `docs/handoffs/` schrumpft 14 → 5                         | B                     |
| 15  | `docs(os)`               | Q58 aus `open-questions.md:430` nach `-erledigt.md` auslagern, Kopf-Datum aktualisieren                                                                                                                     | —                       | doc-updater                        | SessionStart zählt es nicht mehr als offen                        | 7A1-04                |
| 16  | `docs(os)`               | `roadmap.md` kürzen (1092→650, nach Gegenposition): beide Status-Tabellen (Scheiben + Konzept-Fortschritt, Z.34-65) ganz raus, K10/AP-041..046 und Stand nachtragen                                                                                               | —                       | doc-updater                        | Fahrplan in jedem Sitzungskontext korrekt                         | 7A1-03/05/06          |
| 17  | `docs(os)`               | `arbeitspakete/README.md` kürzen (1692→1300): Prosa-Kopf und Datum-Doppelung raus                                                                                                                           | —                       | doc-updater                        | je Sitzung weniger Handpflege                                     | B                     |
| 18  | `docs(os)`               | AP-015-Kopf nachziehen (Status/Epic/Phase an „in Arbeit", Scheiben 017-027)                                                                                                                                 | —                       | doc-updater                        | widerspruchsfreier Stand des Kern-Epics                           | 7A1-01                |
| 19  | `fix(os)`                | jarvis.md `model`-Feld auf `claude-opus-4-8` (MEMORY)                                                                                                                                                       | —                       | doc-updater                        | Laufmodell konsistent                                             | 7B-07                 |
| 20  | `docs(os)`               | `briefing.md` §7/§8 auf ADR 0014/0006/0008/roadmap/open-questions zeigen; WCAG 2.1→2.2; Regel-12-Pfad korrigieren                                                                                           | —                       | doc-updater                        | Quelle der Wahrheit aktuell                                       | 7A3-06/07/08          |
| 21  | `docs(os)`               | `entwicklung.md` Falschaussagen korrigieren: apps/api (7 Routendateien), Coverage-Zahlen, Schrittzahl 18                                                                                                    | —                       | doc-updater                        | Einsteiger-Orientierung stimmt                                    | 7C-01/02, 7A3-04      |
| 22  | `docs(os)`               | `code-uebersicht.md` kürzen (7893→3500): §9 Verlauf, §6 AP-Testzahlen, §4/5-Überlappung raus; ADR 0033 einarbeiten; Kopf aktualisieren                                                                      | —                       | code-erklaerer                     | ~4.400 Wörter, ein Ort je Fakt                                    | R4 / 7A3-02           |
| 23  | `docs(os)`               | `konzept/README.md` kürzen (2071→1000): K1-Runden-Verlauf raus, Stand-Datum                                                                                                                                 | —                       | doc-updater                        | ~1.000 Wörter                                                     | 7A2-05                |
| 24  | `docs(os)`               | **(eigener fokussierter Durchgang, Entscheidung 11 nötig)** FA-Konzepte (17 Dateien) entschlacken: Runde-N-Verweise + Nachtrags-Blockquotes raus; FA-15/16/19/20-Kassier-Rümpfe auf ADR 0033                | —                       | requirements-engineer              | ~30.115 Wörter                                                    | 7A2-01/04/06          |
| 25  | `docs(os)`               | **(eigener fokussierter Durchgang, Entscheidung 12 nötig)** Konzept-Modelle kürzen: er-durchstich (`order_collections`), zustand-bestellung (Status-Kopf), datenwörterbuch (Ziel 3000, nach Gegenposition) auf `packages/schemas` verweisen | —                       | requirements-engineer              | ~12.521 Wörter                                                    | 7A2-02/03             |
| 26  | `docs(os)`               | AP-Code-Scheiben 017-034 (13 Dateien) eindampfen: Testzahlen/Prüfrunden aufs Ergebnis                                                                                                                       | —                       | doc-updater                        | ~8.650 Wörter                                                     | R3 / 7A1-07           |
| 27  | `docs(os)`               | **(Gegenposition)** `CLAUDE.md` kürzen (1032→905): Durchstich-Spur-Abschnitt (Z.59-61) auf zwei Zeilen + Verweis auf ADR 0014 / jarvis §4b; zehn Regeln, Stufen und Arbeitsablauf-Tabelle unberührt           | —                       | doc-updater + architect            | ~127 Wörter, ≈ −231 T/Sitzung                                    | Gegenposition         |
| 28  | `docs(os)`               | **(Gegenposition)** `AP-003` kürzen (2459→700): Runden-Protokoll (Z.55-91) raus; Abschluss-Box (Z.13), 1 Absatz mit Verweisen (konzept/README, ADR 0006-0012) und Vormerkungen K3/K9 behalten                | —                       | doc-updater                        | ~1.759 Wörter                                                    | Gegenposition         |
| 29  | `docs(os)`               | **(Gegenposition)** `AP-039` kürzen (2306→1500): Entscheidungs-Narration (Z.47-73) raus; Backend-Lücken Z.65/69/71 zuvor in die Lücken-Liste Z.74 überführen (nicht streichen)                               | —                       | doc-updater                        | ~806 Wörter                                                      | Gegenposition         |
| 30  | `docs(os)`               | **(Gegenposition)** `AP-014` kürzen (1267→850): Arbeitszyklus-Verlauf (Z.57-64) raus, Ergebnis-Prüfung (Z.78) auf eine Zeile, inline-Testzahlen eindampfen; Versionen/Entscheidungen bleiben                  | —                       | doc-updater                        | ~417 Wörter                                                      | Gegenposition         |
| 31  | `docs(os)`               | **(Gegenposition)** ADR `0026` kürzen (3798→3619): Fünf-Punkte-Block (Z.143-151) raus; H2-Überschrift, Planer/Jarvis-Notiz (Z.153-156) und N1-N3 behalten; Nebenbefund Z.180 (Migration 0009) berichtigen    | —                       | doc-updater + architect            | ~179 Wörter                                                      | Gegenposition         |

Die Schritte 27–31 (Gegenposition) sind einzeln committbar und in beliebiger Reihenfolge, da jede eine Kürzung innerhalb einer Datei ist und keine datei-übergreifenden Verweise umgehängt werden müssen (`verweise_umhaengen` leer). Nur CLAUDE.md verlagert den Durchstich-Spur-Ablauf nicht, sondern verweist auf die ohnehin maßgebliche Quelle (ADR 0014, jarvis §4b); CLAUDE.md:16 trägt die Kurzregel weiter.

Risikoarmer Zuschnitt (B-Pfad): Schritte 1–23 lösen das „5-Minuten-Problem" schnell und ohne Urteilslast (keine widersprüchlichen Status mehr, Befehle auf ADR 0028, ~7.200 Wörter weniger Steuer-Doku). Die fünf Gegenpositions-Schritte 27–31 (~3.288 Wörter) sind ebenfalls urteilsarm und können einzeln nach Schritt 23 laufen — CLAUDE.md und ADR 0026 je mit `architect` gegenlesen (kanonische Seite bzw. [STACK]-ADR). Die urteilslastigen Großkürzungen 24–26 (~50.300 Wörter, teils Herkunftsbeleg) gehören in einen eigenen, fokussierten Durchgang — erst nach den Entscheidungen 11/12.

#### Braucht von Sirat

Entscheidungen vor dem jeweiligen Schritt:

1. **AP-040 / ADR 0033** — Ansage zum Stilllegen der Kassier-/Schicht-/Abschluss-Routen und zum Umwidmen der Demo (Kern, Tabellen, Migrationen bleiben). (5B-01)
2. **Q45 / Q10** — Löschweg und Löschfristen für Personendaten bauen; die konkreten Fristen hängen an der Anwaltsklärung A1–A6. (5B-02)
3. **Q52** — Fehler-Sichtbarkeit aktivieren (personenfreier Logger + Sentry EU) und den Zeitpunkt vor dem Pilot festlegen. (5A-01)
4. **Q39** — Event-Payload je Ereignistyp als diskriminierte Union — berührt ADR 0016, `architect` einschalten. (2-01)
5. **Q54 / Q49** — 19 ungeparste `*ResultSchema` bewusst als Vertragsdoku behalten oder streichen — Konvention festlegen. (2-02)
6. **F3** — PostGIS behalten (ADR-0017-Nachtrag) oder auf reines postgres-Image umstellen; das Liefergebiet läuft über PLZ-Listen. (3B-03)
7. **graphify (7B-04)** — den Skill einchecken oder die Verdrahtung in jarvis.md auf einen optionalen Ein-Zeiler zurücknehmen.
8. **jarvis.md `model: fable` (7B-07)** — bewusster Orchestrator-Alias oder auf `claude-opus-4-8` vereinheitlichen.
9. **HSTS (4-04)** — bestätigen, dass Strict-Transport-Security am Caddy-Edge gesetzt wird, oder im Code ergänzen.
10. **Q55** — ruhende Modul-Skills (voice/printing/fiscal/offline-pwa) und Agenten (voice-integrator/e2e-runner/react-reviewer) behalten (kosten je Sitzung Beschreibungs-Kontext) oder bis zum jeweiligen Modul-Bau aus der Verdrahtung nehmen; einziger weiterer Token-Hebel neben jarvis.md.
11. **FA-Konzepte** — Runde-N-Historie wirklich entfernen (die Mitschrift bleibt maßgeblich in `docs/archiv/_gespraechsnotizen-K1.md`) oder als Herkunftsbeleg im Artefakt lassen; größter Kürzen-Block (~30.000 Wörter).
12. **datenwoerterbuch.md** — für gebaute Tabellen ganz auf `packages/schemas` verweisen (beendet die Drift) statt die Feld-Ebene doppelt zu pflegen — einverstanden?
13. **WCAG** — Briefing nennt 2.1, gelebt/geprüft wird 2.2; welche ist die verbindliche Rechtsbasis für die Angleichung?
14. **testprotokoll-AP-002-bondruck.md** — bestätigen, dass es bleibt (gegen das Prüfer-Urteil) und AP-002 wieder darauf verlinkt wird.
15. **Gegenposition — fünf bestätigte Kürzungen (Schritte 27-31)** — Freigabe der Doku-Schritte `CLAUDE.md` (1032→905), `AP-003` (→700), `AP-014` (→850), `AP-039` (→1500) und ADR `0026` (→3619); je auf Ansage, CLAUDE.md und ADR 0026 mit `architect` gegenlesen (kanonische Seite bzw. [STACK]-ADR). Keine Verweise brechen.
16. **Gegenposition — graphify und ruhende Skills (schärft 7 und 10)** — graphify committen **oder** aus der jarvis.md-Verdrahtung nehmen, nicht löschen (die Gegenprüfung stuft „Löschen" als zu scharf ein, `graphify-out/` wird genutzt); `fluvo-printing` nach Q55 (behalten / als ruhend kennzeichnen / entfernen). Die vorgeschlagene Archivierung von `voice-integrator`, `fluvo-voice` und `fluvo-fiscal` hat die Gegenprüfung widerlegt (Kernprämisse Telefon-KI bzw. gebauter, getesteter Kassen-Code) — diese bleiben Behalten.

## 11 Was nicht geprüft wurde und warum

**Ausgefallene Prüfer:** keine (1 Mess-Agent + 14 Bereichs-Prüfer vollständig).

**Methodengrenzen:**

- **Keine Testläufe, keine DB-Schreibzugriffe** (Audit-Regel 2). Grün/Rot, Abdeckung und Lint-Status stammen aus `messung.md` (je ein Lauf von DB-Suite und `pnpm demo`). Nebenläufigkeit und Sperr-Reihenfolge wurden nur durch Lesen plausibilisiert.
- **Mittel/Niedrig nicht von Agenten gegengeprüft:** nur die beiden Hoch-Befunde (7A2-01, 7B-01) bekamen einen frischen Gegenprüfer. Die 67 Mittel/Niedrig-Befunde tragen den Prüfstatus „nicht gegengeprüft".
- **Graph (graphify) nur als Hinweis**, nicht als Beweis genutzt; Belege stehen an Datei:Zeile.
- **Business Brain nur gelesen** und bewusst nicht in die Ausgabe gezogen (keine vertraulichen Zahlen, kein Pilotname).

**Noch nicht gebaut, daher nicht prüfbar:** Webhooks (Retell/Stripe/Mollie/fiskaly) samt Signaturprüfung und Idempotenz; CloudPRNT-Drucker-Endpunkt; QR-Token; Caddy On-Demand-TLS; Website-Bestell-Endpunkt und sein Rate-Limit; pg-boss-Jobs; Outbox-Dispatcher/Worker; Produktions-Bootstrap mit `.listen()`; WebSockets; die Module unter `packages/modules` (nur `__fixtures__`). Diese Punkte sind als „noch nicht anwendbar" gewertet, nicht als Lücke.

**Nur stichprobenhaft klassifiziert:** ~20 kleinere AP-Dateien über Kopf/Format (nicht zeilenweise); 16 FA-Artefakte; das Datenwörterbuch (Stichprobe > 8 Tabellen, kein Feld-für-Feld-Abgleich); die 47 datierten Q-Ergänzungen in open-questions; Branch-Lücken der übrigen ~150 src-Dateien (nicht einzeln gemergt); die 210 Testdateien (gezielt gesichtet, nicht alle zeilenweise).

**Nicht ausgeführt/gerendert:** Mermaid-Diagramme nur als Quelltext; Prototyp, Cockpit und osm-streets nur statisch (keine Laufzeit); graphify-CLI, `session-end.mjs`, `log-event.mjs` nicht ausgeführt; `events.jsonl` (~98k Wörter) nur stichprobenartig; `.env` auf der Platte bewusst nicht geöffnet (nur `.env.example`); `tokens.css` ↔ Claude-Artifact „fluvo Fokus" nicht wertabgeglichen (Artifact nicht im Repo).

**Außerhalb dieses Hauptbaums:** der Worktree `feat/annahme-app` (eigener Arbeitsbaum, AP-060..062) wurde nicht geprüft.

**Einziger echter Laufzeit-Nachweis:** die Testsuite (1505 Tests) und `pnpm demo` — kein Last-, Penetrations- oder Ende-zu-Ende-Test darüber hinaus.

## Anhang

### A — Widerlegte Befunde

**Keiner.** Kein Bereichs-Befund wurde in der Gegenprüfung widerlegt. Gegengeprüft wurden nur die beiden ursprünglichen Hoch-Befunde — beide **bestätigt**, aber auf Mittel herabgestuft (keine Widerlegung, nur neue Schwere):

| ID     | ursprüngliche Schwere | Ergebnis               | Grund der Herabstufung (Gegenbeleg)                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------ | --------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7A2-01 | Hoch                  | bestätigt → **Mittel** | Faktenlage hält (FA-15 grep `0033` = 1 Treffer nur Kopf-Box, FA-20 = 0, FA-05 als vollständige Gegenprobe mit 4 Durchstreichungen). Abgefedert durch: datierte `[ENTSCHIEDEN]`-Kopf-Box oben in FA-15/16, ADR 0033 als jüngere autoritative Quelle (auch in open-questions/roadmap gespiegelt), Code-Effekt ruhend hinter AP-040, FA-20 ist Entwurf (nicht abgenommen). Reale Doku-Schuld, keine Zeitbombe.                                   |
| 7B-01  | Hoch                  | bestätigt → **Mittel** | `verify.md` führt Einzelschritte ohne `pnpm test:db`; `package.json:10` + `vitest.config.ts:6` belegen, dass `pnpm test` die DB-Tests ausschließt. Abgefedert durch: `jarvis.md:127` (maßgebliche Phase-5-Anweisung) und `git.md:8` verlangen vor jedem Commit `pnpm check` inkl. DB-Tests; historische Läufe (AP-026 „db 568/568") führten die DB-Tests mit. Undokumentierte Doku-Drift, kein tatsächliches Auslassen des Sicherheitsnetzes. |


### B — Hinweise außerhalb der Bereiche

Knapp, **alle ungeprüft**, Doppelungen zusammengefasst.

**ADR-0033-Thema (mehrfach genannt):** `signIn` ruft `beginShift` bei **jeder** Anmeldung (`sign-in.ts:198`), obwohl die Schicht laut ADR 0033 im Piloten ruht — gleiche Linie wie 5B-01, Kern/Konzept. ADR 0033 verlangt zusätzlich ein Code-AP (Routen) und einen Roadmap-Eintrag.

**Compliance/Personendaten (für compliance-guard):** `cash_settlements.comment` und `cash_settlement_confirmations.discrepancy_reason` sind Freitext in append-only Klasse-b-Tabellen ohne DB-Schranke gegen versehentlichen Personenbezug. Der Event-Typ `consent.recorded` (`order-event.ts:30`) ist deklariert, hat aber noch keinen Writer — beim Bau der Voice-Kette personenfrei halten.

**Schema-Benennung (für Bereich 2/architect):** Der Rollen-Wert `'annahme'` (deutsch) stammt aus `@fluvo/schemas` (`UserRoleSchema`) und wird im Kern mehrfach verwendet — falls englische Benennung gewünscht, Schema-Entscheidung. `orders.ts:62` wiederholt die Status-Liste als SQL-CHECK getrennt von `OrderStatusSchema` (inhärente, aber Zweitquelle). HTTP-Feldnamen gemischt camelCase/snake_case (bekannt deferred).

**Noch nicht gebaut (für spätere Scheiben):** Module `voice/privacy/fiscal/billing/printing/driver/intake/kitchen` existieren nur als `__fixtures__`; Webhooks (Retell/Stripe/Mollie/fiskaly), CloudPRNT-Drucker-Endpunkt, QR-Token, Caddy On-Demand-TLS, Website-Bestell-Endpunkt und sein Rate-Limit, pg-boss-Jobs — alles noch nicht vorhanden. `recordReprintDecision` ist implementiert+getestet, hat aber keine HTTP-Route.

**Outbox/Dispatcher (für tenant-isolation-guard):** `event_dispatch` existiert (RLS+FORCE), aber kein Dispatcher/Worker im `src`. Beim Bau: Tenant je Zeile aus verifizierter Quelle setzen, nie ungeprüft. Kundendomains → Tenant: noch kein Code; falls eigene Domains kommen, Host nur über eine Domain-Tabelle auflösen.

**Perf (für DB-Bereich):** `resolveSession` führt pro authentifiziertem Request zwei DB-Transaktionen aus. `demo.ts` auf 841 SLOC gewachsen (+320 ggü. AP-029) — allgemeine Hygiene. Alle 39 Fremdschlüssel stehen dauerhaft `NOT VALID` — als korrekt/dokumentiert bewertet (Tabellen bei Anlage leer, FK für neue Zeilen voll erzwungen).

**Tests (für Korrektheits-Bereich):** Die ungedeckten defensiven `throws` in `append-order-event.ts:88,120` und der seq-Retry sind laut Kommentar bewusst schwer erreichbar (Advisory-Lock serialisiert); `menu-rls-grants.db.test.ts:46` führt den tax_rate-CHECK-Test als migrator statt `fluvo_app`.

**Standards-Widerspruch (für 7a/7b):** WCAG 2.1 (Briefing) vs. 2.2 (gelebt in Skill/a11y-architect/Jarvis) — im Skill reconciliert, aber Briefing hinkt. tokens.css ↔ Claude-Artifact „fluvo Fokus" Wertabgleich hell/dunkel nicht geprüft (Artifact nicht im Repo). Nummernlücke `docs/decisions/` 0027/0030 (archiviert). `events.jsonl`/`journal.md` verweisen weiter auf alte Design-/ADR-Pfade (laut ADR 0031 bewusst nicht umgeschrieben).

**DSGVO später (für apps/):** Jede Prototyp-`index.html` lädt die Markenschrift von `fonts.googleapis.com` — im Produkt selbst hosten (betrifft spätere apps/, nicht die Prototyp-Bewertung).

**Operativ (Zustand, kein Befund):** lokales `main` 12 Commits hinter origin/main, HEAD 4 unveröffentlichte Commits, 7 uncommittete + 4 ungetrackte Einträge im Arbeitsbaum.

### C — Methode

- **Modell:** `claude-opus-4-8` (Opus 4.8) für alle Agenten.
- **Aufstellung:** 1 Mess-Agent und 14 Bereichs-Prüfer — Kern; Typen/Schemas; Mandantentrennung; Datenbank; API/Sicherheit; stille Fehler; Compliance; Tests; Status-Doku; Konzept-Doku; Entscheidungen/Archiv/Einstieg; Agenten-Betriebssystem; Doku ↔ Code; Werkzeuge/Repo/Prototyp. Höchstens 14 Agenten gleichzeitig.
- **Gegenprüfung:** je Blocker/Hoch ein frischer Gegenprüfer (bis zu 3 Befunde je Agent); die Lösch-/Archiv-Vorschläge wurden von frischen Agenten gegengeprüft. Mittel/Niedrig wurden nicht gegengeprüft.
- **Graph:** `graphify-out` vom 2026-10-19 (nur als Hinweis genutzt, kein Beleg); seither nur `.claude/agents/jarvis.md` und `docs/prompts/codebase-audit.md` geändert — kein Graph-Update nötig.
- **Vergleichsstand:** `5e895c5` (AP-029, 2026-10-15), per `git archive` extrahiert (nur getrackte Dateien).
- **Zählung:** 69 Befunde — Blocker 0, Hoch 0, Mittel 23, Niedrig 46. 2 gegengeprüft (beide bestätigt und von Hoch auf Mittel herabgestuft: 7A2-01, 7B-01), 0 widerlegt. Sechs der 69 sind AP-029-Rückfälle.
- **Regeln:** nur gelesen/gemessen, nichts geändert; keine Zahlen aus dem Business Brain, kein Name des Pilot-Restaurants, keine Personendaten im Bericht.

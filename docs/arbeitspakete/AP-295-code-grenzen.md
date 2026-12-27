# AP-295 · Grenzen im Code halten von selbst

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, freigegeben 2026-12-23)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954295 — Risiko: Was nur im Text steht, bricht ein Agent irgendwann unbemerkt
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** 2026-12-27

## Ziel

> Als Sirat will ich, dass die Prüfkette Regelbrüche selbst meldet, damit ich mich nicht darauf verlassen muss, dass jemand den Text gelesen hat.

Regeln, die bisher nur in Dokumenten standen, macht danach ein roter Lauf sichtbar. Am Verhalten der Software ändert sich nichts.

**Vorführung:** Jarvis baut drei Verstöße ein (Anbieter-Paket im Kern, verschluckter Fehler, neue Spalte ohne Einordnung) und zeigt, dass die Prüfung sie meldet.

## Einordnung

- **Berührt:** [FEST] Regeln 2, 8, 10 unverändert, sie werden nur geprüft · [STACK] ADR 0028 (Prüfkette) unverändert
- **Business Brain:** kein Bezug
- **Stufe:** hoch (Prüfregeln) — Sirat mergt
- **Nicht Teil dieses Pakets:** Verhalten ändern, große Umbauten, neue Abhängigkeiten, Migrationen, `apps/api/src/app.ts` und die Hintergrund-Takte

## Abnahmekriterien

- [x] Jede neue Regel hat ein Gegenbeispiel, das ohne sie durchginge
- [x] Bestehende Fundstellen behoben; jede Ausnahme trägt ihren Grund
- [x] Der Test auf den Wortlaut von Code ist durch Verhalten ersetzt
- [x] Eine neue Spalte ohne Einordnung macht einen Test rot
- [x] Prüfkette höchstens wenige Sekunden länger, gemessen
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skills `fluvo-testlauf`, `fluvo-compliance`, `fluvo-core-domain` | Bestandsaufnahme, Tests, Bau |
| 2 | Prüfer laut `tools/review-proof` | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-26
- [x] 2 · Testen zuerst
- [x] 3 · Bauen
- [x] 4 · Prüfen
- [x] 5 · Verifizieren
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-27 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

Vorführung und Mergen (Stufe hoch).

## Ergebnis

**Geprüft:** fünf Prüfer ohne Vorwissen (Code, Mandantentrennung, Sicherheit, Compliance, verschluckte Fehler). Ein Blocker, ein Fehler in den Testdaten des Einordnungs-Tests, ist behoben; die Hinweise sind eingearbeitet.

**Was jetzt von selbst rot wird**

| Regel | Wo | Gegenbeispiel in |
|---|---|---|
| Fremdpaket an einem Ort, der es nicht nennt (Liste je Paket; Kern und Module: keines; Tests: nur Werkzeuge dazu) | `.dependency-cruiser.cjs`, `EXTERNAL_PACKAGES` | `packages/modules/test/external-packages.test.ts` |
| Neuer Ordner unter `apps/` oder `packages/` ohne solche Liste | ebenda | ebenda |
| Anbieter-Ordner an der Anschlussstelle vorbei; ein Anbieter liest den anderen | ebenda | `packages/modules/test/package-borders.test.ts` |
| `packages/schemas` greift auf etwas anderes im Repo zu, auch über einen Neben-Eingang | ebenda | ebenda |
| Produktionscode lädt die Attrappen eines Moduls (`src/testing/`) | ebenda | ebenda |
| Werkzeug greift per Pfad in ein Paket | ebenda, `TOOL_PATHS_INTO_PACKAGES` | ebenda |
| `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error` ohne Grund; `!` hinter einem Wert; leerer Block ohne Grund | `eslint.config.mjs` | `tools/lint-limits/code-rules.test.mjs` |
| Verschluckte Ablehnung ohne Grund; Geld mit Kommazahl | `tools/lint-limits/code-rules.mjs` | ebenda |
| Spalte einer Restaurant-Tabelle ohne Einordnung oder mit verdächtigem Namen bzw. JSON ohne Grund; Gast-Spalte, die Auskunft oder Löschung nicht erreicht | `packages/core/test/personal-data-columns.db.test.ts` | ebenda |

Die Gegenbeispiele zu den Paket-Grenzen laufen in einem Wegwerf-Ordner mit Attrappen; kein Paket wird geladen.

**Ausnahmen, jede mit Grund an Ort und Stelle**

- Anschlussstelle der Anbieter: neben dem Eingang des Moduls die Attrappe des Telefon-Agenten für Tests und Vorführung.
- Drei Werkzeuge greifen per Pfad in Pakete, je nur auf ihr eingetragenes Ziel: Rückspiel-Probe, Prüfung des Auslieferungs-Skripts, Wegwerf-Datenbank.
- Verschluckte Ablehnung und Geld mit Kommazahl gelten nur im Code, nicht in Tests: Dort wären es rund 110 weitere Stellen, fast alle beim Aufräumen, wo Scheitern egal ist. Im Code blieben zehn: sieben mit Grund versehen, bei drei Aufräum-Schritten der Prüf-Werkzeuge steht jetzt ein Hinweis, wenn etwas stehen bleibt.
- `packages/schemas` war schon sauber, Geld mit Kommazahl kam nicht vor.
- Einordnung mit offener Frage: Anruf-Kennung des Anbieters (Q10, Q119) und Zone am Beleg (Q46).

**Beim Bau gefunden und behoben:** `pnpm depcruise` übersah jedes Fremdpaket, dessen Einstieg in einem Ordner `dist/` liegt, und prüfte nur drei Werkzeuge; jetzt alle.

**Test auf den Wortlaut:** Der Fall las den Quelltext der Zuordnung. Jede Änderung mit Wirkung sah schon der Fall darüber; ersetzt durch die Antwort selbst (409 mit neuer Summe).

**Für AP-296:** In `apps/api/src/app.ts` und den Hintergrund-Takten meldet keine neue Regel etwas.

**Was weiter niemand bemerkt:** Umwege der eigenen ESLint-Regeln über Variablen; `catch { return undefined; }` und Zuhörer wie `.on("error", () => {})`; ein Anbieter, der ohne Paket direkt über das Netz angesprochen wird; ein Paket über `createRequire(…)`; Personendaten in den JSON-Spalten der Karten-Schnappschüsse (für Ereignisse wacht `order-events-personal-data-gate.db.test.ts`).

**Offene Reste**

- `.claude/skills/fluvo-compliance/SKILL.md` beschreibt noch einen Test „gegen die Liste in `privacy`“; gemeint ist der neue Test. `.claude/rules/typescript.md` lässt `@ts-ignore` mit Begründung noch zu, ESLint nicht mehr. Beides gehört in das Paket, das `.claude/` gerade kürzt.

**Zeit:** rund 5 Sekunden mehr. Paket-Grenzen 22,9 statt 19,7 Sekunden (jetzt alle Werkzeuge), die ESLint-Regeln zusammen 0,2 Sekunden, dazu die neuen Tests. `pnpm check:throwaway` am 2026-12-26: grün in 982 Sekunden.

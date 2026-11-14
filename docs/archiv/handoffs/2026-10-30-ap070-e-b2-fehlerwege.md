# Übergabe 2026-10-30 · AP-070 Teil E-b2 Fehlerwege und Ansagen

> **Nachtrag 2026-11-01 (Jarvis):** Diese Notiz ist überholt. #43 ist gemergt. #44 wurde versehentlich in den Zweig von #43 gemergt und erreichte `main` nie; Paket 3 wurde am 2026-10-31 neu gebaut und als [PR #45](https://github.com/sirat111/Fluvo/pull/45) gemergt (Vorführung Sirat 2026-11-01). Der Doku-Zweig `docs/ap-070-e-b2-doku` ist damit hinfällig; seine Inhalte stehen in neuerer Form in `main`. Gültig bleiben die Abschnitte „Entscheidungen“ und „Retrospektive“.

## Erledigt

**Geprüft.** Jedes Paket lief so: Tests zuerst rot, dann grün. Prüfer ohne Vorwissen haben geprüft, bis kein Blocker und kein Muss mehr offen war. `pnpm check` lief in Jarvis' eigenem Lauf grün, die Browser-Tests 160/160 (`FLUVO_E2E_PORT=4179`), Audit unverändert (1 hoch → AP-048).

- **E-b1 Kein Netz → Papier:** Sirat hat den Gerätetest bestätigt, gemergt mit [PR #41](https://github.com/sirat111/Fluvo/pull/41). ADR 0045 Punkte 5–8 hat Sirat bestätigt.
- **E-b2 Paket 1 (S1–S4), Anmeldung bei Störung:** gemergt mit [PR #42](https://github.com/sirat111/Fluvo/pull/42).
  - Anmeldeseite, Start, „Anmeldung läuft“ und Einrichten zeigen den Störungshinweis.
  - Anmelden ist im Ausfall gesperrt und nennt den Grund.
  - Die App lädt selbst neu, aber nur beim Übergang offline/gestört → online.
- **E-b2 Paket 2 (S5), Ansagen auf `/neu` nur bei Änderung:** [PR #43](https://github.com/sirat111/Fluvo/pull/43) offen, CI grün.
  - Während `checking` schweigen Summe und Liefer-Statussatz.
  - Eine Sperre, die beim Öffnen schon bestand, wird nicht vorgelesen.
  - „… öffnen“ setzt den Fokus auf den Titel der Sperre.
  - Wackel-Tests unter Volllast behoben (`asyncUtilTimeout` 3 s).
- **E-b2 Paket 3 (S6–S7), Übersicht und Heute:** [PR #44](https://github.com/sirat111/Fluvo/pull/44) offen, CI grün, aufgesetzt auf #43.
  - Die Übersicht behält ihre Liste, wenn Neuladen scheitert. Dafür gibt es den gemeinsamen Baustein `StaleListNote` („<Fehlerart> — Stand von HH:MM“).
  - „Heute“ zeigt im Ausfall einen Papier-Hinweis.
  - Im Ausfall steht je Seite genau eine Meldung.
- **S9 Doku:** ADR 0045 „Folgen“, Skill `fluvo-offline-pwa` (Muster der Fehlerwege), Roadmap, AP-070 (Prototyp-Abweichungen) und `docs/code-uebersicht.md`. Liegt auf dem Zweig `docs/ap-070-e-b2-doku` (auf Paket 3), **nicht committet**.

**Ungeprüft:**
- Die Vorführung von E-b2 am Gerät mit Sirat. Der Server lief (`serve-geraet`, `https://192.168.178.54:8443`, frischer Seed), die Checkliste steht im Chat dieser Sitzung. Bestätigt hat Sirat sie nicht.
- Von Hand: Vorleser (NVDA/VoiceOver) bei Sperre, Störung und „Stand von“; 200 % Zoom; echter Kontrastmodus. Kommt im Gerätedurchgang E-e.
- `docs/code-uebersicht.md`: der Nachzug durch `code-erklaerer` wurde nicht gegengelesen.

## Entscheidungen

- **Sirat:**
  - ADR [0045](../../decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md) Punkte 5–8 bestätigt, damit ist der ADR angenommen.
  - Das Datum „29.10.“ als Markteintritt ist gestrichen. Der Termin ist offen; der Auftrag an den Vault steht unten.
  - Plan E-b2 freigegeben: F1–F3 wie empfohlen, S6 und S7 gehören zu E-b2.
- **Jarvis (nach Prüfbefunden, Einzelheiten in [AP-070](../../arbeitspakete/AP-070-handannahme-oberflaeche.md)):**
  - Der eigene Satz „Neu laden gescheitert — …“ ist verworfen. Es gilt der Wortlaut, den „Heute“ schon hatte.
  - Die Vorgabe „Fehlschlag im Ausfall vergessen“ ist zurückgenommen. Die Liste ist nach der Rückkehr noch alt, also bleibt „Stand von“ stehen, bis ein Neuladen gelingt.
  - Sieben ältere Tests in Paket 2 und zwei in Paket 1 wurden umgestellt, weil sich die Anforderung geändert hat. Die Begründung steht jeweils im Commit.
- **Kein neuer ADR nötig.** Die Ablauf-Regeln stehen im Skill, die Abweichungen nach ADR 0044 im AP.

## Geänderte Dateien (die wichtigsten)

- **Tablet, neu:** `apps/web-staff/src/connectivity/outage-notice.ts`, `use-outage-announcement.ts`, `OutageNote.tsx`.
- **Tablet, geändert:**
  - `App.tsx`, `Shell.tsx`;
  - `new-order/NewOrderPage.tsx`;
  - `orders/OrdersView.tsx`, `orders/OverviewNotes.tsx`;
  - `today/TodayView.tsx`, `today/day-view.ts`;
  - `styles.css`, `test/setup.ts`.
- **Tests:**
  - `App.anmelden-outage.test.tsx`;
  - `new-order/NewOrderPage.offline.test.tsx`;
  - `orders/OrdersView.reload-failure.test.tsx` und `today/TodayView.outage.test.tsx` (beide neu);
  - `e2e/offline.spec.ts`.
- **Doku:**
  - ADR 0045;
  - `.claude/skills/fluvo-offline-pwa/SKILL.md`;
  - `docs/roadmap.md`;
  - AP-070;
  - `docs/code-uebersicht.md`.

## Offen / blockiert

- **Merge durch Sirat:**
  - zuerst #43, dann #44;
  - nach #43 den Zweig `feat/ap-070-e-b2-ansagen` löschen, dann stellt GitHub #44 auf `main` um.
- **Vorführung E-b2:** wartet auf Sirat am Gerät. Danach AP-070 E-b2 auf geprüft setzen und den Doku-Zweig committen. Das braucht Sirats Ansage.
- **Alte Zweige** `feat/ap-070-e-b1-offline` und `feat/ap-070-e-b2-fehlerwege`, beide gemergt: Das Löschen wurde von der Git-Sicherheitsregel blockiert. Sirat löscht sie selbst oder erlaubt es.
- **Vault-Auftrag an Sirat** (Jarvis schreibt nicht in den Business Brain):
  - „Markteintritt 29.10.“ streichen und auf „Termin offen“ setzen;
  - Q27 entsprechend umformulieren.
- **AP-048** (Sicherheits-Updates zod, fast-uri, fastify) wartet auf Sirats Ansage.
- **Folgepunkte aus E-b2** (vorbestehend, im AP notiert):
  - „Heute“ sagt ein gescheitertes Neuladen bei der Rückkehr in den Tab nicht an;
  - „Neu laden“ ist auf Übersicht und Heute unterschiedlich gebaut.

## Nächster Schritt

1. Vorführung E-b2 mit Sirat:
   - Docker läuft? (`docker ps`, Container `fluvo-db-1`)
   - `pnpm --filter @fluvo/web-staff build`, dann `pnpm seed`. Der Seed gibt die PINs und das Geräte-Token aus und setzt die DB zurück.
   - `preview_start serve-geraet`.
   - Checkliste:
     - Abmelden + Flugmodus → Anmeldeseite „Keine Verbindung.“, Anmelden gesperrt; Flugmodus aus → lädt einmal neu.
     - Übersicht offline: eine Meldung, Liste bleibt; danach „Stand von …“ bis „Neu laden“.
     - Heute offline: Papier-Hinweis.
     - `/neu` offline: keine Summe, Anlegen gesperrt.
     - Optional DB stoppen (`docker stop fluvo-db-1`) für „Server gestört“, danach `docker start fluvo-db-1`.
2. Nach Sirats Ja:
   - AP-070 E-b2 im AP abhaken.
   - Doku-Zweig `docs/ap-070-e-b2-doku` auf `main` bringen, sobald #43/#44 gemergt sind (dann rebasen oder neu von `main` abzweigen). Committen erst auf Ansage.
3. Danach Teil E weiter nach Plan in AP-070:
   - **E-e0** iPad-Vorprüfung (Doppeltipp, VoiceOver auf „Trotzdem anlegen“);
   - **E-c1** Tipp-Schutz;
   - **E-c2** Zurück-Geste, Pfeiltasten, Fokus ins Suchfeld;
   - **E-d1–d3** Höhe, Tastatur, Zettel-Leiste, Zoom und forced-colors;
   - **E-e** Gerätedurchgang.

## Retrospektive

- **Gut:** Die Prüfer ohne Vorwissen haben echte Lücken gefunden, die die Tests nicht abdeckten: den Liefer-Statussatz während der Prüfung, den fehlenden Sperrgrund beim Fokus, doppelte Meldungen im Ausfall und das „Vergessen“ des alten Stands. Auch Jarvis' eigene Vorgaben wurden korrigiert.
- **Gebremst:**
  - Jarvis hat Vorgaben (Text, Vergessen) formuliert, ohne vorher das Gegenstück auf der Schwesterseite („Heute“) anzusehen. Das kostete zwei zusätzliche Prüfrunden.
  - Wackel-Tests unter Volllast tauchten mehrfach auf.
- **Ändern wir:** Bevor eine Vorgabe für eine Oberfläche entsteht, sieht Jarvis nach, wie Schwesterseiten denselben Fall schon lösen, und übernimmt deren Baustein und Wortlaut. Das ist eine Arbeitsgewohnheit, kein ADR nötig.
- **WIP:** AP-070 `in Arbeit` (Bau-Platz); AP-060 und AP-015 sind Epics. Das Limit ist eingehalten. Konzept-Zeitbox: kein Konzeptstück in dieser Sitzung.

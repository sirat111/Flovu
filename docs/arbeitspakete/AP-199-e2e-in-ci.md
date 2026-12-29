# AP-199 · Ende-zu-Ende-Tests laufen automatisch und scheitern schnell

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-02 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Auftrag Sirat (Befunde I3-01 und I3-03 aus dem Qualitätsaudit AP-198)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-02
- **Phase:** Vorführen und Sichern
- **Rang:** 2.9547 — Risiko: die Browser-Tests samt Barrierefreiheits-Prüfung laufen seit 2026-11-06 nirgends mehr vollständig; ein Fehler in der Annahme fiele erst im Restaurant auf (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-02 · **Fertig am:** 2026-12-28

## Ziel

> Als Gründer will ich, dass die Ende-zu-Ende-Tests samt axe von selbst laufen und bei falscher Umgebung sofort verständlich abbrechen, damit ein Fehler in der Annahme-App auffällt, bevor er das Restaurant erreicht.

Heute führt kein Ablauf unter `.github/workflows/` die Tests unter `e2e/` aus. Fehlt lokal der passende Test-Browser, meldet der Lauf nach rund 15 Minuten jeden Fall einzeln rot, statt sofort zu sagen, was fehlt.

**Vorführung:** Sirat sieht in GitHub unter „Actions“ einen grünen Lauf „E2E“ mit der Zahl der bestandenen Fälle. Lokal sieht er, wie `pnpm test:e2e` ohne Browser nach Sekunden mit einer Meldung samt Nachlade-Befehl endet.

## Einordnung

- **Berührt:** [STACK] Playwright und axe als Testwerkzeuge (`.claude/rules/testing.md`), ADR 0028 (eine Prüfkette — bleibt unverändert, die Ende-zu-Ende-Tests laufen weiter getrennt), ADR 0035 D8 (Playwright gegen den echten Server). Keine [FEST]-Entscheidung, keine offene Frage.
- **Business Brain:** kein Bezug.
- **Nicht Teil dieses Pakets:** rote Tests reparieren (jeder rote Fall wird benannt, nicht angepasst); die Ende-zu-Ende-Tests in `pnpm check` aufnehmen; das Druck-Modul, die Seite „Heute“, die Betriebs-Doku, die Roadmap.

## Abnahmekriterien

- [x] Ein eigener Ablauf unter `.github/workflows/` führt die Ende-zu-Ende-Tests mit passendem Browser gegen eine echte Datenbank aus und ist grün. — Wochenlauf auf `main` am 2026-12-27: 759 Fälle, alle grün
- [x] Fehlt der Browser, brechen `pnpm test:e2e` und `pnpm test:e2e:throwaway` in unter einer Minute mit einer Meldung ab, die den Nachlade-Befehl nennt. — Abbruch nach 3,7 Sekunden
- [x] Eine neue Playwright-Fassung kann nicht mehr ohne Ende-zu-Ende-Lauf auf `main` kommen; `docs/entwicklung.md` beschreibt das Nachladen und nennt die heutige Zahl der Fälle. — `pnpm-lock.yaml` und jede `package.json` lösen den Lauf aus; das Nachladen steht in der Doku, die Zahl der Fälle dort nicht mehr (sie ändert sich laufend, jeder Lauf nennt sie)
- [x] Ein voller Lauf lokal ist grün, oder jeder rote Fall ist einzeln benannt. — rote Fälle vom 2026-12-02 unten einzeln benannt
- [x] `pnpm check:throwaway` ist grün. — 13 389 Unit-, 5 100 DB-Tests
- [x] `code-reviewer` hat ohne Vorwissen geprüft, keine offenen Blocker. — dazu `security-reviewer`

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Plan, weil das Paket klein ist und nur Werkzeug und CI berührt |
| 2 | `tdd-guide` | Test für die Browser-Prüfung zuerst |
| 3 | `e2e-runner` | voller Lauf, rote Fälle benennen |
| 4 | `code-reviewer` | unabhängige Prüfung von Diff und Ablauf-Datei |
| 5 | `security-reviewer` | Rechte und Auslöser des neuen CI-Ablaufs |

## Schritte

1. Browser-Prüfung als kleines Werkzeug unter `tools/e2e/` mit Test; `test:e2e` ruft sie vor Playwright auf.
2. CI-Ablauf `e2e.yml`.
3. Abschnitt in `docs/entwicklung.md`.
4. Voller Lauf lokal, `pnpm check:throwaway`, Prüfung, Vorführung.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-02 (über die steuernde Sitzung; Takt danach auf wöchentlich geändert, Sirat 2026-12-02)
- [x] 2 · Testen zuerst — `browser-check.test.mjs` (5 Fälle) und Port-Fall im Wegwerf-Werkzeug waren rot
- [x] 3 · Bauen — Tests grün (119 in `tools/e2e` und `tools/throwaway-db`); Probe 0,4 s mit Browser, ohne Browser Abbruch nach 3,7 s im Wegwerf-Lauf
- [x] 4 · Prüfen — `code-reviewer` und `security-reviewer` ohne Vorwissen, Blocker: keine; Befunde eingebaut (eigener Einstieg, Pfade aus Meldungen, Schließen-Fehler, Auslöse-Pfade, Gegenproben)
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (13 389 Unit-, 5 100 DB-Tests). Der erste Lauf war rot: Der neue Einstieg fehlte im Wächter gegen alte Einstellungsnamen und ist jetzt eingetragen. Keine neue Abhängigkeit, Sicherheit über `security-reviewer`.
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg ist der Wochenlauf vom 2026-12-27

## Braucht von Sirat

- Nichts mehr.

## Ergebnis

**Stand 2026-12-28:** Der Ablauf ist grün, zuletzt im Wochenlauf auf `main` am 2026-12-27 mit 759 von 759 Fällen. Ein grünes Häkchen an einem Pull Request heißt nicht immer, dass der Browser-Lauf lief: Berührt er nichts davon, wird der Lauf übersprungen.

Verlauf ab 2026-12-02:

- **Gebaut:** `.github/workflows/e2e.yml`, Browser-Probe `tools/e2e/browser-check.mjs` mit Einstieg `browser-check-cli.mjs` vor `playwright test`. Das Wegwerf-Werkzeug reicht `FLOVU_E2E_PORT` durch. Der Abschnitt in `docs/entwicklung.md` nennt 654 Fälle und erklärt das Nachladen.
- **Voller Lauf** am 2026-12-02 über `pnpm test:e2e:throwaway`: 654 Fälle, 617 grün, 5 rot, 32 nicht gelaufen, 23,5 Minuten. Die steuernde Sitzung kam auf dem Hauptzweig auf dasselbe Ergebnis. Die roten Fälle sind einzeln und als ganze Datei nachgefahren und nicht angepasst:
  - **Echt rot, auch allein:**
    - `e2e/heute-uebersicht-auf-einen-blick.spec.ts:200`: Bei 360 px passt der Hinweis im Suchfeld nicht ganz hinein.
    - `e2e/heute.spec.ts:998`: Der Fokus kreist nicht mehr im Blatt mit zwei Knöpfen. Vermutlich kommt das von den Druckknöpfen vom 2026-11-27; das ist ungeprüft.
  - **Rot nur nach den vorherigen Fällen derselben Datei, allein zweimal grün:** Das ist keine Last, sondern eine Abhängigkeit unter den Fällen.
    - `e2e/bestellung-aendern.spec.ts:505`: Logo bei 360 px, Rückfrage nach „Verwerfen“.
    - `e2e/zoom-kontrast.spec.ts:896`: Kontrastmodus dunkel, axe; endet nach 30 s.
    - `e2e/bestellung-tablet-bedienung.spec.ts:687`: light, „Name leer.“ am Feld.
  - **32 nicht gelaufen:** Die beiden Heute-Dateien laufen im Reihen-Modus (`mode: 'serial'`). Nach dem ersten roten Fall überspringt Playwright den Rest der Datei.
- **Erster CI-Lauf (2026-12-02) hing** nach dem letzten Fall bis zur Job-Grenze von 120 Minuten. **Ursache, belegt:** pnpm 12 startet jedes Skript in einer eigenen Prozessgruppe; Playwright beendet den Server unter Linux nur über seine eigene Gruppe und wartet dann, bis dessen Ausgabe schließt. Der über `pnpm serve:e2e:env` gestartete Server lief weiter. Belege: Nachbau in Docker (alter Start hängt, neuer endet), Prozessliste im CI-Probelauf (Server ohne Elternprozess in eigener Gruppe), CI-Probelauf mit neuem Start endet nach 51 s mit Zusammenfassung. Unter Windows räumt Playwright den ganzen Baum ab, darum lokal kein Hänger.
- **Behebung 2026-12-04:** Der Server startet direkt aus der Shell von Playwright (`playwright.config.ts`), Testdaten und Build weiter über pnpm. Netz: `globalTimeout` 40 Minuten in der CI, Job-Grenze 50 Minuten. Die drei Probe-Commits sind zurückgenommen.
- **Nur in der CI rot**, eingeordnet 2026-12-04, nicht angepasst:
  - `e2e/hoehe-tablet.spec.ts:479`: allein in der CI viermal grün, rot nur im vollen Lauf; Abhängigkeit von früheren Fällen oder wackelig, nicht Linux-bedingt.
  - `e2e/zurueck-blaetter.spec.ts:226`: allein in der CI viermal grün; als letzter Fall seiner Datei einmal grün, einmal rot (Fokus nicht auf „Eingabe verwerfen“); wackelig.
- **Abnahme-Lauf in der CI 2026-12-04** (nach der Behebung, mit dem Hauptzweig): endet von selbst mit Zusammenfassung, Tests 23,3 Minuten, Job 25 Minuten; 598 grün, 8 rot, 48 nicht gelaufen. Die roten Fälle wechseln von Lauf zu Lauf: Diesmal sind `hoehe-tablet.spec.ts:479`, `zurueck-blaetter.spec.ts:226` und `bestellung-aendern.spec.ts:505` grün, neu rot sind `bestellung-aendern.spec.ts:450` und `:623`, `gesamtpreis.spec.ts:890`, `heute.spec.ts:983` und `neue-bestellung.spec.ts:438`. Nicht einzeln nachgefahren; das gehört ins Folge-Paket.
- **Folge-Paket:** die zwei echten Fehler in „Heute“ beheben und die abhängigen oder wackeligen Fälle voneinander lösen. Der Bereich liegt außerhalb dieses Pakets. Der Ablauf war deshalb zunächst rot; heute sind alle Fälle grün.

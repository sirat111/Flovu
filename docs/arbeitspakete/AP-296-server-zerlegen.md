# AP-296 · Größte Server-Datei zerlegen, ein gemeinsamer Takt

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, freigegeben 2026-12-23)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Sichern
- **Rang:** 2.954296 — Risiko: In der größten Server-Datei und in fünf abgeschriebenen Takten geht eine Korrektur leicht vergessen
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** 2026-12-27

## Ziel

> Als Sirat will ich, dass der Server aus überschaubaren Dateien besteht und jeder Hintergrund-Takt denselben Baustein nutzt, damit eine Korrektur einmal gemacht wird und überall gilt.

Nach außen ändert sich nichts: dieselben Routen, Antworten, Fehlerkennungen, Protokollzeilen, Zeiten und Reihenfolgen.

**Vorführung:** Jarvis zeigt die Routenliste vor und nach dem Umbau (gleich) und wie die Prüfkette eine zu lange Datei ablehnt.

## Einordnung

- **Berührt:** [FEST] modularer Monolith, ein Deployment, ein Eingang, Mandantentrennung — alle unverändert · [STACK] ADR 0028 (Prüfkette): eine Regel mehr in `pnpm lint`
- **Business Brain:** kein Bezug
- **Stufe:** hoch (Anmeldung und Rechte, Prüfregeln) — Sirat mergt
- **Nicht Teil dieses Pakets:** andere große Dateien zerlegen, Verhalten der Routen, Migrationen, Oberflächen, neue Abhängigkeiten

## Abnahmekriterien

- [x] Die Routenliste (Methode, Pfad, Anmeldung, Drossel, Größenlimit) ist vor und nach dem Umbau gleich, gelesen aus dem laufenden Aufbau
- [x] Die Reihenfolge der Hooks und Plugins ist vor und nach dem Umbau gleich
- [x] `app.ts` baut nur noch zusammen; keine neue Datei über 600 Zeilen
- [x] Alle Takte nutzen denselben Baustein, oder der Grund steht dabei; eine Testreihe läuft über alle
- [x] Beim Beenden endet auch der Verteiler sauber, wenn Frist und Protokoll zugleich versagen
- [x] Die Größengrenze ist getestet und läuft in der Prüfkette
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skills `fluvo-multi-tenant`, `fluvo-core-domain`, `fluvo-testlauf` | Tests, Umbau |
| 2 | `tenant-isolation-guard`, `security-reviewer`, `silent-failure-hunter` und die übrigen nach `tools/review-proof` | Prüfung ohne Vorwissen |

## Schritte

1. Routenliste und Reihenfolge am alten Aufbau festhalten.
2. `app.ts` nach Fachgebiet zerlegen, nur verschieben.
3. Testreihe über alle Takte (rot beim Verteiler), dann der gemeinsame Baustein.
4. Größengrenze in der vorhandenen Größenbremse.

## Dateien über der Größengrenze

Neue Quelldateien höchstens 1.000 Zeilen, alle Zeilen gezählt. Diese liegen heute darüber und dürfen nur schrumpfen (`tools/lint-limits/frozen-limits.mjs`):

| Datei | Zeilen |
|---|---|
| `packages/schemas/src/index.ts` | 2326 |
| `apps/web-staff/src/new-order/order-draft.ts` | 2029 |
| `apps/web-staff/src/amend/AmendPage.tsx` | 1706 |
| `apps/web-staff/src/App.tsx` | 1690 |
| `tools/server-check/server-check.mjs` | 1618 |
| `apps/web-staff/src/owner/OwnerHours.tsx` | 1418 |
| `apps/web-staff/src/owner/ChoicesSection.tsx` | 1403 |
| `apps/web-staff/src/owner/OwnerZones.tsx` | 1255 |
| `packages/schemas/src/order-checks.ts` | 1236 |
| `apps/web-staff/src/Shell.tsx` | 1165 |
| `tools/migration-safety/migration-safety.mjs` | 1124 |
| `apps/web-staff/src/new-order/NewOrderPage.tsx` | 1116 |
| `tools/server-check/stack.mjs` | 1086 |
| `apps/web-staff/src/owner/CategoriesSheet.tsx` | 1061 |
| `packages/core/src/owner-log.ts` | 1049 |
| `apps/web-staff/src/owner/ItemSheet.tsx` | 1028 |

Nicht erfasst, wie bei der bestehenden Größenbremse: Tests, Vorführung (`apps/api/demo`, dort zwei Dateien darüber) und Seed; außerdem CSS (`apps/web-staff/src/styles.css`, 3273), weil die Prüfkette dafür kein Lint hat.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23 (ganzes Programm) und 2026-12-26 (dieses Paket)
- [x] 2 · Testen zuerst — Routenliste und Reihenfolge am alten Aufbau grün; Testreihe der Takte rot beim Verteiler
- [x] 3 · Bauen
- [x] 4 · Prüfen — sieben Prüfer ohne Vorwissen, keine Blocker
- [x] 5 · Verifizieren — `pnpm check:throwaway` und `pnpm audit --prod` grün; `pnpm test:coverage` nicht gelaufen (eine volle Kette je Paket)
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-27 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

Vorführung und Merge (Stufe „hoch“).

## Ergebnis

**Vorher und nachher:** `app.ts` 1.908 → 365 Zeilen. Der Rest liegt nach Fachgebiet in `throttle-defaults.ts`, `background-loops.ts`, `api-routes.ts`, `server-options.ts`, `error-report/register.ts`, `staff-access/wiring.ts` und `operator/static-apps.ts`, die größte davon 559 Zeilen. Die Routenliste (136 Zeilen) und die Reihenfolge liefen auch gegen den alten Aufbau grün.

**Takte:** Alle sieben nutzen `pass-loop.ts`. Zwei beenden sich bewusst anders, der Grund steht dort: Der Aufräum-Takt des Betreiber-Zugriffs hat keine eigene Frist, weil das Herunterfahren sie für Takt und Enden gemeinsam setzt; der Wächter des Telefon-Anbieters wartet auf nichts, weil seine Probe nur liest. Keine Takte in diesem Sinn und deshalb unverändert: die Herzschläge je Live-Leitung (`live-lines.ts`, nur der gemeinsame Zeitgeber) und das Sammeln der Meldungen (`error-report/register.ts`).

**Was sich im Störfall ändert:** Beim Beenden endet jeder Takt mit Frist sauber, auch wenn das Protokoll nichts mehr annimmt oder ein Durchlauf doch wirft. Der Fehler des Durchlaufs erreicht weiter den Meldeweg des Prozesses.

**Aufgefallen, nicht geändert:**

- Hängen mehrere Takte zugleich, dauern ihre Fristen nacheinander länger als die 10 Sekunden, die der Server zum Beenden hat; dann endet er mit Fehler, und gesammelte Meldungen können verloren gehen.
- `server-options.ts`, `api-routes.ts` und `background-loops.ts` stehen nicht in der Liste der Stufe „hoch“, ebenso wenig wie bisher `app.ts`. Neu darin: `throttle*.ts` und `pass-loop.ts`.
- Die Zielarchitektur (Z12) nennt 400 Zeilen für neue Dateien, die Prüfkette lässt 1.000 zu.
- `PUT /api/ai-intake` drosselt das Ausschalten erst nach gültigem Inhalt; `/api` steht ein zweites Mal in `operator/host-split.ts`.
- Vier Kommentare in Datenbank-Tests stillgelegter Kassen-Wege nennen für das Wieder-Anmelden noch `app.ts` (heute `api-routes.ts`); bestehende Tests blieben unberührt.
- Viele eingefrorene Funktions-Grenzen liegen über dem heutigen Wert und ließen sich mit `measure.mjs` senken; wegen paralleler Arbeit hier gelassen. Aus demselben Grund kann eine eingefrorene Dateilänge rot werden, wenn ein gleichzeitiger Zweig die Datei wachsen ließ.

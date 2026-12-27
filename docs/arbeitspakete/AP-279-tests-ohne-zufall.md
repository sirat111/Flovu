# AP-279 · Tests ohne Zufall

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, freigegeben 2026-12-23)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (ganzes Verbesserungsprogramm)
- **Phase:** Sichern
- **Rang:** 2.954197 — Risiko: Rote Prüfungen ohne Fehler kosten je rund 20 Minuten und gewöhnen daran, Rot zu übergehen
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-27

## Ziel

> Als Sirat will ich, dass ein roter Test immer „etwas ist kaputt“ heißt, damit ich Rot glauben kann und niemand auf Verdacht wiederholt.

Tests hängen nicht mehr an der Auslastung des Rechners, der seltene Absturz des Testprozesses unter Windows ist erklärt, und die Abdeckungs-Schwelle prüft jede Woche ein Lauf von selbst.

**Vorführung:** Jarvis zeigt die Liste der Wackeltests aus den echten GitHub-Läufen (`pnpm flaky`) und den Wochenlauf in GitHub.

## Einordnung

- **Berührt:** [STACK] ADR 0028 (Prüfkette) unverändert: Der Wochenlauf kommt dazu, `pnpm check` bleibt gleich
- **Business Brain:** kein Bezug
- **Stufe:** hoch (Prüfregeln, Abläufe) — Sirat mergt
- **Nicht Teil dieses Pakets:** `.claude/hooks/` (Ausnahme: die Uhr in den Tests des Start-Hooks und eine Stelle in `main-folder.mjs`, siehe Ergebnis), `apps/web-operator/`, `apps/web-staff/src/`, automatische Wiederholung roter Tests, neue Abhängigkeiten

## Abnahmekriterien

- [x] Ursache des Absturzes mit Code 3221226505 behoben oder ehrlich eingegrenzt
- [x] Kein Test beendet einen Kindprozess nach einer eigenen Frist; eine Prüfung verhindert neue Fälle. Ausnahme: `.claude/hooks/test/throwaway-repo.mjs` prüft die Frist, nach der Claude Code einen Hook abbricht
- [x] Zwei volle Prüfketten in Folge grün: am 2026-12-25 auf demselben Stand, je 23.301 und 8.601 Tests, 15 und 16 Minuten
- [x] Das Wackler-Werkzeug nennt an echten Läufen Tests beim Namen, die auf demselben Commit erst rot und dann grün waren
- [x] Abdeckungs-Schwelle läuft wöchentlich und von Hand; der geplante Wochenlauf auf `main` war am 2026-12-27 grün
- [x] WebKit-Lauf für eine kleine Auswahl: läuft im selben Wochenlauf, am 2026-12-27 auf `main` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skill `fluvo-testlauf` | Ursachensuche, Tests, Bau |
| 2 | `code-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen: Ein Werkzeug, das nichts findet, darf nicht wie „alles gut“ aussehen |

## Schritte

1. Absturz unter Windows: Protokolle auswerten, nachstellen, Ursache belegen.
2. Zeitgrenzen: Bestandsaufnahme mit gemessenen Dauern, dann auf das Ereignis warten statt auf Zeit, dann Lint-Regel.
3. `tools/flaky-tests/`: rote Erstversuche aus den GitHub-Läufen.
4. Wochenlauf in `.github/workflows/`: Abdeckung, WebKit.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23 (ganzes Programm)
- [x] 2 · Testen zuerst — neue Werkzeuge, Lint-Regel und Ablauf: Tests waren rot. Umgebaute Tests: mit eingebautem Fehler rot (Sperrfrist 3 s, Live-Leitung ohne Abbau, Läufer ohne Sperre)
- [x] 3 · Bauen — gezielte Tests grün
- [x] 4 · Prüfen — `code-reviewer` und `silent-failure-hunter` ohne Vorwissen; behoben unter anderem: Das Wackler-Werkzeug übersah Dateien, die als Ganzes scheitern, und der Vergleich der Sperrfrist hätte einen Rückfall auf 3 s nicht gemeldet; `security-reviewer`: keine Blocker, das Wackler-Werkzeug lässt fremde Läufe und Steuerzeichen jetzt weg
- [x] 5 · Verifizieren — `pnpm check` grün auf dem eingecheckten Stand, Abdeckung über allen Schwellen, `security-reviewer` ohne Blocker, keine bekannten Lücken in Produktionspaketen
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-27 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- **Node auf seinem Rechner aktualisieren** (behebt den Absturz, Anleitung in `docs/entwicklung.md` „Rot, obwohl nichts kaputt ist“). Bis dahin bleibt ein seltener roter Lauf möglich.

## Ergebnis

**1 · Absturz unter Windows: Ursache belegt.** Node 24.0 bis 24.15 öffnet unter Windows Verbindungen zum eigenen Rechner mit einem Speicherfehler in libuv 1.51; behoben in Node 24.16 (nodejs/node#62561). Alle vier bekannten Abstürze trafen Tests, die solche Verbindungen öffnen. Nachgestellt mit Node 24.14.1: ein kleines Programm stürzte in 18 von 120 Läufen ab, ein echter Test in 1 von 600 unter Volllast. Am Code ist nichts zu ändern; nach einem roten Testlauf auf einem betroffenen Rechner nennt die Prüfkette jetzt Ursache und Abhilfe.

**2 · Zeitgrenzen: Bestandsaufnahme.**

| Muster | Fundstellen | Jetzt |
|---|---|---|
| Kindprozess mit eigener Frist | `tools/deploy-check` (vier Test-Aufbauten), `tools/numbers/cli.test.mjs`, `destructive-scripts-pilot-guard`, `error-report-probe` (Kind 60 s, Test 20 s), `drizzle-generate` | endet mit dem Test |
| Frist von 20 ms gegen eine Datenbank-Abfrage | `voice-retell-escalation` (rot am 2026-12-14) | Frist läuft im Test an der Stelle ab, um die es geht |
| Stoppuhr als Beleg für eine Sperrfrist | `voice-retell-call-ended-busy`, `-outcome`, `migrate-database` | Reihenfolge gegen eine zweite Sitzung bzw. Fehlerart |
| Stoppuhr für Rechenaufwand | `logger-never-throws`, `combo-assign`, `tenant-contact`, `tenant-transfer-phone` | Rechenzeit |
| Stoppuhr für „endet sofort“ | `live-stream-routes`, `register-age`, `s3-read-client`; `quick-check/runner` | ohne die Frist liefe der Test in seine Grenze; der Läufer zählt die Starts |
| Drei Wartezeiten über der Test-Grenze | `apps/backup/test/pipeline.test.ts` | eine gemeinsame |
| Frist des Prüflings läuft im Test nach echter Uhr | Tests des Start-Hooks (Abruf höchstens 3 s; rot in einer vollen Kette am 2026-12-25) | die Uhr des Hooks geht im Test fünfmal langsamer; echt bleibt sie nur, wo seine Fristen selbst geprüft werden |
| Warnung und Ergebnis eines Skripts über zwei Leitungen, der Test erwartet eine Reihenfolge | `tools/deploy-check` (`deploy-switch`, rot in der CI am 2026-12-25) | eine gemeinsame Leitung, wie im Terminal |
| Viel Rechenarbeit nahe der Test-Grenze | `operator-*-rule`, `lint-limits/tool-errors` | ein Durchlauf je Ziel, Laden vor den Fällen |

Eine ESLint-Regel (`tools/lint-limits/test-clocks.mjs`) hält eigene Fristen am Kindprozess und Stoppuhren aus neuen Tests heraus; an 1.914 Testdateien kein Fehlalarm.

**Rest:** Acht Tests prüfen die Fristen des Start-Hooks selbst und brauchen dafür die echte Uhr. Auf einem stark überlasteten Rechner können sie noch rot werden.

**Fehler im Start-Hook behoben** (`.claude/hooks/lib/main-folder.mjs`): Starteten unter Windows zwei Sitzungen zugleich, hielt die eine das Git der anderen für ein fremdes Programm und warnte zu Unrecht. Jetzt sieht der Hook bis zu 2 Sekunden lang erneut nach, innerhalb seiner Frist, und zieht nur nach, wenn dort noch `main` ausgecheckt ist. Rest: Ein Zweigwechsel, der erst beim Nachziehen selbst läuft, fällt weiterhin nicht auf; verloren geht dabei nichts. Mit vergrößertem Zeitfenster vorher 13 von 60 Läufen falsch, nachher 0 von 60.

**Offen, Telefon-Modul:** `create-order-combo.db.test.ts` war am 2026-12-25 in einer vollen Kette rot. Die Ursache ist sehr wahrscheinlich gefunden, aber nicht am roten Lauf bewiesen; sie zu beheben ist ein eigenes kleines Paket. Der Test nennt jetzt den Grund, wenn er scheitert.

**Offen, Tablet-App:** Läuft die Inhaber-Sitzung bei offenem Blatt ab, steht hinter der Anmeldung noch `/inhaber/…` in der Adresse statt `/`; die nächste Anmeldung oder ein Neuladen stellt es richtig. Gefunden bei `App.owner-area.test.tsx`, der zu früh endete und jetzt den Verlaufsschritt abwartet.

**3 · Wackeltests:** `pnpm flaky` fand in 30 Tagen (752 Läufe) neun Tests, die auf demselben Commit erst rot und dann grün waren. Fünf waren schon behoben, `voice-retell-escalation` und `App.owner-area` sind es mit diesem Paket. `zoom-kontrast` und `zurueck-blaetter` sind sehr wahrscheinlich mit der Fokus-Korrektur vom 2026-12-18 ([AP-241](AP-241-fokus-geht-verloren.md)) erledigt, nicht bewiesen; seitdem kamen sie nicht wieder.

**4 · Wochenlauf:** `.github/workflows/weekly.yml`, sonntags und von Hand: Abdeckungs-Schwellen und fünf Spec-Dateien in WebKit (86 Tests). Die Abdeckung war am 2026-12-25 auch auf dem Entwicklungsrechner über allen Schwellen (Zeilen 97 %, Zweige 91 %, Funktionen 97 %, Anweisungen 95 %).

**WebKit:** Der erste Lauf war rot (29 von 32; 54 weitere Tests kamen nicht mehr dran), in der App steckt aber kein Safari-Fehler dahinter. Gemessen: WebKit verwirft die `Secure`-Cookies der Anmeldung über `http://127.0.0.1`, Chromium behält sie; über https behalten beide sie. Die Cookies der App bleiben, wie sie sind; WebKit erreicht denselben Server jetzt über einen TLS-Vorsatz mit einem Zertifikat, das jeder Lauf neu erzeugt. Zwei Eigenheiten sind eng ausgenommen: die Konsolen-Meldung zu `interactive-widget` (genau dieser Satz, bekannt aus ADR 0047) und der Service Worker, an dem vorgetäuschte Antworten in WebKit vorbeigehen; er läuft in WebKit nur bei `shell.spec.ts` und `uebersicht.spec.ts` mit. Nicht geprüft ist Safari auf einem echten iPad.

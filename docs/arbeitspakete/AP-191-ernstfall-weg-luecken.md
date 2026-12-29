# AP-191 · Ernstfall-Weg: drei Lücken schließen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-30 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis (Befund des `security-reviewer` beim Gegenlesen der Ernstfall-Anleitung)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Sichern
- **Rang:** 2.93966 — Risiko: Beim Rückspielen landen Kundendaten im Klartext im Server-Protokoll, und der erste Start auf dem neuen Server scheitert voraussichtlich am fehlenden Zertifikat
- **Epic:** AP-151
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-28

## Ziel

> Als Betreiber will ich, dass der Weg „neuer Server aus der Sicherung“ ohne bekannte Lücke durchläuft, damit ich im Ernstfall nicht an Schritt 7 hängen bleibe und keine Kundendaten ungewollt auf der Platte liegen.

Die [Ernstfall-Anleitung](../betrieb-ernstfall.md) nannte seit dem 2026-11-30 die Produktion, trug aber drei bekannte Lücken, die sich nicht in der Anleitung lösen ließen.

**Vorführung:** Sirat sieht `pnpm check:restore` grün mit dem neuen Dienst zum Öffnen und geht die Anleitung einmal trocken durch, ohne dass ein Schritt „Lücke bekannt“ sagt.

## Einordnung

- **Berührt:** Regel 8 (keine Personendaten in Logs) · [ADR 0062](../decisions/0062-sicherung-zugang-ort-zeitplan.md) („nie auf der Platte“) · [ADR 0064](../decisions/0064-server-aufstellung-und-deploy-befehl.md) (Betreiber-Container ohne Protokoll) · [ADR 0066](../decisions/0066-kundeneintrag-und-loeschweg.md) Abschnitt 7 (Löschregister)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Lücke und Nummernsprung nach dem Rückspielen (AP-165, verworfen am 2026-12-08); die Übung auf einem eigenen Wegwerf-Server selbst

## Abnahmekriterien

- [x] Das Öffnen einer Sicherung und des Löschregisters schreibt nichts ins Server-Protokoll: eigener Dienst ohne Protokoll und ohne Netz, von `pnpm check:server` erzwungen, von `pnpm check:restore` benutzt — geprüft
- [x] Der erste Start auf einem Server, auf den die Adresse noch nicht zeigt, gelingt nach einem beschriebenen und geprüften Weg; nach dem Umstellen der Adresse holt der Türsteher ein echtes Zertifikat — geprüft mit `pnpm check:deploy` gegen eine Attrappe der Zertifikatsstelle, nicht gegen Let's Encrypt
- [x] Nach einem Einbruch lassen sich Einträge des Löschregisters ab einem Zeitpunkt ausschließen; `architect` hat entschieden, woran der Zeitpunkt hängt — geprüft mit nachgestelltem Speicher, nicht bei OVH
- [x] Die Ernstfall-Anleitung trägt keinen Kasten „Bekannte Lücken“ mehr; Notfallplan, `entwicklung.md` und der Wechsel-Plan nennen keinen Testserver mehr als gültigen Weg — geprüft (der Wechsel-Plan liegt im Archiv)
- [x] `pnpm check` grün — geprüft am 2026-12-24 mit `pnpm check:throwaway`: 22.440 Tests ohne und 8.552 mit Datenbank grün, 9 und 11 übersprungen

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Weg für Zertifikat und Register-Zeitgrenze entscheiden, ADR-Nachtrag |
| 2 | `planner` | Scheiben schneiden |
| 3 | `tdd-guide` | Prüfregel und Wiederherstellungs-Probe zuerst rot |
| 4 | `security-reviewer`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
| 5 | `doc-updater` | Anleitung, Notfallplan, `entwicklung.md` |

## Schritte

1. `architect`: Zertifikat vor dem Umstellen (Wegwerf-Zertifikat wie in `check:deploy` oder Schalter im Deploy-Befehl) und Zeitgrenze für das Löschregister.
2. Dienst zum Öffnen ohne Protokoll, Prüfregel, Wiederherstellungs-Probe.
3. Anleitung und Nachbar-Seiten nachziehen, Trockendurchgang mit Sirat.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-23 (Programm nach dem Audit Dezember 2026); `architect` hat Zertifikat und Zeitgrenze entschieden
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Öffnen 304, Zertifikat 34, Zeitgrenze 13 und eine Datei ohne Modul; nach dem Prüfen 2 weitere
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; `check:deploy` und `check:restore` bestanden
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `compliance-guard` (ohne Vorwissen), Blocker: keine; ein wichtiger Fund behoben (Nachhol-Zeile hing an einem vergessbaren `pipefail`)
- [x] 5 · Verifizieren — `/verify`: Standards und Sicherheit geprüft; `check:throwaway` (22.440 Tests und 8.552 Datenbank-Tests), `check:server`, `check:server-stack`, `check:deploy` und `check:restore` bestanden; Abdeckung (`pnpm test:coverage`) nicht gemessen
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am 2026-12-28 bestätigt; `pnpm check:restore` lief am selben Tag auf dem Stand von `main` grün

## Braucht von Sirat

Für dieses Paket nichts mehr. Den drei Nachträgen vom 2026-12-24 (ADR 0064, ADR 0066) und dem Merge hat Sirat am 2026-12-24 zugestimmt. Unabhängig davon offen:

- Anwaltsfrage in Q10: Genügt es nach einem Einbruch, echte Löschungen nach Rückfrage beim Restaurant von Hand zu wiederholen?
- Die sechs [Fragen an Sirat](../betrieb-ernstfall.md#fragen-an-sirat) in der Ernstfall-Anleitung. Vor der Übung nötig: Frage 2 (Namen der Tresor-Einträge), 3 (echte Daten auf dem Übungs-Server) und 4 (Schlüssel in die Zwischenablage); im Ernstfall dazu Frage 5 (Gerät für Schritt 7a).

## Ergebnis

**Entstanden**

- **Klartext im Protokoll:** Dienst `backup-open` in `deploy/server/compose.yml` ohne Protokoll und ohne Netz; der Dienst `backup` lehnt `decrypt` und `register-decrypt` ab. Beim Einspielen schreibt auch die Datenbank keine gescheiterte Zeile mehr in ihr Protokoll. `check:restore` prüft beides samt Gegenprobe und spielt das Löschregister mit durch.
- **Zertifikat:** `deploy/server/temporary-certificate.sh create|remove`. `check:deploy` geht damit den ersten Start und den Wechsel zum echten Zertifikat.
- **Zeitgrenze:** `register-fetch --before <UTC-Zeitpunkt>` nach der Ablage-Zeit des Speichers.
- **Entscheidungen:** ADR 0064, zwei Nachträge 2026-12-24; ADR 0066, Nachtrag 2026-12-24 (alle angenommen).

**Offen**

- Ausstellung durch Let's Encrypt und die Ablage-Zeit bei OVH sind nur nachgestellt; das zeigt erst die Übung oder ein echter Server.
- Echte Löschungen nach der Zeitgrenze holt der Betreiber von Hand nach.
- Gefälschte Einträge bleiben bis zum Ende ihrer Aufbewahrung im Speicher; ein zweites Rückspielen in dieser Zeit bräuchte eine Grenze nach unten und oben.
- `remove` prüft nur das Zertifikat der Haupt-Adresse, nicht das des Betreiber-Namens.

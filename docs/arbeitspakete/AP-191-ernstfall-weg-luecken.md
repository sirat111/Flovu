# AP-191 · Ernstfall-Weg: drei Lücken schließen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-30 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Vorschlag Jarvis (Befund des `security-reviewer` beim Gegenlesen der Ernstfall-Anleitung)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.93966 — Risiko: Beim Rückspielen landen Kundendaten im Klartext im Server-Protokoll, und der erste Start auf dem neuen Server scheitert voraussichtlich am fehlenden Zertifikat
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass der Weg „neuer Server aus der Sicherung“ ohne bekannte Lücke durchläuft, damit ich im Ernstfall nicht an Schritt 7 hängen bleibe und keine Kundendaten ungewollt auf der Platte liegen.

Die [Ernstfall-Anleitung](../betrieb-ernstfall.md) nennt seit dem 2026-11-30 die Produktion, trägt aber drei bekannte Lücken, die sich nicht in der Anleitung lösen lassen.

**Vorführung:** Sirat sieht `pnpm check:restore` grün mit dem neuen Dienst zum Öffnen und geht die Anleitung einmal trocken durch, ohne dass ein Schritt „Lücke bekannt“ sagt.

## Einordnung

- **Berührt:** Regel 8 (keine Personendaten in Logs) · [ADR 0062](../decisions/0062-sicherung-zugang-ort-zeitplan.md) („nie auf der Platte“) · [ADR 0064](../decisions/0064-server-aufstellung-und-deploy-befehl.md) (Betreiber-Container ohne Protokoll) · [ADR 0066](../decisions/0066-kundeneintrag-und-loeschweg.md) Abschnitt 7 (Löschregister)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Lücke und Nummernsprung nach dem Rückspielen (AP-165, verworfen am 2026-12-08); die Übung auf einem eigenen Wegwerf-Server selbst

## Abnahmekriterien

- [ ] Das Öffnen einer Sicherung und des Löschregisters schreibt nichts ins Server-Protokoll: eigener Dienst ohne Protokoll und ohne Netz, von `pnpm check:server` erzwungen, von `pnpm check:restore` benutzt
- [ ] Der erste Start auf einem Server, auf den die Adresse noch nicht zeigt, gelingt nach einem beschriebenen und geprüften Weg; nach dem Umstellen der Adresse holt der Türsteher ein echtes Zertifikat
- [ ] Nach einem Einbruch lassen sich Einträge des Löschregisters ab einem Zeitpunkt ausschließen; `architect` hat entschieden, woran der Zeitpunkt hängt
- [ ] Die Ernstfall-Anleitung trägt keinen Kasten „Bekannte Lücken“ mehr; Notfallplan, `entwicklung.md` und der Wechsel-Plan nennen keinen Testserver mehr als gültigen Weg
- [ ] `pnpm check` grün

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

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage und Freigabe des Plans (angefragt 2026-11-30).
- Antworten auf die Fragen in der Ernstfall-Anleitung (Namen der Tresor-Einträge, Kurzname im Ernstfall, Übung mit echten Daten).

## Ergebnis

—

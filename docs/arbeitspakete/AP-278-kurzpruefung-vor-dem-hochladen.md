# AP-278 · Kurze Prüfung vor dem Hochladen

- **Status:** in Arbeit
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-25
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, freigegeben 2026-12-23)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (ganzes Verbesserungsprogramm)
- **Phase:** Testen zuerst
- **Rang:** 2.954196 — Risiko: Fehler und verbotene Inhalte fallen erst nach dem Hochladen in ein öffentliches Repo auf, rund 20 Minuten zu spät
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** —

## Ziel

> Als Sirat will ich, dass jede Änderung vor dem Hochladen in unter zwei Minuten geprüft wird, damit „fertig“ stimmt und nichts Verbotenes ins öffentliche Repo gelangt.

Ein Befehl, `pnpm check:quick`, prüft nur, was sich gegenüber `origin/main` geändert hat, und nennt alle Funde auf einmal. Ein Hook startet ihn vor jedem `git push` eines Agenten. Dazu fährt `pnpm check` Billiges zuerst und beide Testgruppen auch dann, wenn eine rot ist.

**Vorführung:** In einem Wegwerf-Repo schreibt Jarvis per Befehlszeile einen verbotenen Import und will hochladen. Sirat sieht, dass der Hook anhält und den Fund samt Reparaturhinweis nennt; nach der Korrektur geht der Push durch.

## Einordnung

- **Berührt:** [STACK] ADR 0028 (Prüfkette), Nachtrag vorgeschlagen · Regeltexte `.claude/rules/git.md`, Skill `fluvo-testlauf`
- **Business Brain:** kein Bezug
- **Stufe:** hoch (Prüfregeln und Hooks) — mergen erst nach Sirats Ja
- **Nicht Teil dieses Pakets:** Berechtigungen, neue Abhängigkeiten, `apps/web-staff`, Merge-Wächter

## Abnahmekriterien

- [ ] Ein per Befehlszeile geschriebener Import eines fremden Moduls wird vor dem Hochladen gemeldet
- [ ] Dauer an fünf echten früheren Änderungen gemessen, alle unter zwei Minuten; die Zeitgrenze steht im Befehl
- [ ] Ein Test prüft, dass der Hook in `.claude/settings.json` eingetragen ist
- [ ] Windows und Linux laufen beide
- [ ] `pnpm check`: Billiges zuerst, beide Testgruppen laufen, Gesamtergebnis bleibt rot, keine Prüfung fehlt
- [ ] Alle Funde kommen auf einmal; Absturz und Zeitgrenze der Prüfung sind sichtbar

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skill `fluvo-testlauf` | Plan, Tests, Bau |
| 2 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen: Der Hook entscheidet, was in ein öffentliches Repo gelangt |

## Schritte

1. Inhaltsregeln der Schreib-Sperren in gemeinsame Bausteine unter `.claude/hooks/lib/` ziehen, Verhalten unverändert.
2. `tools/quick-check/`: Änderungen gegenüber `origin/main` lesen, betroffene Prüfungen auswählen, nebeneinander laufen lassen, alles melden.
3. Hook `pre-push-check.mjs`: erkennt `git push`, prüft den Ordner, in dem er läuft.
4. `pnpm check` umordnen, Testgruppen nacheinander ohne Abbruch.
5. Messen: fünf frühere Änderungen; Stilprüfung für `tools/` und `.claude/hooks/`.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23 (ganzes Programm)
- [ ] 2 · Testen zuerst
- [ ] 3 · Bauen
- [ ] 4 · Prüfen
- [ ] 5 · Verifizieren
- [ ] 6 · Vorführen und Sichern

## Braucht von Sirat

- Änderung an Hooks und Prüfregeln ansehen und mergen (Stufe „hoch“)
- Ja zum Nachtrag in ADR 0028

## Ergebnis

Offen.

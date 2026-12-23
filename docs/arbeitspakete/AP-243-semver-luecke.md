# AP-243 · Gemeldete Lücke in `semver` schließen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-18 · **Zuletzt geändert:** 2026-12-22
- **Herkunft:** Vorschlag Jarvis (Fund beim Verifizieren von AP-242)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-18 (nur `pnpm-lock.yaml`, kein Produktcode)
- **Phase:** Sichern
- **Rang:** 3.6 — Risiko: bei uns nicht ausnutzbar, aber jede Sicherheitsprüfung meldet sie, bis sie behoben ist; kleiner Eingriff
- **Epic:** —
- **In Arbeit seit:** 2026-12-18 · **Fertig am:** 2026-12-22

## Ziel

> Als Betreiber will ich, dass die Sicherheitsprüfung der Abhängigkeiten nichts meldet, damit eine neue, echte Lücke sofort auffällt und nicht neben einer bekannten untergeht.

`semver` ist eine kleine Bibliothek zum Vergleichen von Versionsnummern. Sie kommt über Fastify (unser Web-Server-Gerüst) in den Server. `pnpm audit --prod` meldet für die mitgezogene Fassung 7.8.5 eine Lücke mittlerer Schwere; behoben ist sie ab 7.8.6.

**Vorführung:** Sirat sieht `pnpm audit --prod` ohne Meldung und die grüne Prüfkette.

## Einordnung

- **Berührt:** [STACK] Fastify — nur die mitgezogene Fassung von `semver`, Fastify selbst bleibt · [OFFEN] nichts
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** andere Abhängigkeiten heben, Fastify heben, Produktcode ändern

## Bewertung und Wege

Stand `main` @ `5e2345b3`, geprüft am 2026-12-18.

**Die Meldung.** [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6): Wer `semver` einen präparierten, sehr langen Versionsbereich (ab etwa 16.000 Zeichen) zum Auswerten gibt, lässt den Server sekundenlang rechnen. Es geht nur um Auslastung, nicht um Datenabfluss. Betroffen ist laut Meldung nur, wer Versionsbereiche aus fremder Hand auswertet.

**Bei uns nicht ausnutzbar.** Belege:

- `semver` 7.8.5 kommt nur über `fastify@5.12.8` herein (`pnpm-lock.yaml`). Unser eigener Code benutzt `semver` nirgends.
- Fastify benutzt `semver` an genau einer Stelle: `lib/plugin-utils.js`, Funktion `checkVersion`. Sie prüft beim Anmelden eines Plugins, ob es zur Fastify-Fassung passt.
- Der ausgewertete Versionsbereich ist eine feste Angabe aus dem Code des Plugins, keine Eingabe: `'5.x'` bei `@fastify/cookie` und bei `@fastify/static`. Unsere eigenen Plugins tragen keine solche Angabe; für sie endet die Prüfung, bevor `semver` aufgerufen wird.
- Plugins werden nur beim Aufbau der App angemeldet (`apps/api/src/app.ts`, `plugins/auth.ts`, `operator/routes.ts`), nie in der Bearbeitung einer Anfrage. Eine Anfrage, ein Webhook oder eine Kundendatei erreicht `semver` nicht.
- Die Torprüfung auf GitHub wertet nur Lücken ab Schwere „hoch“ (`ci.yml`, `--audit-level=high`). Die Meldung blockiert also keinen Merge.

Nicht nachgestellt: der Angriff selbst. Die Bewertung beruht auf dem Lesen des Codes.

**Wege.**

| Weg | Was sich ändert | Risiko |
|---|---|---|
| **A · Nur die Sperrdatei auffrischen (Empfehlung)** | `pnpm-lock.yaml`: Fastify zieht 7.8.6 statt 7.8.5. Fastify verlangt `^7.6.0`, 7.8.6 passt also ohne weitere Regel. | Sehr gering. 7.8.6 steht schon in der Sperrdatei und läuft bei unseren Prüfwerkzeugen. Zwischen 7.8.5 und 7.8.6 unterscheiden sich nur die Bereichs-Auswertung und eine Konstanten-Datei. Zu prüfen: Der Diff berührt nur `semver`. |
| B · Feste Regel (Override) in `pnpm-workspace.yaml` | Eine weitere Zeile neben den Regeln für `glob` und `minimatch`, begrenzt auf Fastify. | Gering, aber eine Dauerregel, die später wieder entfernt werden muss. Zu breit gefasst würde sie Werkzeuge treffen, die bewusst `semver` 6 benutzen. Nur nötig, wenn Weg A nicht hält. |
| C · Fastify heben | Fastify 5.12.8 → 5.12.10. | Löst es nicht von selbst: Auch 5.12.10 verlangt nur `^7.6.0`. Bringt neuen Fastify-Code in den Server, ohne Gewinn für diese Meldung. |
| D · Liegen lassen | Nichts. | Vertretbar, weil nicht ausnutzbar. Preis: Jede Verifizierung zeigt die Meldung, und eine neue Lücke fällt daneben schlechter auf. |

## Abnahmekriterien

- [x] `pnpm audit --prod` meldet nichts — geprüft am 2026-12-22 auf `main`, auch `pnpm audit` ohne `--prod`
- [x] Der Diff ändert nur `pnpm-lock.yaml` und dort nur Einträge zu `semver` — am Merge geprüft; dazu nur diese Datei und die Zeile in der Übersicht
- [x] `pnpm check` grün (im Arbeitsordner: `pnpm check:throwaway`) — dazu die CI des Pull Requests

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Sperrdatei auffrischen, Diff und Prüfkette |
| 2 | `code-reviewer` | Diff gegenlesen: nur `semver`, nichts mitgerutscht |

## Schritte

1. Zweig `chore/ap-243-semver`, Sperrdatei auffrischen (Weg A).
2. Diff ansehen: nur `semver`. Sonst zurück und Weg B.
3. `pnpm audit --prod`, dann die Prüfkette, einzeln und nicht neben anderen Läufen.
4. Auf Sirats Ansage committen und Pull Request öffnen.

## Arbeitszyklus

- [x] 1 · Planen — Weg A, **Sirat hat freigegeben** am 2026-12-18
- [x] 2 · Testen zuerst — entfällt als neuer Test: kein neues Verhalten; der rote Beleg ist die Meldung von `pnpm audit --prod` vom 2026-12-18
- [x] 3 · Bauen — `pnpm audit --prod`: keine Meldung; Fastify lädt `semver` 7.8.6
- [x] 4 · Prüfen — `code-reviewer` (ohne Vorwissen), Blocker: keine; Diff berührt nur `semver` 7.8.5 → 7.8.6
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün auf `main` @ `1477a8b1` · `pnpm audit --prod` ohne Meldung · `security-reviewer`: kein Blocker, Bewertung unabhängig bestätigt · Abweichung: `pnpm test:coverage` nicht gelaufen, weil kein Code geändert ist
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-22

## Braucht von Sirat

- Wahl des Wegs und Ansage, die Abhängigkeit zu ändern — angefragt 2026-12-18, Weg A angesagt am 2026-12-18.
- Ansage für Commit und Pull Request — angefragt und erteilt am 2026-12-18.
- Mergen — von Sirat am 2026-12-19 angesagt.
- Vorführung bestätigen — bestätigt am 2026-12-22.

## Ergebnis

Am 2026-12-22 mit Pull Request 365 nach `main` gemergt; nicht ausgeliefert.

- `pnpm-lock.yaml`: Fastify zieht `semver` 7.8.6, der Eintrag 7.8.5 ist weg. Erzeugt mit `pnpm --filter @fluvo/api update semver --lockfile-only`; ohne den Filter hebt pnpm auch die 6er-Linie.
- `semver` 6 in den Bau- und Prüfwerkzeugen fiel unter dieselbe Meldung; das hat [AP-244](AP-244-werkzeug-luecken.md) behoben. Zusammen melden `pnpm audit --prod` und `pnpm audit` nichts mehr.

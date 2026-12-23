# AP-250 · Gemeldete Lücke im Paketwerkzeug `pnpm` schließen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-23 · **Zuletzt geändert:** 2026-12-23
- **Herkunft:** Vorschlag Jarvis (Nebenfund aus der Vorführung zu AP-244)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (nur die Fassung von `pnpm` in `package.json` und `pnpm-lock.yaml`, kein Produktcode)
- **Phase:** Sichern
- **Rang:** 2.95413 — Notwendigkeit: die Meldung sperrt jeden Pull Request mit Code und den Bau der Auslieferungs-Pakete
- **Epic:** —
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** 2026-12-23

## Ziel

> Als Betreiber will ich ein Paketwerkzeug ohne gemeldete Lücke, damit die Sicherheitsprüfung wieder grün ist und Änderungen nach `main` können.

`pnpm` ist das Programm, das die Pakete anderer Hersteller herunterlädt und einrichtet. Es läuft nur beim Entwickeln und Bauen, nicht im Server.

**Vorführung:** Sirat sieht `pnpm audit` ohne Meldung und den Pull Request mit grünen Torprüfungen.

## Einordnung

- **Berührt:** [STACK] nichts — `pnpm` bleibt, nur die Fassung steigt innerhalb von Version 12 · [OFFEN] nichts
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** andere Abhängigkeiten, Produktcode, das Tor in `ci.yml`

## Bewertung und Wahl der Fassung

**Lücke.** [GHSA-jg5c-8mvg-5wph](https://github.com/advisories/GHSA-jg5c-8mvg-5wph), kritisch, veröffentlicht 2026-12-22: Ein bösartiges Paket kann über eine gefälschte Versionsangabe beim Installieren Dateien außerhalb des Paketlagers schreiben. Betroffen `pnpm` ab 12.0.0 und vor 12.10.0; wir hatten 12.6.0. GHSA-385w-h9pq-mg7q beschreibt dasselbe und ist als Duplikat zurückgezogen.

**Bei uns.** Die Lücke braucht die Einstellung `enable-global-virtual-store=true`; sie ist von Haus aus aus, und im Repo setzt sie niemand. Laut Meldung schaltet `pnpm` sie ein, wenn es sich selbst installiert; dort kommen aber nur Pakete aus dem npm-Verzeichnis an, und ungeprüft übernommen wird die Versionsangabe nur bei Paketen von woanders (Tarball-Adresse, Git). Solche enthält unsere Sperrdatei nicht. CI und Image-Bau installieren mit `--frozen-lockfile`; auf diesem Weg prüft `pnpm` laut Meldung schon vor dem Schreiben. Kein Laufzeit-Image enthält `pnpm`. Nicht nachgestellt; beruht auf dem Text der Meldung.

**Gewählt: 12.10.1** (veröffentlicht 2026-10-06).

- 12.10.0 schließt die Lücke. 12.10.1 kam am selben Tag und behebt nur Fehler, darunter in einem Sonderfall abbrechende Installationen nach einer Änderung an `overrides`; solche Regeln nutzen wir in `pnpm-workspace.yaml`.
- Nicht die neueste (12.30.1): 20 weitere Nebenversionen mit neuen Funktionen, die für diese Lücke nichts bringen, und erst seit 2026-12-17 da — kürzer als die sieben Tage Wartezeit aus `.github/dependabot.yml`. Merkposten: 12.24.0 bis 12.26.0 bringen weitere Härtungen gegen bösartige Pakete (Lesen der Archive, gefälschte Paketnamen, untergeschobene Shell), ohne eigene Meldung für unsere Fassung; `pnpm` deshalb bald regulär heben.
- Hinweise von 12.7.0 bis 12.10.1 durchgesehen, vor allem auf das, was wir nutzen (`--frozen-lockfile`, `--prod`, `--filter`, `overrides`, `allowBuilds`, `minimumReleaseAgeExclude`, `pnpm audit`): nichts gefunden, das unsere Einstellungen bricht. Zwei Unterschiede: Seit 12.9.0 warnt `pnpm run` nur noch, wenn die Installation scheitert, die es bei veralteten Paketen vorab startet; ein grüner Bau ohne Netz sagt deshalb nur mit durchgesehenem Protokoll, dass die Pakete aktuell waren. Seit 12.7.0 lässt `--prod` Entwicklungspakete weg, die nur einen wahlweisen Peer erfüllen; im `app`-Image fehlen dadurch die reinen Typdateien `@types/*`, der Server startet dort und antwortet. Der erste Aufruf nach dem Umstieg lädt die Paketliste neu.

## Abnahmekriterien

- [x] `pnpm audit` und `pnpm audit --prod --audit-level=high` melden nichts und enden mit 0 — geprüft, Gegenprobe mit `pnpm` 12.30.1 ebenso leer
- [x] Prüfsumme in `packageManager` stimmt mit dem Paketverzeichnis überein — geprüft: von `corepack` ermittelt, mit der Angabe von npm verglichen
- [x] In `pnpm-lock.yaml` ändert sich nur der Abschnitt für `pnpm` selbst; unsere Pakete bleiben gleich — geprüft, der zweite Teil der Datei ist bytegleich
- [x] `pnpm install --frozen-lockfile` läuft durch — geprüft
- [x] `pnpm check:throwaway` grün — geprüft am 2026-12-23: 20.952 Unit- und Oberflächen-, 8.500 Datenbank-Tests
- [x] `pnpm check:image` grün für `ops`, `app` und `backup`, Bau-Stufe ohne Netz, im Protokoll keine gescheiterte Vorab-Installation — geprüft, Pakete dabei neu installiert
- [x] `merge-gate` und `e2e-gate` grün mit `pnpm` 12.10.1 — geprüft am 2026-12-23 an [Flovu#374](https://github.com/sirat111/Flovu/pull/374), das dieselbe Änderung nach `main` gebracht hat

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Fassung wählen, setzen, Prüfkette und Image-Bau |
| 2 | `code-reviewer` | Diff ohne Vorwissen gegenlesen |
| 3 | `security-reviewer` | Bewertung der Lücke und Herkunft der neuen Fassung gegenlesen |

## Schritte

1. Zweig `chore/ap-250-pnpm-luecke` von `main`.
2. Fassung samt Prüfsumme in `package.json` setzen; die Sperrdatei schreibt `pnpm` beim Umschalten selbst fort. `docs/entwicklung.md` nachziehen.
3. Audits, Prüfkette, Image-Bau, zwei Prüfer.
4. Auf Sirats Ansage committen, pushen, Pull Request öffnen. Danach müssen offene Pull Requests `main` nachziehen.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Vorgehen, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — entfällt als neuer Test: kein neues Verhalten; der rote Beleg ist `pnpm audit` mit Exit 1 am 2026-12-23
- [x] 3 · Bauen — beide Audits leer, `pnpm install --frozen-lockfile` läuft durch
- [x] 4 · Prüfen — `code-reviewer` und `security-reviewer` (ohne Vorwissen), Blocker: keine; Bewertung danach ergänzt
- [x] 5 · Verifizieren — `pnpm check:throwaway` und `pnpm check:image` grün · Sicherheit: beide Audits leer, `security-reviewer` ohne Blocker · Abweichung: `pnpm test:coverage` nicht gelaufen, weil kein Code geändert ist
- [x] 6 · Vorführen und Sichern — Sirat hat das Ergebnis bestätigt am 2026-12-23; Doku nachgezogen

## Braucht von Sirat

- Ansage für Commit, Push und Pull Request — am 2026-12-23 erteilt.

## Ergebnis

- `package.json` und `pnpm-lock.yaml`: `pnpm` 12.10.1 statt 12.6.0; sonst keine Abhängigkeit geändert. `docs/entwicklung.md` nennt die neue Fassung.
- `pnpm audit` meldet nichts mehr.
- In `main` seit 2026-12-23: Dieselbe Änderung kam zuerst mit [Flovu#374](https://github.com/sirat111/Flovu/pull/374) (AP-246) an, weil die Meldung auch dort das Tor sperrte. [Flovu#375](https://github.com/sirat111/Flovu/pull/375) trägt danach nur noch Doku.
- Nebenfund, nicht geändert: `docs/entwicklung.md` nennt für `check:image` als `PGHOST` den Containernamen; der Umbau-Läufer nimmt nur eine lokale Adresse an. So wie in der CI (`localhost`) läuft es.

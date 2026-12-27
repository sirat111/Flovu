# AP-300 · Volle Prüfkette auf GitHub, auf dem PC nur Betroffenes

- **Status:** in Arbeit
- **Angelegt:** 2026-12-27 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-27
- **Phase:** Verifizieren
- **Rang:** 2.96 — Nutzen: Sitzungen warten nicht mehr aufeinander, weil der PC nur einen vollen Lauf schafft
- **Epic:** —
- **In Arbeit seit:** 2026-12-27 · **Fertig am:** —

## Ziel

> Als Sirat will ich, dass die volle Prüfkette auf GitHub läuft und der PC nur prüft, was zur Änderung gehört, damit mehrere Sitzungen gleichzeitig vorankommen und trotzdem nichts Ungeprüftes in den Hauptstand gelangt.

GitHub fährt dieselbe Kette vor jedem Merge ohnehin. Lokal kostet sie gut 15 Minuten und sperrt den Rechner für alle anderen Sitzungen.

**Vorführung:** An einer echten Änderung laufen auf dem PC die Kurzprüfung und die betroffenen Tests, mit Dauer. Danach ein Entwurf mit einem absichtlich roten Test: Die Sitzung wird geweckt und nennt die rote Prüfung.

## Einordnung

- **Berührt:** [STACK] [ADR 0028](../decisions/0028-qualitaetswerkzeuge-lint-check-ci.md) Punkt 3 (Tor vor dem Commit), Nachtrag nötig · [OFFEN] nichts
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** die GitHub-Läufe schneller machen; Inhalt der Kette und Schutz von `main`

## Abnahmekriterien

- [x] Ein Befehl fährt nur die Tests, die von der Änderung gegenüber `origin/main` abhängen, und nennt, was er nicht abdeckt
- [x] Datenbank, Geld, Anmeldung und Telefon-KI: Die passenden Datenbank-Tests laufen vor dem Hochladen auf dem PC
- [ ] Wird ein Entwurf auf GitHub rot, weckt der Merge-Wächter die Sitzung; einen Entwurf mergt er weiterhin nie
- [ ] Als fertig gilt ein Paket erst, wenn die volle Kette auf GitHub grün ist; Regeln, `/verify`, Skill und Anleitung sagen dasselbe
- [x] Die volle Kette bleibt auf dem PC startbar, falls GitHub ausfällt

## Arbeitszyklus

- [x] 1 · Planen — Sirat hat die Umstellung freigegeben am 2026-12-27
- [x] 2 · Testen zuerst — rot, bevor Auswahl und Entwurf-Meldung gebaut waren
- [x] 3 · Bauen — Tests grün; Gegenprobe mit absichtlich roten Tests, mit und ohne Datenbank, meldet rot
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `silent-failure-hunter` ohne Blocker, `architect` zum Nachtrag
- [ ] 5 · Verifizieren — Kurzprüfung, betroffene Tests und `pnpm audit --prod` grün; offen: volle Kette am Pull Request
- [ ] 6 · Vorführen und Sichern

## Braucht von Sirat

- **Merge:** Das Paket ändert Prüfregeln und Hooks, also Stufe „hoch“.
- **Hochladen ohne Rückfrage?** Die volle Kette läuft jetzt erst nach dem Hochladen. Dafür braucht es weiter Sirats Ansage je Paket. Ohne sie läuft die volle Kette weiter auf dem PC. Empfehlung: Die Freigabe eines Pakets umfasst auch das Hochladen als Entwurf samt Korrekturen daran; Mergen bleibt wie bisher.
- **Abdeckung nur noch wöchentlich auf GitHub?** Bisher ein Schritt jedes Pakets auf dem PC, gut 10 Minuten für einen zweiten Lauf aller Tests. Empfehlung: ja, hier nur bei Verdacht auf eine Lücke. Der Entwurf setzt das schon so um; ein Ja zum Merge schließt es ein, bei Nein kommt der Schritt zurück in `/verify`.

## Ergebnis

- **`pnpm test:affected`** (`tools/affected-tests/`): Tests zur Änderung, mit und ohne Datenbank, am Ende steht, was offen bleibt.
- **Merge-Wächter** beobachtet auch Entwürfe und weckt bei Rot und Grün; gemergt wird ein Entwurf nie, auch nicht, wenn er währenddessen freigegeben wird. Die Meldung nennt den geprüften Stand und was übersprungen wurde. Er zerlegt den Befehl jetzt richtig: Vorher blieb er bei `if ($?) { gh pr create … }` still und sprang bei bloßem Text an. Alle Hooks lesen einen Befehl jetzt in der Schreibweise der Shell, die ihn ausführt.
- **GitHub:** Die Prüfungen für Image, Türsteher und Server-Aufstellung liefen bei Entwürfen nicht und zählten trotzdem als bestanden. Sie laufen jetzt auch dort.
- **Regeln:** [ADR 0028](../decisions/0028-qualitaetswerkzeuge-lint-check-ci.md) Nachtrag 2026-12-27, dazu Regeln, `/verify`, Skill `fluvo-testlauf`, vier Agenten, README und `docs/entwicklung.md`.

**Gemessen** an früheren Änderungen, volle Kette zum Vergleich: 933 und 1.001 Sekunden.

| Änderung | Testdateien ohne / mit Datenbank | Dauer |
|---|---|---|
| Ansage der Telefon-KI (Flovu#437) | 40 / 8 | 34 s |
| Bestellliste am Tablet (Flovu#388) | 114 / 0 | 66 s |
| Sprachverständnis, 76 Dateien (Flovu#378) | 414 / 47 | 111 s |
| Bestellbefehle im Betreiber-Zugriff, 101 Dateien (Flovu#377) | 680 / 130 | 205 s |

Die Auswahl allein über Importe war zu breit: An 16 früheren Änderungen trafen acht über 1.400 der 1.774 Testdateien.

**Grenzen:** Tests in anderen Paketen und Tests, die ganze Ordner als Text lesen, zeigen sich erst auf GitHub, Browser-Tests dort nur bei geänderter Oberfläche. Zwei Tests des Start-Hooks laufen nur unter Windows, also nie auf GitHub; hier fährt sie, wer einen Hook ändert. Der neue Wächter gilt erst nach dem Merge: Hooks laden aus dem Hauptordner.

**Reste:** `test:affected` nennt zwei Arten geänderter Dateien nicht als „ohne Datenbank-Test“: `index.ts` mit eigenem Code (etwa `packages/db/src/operator/index.ts`) und die SQL-Dateien der Sicherung. Endet ein zusammengesetzter Befehl mit einem Fehler, startet der Wächter nicht; deshalb steht das Öffnen des Pull Requests als eigener Befehl in `/verify`.

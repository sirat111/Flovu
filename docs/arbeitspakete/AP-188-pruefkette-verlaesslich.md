# AP-188 · Prüfkette verlässlich: Tests, die unter Last kippen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-27 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Auftrag Sirat („Erst Tests reparieren“, Befund aus AP-187)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-27 (nur Testcode und Test-Einstellungen, kein Produktcode); ab 2026-12-08 auch Produktcode für den Fokus nach der Zurück-Geste (Auftrag Sirat)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954 — Notwendigkeit: ohne grüne Prüfkette lässt sich lokal kein Paket verifizieren; hält AP-187 auf
- **Epic:** —
- **In Arbeit seit:** 2026-11-27 · **Fertig am:** 2026-12-28

## Ziel

> Als Sirat will ich, dass `pnpm check` bei unverändertem Code jedes Mal dasselbe Ergebnis liefert, damit Rot wieder „hier ist etwas kaputt“ heißt.

Heute kippen bei voller Prüfkette wechselnde Tests in die Zeitgrenze von 20 Sekunden, obwohl sie einzeln grün sind. Danach laufen sie auch unter Last durch, ohne dass ein Test weniger prüft.

**Vorführung:** Sirat sieht drei aufeinanderfolgende Läufe von `pnpm check:throwaway`, alle grün, mit Dauer je Lauf.

## Einordnung

- **Berührt:** ADR 0028 (eine Prüfkette) · Testregeln („kein roter Test wird passend gemacht“) · kein [FEST]/[STACK]/[OFFEN] betroffen
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** `owner/OwnerOffers.answers.test.tsx` (echter Wettlauf im Produktcode zwischen Trefferansage und Fehlermeldung; wird im Arbeitsordner von AP-086 schon behoben); Ende-zu-Ende-Tests, die auch im Ausgangsstand rot sind (`bestellung-aendern`, `heute-uebersicht-auf-einen-blick`, `bestellung-tablet-bedienung`, `zoom-kontrast` dunkel, `zeitwahl` nachts) — eigenes Paket; Änderungen am Produktcode

## Abnahmekriterien

- [x] Für jeden der vier Tests steht die Ursache fest und ist belegt (gemessene Dauer einzeln und unter Last): zwei Fälle in `printing-cloudprnt-throttle.db.test.ts`, einer in `streets-search-throttle.db.test.ts`, einer in `onboard-pack-run.test.ts` — Messung in Schritt 3 des Arbeitszyklus
- [x] Kein Test prüft danach weniger als vorher; wo sich eine Zeitgrenze ändert, steht der Grund am Test — Anfragen und Erwartungen unverändert, die Begründung steht an jeder Grenze
- [x] Ein echter Hänger wird weiterhin gemeldet (für den Packer-Test nachgewiesen: endet der Kindprozess nicht, ist der Test rot) — Gegenprobe mit hängendem Kindprozess wurde rot
- [x] `pnpm check:throwaway` dreimal hintereinander grün, auf Sirats Rechner — am 2026-12-02 im [Audit](../quality/AUDIT-2026-12-02.md) (337, 340 und 352 Sekunden), nach der Korrektur aus [AP-189](AP-189-wackeliger-test-inhaber-angebote.md)
- [x] Das Wegwerf-Werkzeug kann einzelne Datenbank-Testdateien laufen lassen, damit sich ein roter Fall ohne die ganze Kette wiederholen lässt — `pnpm check:throwaway test:db <datei>`

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Ursachen messen, Tests und Einstellungen anpassen |
| 2 | `silent-failure-hunter` | Packer-Test: echter Hänger oder nur langsamer Start? |
| 3 | `code-reviewer` | Prüfen ohne Vorwissen: prüft kein Test weniger? |

## Schritte

Stand der Untersuchung (2026-11-27, nur gelesen):

- Die zwei Drucker-Tests spielen zehn Minuten Abholtakt durch: 120 Takte mit je drei bis vier Anfragen gegen die echte Datenbank, also 360 bis 480 Anfragen in einem Test. Der Straßensuche-Test schickt 61. Unter voller Last reicht dafür die allgemeine Grenze von 20 Sekunden nicht.
- Der Packer-Test startet einen eigenen Node-Prozess mit TypeScript-Lader und kappt dessen Ausgabe. Ob er unter Last nur langsam startet oder unter Windows wirklich hängen bleibt, ist offen.

1. Messen: Dauer der vier Tests einzeln und in der vollen Kette; beim Packer-Test zusätzlich, ob der Kindprozess endet.
2. Wegwerf-Werkzeug um einzelne Datenbank-Testdateien erweitern (Liste der erlaubten Befehle, wie heute bei den Ende-zu-Ende-Dateien).
3. Je nach Messung: eigene, begründete Zeitgrenze an den drei Drossel-Tests; beim Packer-Test die Ursache beheben oder eine eigene Grenze setzen.
4. Drei volle Läufe als Nachweis.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-27 („Ja, freigegeben“)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: vier neue Fälle für `test:db` im Wegwerf-Werkzeug; die zwei Drucker-Tests unter Last rot gesehen (20 s), Straßensuche und Packer nur in den vollen Läufen davor
- [x] 3 · Bauen — eigene Zeitgrenze je Test aus der Messung (Drucker 120 s, Straßensuche und Packer 60 s; einzeln 1–3 s, unter Last bis 20 s), Anfragen und Erwartungen unverändert; kein Hänger in 31 Packer-Läufen, Gegenprobe mit hängendem Kindprozess wird rot
- [x] 4 · Prüfen — `/review` durch `code-reviewer` (ohne Vorwissen), Blocker: keine; kein Argument gefunden, das durch die Prüfung des Werkzeugs rutscht
- [x] 5 · Verifizieren — `security-reviewer` ohne Befund, `pnpm audit --prod` ohne Befund, Abdeckungsmessung nicht gelaufen (braucht die Umgebungsdatei) · Abweichung von Sirat akzeptiert am 2026-11-27 („Ja, PRs öffnen“) · `pnpm check:throwaway` dreimal am 2026-11-27: zweimal ganz grün (Unit 13010, DB 4774), einmal rot nur an `owner/OwnerOffers.answers.test.tsx` (nicht Teil dieses Pakets), DB-Tests dabei nicht gelaufen; die vier reparierten Tests in jedem Lauf grün, in dem sie liefen
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die drei grünen Läufe vom 2026-12-02

## Braucht von Sirat

- Nichts mehr.

## Ergebnis

Die vier Tests kippen nicht mehr, die Kette lief am 2026-12-02 dreimal hintereinander grün. Seit dem 2026-12-27 läuft die volle Kette auf GitHub ([ADR 0028](../decisions/0028-qualitaetswerkzeuge-lint-check-ci.md)).

Stand der Reste vom 2026-11-27:

- Erledigt: „Dreimal hintereinander grün“ scheiterte damals an `owner/OwnerOffers.answers.test.tsx`, behoben mit AP-189
- Laufen zwei Prüfketten gleichzeitig auf einem Rechner, bremsen sie sich gegenseitig
- Erledigt: `apps/api/test/menu-search-throttle.db.test.ts` hat inzwischen eine eigene Zeitgrenze
- Erledigt mit [AP-190](AP-190-wackeliger-test-packer-start.md): Der Packer lädt beim Start keine Datenbank-Schicht mehr

Nachtrag 2026-12-08 (Auftrag Sirat „behebe das Problem“, Produktcode): `e2e/zurueck-blaetter.spec.ts:226` (und `:200`) kippten in der CI. Ursache: Die Zurück-Geste meldete das Fokusziel an, während noch Effekte eines älteren Zeichnens mit offenem Blatt ausstanden; der Dispatcher setzte den Fokus auf das noch inerte Element und verbrauchte das Ziel. Behoben in `useFocusDispatcher` und ebenso in `useAmendFocus` („Bestellung ändern“, gleiches Muster): Ein Ziel unter `[inert]` bleibt angemeldet, bis der Bereich frei ist. Lokal mit 6-fach gedrosselter CPU vorher 2 von 40 rot, danach 0 von 60 (dazu 0 von 40 bei 12-fach). Offen, nicht Teil davon: Auf „Bestellung ändern“ setzt die Zurück-Geste bei „Änderung verwerfen?“ gar kein Fokusziel (`AmendPage.tsx` `closeSheetByBack`).

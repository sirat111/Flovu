# AP-277 · Getipptes geht nicht verloren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Sichern
- **Rang:** 2.95426 — Nutzen: Ein Tipp daneben oder die Zurück-Taste löscht keine halb erfasste Speisekarte mehr
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-27

## Ziel

> Als Inhaber will ich gefragt werden, bevor meine Eingabe verschwindet, damit ein Tipp daneben oder die Zurück-Taste mich keine Arbeit kostet.

Bisher schloss ein Tipp neben das Blatt oder Escape sofort, und „Zurück“ am Android-Gerät verließ die ganze Seite. Danach fragt jedes Eingabe-Blatt im Inhaber-Bereich nach, wenn etwas geändert ist, und „Zurück“ schließt zuerst das Blatt.

**Vorführung** (nur bei Code): `pnpm demo`, als Inhaber anmelden, „Speisekarte“ → „Neuer Artikel“, einen Namen tippen und neben das Blatt tippen: Die Rückfrage kommt, „Weiter bearbeiten“ zeigt den Namen unverändert. Dasselbe mit der Zurück-Taste. Ohne Eingabe schließt das Blatt wie bisher sofort.

## Einordnung

- **Berührt:** [STACK] ADR 0032 (Design-System), ADR 0034 (kein Router, nur Pfad und Verlauf), ADR 0050 (Inhaber-Bereich). Keine Entscheidung geändert.
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Betreiber-Formulare in `apps/web-operator`, der ablaufende Betreiber-Zugriff, Eingaben über eine abgelaufene Anmeldung retten; Server, Migration, neue Pakete.
- **Bewusste Ausnahme:** „Adresse nachtragen“ in der Übersicht verwirft weiter ohne Frage ([AP-078](AP-078-lieferadresse-weich.md)).

## Abnahmekriterien

- [x] Ist etwas geändert, fragen Tipp daneben, Escape, „Zurück“ im Blatt und die Zurück-Taste nach: „Weiter bearbeiten“ (Haupthandlung) oder „Verwerfen“.
- [x] Ist nichts geändert, schließt das Blatt wie bisher ohne Frage.
- [x] Die Zurück-Taste schließt zuerst das Blatt (innere Eingabe vor dem ganzen Blatt), nie die ganze Seite; auch bei Rückfragen ohne Eingabe.
- [x] Nach „Weiter bearbeiten“ steht alles da wie vorher, der Fokus auch.
- [x] Während gespeichert wird, bleibt alles wie bisher.
- [x] Ein Test wird rot, wenn ein neues Eingabe-Blatt den gemeinsamen Baustein nicht benutzt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-offline-pwa`, `fluvo-design-system`, `fluvo-accessibility`, `fluvo-testlauf` | Verlauf, Bausteine, Fokus, Testläufe |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |

## Schritte

1. Tests je Blatt: Tipp daneben, Escape, Zurück, mit und ohne Änderung.
2. Gemeinsamer Baustein: Rückfrage, Escape, Fokus und ein Verlaufseintrag je offenem Blatt im Rahmen des Inhaber-Bereichs.
3. Alle Blätter umstellen, Sicherungstest.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Verbesserungsprogramm, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — je Blatt Tipp daneben, Escape, „Zurück“ und Zurück-Taste, mit und ohne Änderung; rot, weil keine Rückfrage kam bzw. die Zurück-Taste die Seite verließ
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine; behoben: überflüssige Rückfrage, wenn ein anderes Gerät das offene Gericht oder die Kategorie umbenennt
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (23.088 Tests, 8.601 Datenbank-Tests); 76 Browser-Tests der betroffenen Abläufe grün; `security-reviewer` ohne Blocker; `pnpm audit --prod` sauber. Abweichung: Abdeckung nur für die geänderten Dateien gemessen (Zeilen 91,9 %, Teil der Tests), nicht für das ganze Projekt
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-27 ohne Vorführung abgeschlossen; nicht geprüft: Zurück-Taste am echten Android-Gerät

## Braucht von Sirat

Vorführung bestätigen, die Zurück-Taste einmal am echten Android-Gerät probieren.

## Ergebnis

**Gebaut:** ein gemeinsamer Baustein (`owner/use-unsaved-guard.tsx`) für alle Blätter im Inhaber-Bereich und ein Verlaufseintrag für den ganzen Bereich (`owner/owner-sheet-history.ts`). Die Rückfrage ist die vorhandene aus „Neue Bestellung“. `apps/web-staff/test/owner-sheets-guarded.test.ts` wird rot, wenn ein Blatt fehlt; er liest den Quelltext, ein neuer Rahmen für Blätter muss den Baustein deshalb wörtlich benutzen.

**Reste:**

- Betreiber-Formulare (`apps/web-operator`) verwerfen weiter ohne Frage. Empfehlung: denselben Baustein dort als eigenes kleines Paket.
- Läuft der Betreiber-Zugriff ab oder wird er beendet, ist Getipptes weg. Empfehlung: vor dem Ablauf warnen, beim Beenden nachfragen.
- Läuft die Anmeldung beim Speichern ab, ist Getipptes weg. Empfehlung: erst entscheiden, ob Eingaben die Neu-Anmeldung überleben dürfen (Personendaten, ADR 0042).
- „Neuer Feiertag“ bei den Angeboten steht auf der Seite, nicht in einem Blatt; ein Seitenwechsel verwirft ihn. Empfehlung: so lassen, es ist eine Zeile.
- Der einmalige Geräte-Code verschwindet bei einem Tipp daneben ohne Frage. Empfehlung: dieses eine Blatt nur über „Fertig“ schließen lassen.
- Ändert ein zweites Gerät ein anderes Feld desselben Gerichts, während hier getippt wurde, bleibt die Rückfrage auch nach dem Zurücktippen stehen. Empfehlung: so lassen, es geht nichts verloren.
- Nur am echten Gerät prüfbar: Zurück-Geste unter Android (Chrome überspringt womöglich Einträge ohne Tipp), TalkBack auf der Rückfrage, 200 % Zoom.

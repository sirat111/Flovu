# Übergabe 2026-12-04 · Retell-Studio: Phasen 4, 7 und 9 abgeschlossen

## Offen / blockiert

- **Wartet auf Sirats Merge:** Pull Request 282 (`docs/retell-studio`) sichert das Studio `retell-ai/` samt Agent `retell-architekt` und Skill `retell-studio`; Pull Request 281 (andere Sitzung) trägt den Scheiben-Plan aus Phase 9 in AP-192 ein. Die CI von 282 war beim Öffnen noch nicht gelaufen.
- **Wartet auf Guthaben bei Retell:** Phase 6. Rest grob 0,40–0,80 $, kein Nachladen möglich (E28). Als Erstes die Lieferfälle V1, V2, C1, C7 (~0,50 $).
- **Wartet auf Twilio:** Phase 8 (echte Testanrufe).
- **Ungeprüft:** der neue Liefer-Schritt in Variante A; die Prompt-Regel „übermittelte Rufnummer nicht wiederholen“; die Wartezeit der KI (Latenz-Panel im Dashboard, kostenlos).
- **Doppelte ADR-Nummer 0068:** Telefon-KI-Vorlage (PR 281) und Betreiber-Bereich (nur lokal, Arbeitsordner `betreiber-monitoring`). Wer später nach `main` kommt, nimmt die nächste freie Nummer.
- **Nicht in Git, gehört nicht zu dieser Sitzung:** `docs/decisions/0067-telefonweg-twilio-retell.md` und AP-191 bis AP-195 liegen im Hauptordner unversioniert.
- **Doku-Nachzüge aus dem Studio noch offen:** FA-01 13a, FA-03, FA-24, Q4, Q83, Q93 (Stand der Studio-Entscheidungen E5, E6, E14).

## Nächster Schritt

Nach dem Merge von 281 und 282: lokales `main` nachziehen. Bei neuem Guthaben und Sirats Ja: `node retell-ai/werkzeuge/simulieren.mjs bestellung --variante A --only V1,V2,C1,C7 --max 4`, Verläufe in `retell-ai/transkripte/` selbst lesen, Ergebnis in `retell-ai/PHASEN.md` Phase 6 eintragen. Für den Bau gilt die Reihenfolge in AP-192; jede Scheibe braucht Sirats Code-Ansage.

## Entscheidungen

Studio E29 korrigiert (gemerkte Adresse ab „liefern“) und E30 (Stimme `cartesia-Lina`, gpt-4.1, 10/2 min, 5 gleichzeitig, Budget-Deckel) in `retell-ai/wissen/entscheidungen.md`; im Bau nachgezogen in ADR 0068. Fehlende ADRs je Scheibe stehen in AP-192.

## Retrospektive

- **Gut:** Abgleich vor dem Planen fand die parallele Telefon-KI-Sitzung; nichts doppelt gebaut. Hörprobe mit Lina ersparte einen bezahlten Stimmtest.
- **Gebremst:** Zwei Sitzungen arbeiteten am selben Thema, ohne voneinander zu wissen (veraltetes E9, doppelte ADR-Nummer).
- **Ändern:** Vorschlag an Sirat (wäre ein ADR): ADR-Nummern erst beim Merge vergeben; je Thema nur eine Sitzung, die AP-Dateien schreibt. WIP-Limit: mehrere APs stehen weiter auf „in Arbeit“; Zeitbox nicht überschritten.

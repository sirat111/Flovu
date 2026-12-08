# AP-118 · Onboarding-Strecke: neues Restaurant aus einer Vorlage einrichten

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-12-08
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot); zieht Teile von Bauschritt 7 (Speisekarten-Digitalisierung) und FA-20 (Onboarding) vor
- **Entsteht Code?** ja — je Scheibe (siehe Übersicht unten)
- **Phase:** —
- **Rang:** 2.28 — Notwendigkeit: jedes neue Restaurant braucht Karte, Lieferzonen, Öffnungszeiten und Straßen; von Hand sind das je Kunde Stunden mit Fehlergefahr
- **Epic:** —
- **In Arbeit seit:** 2026-11-11 · **Fertig am:** 2026-12-08

## Ziel

> Als Betreiber will ich jedes neue Restaurant über dieselbe feste Strecke einrichten — erfassen, bestätigen lassen, prüfen, importieren, übergeben —, damit ich das nicht für jeden Kunden neu erfinde und keine Tipparbeit anfällt.

Ursprünglich war AP-118 nur der Import der Speisekarte (Sirat 2026-11-11 „Ja, mit Code“). Auf Sirats Wunsch (2026-11-11) wird daraus die ganze Strecke, der Import bleibt ihr Kern. Alle Restaurants liegen in **einer** Datenbank (Regel 1); „einrichten“ heißt: ein Restaurant anlegen und seine Daten genau dort hinein importieren.

**Die Strecke**

| # | Schritt | Wer / womit |
|---|---|---|
| 1 | Vorlage (leere Excel-Datei mit festen Blättern) | im Repo, nur erfundene Beispiele (AP-122) |
| 2 | Erfassen aus Flyer, PDF, Foto oder Website | Jarvis mit Skill „Karte erfassen“ (AP-123) |
| 3 | Klären und schriftlich bestätigen lassen (Preise, Allergene) | Sirat mit dem Kunden (AP-123, Q17) |
| 4 | In CSV umwandeln | Umwandler (AP-122) |
| 5 | Probelauf mit Fehlerliste | `pnpm onboard` ohne `--apply` (AP-120) |
| 6 | Einrichten: Restaurant, Karte, Lieferzonen, Öffnungszeiten, Straßen | `pnpm onboard --apply` (AP-119, AP-120, AP-121) |
| 7 | Abnahme mit Testbestellung | Sirat |
| 8 | Übergabe: erst jetzt die Einladung an den Inhaber | `pnpm onboard` bzw. `tenant:create --invite` |

Je Kunde ein Ordner außerhalb des Repos (z. B. `C:\Users\sirat\Kunden\<kunde>\`) mit Quelle, ausgefüllter Vorlage, Bestätigung und CSV-Dateien.

## Einordnung

- **Berührt:** Regel 1 (eine Datenbank), Regel 6 (je Lauf genau ein Restaurant), Regel 9 (die Tabelle ist eine Einmal-Quelle, danach gilt die Datenbank), [OFFEN] Q17 (Urheberschaft importierter Allergene), Q21 (Onboarding-Reihenfolge FA-20), Q57 (ODbL der Straßenliste), Q32/AP-088/AP-089 (vor dem ersten Kunden im Internet-Betrieb). Voraussetzung: AP-117 (fertig).
- **Business Brain:** keine Annahme berührt. Kundendaten bleiben außerhalb des Repos.
- **Nicht Teil:** Server im Internet und dessen Betrieb, Lesen von Fotos/PDF im Produkt selbst (Bauschritt 7), Tagesangebote, Mindestbestellwert ohne Getränke, Zusatzstoffe, Pfand, Bestätigung der Allergene durch den Inhaber im Inhaber-Bereich (eigenes Paket vor der KI-Allergenauskunft), Pflege der Beschreibung eines Gerichts (eigenes Paket).

## Scheiben

| Rang | AP | Scheibe | Code? |
|---|---|---|---|
| 2.281 | [AP-119](AP-119-speisekarte-import-kern.md) | Speisekarte importieren: CSV-Leser, Prüfregeln, Plan, Schreiben, Extras, Wahlgruppen, Sammel-Eintrag | ja — Sirat 2026-11-11 (AP-118) · fertig (geprüft) 2026-12-08 |
| 2.282 | [AP-120](AP-120-onboard-befehl.md) | Befehl `pnpm onboard`: Probelauf, Anlegen, Import, Einladung in einem Ablauf | ja — Sirat 2026-11-11 (AP-118) · fertig (geprüft) 2026-12-08 |
| 2.283 | [AP-121](AP-121-lieferzonen-zeiten-strassen-import.md) | Lieferzonen, Öffnungszeiten und Straßenliste der Orte mit importieren | ja — Sirat 2026-11-20 · fertig (geprüft) 2026-11-21 |
| 2.284 | [AP-122](AP-122-erfassungsvorlage-umwandler.md) | Erfassungsvorlage und Umwandler Excel → CSV | ja — Sirat 2026-12-08 · fertig (geprüft) 2026-12-08 |
| 2.285 | [AP-123](AP-123-skill-karte-erfassen.md) | Skill „Karte erfassen“ und Übergabe-Checkliste | nein (Operating System) — Sirat 2026-12-08 · fertig (geprüft) 2026-12-08 |

Reihenfolge: AP-119 zuerst (mit ihm wird der Pilot eingerichtet), dann AP-120 nach dem Merge von #128, dann AP-121, AP-122, AP-123 mit den Erfahrungen aus dem Piloten.

## Abnahmekriterien

- [x] Alle Scheiben `fertig (geprüft)`.
- [x] Ein zweites, erfundenes Restaurant wird vollständig über die Strecke eingerichtet, ohne einen Wert von Hand im Inhaber-Bereich einzutragen (geprüft: `pnpm demo:onboarding:throwaway`, von Sirat bestätigt 2026-12-08).
- [x] Keine Kundendaten im Repo, in Testdaten oder Commit-Texten (geprüft vor dem Push; die Werkzeuge lehnen Pfade in einem Repo ab).

## Entscheidungen

Entschieden 2026-11-11 (Sirat): CSV statt `.xlsx` im Produkt; Akteur „fluvo“ (System) plus Sammel-Eintrag `menu.imported`; Probe-Gericht der AP-117-Vorführung in einem eigenen Probe-Restaurant, das Pilot-Restaurant wird erst importiert, dann der Inhaber eingeladen; Beschreibung der Gerichte vorerst nicht importiert.

## Ergebnis

Ein neues Restaurant wird über Vorlage → Erfassen → Klären → Umwandeln → Probelauf → Einrichten mit Einladung eingerichtet, ohne Eintrag im Inhaber-Bereich. Offen bleiben die Rechtsfragen Q17 und Q100 und die Reihenfolge Q21.

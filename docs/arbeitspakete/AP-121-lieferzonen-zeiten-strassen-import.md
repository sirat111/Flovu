# AP-121 · Lieferzonen, Öffnungszeiten und Straßenliste mit importieren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-11-21
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-20
- **Phase:** Sichern
- **Rang:** 2.283 — Nutzen: jedes Restaurant hat 10–20 Lieferorte und neue Städte; ohne Import bleibt Handarbeit und die Adressvorschläge fehlen
- **Epic:** AP-118
- **In Arbeit seit:** 2026-11-20 · **Fertig am:** 2026-11-21

## Ziel

> Als Betreiber will ich Lieferzonen, Öffnungszeiten und die Straßen der Lieferorte im selben Ablauf einrichten, damit ein neues Restaurant nach `pnpm onboard` sofort Bestellungen annehmen kann.

Zwei weitere CSV-Dateien (`lieferzonen.csv`: Ortsteil, PLZ, Mindestbestellwert, Gebühr, Lieferzeit; `oeffnungszeiten.csv`: Tag, Von, Bis, Ausnahmen) laufen durch dieselben Regeln wie im Inhaber-Bereich. Die Straßenliste kommt aus [AP-173](AP-173-strassenliste-einspielen.md); hier wird nur noch darauf verwiesen.

**Vorführung:** Ein erfundenes Restaurant mit drei Orten in einer neuen Stadt wird eingerichtet; in der Annahme erscheinen die Zonen beim Namen und die Straßen als Vorschläge.

## Einordnung

- **Berührt:** ADR 0053 (Zone = Ortsteil mit einer PLZ), ADR 0029 (Straßenliste, Wartungseingang), Q57 (ODbL), Q47 (Fehlpflege abfangen), AP-035 (Aktualisierung der Straßenliste).
- **Business Brain:** keine Annahme berührt.
- **Nicht Teil:** Mindestbestellwert ohne Getränke, Feiertagskalender (Ausnahmen werden einzeln mit Datum geführt).

## Abnahmekriterien

- [x] Lieferzonen und Öffnungszeiten werden über dieselben Kern-Befehle wie im Inhaber-Bereich angelegt, alles oder nichts, mit Fehlerliste im Probelauf. — geprüft (DB-Tests, Probelauf mit den Vorlagen über `--dir` und über die Leitung)
- [x] Zwei-Tenant-Test für Zonen und Öffnungszeiten. — geprüft (Kern und Befehlsebene)
- [x] `pnpm check` grün. — geprüft als `pnpm check:throwaway` (Arbeitsordner ohne Umgebungsdatei)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zuschnitt, Netzwerkzugriff nur im Werkzeug |
| 2 | `tdd-guide` + Skill `fluvo-multi-tenant` | Tests zuerst |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Formate der zwei Dateien und Prüfregeln.
2. Schreiben über die Kern-Befehle der Zonen- und Zeitenpflege.
3. Straßen: Verweis auf den Befehl aus AP-173 in der Anleitung.

## Arbeitszyklus

- [x] 1 · Planen — Plan des `planner` liegt vor; Freigabe von Sirat an Jarvis übertragen, freigegeben 2026-11-20
- [x] 2 · Testen zuerst — Tests je Schritt vor dem Code geschrieben, rot belegt (fehlende Exporte bzw. fehlendes Verhalten)
- [x] 3 · Bauen — `pnpm check:throwaway` grün, keine Hook-Blockade
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer` ohne Vorwissen; Blocker: keine; Kleinigkeiten nachgebessert und erneut geprüft
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün · `pnpm audit --prod` ohne Fund · keine Geheimnisse, kein Kundenname im Diff
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-21 (lokal: Probelauf, Anlegen mit Einladung, Zonen und Zeiten im Inhaber-Bereich); gemergt mit #261

## Braucht von Sirat

- Nichts mehr.

## Ergebnis

`pnpm onboard` liest zusätzlich `lieferzonen.csv` und `oeffnungszeiten.csv` (beide optional) und legt Zonen und Zeiten in derselben Transaktion wie Karte und Kontakt an. Ordner, Leitung (`--stdin`) und Packer tragen sieben Dateien. Formate und Meldungen: `docs/entwicklung.md`, Abschnitt `pnpm onboard`; Entscheidung: ADR 0057, Nachtrag 2026-11-20. Vorlagen mit erfundenen Zeilen: `docs/vorlagen/speisekarte-import/`.

**Vier Festlegungen, von Sirat bestätigt am 2026-11-21** (jede sitzt an einer Stelle im Code):

1. Leere Lieferzeit = keine Angabe, kein Standardwert.
2. Zeile „Feiertag“ wird nicht übernommen, nur als Hinweis gemeldet; datierte Ausnahmen gehören nicht in die Datei.
3. Hat das Restaurant schon eine aktive Zone oder ein aktives Öffnungsfenster, bricht der Import ab.
4. Zonen und Zeiten nur zusammen mit dem Karten-Import in eine leere Karte.

**Ungeprüft:** Lauf gegen den Server (`--stdin` über ssh); Verknüpfungs-Tests laufen nur unter Linux (CI).

**Offene Reste:** Ortsteile, die sich nur durch doppelte Leerzeichen unterscheiden, gelten im Kern als verschieden (Bestand, auch von Hand). Ein älterer Server lehnt eine Zeile mit den zwei neuen Dateien ab: erst ausliefern, dann nutzen. Der Probelauf meldet eine Uhrzeit außerhalb des Zeitrasters nicht; das lehnt erst `--apply` ab.

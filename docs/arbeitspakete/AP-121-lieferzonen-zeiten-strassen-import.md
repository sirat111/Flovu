# AP-121 · Lieferzonen, Öffnungszeiten und Straßenliste mit importieren

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.283 — Nutzen: jedes Restaurant hat 10–20 Lieferorte und neue Städte; ohne Import bleibt Handarbeit und die Adressvorschläge fehlen
- **Epic:** AP-118
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich Lieferzonen, Öffnungszeiten und die Straßen der Lieferorte im selben Ablauf einrichten, damit ein neues Restaurant nach `pnpm onboard` sofort Bestellungen annehmen kann.

Zwei weitere CSV-Dateien (`lieferzonen.csv`: Ortsteil, PLZ, Mindestbestellwert, Gebühr, Lieferzeit; `oeffnungszeiten.csv`: Tag, Von, Bis, Ausnahmen) laufen durch dieselben Regeln wie im Inhaber-Bereich. Für neue PLZ holt `tools/osm-streets` die Straßen, `importStreets` legt sie in die gemeinsame Straßenliste.

**Vorführung:** Ein erfundenes Restaurant mit drei Orten in einer neuen Stadt wird eingerichtet; in der Annahme erscheinen die Zonen beim Namen und die Straßen als Vorschläge.

## Einordnung

- **Berührt:** ADR 0053 (Zone = Ortsteil mit einer PLZ), ADR 0029 (Straßenliste, Wartungseingang), Q57 (ODbL), Q47 (Fehlpflege abfangen), AP-035 (Aktualisierung der Straßenliste).
- **Business Brain:** keine Annahme berührt.
- **Nicht Teil:** Mindestbestellwert ohne Getränke, Feiertagskalender (Ausnahmen werden einzeln mit Datum geführt).

## Abnahmekriterien

- [ ] Lieferzonen und Öffnungszeiten werden über dieselben Kern-Befehle wie im Inhaber-Bereich angelegt, alles oder nichts, mit Fehlerliste im Probelauf.
- [ ] Straßen neuer PLZ werden geholt und importiert, ohne Kundenadressen zu senden; vorhandene PLZ werden nicht doppelt geholt.
- [ ] Zwei-Tenant-Test für Zonen und Öffnungszeiten.
- [ ] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zuschnitt, Netzwerkzugriff nur im Werkzeug |
| 2 | `tdd-guide` + Skill `fluvo-multi-tenant` | Tests zuerst |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Formate der zwei Dateien und Prüfregeln.
2. Schreiben über die Kern-Befehle der Zonen- und Zeitenpflege.
3. Straßen je neuer PLZ über `tools/osm-streets` und `importStreets`.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage (angefragt 2026-11-11).

## Ergebnis

—

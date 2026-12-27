# AP-NNN · Kurztitel

<!-- Nummer aus `pnpm number ap`. Aus den Kopfzeilen entsteht die Übersicht (`pnpm backlog`): alle Felder ausfüllen, Namen nicht ändern. Diese Zeile beim Anlegen löschen. -->

- **Status:** vorgeschlagen | freigegeben | in Arbeit | blockiert | fertig (geprüft) | verworfen
- **Angelegt:** JJJJ-MM-TT · **Zuletzt geändert:** JJJJ-MM-TT
- **Herkunft:** Auftrag Sirat | Vorschlag Jarvis
- **Roadmap-Schritt:** z. B. R1, 0b, 1 …
- **Entsteht Code?** nein | ja — von Sirat angesagt am JJJJ-MM-TT
- **Phase:** — | Planen | Testen zuerst | Bauen | Prüfen | Verifizieren | Sichern
- **Rang:** N — Halbsatz: Nutzen | Risiko | Notwendigkeit (ADR 0018)
- **Epic:** — | AP-NNN (wenn dieses AP eine Scheibe eines größeren Vorhabens ist)
- **In Arbeit seit:** — | JJJJ-MM-TT · **Fertig am:** — | JJJJ-MM-TT

## Ziel

> Als [Rolle] will ich [Ziel], damit [Nutzen].

Ein bis zwei Sätze: Was ist danach anders, und wofür ist das gut? Klein halten — wenige Arbeitstage (INVEST). Größer: als Epic führen und in Scheiben zerlegen.

**Vorführung** (nur bei Code): Was Sirat am Ende selbst sieht oder ausprobiert — …

## Einordnung

- **Berührt:** [FEST] … · [STACK] … · [OFFEN] Qn … (oder „nichts")
- **Business Brain:** Annahme(n) mit Status, belegende Seite(n) — z. B. A11b `[Validated]`, `Preismodell fluvo`
- **Nicht Teil dieses Pakets:** …

## Abnahmekriterien

Prüfbar formuliert. Jedes wird am Ende einzeln abgehakt.

- [ ] …
- [ ] …

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | | |

## Schritte

Kurz. Bei größeren Paketen vom `planner` erzeugt.

1. …

## Arbeitszyklus

Nur bei Paketen mit Code. Reihenfolge ist verbindlich; jede Zeile wird beim Übergang abgehakt und bekommt einen Halbsatz Beleg. Bei Paketen ohne Code diesen Abschnitt löschen und `Phase` auf `—` lassen.

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: betroffene Tests · Sicherheit · volle Kette grün am Pull Request …
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Entscheidungen, Zugänge, Geräte, Zahlen — mit Datum, wann angefragt.

## Ergebnis

Wird beim Abschluss ausgefüllt, knapp (Funde je ein Halbsatz, keine Erzählung der Prüfrunden): Was ist entstanden (Dateien, ADRs), was wurde geprüft und wie, was bleibt offen, welche Folge-Pakete ergeben sich. Aufträge für den Business Brain (dort führt Sirat sie aus) hier ausformulieren.

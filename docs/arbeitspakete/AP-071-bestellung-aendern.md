# AP-071 · Angelegte Bestellung ändern

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (Scheibe 11 aus Epic AP-060, Datei angelegt 2026-11-05)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** —
- **Rang:** 2.8935 — Nutzen: Ohne diese Scheibe heißt jede Änderung stornieren und neu aufnehmen; Sirat 2026-11-05: vor „Ohne“ (AP-075)
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich eine angelegte Bestellung ändern, wenn der Kunde nochmal anruft, damit ich nicht stornieren und neu aufnehmen muss und im Protokoll steht, was sich geändert hat.

Der Server kann das schon (`POST /api/orders/:id/amend`, neue Fassung statt Überschreiben). In der App fehlt der Weg: Stornieren und Adresse nachtragen gibt es, Positionen ändern nicht. Vorlage ist der Bearbeiten-Modus im Prototyp (AP-042).

**Vorführung:** Eine Lieferung in der Übersicht öffnen, ein Gericht tauschen, die Summe kommt neu vom Server, speichern. Der Verlauf auf „Heute“ zeigt die Änderung mit alter und neuer Summe.

## Einordnung

- **Berührt:** [FEST] Regel 4, 5, 7, 8 · ADR 0006 (Kontakt bleibt unveränderlich), ADR 0022 (Fassungen), ADR 0043, ADR 0044 · FA-11 · L62, L63, L64 aus AP-060
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** „Geänderten Bon drucken“ und „Fahrer-Bon neu drucken?“ (L65, L66; kommen mit dem Druck-Modul AP-087), Zeit umstellen ([AP-073](AP-073-zeitwahl-handbestellung.md)), Storno (gebaut in AP-066)

## Abnahmekriterien

- [ ] Positionen einer offenen Bestellung lassen sich in der App ändern und die Bestellart wechseln; es entsteht eine neue Fassung, Status bleibt `received`.
- [ ] Summen nur vom Server; alte Summe verschwindet sofort nach jeder Änderung.
- [ ] Liegt die Summe unter dem Mindestwert, warnt die App und speichert trotzdem (FA-11).
- [ ] Adresse einer Lieferung lässt sich ändern, nicht nur fehlende Angaben nachtragen (Server-Lücke L63); Notiz lässt sich ändern (L64).
- [ ] Doppeltipp und verlorene Antwort erzeugen genau eine Fassung; Zwei-Tenant-Test für jede neue Route.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt; axe hell und dunkel.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, Skills `fluvo-core-domain`, `fluvo-design-system` | Plan, Wiederverwendung des Positionsblatts |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `tenant-isolation-guard`, `database-reviewer` | Prüfung ohne Vorwissen |
| 4 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Nichts vor dem Bau. Vorführung gesammelt nach der Kette.

## Ergebnis

—

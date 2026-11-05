# AP-071 · Angelegte Bestellung ändern

- **Status:** freigegeben (gebaut und verifiziert; Vorführung gesammelt nach der Kette)
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (Scheibe 11 aus Epic AP-060, Datei angelegt 2026-11-05)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** Sichern
- **Rang:** 2.8935 — Nutzen: Ohne diese Scheibe heißt jede Änderung stornieren und neu aufnehmen; Sirat 2026-11-05: vor „Ohne“ (AP-075)
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich eine angelegte Bestellung ändern, wenn der Kunde nochmal anruft, damit ich nicht stornieren und neu aufnehmen muss und im Protokoll steht, was sich geändert hat.

Der Server kann das schon (`POST /api/orders/:id/amend`, neue Fassung statt Überschreiben). In der App fehlt der Weg: Stornieren und Adresse nachtragen gibt es, Positionen ändern nicht. Vorlage ist der Bearbeiten-Modus im Prototyp (AP-042).

**Vorführung:** Eine Lieferung in der Übersicht öffnen, ein Gericht tauschen, die Summe kommt neu vom Server, speichern. Die Bestätigung zeigt „Summe alt → neu“, der Verlauf auf „Heute“ zeigt „Geändert (Fassung 2)“, ohne Betrag (ADR 0048 §7).

## Einordnung

- **Berührt:** [FEST] Regel 4, 5, 7, 8 · ADR 0006 (Kontakt bleibt unveränderlich), ADR 0022 (Fassungen), ADR 0043, ADR 0044 · FA-11 · L62, L63, L64 aus AP-060
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** „Geänderten Bon drucken“ und „Fahrer-Bon neu drucken?“ (L65, L66; kommen mit dem Druck-Modul AP-087), Zeit umstellen ([AP-073](AP-073-zeitwahl-handbestellung.md)), Storno (gebaut in AP-066)

## Abnahmekriterien

- [x] Positionen einer offenen Bestellung lassen sich in der App ändern und die Bestellart wechseln; es entsteht eine neue Fassung, Status bleibt `received`.
- [x] Summen nur vom Server; alte Summe verschwindet sofort nach jeder Änderung.
- [x] Liegt die Summe unter dem Mindestwert, warnt die App und speichert trotzdem (FA-11).
- [x] Adresse einer Lieferung lässt sich ändern, nicht nur fehlende Angaben nachtragen (Server-Lücke L63); Notiz lässt sich ändern (L64).
- [x] Doppeltipp und verlorene Antwort erzeugen genau eine Fassung; Zwei-Tenant-Test für jede neue Route.
- [x] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt; axe hell und dunkel.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün (beides erfüllt); Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, Skills `fluvo-core-domain`, `fluvo-design-system` | Plan, Wiederverwendung des Positionsblatts |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `tenant-isolation-guard`, `database-reviewer` | Prüfung ohne Vorwissen |
| 4 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Plan von `planner` (2026-11-05), acht Schritte: Adressänderung belegen; `changeOrderNote`; Zettel aus der Bestellung bauen; Ändern-Ansicht; Bestellart; Adresse; Notiz-Blatt; e2e und Abgleich.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner`; Sirat 2026-11-05: Kette ohne weitere Freigabe
- [x] 2 · Testen zuerst — rot aus dem richtigen Grund: Notiz-Schema, Kern und Route, Zettel, Fassungsprüfung, Ansagen. Nicht sauber: Ein Teil der Ansichts-Tests und alle e2e-Fälle liefen erst nach der Umsetzung. Adressänderung war sofort grün, also Beleg statt Lücke
- [x] 3 · Bauen — eigene Ansicht `apps/web-staff/src/amend/`, Befehl `changeOrderNote`, `expected_revision`; keine Migration
- [x] 4 · Prüfen — `code-reviewer` (zweimal), `react-reviewer`, `a11y-architect`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard` ohne Vorwissen; Blocker: keine. Behoben: gewählter Reiter nur per Farbe; Summe und Mindestwert nicht angesagt; 320 px ungeprüft; zwei Geräte überschrieben sich still
- [x] 5 · Verifizieren — `pnpm check` grün (5430 Unit/Web, 1926 DB), `pnpm test:e2e` 527 grün, `security-reviewer` ohne Blocker und Muss; Zwei-Tenant-Test für Route und Befehl
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Vorführung gesammelt nach der Kette. Dabei bestätigen oder ändern:

- Der Verlauf zeigt keine Beträge (ADR 0048 §7). Mit Beträgen wäre das ein Nachtrag zum ADR.
- Nach einer fremden Änderung gibt es nur „Aktuellen Stand laden“ oder „Abbrechen“, kein „trotzdem speichern“.
- Beim Ändern entfällt ein Gesamtpreis von Hand; die Ansicht sagt das vor dem Speichern.

## Ergebnis

Stand 2026-11-05: gebaut und verifiziert. Nachtrag in ADR 0022 (`changeOrderNote`, `expected_revision`).

**Nur am Gerät prüfbar:** Zurück-Geste, Bildschirmtastatur, Vorleser, 200 % Zoom, Kontrastdesign.

**Offen:**

- Notiz und Adress-Nachtrag prüfen keine Fassung; zwei Geräte können nacheinander die Notiz ändern, beide stehen als Ereignis im Log.
- Ohne Adressänderung friert `amendOrder` die Gebühr ein, die Vorschau rechnet die aktuelle. Das fällt nur auf, wenn sich der Zonenpreis geändert hat; die Bestätigung zeigt den echten Betrag.
- Das Logo beim Ändern kommt mit AP-085.
- Bewusst nicht gebaut: Rollen-Gate für Fahrer (kein Fahrer im Piloten), Ausnahme außerhalb des Liefergebiets (FA-11-T20), geänderter Bon.

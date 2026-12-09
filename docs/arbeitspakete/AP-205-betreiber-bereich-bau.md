# AP-205 · Betreiber-Bereich bauen: Zugang, Vertrag, Rechnungsdaten (Epic)

- **Status:** in Arbeit
- **Angelegt:** 2026-12-08 · **Zuletzt geändert:** 2026-12-08
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — je Scheibe; S1 von Sirat angesagt am 2026-12-08
- **Phase:** Planen
- **Rang:** 5.51 — Nutzen: Gerüst für Abrechnung und Marge steht, bevor die ersten KI-Bestellungen kommen
- **Epic:** —
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** —

## Ziel

> Als Betreiber will ich einen eigenen, geschützten Bereich mit Kundenliste, Vertrag und Rechnungsdaten je Kunde, damit die Abrechnung später nur noch Zahlen ergänzen muss.

Erster Bau-Abschnitt aus dem [Konzept](../konzept/betreiber-bereich.md) und [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md). Sirat hat am 2026-12-08 entschieden, nicht auf das Voice-Modul zu warten. Provision, Kosten und Marge bleiben bis dahin leer.

**Vorführung:** je Scheibe, siehe Tabelle.

## Einordnung

- **Berührt:** [FEST] Regel 6 (zugestimmte Ausnahmen: Betreiber-Zugang, Preisliste, Konto, Protokoll ohne `tenant_id`), Regel 8 · [STACK] ADR 0069 · [OFFEN] Q98, Q112, Q114
- **Business Brain:** A31 `[Entschieden]`, Akzeptanz beim Wirt `[Unvalidated]`; Seite `Preismodell fluvo`
- **Nicht Teil dieses Epics:** Abrechnungszeilen, Monatsblatt, PDF und CSV, Kosten und Marge, Kostensatz-Datei, Messung Voice und WhatsApp, Freischaltung aus dem Vertrag ([FEST] Nr. 5, braucht `architect`), Notizen, Startseite mit Kacheln

## Scheiben

| # | Paket | Inhalt | Vorführung |
|---|---|---|---|
| S1 | [AP-206](AP-206-betreiber-zugang-datenbank.md) | Datenbank-Zugang `fluvo_operator`, erste Betreiber-Tabellen, `withOperator`, Regeln nachziehen | Zugriff auf Bestellungen wird von der Datenbank abgelehnt |
| S2 | folgt | Anmeldung mit Passwort und zweitem Faktor, Befehle auf dem Server, App-Hülle `apps/web-operator` | Konto anlegen, anmelden, Sperre, abmelden |
| S3 | folgt | Kundenliste, Preisliste, Vertrag mit Verlauf | Vertrag aus der Preisliste ableiten, zweite Fassung anlegen |
| S4 | folgt | Rechnungsdaten je Kunde | Daten pflegen; Protokoll und Log ohne Inhalte |

Reihenfolge S1 → S2 → S3 → S4. S3 und S4 sind nach S2 voneinander unabhängig.

## Abnahmekriterien

- [ ] S1 bis S4 sind einzeln vorgeführt und von Sirat bestätigt
- [ ] ADR 0070 „Betreiber-Zugang“ liegt vor und ist angenommen
- [ ] Die Annahme am Tablet läuft unverändert
- [ ] Nichts schaltet ein Modul frei; `hasEntitlement` ist unverändert
- [ ] Roadmap Schritt 7 nennt den Betreiber-Bereich statt „Stripe Meters“

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zerlegung (erledigt 2026-12-08) |
| 2 | `architect` | ADR 0070: Erreichbarkeit, Sitzungen, Geheimnis des zweiten Faktors |
| 3 | je Scheibe | siehe Scheiben-Paket |

## Schritte

1. Sirat gibt Plan und S1 frei.
2. Fragen unten klären, `architect` schreibt ADR 0070 (parallel zu S1).
3. S1 bis S4 nacheinander im Arbeitszyklus.

## Arbeitszyklus

Läuft je Scheibe im Scheiben-Paket.

- [x] 1 · Planen — Plan vom `planner` liegt vor (2026-12-08), **Sirat hat freigegeben** am 2026-12-08

## Braucht von Sirat

- Erreichbarkeit: eigener Rechnername, Pfad unter der bestehenden Adresse oder nur per Tunnel — vor S2, angefragt 2026-12-08
- Woher der Bereich die Restaurants kennt: Leserecht auf die Restaurant-Tabelle oder eigener Kundeneintrag — vor S3, angefragt 2026-12-08
- Sitzungen im Speicher (nach jedem Einspielen neu anmelden) oder als weitere Tabelle ohne Restaurant-Zuordnung — vor S2, angefragt 2026-12-08
- Zweiter Faktor einrichten: Schlüssel als Text oder QR-Code (neue Abhängigkeit) — vor S2, angefragt 2026-12-08
- Welches laufende Code-Paket pausiert (Kanban, höchstens ein Bau-Platz)

## Ergebnis

Offen.

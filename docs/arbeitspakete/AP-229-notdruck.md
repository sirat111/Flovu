# AP-229 · Notdruck: Bon auch ohne Quittieren

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Scheibe S5 aus Epic AP-087; Sirat 2026-12-14: „Ja, so planen“ (erst Notdruck, dann Live-Meldung AP-067)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.99595 — Risiko: ohne ihn bleibt eine KI-Bestellung liegen, die niemand quittiert; Pflicht vor echten Anrufen
- **Epic:** AP-087
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Küche will ich den Bon einer KI-Bestellung auch dann bekommen, wenn niemand am Tablet quittiert, damit kein Gast umsonst wartet.

Heute druckt der Bon einer KI-Bestellung erst nach dem Quittieren. Künftig druckt der Server ihn nach 2 Minuten trotzdem, mit deutlichem Hinweis.

**Vorführung:** Eine KI-Bestellung kommt über das Vorführ-Kommando herein, niemand quittiert, nach der Frist zeigt die Bon-Vorschau den Balken „NICHT QUITTIERT“ und die Zeit, die die KI genannt hat.

## Einordnung

- **Berührt:** [FEST] Regeln 2, 4, 6, 7 · [ADR 0010](../decisions/0010-bon-nach-quittierung-hier-essen-raus.md) (2 Minuten, entschieden) · [FA-06](../konzept/anwendungsfaelle/FA-06-bon-druck.md) 2a · K3-Merkmal „unquittiert gedruckt“
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Ton und Live-Anzeige am Tablet (AP-067), Druck ohne Internet (Q8)
- **Grenze:** Ist kein Drucker eingerichtet oder erreichbar, hilft der Notdruck nicht.

## Abnahmekriterien

- [ ] Nach 2 Minuten ohne Quittieren druckt der Bon genau einmal, mit „NICHT QUITTIERT“ und der Zeit der KI (Uhr hereingereicht)
- [ ] Eigenes Ereignis `order.printed_unacknowledged`; der Status der Bestellung bleibt unverändert
- [ ] Spätes oder gleichzeitiges Quittieren erzeugt keinen zweiten Bon
- [ ] Eine stornierte oder quittierte Bestellung löst keinen Notdruck aus
- [ ] Nach einem Neustart des Servers holt der Takt Versäumtes nach
- [ ] Die Annahme zeigt „unquittiert gedruckt“; Quittieren bleibt danach möglich
- [ ] Fehlender oder gestörter Drucker wird gemeldet, nicht verschluckt
- [ ] Zwei-Tenant-Test; kein Personendatum im Log; `pnpm check` grün; Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, `fluvo-printing` | Plan, Zeitgeber im Server, Merkmal und Ereignis |
| 2 | `tdd-guide`, `fluvo-core-domain` | Tests zuerst |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `react-reviewer` | Prüfung ohne Vorwissen |

## Schritte

Folgt vom `planner`, sobald ein Bau-Platz frei ist. Beginnt erst nach den laufenden Teilen von AP-221 (Migrationen) und AP-210 V4.5b.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Planfreigabe und Code-Ansage, sobald ein Bau-Platz frei ist.

## Ergebnis

—

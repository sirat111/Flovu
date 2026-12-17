# AP-229 · Notdruck: Bon auch ohne Quittieren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-16
- **Herkunft:** Scheibe S5 aus Epic AP-087; Sirat 2026-12-14: „Ja, so planen“ (erst Notdruck, dann Live-Meldung AP-067)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-16
- **Phase:** Sichern
- **Rang:** 2.99595 — Risiko: ohne ihn bleibt eine KI-Bestellung liegen, die niemand quittiert; Pflicht vor echten Anrufen
- **Epic:** AP-087
- **In Arbeit seit:** 2026-12-16 · **Fertig am:** 2026-12-16

## Ziel

> Als Küche will ich den Bon einer KI-Bestellung auch dann bekommen, wenn niemand am Tablet quittiert, damit kein Gast umsonst wartet.

Heute druckt der Bon einer KI-Bestellung erst nach dem Quittieren. Künftig druckt der Server ihn nach 2 Minuten trotzdem, mit deutlichem Hinweis.

**Vorführung:** Eine KI-Bestellung kommt über das Vorführ-Kommando herein, niemand quittiert, nach der Frist zeigt die Bon-Vorschau den Balken „NICHT QUITTIERT“ und die Zeit, die die KI genannt hat.

## Einordnung

- **Berührt:** [FEST] Regeln 2, 4, 6, 7 · [ADR 0010](../decisions/0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md) (2 Minuten, entschieden) · [FA-06](../konzept/anwendungsfaelle/FA-06-bon-druck.md) 2a · K3-Merkmal „unquittiert gedruckt“
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Ton und Live-Anzeige am Tablet (AP-067), Druck ohne Internet (Q8)
- **Grenze:** Ist kein Drucker eingerichtet oder erreichbar, hilft der Notdruck nicht.
- **WIP-Vermerk:** Sirat hat am 2026-12-16 angesagt, dieses Paket und [AP-067](AP-067-live-meldung.md) parallel in zwei eigenen Sitzungen zu bauen; damit liegen bewusst mehr als zwei Pakete gleichzeitig `in Arbeit` (ADR 0018).
- **Parallel:** AP-067 baut gegen das Ereignis `order.printed_unacknowledged` aus diesem Paket; der Name bleibt.

## Abnahmekriterien

- [x] Nach 2 Minuten ohne Quittieren druckt der Bon genau einmal, mit „NICHT QUITTIERT“ und der Zeit der KI (Uhr hereingereicht)
- [x] Eigenes Ereignis `order.printed_unacknowledged`; der Status der Bestellung bleibt unverändert
- [x] Spätes oder gleichzeitiges Quittieren erzeugt keinen zweiten Bon
- [x] Eine stornierte oder quittierte Bestellung löst keinen Notdruck aus
- [x] Nach einem Neustart des Servers holt der Takt Versäumtes nach
- [x] Die Annahme zeigt „unquittiert gedruckt“; Quittieren bleibt danach möglich
- [x] Fehlender oder gestörter Drucker wird gemeldet, nicht verschluckt
- [x] Zwei-Tenant-Test; kein Personendatum im Log; `pnpm check:throwaway` grün am 2026-12-16
- [x] Sirat hat die Vorführung bestätigt am 2026-12-16

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, `fluvo-printing` | Plan, Zeitgeber im Server, Merkmal und Ereignis |
| 2 | `tdd-guide`, `fluvo-core-domain` | Tests zuerst |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `react-reviewer`, `a11y-architect`, `compliance-guard` | Prüfung ohne Vorwissen |

## Schritte

Plan des `planner` vom 2026-12-16, von Jarvis am Code nachgeprüft. Ein Zweig, drei Schritte, ein Pull Request.

1. **Ereignis und Kern-Befehl:** `order.printed_unacknowledged` (Akteur System, leere Payload). Ein neuer Kern-Befehl sperrt die Bestellung und prüft: offen, nicht quittiert, noch nicht notgedruckt, mindestens 2 Minuten und höchstens 60 Minuten alt.
2. **Takt, Druckauftrag, Balken:** Das Druck-Modul sucht alle 5 Sekunden je Restaurant nach Fälligem. Ein Handler auf das Ereignis legt den Erstdruck an (`triggered_by = 'timeout'`). Der Bon trägt „NICHT QUITTIERT“ und „ca. N Min (KI)“.
3. **Anzeige und Vorführung:** Feld `printed_unacknowledged` in der offenen Liste, Hinweis „unquittiert gedruckt“ in der Zeile, `pnpm demo` erweitert.

Festlegungen:

- **Keine Migration.** Das Merkmal wird aus dem Ereignis abgeleitet; keine Überschneidung mit AP-067.
- **Vorbestellungen** zählen mit, die Frist läuft ab Eingang (ADR 0010, FA-06 1b).
- **Kein Drucker eingerichtet:** kein Ereignis, weil „gedruckt“ unwahr wäre; stattdessen eine Meldung je Vorfall. Drucker aus oder Papier leer: Der Auftrag wartet, der vorhandene Druck-Wächter meldet ihn.
- **Kein zweiter Bon nach Artwechsel:** Der heutige Schlüssel schützt nicht, wenn eine notgedruckte Abholung zur Lieferung wird und danach jemand quittiert. Der Quittier-Handler prüft deshalb, ob es schon einen Erstdruck gibt.
- **Balken** auf beiden Liefer-Exemplaren; er entfällt, wenn vor dem Abholen durch den Drucker noch quittiert wird.
- **Doku:** Nachträge zu ADR 0010 und ADR 0056 Punkt 5, kein neuer ADR.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-16
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 70 Datenbank-, 24 Einheits- und Oberflächentests (Ereignis, Befehl, Takt und Balken fehlten)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch die sieben Prüfer aus Zeile 3 (ohne Vorwissen), Korrekturen erneut geprüft, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-16 (18297 Einheits-, 7145 Datenbank-Tests), vier Browser-Testdateien grün (91 Tests); `pnpm audit --prod`: eine mittlere Meldung zu `semver` in Fastify, nicht aus diesem Paket
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-16; Übergabe, Doku und Skills nachgezogen

## Braucht von Sirat

Außerhalb der Öffnungszeit ausliefern und den Bon am echten Drucker ansehen. Gemergt als [Flovu#343](https://github.com/sirat111/Flovu/pull/343).

Mit der Planfreigabe am 2026-12-16 entschieden:

1. **Nachholen nach einem Ausfall:** höchstens 60 Minuten alte Bestellungen drucken noch von selbst; ältere bleiben in der Übersicht unter „Quittieren“ sichtbar.
2. **Nachdruck nach einem Notdruck:** erst quittieren, dann nachdrucken, wie heute.

## Ergebnis

Quittiert 2 Minuten niemand, druckt der Server den Bon trotzdem, mit „NICHT QUITTIERT“ und der Zeit der KI. Die Übersicht zeigt „unquittiert gedruckt“, sobald der Drucker bestätigt hat; die Jetzt-Leiste bietet dann „Nachträglich quittieren“ an. Regeln im Einzelnen: Nachtrag 2026-12-16 zu [ADR 0010](../decisions/0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md).

**Folgt aus „erst quittieren, dann nachdrucken“:** Auch der geänderte Bon und der Pflicht-Hinweis („Fahrer-Bon neu drucken?“) warten auf das Quittieren. Die App sagt das, statt einen Knopf anzubieten, den der Server ablehnt.

**Bei der Prüfung gefunden und behoben:** Der Bon blieb nach einem Druckertausch am alten Drucker liegen; nach verlorener Bestätigung und Wechsel der Bestellart kam ein zweiter Satz; die Übersicht sagte „gedruckt“, bevor der Drucker bestätigt hatte.

**Bekannte Grenzen:**

- **Ausliefern außerhalb der Öffnungszeit:** Eine noch nicht neu geladene App lehnt die Liste mit dem neuen Feld ab.
- Die Anzeige aktualisiert sich nicht von selbst und es gibt keinen Ton; beides kommt mit [AP-067](AP-067-live-meldung.md).
- Ohne eingerichteten Drucker kommt eine Meldung je Vorfall, im Laden steht es nur im Detailblatt.
- Meldet der Drucker einen Fehler, druckt der Bon nicht von selbst neu. Er ist gemeldet; nach dem Quittieren geht der Nachdruck unter „Heute“.
- Nach einem Ausfall über 60 Minuten steht nur im Server-Log, wie viele Bestellungen nicht mehr von selbst drucken.
- Der Takt prüft ein Restaurant nach dem anderen (rund 12 ms je Restaurant); bei sehr vielen Restaurants muss er anders arbeiten.

**Ungeprüft:** Druck am echten Drucker, Vorlesen mit NVDA oder TalkBack, Graustufen am Tablet.

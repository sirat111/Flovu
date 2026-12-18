# AP-239 · Anrufmanager KI V3c-b: Notfall-Agent je Restaurant

- **Status:** in Arbeit
- **Angelegt:** 2026-12-17 · **Zuletzt geändert:** 2026-12-18
- **Herkunft:** Auftrag Sirat (2026-12-17: V3c in eigener Sitzung starten); bis 2026-12-18 als AP-235 geführt, umnummeriert
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-17 („Ja, beide freigeben“)
- **Phase:** Bauen — wartet auf Aufsetzen (nach AP-230 S1 und V6)
- **Rang:** 2.995972 — Risiko: fällt unser Server aus, legt Retell sonst auf und der Anruf ist verloren; Pflicht vor echten Anrufen
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-17 · **Fertig am:** —

## Ziel

> Als Anrufer will ich auch dann einen Menschen erreichen, wenn der Server von flovu nicht antwortet, damit kein Anruf verloren geht.

Je Restaurant gibt es einen zweiten Retell-Agenten mit der Rolle `fallback`. Er hängt fest an jeder Nummer, sagt den KI-Satz (S16) und stellt kalt per SIP REFER zur zweiten Nummer durch; klappt das nicht, sagt er S15. Er braucht keinen Server und hat keine Werkzeuge. `syncAgent` erzeugt und prüft ihn wie den Bestell-Agenten (K22, K24). Ändert sich die zweite Nummer, wird er nachgezogen. Hebt er ab, ohne dass der Webhook ihn gewählt hat, geht eine Meldung an Sirat (E20, E22, K18).

**Vorführung:** Demo-Abschnitt baut für ein erfundenes Restaurant beide Agenten aus der Vorlage, zeigt den Notfall-Ablauf (S16 mit Namen, Durchstellen per `sip_refer`, S15 bei Fehlschlag) und hakt die Prüfliste ab; Nummer ändern → „muss neu abgeglichen werden“, Bestell-Agent unverändert; Notfall-Agent hebt ohne Webhook-Entscheidung ab → genau eine Meldung. Kein echter Retell-Aufruf.

## Einordnung

- **Berührt:** Regel 8, 9, 10 · [FEST 14] KI-Ansage · [FEST 21] Minuten des Notfall-Agenten zuordnen · ADR 0067 (E6/E20/E22) · ADR 0068 (Vorlage) · Nachtrag ADR 0060 (`server.voice_webhook_fallback`) · [OFFEN] Q4 (zweite Nummer, seit 2026-12-17 Pflicht), Q121 (AVV: zweite Nummer liegt dauerhaft bei Retell)
- **Business Brain:** A11/A11b `[Unvalidated]`
- **Nähte:** zweite Nummer `readTenantTransferPhone` aus [AP-230](AP-230-voice-vor-echten-gaesten.md) S1. Rolle `fallback` und Entscheidungs-Register aus [AP-240](AP-240-voice-vor-dem-abheben.md).
- **Konflikt:** Die Prüfregel `phone_number` in `template/check.ts` verbietet feste Nummern in der Vorlage; der Notfall-Agent braucht die zweite Nummer fest, weil bei Serverausfall keine Variable ankommt. Vorschlag: eigene Vorlage mit eigener Prüfliste, Nummer nur im Durchstell-Knoten erlaubt.
- **Nicht Teil dieses Pakets:** Anlegen eines echten Notfall-Agenten und Hinterlegen an der Nummer (K36, nur mit Sirats Ja), Twilio-Trunk (K27), Setter der zweiten Nummer (AP-230)

## Abnahmekriterien

- [x] `syncAgent` erzeugt und prüft Bestell- und Notfall-Agent je Restaurant; scheitert einer, scheitert der Abgleich; Bestell-Pfad unverändert (Bestandstests grün)
- [x] Notfall-Vorlage: Startknoten S16 wörtlich mit Name fest im Text (Datenschutz-Kurzhinweis S27 wie beim Bestell-Agenten aus, bis der Anwalt den Text freigibt), Unterbrechung 0, kein Flex Mode, strengste Speicherstufe, keine Werkzeuge, Höchstdauer 2 min
- [x] Durchstell-Knoten `cold_transfer` mit `sip_refer` an die zweite Nummer als feste E.164-Nummer; Fehlschlag → S15
- [x] Prüfliste des Notfall-Agenten mit Test im Repo gegen die erzeugte Einrichtung; Testname wie „Pizzeria Testa“ wird abgelehnt; Nummer außerhalb des Durchstell-Knotens macht rot
- [x] Geänderte zweite Nummer ändert den Fingerabdruck des Notfall-Agenten (geprüft); abgeglichen wird er über `syncVoiceAgent` und den Drift-Takt, der automatische Abgleich-Takt nimmt ihn erst nach der Verdrahtung beim Aufsetzen mit; Bestell-Agent unberührt
- [x] Notfall-Agent hebt ohne Webhook-Entscheidung ab → genau eine Meldung `server.voice_webhook_fallback`, ohne Nummer; vom Webhook gewählt → keine
- [x] Zwei-Tenant-Test: der Notfall-Agent eines Restaurants trägt nie Nummer oder Namen eines anderen
- [x] `pnpm check:throwaway` grün; Vorführung von Sirat bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan, Vorlage mit Nummer, Nachtrag 0060 |
| 2 | `tdd-guide` + Skill `fluvo-voice` | Tests zuerst: Vorlage, Prüfliste, Abgleich je Rolle |
| 3 | `voice-integrator` | Vorlage, Abgleich-Kette je Rolle |
| 4 | `code-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer`, `architektur-chronist` | Sichern |

## Schritte

1. **T1** eigene Beschreibung des Notfall-Agenten mit Name, Hinweis, zweiter Nummer, Vorlagen-Version; Fingerabdruck enthält die Nummer.
2. **T2** Vorlage `buildFallbackSetup`: S16 → Durchstellen → S15.
3. **T3** Prüfliste `checkFallbackSetup` und Test gegen die erzeugte Einrichtung beider Agenten.
4. **T4** Abgleich-Kette je Rolle (größter Teil, Regressionsgefahr): erst reiner Umbau mit unverändertem Bestell-Pfad, dann Notfall-Agent anlegen und abgleichen, dann Drift-Takt über beide.
5. **T5** Nummernänderung zieht den Notfall-Agenten nach.
6. **T6** Meldung `server.voice_webhook_fallback` bei `call_ended` des Notfall-Agenten (er abonniert nur dieses Ereignis, Leitplanke N4) ohne Webhook-Entscheidung.
7. Beim Aufsetzen auf `main`: eigene Nummernprüfung (`TransferNumberSchema`) durch das Schema der zweiten Nummer aus AP-230 S1 ersetzen (nur deutsche Festnetz- oder Mobilnummern) und `readTenantTransferPhone` verdrahten. Q121 kommt mit S1 auf `main`: nur diese eine Q121 behalten und, falls die Wortgrenze reicht (knapp 20 Wörter Luft), „liegt fest im Notfall-Agenten“ ergänzen.
8. Vorlagen-PRs erhöhen `TEMPLATE_VERSION` (auch V5.6, AP-230 S8, AP-233): nacheinander mergen.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner` und `architect`, **Sirat hat freigegeben** am 2026-12-17
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Beschreibung, Vorlage, Prüfliste, Abgleich je Rolle: 106 rot aus fehlender Umsetzung, Bestell-Pfad unverändert grün
- [x] 3 · Bauen — Zieltests grün (107), echter Retell-Anschluss mit eigenem Test (15), Voice-Unit 1331 grün; App-Verdrahtung wartet auf AP-230
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `silent-failure-hunter`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer` (ohne Vorwissen), zwei Nachrunden; Blocker: keine
- [x] 5 · Verifizieren — `/verify` 2026-12-17: Typen, Lint, Prozess-Spuren, Architektur, Modulgrenzen, Format grün; Unit 19029/19030 (rot nur Journal-Lücke 0068/0069); DB 7716/7716; Sicherheit und Compliance ohne Blocker, Funde behoben; rot bis zum Aufsetzen auf `main`: Journal-Lücke, `check:docs` (+28 Wörter); Abdeckung im Arbeitsordner nicht messbar (braucht Umgebungsdatei), Pflichtbereiche von Hand geprüft — Abweichungen von Sirat akzeptiert am 2026-12-17
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-17 (`pnpm demo:voice-inbound:throwaway`, 24/24); `/handoff`, Doku und Skills nachgezogen

**Stand 2026-12-17:** Der Kern ist abgenommen (Phasen 1–6: Bau, Prüfung ohne Vorwissen, Verifizieren mit akzeptierten Abweichungen, Vorführung von Sirat bestätigt). Die Verdrahtung nach dem Aufsetzen auf `main` ist neuer Code und läuft erneut durch den Zyklus: Tests zuerst, bauen, Prüfer ohne Vorwissen auf diesen Diff, `pnpm check` ganz grün, kurze Vorführung mit dem echten Schalter aus V6. Erst danach `fertig (geprüft)`.

## Braucht von Sirat

Entschieden am 2026-12-17: beide Pakete zusammen bauen; bei „KI aus“ und „geschlossen“ stellt der Notfall-Agent durch, umstellbar an einer Stelle (Q15/Q83 bleiben offen); Entscheidung je Anruf als Feld an `voice_calls`; zweite Nummer darf fest im Notfall-Agenten bei Retell liegen (Q121 bleibt für den Anwalt offen).

Vorgaben ohne Rückfrage: `payment_text` und `order_types_now` vorerst fester Vorgabewert über eine Naht; die `to_number`-Gegenprobe entfällt, bis die Nummern je Restaurant gespeichert sind (K36).

Später, eigenes Ja: echten Notfall-Agenten bei Retell anlegen und an der Nummer hinterlegen (K36).

## Ergebnis

Kern gebaut und geprüft (Verdrahtung offen): Notfall-Agent je Restaurant als Vorlage im Code (S16 fest mit Name, `cold_transfer` per `sip_refer` an die zweite Nummer, Fehlschlag S15, keine Werkzeuge, 2 min, strengste Speicherstufe), eigene Prüfliste inkl. Kontaktgedächtnis, Abgleich und Drift je Rolle (Migration 0070), Meldung `server.voice_webhook_fallback` bei `call_ended` ohne Serverwahl. Vorführung `pnpm demo:voice-inbound:throwaway` 24/24, von Sirat bestätigt am 2026-12-17.

Offene Reste:
- Beim Aufsetzen auf `main`: Nummernprüfung durch das Schema aus AP-230 S1 ersetzen (schließt Sonder- und Auslandsnummern aus), `readTenantTransferPhone` und den Notfall-Abgleich in `voice-sync-deps.ts` sowie im automatischen Abgleich-Takt (`syncInScope`, heute nur Bestell-Agent) verdrahten, eine Q121 behalten (Schritt 7).
- Eigenes Ja von Sirat: echten Notfall-Agenten bei Retell anlegen und an der Nummer hinterlegen (K36); beim Telefonanbieter Länderfreigaben und Kostenobergrenze setzen.
- Ungeprüft bis zum Testanruf: ob S16 ganz gesprochen wird, bevor durchgestellt wird.
- Beim Anwalt: Q121 (zweite Nummer bei Retell), Datenschutz-Kurzhinweis S27.

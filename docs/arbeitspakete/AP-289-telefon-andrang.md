# AP-289 · Telefon-Bestellung hält bei Andrang durch

- **Status:** in Arbeit
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-26
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, 2026-12-23)
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Sichern
- **Rang:** 2.995973 — Nutzen: Bestellung und letzter Satz kommen am Telefon verlässlich an
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** —

## Ziel

> Als Anrufer will ich, dass meine Bestellung verlässlich ankommt und dass ich am Telefon immer einen ganzen Satz höre, bevor aufgelegt wird, damit ich weiß, woran ich bin.

Dazu bekommt der Rückweg auf eine ältere Fassung der Telefon-KI eine Warnung, wenn sie nicht zum laufenden Server passt.

**Vorführung:** Die Tests zu Bestellung und Rückruf-Zettel; der Befehl `pnpm voice:restore-agent` mit einer älteren Vorlage. Ob der Notfall-Agent seinen letzten Satz spricht, hört man erst im Testanruf beim Anbieter.

## Einordnung

- **Berührt:** [FEST] Regeln 2, 4, 5, 10 · [STACK] ADR 0068 und ADR 0070 (je ein Nachtrag, wartet auf Sirat), ADR 0074
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Gesprächssätze, neue Gesprächsschritte, Weiterleiten an einen Menschen (Q4), Prüfstand-Läufe, Migrationen, `apps/web-staff`

## Abnahmekriterien

- [x] **Bestellung:** Die Sperrfrist ist beim Festschreiben berücksichtigt; die Bestellung kommt durch, genau einmal
- [x] **Rückruf-Zettel:** ebenso, genau einer je Anruf; die übrigen Telefon-Befehle sind durchgesehen
- [x] **Übrige Sperren:** Frist unverändert, Rechnung im Kommentar vollständig, der Kern kennt keine Sonderregel
- [x] **Notfall-Agent:** sendet keine leeren Listen, spricht seinen letzten Satz vor dem Auflegen, Wortlaut unverändert, eine neue Fassung
- [x] **Rückweg:** `pnpm voice:restore-agent` warnt bei einer Vorlage, die nicht zum laufenden Server gehört, und sperrt nicht
- [x] Jeder Punkt hat einen Test, der vorher rot war
- [x] Volle Prüfkette grün
- [ ] Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis mit `fluvo-voice`, `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-testlauf` | Plan, Tests zuerst, Bau |
| 2 | Prüfer laut Prüf-Nachweis | Prüfung ohne Vorwissen |

## Schritte

Bestellung und Zettel → Notfall-Agent → Rückweg-Warnung → Doku.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Umfang und Grenzen, Sirats Ansage vom 2026-12-26
- [x] 2 · Testen zuerst — jeder Punkt rot aus dem erwarteten Grund
- [x] 3 · Bauen
- [x] 4 · Prüfen — alle acht nötigen Prüfer, keine Blocker; danach nur noch Textzeilen, die sie selbst vorgeschlagen hatten
- [x] 5 · Verifizieren — `pnpm check:throwaway`, Abdeckungslauf und `pnpm audit --prod` grün am 2026-12-26
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …

## Braucht von Sirat

1. **Ja zum Nachtrag 2026-12-26 in [ADR 0068](../decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md)** (Notfall-Agent, Fassung 2) und zum Nachtrag 2026-12-26 in [ADR 0070](../decisions/0070-angebot-mit-nummer.md) (Rechnung der Wartestellen).
2. **Mergen** des Pull Requests.
3. **Nach dem Ausliefern:** die neue Fassung des Notfall-Agenten veröffentlichen und einen Testanruf machen (Reihenfolge unten).

## Ergebnis

**Gebaut.** Ausgeliefert wird mit diesem Paket nichts.

- **Bestellung und Rückruf-Zettel:** Die Sperrfrist ist beim Festschreiben berücksichtigt. Es bekommt den Rest der Frist ab Eingang der Anfrage, mindestens die Frist je Stelle; die Route nennt ihn dem Port (`remainingMs`). Die Fristen der übrigen Sperren sind unverändert, der Kern kennt keine Sonderregel. Angebot, Anrufbeginn und -ende, KI-Schalter und Abgleich haben die Stelle nicht.
- **Rechnung in `check-port.ts`:** ergänzt und berichtigt. Es gibt mehr Wartestellen als die bisher genannten neun. Neun gleichzeitig belegte, das Festschreiben eingeschlossen, bleiben unter 6 s; sind mehr belegt, gilt wie bisher: 503, und Retell wiederholt. Alle zusammen unter 6 s ginge nur mit kürzeren Fristen je Stelle, und die sollten bleiben.
- **Notfall-Agent, Fassung 2:** Er spricht seinen letzten Satz vor dem Auflegen. Leere Angaben gehen nicht mehr mit: die beiden Listen und, aus demselben Grund, der leere globale Prompt und die leeren Variablen. Wortlaut unverändert.
- **Rückweg:** `pnpm voice:restore-agent` warnt bei einer anderen Vorlage als der des Servers und nennt Fall K. Er sperrt nicht. Bricht der Befehl mit unklarem Ausgang ab, nennt er Fall K ebenfalls.

**Schon veröffentlichte Notfall-Agenten der Fassung 1** nennt der Server weiter mit ihrer Version; sie legen ohne den letzten Satz auf, bis die neue Fassung veröffentlicht ist. Der Abgleich schreibt den Entwurf von selbst und meldet, dass er auf das Veröffentlichen wartet. Einzelheiten im Nachtrag zu ADR 0068.

**Reihenfolge beim Ausliefern** (keine Migration, keine neue Einstellung):

Sie gilt, wenn Vorlage 12 des Bestell-Agenten schon veröffentlicht ist. Sonst zuerst die Reihenfolge aus [AP-284](AP-284-telefon-ki-gespraech-ohne-verluste.md); der Notfall-Agent geht beim Veröffentlichen mit, sobald sein Entwurf gemeldet ist (Schritt 2), und Schritt 4 gilt auch dann.

1. Server ausliefern. Der Bestell-Agent ändert sich nicht, die KI-Annahme kann anbleiben.
2. Warten, bis `server.voice_sync_failed` mit `fallback_publish_pending` kommt (kein Fehler, nur der Hinweis auf den neuen Entwurf); sonst `pnpm voice:sync-agent --tenant <ID>`.
3. Am selben Tag `pnpm voice:publish-agent --tenant <ID>`. Der Befehl veröffentlicht beide Agenten: Liegt beim Bestell-Agenten noch ein ungeprüfter Entwurf, geht er mit live. Vorher nachsehen.
4. Testanruf: KI-Annahme aus, das Durchstellen am Test-Anschluss sperren, anrufen, den letzten Satz hören, Sperre und KI-Annahme zurückstellen. Die zweite Nummer dafür nicht ändern: Sie ginge erst mit erneutem Veröffentlichen wieder richtig. Ein ausgeschaltetes Handy reicht womöglich nicht: Was beim Durchstellen als gescheitert zählt, ist nicht belegt (`retell-ai/flow/bestellung/funktionen.md`).

**Vorführung für Sirat** (am PC, ohne Anbieter):

1. `pnpm check:throwaway test:db packages/modules/voice/test/commit-lock-wait.db.test.ts`: Bestellung und Zettel kommen genau einmal an.
2. `pnpm exec vitest run --project unit packages/modules/voice/test/retell-fallback-template.test.ts`: letzter Satz und keine leeren Angaben.
3. `pnpm exec vitest run --project unit apps/api/test/restore-voice-agent.test.ts`: die Warnung.

**Ungeprüft:** alles am echten Retell, also ob Retell die neue Fassung unverändert zurückgibt und wie der letzte Satz klingt.

**Reste:**

- Die Fassung an der Rufnummer selbst festhalten: AP-203.
- Der Entwurf zu AP-293 baut den Skill `fluvo-voice` um. Wer von beiden als Zweiter gemergt wird, zieht die Sätze zu Notfall-Agent, Rückweg und Sperrfristen an ihren neuen Ort.

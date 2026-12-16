# AP-230 · Anrufmanager KI V4.6: Regeln vor echten Gästen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Teilscheibe V4.6 aus [AP-210](AP-210-voice-angebot-anlegen.md), eigenes Paket, weil V4.5b dort noch läuft
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.99597 — Risiko: ohne diese Regeln sagt die KI Bestellungen zu, die der Laden nicht schafft oder nicht sieht; Pflicht vor echten Anrufen
- **Epic:** AP-192
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass die KI große Bestellungen, Wunschzeiten und ein ausgefallenes Tablet richtig behandelt, damit sie nichts zusagt, was mein Laden nicht schafft oder nicht sieht.

**Vorführung:** Selbst signierte Funktionsaufrufe mit der Wegwerf-Datenbank: Großbestellung, große Vorbestellung, Wunschzeit, Tablet nicht erreichbar.

## Entscheidungen

| Frage | Antwort |
|---|---|
| Ab wann ist eine Sofort-Bestellung „groß“? | **mehr als 30 Artikel** (Sirat 2026-12-14); Startwert, je Restaurant änderbar (FA-01 9b, FA-20). Genau 30 nimmt die KI noch selbst an. |
| Wie viel Vorlauf braucht eine große Vorbestellung, damit die KI sie selbst annimmt? | **24 Stunden** (Sirat 2026-12-14); Startwert, je Restaurant änderbar (FA-01 9b). Darunter übergibt sie wie bei einer Sofort-Bestellung. |
| Was tut die KI, wenn das Annahme-Gerät nicht erreichbar ist? | **an die zweite Nummer durchstellen** statt absagen (Sirat 2026-12-14; Nachtrag ADR 0013) |
| Ab wann gilt das Annahme-Gerät als nicht erreichbar? | **nach 2 Minuten** ohne Lebenszeichen (Sirat 2026-12-14) |
| Welche zweite Nummer? (Q4, Studio E6; Empfehlung: ein Handy, das Festnetz kann mit dem Internet ausfallen) | wartet auf Sirat und den Piloten |
| Was tut die KI bei Allergie-Fragen? | Sie behält die festen Sätze und bietet zusätzlich **„Soll ich Sie verbinden?“** an, sobald das Durchstellen gebaut ist (AP-221 V5.6); **Pflicht vor echten Gästen** (Sirat 2026-12-14). Eine Notiz wie „ohne Nüsse“ ersetzt das nicht. |

Schon früher entschieden: Vorbestellungen am Telefon ja, etwa eine Woche weit, weiter im Voraus ein Rückruf-Zettel (Studio E24). Zahlweise als Einstellung je Restaurant (Sirat 2026-12-08).

## Einordnung

- **Berührt:** [FEST] Regeln 3, 5, 6 · FA-01 3b und 9b, FA-13 1c, FA-14 1a · ADR 0013, 0070 · Studio K9-Rest, K15, K16, K32
- **Business Brain:** nichts zu diesen Zahlen gefunden (2026-12-14)
- **Nicht Teil dieses Pakets:** Anzeige der Rückruf-Zettel (AP-221), Live-Meldung (AP-067), Ein/Aus-Schalter (V6), Entscheidung vor dem Abheben (V3c-a)

## Abnahmekriterien

- [ ] 30 Artikel: Die KI legt an. 31 Artikel sofort: kein Angebot, keine Bestellung, sondern Übergabe mit dem Grund „Großbestellung“
- [ ] 31 Artikel mit Wunschzeit in 24 Stunden oder später: Die KI nimmt selbst an; bei weniger Vorlauf Übergabe (Uhr hereingereicht)
- [ ] Der Server prüft die Grenze beim Rechnen und noch einmal beim Anlegen
- [ ] Annahme-Gerät seit 2 Minuten ohne Lebenszeichen: Die KI legt nichts an und stellt durch; meldet sich das Gerät wieder, nimmt sie von selbst wieder an
- [ ] Am echten Tablet geprüft: Es bleibt während der Öffnungszeit wach und meldet sich, auch wenn es niemand berührt
- [ ] Bei einer Frage nach Allergenen oder einer genannten Allergie bietet die KI einen Menschen an; sie sagt nie etwas als „frei von“ zu (mit V5.6, per Web-Call geprüft)
- [ ] Testanruf über eine echte Leitung: „KI-Assistent“ kommt vollständig an; sonst Startverzögerung setzen und erneut prüfen (Auflage aus AP-233, Q71)
- [ ] Zwei-Tenant-Test, kein Personendatum im Log, `pnpm check` grün, Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, `fluvo-voice`, `fluvo-core-domain` | Zerlegung, Regeln im Kern |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `voice-integrator` | Prüfung ohne Vorwissen |

## Schritte

Folgt vom `planner`, voraussichtlich in mehreren kleinen Scheiben.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Die zweite Nummer (mit dem Piloten klären), danach Planfreigabe und Code-Ansage.

## Ergebnis

—

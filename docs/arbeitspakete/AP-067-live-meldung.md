# AP-067 · Live-Meldung: Bestellungen und Rückruf-Zettel

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat (Scheibe 7 aus Epic AP-060, Datei angelegt 2026-11-05)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-16
- **Phase:** Sichern
- **Rang:** 2.99596 — Notwendigkeit: Pflicht vor echten Anrufen, parallel zum Notdruck (Sirat 2026-12-16)
- **Epic:** AP-060
- **In Arbeit seit:** 2026-12-16 · **Fertig am:** 2026-12-18

## Ziel

> Als Annahme-Kraft will ich eine neue KI-Bestellung ohne Neuladen und mit Ton sehen, damit keine Bestellung unbemerkt liegen bleibt.

**Entschieden (Sirat 2026-12-14, „Ja, so planen“):** eigenes Paket neben dem Notdruck ([AP-229](AP-229-notdruck.md)). Seit 2026-12-16 laufen beide auf Sirats Ansage parallel in eigenen Arbeitsordnern; dafür liegen bewusst mehr als zwei Pakete gleichzeitig `in Arbeit` (Ausnahme vom WIP-Limit, ADR 0018). Der Kanal meldet auch Rückruf-Zettel, denn beim Durchstellen soll der Zettel vor dem Klingeln am Tablet liegen (Studio E6). Der Ton läuft, bis jemand quittiert oder der Notdruck kommt (ADR 0010).

Bisher gibt es keinen Live-Kanal: Die App lädt beim Öffnen und bei eigenen Aktionen. Solange nur von Hand bestellt wird, fällt das kaum auf. Mit dem KI-Modul kommen Bestellungen von außen, und dann wird es Pflicht.

**Vorführung:** Eine KI-Bestellung kommt über das Vorführ-Kommando herein und erscheint oben in der Jetzt-Leiste, mit Ton; ein zweites Tablet zieht mit.

## Einordnung

- **Berührt:** [FEST] Regel 6, 8 · [STACK] WebSocket (Briefing §4; abgelöst durch SSE, [ADR 0076](../decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)) · L38, L39, N4-01 aus AP-060
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Notdruck nach 2 Minuten (AP-229); Anzeige der Rückruf-Zettel (AP-221 V5.5c)

## Abnahmekriterien

- [x] Neue und geänderte Bestellungen erscheinen ohne Neuladen; nach Verbindungsverlust holt die App den Stand nach. Geprüft im Browser-Test mit zwei Tablets.
- [x] Ein neuer Rückruf-Zettel erscheint ebenso; das Signal trägt nur „neu laden“ und hängt nicht allein am Event-Log (ADR 0074). Geprüft.
- [ ] Am echten Tablet geprüft: Ton bei gesperrtem Bildschirm, nach Neustart der App und nach längerer Ruhe. Nicht einzeln belegt: Sirat hat das Paket am 2026-12-18 als erledigt gemeldet, die Tablet-Probe nicht eigens genannt; braucht Sirat am Tablet.
- [x] Ein neuer Rückruf gibt einen kurzen, anderen Ton; die Leiste unten zählt offene Rückrufe, beides in jeder Ansicht. Geprüft für die Annahme; Bereichswahl, Anmeldung und Inhaber-Bereich bleiben stumm.
- [x] Live-Meldungen tragen keine Personendaten; Zwei-Tenant-Test für den Kanal. Geprüft.
- [x] `pnpm check` grün, `pnpm test:e2e` grün: geprüft. Sirat hat das Paket am 2026-12-18 als erledigt abgenommen.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `/council`, `architect` | WebSocket oder SSE, Weg der Ereignisse, ADR |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `security-reviewer`, `database-reviewer`, `a11y-architect`, `compliance-guard` | Prüfung ohne Vorwissen |

## Schritte

**Entschieden (Sirat 2026-12-16, „Ja, so bauen“):** SSE, dazu Ton und Zähler für Rückrufe. Grundlage war der Rat vom selben Tag: Drei Stimmen (Architektur, Sicherheit, Compliance) empfehlen SSE, eine offene Einbahn-Leitung vom Server zum Tablet, und `pg_notify` als Signal aus der Datenbank. Der Pragmatiker widerspricht: Abfragen alle paar Sekunden genügt am Anfang und heilt sich nach jedem Abriss selbst. Empfehlung: beides in dieser Reihenfolge, die Abfrage zuerst als Sicherheitsnetz, dann SSE. WebSocket empfiehlt niemand; es bräuchte ein neues Paket und bringt für „neu laden“ nichts.

| Schritt | Was entsteht | Danach sichtbar |
|---|---|---|
| 1 | Leseweg ohne Personendaten: welche Bestellungen klingeln (nicht quittiert, nicht beendet, kein `order.printed_unacknowledged`), wie viele Zettel offen sind, dazu eine Kennung, die sich bei jeder Änderung ändert. Kommando, das eine KI-Bestellung in den laufenden Vorführ-Server gibt | nichts am Tablet |
| 2 | Alarm in der Hülle der App, in jeder Ansicht: fragt alle 5 s, lädt die Übersicht nach, Ton bis zum Quittieren oder Notdruck, Hinweis „Ton ist aus, antippen“, Bildschirm bleibt an, solange die App vorn ist. Dazu ein kurzer, anderer Ton für neue Rückrufe und ein Zähler an der Leiste unten | Bestellung erscheint nach höchstens rund 5 s, mit Ton |
| 3 | SSE-Leitung: Signal in derselben Transaktion (`appendOrderEvent`, Zettel-Befehle), eine lauschende Verbindung in `packages/db`, Verteilung streng je Restaurant; Sitzung regelmäßig nachgeprüft, Obergrenzen, Herzschlag. Steht die Leitung, fragt die App nur noch alle 30 s | Bestellung erscheint nach rund 1 s |
| 4 | Ende-zu-Ende-Test mit zwei Tablets, Vorführung, Doku | zweites Tablet zieht mit |

- Keine Migration und keine neue Abhängigkeit. Für Schritt 3 entsteht ein ADR (Abweichung von [STACK] WebSocket).
- Die Betreiber-Zugriffssitzung bekommt keine Leitung und keinen Ton.
- Der Kanal schreibt keine Verbindungszeiten je Gerät ins Log (Beschäftigtendaten). Web-Push scheidet aus (neue Auftragsverarbeiter).
- Berührung mit AP-229: `append-order-event.ts`, `order-event.ts`, `Shell.tsx`. Der Test speist das Ereignis des Notdrucks selbst ein und hängt nicht am Merge.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-16
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Leseweg, Signal je Restaurant (Zwei-Tenant-Test), Leitung, Klingeln, Stummschalten
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — acht Prüfer ohne Vorwissen, Blocker: keine (einer behoben: Das Klingeln ließ sich nicht anhalten)
- [x] 5 · Verifizieren — 2026-12-16 nach dem Zusammenführen mit dem Notdruck: 19084 Einheits-, 7708 Datenbank- und 691 Browser-Tests grün, dazu Typen, Lint, Grenzen, Format. Offen: `check:docs` rot wegen `docs/open-questions.md` auf `main` (Flovu#345). Nicht gemessen: Abdeckung in Prozent (geht nicht gegen die Wegwerf-Datenbank), Pflichtbereiche von Hand geprüft. Sicherheit geprüft, ein alter Befund unter „Folgearbeit“
- [x] 6 · Vorführen und Sichern — Sirat hat das Paket als erledigt abgenommen am 2026-12-18; Übergabe vom 2026-12-16

## Braucht von Sirat

1. **Vorführung:** `pnpm serve:callbacks:throwaway`, dann `http://127.0.0.1:3000` in zwei Fenstern. Im Startfenster `b` + Enter (KI-Bestellung) und `r` + Enter (Rückruf).
2. **Probe am echten Tablet** nach [betrieb-tablet-vorfuehrung.md](../betrieb-tablet-vorfuehrung.md): Ton mit gesperrtem Bildschirm, nach Neustart der App (vor und nach der ersten Berührung) und nach einer Stunde Ruhe.
3. **Ansage** für Commit, Push und Pull Request.
4. **Antworten** auf die fünf Fragen unter „Ergebnis“.

## Ergebnis

**Gebaut** ([ADR 0076](../decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)): Abfrage ohne Personendaten, darüber eine offene Leitung mit dem Signal „neu laden“. Neue KI-Bestellungen klingeln in jeder Ansicht, auch in offenen Blättern und in „Bestellung ändern“, bis jemand quittiert oder der Notdruck kommt. Geklingelt wird mit einem Dreiklang (Sirat 2026-12-17 aus der Hörprobe im Prototyp `annahme-toene`); solange es hörbar klingelt, leuchtet „Quittieren“ in der Jetzt-Leiste, die Knöpfe in den Zeilen bleiben ruhig. Dazu „1 Minute stumm“ je Tablet, ein Einzelton für Rückrufe, ein Zähler an der Leiste und Hinweise, wenn der Ton aus ist oder der Stand nicht kommt. Keine Migration, keine neue Abhängigkeit.

**Geprüft:** siehe Punkt 5. In der Vorführung erschienen Bestellung und Rückruf in beiden Fenstern nach rund 0,2 Sekunden. Die Leitung hielt hinter der Traefik-Fassung des Servers lokal drei Minuten.

**Ungeprüft:** echtes Tablet (nicht einzeln belegt), TalkBack, Zoom auf 400 % von Hand, die Leitung am Produktions-Server.

**Notdruck:** Nach dem Zusammenführen mit [AP-229](AP-229-notdruck.md) gegen den echten Notdruck getestet. Dabei fehlte etwas: Bestätigte der Drucker, erfuhr die Übersicht es nicht und blieb bei „Neue KI-Bestellung“. Jetzt lädt sie nach und zeigt „unquittiert gedruckt“. Am echten Drucker ungeprüft.

### Fragen an Sirat

1. Reicht „1 Minute stumm“, oder soll die Pause anders lang sein?
2. Soll es auch in der Bereichswahl und im Inhaber-Bereich klingeln? Heute ist es dort still.
3. Soll man aus einer laufenden Eingabe direkt quittieren können, wie im Prototyp? Heute führt der Hinweis zur Übersicht.
4. Neuer Text an der Leiste: „Neue Fassung wartet, bis alles quittiert und keine Eingabe offen ist.“? Solange es klingelt, lädt sich die App nicht neu.
5. Briefing §4 von WebSocket auf SSE ändern?

### Bekannte Grenzen

- Nach einem Neuladen sperrt der Browser den Ton bis zur ersten Berührung; die App sagt es („Ton ist aus“).
- Wird eine Bestellung quittiert, während im selben Moment eine neue kommt, kann die neue bis zum Ende der Stumm-Minute still bleiben. Sie steht trotzdem da.
- Fällt die Verbindung, meldet die App das nach 20 Sekunden mit demselben kurzen Ton wie bei einem Rückruf.
- Eine beschädigte, nicht quittierte Lieferung klingelt, lässt sich am Tablet aber nicht quittieren.
- Ohne eingerichteten Drucker gibt es keinen Notdruck; dann klingelt es bis zum Quittieren. Testbestellungen klingeln mit.
- Auf sehr niedrigen Bildschirmen (etwa 1138 × 712) rollt „Neue Bestellung“ ein Stück, wenn der Hinweis und „Geschlossen“ zugleich stehen.
- Bewusst so in der Datenbank: kein eigener Index für offene Zettel, gelegentliches Nachladen ohne sichtbare Änderung.

### Folgearbeit

- Im Claude-Design-System „flovu Fokus“ fehlen Zähler, Stumm-Knopf und Blatt-Hinweis.
- `semver` (über Fastify) hat eine mittelschwere Schwachstelle; nicht aus diesem Paket.

# AP-137 · Tagesabschluss dicht: keine Bestellung in einen abgeschlossenen Tag, kein Abschluss künftiger Tage

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Entscheidung 2026-11-13 zum Qualitätsaudit AP-130, Workstream WS-06, Befund E1-02, beantwortet Q50)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans), Entscheidung am 2026-11-13
- **Phase:** Sichern
- **Rang:** 3.67 — Risiko: die Zahlen eines abgeschlossenen Tages ändern sich heute nachträglich
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Inhaber will ich, dass ein abgeschlossener Tag keine neuen Bestellungen mehr annimmt und sich nur heutige oder vergangene Tage abschließen lassen, damit die Tageszahlen feststehen.

**Vorführung:** Tag abschließen, danach eine Bestellung für denselben Tag anlegen: Sie wird mit verständlicher Meldung abgelehnt.

## Einordnung

- **Berührt:** [FEST] Regel 4 (Server entscheidet) · Q50 (Sirat 2026-11-13: ablehnen) · FA-16
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Wieder-Öffnen eines Tages, Zuordnung zum nächsten Tag

## Abnahmekriterien

- [x] `createOrder` lehnt eine Bestellung für einen abgeschlossenen Geschäftstag typisiert ab; die Annahme zeigt dazu einen verständlichen Text
- [x] `closeBusinessDay` lehnt künftige Tage ab
- [x] Eine Anlage gleichzeitig zum Abschluss landet nicht im abgeschlossenen Tag (Sperr-Reihenfolge geprüft)
- [x] Zwei-Tenant-Test; `pnpm check` am 2026-11-13 grün (8042 Unit- und Oberflächen-Tests, 3346 Datenbank-Tests)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent im TDD-Ablauf, Skill `fluvo-core-domain` | Tests zuerst, dann Code |
| 2 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Tests zuerst.
2. Bauen, prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Entscheidung Sirat 2026-11-13; Wellen ohne Einzelfreigabe angesagt am 2026-11-12
- [x] 2 · Testen zuerst — 16 neue Tests zuerst rot: Anlage in den abgeschlossenen Tag ging durch, im Wettlauf Anlage gegen Abschluss gewannen beide, ein künftiger Tag ließ sich abschließen
- [x] 3 · Bauen — alle neuen Tests grün; drei Stellen in bestehenden Tests angepasst, weil sie künftige Tage abschlossen; `pnpm demo` zeigt die Ablehnung
- [x] 4 · Prüfen — `code-reviewer` und `database-reviewer` (mit Blick auf die Mandantentrennung) ohne Vorwissen, Blocker: keine; Hinweise nachgezogen (Sperr-Schlüssel unabhängig von der Schreibweise der Kennung, Prüfung früher im Ablauf, Text für Vorbestellungen, zusätzlicher Sperr-Test über zwei Restaurants)
- [x] 5 · Verifizieren — `pnpm check` am 2026-11-13 grün (8042 Unit- und Oberflächen-Tests, 3346 Datenbank-Tests); keine Migration, keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** Tor `packages/core/src/business-day-gate.ts` in `createOrder` (Ablehnung `day_closed`, HTTP 409), Ablehnung künftiger Tage in `closeBusinessDay` (`future_day`, HTTP 409), zwei Texte in der Annahme, Demo-Schritt, neue Tests in Kern, Schemas, Route und Tablet.
- **Texte in der Annahme:** „Nicht angelegt: der Tag ist schon abgeschlossen. Auf Papier aufnehmen und beim Inhaber melden.“ Bei einer Vorbestellung: „Nicht angelegt: der Tag der Wunschzeit ist schon abgeschlossen. Datum oder Uhrzeit ändern, dann erneut anlegen.“
- **Sperre:** Die Anlage nimmt dieselbe Sperre je Restaurant und Geschäftstag wie Abschluss und Storno, aber geteilt. Anlagen bremsen einander nicht, nur der Abschluss schließt sie aus. Reihenfolge und Begründung stehen im Kommentar der Tor-Datei.
- **Geänderte Anforderung in Tests:** `apps/api/test/business-days-close.db.test.ts` (zwei Datumswerte 2099 → 2020), `packages/core/test/create-order-preorder.db.test.ts` (Abschluss mit späterer Uhr).
- **Nicht gebaut:** Die Vorschau kennt die Ablehnung nicht. Nach einem frühen Abschluss füllt die Annahme die Bestellung aus und erfährt es erst beim Anlegen. Eigenes kleines Paket; vor dem Start des Telefon-Kanals Pflicht.
- **Zu prüfen vor einer Auslieferung:** ob es Abschlüsse künftiger Tage aus früheren Tests oder Versehen gibt; sie würden diesen Tag für Bestellungen sperren.
- **Bekannt:** Wartet eine Anlage länger als fünf Sekunden auf einen hängenden Abschluss, antwortet der Server mit einem allgemeinen Fehler statt einer klaren Ablehnung; die Annahme wiederholt dann mit demselben Schlüssel.

# AP-081 · Summe immer sichtbar

- **Status:** freigegeben (gebaut und verifiziert, PR #64, wartet auf die gesammelte Vorführung; WIP-Limit ADR 0018)
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-03
- **Herkunft:** Befund Sirat beim Prototyp-Vergleich (2026-11-03)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen, committen, PR
- **Phase:** Vorführen (Vorführung gesammelt, steht aus)
- **Rang:** 2.893 — Nutzen: Annahme kann dem Anrufer sofort einen Betrag nennen, auch vor der Ortswahl
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-03 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich die Summe sehen, sobald ein Artikel gewählt ist, damit ich dem Anrufer jederzeit einen Betrag nennen kann.

Heute fragt die App bei Lieferung ohne Ort den Server nicht und zeigt „Summe nach Ortswahl“; unter dem Mindestwert verschwinden Warenwert, Summe und Zeilenbeträge. Künftig steht der Warenwert vom Server schon vor der Ortswahl da, die Liefergebühr kommt mit dem Ort dazu, und unter dem Mindestwert bleiben die Beträge neben dem Fehlbetrag stehen. Das hebt die frühere Entscheidung T1 = (c) aus AP-070 D1 auf.

**Vorführung:** Lieferung beginnen, Artikel wählen: Warenwert steht da. Ort wählen: Gebühr und Summe kommen dazu. Unter dem Mindestwert bleiben die Beträge stehen.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Beträge nur vom Server) · [STACK] ADR 0040 (eine Rechnung), ADR 0013 (offline kein Betrag) · AP-070 Kriterium 2
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Beträge ohne Verbindung (bleiben weg, ADR 0013); clientseitiges Rechnen

## Abnahmekriterien

- [x] Vorschau liefert ohne Ort den Warenwert über dieselbe Rechnung wie `createOrder`; Zwei-Tenant-Test.
- [x] Der Zettel zeigt ihn als Warenwert und nennt, dass die Liefergebühr noch fehlt; keine Zahl wird als Endsumme ausgegeben, die sich noch ändert.
- [x] Unter dem Mindestwert bleiben Warenwert, Zeilenbeträge und Fehlbetrag sichtbar.
- [x] Offline und ohne aktuelle Vorschau steht weiterhin kein Betrag da.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Plan, ADR 0040 |
| 2 | Skills `fluvo-core-domain`, `fluvo-design-system` | Rechnung, Oberfläche |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `type-design-analyzer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [x] 1 · Planen — Server-Form mit `architect`, Nachtrag in ADR 0040; Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen
- [x] 2 · Testen zuerst — rot wegen fehlendem Verhalten: Schema 5, Urteil 3, DB 11, Oberfläche 20, Höhe e2e 1, gesetzter Betrag 6
- [x] 3 · Bauen — Tests grün. Alte Tests geändert, weil die Anforderung T1 = (c) aufgehoben ist; Liste im Commit
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect`, `type-design-analyzer`, `tenant-isolation-guard` ohne Vorwissen, Blocker: keine. Von Jarvis nachgefordert: Ein gesetzter Betrag, den der Server nicht bestätigt, steht nicht mehr fett als „Summe“, sondern als „Berechnet“
- [x] 5 · Verifizieren — `pnpm check` grün (4363 Unit/Web, 1436 DB), `pnpm test:e2e` 438 grün, `pnpm audit --prod` ohne Funde, `security-reviewer` ohne Blocker und Muss; Pflichtbereich Preise mit Tests zuerst, Zwei-Tenant-Test auf dem neuen Weg; Abdeckung 54 % nur Unit-Projekt, kein Maß
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Sirat hat „Summe immer“ am 2026-11-03 gefordert und den Bau ohne weitere Freigabe erlaubt.

## Ergebnis

Stand 2026-11-03: gebaut und verifiziert, noch nicht vorgeführt, deshalb nicht `fertig (geprüft)`.

**Regel jetzt:** Steht eine aktuelle Antwort des Servers da, zeigt der Zettel alle Beträge, die der Server gerechnet hat, und der Grund steht daneben.

**Für die Vorführung:**

- Technische Form im Nachtrag zu ADR 0040: Sirat hat die Anforderung gestellt und bestätigt sie bei der Vorführung.
- Mit gesetztem Preis von Hand unter dem Mindestwert steht „Berechnet“ in normaler Schrift und das Merkmal mit „Zurücknehmen“, aber nicht der gesetzte Betrag, weil der Server ihn dort nicht nennt. Soll der gesetzte Betrag dort als Text stehen, braucht das eine Änderung am Server.
- Im Schritt „Kunde“ steht „Außerhalb des Liefergebiets“ dreimal (Zonenbox, Zettel, Knopf). Das Muster bestand schon vorher und entspricht dem Prototyp.

**Benannte Abweichungen vom Prototyp:**

- Warenwert und nicht angenommene Summe sind kein Knopf für „Gesamtpreis ändern“, weil der Server ohne Summe keinen gesetzten Betrag annimmt und der Betrag keine Ablehnung aufhebt.
- Im Schritt „Artikel“ steht zusätzlich der Satz mit dem Fehlbetrag. Im Schritt „Kunde“ nennt ihn die Zonenbox, sonst scrollt die Seite.
- Für „nicht eingerichtet“ und „geschlossen“ hat der Prototyp keinen Fall; der Wortlaut ist vom Außerhalb-Satz abgeleitet.

**Offen:**

- Grund in der Summe ist grau statt rot: `.sum__hint` setzt sich gegen `.blocked` durch (`bausteine.css`), auch bei „Keine Summe: …“. Betrifft das Design-System, war schon vorher so.
- Mit gesetztem Preis von Hand unter dem Mindestwert dürfte die Seite bei 1280 × 800 um rund 40 px scrollen (aus dem Foto geschätzt, kein Höhentest). Die Merkmal-Zeile gab es schon vorher.
- Unter dem Mindestwert wird der Knopf in der Zonenbox links am Rand angeschnitten; die Spalte scrollt in sich. Im Gerätedurchgang prüfen.
- Der Fall „außerhalb“ im e2e nur nachgestellt, die Testdaten haben keinen Ort außerhalb. „Nicht eingerichtet“ und „geschlossen“ nur in Unit-Tests.
- Nach der Erholung von „Über der Obergrenze“ kommt die Ansage „Summe steht wieder da.“, obwohl die Summe schon dastand.
- Am Gerät: Vorleser, Touch, 200 % Zoom, Kontrast der Hinweise bei Sonnenlicht.

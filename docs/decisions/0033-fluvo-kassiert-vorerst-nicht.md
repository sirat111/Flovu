# 0033 · fluvo kassiert vorerst nicht — Übergabe als Statuswechsel, Tresen-Kassierung ruht

- **Status:** angenommen (Sirat, 2026-10-18)
- **Datum:** 2026-10-18
- **Stufe:** [ENTSCHIEDEN Sirat 2026-10-18] (Produktschnitt), nicht [FEST]. Ersetzt in ADR [0010](0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md) den Satz „Das Bargeld von Abholung und Mitnehmen wird in fluvo kassiert“; stellt ADR [0023](0023-tresen-zahlung-und-tagesabschluss-append-only.md) für den Piloten **ruhend** (hebt sie nicht auf); schärft die Bedeutung von `handed_over` aus ADR [0015](0015-zustandskette-bestellung-pilot.md). ADR [0008](0008-fahrer-teil-spaeter-zwei-bons.md) bleibt unberührt.
- **Entschieden von:** Sirat, 2026-10-18 (Prototyp AP-039; Folgen geprüft vom `architect`)

## Anlass

Beim Prototyp „Bestellung von Hand“ (AP-039) entstand für Mitnehmen eine Kassieren-Seite (Gegeben, Rückgeld). Sirat hat sie verworfen und entschieden: **fluvo kassiert vorerst nirgends.** Bezahlt wird bei Abholung und Mitnehmen an der Kasse des Restaurants, bei Lieferung wie bisher beim Fahrer — beides außerhalb von fluvo. Das beantwortet die in Q2 (Ergänzung 2026-10-16) neu geöffnete Produktfrage „kassiert fluvo im Piloten bei Abholung/Mitnehmen?“ mit **Nein**.

Der `architect` hat die Folgen geprüft: Keine der zehn Regeln aus CLAUDE.md und kein [FEST] aus dem Briefing verlangt, dass fluvo kassiert; [FEST 5] (Abrechnung nur in Code) bleibt erfüllt, weil nichts abgerechnet wird. Der Kern kann den Übergang `received → handed_over` heute schon ohne Geld ausführen (`advanceOrder`, `packages/core/src/advance-order.ts`; erlaubt in `order-transitions.ts`).

## Entscheidung

1. **Keine Zahlung in fluvo.** fluvo erfasst im Piloten keinen Barbetrag und keine Zahlung — weder bei Lieferung (schon so, ADR 0008) noch bei Abholung und Mitnehmen (neu). fluvo nimmt Bestellungen auf, druckt Bons und markiert die Übergabe. Oberflächen sagen das ausdrücklich („fluvo kassiert nicht“).
2. **Übergabe als Statuswechsel.** Abholung und Mitnehmen enden über `advanceOrder` mit `received → handed_over`, ohne Geld. `handed_over` bedeutet fortan **„übergeben/abgeholt“**, nicht mehr „übergeben und bezahlt“. „Nie abgeholt“ (`ended_unpaid`, ADR 0010) bleibt.
3. **Tresen-Kassierung ruht (Option 3 des `architect`).** `recordCollection`, `beginShift`, `settleShift`, `confirmSettlement` und ihre HTTP-Routen (`/orders/:id/collect`, `/shifts`, `/shifts/:id/settle`, `/settlements/:id/confirm`) werden stillgelegt: die Routen sind nicht mehr erreichbar, die Kern-Befehle bleiben im Paket. Kein Feature-Flag, keine neue Migration.
4. **Tagesabschluss bleibt, ohne Geld.** `closeBusinessDay` behält nur das Tor „keine offene fällige Bestellung mehr“ (nichts verschwindet lautlos, FA-16); die Bedingungen zu Schicht und Abschluss je Mitarbeiter entfallen.
5. **Gutschein-Einlösung entfällt** im Piloten (FA-15 4a/4b): ohne Zahlung kein Gutschein-Fakt.
6. **Nichts wird gelöscht.** Gebauter Kern-Code und alle Migrationen bleiben (Migrationen werden nie geändert; die Tabellen `order_collections`, `cash_settlements`, `cash_settlement_confirmations`, `staff_shifts` stehen ungenutzt). Der append-only-Grundsatz aus ADR 0023 gilt weiter, falls das Kassieren zurückkommt. Wiederaufnahme heißt: Routen wieder anschließen, kein Neubau.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Stilllegen, Übergabe ohne Geld behalten** (gewählt) | nutzt den vorhandenen `advance`-Weg, null neuer Kern-Code, keine Migration, leicht reaktivierbar, passt zum Prototyp | ruhender Kern-Code bleibt liegen (ohne HTTP-Zugang); Bedeutung von `handed_over` muss in K3 nachgezogen werden |
| Ruhen hinter Einstellung je Restaurant (`counter_collection_enabled`) | Umschalten je Restaurant ohne Code | neue Migration und Schalter-Logik, ruhender Pfad bleibt in jeder Prüfung |
| Zurückbauen (Routen, Exporte, Kern-Dateien löschen) | kleinste Codebasis | verwirft AP-024; Wiederaufnahme ist Neubau; Migrationen bleiben trotzdem |

## Folgen

- **Doku:** FA-05 (1b: Mitnehmen nicht mehr sofort bezahlt, gleicht Abholung), FA-15 (Geld raus; Übergabe und „nie abgeholt“ bleiben), FA-16 (Abschluss je Mitarbeiter ruht; Tagesabschluss als Tor ohne Geld), FA-19 (Schicht ruht), K3 (Bedeutung `handed_over`), Querverweise in ADR 0010/0023, Roadmap, Q2.
- **Prototyp:** Übersicht — „Kassieren …“ wird „Abgeholt“, Schicht-Sperre und Kassen-Hinweise entfallen; Bestellung von Hand zeigt schon „fluvo kassiert nicht“.
- **Code (eigenes Arbeitspaket, nur auf Sirats Ansage):** Routen stilllegen, `closeBusinessDay` reduzieren, betroffene Tests umwidmen oder ruhend stellen — mit Begründung, nie passend gemacht; Prüfung mit `compliance-guard` und `tenant-isolation-guard`.
- **Compliance offen (Q2, Steuerberaterin, vor Pilotstart):** Ist fluvo ohne Kassierfunktion ein elektronisches Aufzeichnungssystem nach § 146a AO mit TSE-Pflicht? Welche GoBD-Pflichten bleiben für Bons und Bestellsummen?

## Wann neu bewerten

Wenn die Steuerberaterin Q2 beantwortet; wenn ein Restaurant doch in fluvo am Tresen kassieren will; wenn der Fahrer-Teil (ADR 0008) kommt und eine Bargeldabrechnung mitbringt.

## Nachtrag 2026-10-19 (AP-040) — umgesetzt und Präzisierung zu Punkt 6

**Umgesetzt in Commit `6cadb9f`** (Zweig `feat/annahme-app`, nicht gepusht; erste Scheibe von Epic AP-060). Die vier HTTP-Routen (`/orders/:id/collect`, `/shifts`, `/shifts/:id/settle`, `/settlements/:id/confirm`) sind nicht mehr registriert (generische 404); `closeBusinessDay` ist auf das Tor „keine an diesem `business_date` fällige Bestellung offen" reduziert; die Übergabe läuft geldfrei über `advanceOrder` (`received → handed_over`).

**Präzisierung zu Punkt 6 („… die Tabellen `order_collections`, `cash_settlements`, `cash_settlement_confirmations`, `staff_shifts` stehen ungenutzt"):** Ungenutzt stehen `order_collections`, `cash_settlements` und `cash_settlement_confirmations`. **`staff_shifts` dagegen wird weiter geschrieben, aber nur einmal je Person:** Bei der ersten Anmeldung einer Person legt `signIn` über `beginShift` genau eine offene Schicht an; jede weitere Anmeldung derselben Person bekommt dieselbe offene Schicht zurück, ohne neue Zeile (`changed:false`, partieller Unique-Index `staff_shifts_tenant_user_open_uq`). Da keine Schicht mehr abgeschlossen wird, bleibt **je Person dauerhaft genau eine** Zeile „open". Das Ereignis `staff.signed_in` schreibt `signIn` selbst bei jeder Anmeldung. Das bleibt **bewusst so** (Nachvollziehbarkeit der Anmeldung für Event- und Inhaber-Log); die Lösch-/Aufbewahrungsfrist dieser dauerhaft offenen Schicht-Zeilen ist offen (Anwalt A5, § 26 BDSG, open-questions Q10).

> **Der `signIn`→`beginShift`-Teil dieses Nachtrags ist ersetzt durch [ADR 0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) (2026-10-20, D1):** Mit AP-063 ruft `signIn` **kein `beginShift` mehr auf** — die Anmeldung legt **keine** neue `staff_shifts`-Zeile mehr an. Das „bleibt bewusst so" von oben ist damit umgekehrt: `staff_shifts` wird für neue Anmeldungen **nicht weiter geschrieben**; `beginShift` bleibt als Kern-Befehl ohne Aufrufer (nichts gelöscht, keine Migration). Die Nachvollziehbarkeit der Anmeldung trägt allein das Ereignis `staff.signed_in`. Bestehende offene Zeilen bleiben unverändert (Löschfrist weiter offen, Q10).

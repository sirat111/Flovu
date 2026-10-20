# AP-040 · Kassieren stilllegen (ADR 0033)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-10-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060); Bau erst nach Freigabe des Plans
- **Phase:** fertig
- **Rang:** 2.1 — Notwendigkeit: erste Scheibe von AP-060; setzt ADR 0033 im Code um, bevor die Annahme-App auf den Vertrag aufsetzt
- **Epic:** AP-060 (vorher AP-015)
- **In Arbeit seit:** 2026-10-19 · **Fertig am:** 2026-10-19

## Ziel

> Als Betreiber will ich, dass fluvo im Piloten nirgends kassiert, damit Abholung und Mitnehmen nur aufgenommen, bedruckt und übergeben werden und das Geld an der Kasse des Restaurants bleibt (ADR 0033).

Danach sind die Kassier-, Schicht- und Mitarbeiter-Abschluss-Wege über HTTP nicht mehr erreichbar; der Tagesabschluss bleibt als Tor „keine offene fällige Bestellung" ohne Geld. Kern-Befehle, Tabellen und Migrationen bleiben unangetastet, damit das Kassieren später ohne Neubau zurückkommen kann.

**Vorführung** (nur bei Code): Sirat sieht in `pnpm demo`, dass die Routen `/orders/:id/collect`, `/shifts`, `/shifts/:id/settle`, `/settlements/:id/confirm` abgelehnt werden (nicht vorhanden), dass eine Abhol-/Mitnehmen-Bestellung über `advanceOrder` von `received` nach `handed_over` wechselt (ohne Geld) und dass ein Tagesabschluss möglich ist, sobald keine fällige Bestellung mehr offen ist — ohne dass Mitarbeiter-Abschlüsse bestätigt sein müssen.

## Einordnung

- **Berührt:** [ENTSCHIEDEN Sirat 2026-10-18] ADR [0033](../decisions/0033-fluvo-kassiert-vorerst-nicht.md) (Produktschnitt) · [STACK] ADR [0023](../decisions/0023-tresen-zahlung-und-tagesabschluss-append-only.md) (für den Piloten ruhend, append-only bleibt) · [FEST 7] (Kassendaten nur anfügen — bleibt gültig) · [OFFEN] Q2 (§ 146a AO/TSE ohne Kassierfunktion, GoBD für Bons/Bestellsummen)
- **Business Brain:** nicht Teil dieses Pakets (keine vertraulichen Zahlen, kein Pilotname in Doku/Code)
- **Nicht Teil dieses Pakets:** Löschen von Kern-Befehlen (`recordCollection`, `beginShift`, `settleShift`, `confirmSettlement`), Ändern bestehender Migrationen, Entfernen der Tabellen `order_collections`/`cash_settlements`/`cash_settlement_confirmations`/`staff_shifts`; die Schichteröffnung beim Anmelden (`signIn` ruft weiter `beginShift`); Oberflächen; die fiskalische Klärung (Q2, Steuerberaterin)

## Abnahmekriterien

Prüfbar formuliert. Jedes wird am Ende einzeln abgehakt.

- [x] Die Routen `/orders/:id/collect`, `/shifts`, `/shifts/:id/settle`, `/settlements/:id/confirm` sind stillgelegt (nicht erreichbar) — mit Test, der das belegt.
- [x] `closeBusinessDay` prüft nur noch das Tor „keine an diesem `business_date` fällige Bestellung mehr in `received`"; die Bedingung „alle Mitarbeiter-Abschlüsse bestätigt" ist entfernt — mit Test.
- [x] Abholung/Mitnehmen laufen über `advanceOrder` `received → handed_over` ohne erfasste Zahlung (kein Kassier-Pfad nötig) — mit Test.
- [x] Die Kern-Befehle `recordCollection`/`beginShift`/`settleShift`/`confirmSettlement`, die Tabellen und alle Migrationen bleiben unverändert im Repo (nichts gelöscht, keine neue Migration).
- [x] Betroffene Tests zu Kassieren/Schicht/Mitarbeiter-Abschluss sind umgewidmet oder mit Begründung ruhend gestellt — kein roter Test wurde passend gemacht; jede Ruhendstellung trägt eine Begründung mit Verweis auf ADR 0033.
- [x] `pnpm check` grün (ADR 0028); `pnpm demo` läuft vollständig grün durch.
- [x] Zwei-Tenant-Prüfung für jede geänderte Route/Abfrage unverändert erfüllt (`tenant-isolation-guard`).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan (Phase 1), gegengelesen von `compliance-guard` und einem Code-Kritiker |
| 2 | `tdd-guide` | Tests zuerst: Routen nicht erreichbar, `closeBusinessDay` nur noch das Tor |
| 3 | `code-reviewer` | Prüfung ohne Vorwissen; einzige Kontrolle für entfernte tote Importe (siehe Risiko 2) |
| 4 | `compliance-guard` | append-only ([FEST 7]) gewahrt; Kassendaten-Tabellen/Migrationen unangetastet; GoBD-Folgen (Q2) benannt |
| 5 | `tenant-isolation-guard` | Zwei-Tenant-Prüfung für die geänderten Routen/Abfragen |
| 6 | `security-reviewer` | Stilllegen per 404: unangemeldete Aufrufe bekommen 404 statt 401 — keine neue Angriffsfläche |
| 7 | `database-reviewer` | entfernte Abfragen in `closeBusinessDay`, Advisory-Lock und `FOR UPDATE` intakt, keine Migration |
| 8 | `silent-failure-hunter` | das verbleibende Tor blockiert sichtbar und nennt offene Bestellungen weiter als IDs |
| 9 | `type-design-analyzer` | getrimmtes Ergebnis-Schema von `closeBusinessDay` ohne tote Felder |
| 10 | `architect` | Gegenlesen des Nachtrags zu ADR 0033/0023 (Schichten entstehen weiter beim Anmelden) |

## Schritte

Plan vom `planner` (2026-10-19), gegengelesen von `compliance-guard` und einem Code-Kritiker; Befunde eingearbeitet.

1. **`closeBusinessDay` auf das Tor reduzieren** (`packages/core/src/close-business-day.ts`, `packages/schemas/src/close-business-day.ts`). Schicht- und Abschluss-Abfrage entfernen, Advisory-Lock, `FOR UPDATE` und Doppelabschluss-Schutz behalten. Das Ergebnis `day_not_closable` trägt danach nur noch `open_due_orders`; Kern und Schema ändern sich zusammen, weil der Rückgabetyp aus dem Schema kommt. *Tests zuerst:* die beiden Blocker-Tests in `packages/core/test/close-business-day.db.test.ts` (offene Schicht, unbestätigter Abschluss) werden zu „blockiert nicht — der Tag schließt" umgewidmet; der Schema-Test `packages/schemas/test/close-business-day.test.ts` prüft die schmale Form und dass `.strict()` eine Zusatzliste abweist. Alle drei sind heute rot.
2. **Vier Routen stilllegen und `pnpm demo` umstellen** (`apps/api/src/routes/orders.ts`, `apps/api/src/app.ts`, `apps/api/demo/demo.ts`). Den `collect`-Handler aus `orders.ts` entfernen, `shiftRoutes` und `settlementRoutes` nicht mehr registrieren; die Dateien `shifts.ts` und `settlements.ts` bleiben unregistriert im Repo, damit die Reaktivierung nur das erneute Registrieren ist. Demo-Schritt 11 übergibt per `POST /orders/:id/advance {to: 'handed_over'}` statt `/collect` — im selben Schritt, sonst bricht `pnpm demo`. *Test zuerst:* neu `apps/api/test/retired-cashier-routes.db.test.ts` — mit gültiger Sitzung liefern alle vier Routen 404 (heute rot: 200/201/403). Die vier HTTP-Verhaltenstests `orders-collect`, `shifts-begin`, `shifts-settle`, `settlements-confirm` werden mit `describe.skip`, Begründung und ADR-0033-Verweis ruhend gestellt; die Kern-Befehle bleiben durch ihre Kern-Tests abgedeckt.
3. **Vorführung in `pnpm demo` ergänzen** (`apps/api/demo/demo.ts`): ein kurzer Abschnitt „fluvo kassiert nicht" zeigt die vier Routen mit 404, die Übergabe ohne Geld und einen Tagesabschluss, sobald keine fällige Bestellung offen ist. Das ist neuer Demo-Code, aber genau die Vorführung, die dieses AP zusagt.
4. `/review`, `/verify`, Vorführung, `/handoff` mit den Doku-Nachträgen unten.

**Abnahmekriterium 3 braucht keinen neuen Code:** `received → handed_over` ohne Zahlung geht heute schon (`packages/core/src/order-transitions.ts`) und ist durch `packages/core/test/advance-order.db.test.ts` (T2) belegt.

**Bestehende Tests, die bleiben:** alle Kern-Tests zu `recordCollection`, `beginShift`, `settleShift`, `confirmSettlement` (inklusive Nebenläufigkeit), `payment-derived`, `close-business-day-concurrency`, `apps/api/test/business-days-close.db.test.ts` (inklusive Zwei-Tenant), `packages/db/test/cash-data-append-only.db.test.ts`, `sign-in.db.test.ts`.

**Annahmen** (Jarvis entscheidet, Sirat kann widersprechen):

- Stilllegen heißt Registrierung entfernen, Antwort 404 — nicht eine ausdrückliche 410-Antwort, die je Route einen eigenen Handler bräuchte.
- Das Ergebnis-Schema wird auf `open_due_orders` getrimmt statt leere Listen mitzuschleppen.
- `RecordCollectionBodySchema` bleibt als ungenutzter Export mit Stilllegungs-Kommentar, wie die unregistrierten Routen-Dateien.

**Risiken:**

1. **Je Person bleibt eine Schicht dauerhaft offen.** `signIn` ruft `beginShift` und gibt `shift_id` zurück (`packages/core/src/sign-in.ts`); die erste Anmeldung einer Person legt genau eine offene Schicht an, weitere Anmeldungen verwenden sie wieder (`architect`, 2026-10-19). ADR 0033 und 0023 sagen „`staff_shifts` stehen ungenutzt" — das stimmt nur für die übrigen Kassentabellen. Plan: so lassen und den Wortlaut der ADRs in einem kurzen Nachtrag präzisieren (`architect` liest gegen).
2. **`pnpm check` findet tote Importe nicht.** Es gibt weder `noUnusedLocals` noch eine Lint-Regel gegen ungenutzte Variablen noch eine Regel gegen verwaiste Dateien. Bleiben Importe von `recordCollection` oder die Routen-Registrierungen stehen, bleibt `pnpm check` grün. Kontrolle ist deshalb ausdrücklich der `code-reviewer`; ein Querschnitts-AP für diese Regeln wird vorgeschlagen.
3. **Ruhende Tests altern lautlos**, bis das Kassieren zurückkommt. Bewusst so gewählt, weil ADR 0033 die Reaktivierung ohne Neubau vorsieht und diese Tests das Sicherheitsnetz dafür sind.
4. **Geldfreier Tagesabschluss im Prüfpfad:** `business_day.closed` wird weiter geschrieben, trägt aber keinen Kassenbezug mehr und könnte als Kassenabschluss missverstanden werden → als Ergänzung zu Q2 an die Steuerberaterin. Blockiert den Piloten, nicht dieses AP.

**Doku, die in Phase 6 nachgezogen wird:** `docs/code-uebersicht.md` (Routen als stillgelegt, Tagesabschluss geldfrei); `docs/roadmap.md`; Skill `fluvo-fiscal` (HTTP-Wege ruhen, Tabellen bleiben); K3 `zustand-bestellung.md` und FA-05/15/16/19 dünn („übergeben" statt „übergeben und bezahlt"); Nachtrag zu ADR 0033/0023 (Schichten beim Anmelden); `docs/open-questions.md`: Q2 um den geldfreien Tagesabschluss und den DSFinV-K-Export ohne Zahlart ergänzen, Anwaltsfrage A5 um Zweck und Aufbewahrung der nie abgeschlossenen Schichten; Hinweis, dass der fiskalische Storno (Q3) im Piloten gegenstandslos ist; Kommentare der stillgelegten Routen-Schemas in `packages/schemas/src/http/route-bodies.ts`.

## Arbeitszyklus

Nur bei Paketen mit Code. Reihenfolge ist verbindlich; jede Zeile wird beim Übergang abgehakt und bekommt einen Halbsatz Beleg.

- [x] 1 · Planen — Plan liegt vor (2026-10-19, `planner`, gegengelesen von `compliance-guard` und Code-Kritiker), **Sirat hat freigegeben** am 2026-10-19 („ich gebe nun AP 040 frei")
- [x] 2 · Testen zuerst — Tests geschrieben (`tdd-guide`, gegengeprüft von einem Kritiker ohne Vorwissen), waren rot aus dem richtigen Grund (2026-10-19): vier Routen-Tests in `retired-cashier-routes.db.test.ts` (200/201 statt 404), drei `close-business-day`-Tests (Tag schließt nicht; Ergebnis trägt noch Schicht-/Abschluss-Listen), ein Schema-Test (schmale Form abgewiesen). Zwei weitere Schema-Tests bewachen die Zielform und waren schon grün, weil das alte Schema die Nachricht aus anderem Grund ablehnt — nach dem Bau erneut geprüft. Vier HTTP-Tests ruhend (`describe.skip`, ADR 0033).
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen (2026-10-19): `apps/api` und `close-business-day` 102 grün, 11 ruhend; Schemas 389 grün; `pnpm typecheck` und `pnpm lint` grün; `pnpm demo` läuft vollständig grün, neuer Schritt 14 „fluvo kassiert nicht" (vier Routen 404, Tagesabschluss erst 409 wegen offener Bestellung, dann 200 trotz nie abgeschlossener Schicht)
- [x] 4 · Prüfen — `/review` durch code-reviewer, tenant-isolation-guard, security-reviewer, database-reviewer, compliance-guard, silent-failure-hunter, type-design-analyzer (ohne Vorwissen, 2026-10-19): alle sieben „einchecken", **Blocker: keine, wichtige Befunde: keine**. Umgesetzte Hinweise: Kopfkommentar „STILLGELEGT" in `routes/shifts.ts` und `routes/settlements.ts`, Demo-Benennung (Schritt 11, `statusAfterHandover`), doppelte Schrittnummer in `pnpm demo` (Zusatzabschnitte jetzt 18 und 19), veralteter Testname im Schema-Test. Offene Hinweise für Phase 6: Q2 (geldfreier Tagesabschluss, DSFinV-K ohne Zahlart), A5 (Schichten bleiben dauerhaft offen); außerhalb des Pakets: doppelte Fehlercode-Liste `CloseBusinessDayErrorSchema` neben der Union (bestand schon vorher).
- [x] 5 · Verifizieren — `/verify` (2026-10-19): `pnpm check` grün (Typen, Lint, Modulgrenzen, Format, 620 Unit-Tests, 878 DB-Tests grün, 11 ruhend); `pnpm demo` alle Schritte wie erwartet; `pnpm audit --prod` keine bekannten Schwachstellen; `security-reviewer` auf den Endstand und `code-reviewer` auf die Nachbesserungen: beide „einchecken", zwei veraltete Kommentare danach korrigiert. Erneut direkt vor dem Commit auf dem Endstand: alle Standards, 620 Unit- und 878 DB-Tests, Audit grün; frischer `security-reviewer`: einchecken, keine Blocker. Abdeckung der Pflichtbereiche: Mandantentrennung (Zwei-Tenant-Tests für `closeBusinessDay` und `/business-days/close` grün), Event-Log (`business_day.closed` unverändert), Zustandsmaschine (`advance-order.db.test.ts` T2: Übergabe ohne Geld). Die Prozentzahl von `pnpm test:coverage` misst nur Unit-Tests; die geänderten Stellen sind durch DB-Tests abgedeckt.
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo`, Schritte 11 und 14) bestätigt am 2026-10-19; Commit `6cadb9f`; `/handoff` mit `doc-updater`, `code-erklaerer` und Gegenlesen durch `architect`, Doku und Skill nachgezogen

## Braucht von Sirat

- ~~Freigabe dieses Plans und damit „Code bauen" für AP-040~~ — erteilt 2026-10-19.
- Schichteröffnung beim Anmelden: so lassen und nur den ADR-Wortlaut präzisieren (Empfehlung) oder ebenfalls stilllegen (größerer Eingriff in die Anmeldung, eigenes AP)? (angefragt 2026-10-19; ohne Antwort gilt die Empfehlung, der Bau von AP-040 hängt nicht daran)
- Vorführung am Ende (Phase 6).

## Ergebnis

**Entstanden** (Commit `6cadb9f`, Zweig `feat/annahme-app`, nicht gepusht): `apps/api/src/app.ts` und `routes/orders.ts` (vier Routen nicht mehr registriert), `routes/shifts.ts` und `routes/settlements.ts` als „STILLGELEGT" markiert, `packages/core/src/close-business-day.ts` und `packages/schemas/src/close-business-day.ts` (nur noch das Tor, Ergebnis nur `open_due_orders`), neuer Test `apps/api/test/retired-cashier-routes.db.test.ts`, vier HTTP-Tests ruhend, umgewidmete Tests in `close-business-day`, `apps/api/demo/demo.ts` (Schritt 11 ohne Geld, neuer Schritt 14). Keine Migration, kein Kern-Befehl und keine Tabelle gelöscht, keine neue Abhängigkeit.

**Geprüft:** Phasen 2 bis 5 wie im Arbeitszyklus oben; sieben Prüfer ohne Vorwissen ohne Blocker; `pnpm check`, `pnpm demo`, `pnpm audit --prod` grün; Vorführung von Sirat bestätigt.

**Doku nachgezogen:** Nachträge in ADR 0033 und 0023 (gegengelesen von `architect`; dabei korrigiert: je Person bleibt **genau eine** Schicht offen, nicht eine je Anmeldung), `docs/open-questions.md` (Q2 geldfreier Tagesabschluss und DSFinV-K ohne Zahlart, Q3 Storno nach Zahlung im Piloten gegenstandslos, A5 dauerhaft offene Schicht je Person), K3 `zustand-bestellung.md` und FA-19, Skill `fluvo-fiscal`, `docs/code-uebersicht.md`, `docs/roadmap.md`, Kommentare der stillgelegten Routen-Schemas in `packages/schemas/src/http/route-bodies.ts`.

**Offen:** Q2 an die Steuerberaterin und A5 an den Anwalt (blockieren den Piloten, nicht dieses AP). `pnpm check` findet ungenutzte Importe und verwaiste Dateien nicht — Vorschlag eines eigenen Querschnitts-AP. Hinweis `type-design-analyzer`: `CloseBusinessDayErrorSchema` doppelt die Fehlercodes der Ergebnis-Union (bestand schon vorher).

**Folge-Pakete:** AP-061 und AP-062 im Epic AP-060; sie warten auf Sirats Entscheidungen zu Abhängigkeiten, Design-System und HTTPS.

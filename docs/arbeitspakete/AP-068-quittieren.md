# AP-068 · Quittieren: Merkmal, Spalte und Jetzt-Leiste

- **Status:** in Arbeit
- **Angelegt:** 2026-10-21 · **Zuletzt geändert:** 2026-10-21 (Plan)
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Epic AP-060 (Ansage 2026-10-19), Bau nach Planfreigabe
- **Phase:** Sichern
- **Rang:** 2.8 — Notwendigkeit: ohne Quittieren fehlen der Übersicht die Spalte „Quittieren“ und die Jetzt-Leiste; vorgezogen vor AP-067 auf Sirats Ansage 2026-10-21
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-21 · **Fertig am:** —

## Ziel

> Als Aushilfe an der Annahme will ich eine neue KI-Bestellung mit einem Tipp quittieren, damit sie aus der Spalte „Quittieren“ verschwindet und alle wissen, dass sie gesehen wurde.

Quittieren ist ein Merkmal (`orders.acknowledged`), kein Zustand (ADR 0010, K3). Server: Kern-Befehl, Ereignis `order.acknowledged`, `POST /orders/:id/acknowledge`, UPDATE-Grant auf die Spalte. App: Spalte „Quittieren“, Jetzt-Leiste mit „Neue KI-Bestellung“ und Quittieren-Knopf, Wellen-Status im Blatt. Bon-Druck beim Quittieren bleibt bei AP-002.

**Vorführung:** Eine KI-Bestellung aus den Testdaten steht oben in der Jetzt-Leiste und in der Spalte „Quittieren“; ein Tipp quittiert sie — sie wandert in ihre Art-Spalte, die Jetzt-Leiste zeigt „Alles im Fluss“.

## Einordnung

- **Berührt:** [FEST] Regel 3 (Kern verzweigt nie nach Kanal), 4 (Merkmal statt Zustand, ADR 0015), 6, 7, 8 · [STACK] Spalten-Grant-Muster (ADR 0021/0022) · [ENTSCHIEDEN Sirat] K3 Z. 71 / FA-06 (Quittieren per Zeitknopf, `confirmed_minutes`) — **Abweichung nötig**, siehe Fragen · ADR 0010 · Lücken L40, N2-03 (und die Merkmal-Hälfte von N3-01, falls Frage 2 = ja) aus AP-060 · [OFFEN] L37 (zugesagte Zeit), K3 Z. 167 (zwei- oder dreiwertiges Merkmal — nicht hier), Website-Bestellungen quittieren?
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Zwangsdruck nach 2 Minuten und Restzeit-Balken (Druck, AP-002), Live-Meldung (AP-067), zugesagte Uhrzeit (L37), Merkmal „unquittiert gedruckt“ (kommt mit dem Druck als eigenes Ereignis/Spalte, nicht als Umbau von `acknowledged`), `acknowledged_at` (Zeitpunkt steht in `order_events.occurred_at` — keine zweite Wahrheit), Rate-Limit auf Befehlsrouten, Offline-Warteschlange (ADR 0013)
- **Reste aus AP-066, hier mitgenommen (Sirat 2026-10-21):** ehrlicher Toast bei `changed:false`, eigener 403-Text ohne „Erneut versuchen“, Doppel-Ansage nach Befehl, „Eingang“ als Vorlese-Zusatz in der Jetzt-Leiste; optional gemeinsames `api/http.ts`

## Abnahmekriterien

- [ ] Kern-Befehl `acknowledgeOrder` quittiert nur **offene** Bestellungen (`OPEN_STATES`, nicht `status='received'` fest) des eigenen Tenants; zweite Quittierung `changed:false` ohne Ereignis und ohne Fehler (K3-T17); beendete Bestellung typisiert abgelehnt (409, K3-T18); fremder Tenant 404 und Zeile unverändert (K3-T19); genau ein `order.acknowledged` mit Akteur = Mitarbeiter-ID, Payload leer und personenfrei; der Kern liest `channel` nicht (Regel 3).
- [ ] Migration: `GRANT UPDATE ("acknowledged")` für `fluvo_app`, Grant-Matrix-Test erweitert, Belegspalten bleiben gesperrt; keine neue Spalte.
- [ ] Route `POST /api/orders/:id/acknowledge` mit strengem Body (nur `idempotency_key`), Akteur nur aus der Sitzung, 404 identisch für fremd/unbekannt/ungültig, Herkunftsprüfung (ADR 0037) greift, Log ohne Personendaten.
- [ ] Falls Frage 2 = ja: `createOrder` nimmt `acknowledged` als Tatsache vom Eingang entgegen (manuelle Route setzt `true`, KI/Demo `false`); der HTTP-Body darf das Feld **nicht** öffnen (400); der Kern verzweigt weiterhin nicht nach Kanal.
- [ ] App: Spalte „Quittieren“ als erste von drei (unquittierte Bestellungen nur dort), Jetzt-Leiste mit Eingangszeit groß, „Eingang“-Vorlese-Zusatz und echtem Quittieren-Knopf, „+ N weitere“, Blatt mit Quittieren als Haupt-Aktion und Wellen-Text „Quittiert“ (nie „Bon gedruckt“); ein Tipp ohne Rückfrage (Frage 3), Doppeltipp abgefangen; die Regel „wer muss quittieren“ steht an **einer** Stelle.
- [ ] Reste aus AP-066: Toast bei `changed:false` („war bereits …“), 403-Text ohne „Erneut versuchen“, genau eine Ansage je Befehl — je mit Test.
- [ ] Fehlerwege sichtbar: Konflikt/404 → Hinweis „inzwischen geändert“, Netz/Zeitlimit/Serverfehler → Hinweis, Sitzung abgelaufen → Anmeldung; nichts hängt stumm.
- [ ] Drei Spalten bei 360 px ohne seitliches Scrollen, Tippziele ≥ 44 px, axe hell/dunkel ohne Verstöße; `pnpm check` und `pnpm test:e2e` grün; `pnpm demo` hat einen Quittieren-Abschnitt; Vorführung von Sirat bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Ereignis-Vertrag |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `tenant-isolation-guard`, `database-reviewer`, `react-reviewer`, `a11y-architect` | Wächter |
| 4 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan, Freigabe (unten). 2. Server-PR S1–S3(b). 3. App-PR S4–S7. 4. `/review`, `/verify`, Vorführung, `/handoff`.

## Plan (Phase 1, 2026-10-21) — `planner` + `architect`

**Architektur-Befund (`architect`):** Kein [FEST]-Punkt gefährdet. Kein neues bewegliches Teil, keine neue Tabelle, keine neue Spalte, kein neuer Anbieter. Regel 3 bleibt gewahrt, solange der Kern den Kanal nicht liest; die heutige Kanal-Regel (`channel==='voice' && !acknowledged`) steht dreimal in der App (`NowBar.tsx:20`, `OrderColumns.tsx:131`, `OrderDetailSheet.tsx:235`) — geprüft. Es gibt heute **keinen** UPDATE-Grant auf `orders.acknowledged` (geprüft gegen alle Migrationen). Ja/Nein-Merkmal bleibt; „unquittiert gedruckt“ ist ein **unabhängiges** Merkmal (eigenes Ereignis `order.printed_unacknowledged`, kommt mit dem Druck) — eine dreiwertige Union würde die nachträgliche Quittierung (L40) unsichtbar machen. ADR: Nachtrag zu ADR 0022 (Grant) und zu ADR 0010 (Quittieren zunächst ohne Zeitwahl und ohne Bon; ggf. Hand-Bestellung = direkt quittiert aus der Eingangsschicht); kein eigener ADR nötig. Nach Sirats Ja: Nachträge in K3 Z. 71/167, FA-06, FA-05:120 (`doc-updater`).

**Server-PR** (`feat/ap-068-quittieren-server`)

| # | Schritt | Dateien | Tests zuerst (rot) | Prüfer | Aufwand |
|---|---|---|---|---|---|
| S1 | Schemas, Grant-Migration, ADR-Nachträge | `packages/schemas/src/order-event.ts` (`order.acknowledged`), neu `acknowledge-order.ts` (Input/Result/Payload strict leer), `http/route-bodies.ts`, Migration `0016_…` (nur `GRANT UPDATE ("acknowledged")`), `packages/db/test/grants-matrix.db.test.ts` | Body lehnt `acknowledged`/`tenant_id`/`role`/`confirmed_minutes` ab; `fluvo_app` darf `acknowledged` schreiben, Belegspalten und `order_events` bleiben gesperrt | `database-reviewer`, `type-design-analyzer`, `architect` | 0,5 Sitzung |
| S2 | Kern-Befehl `acknowledgeOrder` | neu `packages/core/src/acknowledge-order.ts` nach Muster `advance-order.ts`: `select … for update`, offen über `OPEN_STATES`, bedingtes `update … where acknowledged=false`, `appendOrderEvent` + `assertRecorded` in einer Transaktion; kein `channel`-Zugriff | Erstquittung → `true` + genau ein Ereignis, Status bleibt; zweite → `changed:false` ohne Ereignis; gleicher Idempotenz-Schlüssel; beendet → `not_open`; unbekannt → `not_found`; **Zwei-Tenant**; zwei parallele Quittungen → ein Ereignis | `tenant-isolation-guard`, `database-reviewer`, `compliance-guard`, `silent-failure-hunter` | 1 Sitzung |
| S3 | Route + Demo | `apps/api/src/routes/orders.ts` (Muster `advance`), `apps/api/demo/demo.ts` Abschnitt 21 | 200 `changed:true` → `changed:false`; 404 fremd/unbekannt/ungültig identisch; 409 beendet; 400 Fremdfeld; 401 ohne Sitzung; Herkunftsprüfung; `logger-no-pii` | `security-reviewer`, `tenant-isolation-guard`, `code-reviewer` | 0,5–1 Sitzung |
| S3b | *(nur bei Frage 2 = ja)* Eingang markiert „direkt quittiert“ | `CreateOrderInputSchema`, `create-order.ts`, `routes/orders.ts` (manuelle Route setzt `true`); `CreateOrderBodySchema` öffnet das Feld **nicht**; Seed legt Hand-Bestellungen quittiert an | Standard `false`, explizit `true` gespeichert; `POST /orders` legt quittiert an; Body mit `acknowledged` → 400 | `tenant-isolation-guard`, `code-reviewer` | 0,5 Sitzung |

**App-PR** (`feat/ap-068-quittieren-app`)

| # | Schritt | Dateien | Tests zuerst (rot) | Prüfer | Aufwand |
|---|---|---|---|---|---|
| S4 | API-Schicht | `apps/web-staff/src/api/orders.ts`: `acknowledgeOrder`, Ergebnis trägt `changed` (200-Body Zod-geprüft), neuer Fall `forbidden`; optional `api/http.ts` (nur wenn < ~80 Zeilen Umbau, Frage 5) | je Status das Ergebnis; `changed:false` kommt durch; 403 → `forbidden`; kaputter Body → `error` | `code-reviewer`, `silent-failure-hunter` | 0,5 Sitzung |
| S5 | Reste aus AP-066 | `OrdersView.tsx` (`runCommand`), `ConfirmAdvanceDialog.tsx`, `CancelSheet.tsx`, `NowBar.tsx` | `changed:false` → „war bereits …“; 403 ohne Wiederholen-Knopf; nach Erfolg genau **eine** `role=status`-Region spricht; Name der Zeit beginnt mit „Eingang“ | `silent-failure-hunter`, `a11y-architect`, `react-reviewer` | 0,5–1 Sitzung |
| S6 | Quittieren in der Oberfläche | `OrderColumns.tsx` (Spalte „Quittieren“ erste von drei, Prototyp `render.js:330–356`, `btn--attention`), `NowBar.tsx` (echter Knopf, „+ N weitere“), `OrderDetailSheet.tsx` (Haupt-Aktion, Wellen-Text „Quittiert · Bon noch nicht gedruckt“), `OrdersView.tsx` (Handler, ggf. Ebenen-Hook), `styles.css` (`lane--ack` auf Tokens), neu `orders/needs-ack.ts` als die **eine** Stelle der Regel | Spaltenzuordnung; genau ein Aufruf je Tipp; Toast, Neuladen, Fokus; Leiste mit/ohne wartende („Alles im Fluss“); Blatt vorher/nachher; Konflikt sichtbar; Zustand nie nur über Farbe; keine Personendaten | `react-reviewer`, `a11y-architect`, `compliance-guard`, `code-reviewer` | 1–1,5 Sitzungen |
| S7 | E2E, Seed, Vorführung | `e2e/uebersicht.spec.ts` (Test 2 erwartet heute „Bald“ — Anforderung geändert, Anpassung mit Begründung im Commit), `apps/api/seed/run-seed.ts` (zweite unquittierte KI-Bestellung Abholung; Akteur der KI-Bestellung `voice` statt `user:…`, K3 Z. 60) | Mutationstest mit frischem Seed: Leiste + Spalte → Tipp → Toast → in „Lieferungen“, „Alles im Fluss“, bleibt nach Neuladen; aus dem Blatt; axe hell/dunkel mit drei Spalten; 360 px; keine CSP-/Konsolenfehler | `a11y-architect`, `code-reviewer` | 0,5–1 Sitzung |

**Reihenfolge:** S1 → S2 → S3 (→ S3b) als Server-PR; danach S4 → S5 ‖ S6 → S7 als App-PR. Vorführbar nach S6. **Summe 5–7 Sitzungen** — mehr als die Größe M aus AP-060; die AP-066-Reste machen etwa eine Sitzung aus.

**Risiken:** drei Spalten auf 360 px und Tablet-Breite früh im Browser prüfen (Lehre AP-064) · ohne Live-Meldung sieht ein zweites Tablet die Quittung erst beim Neuladen — „auf beiden Tablets“ (AP-060 Z. 60) wird erst mit AP-067 wahr, in der Vorführung offen sagen · Wellen-Text darf keinen Druck behaupten · Mutations-E2E brauchen frischen Seed, Läufe nie parallel (Lehre AP-066) · `createOrder` ist Tests-zuerst-Bereich mit vielen bestehenden Tests (S3b).

**Festgelegt beim Bauen (Architekt-Empfehlung, kein Fachthema):** Eine bereits quittierte Bestellung, die inzwischen beendet oder storniert ist, antwortet auf eine erneute Quittierung mit `changed:false` (Idempotenz vor Offen-Prüfung, K3-T17); nur eine **un**quittierte beendete Bestellung ergibt `not_open`.

**Annahmen (falls Sirat nicht widerspricht):** beide Rollen (`owner`, `annahme`) dürfen quittieren · kein „Quittiert um“ in der Oberfläche · kein Rate-Limit auf der neuen Route (wie `advance`/`cancel`) · keine neue Abhängigkeit, kein neuer externer Dienst · keine Bestandsdaten außer Test-/Entwicklungsdaten → nichts nachträglich befüllen.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-10-21
- [x] 2 · Testen zuerst — 49 Server-Tests geschrieben (Schemas, Grant-Matrix, Kern inkl. Zwei-Tenant und Nebenläufigkeit, Route, `createOrder` S3b, Log ohne Personendaten), 43 rot aus dem richtigen Grund (fehlender Export / Route / Grant / Schemafeld), 6 grüne Wächter für Bestehendes — 2026-10-21
- [x] 3 · Bauen — Server-Teil S1–S3b gebaut, alle Tests grün, `pnpm check` grün (1.169 Unit, 997 DB), `pnpm demo` Abschnitt 21 läuft — 2026-10-21. Abweichungen: gemeinsame strikte Fehlerform statt Glied je Fehler; Route prüft die ID vorab und antwortet 404 wie bei fremd/unbekannt
- [x] 4 · Prüfen — `/review` am 2026-10-21 durch `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `type-design-analyzer`, `compliance-guard` (alle ohne Vorwissen). **Blocker: keine.** Wichtig: (1) `acknowledged` fehlte in der Payload von `order.created` → eingebaut (Tests zuerst); (2) DB lässt `true→false` zu, nur der Kern verhindert es → **Q68** (bereichsweit, wie `status`). Kleine Hinweise eingebaut: Testname Idempotenz, Demo prüft `acknowledged` der fremden Bestellung, `as`-Cast im Test durch Schema-Parse ersetzt, drei Warum-Kommentare im Schema, veralteter Kommentar in `schema/orders.ts`. Reste siehe Ergebnis.
- [x] 5 · Verifizieren (Server-Teil) — `/verify` 2026-10-21: `pnpm check` grün (Typen, Lint, Spuren 0, Modulgrenzen 517 Module, Format, 1.169 Unit, 999 DB + 11 übersprungen wie im Bestand) · `pnpm audit --prod` ohne Befund · `pnpm test:coverage` gelaufen (nur Unit-Projekt; Kern-Logik ist DB-getestet) · Pflichtbereiche je mit Tests: `createOrder`, Mandantentrennung (Zwei-Tenant Kern + Route), Idempotenz (Wiederholung, Schlüssel, Nebenläufigkeit), Event-Log (genau ein Ereignis, Payload personenfrei) · `security-reviewer` + `compliance-guard` Nachcheck auf dem Endstand grün. **Benannte Abweichungen:** keine. Hinweis `compliance-guard`: Ausdruck `data.acknowledged ?? false` steht zweimal (Spalte + Payload) → Konstante wäre robuster; Test „explizit false“ und Spalte-vs-Ereignis-Vergleich fehlen (Ergänzung, keine Pflicht).
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- **Frage 1 — Zeitwahl:** Quittieren jetzt mit **einem Tipp ohne Zeitwahl**; `confirmed_minutes` kommt mit L37 als optionales Feld im selben Ereignis `order.acknowledged` (alte Ereignisse bleiben gültig)? Weicht von K3 Z. 71 / FA-06 ab, braucht Nachtrag. Empfehlung: ja. Alternative: Zeit jetzt mitbauen → Paket wächst von M auf L (Zeitraster K8, `quoted_minutes`, Zeitknöpfe).
- **Frage 2 — Hand-Bestellung = direkt quittiert schon hier (S3b)?** Dann entscheidet nur noch der Server, die App prüft nur `!acknowledged`, der Kern bleibt kanalblind. Empfehlung: ja. Alternative: bleibt bei AP-070, die App behält die Kanal-Regel (gebündelt in `needs-ack.ts`); dann ließe sich eine Hand-Bestellung per API sinnlos „quittieren“ — harmlos, aber ein Ereignis ohne Sinn.
- **Frage 3 — ein Tipp ohne Rückfrage?** Empfehlung: ja (kein Statuswechsel, idempotent; die Rückfrage-Regel aus AP-066 gilt für Statuswechsel).
- **Frage 4 — darf eine unquittierte KI-Bestellung ohne Quittieren beendet/storniert werden?** Empfehlung: Server sperrt es nicht (Papier-Notfall); Oberfläche zeigt bei unquittierten nur „Quittieren“ als Haupt-Aktion, Storno bleibt im Blatt erreichbar.
- **Frage 5 — `api/http.ts` auslagern** in diesem AP (nur wenn klein) oder später?
- ~~Freigabe des Plans~~ — **erteilt 2026-10-21**, alle fünf Empfehlungen angenommen: (1) Quittieren ohne Zeitwahl, `confirmed_minutes` später als optionales Feld (Nachtrag K3/FA-06 nötig); (2) Hand-Bestellung = direkt quittiert aus der Eingangsschicht, S3b ist Teil des Pakets; (3) ein Tipp ohne Rückfrage; (4) Server sperrt Storno/Ende bei unquittierter Bestellung nicht; (5) `api/http.ts` nur, wenn klein. Start mit dem Server-PR.

## Ergebnis

Wird beim Abschluss ausgefüllt.

**Reste aus der Server-Prüfung (bewusst nicht in diesem AP):**
- Wiederverwendeter `idempotency_key` (schon für ein anderes Ereignis vergeben) → 500 statt typisierter Antwort; gilt gleichermaßen für `advance`/`cancel`/`amend` → bereichsweit typisieren, eigenes kleines AP oder beim nächsten Kern-Befehl (`security-reviewer`, `database-reviewer`, `code-reviewer`).
- Ungültige Bestell-ID: `acknowledge` antwortet 404 (wie fremd/unbekannt), `advance`/`cancel`/`amend` antworten 400 → angleichen, Folgeaufgabe (`code-reviewer`).
- Kein Rate-Limit auf Befehlsrouten mit Sitzung — bekannter Rest aus AP-066 (`security-reviewer`).
- **Voice-Adapter (später):** `CreateOrderInputSchema` kennt jetzt `acknowledged`; die Function-Call-Argumente der KI müssen das Feld (wie `channel`, `actor`) ausschließen, sonst könnte die KI eine Bestellung „quittiert“ anlegen → Vermerk für den Voice-AP, Test vorsehen (`security-reviewer`, `type-design-analyzer`, `code-reviewer`).
- Zwei-Tenant-Kern-Test liest Ereignisse nur im Kontext von A; Gegenprobe unter B fehlt (technisch durch FK + RLS ausgeschlossen) (`tenant-isolation-guard`).
- Leeres `catch` beim `app.close()` in der Demo — Bestandsmuster des Demo-Skripts, kein Produktionscode (`security-reviewer`, `code-reviewer`).
- `docs/entwicklung.md` nennt die Demo noch mit „18 Schritten“, es sind 21 → `doc-updater` in Phase 6.

# Übergabe 2026-11-04 · AP-078 Lieferadresse weich, Zwischenstand

Zweig im Hauptordner: `feat/ap-078-s3-nachtragen`. Sirat hat AP-078 angesagt; fertige Scheiben darf Jarvis committen, pushen und als PR öffnen. **Mergen und Vorführen bleiben bei Sirat.** Regeln wie immer: `CLAUDE.md`, `.claude/agents/jarvis.md`, nichts aus dem Business Brain nach außen.

## Erledigt

**Geprüft**

| Stück | Inhalt | Stand |
|---|---|---|
| #61 bis #67 | Abgleich-Pakete | in `main`; AP-081, 082, 083 `fertig (geprüft)` |
| S1 | Lesewege vertragen die Adresslücke, Merkmal `delivery_address_pending` | [#68](https://github.com/siratjan/Fluvo/pull/68) gegen `main`, CI grün, wartet auf Merge |
| S2 | `createOrder` nimmt die Lücke von Personen an; Adressfelder trimmen und lehnen unsichtbare Zeichen ab | [#69](https://github.com/siratjan/Fluvo/pull/69) Entwurf auf #68; `pnpm check` und 504 e2e lokal grün; CI rot durch den Wackel-Test `App.anmelden-outage`, Neulauf angestoßen, Ergebnis offen |
| P | Prototyp nachgezogen | von Sirat bestätigt samt fünf Empfehlungen, siehe AP-078 |

**Ungeprüft**

- **S3 Kern-Befehl `completeDeliveryAddress`:** gebaut, im Arbeitsbaum uncommittet. `pnpm check` laut Bau-Bericht grün (5148 Unit/Web, 1839 DB). Sechs Prüfer und `pnpm test:e2e` laufen zum Zeitpunkt dieser Notiz noch in der alten Sitzung; die Befunde kommen per Nachricht an die Sitzung, die AP-078 fortsetzt.
- Nichts aus AP-078 ist vorgeführt, nichts am echten Tablet geprüft.
- AP-084, Zustand „geschlossen“: Sirat hat ihn noch nicht gesehen, deshalb nicht `fertig (geprüft)`. Vorführen mit `pnpm seed:closed`, zurück mit `pnpm seed`.

## Entscheidungen

- Preisregel „ohne“: Variante A, Ausgleich bis höchstens zum Wert der Extras (Q62). Bau nach AP-078, Form mit `architect`.
- „Adresse nachtragen“ sperrt nichts, auch nicht das Beenden. Straße und Hausnummer werden nur zusammen nachgetragen, das Stockwerk optional. Nachtragen nur an offenen Bestellungen, nur im Detailblatt der Übersicht.
- Technische Form: Nachträge 2026-11-04 in ADR 0040 und ADR 0022, Status vorgeschlagen. Sirat bestätigt sie bei der Vorführung.
- Ausdrucken: Knopf nur auf „Heute“, echter Bon nach ADR 0039, Drucker bestellt, noch nicht da ([AP-086](../arbeitspakete/AP-086-nachdruck-heute.md)).

## Geänderte Dateien (die wichtigsten)

- `packages/schemas/src/delivery-address.ts`, `street.ts`, `create-order.ts`, `http/order-reads.ts`, `complete-delivery-address.ts`
- `packages/core/src/order-list-rows.ts`, `order-reads.ts`, `day-orders.ts`, `complete-delivery-address.ts`
- `apps/api/src/routes/orders.ts`, `apps/api/seed/run-seed.ts`
- `apps/web-staff/src/orders/format.ts`, `CancelSheet.tsx`, `today/day-search.ts`
- `docs/konzept/oberflaechen/prototyp/`

## Offen / blockiert

- **Sirat:** #68 mergen, dann #69 und S3. Nach drei offenen PRs Merge-Runde (Retrospektive). Kein Auto-Merge.
- **Sirat, bei der Vorführung:** „Neu laden“ entfernen?; Bestellart in „Quittieren“ nur für Vorleser; Hinweis „Geschlossen“ unter der Eingabespalte (Q83); keine Ausnahme „trotzdem anlegen“; Telefon-KI außerhalb der Öffnungszeit; Positionsblatt zieht gleiche Gerichte zusammen.
- **Vor dem Voice-Bau:** Q85. **Beim Löschweg:** Q84.
- **Wackel-Tests:** rund jeder dritte volle Lauf rot, auch in der CI. Eigene Sitzung.
- **Abends:** AP-049; Sammelliste aus den Prüfungen steht dort (die Datei ist noch nicht im Repo, die Zeile in der Übersicht wird beim Commit herausgehalten).
- Nicht ins Repo: `docs/audits/`, `AP-049`, `docs/handoffs/2026-11-03-audit-november.md`. Technik für die Übersicht: README ohne die Zeile mit `[AP-049](` per `git hash-object -w` und `git update-index --cacheinfo` stagen.

## Nächster Schritt

1. Prüfbefunde zu S3 abarbeiten, Tests zuerst. `pnpm check`, `pnpm test:e2e`, `pnpm audit --prod` im Hauptordner, dann S3 committen und als PR auf #69 stapeln. Doku-Zeilen: Ergebnis in AP-078.
2. Prototyp: „Adresse merken?“ entfällt ohne Straße, noch nachziehen.
3. T1: Hinweis statt Sperre am Tablet (`order-draft.ts`, `NewOrderPage.tsx`, `DeliveryFields.tsx`), mit dem Pflichtpunkt zum unsichtbaren Zeichen am Feld. Tests, die Straße und Hausnummer als Sperre prüfen, ändern sich wegen F12, mit Begründung im Commit.
4. T2: Kennzeichnung (`AddressNeededMark`), „Übergaben nachgetragen“ übernehmen, Bon-Anforderung in FA-06.
5. T3: Nachtrag-Blatt im Detail der Übersicht.
6. Ganzen Bildschirm gegen den Prototyp prüfen, Vorführung am Tablet, `/handoff` mit `doc-updater` und `code-erklaerer`, AP-078 abschließen. Danach „ohne“.

`pnpm seed`, `pnpm serve:e2e` und `pnpm test:e2e` machen den Geräte-Code ungültig und teilen sich eine Datenbank: Nie parallel zu einer Vorführung oder einem anderen DB-Lauf. Bleibt nach einem Abbruch Port 4178 belegt, den Prozess von dort beenden. Geräte-Code und PINs stehen in der Ausgabe von `pnpm seed`, nie ins Repo.

## Retrospektive

- **Gut:** Prüfer ohne Vorwissen fanden, was Tests nicht fanden: unsichtbare Zeichen hebeln die Akteur-Regel aus, die Liste hätte die PLZ unnötig gelesen.
- **Gebremst:** Volle Prüfrunden je Scheibe kosten viel; Wackel-Tests und der Sitzungsneustart kosteten zusätzlich. Eine Rückfrage von Jarvis hat Sirats Wort „drücken“ (Ausdrucken) erst falsch gelesen; nachfragen statt Annehmen hat es aufgelöst.
- **Ändern:** Bei Scheiben ohne Oberfläche zwei Fachprüfer und `code-reviewer` als Grundbesetzung, Wächter nur nach berührtem Bereich. WIP eingehalten (AP-078 Bau, AP-079 Klär). Keine Konzept-Zeitbox berührt.

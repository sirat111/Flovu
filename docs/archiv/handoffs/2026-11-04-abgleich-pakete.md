# Übergabe 2026-11-04 · Abgleich-Pakete nach dem Prototyp-Vergleich

Zweig: `feat/ap-084-oeffnungszeit` (Spitze des Stapels). Sirat hat am 2026-11-03 erlaubt, die Pakete ohne weitere Freigabe zu bauen, zu committen, zu pushen und als PR zu öffnen. Mergen und Vorführen bleiben bei ihm.

## Erledigt

**Geprüft** (je `pnpm check`, volle E2E-Suite, `pnpm audit --prod`, Prüfung ohne Vorwissen, `security-reviewer`; zuletzt 4688 Unit/Web, 1482 DB, 504 E2E, alles grün):

| Paket | Inhalt | PR | Basis |
|---|---|---|---|
| AP-070 E-f | Straße springt zur Hausnummer, Hinweis statt Knopf zu Abholung | [#61](https://github.com/sirat111/Fluvo/pull/61) | `main` |
| AP-083 | Knöpfe der Übersicht bei Ausfall gesperrt mit Grund | [#62](https://github.com/sirat111/Fluvo/pull/62) | #61 |
| AP-082 | Heute und Übersicht: Symbole, weniger Text, Beschriftung nicht mehr abgeschnitten | [#63](https://github.com/sirat111/Fluvo/pull/63) | #62 |
| AP-081 | Zettel zeigt immer die Beträge des Servers, Warenwert schon ohne Ort | [#64](https://github.com/sirat111/Fluvo/pull/64) | #63 |
| AP-075 | Positionsblatt: Größe, Preis, Stücke | [#65](https://github.com/sirat111/Fluvo/pull/65), [#66](https://github.com/sirat111/Fluvo/pull/66) | #64, #65 |
| AP-084 | Öffnungszeit für alle Bestellarten, Hinweis mit nächster Öffnung | [#67](https://github.com/sirat111/Fluvo/pull/67) | #66 |

Ganzer Bildschirm von Übersicht, Heute und Positionsblatt per Foto gegen den Prototyp verglichen (1280 × 800).

**Ungeprüft**

- Von Sirat nicht vorgeführt; deshalb keins der Pakete `fertig (geprüft)`.
- Am echten Tablet nichts geprüft: Vorleser, Bildschirmtastatur, Tipp-Schutz der neuen Knöpfe, 200 % Zoom, Sonnenlicht.
- CI läuft nur für #61 gegen `main` vollständig sicher; die Entwürfe wurden lokal geprüft.

## Entscheidungen

Alle in ADR 0040, Nachträge 2026-11-03. Technische Form von Jarvis mit `architect`, Sirat bestätigt bei der Vorführung:

- Vorschau einer Lieferung ohne Ort: Zustand `awaiting_place`, Urteil `incomplete`, nie eine geratene Gebühr.
- Stückpreis und Summe je Gericht kommen als Anzeige-Felder vom Server, der Client rechnet nichts.
- Öffnungszeit: eine Prüfung in `quoteOrder`, steht im Urteil ganz oben; `amendOrder` ist nicht gesperrt.

## Geänderte Dateien (die wichtigsten)

- `packages/schemas/src/http/order-preview.ts`, `packages/core/src/order-quote.ts`, `opening-state.ts`, `order-pricing.ts`
- `apps/web-staff/src/new-order/`: `PositionSheet.tsx`, `use-position-sheet.ts`, `piece-amounts.ts`, `opening-text.ts`, `OrderTicket.tsx`, `NewOrderPage.tsx`
- `apps/web-staff/src/today/`, `apps/web-staff/src/orders/`
- `package.json`: Skript `seed:closed`; neue E2E-Specs `positionsblatt*.spec.ts`, `geschlossen.spec.ts`, `heute-uebersicht-auf-einen-blick.spec.ts`, `offline-knoepfe.spec.ts`

## Offen / blockiert

- **Warten auf Sirat:** Merge von #61, Vorführung, die Fragen in den AP-Abschnitten „Für die Vorführung“. Dazu „Neu laden“, Q62 (Preisregel „ohne“), Ort des Hinweises „Geschlossen“, Ausnahme „trotzdem anlegen“, Telefon-KI außerhalb der Öffnungszeit.
- **Nicht begonnen, weil nicht freigegeben:** AP-080 „Adresse merken“ (neue Kundendaten, Q10 beim Anwalt), AP-049 (abends; Dependabot, Playwright in CI, Vite 8).
- **Danach:** Gerätedurchgang AP-070 E-e, Checkliste in die AP-Datei; erst dann AP-070 schließen.
- **Wackel-Tests, Ursache offen:** `App.offline` „fragt nach der Rückkehr genau eine neue Vorschau“, `App.today-outage`, `App.overview-outage`, `App.anmelden-outage`. `App.overview` „nimmt ?order= beim Abmelden“ ist behoben: Der Test prüfte vor dem Effekt. Vermutlich dasselbe Muster bei den anderen; lohnt ein kleines AP.
- Vault: Der gestrichene Markteintrittstermin steht dort noch; Auftrag liegt bei Sirat.
- Nicht ins Repo: `docs/audits/prompt-codebase-audit-2026-11.md`; `AP-049` und `docs/audits/2026-11-02/` liegen unversioniert; die Zeile AP-049 in der Übersicht wird beim Commit herausgehalten.

## Nächster Schritt

Sirat führt am Tablet vor, der Server läuft unter https://192.168.178.54:8443. Nach dem Merge von #61: bei #62 `gh pr edit 62 --base main`, `gh pr ready 62`, CI abwarten, Sirat mergt; dann #63 genauso und so weiter den Stapel hinunter. Befunde aus der Vorführung als Nacharbeit in die jeweilige Scheibe, danach AP auf `fertig (geprüft)` setzen.

`pnpm seed`, `pnpm serve:e2e` und `pnpm test:e2e` machen den Geräte-Code ungültig. `pnpm serve:e2e` baut außerdem neu; danach `serve-geraet` neu starten. `pnpm seed:closed` schließt das Testrestaurant für die Vorführung von AP-084, `pnpm seed` macht das rückgängig.

## Retrospektive

- **Gut:** Tests zuerst und mehrere Prüfer ohne Vorwissen haben echte Fehler gefunden: die verdeckte Preiszeile, das still übersprungene Extra bei „Alle“, die falsche fette Summe bei gesetztem Preis.
- **Gebremst:** Jede Scheibe braucht rund zehn Minuten E2E, Wackel-Tests stören die Endprüfung, und ohne Merge wächst der Stapel auf sechs PRs.
- **Ändern:** Einen Stapel künftig bei drei PRs anhalten und um eine Merge-Runde bitten. WIP eingehalten: Gebaute Pakete gingen zurück auf `freigegeben`, höchstens ein Bau-Paket lief. AP-079 belegt weiter den Klär-Platz. Keine Konzept-Zeitbox berührt. Eine Änderung am Ablauf schlage ich nicht als ADR vor, nur diese Faustregel.

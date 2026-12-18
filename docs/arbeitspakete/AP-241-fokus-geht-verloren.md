# AP-241 · Tastatur-Fokus geht nach einem Tipp nicht mehr verloren

- **Status:** in Arbeit
- **Angelegt:** 2026-12-18 · **Zuletzt geändert:** 2026-12-18
- **Herkunft:** Vorschlag Jarvis (Fund aus [Flovu#356](https://github.com/sirat111/Flovu/pull/356))
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-18
- **Phase:** Sichern
- **Rang:** 2.95415 — Notwendigkeit: kann jeden Pull Request am Pflicht-Tor `e2e-gate` zufällig rot machen und nimmt Menschen mit Tastatur oder Vorleser den Platz
- **Epic:** —
- **In Arbeit seit:** 2026-12-18 · **Fertig am:** —

## Ziel

> Als Mitarbeiter, der das Tablet mit Tastatur oder Vorleser bedient, will ich nach jedem Tipp dort weitermachen, wo ich war, damit ich nicht wieder oben auf der Seite anfange.

Klappt man im Positionsblatt die Extras zu, gehört der Fokus auf den Knopf „Extras …“. Selten landet er auf der leeren Seite. Danach kommt er immer an.

**Vorführung:** Extras auf- und zuklappen, letzte Zutat unter „Ohne“ wählen, ein Stück entfernen — nur mit der Tastatur. Der Fokus-Rahmen bleibt sichtbar.

## Einordnung

- **Berührt:** Skill `fluvo-accessibility` (WCAG 2.4.3 Fokus-Reihenfolge), [AP-187](AP-187-extras-suchen-mehrfach.md)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** `e2e/zoom-kontrast.spec.ts` und `e2e/extras-liste.ts` ändern, Wiederholungen einschalten, Umbau aller Fokus-Stellen auf einen gemeinsamen Baustein

**Ursache.** Ein Tipp merkt sich „Fokus gleich auf X“, ein `useEffect` nach dem Zeichnen löst den Merker ein. Steht beim Tipp noch ein Effekt eines früheren Zeichnens aus, führt React ihn zuerst aus: Er verbraucht den Merker, bevor X da ist. Für `focusToggleRef` nachgestellt (5 von 5 rot). Dass genau das den CI-Lauf rot machte, ist sehr wahrscheinlich, aber nicht bewiesen.

**Bewertung der Stellen.** „Belegt“ heißt: Ein Test war rot. „Gelesen“ heißt: nur am Code beurteilt.

| Stelle | Ergebnis | Warum |
|---|---|---|
| `new-order/ExtrasSection.tsx`, Zuklappen | belegt, behoben | Knopf fehlte beim zu frühen Lauf; Fokus kommt jetzt noch im Tipp |
| `new-order/ExtrasSection.tsx` (`focusRef`) | belegt, behoben | Zeile fällt nach dem Abhaken weg, Fokus war verloren |
| `new-order/PositionSheet.tsx` | belegt, behoben | Fokus blieb auf dem alten Stück oder ging mit dem entfernten verloren |
| `new-order/WithoutSection.tsx` | belegt, behoben | letzte Zutat wählen oder zurücknehmen |
| `new-order/use-draft-focus.ts` | belegt, behoben | Schrittwechsel; Kombi landete auf der Überschrift |
| `amend/use-amend-focus.ts` | belegt, behoben | „Weiter: Adresse“; Kombi wie oben |
| `orders/use-command-focus.ts` (`laneFocusRef`) | belegt, behoben | Quittieren kurz nach einer neuen Liste |
| `orders/use-command-focus.ts` (`focusAfterRef`) | gelesen, unverändert | wird nur beim Schließen gesetzt; der ältere Effekt bricht bei offener Ebene ab |
| `new-order/use-ticket-combos.tsx` (`awaitPickRef`) | gelesen, unverändert | schlimmstenfalls bleibt der Fokus auf der Überschrift des Zettels, nicht im Leeren |
| `orders/OrdersView.tsx` | gelesen, unverändert | vergleicht Zustände; der Merker der Fehlerfläche gilt nur, solange sie steht |
| `owner/ItemSheet`, `IngredientsSheet`, `ChoicesSection`, `OwnerHours`, `OwnerZones`, `OwnerStaff`, `OwnerShell` | anfällig, offen (Scheibe B) | Merker wird verbraucht, auch wenn das Ziel fehlt |
| `owner/OwnerClosing`, `OwnerLog` (`moreGoneFocusRef`) | eher nicht, offen (Scheibe B) | Effekt läuft nur bei neu geladenem Stand |
| `owner/CategoriesSheet`, `ExtrasSection` | gelesen, unverändert | behalten den Merker, bis das Ziel da ist |
| `owner/ArchivedPriceSheet`, `NewItemSheet`, `OwnerOrder`, `OwnerOverview` | gelesen, unverändert | Ziel steht schon, gilt nur beim Öffnen oder ist an den geladenen Stand gebunden |

## Abnahmekriterien

- [x] Ein Test ohne feste Wartezeit stellt den Wettlauf beim Zuklappen der Extras nach; er war rot und ist grün
- [ ] Jede Stelle ist mit einem Test belegt und behoben oder begründet unverändert; die Tabelle nennt das Ergebnis — Bestellseiten ja, Inhaber-Bereich offen
- [x] Browser-Tests unverändert, keine Wiederholungen eingeschaltet
- [ ] `code-reviewer`, `react-reviewer`, `a11y-architect` ohne Blocker — Scheibe A ja
- [ ] `pnpm check` grün — Scheibe A ja

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide`, Skills `fluvo-offline-pwa`, `fluvo-testlauf` | Wettlauf je Stelle nachstellen, zuerst rot |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |

## Schritte

1. Testhelfer, der einen ausstehenden Effekt ohne Wartezeit herstellt; Test für das Zuklappen (rot).
2. Zuklappen wie das Aufklappen in derselben Datei: sofort zeichnen (`flushSync`), Fokus noch im Tipp setzen.
3. Scheibe A, Bestellseiten (`new-order`, `amend`, `orders`): je Stelle Test, dann kleinste Korrektur, nur wo der Test rot war.
4. Scheibe B, Inhaber-Bereich (`owner`): ein eigener Pull Request; Flovu#356, der dieselben Dateien ändert, ist gemergt.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-18
- [x] 2 · Testen zuerst — Scheibe A: 13 Fälle, 11 waren rot (Fokus auf der leeren Seite oder am falschen Platz), 2 belegen, dass die Überschrift des Blatts nicht betroffen war
- [x] 3 · Bauen — Scheibe A: 3.271 Tests der Bestellbereiche und der App-Hülle grün
- [x] 4 · Prüfen — Scheibe A: `code-reviewer`, `react-reviewer`, `a11y-architect` ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — Scheibe A am 2026-12-18: `pnpm check:throwaway` grün (19.594 Unit- und Oberflächen-, 7.928 Datenbank-Tests); `extras-tastatur`, `suche-extras` und `zoom-kontrast` im Browser unverändert grün (64 Tests); keine neue Abhängigkeit, `pnpm audit --prod`: eine mittlere Meldung; `security-reviewer` ohne Blocker; Abdeckung nur für die geänderten Dateien gemessen (Zeilen 99 %, Zweige 93 %), weil die Wegwerf-Datenbank `test:coverage` nicht zulässt
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Ansage zum Code: am 2026-12-18 erteilt.
- Ansage zu Commit, Push und Pull Request: für Scheibe A am 2026-12-18 erteilt.
- Vorführung am Tablet, möglichst mit TalkBack: Prüfer und Tests sahen kein echtes Gerät.
- Merge des Pull Requests zu Scheibe A.

## Ergebnis

Scheibe A (Bestellseiten) ist gebaut und geprüft: Das Nachziehen des Fokus läuft direkt beim Zeichnen und kann beim nächsten Tipp nicht mehr ausstehen. Der Testhelfer `apps/web-staff/test/pending-effects.tsx` stellt die Lücke ohne Wartezeit her und meldet sich, wenn er sie nicht trifft.

**Offen:** Vorführung, Scheibe B (Inhaber-Bereich).

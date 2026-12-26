# Bedienung am Tablet: Tipp-Schutz, Zurück-Taste, Bildschirmtastatur

Pfade meinen `apps/web-staff/src/`. Zielgerät: Android-Tablet quer (gemessen 1280 × 800 CSS-Pixel, `devicePixelRatio` 1,5), Chrome, installierte App, TalkBack. iPad/Safari ist nicht Ziel. Tippziele und Bausteine: Skill `fluvo-design-system`.

## Tipp-Schutz für Blätter (`new-order/use-sheet-tap-guard.ts`)

Ein Blatt erscheint, während der Finger noch liegt; der zweite Tipp eines Doppeltipps träfe sonst einen Knopf, den niemand gesehen hat. Der Hook wird von den Blättern in `new-order/` und `owner/` genutzt, auch beim Ändern einer Bestellung.

- **Modale Blätter nutzen `useSheetTapGuard`:** `onPointerDown` an Schleier **und** Blatt; jeder Klick-Handler (auch Schleier und kleine Knöpfe wie „× entfernen“) fragt zuerst `counts(event)`.
- **Regel der Reihe nach:** (1) der zweite Klick einer Folge (`detail > 1`) zählt nie, vor allen Ausnahmen; (2) Tastatur (`detail 0`) zählt; (3) `pointerId < 0` zählt — Klick einer Bedienhilfe ohne Antippen; (4) `detail 1` zählt nur, wenn seit dem Einhängen ein `pointerdown` im Blatt kam. Keine Zeitsperre. Regeln 1–3 gibt es als `countsWithoutTap` — wiederverwenden, nicht nachbauen.
- **Bewusst kein `isPrimary`-Filter und kein Abgleich der Zeiger-ID** zwischen `pointerdown` und `click`: liegt der Handballen zuerst auf oder liefert der Browser beim Klick eine andere ID, wären alle Knöpfe still tot. Dieses Aussperren wiegt schwerer als der Grenzfall „zweiter Finger berührt das Blatt“.
- **Hülle, Übersicht, „Heute“, „Ändern“ und „Neue Bestellung“ nutzen `useTapPause` (`use-tap-pause.ts`):** Wechselt ein Tipp, was offen ist (Ansicht, Schritt, Blatt, Ebene), zählt an derselben Stelle ein Tipp nicht, der dem vorigen binnen 400 ms folgt oder binnen 300 ms nach dem Wechsel kommt, und nirgends einer, den der Browser als Folgeklick zählt (`detail` > 1; nicht auf Knöpfen mit `data-tap-moves`). Eine neue Ebene muss in diesen Schlüssel; was von selbst wechselt, und Mengen gehören nicht hinein, sonst gehen schnelle Tipps verloren. Rückt eine Reihe nach (zweiter Schlüssel, heute die Spalte „Quittieren“ samt den Rückruf-Zetteln darüber), zählt 300 ms lang kein Tipp auf Knöpfe mit `data-tap-moves`, gleich wo und auch ohne Tipp davor; was nur hinten dazukommt oder wegfällt, hält nichts auf. Die 300 ms rechnen bis zum Aufsetzen des Fingers, nicht bis zum Klick beim Abheben. Alles andere, Tastatur und Bedienhilfe wirken sofort. Der Hook sitzt oberhalb von allem, was mit `key` neu einhängt, sonst kennt er den Tipp davor nicht. Tests tippen mit `test/finger-tap.ts`.

## Vorschlagslisten (`new-order/use-box-tap.ts`)

- Beim `pointerdown` Marke je Zeile plus Zeiger-ID; ein Klick übernimmt nur die markierte Zeile. Ohne Marke zählt ein Klick nur nach `countsWithoutTap` — sonst übernimmt ein Tipp neben den Kasten eine Zeile, die bis zum Klick unter den Finger gewachsen ist (falsche Adresse).
- Vom Ansetzen bis zum Klick (`holding`) wird keine neue Liste eingesetzt und der Kasten bleibt stehen.
- Die Zeiger-ID dient nur dazu, dass fremdes Loslassen den Tipp nicht beendet. Bleibt der Klick aus, verfällt die Marke nach `TAP_CLICK_GRACE_MS` (500 ms); ein Rückfall darf nie sperren.

## `touch-action` und Zoom

`touch-action: manipulation` an Knöpfen, Listen, Zeilen, Schleier und Blatt (in `docs/konzept/oberflaechen/design-system/bausteine.css`; erbt nicht, jede Zeile trägt es selbst): kein Doppeltipp-Zoom. Zwei-Finger-Zoom bleibt — nie `user-scalable=no` (`test/viewport-meta.test.ts`).

## Zurück-Taste bei Blättern (`new-order/use-sheet-history.ts`)

Am Android-Tablet schließt Zurück zuerst das Blatt, erst das nächste Zurück verlässt die Seite; die Eingabe bleibt im Arbeitsspeicher (ADR 0042). Genutzt auf `/neu` und in „Bestellung ändern“; der Pflicht-Hinweis im Detailblatt hält seinen Eintrag über `useHeldEntry`.

- **`useSheetHistory(open, onPopClose)`:** beim Öffnen genau ein Verlaufseintrag ohne neue Adresse, Zustand `{ fluvoSheet: <zufällige Kennung je Öffnung> }`. **Nie** Daten der Eingabe im `history.state`. Zufällig statt gezählt, damit ein Eintrag von vor einem Neuladen nie als eigener gilt.
- **Zurück = Schließen ohne Wirkung:** ein `popstate`, dessen `event.state` nicht die eigene Kennung trägt, ruft `onPopClose` — nie anlegen, nie verwerfen (ADR 0043). Geprüft wird `event.state`, nicht `history.state`.
- **Kein Zurück ins Leere:** Schließen per Knopf, Escape oder Schleier und Aushängen mit offenem Blatt springen per `history.back()` zurück, solange der eigene Eintrag oben steht; das ausgelöste `popstate` wird übergangen. Solange ein Rücksprung unterwegs ist, wird **nicht** gepusht — der Merker gilt modulweit; ein neuer Eintrag entsteht erst im `popstate` und nur, wenn die Adresse dann noch passt. Ein fremder Blatt-Eintrag oben beim Einhängen (Neuladen) wird neutralisiert.
- **`Shell.show()` ersetzt einen Blatt-Eintrag per `replaceState`** (`isNewOrderSheetEntry`), statt eine neue Adresse darauf zu pushen.
- **Blatt, das bleiben muss** (`keep`): `onPopClose` wird nicht gerufen, der Eintrag im selben Zug neu angelegt.
- **Bekannte Grenzen** stehen im Kopfkommentar des Hooks (Ansichtswechsel wenige Millisekunden nach einem Knopf-Schließen; Chrome kann Einträge ohne Nutzeraktivierung überspringen). Vor Änderungen dort lesen.
- Andere Mechanik für Detailblätter mit `?order=<uuid>`: `heute-und-suche.md`.

## Blätter im Inhaber-Bereich (`owner/use-unsaved-guard.tsx`)

Jedes Blatt unter `owner/` schließt über **`useUnsavedGuard({ dirty, onClose })`**. Ist etwas geändert, fragen Tipp daneben, Escape, „Zurück“ und die Zurück-Taste „Eingabe verwerfen?“; sonst schließt es sofort.

- **`dirty`** vergleicht mit dem Stand beim Öffnen, nicht mit „wurde berührt“. Während gespeichert wird, ist es `false`.
- **Escape und Zurück-Taste gehen einen Schritt zurück:** erst das innere Formular (`step`, in Abschnitten `useInnerForm`), dann das Blatt. Schleier und „Zurück“ schließen alles.
- **Im Blatt einbauen:** `inert={unsaved.asking}` am Dialog, `{unsaved.question}` daneben, `unsaved.close` an Schleier und „Zurück“; führt ein Knopf aus dem Blatt hinaus, dann über `unsaved.leave`. Kein eigener `keydown`-Hörer für Escape.
- **Ein Verlaufseintrag für den ganzen Bereich**, nicht je Blatt (`owner/owner-sheet-history.ts`): Er bleibt beim Wechsel von Blatt zu Blatt stehen. Blätter ohne Hook melden sich mit `useOwnerSheetEntry`.
- `apps/web-staff/test/owner-sheets-guarded.test.ts` wird rot, wenn ein Blatt fehlt. „Adresse nachtragen“ (`orders/`) verwirft bewusst ohne Frage.

## Bildschirmtastatur öffnen

Chrome auf Android öffnet die Tastatur nur, wenn `focus()` noch synchron in der Nutzeraktion läuft: im Klick-Handler erst die neue Seite per `flushSync` zeichnen, dann gleich `focus()` aufs Feld (Vorbild `startNewOrder` in `Shell.tsx`). Fokus in einem Effekt reicht nur, wenn die Seite schon steht. Kein verstecktes Ersatzfeld, um die Tastatur vorab zu öffnen.

## Tests

- **jsdom** setzt `isPrimary` standardmäßig `false` und `pointerId` 0 — Zeiger-Ereignisse ausdrücklich mit Werten senden, Produktivcode nicht um jsdom biegen. Doppeltipp als `click` mit `detail 2`; Bedienhilfe als `click` mit `detail 1`, `pointerId -1` ohne vorheriges `pointerdown`; `pointerId 0` ohne Berührung muss verworfen werden.
- **Verlauf:** jsdom führt `back()` in eingereihten Aufgaben aus. Mit gefälschter Uhr liefert erst ein Uhrschritt von mindestens 1 ms (`vi.advanceTimersByTimeAsync(1)`) sie aus, 0 ms nicht. Mit echter Uhr `historySettled()` aus `apps/web-staff/test/history-settle.ts` abwarten. `test/setup.ts` meldet einen offenen Verlaufsschritt nach einem Test als Fehler — im Test abwarten, nie still heilen.
- **Ende-zu-Ende:** `e2e/tipp-schutz.spec.ts`, `e2e/zurueck-blaetter.spec.ts`, `e2e/inhaber-eingabe-behalten.spec.ts`, `e2e/fokus-suchfeld.spec.ts`.
- **Nur am Gerät belegbar:** TalkBack, Schaltersteuerung, Voice Access, echtes Tipp-Timing. Ein verworfener Tipp ist still; schnelles Nachtippen auf einen nachrückenden Knopf verpufft (hingenommen).

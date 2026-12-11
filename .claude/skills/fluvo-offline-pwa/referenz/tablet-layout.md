# Layout auf `/neu`: feste Höhe und Modus „Tastatur offen“

Pfade meinen `apps/web-staff/src/`. Grundlage: ADR 0047 (Status dort „vorgeschlagen“ — Sirats Ja zur Gesamtheit steht aus; gebaut ist es). Gemessen am Pilot-Tablet als installierte App: ≈ 755 px sichtbare Höhe ohne, ≈ 400 px mit Bildschirmtastatur.

## Feste Höhe (`styles.css`, Block „feste Höhe“; Klasse `app-shell--fixed-height`)

- `Shell.tsx` setzt `app-shell--fixed-height` nur auf „Neue Bestellung“ (auch „Bestellung ändern“ nutzt die Klasse). Wirksam nur, wo es ohne Ausblenden Platz hat: `@media (width > 1100px) and (height > 520px)`. Darunter scrollt die Seite als Ganzes.
- In sich scrollen nur Karte/Treffer, die Positionen des Zettels und der Kunden-Schritt, jeweils mit Untergrenze (zwei Zeilen): `height: 0` + `flex-grow`, die Hülle `min-height: min-content` — reicht die Höhe nicht für die Untergrenzen, scrollt die Seite als Ganzes, statt dass etwas abgeschnitten wird.
- Rufnummer, „Weiter“, „Eingabe verwerfen“ und die Hinweise an der Summe stehen außerhalb der Scrollbereiche.
- **Nichts verschiebt den Inhalt beim Tippen:** Hüllen-Meldungen schweben unten (`position: fixed`), der Offline-Hinweis steht unter der Eingabespalte. Neue oder erhöhte Positionen rollen nur den eigenen Bereich (`new-order/reveal-line.ts`), nie das Dokument.
- **Keine eigenen CSS-Variablen im App-CSS:** Maße als `calc()` aus Tokens ausgeschrieben, sonst entstünde eine zweite Kopie eines Tokens.

## Modus „Tastatur offen“ (`new-order/keyboard-open.ts`, Klasse `kb-open`)

- **Erkennung nur über `isKeyboardOpen(activeElement, viewportHeight)`** und den Hook `useKeyboardOpen(enabled)`: ein beschreibbares Eingabefeld hat den Fokus (schreibgeschützte zählen nicht; `select`, Datum und Uhrzeit zählen) **und** `visualViewport.height × visualViewport.scale` < `KEYBOARD_MAX_HEIGHT` (600). Das `× scale` hält den Zwei-Finger-Zoom heraus; bei ungültigem Wert Rückfall `innerHeight`. Die Schwelle nur dort führen.
- **Nur auf „Neue Bestellung“:** `Shell.tsx` setzt `kb-open` an `.app-shell` nur bei dieser Ansicht. Im Modus fallen Kopf, Bestellart-Umschalter, Schritte, Kategorien und Bedienhinweise weg; die Leiste „Ansichten“ wird **nicht gerendert** (nicht nur versteckt), damit weder Tab-Reihenfolge noch Vorleser sie finden. Platz kommt aus engeren Abständen, nicht aus versteckten Inhalten.
- **Nie ausblenden:** Hinweise an der Summe (`.sum__hint`, z. B. „Keinen Betrag nennen“, „Summe wird berechnet“), Ablehnungsgründe (`.blocked`), Offline-Hinweis, die sichtbare Beschriftung des Suchfelds. Sie sind Pflichtinhalt; nur Bedienhinweise fallen weg.
- **Kein Layoutsprung unter dem Finger:** der Modus hält, solange ein Zeiger unten ist — sonst beendet `focusout` ihn vor dem `click`, das Layout springt und der Tipp auf „Weiter“ geht daneben. Freigabe nach dem Klick oder Abbruch, Rückfall 300 ms nach dem Loslassen ohne Klick; ein Zähler verhindert, dass alte Timer eine neue Sperre lösen. Nach dem Fokus wird zusätzlich 120 ms später geprüft (nicht jedes Gerät meldet die Tastatur als Größenänderung).
- **Fokus nach jedem Moduswechsel nachrollen** (`useLayoutEffect` in `Shell.tsx`, `scrollIntoView({ block: 'nearest' })`), sonst liegt das fokussierte Element unter dem Bildrand oder der zurückkehrenden Leiste (WCAG 2.4.11). Fokus-Effekte, die auf ausgeblendete Ziele zeigen (Kopf-Umschalter), warten, bis der Modus aus ist.

## Grenzen (hingenommen für den Piloten, Q80)

- Seitenzoom ab etwa 126 %, vergrößerte Android-Anzeige oder ein niedriges Fenster (Laptop, DeX) schalten den Modus auch ohne Tastatur ein.
- iOS legt die Tastatur über die Seite; dort greift die Erkennung so nicht (Pilot ist Android).

## Tests

- **Einheit:** `isKeyboardOpen` gegen eine `visualViewport`-Attrappe **mit `scale`** (Zoom-Fall, ungültige Werte); die Zeiger-Sperre mit gefälschter Uhr, samt Leck-Test über Timer und Listener (`new-order/keyboard-open.test.tsx`, `Shell.keyboard-open.test.tsx`, `Shell.fixed-height.test.tsx`).
- **Ende-zu-Ende:** `e2e/tastatur-offen.spec.ts`, `e2e/hoehe-tablet*.spec.ts`, `e2e/zoom-kontrast.spec.ts`. Wenig Höhe mit Fokus im Feld heißt „Tastatur offen“ — wer „wenig Höhe ohne Tastatur“ prüfen will, nimmt vorher den Fokus aus dem Feld (Helfer `leaveField`).
- **Gerätevorlagen von Playwright sind nicht das echte Gerät:** erst `innerWidth`/`innerHeight`/`devicePixelRatio` am Pilot-Tablet messen (installierte App, mit und ohne Tastatur), dann Schwellen und Testmaß setzen.
- **Nur am Gerät belegbar:** Playwright öffnet keine echte Tastatur — Timing des Tipps, TalkBack im Modus und die Lage der schwebenden Meldungen dort prüfen.

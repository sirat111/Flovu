# AP-091 · Vite 8

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02, B9-3)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 3.7 — Risiko: Rückstand wächst, berührt den Service Worker der Tablet-App; nicht dringend
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich das Build-Werkzeug auf einem gepflegten Stand, damit Updates kein großer Sprung werden.

## Einordnung

- **Berührt:** [STACK] Vite, `@vitejs/plugin-react`, `vite-plugin-pwa`, Vitest (nur Versionen) · [OFFEN] nichts
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** TypeScript 7, `@types/node` 26

## Abnahmekriterien

- [ ] vite 8, plugin-react 6, vite-plugin-pwa 2 und passendes Vitest gemeinsam gehoben
- [ ] `pnpm check`, `pnpm demo` und `pnpm test:e2e` grün
- [ ] Service Worker und Manifest der installierten App am Tablet geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `build-error-resolver` | Bruchstellen beim Heben |
| 2 | `e2e-runner` | Abnahme über E2E und Service Worker |

## Braucht von Sirat

Zeitpunkt und Code-Ansage — angefragt 2026-11-03.

## Ergebnis

Wird beim Abschluss ausgefüllt.

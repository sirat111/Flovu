# Ansichten über den Pfad, Blatt-Adresse, Seite „Heute“

Pfade meinen `apps/web-staff/src/`.

## Ansichten ohne Router (ADR 0034, Nachtrag)

- `view-url.ts`: `/` Übersicht, `/heute`, `/neu`; alles Unbekannte fällt auf die Übersicht. Der Inhaber-Bereich liegt unter `/inhaber/…` mit eigenem Pfad je Seite; ob jemand dorthin darf, sagt der Server (ADR 0050).
- Wechsel per `pushState`, Zurück per `popstate` in `Shell.tsx`. Links sind echte `<a href>`; nur ein gewöhnlicher Klick wird abgefangen (`link-click.ts`). Nur die aktive Ansicht ist eingehängt, `document.title` je Ansicht.
- Der Pfad trägt nie Personendaten, auch nicht Bestellart oder Entwurf.

## Blatt-Adresse `?order=<uuid>`

- Übersicht und „Heute“ führen das offene Detailblatt in der Adresse, nur die ID (`orders/order-url.ts`; was keine UUID ist, wird ignoriert). Ein Neuladen öffnet das Blatt wieder.
- Öffnen legt einen eigenen Verlaufseintrag an (`history.state` = `{ order: id }`), damit die Zurück-Taste das Blatt schließt. Schließen geht `back()`, wenn der aktuelle Eintrag dieser ist, sonst `replaceState` — so entsteht nie ein doppelter Eintrag (`today/use-today-sheet.ts`).
- „In der Übersicht bearbeiten“ wechselt mit derselben ID auf `/` (`urlWithOrderAt`).
- Fokus nach dem Schließen: der öffnende Knopf, sonst der Knopf der Zeile, sonst die Hauptüberschrift.
- **Andere Mechanik als die Blätter auf `/neu`** (`new-order/use-sheet-history.ts`, siehe `tablet-bedienung.md`): hier ist die Adresse die Wahrheit, dort eine zufällige Kennung im Verlauf. Nicht zusammenlegen. Beide teilen nur das Abwarten eigener Rücksprünge (`whenSettled`, `isOwnStepBack`).
- Fokusfalle für alle Blätter: `focus-trap.ts` (`keepFocusInside`) — nicht je Dialog neu bauen.

## Laden der Listen

- Beim Öffnen, per Knopf und bei Rückkehr in den Tab (`visibilitychange`); nie, solange schon ein Abruf läuft, kein Dauer-Polling (`today/use-day-orders.ts`). Nur die Übersicht lädt zusätzlich nach, wenn der Server eine Änderung meldet, und überholt dann einen laufenden Abruf (`orders/OrdersView.tsx`).
- Nur das Ergebnis des jüngsten Abrufs zählt. Nur das erste Laden zeigt eine Fehlerfläche; scheitert ein Neuladen, bleibt die Liste stehen und trägt den Fehler samt Zeitpunkt des letzten Ladens.
- Verhalten bei Störung und Rückkehr der Verbindung: `connectivity/page-reload.ts` (siehe `ausfall.md`).

## Suche auf „Heute“ (`today/`)

- **Lokal und Server:** Nummer, Name und Adresszeile sucht die App über die geladene Liste (`day-search.ts`, `normalizeSearchText`). Nur ein Begriff aus Ziffern geht entprellt (300 ms) als **POST-Körper** an den Server (ADR 0038) — die Antwort sind IDs, die App schneidet sie mit ihrer Liste.
- **Fassungen:** jede Eingabe ist eine neue Fassung (auch A → B → A); eine Antwort gilt nur für ihre Fassung und ihren Listenstand (`refreshKey`). Nach „Neu laden“ fragt eine aktive Ziffernsuche erneut (`use-day-search.ts`).
- **429 ist ein eigener Zustand** (`rate_limited` mit Wartezeit aus `Retry-After`): lokale Treffer bleiben, nach Ablauf wird genau einmal für den stehenden Begriff neu gefragt. Nie still „keine Bestellung“ zeigen, während die Rufnummer gar nicht durchsucht wurde.
- **Hinweise statt stiller Leere** (`SearchNotes.tsx`, `DayNotes.tsx`): Rufnummer nicht durchsucht (offline/Fehler), Server-Treffer neuer als die Liste, gekürzte Tagesseite (`truncated`: „nichts gefunden“ nicht als sicher melden), Verlauf unvollständig oder leer.
- **Der Suchbegriff ist Personendatum:** nur im Zustand der Ansicht — nie in Adresse, `history.state`, `localStorage`, Konsole oder Toast. Die geladene Liste wird nicht dauerhaft gespeichert.
- **Ansagen** (`use-day-announcer.tsx`): entprellt, Zahl zuerst, Hinweise angehängt, nie der Begriff — Regeln im Skill `fluvo-accessibility`.

## Nachdruck auf „Heute“

`today/use-reprint.ts`, `PrintSection.tsx`, Schlüssel in `today/reprint-keys.ts`; Druckstatus der Hülle in `printing/` (dort fragt `use-print-status.ts` den Status alle 30 s ab). Fachliches zum Bon: Skill `fluvo-printing`.

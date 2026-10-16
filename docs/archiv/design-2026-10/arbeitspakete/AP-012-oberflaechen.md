# AP-012 · Konzept K10: Wireframes und Bon-Layout

- **Status:** verworfen — archiviert 2026-10-16 (ADR 0031, Neuanfang von null)
- **Angelegt:** 2026-09-18 · **Zuletzt geändert:** 2026-10-16
- **Herkunft:** Vorschlag Jarvis · Ablauf neu festgelegt von Sirat 2026-10-16 (AP-036)
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 4.18 — Notwendigkeit: vor der ersten Oberflächen-Scheibe; Sirat will Seite für Seite den Look festlegen (AP-036)
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

Grobe Skizzen der Oberflächen für Annahme, Fahrer und Admin sowie das Bon-Layout liegen vor. Maßstab: ohne Schulung bedienbar — Klickwege sind gezählt.

## Einordnung

- **Berührt:** [FEST] bedienbar ohne Schulung, BYOD/PWA, QR auf dem Bon, TSE-Angaben
- **Business Brain:** `Go-to-Market & Onboarding`, `@Hardware & Onboarding`, `@Branding fluvo`
- **Nicht Teil dieses Pakets:** Visuelles Design, Küchendisplay, Website

## Abnahmekriterien

- [ ] Je Oberfläche: Hauptansicht und die Schritte der zugehörigen Anwendungsfälle als Skizze
- [ ] Klicks je Normalablauf gezählt; Ziele mind. 48 px; Offline-Zustand sichtbar
- [ ] Bon-Layout mit allen Pflichtangaben und QR; Platz für den TSE-Block
- [ ] Einmal mit Personal des Piloten angeschaut — oder als offener Punkt vermerkt
- [ ] Von Sirat abgenommen

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | jarvis | Skizzen mit Sirat erarbeiten |
| 2 | fluvo-offline-pwa (Skill) | Bedienbarkeit, Offline-Anzeige |
| 3 | fluvo-printing (Skill) | Bon-Inhalt |
| 4 | requirements-engineer | Abgleich mit den Anwendungsfällen |

## Schritte

**Ablauf seit 2026-10-16 (Sirat, AP-036):** Basis ist **Design-System B nach Impeccable** (`docs/konzept/oberflaechen/varianten/b-impeccable/`). Annahme-Gerät ist ein **Android-Tablet ~11 Zoll quer** (≈ 1280 × 800, Q53). Gearbeitet wird **Seite für Seite auf der Design-Leinwand**, angefangen mit der ersten Seite mit allen Bereichen:

1. Sirat gibt für die Seite einen ausdrücklichen Prompt (wie er sie sich vorstellt).
2. Jarvis liefert **drei Vorschläge in drei verschiedenen Stimmungen**: gleicher Ablauf, gleiche Regeln (WCAG 2.2 AA, ≥ 48 px, Zustände Farbe + Text + Symbol, hell/dunkel), verschiedener Look. Je Vorschlag eine kurze Prüfung durch `a11y-architect`.
3. Sirat wählt einen Vorschlag. Was gewählt wurde, fließt als Regel in System B zurück, damit die nächste Seite darauf aufbaut.
4. Nächste Seite.

Reihenfolge der Seiten: nach Sirats Prompts; Vorschlag zum Start: Annahme-Hauptansicht (Bestellung von Hand aufnehmen + eingehende KI-Bestellungen).

## Braucht von Sirat

Termin mit dem Personal des Piloten · Bon-Pflichtangaben von der Steuerberaterin

## Ergebnis

_Noch offen._

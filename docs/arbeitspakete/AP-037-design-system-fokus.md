# AP-037 · Design-System „Fokus“ festschreiben

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-10-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 4.17 — Notwendigkeit: Grundlage, auf der alle weiteren Oberflächen gebaut werden
- **Epic:** —
- **In Arbeit seit:** 2026-10-18 · **Fertig am:** 2026-10-18

## Ziel

> Als Sirat will ich das gewählte Design „Fokus“ als verbindliches Design-System gespeichert haben, damit jede weitere Oberfläche von fluvo darauf aufbaut und gleich aussieht und sich gleich bedient.

Aus dem Anker-Screen (Variante 8 der Design-Exploration) wird ein System: eine Token-Quelle für hell und dunkel, beschriebene Bausteine, Regeln, ein Referenz-Screen, Prüfwerkzeuge, ein Skill für die Agenten.

## Einordnung

- **Berührt:** [STACK] neue Design-Grundlage (ADR 0032) · Regel 8 (keine Personendaten in URLs/Meldungen) in den Sprachregeln · [OFFEN] Q53 (Tablet-Modell)
- **Business Brain:** fluvo-Branding (Farben, Schrift, Zeichen, Tagline; Stand 2026-07-24) und Logo-Brief — nur gelesen
- **Nicht Teil dieses Pakets:** Produktcode (`apps/web-staff`), weitere Screens, Selbst-Hosting der Schrift

## Abnahmekriterien

- [x] Tokens hell und dunkel als eine Quelle (`tokens.css`), alle erlaubten Farbpaare in beiden Themen WCAG AA (`pruefung/kontrast.mjs` grün)
- [x] Bausteine als CSS getrennt vom Seitenlayout, je Baustein beschrieben (`bausteine.md`)
- [x] Regeln: Marke, Farbrollen, Themen, Schrift, Bedienung, Sprache, Seitenmuster, Verbote, Prüfung, Erweitern (`README.md`)
- [x] Referenz-Screen Annahme läuft aus den Systemdateien; Browser-Prüfung hell und dunkel, 5 Zustände × 4 Breiten ohne Befund
- [x] Lebende Übersicht `index.html`, ohne Befund bei 1280/800/390/360 in beiden Themen
- [x] Skill `fluvo-design-system`, ADR 0032, Verweise in Jarvis, CLAUDE.md, K10, Roadmap
- [x] Sirat hat das Ergebnis angesehen und bestätigt (als Claude-Design-System, 2026-10-18)
- [x] Nachtrag Sirat: Design-System als Claude-Design-System „fluvo Fokus“; im Repo nur `tokens.css` + Kontrastprüfung, lokaler Stand archiviert

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | System aus dem Anker ableiten, Doku, Prüfung |
| 2 | `fluvo-accessibility` | Prüfmaßstab WCAG |

## Schritte

1. Tokens aus Variante 8 als eine Quelle mit Rollen-Schichten (Marke → Grundlagen → Rollen hell/dunkel).
2. CSS in Bausteine und Seitenlayout trennen; Referenz-Screen auf die Systemdateien umstellen.
3. README (Regeln) und bausteine.md schreiben; Übersichtsseite bauen.
4. Prüfwerkzeuge übernehmen (`kontrast.mjs` für beide Themen, `audit.mjs`); alles prüfen.
5. Skill, ADR, Verweise nachziehen.

## Braucht von Sirat

- Durchsicht — erledigt 2026-10-18 („Das Artifact passt“).
- Später: Marke prüfen lassen (Domain, DPMA, EUIPO); Tablet-Modell (Q53).

## Ergebnis

**Stand nach Nachtrag (18.10.):** Design-System im Claude-Artifact „fluvo Fokus“ (https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa; Markenbuch, 10 Bausteine mit README und Live-Vorschau, `bundle.css`, Referenz-Screen, Logos, Titelbild, `tokens.json` hell/dunkel). Im Repo nur `docs/konzept/oberflaechen/design-system/tokens.css`, `pruefung/kontrast.mjs` und eine Kurz-README; Skill `fluvo-design-system` liest das Artifact. Lokaler Stand in `docs/archiv/design-system-fokus-lokal/`.

Ursprünglich entstanden: `docs/konzept/oberflaechen/design-system/` mit `tokens.css`, `bausteine.css`, `bausteine.md`, `README.md`, `index.html`, `referenz/annahme-uebersicht/`, `pruefung/kontrast.mjs`, `pruefung/audit.mjs`, `serve.mjs`; Skill `.claude/skills/fluvo-design-system/`; ADR 0032; Startbefehl `design-system` (Port 4794).

Geprüft: `kontrast.mjs` (25 Paare × 2 Themen, beide dunklen Blöcke gleich) grün; `audit.mjs` Referenz-Screen hell und dunkel je 36 Läufe ohne Befund; Übersicht hell und dunkel in 4 Breiten ohne Befund (zwei Überläufe auf dem Handy gefunden und behoben); taste-Lint 0 FAIL.

Offen: Schrift selbst hosten (mit dem ersten Oberflächen-Code); Schutz gegen hängende Überblendung bei automatischem Gerätewechsel; Test mit einer Aushilfe beim Piloten.

# AP-234 · Anrufmanager KI: Sprachmodell austauschbar, gpt-6.1-terra als Standard

- **Status:** in Arbeit
- **Angelegt:** 2026-12-17 · **Zuletzt geändert:** 2026-12-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-17 („Ja, anlegen“ auf „Arbeitspaket anlegen und Code bauen lassen“); Plan vorab freigegeben am 2026-12-17 („ist auch direkt freigegeben“)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.995977 — Nutzen: besseres und günstigeres Sprachmodell; ohne Code-Änderung setzt der Abgleich jede Umstellung im Dashboard zurück
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-17 · **Fertig am:** —

## Ziel

> Als Betreiber will ich das Sprachmodell der Telefon-KI wechseln können, ohne die Vorlage umzubauen, damit wir immer ein gutes und günstiges Modell nutzen.

Heute verlangt die Vorlage fest `gpt-4.1` (`RETELL_SETUP_LIMITS.model`, Prüfung `model` in `check.ts`). Danach steht dort eine Liste erlaubter Text-Modelle (`cascading`) mit `gpt-6.1-terra` als Standard (E31, E32 in `retell-ai/wissen/entscheidungen.md`). Ein späterer Wechsel ist ein Eintrag in der Liste plus Testsatz.

**Vorführung:** Sirat sieht im Retell-Dashboard am Agenten „flovu Bestellung“ nach Abgleich und Veröffentlichen `GPT 6.1 Terra`, und die Live-Prüfung meldet keine Abweichung. Danach führt er ein Testgespräch.

## Einordnung

- **Berührt:**
  - [STACK] Retell hinter `VoiceProvider`, ADR 0068: neue Vorlagen-Version, Nachtrag „Modell austauschbar, nur `cascading`“
  - [FEST] Regel 5 (Gehirn vs. Hände) unverändert
  - [OFFEN] nichts
- **Business Brain:** nichts
- **Belege:** Modellvergleich 2026-12-17 in `retell-ai/ergebnisse/bestellung/20261217-135*-A-*.md`. Je Fall nur ein Lauf, kein ×3; bewusst abgekürzt (E32).
- **Abhängigkeit:** Vorlage steht auf `main` bei Version 7 (AP-233, AP-237 gemergt); dieses Paket wird Version 8.
- **Nicht Teil dieses Pakets:**
  - Modell je Restaurant oder per Oberfläche wählbar
  - Rückfall-Modell (`model_config.backup`)
  - Stimme
  - ein ×3-Testlauf

## Abnahmekriterien

- [ ] Die Vorlage nimmt das Modell aus einer festen Liste erlaubter `cascading`-Text-Modelle; Standard ist `gpt-6.1-terra`
- [ ] Die Prüfliste lehnt jedes Modell außerhalb der Liste ab, ebenso jedes Speech-to-Speech-Modell
- [ ] Neue Vorlagen-Version; Abgleich und Live-Prüfung erkennen ein von Hand im Dashboard umgestelltes Modell weiter als Abweichung
- [ ] Nachtrag zu ADR 0068; Skill `fluvo-voice` und `retell-ai/flow/bestellung/einstellungen.md` nennen den neuen Standard
- [ ] `pnpm check` (bzw. `check:throwaway`) grün
- [ ] Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, Skill `fluvo-voice` | Schritte von PR-Größe |
| 2 | `architect` | Nachtrag ADR 0068 |
| 3 | `tdd-guide`, `voice-integrator` | Tests zuerst, dann Bau |
| 4 | `code-reviewer`, `type-design-analyzer` | Prüfung ohne Vorwissen; Schema der Modell-Liste |

## Schritte

1. **Nachtrag ADR 0068** (`architect`): Modell aus fester Liste erlaubter `cascading`-Text-Modelle in `packages/schemas`, Standard `gpt-6.1-terra`, Speech-to-Speech ausgeschlossen, Wechsel = Listeneintrag + Testsatz + neue Vorlagen-Version; Abkürzung aus E32 benannt.
2. **Liste:** `gpt-6.1-terra` (Standard) und `gpt-4.1` als geprüfter Rückweg (Sirat 2026-12-17: „Ja, mit Rückweg“).
3. **Code, ein PR, Tests zuerst:** `voice-retell-setup.ts` (Liste + Standard), `version.ts` (`TEMPLATE_VERSION = 8`), `check.ts` (Regel `model`: nur Listenmodelle und nur `cascading`); `build.ts` bleibt. Rot zuerst: Standard terra, Version 8, keine Alt-Felder (`model_choice` u. a., Abschaltung 31.01.2027) im Gesendeten, Ablehnung von Modellen außerhalb der Liste und von Speech-to-Speech; Fingerabdruck v8 einfrieren, Diff gegen v7 nur das Modell.
4. **Doku im selben PR:** Skill `fluvo-voice`, `retell-ai/flow/bestellung/einstellungen.md`, Kommentare „E9 offen“.
5. **Vorführung:** ausliefern, abgleichen (Version 8 läuft bei allen Restaurants an), veröffentlichen, Sirat sieht „GPT 6.1 Terra“, `checkLive` ohne Abweichung, Testgespräch.

Befund Plan: Unser Code nutzt die am 31.01.2027 abgeschalteten Modellfelder nicht. Eine Modell-Umstellung von Hand im Dashboard meldet die Gegenprobe (`readBack`) weiter als Abweichung.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner` liegt vor, **Sirat hat freigegeben** am 2026-12-17 (vorab)
- [x] 2 · Testen zuerst — `tdd-guide`: 10 Tests rot (Liste fehlt, Standard gpt-4.1, Version 7, Typ ungeprüft, Gegenprobe sieht Listenmodell nicht)
- [x] 3 · Bauen — Voice-Paket 1241/1241 grün; Abdruck v8 eingefroren, Diff zu v7 nur das Modell (einmalig per Test belegt, Test danach entfernt, weil er ab v9 bricht)
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen: keine Blocker; Hinweis zu `einstellungen.md` §2.2 umgesetzt
- [x] 5 · Verifizieren — `pnpm check` grün (7765 Tests); `pnpm audit --prod`: 1 mittlere Lücke in `semver` über `fastify`, bestand schon vorher, keine Abhängigkeit geändert
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Freigabe: vorab erteilt 2026-12-17; Liste mit `gpt-4.1` als geprüftem Rückweg (Sirat 2026-12-17: „Ja, mit Rückweg“)
- Im Dashboard bis zur Auslieferung nicht veröffentlichen (Live-Prüfung meldet sonst `foreign_publish`)

## Ergebnis

—

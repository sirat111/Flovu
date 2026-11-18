# AP-178 · Angebote S2a: Entwurf, Befehle und Routen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-18 · **Zuletzt geändert:** 2026-11-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-18 („ohne meine Freigabe bauen“)
- **Phase:** Sichern
- **Rang:** 2.939911 — Notwendigkeit: ohne Befehle kann niemand ein Angebot anlegen
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-18 · **Fertig am:** —

## Ziel

> Als Inhaber will ich Tagespreis-Angebote anlegen, ändern, aus- und einschalten und entfernen können, damit ich sie ohne fremde Hilfe pflege.

Zuerst ein klickbarer Entwurf der Seite im Prototyp, dann Kern-Befehle, Schreibrechte, Protokoll und Routen. Die Oberfläche in der App folgt in AP-179.

**Vorführung:** Sirat klickt den Prototyp durch; `pnpm demo` legt „Pizzatag“ über die Befehle an, ändert ihn (Ausnahme dazu), schaltet ihn aus und entfernt ihn — mit Protokollzeilen und Betrag am Angebotstag.

## Einordnung

- **Berührt:** [FEST] Regel 3, 5, 6, 7, 9; ADR 0065 Punkt 2 (Entwurf), ADR 0052 (Protokoll nur mit IDs), ADR 0054
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Oberfläche in der App (AP-179), Angebotsname in Annahme und Bon (S3), Kombi, Feiertage, Gültigkeit von–bis

## Abnahmekriterien

- [ ] Prototyp-Seite „Angebote“ (Liste, Blatt, Auswahl der Gerichte) von Sirat gesehen; Kontrast und Barrierefreiheit geprüft
- [ ] Befehle `createOffer`, `updateOffer`, `setOfferActive`, `archiveOffer`; nur Rolle Inhaber; idempotent
- [ ] Auswahl als Kategorie + Größe mit Ausnahmen oder als Liste einzelner Gerichte, je Gericht jede Größe oder bestimmte Größen
- [ ] Typisierte Ablehnungen: Größe passt nicht zur Kategorie, Gericht ohne Preis in der Größe, Ausnahme außerhalb der Kategorie, Überlappung „jede Größe“ und „Größe X“, Liste ohne Gericht, unbekannt/fremd/entfernt
- [ ] Namen werden zugeschnitten; Urteil „leer“ deckungsgleich mit der Datenbank
- [ ] Laufzeitrolle: INSERT und spaltenweises UPDATE, kein DELETE; Art, Kategorie, Größe und Tenant nicht änderbar
- [ ] Zwei-Tenant-Test je Befehl und je Route
- [ ] Ereignisse `menu_offer.*` nur mit IDs; Inhaber-Protokoll zeigt den Namen
- [ ] `GET /offers` liefert alle nicht entfernten Angebote samt „unvollständig“ und Hinweisdaten (nicht günstiger als die Karte)
- [ ] Ein angelegtes Angebot wirkt in der Rechnung, ein ausgeschaltetes oder entferntes nicht; bestehende Bestellungen bleiben unverändert
- [ ] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-design-system`, `a11y-architect` | Prototyp-Seite |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Befehle, Rechte, Routen — Tests zuerst |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer` | je Schritt nach betroffenen Dateien |
| 4 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Plan vom `planner` (2026-11-18), je Schritt ein Pull Request.

1. ✅ Prototyp-Seite `inhaber-angebote/` nach den Vorlagen Lieferzonen und Speisekarte (`a11y-architect` ohne Blocker, Nachbesserungen eingebaut; Kontrast 82/82, vier Breiten, hell und dunkel). Sirat hat zwei Bilder gesehen; Durchklicken steht aus.
2. ✅ Migration: Schreibrechte spaltenweise, kein DELETE (`database-reviewer` ohne Blocker). Folge für die Befehle: Wiederbeleben über `archived_at = NULL` ist in der Datenbank möglich — die Befehle setzen `archived_at` nur, nie zurück, mit Test; Einträge an archivierten Angeboten und unpassende Rollen weist der Befehl ab.
3. ✅ Eingabe-Schemas und reine Pflegeregel (Zuschnitt, Sortierung, Rolle zum Modus, Überlappung).
4. ✅ Ereignistyp `menu_offer.created` und Inhaber-Protokoll (weitere Typen mit den Befehlen).
5. ✅ `createOffer` — geprüft: `code-reviewer`, `tenant-isolation-guard`, `database-reviewer` (zweimal); Deadlock mit dem Verschieben einer Kategorie gefunden und behoben (Karte zuerst sperren); Anfangsstand ohne Namen im Ereignis. Offen für die Route: gleichzeitiger Doppelaufruf wirft und muss als wiederholbar behandelt werden.
6. ✅ `updateOffer` (Gerichte als Zugänge und Abgänge) — Wiederholung liefert die erste Antwort, auch während die erste Anfrage läuft; angefragte Zielwerte stehen ohne Namen im Ereignis.
7. ✅ `setOfferActive`, `archiveOffer` — geprüft: `code-reviewer` (zweimal), `tenant-isolation-guard`, `database-reviewer`; Bestellungen warten nie auf die Pflege. Offen für die Route: gleichzeitig mehrfach benutzter Schlüssel wirft → als Konflikt (409) melden.
8. ✅ Lese-Abfrage für den Inhaber mit „unvollständig“ und Hinweisdaten — Hinweis und Rechnung nutzen dieselbe Regel.
9. ✅ Routen `GET/POST /api/offers…` — geprüft: `code-reviewer` (zweimal), `security-reviewer`, `tenant-isolation-guard`; gleichzeitiger Schlüssel-Konflikt → 409 wiederholbar, bei Häufung gemeldet.
10. ✅ Vorführung in `pnpm demo` (Abschnitte 36–38, einzeln: `pnpm demo:angebote:throwaway`, 33 Prüfzeilen). Dazu als eigener Commit: Wurzel-tsconfig verkleinert, weil der typbewusste Lint die CI-Speichergrenze riss.

Größe: rund 2.000–2.300 Zeilen plus Prototyp; 4–5 Arbeitstage.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner`; **Sirat am 2026-11-18: ohne Freigabe bauen** — die drei Bauannahmen gelten damit als Arbeitsstand
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Widerspruch, falls eine der drei Bauannahmen nicht passt (2026-11-18 genannt, Sirat ließ ohne Freigabe bauen): eine Größe je Kategorie-Angebot (ja, zweite Größe = zweites Angebot); Kategorie, Größe und Art der Auswahl nach dem Anlegen fest (ja); Angebot nicht günstiger als die Karte (Warnung, kein Sperren).

## Ergebnis

—

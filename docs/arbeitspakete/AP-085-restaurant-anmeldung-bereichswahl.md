# AP-085 · Restaurant-Anmeldung, Bereichswahl und Logo-Weg

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Abgleich mit dem Prototyp (2026-11-03), erweitert durch Auftrag Sirat (2026-11-05)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** —
- **Rang:** 2.905 — Notwendigkeit: fester Einstieg für jedes Restaurant, klärt auch die Inhaber-Anmeldung
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Restaurant will ich mich auf einer festen Seite anmelden und danach zwischen Annahmebereich und Inhaberbereich wählen, damit jedes Gerät einen klaren Einstieg hat und ich über das Logo immer dorthin zurückkomme.

Sirat 2026-11-05:

1. **Feste Seite**, auf der sich ein Restaurant **einmalig mit E-Mail und Link** anmeldet.
2. Danach eine **Seite mit der Wahl** zwischen Annahmebereich und Inhaberbereich.
3. **Tipp aufs fluvo-Logo** führt immer zu dieser Wahl.
4. **Beide Bereiche verlangen ihre PIN:** Der Inhaberbereich wie die Annahme, Person und PIN am registrierten Gerät. Das passt zu ADR 0026.

Dazu bleibt die Kleinarbeit aus dem Abgleich: Vor der PIN-Sperre warnen, Sperre sichtbar machen, Bestätigung „… abgemeldet“. Die Sperre bleibt wie gebaut: 5 Fehlversuche, 5 Minuten (ADR 0025, Sirat 2026-11-05).

Der Link baut auf ADR 0026 auf (einmalig, ablaufend, nur als Hash). Im Piloten verschickt der Betreiber ihn von Hand. Automatischer Versand braucht einen Mail-Dienst, also einen neuen Unterauftragsverarbeiter, und bleibt Sirats Entscheidung.

**Vorführung:** Neues Gerät: Restaurant anmelden, Bereich wählen, Annahme öffnen, Person und PIN. Aufs Logo tippen: wieder die Wahl, eine offene Bestellung bleibt erhalten. Inhaberbereich wählen, ohne Inhaber zu sein: Zugang verweigert.

## Einordnung

- **Berührt:** [STACK] Login (Briefing §4: Inhaber E-Mail-Link, Personal PIN und registriertes Gerät), ADR 0025, ADR 0026, ADR 0037 — deshalb `architect` und ADR · [FEST] Regel 6, 8 · `security.md` (PIN nur mit registriertem Gerät) · ADR 0042 (Entwürfe im Arbeitsspeicher), ADR 0044 · [OFFEN] Q11 · Frage aus AP-079 (Inhaber-Anmeldung)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** der Inhaberbereich selbst (bisher nur Prototyp, [AP-079](AP-079-prototyp-inhaber-bereich.md)); bis er gebaut ist, sagt die Kachel das ehrlich. Selbst-Registrierung neuer Restaurants (Onboarding, zurückgestellt), Marke „Vorbestellung“ ([AP-073](AP-073-zeitwahl-handbestellung.md)).

## Abnahmekriterien

- [ ] Beide Seiten sind im Prototyp gezeichnet und von Sirat gesehen, bevor Code entsteht.
- [ ] Ein Restaurant meldet sich auf der festen Seite an, und das Gerät ist danach für dieses Restaurant eingerichtet; der bisherige Weg über den Betreiber entfällt für den Alltag (ADR 0025 Punkt 9).
- [ ] Nach der Anmeldung erscheint die Wahl; das Logo führt von jeder Seite dorthin, ohne offene Eingaben zu verlieren.
- [ ] Die Wahl gibt keine Rechte: Annahme- und Inhaberbereich verlangen Person und PIN; der Server prüft die Rolle, eine Aushilfe kommt nicht in den Inhaberbereich.
- [ ] Anmelde-Versuche sind gedrosselt, Zugangsdaten nie in Logs oder URLs; Zwei-Tenant-Test.
- [ ] Nach einem Fehlversuch steht die Warnung; gesperrt sind Ziffern und „Anmelden“ erkennbar gesperrt; nach 5 Minuten geht es wieder.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt; axe hell und dunkel.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-design-system` | Beide Seiten im Prototyp |
| 2 | `architect`, `planner`, Skill `fluvo-multi-tenant` | Anmeldeweg, ADR, Plan |
| 3 | `tdd-guide` | Tests zuerst |
| 4 | `security-reviewer`, `tenant-isolation-guard`, `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Je ein PR:

1. **Entwurf:** Anmeldeseite und Wahl im Prototyp, Sirat sieht es.
2. **Anmeldeweg:** Entscheidung und ADR, dann Server und Seite.
3. **Wahl und Logo.**
4. **Kleinarbeit:** Warnung und Sperre, Bestätigung beim Abmelden.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Entschieden 2026-11-05: Anmeldung einmalig mit E-Mail und Link; Inhaberbereich mit Person und PIN wie die Annahme; Sperre wie gebaut.

Offen, kein Blocker: Automatischer Mail-Versand (neuer Unterauftragsverarbeiter). Bis dahin von Hand.

## Ergebnis

—

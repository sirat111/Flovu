# AP-080 · „Adresse merken?“ und Kundeneintrag

- **Status:** in Arbeit
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-19
- **Herkunft:** Befund Sirat beim Prototyp-Vergleich (2026-11-03)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-19 (zusammen mit AP-088: „von vorne bis hinten, Frontend und Backend, alles getestet“; Bau je Scheibe nach Planfreigabe)
- **Phase:** 6 · Vorführen und Sichern (Scheiben 1–3 vorgeführt; wartet auf AP-088)
- **Rang:** 2.96 — Nutzen: Stammkunden müssen ihre Adresse nicht jedes Mal nennen; größtes Paket der Liste, neue Personendaten, deshalb vorher rechtlich zu klären
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-19 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich am Telefon fragen, ob ich Adresse und Rufnummer merken darf, und die Antwort ankreuzen, damit Stammkunden beim nächsten Anruf nichts wiederholen müssen und nur gespeichert wird, was erlaubt ist.

Im Prototyp und in FA-05 (Weg B, ADR 0007) vorhanden, in der App und auf dem Server fehlt es ganz: Es gibt keine Tabelle für Kundeneinträge. Ohne Suche nach Rufnummer bringt das Speichern nichts, deshalb in zwei Scheiben: erst merken, dann beim nächsten Anruf finden und übernehmen (Teil von FA-02).

**Vorführung:** Lieferung mit „Ja“ anlegen, derselbe Anrufer bestellt erneut: Rufnummer eingeben, Eintrag übernehmen. Mit „Nein“ wird nichts gespeichert.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Mandantentrennung), Regel 8 (keine Personendaten in Logs) · [STACK] ADR 0007 · [OFFEN] Q10 (Löschfrist, vorbehaltlich Anwalt), Q93 (Ortsvorwahl je Restaurant) · FA-02, FA-05 Weg B und T1–T3
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Bekannte Lieferorte (FA-24), Einwilligungsfrage der KI am Telefon (Voice-Scheibe)

## Abnahmekriterien

- [x] Bei Lieferung am Telefon ist „Adresse merken? — Kunde gefragt“ auszufüllen; bei „Nein“ oder leer wird nichts gespeichert (FA-05 T1–T3). — geprüft
- [x] Bei „Ja“ entsteht je Restaurant ein Kundeneintrag; Zwei-Tenant-Test, Migration, RLS. — geprüft (`customers`, Migration 0047)
- [x] Beim nächsten Anruf findet die Rufnummer den Eintrag, Daten lassen sich übernehmen; Suchbegriffe nur im POST-Body (ADR 0038). — geprüft (`POST /api/customers/search`, genauer Treffer auf die ganze Nummer)
- [ ] Löschfrist und Löschen auf Anfrage sind umgesetzt, keine Personendaten in Logs, URLs, Fehlermeldungen. — Kern gebaut in AP-088 (Löschweg, Löschfrist); Auskunft-Route und Inhaber-Oberfläche folgen dort.
- [x] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt. — geprüft bei der Vorführung
- [x] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt (2026-11-19). — geprüft
- [ ] Durchgang mit Vorleser und 200 % Zoom am echten Tablet. — **nicht geprüft**

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Plan, Datenmodell |
| 2 | Skills `fluvo-multi-tenant`, `fluvo-compliance`, `fluvo-design-system` | Mandantentrennung, Datenschutz, Oberfläche |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`, `react-reviewer`, `a11y-architect`, `code-reviewer` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Plan 2026-11-19 (`planner` + `architect`, Datenmodell in [ADR 0066](../decisions/0066-kundeneintrag-und-loeschweg.md), Entwurf). Je Scheibe eigener Zweig und PR; Mergen durch Sirat. Danach weiter mit [AP-088](AP-088-loeschweg-betroffenenrechte.md).

| # | Scheibe | Story | Vorführung |
|---|---|---|---|
| 1 | Kundeneintrag speichern (DB + `createOrder`) | Als Annahme will ich, dass bei „Ja“ ein Kundeneintrag mit Einwilligungs-Nachweis entsteht und bei „Nein“ oder leer nichts, damit nur Erlaubtes gespeichert wird. | Testlauf: Ja legt Eintrag an, Nein nicht; anderes Restaurant sieht ihn nicht |
| 2 | Gemerkte Kunden suchen (API) | Als Annahme will ich über die Rufnummer gemerkte Kunden finden, damit ich Name und Adresse übernehmen kann. | Suche im Body findet den Eintrag, fremdes Restaurant nichts, Protokoll ohne Nummer |
| 3 | Annahme-Oberfläche „Adresse merken?“ und Übernahme | Als Annahme will ich am Tablet ankreuzen und einen gemerkten Kunden antippen, damit Stammkunden nichts wiederholen. | Vorführung oben, am Tablet, gegen den Prototyp abgeglichen |

Tests zuerst je Scheibe: FA-05 T1–T3, Zwei-Tenant, `logger-no-pii`, Drossel, Playwright mit axe.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-19 (alle Empfehlungen aus ADR 0066)
- [x] 2 · Testen zuerst — Scheibe 1: 15 Einheits- und 34 DB-Tests rot (Tabelle, Feld, Funktion fehlten)
- [x] 3 · Bauen — Scheibe 1: grün, keine Hook-Blockade
- [x] 4 · Prüfen — Scheibe 1: `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer`, `security-reviewer`; Blocker: keine (Schlüssellänge und Pflicht-Tor nachgeschärft)
- [x] 5 · Verifizieren — Scheibe 1: `pnpm check:throwaway` grün, `pnpm audit --prod` ohne Funde
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung der Scheiben 1–3 bestätigt am 2026-11-19 (Pilot-Tablet 1138×712, Prototyp-Abgleich); Sichern folgt mit AP-088

## Braucht von Sirat

Angefragt 2026-11-03: Ansage und Rang. Q10 steht unter Vorbehalt des Anwalts; klären, ob vor dem Piloten gespeichert werden darf.

## Ergebnis

Scheiben 1–3 gebaut und gemergt: Kundeneintrag + `createOrder` (#231), Suche gemerkter Kunden (#232), Annahme-Oberfläche „Adresse merken?“ und Übernahme (#237). Vorführung am Pilot-Tablet 1280 × 755 bestätigt (Sirat 2026-11-19), Prototyp-Abgleich erfolgt. Nicht geprüft: Durchgang mit Vorleser und 200 % Zoom am echten Tablet. Status bleibt `in Arbeit`, Abschluss gemeinsam mit AP-088.

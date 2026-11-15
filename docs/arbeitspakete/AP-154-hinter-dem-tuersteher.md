# AP-154 · fluvo hinter dem Türsteher (Reverse-Proxy)

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.9393 — Risiko: hinter einem Proxy zählen sonst alle Tablets als ein Absender, eine Flut sperrt alle Restaurants
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass fluvo hinter einem Reverse-Proxy sicher läuft, damit die Verschlüsselung im Internet stimmt und die Bremsen gegen Missbrauch den echten Absender sehen.

Heute verweigert der Server ohne eigenes Zertifikat jede Adresse außer dem eigenen Rechner (`apps/api/src/server-env.ts`). Im Internet endet die Verschlüsselung am Proxy. Dieses Paket baut die ausdrückliche Betriebsart dafür.

**Vorführung:** Sirat ruft die App über den Proxy auf; ein Test zeigt, dass zwei Absender getrennt gebremst werden.

## Einordnung

- **Berührt:** [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) (TLS am Proxy, HSTS, `trustProxy` eng auf die Proxy-Adresse) · [ADR 0036](../decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) (prozesslokale Drossel) · [OFFEN] Q52 · Audit-Befund E4-01 (Limit am Netzrand)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Fehlermeldungen an einen Dienst (AP-089); geteilte Drossel für mehrere Instanzen

## Abnahmekriterien

- [ ] Die Betriebsart „hinter Proxy“ ist eine ausdrückliche Einstellung; ohne sie gilt die heutige Regel unverändert
- [ ] Der Server vertraut der Absender-Angabe nur von der eingestellten Proxy-Adresse; eine gefälschte Angabe von anderswo wird ignoriert (Test)
- [ ] Die Drossel schlüsselt auf den echten Absender, bei IPv6 auf /64 (Test)
- [ ] HSTS und die bestehenden Sicherheits-Header kommen beim Browser an
- [ ] Eine Bremse am Netzrand (Proxy) begrenzt Anfragen, bevor sie fluvo erreichen
- [ ] Keine Adresse eines Absenders im Log
- [ ] Von außen durch den echten Türsteher geprüft: echte Absender-Adresse kommt für IPv4 und IPv6 an, der Rechnername wird durchgereicht, `/api/*` ohne HTTPS wird abgelehnt; Start im Proxy-Betrieb nur mit eingestellter Türsteher-Adresse; Protokolle des Türstehers ohne Adresse, Adresszeile und Kopfzeilen (ADR 0059)
- [ ] Die Lesewege der Übersicht sind gedrosselt (aus AP-089 übernommen, Q52)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Form der Betriebsart, Nachtrag zu ADR 0035 |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Umsetzung | Server-Einstellung, Proxy-Konfiguration |
| 4 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfen |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage.

## Ergebnis

—

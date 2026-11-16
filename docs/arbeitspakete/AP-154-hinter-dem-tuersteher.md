# AP-154 · fluvo hinter dem Türsteher (Reverse-Proxy)

- **Status:** freigegeben
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-15
- **Phase:** Planen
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

## Schritte

Plan des `planner` vom 2026-11-15, von Sirat freigegeben am 2026-11-15 samt Traefik als Türsteher, Prüfung von außen als Kriterium von AP-156, HSTS-Dauer. Drei Pull Requests.

1. **Betriebsart und echte Absender-Adresse im Server:** Einstellungen `FLUVO_TRANSPORT` (`direct` wie heute, `proxy`) und `FLUVO_TRUSTED_PROXY` (genau eine Adresse); Start verweigert bei unklarer Kombination; `trustProxy` nur für den Socket-Sprung vom Türsteher; im Proxy-Betrieb nimmt fluvo nur Anfragen vom Türsteher und von der eigenen Sonde an. Dateien: `apps/api/src/server-env.ts`, `server.ts`, neu `proxy.ts`, drei Stellen in `app.ts`. Vorher Nachträge zu ADR 0035 und 0036 durch den `architect`.
2. **Türsteher-Konfiguration und lokale Prüfung:** `deploy/proxy/` und `tools/proxy-check/` mit `pnpm check:proxy` (Port 80, HSTS, Rechnername, getrennte Bremsen je Absender und /64, getrennte Töpfe für Drucker und übrigen Verkehr, Protokolle ohne Adressen) und `pnpm proxy:serve` für die Vorführung; Schritt in `.github/workflows/image.yml`.
3. **Drossel der Lesewege der Übersicht (Q52):** zwei Töpfe (Bestellungen lesen, Stammdaten) je Gerät, Tenant und global, in `apps/api/src/routes/orders.ts`, `menu.ts`, `delivery.ts`.

Offene Entscheidungen: Werkzeug (Vorschlag Traefik statt Caddy, neue Abhängigkeit, Nachtrag zu ADR 0059 Frage 6), Prüfung von außen als Kriterium nach AP-156, HSTS-Dauer. Alle Werte der Bremsen sind Startwerte. Nicht Teil: Server-Aufstellung (AP-155), Meldeweg (AP-089).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-15; ADR 0061 hält die Entscheidungen fest
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage.

## Ergebnis

—

# AP-154 · fluvo hinter dem Türsteher (Reverse-Proxy)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-15
- **Phase:** — (abgeschlossen)
- **Rang:** 2.9393 — Risiko: hinter einem Proxy zählen sonst alle Tablets als ein Absender, eine Flut sperrt alle Restaurants
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-16 · **Fertig am:** 2026-11-16

## Ziel

> Als Betreiber will ich, dass fluvo hinter einem Reverse-Proxy sicher läuft, damit die Verschlüsselung im Internet stimmt und die Bremsen gegen Missbrauch den echten Absender sehen.

Heute verweigert der Server ohne eigenes Zertifikat jede Adresse außer dem eigenen Rechner (`apps/api/src/server-env.ts`). Im Internet endet die Verschlüsselung am Proxy. Dieses Paket baut die ausdrückliche Betriebsart dafür.

**Vorführung:** Sirat ruft die App über den Proxy auf; ein Test zeigt, dass zwei Absender getrennt gebremst werden.

## Einordnung

- **Berührt:** [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) (TLS am Proxy, HSTS, `trustProxy` eng auf die Proxy-Adresse) · [ADR 0036](../decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) (prozesslokale Drossel) · [OFFEN] Q52 · Audit-Befund E4-01 (Limit am Netzrand)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Fehlermeldungen an einen Dienst (AP-089); geteilte Drossel für mehrere Instanzen

## Abnahmekriterien

- [x] Die Betriebsart „hinter Proxy“ ist eine ausdrückliche Einstellung; ohne sie gilt die heutige Regel unverändert — geprüft (`server-env-transport.test.ts`)
- [x] Der Server vertraut der Absender-Angabe nur von der eingestellten Proxy-Adresse; eine gefälschte Angabe von anderswo wird ignoriert (Test) — geprüft (`behind-proxy.test.ts`, `behind-proxy-hardening.test.ts`)
- [x] Die Drossel schlüsselt auf den echten Absender, bei IPv6 auf /64 (Test) — geprüft in fluvo (`behind-proxy-throttle.db.test.ts`) und am Türsteher (`pnpm check:proxy`)
- [x] HSTS und die bestehenden Sicherheits-Header kommen beim Browser an — geprüft lokal (`pnpm check:proxy`, `pnpm proxy:serve` mit echtem fluvo-Image); im Browser mit echter Domain nicht geprüft, folgt in AP-156
- [x] Eine Bremse am Netzrand (Proxy) begrenzt Anfragen, bevor sie fluvo erreichen — geprüft lokal (`pnpm check:proxy`: je Absender, je /64, Drucker getrennt)
- [x] Keine Adresse eines Absenders im Log — geprüft für fluvo (Tests) und Türsteher (`pnpm check:proxy`, auch nach provozierten Fehlern)
- [x] Von außen durch den echten Türsteher geprüft: echte Absender-Adresse kommt für IPv4 und IPv6 an, der Rechnername wird durchgereicht, `/api/*` ohne HTTPS wird abgelehnt; Start im Proxy-Betrieb nur mit eingestellter Türsteher-Adresse; Protokolle des Türstehers ohne Adresse, Adresszeile und Kopfzeilen (ADR 0059) — von außen geprüft 2026-11-17 über IPv4 und IPv6 ([AP-156](AP-156-deploy-befehl.md)); Start ohne Türsteher-Adresse bricht ab (`server-env-transport.test.ts`), Ablehnung ohne HTTPS und Protokolle in `pnpm check:proxy`
- [x] Die Lesewege der Übersicht sind gedrosselt (aus AP-089 übernommen, Q52) — geprüft (`orders-read-throttle.db.test.ts`, `master-data-throttle.db.test.ts`, je mit Zwei-Tenant-Test)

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
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Start-Prüfung, Proxy-Betrieb und Sperre (23 Unit, 2 DB rot, fehlende Einstellung), Lesewege-Drosseln (18 DB rot, 200 statt 429); Türsteher-Prüfung schlägt bei /128 statt /64 an
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; `pnpm check:proxy` bestanden
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` (ohne Vorwissen), drei Nachrunden; Blocker: keine offen
- [x] 5 · Verifizieren — `/verify`: `pnpm check:throwaway` grün, `pnpm check:proxy` bestanden, keine neue npm-Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-16 („passt alles“; `pnpm check:proxy` und `pnpm proxy:serve`); gemergt als #181; `/handoff` 2026-11-16, Verweise in ADR 0035/0036 und Q52 nachgezogen

## Braucht von Sirat

- Erledigt: Code-Ansage und Plan (2026-11-15), Vorführung (2026-11-16).
- Offen, nicht blockierend: Teilen sich Restaurants hinter einer gemeinsamen öffentlichen Adresse die Bremse je Quelle — reicht das im Piloten? (ein Restaurant, vorerst unkritisch)

## Ergebnis

Ein Pull Request mit drei Commits statt drei Pull Requests (ein Prüflauf, eine Vorführung). Prüf-Workflow als eigene Datei `.github/workflows/proxy.yml` statt Schritt in `image.yml` (die Prüfung braucht das Programm-Image nicht).

- **fluvo:** `FLUVO_TRANSPORT=proxy` mit genau einer `FLUVO_TRUSTED_PROXY`; Start verweigert Verwechslungen, Loopback-Host, Sonder-Adressen. Nur Türsteher und Loopback werden angenommen, sonst 403 mit Warnzeile `proxy.rejected_socket` (nur Adressfamilien, je Minute einmal). Fastifys Antworten auf kaputte URLs laufen durch dieselbe Sperre, ohne Pfad-Echo.
- **Türsteher:** Traefik 3.7.19 per Digest, nur Datei-Einstellungen in `deploy/proxy/`. Vorbehalt aus ADR 0061 erledigt: die Bremse kürzt IPv6 auf /64 (Gegenprobe mit /128 schlägt an). Ruhende Verbindungen zu fluvo nach 60 s zu (fluvo: 72 s).
- **Lesewege:** zwei Töpfe nach ADR 0061 Punkt 8, Startwerte.
- **Offen:** Prüfung von außen, ACME, `Host()`-Regeln und `sniStrict` mit der Domain (AP-155/156); Portfreigabe ohne Docker-`userland-proxy`, sonst teilen sich alle eine Adresse (AP-155); Restaurants hinter einer gemeinsamen öffentlichen Adresse teilen sich jede Bremse je Quelle (Frage an Sirat); Stammdaten-Topf (60/min) liegt so hoch wie die Pflege-Bremse, die nach jedem Speichern die Karte neu lädt — beim Nachstellen beachten; Tablet-App zeigt 429 nur als allgemeinen Fehler; `proxy.rejected_socket` gehört auf die Liste des Meldewegs (AP-089); Verweis-Sätze in ADR 0035/0036/0059 und Q52 in Phase 6.

**Abschluss 2026-11-16:** Gemergt als #181, lokal vorgeführt und von Sirat bestätigt. Ein Kriterium (Prüfung von außen) war offen, weil Domain und Server fehlten; nachgeholt am 2026-11-17 in AP-156.

**Rest, wandert weiter:**
- Prüfung von außen, ACME-Zertifikat, `Host()`-Regeln, `sniStrict`, Ports ohne Docker-`userland-proxy` → [AP-156](AP-156-deploy-befehl.md) (Aufstellung liegt mit AP-155 auf `main`).
- `proxy.rejected_socket` und `proxy.unreadable_sender` auf die Meldeliste → [AP-158](AP-158-waechter-von-aussen.md).
- Startwerte der Bremsen nachstellen (Stammdaten-Topf liegt so hoch wie die Pflege-Bremse); Tablet-App zeigt 429 nur als allgemeinen Fehler → am Testserver mit [AP-156](AP-156-deploy-befehl.md) beobachten.
- Türsteher-Namen `fluvo` → [AP-172](AP-172-images-tuersteher-flovu.md).

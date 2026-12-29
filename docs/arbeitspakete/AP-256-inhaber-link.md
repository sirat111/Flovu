# AP-256 · Neuer Link für den Inhaber

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Auftrag Sirat (Audit Dezember, Welle 1)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95416 — Notwendigkeit: Ohne diesen Weg kommt ein Inhaber, der Code oder Handy verliert, nicht mehr in seinen Bereich (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-29

## Ziel

> Als Sirat will ich einem Inhaber, der seinen Code vergessen oder sein Handy verloren hat, mit einem Befehl einen neuen Link ausstellen, damit er am selben Tag wieder in seinen Bereich kommt.

Die App sagt dem Inhaber „flovu schickt dir einen neuen Link“. Der Kern kann das Zurücksetzen seit ADR 0026; es fehlte der Befehl, mit dem der Betreiber den Link ausstellt.

**Vorführung:** `pnpm demo:onboarding:throwaway`, Abschnitt 62: Befehl ausführen (Link geschwärzt), einlösen, mit neuem Code anmelden; alter Code und alte Anmeldung gehen nicht mehr, die Annahme arbeitet weiter.

## Einordnung

- **Berührt:** [STACK] Inhaber-Zugang per Einladung (ADR 0026, unverändert umgesetzt) · [FEST] Regeln 6, 7, 8 eingehalten · [OFFEN] nichts beantwortet
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** neue Route, Bildschirm in der Betreiber-App, Migration; Sperren verlorener Geräte durch den Betreiber; der Hinweis von `pnpm tenant:create` auf den alten Weg

## Abnahmekriterien

- [x] Schalter `--owner-reset` am Onboard-Befehl, nur mit `--tenant`, nie mit `--apply` oder `--invite` — geprüft (Unit)
- [x] Zeigt vor dem Ausstellen Tenant-ID, Zeitzone, Testmarke und Nutzer-ID; bricht bei keinem oder mehreren Inhabern, unbekanntem oder nicht passendem Restaurant ab, ohne etwas zu ändern — geprüft (Unit, Datenbank)
- [x] Ganzer Weg an echter Datenbank: neuer Link, einlösen, Anmeldung mit neuem Code klappt, alter Code geht nicht mehr — geprüft
- [x] Zweites Restaurant gleichen Namens bleibt unberührt — geprüft
- [x] Link genau einmal auf stdout, in keiner Fehlermeldung, keinem Ereignis, keiner gespeicherten Zeile und keiner Log-Zeile — geprüft
- [x] Abgelaufener und zweimal benutzter Link abgelehnt; ein neuerer Link entwertet den älteren — geprüft
- [x] Meldungen für: kein Inhaber (dann `--invite`), Restaurant unbekannt, Test-Restaurant, gesperrte Anmeldung — geprüft
- [x] Doku: `docs/entwicklung.md`, Notfallplan Fall H — geschrieben
- [x] `pnpm check:throwaway` grün — geprüft 2026-12-24: 958 Testdateien (21.804 Tests) und 680 Datenbank-Testdateien (8.552 Tests) bestanden, nichts rot
- [ ] Am Server ausprobiert — nicht geprüft, beim ersten echten Anlass

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-testlauf` | Kern-Leseweg, Mandantentrennung, Testläufe |
| 2 | `code-reviewer` | Fehler, Regeln, Tests |
| 3 | `security-reviewer` | Link, Personendaten, Wettläufe |
| 4 | `tenant-isolation-guard` | Lesen und Schreiben nur im eigenen Restaurant |

## Schritte

1. Tests: Argumente, Ablauf ohne Datenbank, ganzer Weg an der Datenbank, Kern-Leseweg.
2. Kern-Leseweg `readOwnerAccess`, Schalter, Ablauf `resetOwnerAlone`, Port.
3. Vorführ-Abschnitt, Doku, Prüfer nacheinander, volle Kette.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Abnahmekriterien, **Sirat hat freigegeben** am 2026-12-23 (Verbesserungsprogramm des Audits)
- [x] 2 · Testen zuerst — Unit-Tests waren rot (20, Schalter unbekannt); die Datenbank-Tests entstanden vor dem Code, liefen aber erst danach
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` nacheinander (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün; Befehl an einer Wegwerf-Datenbank ausgeführt (`pnpm demo:onboarding:throwaway`); keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 ohne eigene Vorführung abgeschlossen; Jarvis hat sie am 2026-12-28 im Browser durchgespielt; nicht geprüft: Befehl am Server

## Braucht von Sirat

- Entscheidung vor dem Merge (Stufe „hoch“).
- Antworten auf die Fragen unter „Ergebnis“ (angefragt 2026-12-24).

## Ergebnis

**Entstanden:** Schalter `--owner-reset` (`apps/api/ops/onboard-args.ts`, `run-onboard.ts`, `onboard-ports.ts`), Kern-Leseweg `packages/core/src/owner-access.ts`, Vorführ-Abschnitt `apps/api/demo/demo-onboarding-owner-reset.ts`, Abschnitt in `docs/entwicklung.md`, Fall H im Notfallplan. Der Hinweis bei `owner_exists` nennt jetzt diesen Befehl.

**Verhalten, wie Kern und ADR 0026 es festlegen, mit Tests festgehalten:**

- Ausstellen ändert nur zwei Dinge: eine offene Einladung und ein Ereignis `invitation.created` (Zweck `owner_reset`, Akteur `system`).
- Bis zum Einlösen gilt der alte Code, laufende Anmeldungen bleiben.
- Beim Einlösen: neuer Code, ein neues Gerät, alle Anmeldungen des Inhabers enden; die der Mitarbeiter laufen weiter.
- Bisherige Geräte bleiben eingerichtet; keines wird von selbst gesperrt.
- Nur der jüngste offene Link gilt; er läuft nach 7 Tagen ab wie die erste Einladung.
- Eine Sperre nach zu vielen falschen Codes bleibt bis zu ihrem Ende bestehen.

**Geändert an bestehenden Tests:** Ein Test verlangte die Meldung „dafür gibt es noch keinen Befehl“; er verlangt jetzt den Hinweis auf `--owner-reset`. Die Anforderung hat sich mit diesem Paket geändert.

**Funde der Prüfer (keine Blocker):** Der Abgleich mit `restaurant.csv` unterscheidet zwei Restaurants mit gleichem Namen und gleicher Zeitzone nicht, maßgeblich ist dann allein die Tenant-ID (Vorbestand, gilt auch für `--invite`) · der Test zur Sperre läuft mit der echten Uhr, weil die Anmeldung über die laufende App geprüft wird.

**Offen, Fragen an Sirat:**

- ADR 0026 nennt das Sperren des verlorenen Geräts eine Betriebsregel; der Kern sperrt beim Einlösen keines. Gebaut ist die kleinste Fassung: Der Befehl und der Notfallplan sagen, dass der Inhaber es selbst sperrt. Soll das Einlösen eines solchen Links alle bisherigen Geräte sperren, oder der Betreiber einen eigenen Befehl dafür bekommen?
- Test-Restaurant: Der Befehl zeigt die Testmarke und stellt den Link trotzdem aus. Richtig so?
- Der Befehl braucht den Kunden-Ordner (`restaurant.csv`) als Schutz vor einer vertippten Tenant-ID und zeigt deshalb nie einen Namen. Genügt das, oder soll er ohne Ordner auskommen?
- `pnpm tenant:create` verweist bei `owner_exists` noch auf den alten Weg.
- Der volle Ende-zu-Ende-Lauf startet für dieses Paket nicht von selbst (nur Server und Kern geändert).

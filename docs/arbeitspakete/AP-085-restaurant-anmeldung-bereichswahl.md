# AP-085 · Restaurant-Anmeldung, Bereichswahl und Logo-Weg

- **Status:** freigegeben (gebaut und verifiziert; Prototyp von Sirat gesehen 2026-11-05, Vorführung gesammelt)
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Abgleich mit dem Prototyp (2026-11-03), erweitert durch Auftrag Sirat (2026-11-05)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** Sichern
- **Rang:** 2.905 — Notwendigkeit: fester Einstieg für jedes Restaurant, klärt auch die Inhaber-Anmeldung
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** —

## Ziel

> Als Restaurant will ich mich auf einer festen Seite anmelden und danach zwischen Annahmebereich und Inhaberbereich wählen, damit jedes Gerät einen klaren Einstieg hat und ich über das Logo immer dorthin zurückkomme.

Sirat 2026-11-05:

1. **Feste Seite**, auf der sich ein Restaurant **einmalig mit E-Mail und Link** anmeldet.
2. Danach eine **Seite mit der Wahl** zwischen Annahmebereich und Inhaberbereich.
3. **Tipp aufs fluvo-Logo** führt immer zu dieser Wahl.
4. **Beide Bereiche verlangen ihre PIN:** Der Inhaberbereich wie die Annahme, Person und PIN am registrierten Gerät. Das passt zu ADR 0026.

Dazu bleibt die Kleinarbeit aus dem Abgleich: Vor der PIN-Sperre warnen, Sperre sichtbar machen, Bestätigung „… abgemeldet“. Die Sperre bleibt wie gebaut: 5 Fehlversuche, 5 Minuten (ADR 0025, Sirat 2026-11-05).

Der Link baut auf ADR 0026 auf (einmalig, ablaufend, nur als Hash). Im Piloten verschickt der Betreiber ihn von Hand. Automatischer Versand braucht einen Mail-Dienst, also einen neuen Unterauftragsverarbeiter, und bleibt Sirats Entscheidung.

**Vorführung:** Neues Gerät: Restaurant anmelden, Bereich wählen, Annahme öffnen, Person und PIN. Aufs Logo tippen: wieder die Wahl, eine offene Bestellung bleibt erhalten. Inhaberbereich wählen: Es stehen nur Inhaber zur Wahl, und ohne deren PIN geht nichts. Der Server lehnt Inhaber-Aufgaben einer Annahme-Sitzung mit 403 ab (Testlauf).

## Einordnung

- **Berührt:** [STACK] Login (Briefing §4: Inhaber E-Mail-Link, Personal PIN und registriertes Gerät), ADR 0025, ADR 0026, ADR 0037 — deshalb `architect` und ADR · [FEST] Regel 6, 8 · `security.md` (PIN nur mit registriertem Gerät) · ADR 0042 (Entwürfe im Arbeitsspeicher), ADR 0044 · [OFFEN] Q11 · Frage aus AP-079 (Inhaber-Anmeldung)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** der Inhaberbereich selbst (bisher nur Prototyp, [AP-079](AP-079-prototyp-inhaber-bereich.md)); bis er gebaut ist, sagt die Kachel das ehrlich. Selbst-Registrierung neuer Restaurants (Onboarding, zurückgestellt), Marke „Vorbestellung“ ([AP-073](AP-073-zeitwahl-handbestellung.md)).

## Abnahmekriterien

- [x] Beide Seiten sind im Prototyp gezeichnet und von Sirat gesehen, bevor Code entsteht.
- [x] Ein Restaurant meldet sich auf der festen Seite an, und das Gerät ist danach für dieses Restaurant eingerichtet; der bisherige Weg über den Betreiber entfällt für den Alltag (ADR 0025 Punkt 9).
- [x] Nach der Anmeldung erscheint die Wahl; das Logo führt von jeder Seite dorthin, ohne offene Eingaben zu verlieren.
- [x] Die Wahl gibt keine Rechte: Annahme- und Inhaberbereich verlangen Person und PIN; der Server prüft die Rolle, eine Aushilfe kommt nicht in den Inhaberbereich.
- [x] Anmelde-Versuche sind gedrosselt, Zugangsdaten nie in Logs oder URLs; Zwei-Tenant-Test.
- [x] Nach einem Fehlversuch steht die Warnung; gesperrt sind Ziffern und „Anmelden“ erkennbar gesperrt; nach 5 Minuten geht es wieder.
- [x] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt; axe hell und dunkel.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün (beides erfüllt); Sirat hat die Vorführung bestätigt.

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

- [x] 1 · Planen — Plan von `planner`, ADR 0050; Sirat 2026-11-05: Kette ohne weitere Freigabe, Prototyp gesehen
- [x] 2 · Testen zuerst — rot am fehlenden Verhalten: Drossel, Link-Format, Geräteart, Wahl, Inhaberbereich, Aktivierung, Sperre, Logo beim Ändern, Zurück-Geste. `e2e/aktivierung.spec.ts` entstand erst nach der Umsetzung
- [x] 3 · Bauen — keine Migration, keine neue Abhängigkeit; Inhaberbereich nachgeladen in `apps/web-staff`
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect`, `tenant-isolation-guard` ohne Vorwissen; Blocker: keine. Behoben: Inhaberbereich über eingetippte Adresse ohne PIN erreichbar; Kontrastmodus der Kacheln; Zurück-Geste
- [x] 5 · Verifizieren — `pnpm check` grün (5669 Unit/Web, 1945 DB), `pnpm test:e2e` 560 grün (ein Wackeltest in `heute.spec.ts`, siehe AP-090), `pnpm audit --prod` ohne Funde, `security-reviewer` ohne Blocker und Muss
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Offen, kein Blocker: Automatischer Mail-Versand (neuer Unterauftragsverarbeiter). Bis dahin verschickt der Betreiber den Link von Hand.

Bei der Vorführung bestätigen: Das Verlassen des Inhaberbereichs meldet ab, beim Wiedereintritt kommt die PIN erneut. Die Inhaber-Kachel sagt „Noch im Aufbau“, bis AP-094 etwas einhängt.

## Ergebnis

Stand 2026-11-05: gebaut und verifiziert (ADR 0050). Einrichten per Link unter `/einladung`, Wahl, Logo, nachgeladener Inhaberbereich, sichtbare Sperre.

**Nur am Gerät prüfbar:** Link aus Mail oder Messenger bei installierter App; Browser und App können getrennten Speicher haben, dann läge der Geräte-Code am falschen Ort. Sperre nach dem Schlaf des Tablets. Vorleser, 200 % Zoom.

**Offen:**

- Ohne Sitzung zeigt die Wahl keinen Restaurantnamen; die Wahl ruft keinen Server auf.
- Bei „Tastatur offen“ fehlt das Logo, weil der ganze Kopf ausgeblendet ist.
- Bei einem Zeitlimit kann der Link schon verbraucht sein; der neue Versuch zeigt dann „Dieser Link geht nicht“. Einlösen auf einem eingerichteten Gerät ersetzt dessen Code, das alte Gerät bleibt registriert.
- Eine Flut auf `redeem` kann auch Anmeldungen bremsen (gemeinsamer Deckel, ADR 0050); die echte Drossel kommt vor dem Internet-Betrieb (Q52).
- Sobald Inhaber-Routen entstehen (AP-094), brauchen sie `requireSession` und das Rollen-Gate.
- `.choice` steht nur im Seitenlayout; gehört ins Design-System.
- `App.tsx` ist stark gewachsen; der Zustandsautomat gehört bald in eine eigene Datei.

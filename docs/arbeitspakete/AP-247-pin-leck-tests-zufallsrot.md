# AP-247 · Leck-Tests für PIN: kein zufälliges Rot mehr

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-22 · **Zuletzt geändert:** 2026-12-22
- **Herkunft:** Vorschlag Jarvis (Fund beim Mergen, CI-Lauf 51037569190 auf [Flovu#366](https://github.com/sirat111/Flovu/pull/366))
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-22 (nur Testcode, kein Produktcode)
- **Phase:** —
- **Rang:** 2.95412 — Notwendigkeit: zufälliges Rot am Pflicht-Tor kostet je Treffer einen ganzen Prüflauf und hält die Merge-Kette auf (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-22 · **Fertig am:** 2026-12-22

## Ziel

> Als Sirat will ich, dass der Test, der PIN und Einladungs-Token aus Ereignissen und Ergebnissen fernhält, nur dann rot wird, wenn wirklich etwas durchgerutscht ist, damit kein Prüflauf an einem Zufallstreffer scheitert und echtes Rot ernst genommen wird.

Der Test sucht die vierstellige Test-PIN als Zeichenfolge in einem Text, in dem auch zufällige Kennungen stehen. Enthält eine Kennung zufällig dieselben vier Ziffern, meldet er ein Leck, das es nicht gibt. Danach misst er eindeutig und schützt dasselbe wie vorher.

**Vorführung:** Sirat sieht drei Läufe nebeneinander: alte Prüfung mit einer Kennung, die die PIN-Ziffern enthält (rot, ohne Leck), neue Prüfung mit derselben Kennung (grün), neue Prüfung mit einer absichtlich ins Ereignis geschriebenen PIN (rot).

## Einordnung

- **Berührt:** Regel 8 (keine Personendaten in Logs und Ereignissen) · Testregeln („kein roter Test wird passend gemacht“, `.claude/rules/testing.md`): Die Anforderung bleibt, nur die Messung ändert sich · ADR 0026 (Einladung einlösen), ADR 0028 (eine Prüfkette) · kein [FEST]/[STACK]/[OFFEN] betroffen
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Produktcode; ein Such-Helfer für alle Pakete statt zweier gleicher Exemplare; ein Wächter, der neue rohe Suchen nach Ziffernwerten meldet; die seltenen Stellen aus der zweiten Tabelle unten (Folge-Vorschlag)

**Ursache.** `expect(JSON.stringify(...).includes(PIN)).toBe(false)` durchsucht auch die zufälligen Kennungen (UUIDs) im Text. Nachgerechnet mit 4 Millionen zufälligen Kennungen: Die Test-PIN dieses Tests steht in einer von rund 2.000, eine andere vierstellige Ziffernfolge in einer von rund 4.500. Der Test durchsucht drei zufällige Kennungen, wird also grob in jedem 700. Lauf ohne Grund rot. Es ist das dritte Auftreten derselben Art (zuvor [Flovu#189](https://github.com/sirat111/Flovu/pull/189) und [AP-228](AP-228-wackelnde-tests-dezember.md)).

**Weg.** Der Kern hat dafür schon einen Helfer: `searchableFor` in `packages/core/test/helpers/control-values.ts` nimmt Kennungen und Zeitstempel aus dem Text, bevor nach einem Ziffernwert gesucht wird. Die API-Tests messen dieselbe Aussage seit [Flovu#189](https://github.com/sirat111/Flovu/pull/189) so; die Kern-Tests wurden damals nicht umgestellt. Verworfen: Kennungen und Uhr im Test fest hereinreichen — die Kennung des Geräts vergibt die Datenbank, die der Person und der Einladung der Test-Aufbau; ohne Eingriff in den Produktcode bleibt Zufall im Text. Verworfen: jedes Feld einzeln auf einen festen Wert prüfen — das macht aus dem Leck-Test einen zweiten Vertrags-Test und wäre ein zweites Verfahren neben dem vorhandenen.

**Stellen.** Durchsucht wurden alle Testdateien nach rohen Suchen, deren Kontrollwert nur aus Ziffern oder den Buchstaben a–f besteht. Gefährlich ist eine Stelle nur, wenn im durchsuchten Text zufällige Kennungen stehen. Wie oft sie trifft, hängt an der Länge des Werts (nachgerechnet): drei Zeichen in einer von rund 200 Kennungen, vier Ziffern in einer von rund 4.500, fünf in einer von rund 87.000. Die Suche ist ein Muster-Abgleich, die Zahlen unten sind deshalb Richtwerte.

Umgestellt (elf Testdateien):

| Datei | Kontrollwert | Bewertung |
|---|---|---|
| `packages/core/test/redeem-invitation.db.test.ts` | PIN, 4 Ziffern | in der CI rot gewesen; nachgestellt, Gegenprobe rot |
| `packages/core/test/sign-in.db.test.ts` | zwei PINs, je 4 Ziffern | gleiche Schwäche; Gegenprobe rot |
| `packages/core/test/set-staff-pin.db.test.ts` | PIN, 4 Ziffern | gleiche Schwäche; Gegenprobe rot |
| `packages/core/test/create-staff-user.db.test.ts` | PIN, 4 Ziffern | gleiche Schwäche; gelesen |
| `packages/core/test/outage-orders.db.test.ts` | Betrag, 4 Ziffern | gleiche Schwäche; gelesen |
| `packages/modules/voice/test/remembered-address.db.test.ts` | Hausnummer `77b`, 3 Zeichen | häufigste Stelle: Die Antwort trägt eine zufällige Angebots-Kennung. Im Voice-Paket gibt es keinen Helfer; der Wert heißt jetzt `77Q` wie die übrigen Werte der Datei |
| `apps/api/test/seed.db.test.ts` | PIN, 4 Ziffern | gleiche Schwäche; gelesen |
| `packages/core/test/create-order-delivery-event.db.test.ts` | Postleitzahl, 5 Ziffern | im Text stehen keine Kennungen; nur der Einheitlichkeit wegen |
| `apps/api/test/logger-no-pii-transfer-phone.db.test.ts`, `onboard-run.test.ts`, `onboard.db.test.ts` | Teil einer Rufnummer, 5 Ziffern | selten; gelesen |

Nicht umgestellt:

| Gruppe | Stellen | Warum nicht |
|---|---|---|
| Werte ab fünf Ziffern in Tests mit Datenbank oder Log — Kern (`day-orders`, `delivery-places`, `order-history`, `ordering-menu`, `tenant-contact-transfer-phone`, `tenant-transfer-phone`, `dispatch-pass-tenant-error`, `order-events-personal-data-gate`), API (`operator-price-list`, `owner-tenant-profile-routes`, `owner-transfer-phone-routes`, `owner-log-routes`, `voice-retell-inbound-wiring`, `voice-retell-escalation`, `privacy-routes`, `logger-no-pii`, `logger-no-pii-retention`, `live-state-routes`, `callback-tickets-routes`, `orders-history`, `customer-access-ticket`), Voice-Modul, Sicherung, `tools/pilot-db` | rund 60 | selten; Voice, Sicherung und Werkzeuge haben keinen Helfer. Gehört in ein Folge-Paket mit einem Helfer für alle Pakete und einem Wächter |
| Browser-Tests unter `e2e/`, darunter eine vierstellige PIN in `aktivierung.spec.ts` | 10 | durchsucht werden Adressen; ob darin Kennungen stehen, ist nicht geprüft |
| Vorführ-Skripte unter `apps/api/demo/`, zwei mit vierstelliger PIN | 6 | nicht in der Prüfkette |
| Oberflächen-Tests | rund 75 | feste Daten, keine Zufallsquelle in den Dateien |
| Kurze Werte ohne Zufall im Text: `order-history` (Beträge), `pin-hash` (Zähler statt Zufall), `dispatch-pass-failure` (Code wird genau verglichen), `plan-delivery-zones-import`, `plan-tenant-import`, `revision-line-offer`, `auth-login` (Cookie), API `orders-history` (keine Kennung in der Antwort) | 8 Dateien | gelesen: kein Zufall im Text |

## Abnahmekriterien

Prüfbar formuliert. Jedes wird am Ende einzeln abgehakt.

- [x] Ursache nachgestellt: Mit einer Kennung, die die PIN-Ziffern enthält, wird die alte Prüfung rot, ohne dass etwas durchgerutscht ist
- [x] Die neue Prüfung bleibt mit derselben Kennung grün; der Fall bleibt dauerhaft im Test
- [x] Gegenprobe: Steht die PIN wirklich in einem Ereignis oder im Ergebnis, wird der Test rot (Fehler nur für die Probe eingebaut, nicht eingecheckt)
- [x] Die Aussage ist unverändert: Einladungs-Token und PIN in keinem Ereignis und nicht im Ergebnis, Geräte-Schlüssel in keinem Ereignis
- [x] Im durchsuchten Text steht nach dem Herausnehmen von Kennungen und Zeitstempeln nichts Zufälliges mehr (am echten Lauf angesehen)
- [x] Die Geschwister-Stellen im vereinbarten Umfang messen genauso; alle übrigen stehen in der Tabelle oben — **Abweichung, von Sirat angenommen am 2026-12-22 („Umfang reicht“):** Vereinbart war „alle Stellen“ auf der Grundlage von acht Dateien. Die vollständige Suche fand rund 165. Umgestellt sind alle gefundenen Stellen mit drei oder vier Zeichen in Texten mit zufälligen Kennungen und die fünfstelligen der ersten Liste; die übrigen stehen in der zweiten Tabelle
- [x] Kein Produktcode geändert; kein Test gelöscht, übersprungen oder gelockert
- [x] `pnpm check:throwaway` grün; CI grün — beides am 2026-12-22

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis im Ablauf von `tdd-guide`, Skill `fluvo-testlauf` | rot zuerst, dann Messung umstellen; wenige Zeilen Testcode |
| 2 | `code-reviewer` (ohne Vorwissen) | prüft ein Test weniger als vorher? Regeln eingehalten? |

## Schritte

1. Rot zuerst: Einladung mit einer Kennung anlegen, die die PIN-Ziffern enthält; die alte Prüfung wird rot.
2. Messung auf `searchableFor` umstellen; grün; durchsuchten Text ansehen.
3. Gegenprobe mit absichtlich eingebautem Leck; zurücknehmen.
4. Geschwister-Stellen im vereinbarten Umfang gleich umstellen.
5. `code-reviewer`, dann einmal `pnpm check:throwaway` hinter der Wartehilfe.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-22 („Frei, alle Stellen“)
- [x] 2 · Testen zuerst — Einladung mit einer Kennung, die auf die PIN-Ziffern endet: alte Prüfung rot mit derselben Meldung wie in der CI (`expected true to be false`)
- [x] 3 · Bauen — elf Testdateien umgestellt; gezielt grün (10 Datenbank-Dateien mit 124 Tests, `onboard-run` und Helfer-Test mit 91 Tests), Typen, Lint und Format der geänderten Dateien grün
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen, zwei Durchgänge, Blocker: keine; seine Funde (zwei vierstellige Stellen im Kern) sind umgestellt
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-22 (20.065 Unit-, 8.110 Datenbank-Tests); nur Testcode, keine Abhängigkeit geändert; `pnpm audit` und Abdeckungslauf nicht gefahren
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-22; Pull Request [Flovu#370](https://github.com/sirat111/Flovu/pull/370); keine eigene Übergabe-Notiz, Skills unverändert

## Braucht von Sirat

- Freigabe des Plans und Code-Ansage (nur Testcode) — erteilt 2026-12-22
- Umfang — entschieden 2026-12-22: alle Stellen mit Ziffernwerten in der Prüfkette (acht Testdateien)
- Commit, Push und Pull Request — angesagt 2026-12-22 („wenn grün“)
- Abweichung beim Umfang angenommen und Vorführung bestätigt am 2026-12-22. Gemergt wird von Sirat.

## Ergebnis

Elf Testdateien messen eindeutig; kein Produktcode geändert.

- **Belegt:** Mit einer Einladung, deren Kennung auf die PIN-Ziffern endet, wurde die alte Prüfung rot mit der Meldung aus der CI; die neue bleibt grün. Der Fall bleibt im Test. Gegenproben mit eingebautem Leck: PIN im Ereignis und im Ergebnis von `redeemInvitation`, PIN im Ereignis von `signIn` und `setStaffPin` — jeweils rot an der neuen Zeile.
- **Voice:** `remembered-address.db.test.ts` suchte drei Zeichen in einem Text mit Angebots- und Anruf-Kennung; das traf in einer von rund 200 Kennungen und war damit häufiger als der gemeldete Test. Gegenprobe (Straße wird trotz Zahl genannt): rot, allerdings schon an der Zeile davor.
- **Nur gelesen, nicht gegengeprobt:** die übrigen umgestellten Dateien.
- **Offen:** rund 60 seltene Stellen, zehn Browser-Tests (darunter eine vierstellige PIN) und sechs Stellen in Vorführ-Skripten, siehe zweite Tabelle. Der Helfer entfernt nur Kennungen mit Bindestrichen; die Anruf-Kennungen der Voice-Tests haben keine.
- **Folge-Vorschlag:** ein Such-Helfer für alle Pakete, die Lücke bei Kennungen ohne Bindestriche schließen, ein Wächter in der Prüfkette gegen neue rohe Suchen, danach die offenen Stellen umstellen.

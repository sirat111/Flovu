# AP-158 · Wächter von außen und Notfallplan

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.9397 — Risiko: ein Ausfall im Abendgeschäft fällt sonst zuerst dem Restaurant auf
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich binnen Minuten erfahren, wenn fluvo nicht erreichbar ist, und wissen, was dann zu tun ist, damit das Restaurant nicht auf mich warten muss.

Ein Dienst außerhalb des Servers ruft regelmäßig `/api/health` auf und benachrichtigt Sirat. Dazu ein kurzer Notfallplan: was Sirat prüft, was das Restaurant tut (Papier, ADR 0013), wann zurückgerollt wird.

## Einordnung

- **Berührt:** [ADR 0013](../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) · [OFFEN] Q52 · Überwachungsdienst ist ein neuer Unterauftragsverarbeiter (nur Erreichbarkeit, keine Personendaten)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Bau des Meldewegs für Fehler ([AP-089](AP-089-fehler-sichtbarkeit.md)); der Wächter stellt dessen Nachrichten zu (ADR 0060)
- **Mitzunehmen aus AP-089 und AP-154:** Zustellung echter Meldungen und Vorführung auf dem Testserver; fester Rechnername des Wächters in der Prüfung der Adresse; Warnzeile, wenn im Internet-Betrieb nur „Protokoll“ eingestellt ist; Warnzeilen `proxy.rejected_socket` und `proxy.unreadable_sender` auf die Meldeliste
- **Mitzunehmen aus AP-157:** Lebenszeichen „lebt“/„gescheitert“ der Sicherung an den Wächter anschließen (gebaut, am Ersatz geprüft)

## Abnahmekriterien

- [ ] Ein absichtlich gestoppter Testserver führt zu einer Nachricht an Sirat; Dauer bis zur Nachricht gemessen
- [ ] Ablaufendes Zertifikat und voller Datenträger werden vor dem Ausfall gemeldet
- [ ] Der Notfallplan steht auf einer Seite in Alltagssprache und ist einmal durchgespielt
- [ ] Der Dienst steht als Frage in `docs/open-questions.md` und auf der Liste für den Anwalt
- [ ] Meldungen von Sicherung und Lebenszeichen enthalten nur Status und Zeit; Fehlernachrichten tragen nur technische Kennungen ohne Restaurant- oder Personenbezug (ADR 0060), nie Texte oder Programmausgaben; der Notfallplan deckt auch Datenpanne und Einbruch: Restaurant informieren, Zugänge widerrufen, Stand vor dem Einbruch (ADR 0059)
- [ ] Gewählter Dienst: nimmt Text mit einer Meldung an und leitet ihn weiter; je Signal eine eigene Melde-Adresse; Sitz und Verarbeitung des Dienstes in der EU; Push-Zustellung aufs Handy über Apple (APNs) bzw. Google (FCM) zulässig, Inhalt nur nach ADR 0060 (Sirat 2026-11-17); Aufbewahrungsfrist bekannt; AVV-Frage geklärt (Q90)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Vorschlag Dienst, Notfallplan |
| 2 | `compliance-guard` | Gegenlesen |

## Braucht von Sirat

- Erledigt 2026-11-17 — Dienste gewählt: **Healthchecks.io** (Lettland, Server in Deutschland) für Lebenszeichen der Sicherung, Plattenfüllstand und Fehlernachrichten aus AP-089 (Text im POST-Body, je Signal eine eigene Melde-Adresse); **updown.io** (Frankreich, DPA vorhanden) für `/api/health` und Zertifikatsablauf. Verworfen: eigener Uptime Kuma (zweiter Server, Pflegeaufwand). Festgehalten in [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), Nachtrag 2026-11-17.
- Offen: Konten bei beiden; Eintrag in die Liste für Anwalt und Verarbeitungsverzeichnis (Q90).
- AVV mit Healthchecks.io offen (kein DPA veröffentlicht). Sirat 2026-11-17: für den Testserver vorerst ohne AVV, weil dort nur Testdaten liegen und Wächter-Nachrichten nur Status und technische Kennungen tragen. **Vor [AP-159](AP-159-produktions-start.md) zwingend:** AVV mit Healthchecks.io oder Bestätigung des Anwalts, dass ohne Personendaten keiner nötig ist.
- Erledigt 2026-11-17 („Push erlauben“): Handy-Push über Apple bzw. Google ist zulässig, weil Wächter-Nachrichten nach ADR 0060 nur Status, Zeit und technische Kennungen ohne Restaurant- oder Personenbezug tragen; das Kriterium ist angepasst.

## Ergebnis

—

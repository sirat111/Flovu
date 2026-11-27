# Übergabe 2026-11-20 · Kundeneintrag und Löschweg fertig

## Offen / blockiert

- **Sirat, vor echten Kundendaten:** bei Healthchecks den Check „register-…“ anlegen (5 Minuten, Nachfrist 10 Minuten), Adressen in `backup.env`; OVH-Ablaufregel auch für `deletion-register/`. Danach eine Löschung auf dem Testserver auslösen und das Objekt bei OVH ansehen.
- **Rechtlich:** Fristen und ihr Auslöser beim Anwalt (Q10, Q96, 24 Monate vorläufig); Name und Anschrift auf Rechnungen über 250 € bei der Steuerberaterin (Q94); bekannte Lieferorte im Löschweg (Q95); Ortsvorwahl je Restaurant vor dem KI-Telefon (Q93).
- **Nicht geprüft:** Vorleser und 200 % Zoom am echten Tablet für AP-080 und AP-088.
- **Main:** fünf E2E-Specs sind vorbestehend rot; Vorschlag zur Reparatur liegt als Sitzungs-Karte bereit.

## Nächster Schritt

Die zwei Server-Aufgaben oben erledigen, dann ist der Löschweg auch im Betrieb abgesichert. Danach die Statusliste aufräumen (gemergte APs auf `fertig (geprüft)`).

## Entscheidungen

- Kundeneintrag und Löschweg nach ADR 0066: Suche nur auf die ganze Nummer, Abholung ohne Merken, offene Bestellungen werden nicht gelöscht, zwei Löschknöpfe je Rufnummer plus Löschen je Bestellung, Auskunft nur Kundendaten, Frist nur in Monaten (1–24).
- Kurzer Hinweis „Gemerkter Kunde übernommen.“ in der Annahme.
- Die Zeile „Wird von selbst gelöscht am“ bleibt vorerst weg.

## Retrospektive

- **Gut:** Drei Scheiben liefen parallel in eigenen Sitzungen ohne Konflikte; jeder PR wurde vor dem Mergen gegen den neuesten Stand von `main` geprüft.
- **Gebremst:** Wochenlimit stoppte die Sitzungen; Kollisionen bei Migrationsnummern; `gh pr merge --delete-branch` schloss einen gestapelten PR; ein Agent verschob einen roten Test.
- **Ändern:** Bei gestapelten PRs zuerst die Basis umstellen, dann löschen. Migrationsnummer erst kurz vor dem PR festlegen.

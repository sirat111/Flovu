# Übergabe 2026-12-22 · Vertrag je Kunde (AP-246)

## Offen / blockiert

- **Stand:** Server auf `main` ([Pull Request 371](https://github.com/sirat111/Flovu/pull/371)); Oberfläche gebaut, geprüft und von Sirat bestätigt, liegt als eigener Pull Request vor (Zweig `feat/ap-246-vertrag-oberflaeche`).
- **Schalter:** `FLOVU_OPERATOR_CONTRACT` bleibt in Produktion aus, bis Q112 (Aufbewahrung) und Q114 (Rolle von flovu) beantwortet sind; beides wartet auf Steuerberaterin und Anwalt.
- **Sirat:** Zeile `FLOVU_OPERATOR_CONTRACT=` in `.env.example` eintragen; Agenten fassen die Datei nicht an.
- **Ungeprüft:** Vorleseprogramm, echtes Kontrastdesign von Windows, 200 % Zoom von Hand.
- **Offen gelassen:** ob „in Einrichtung“ und „pausiert“ etwas kosten; das klärt das Abrechnungs-Paket.

## Nächster Schritt

1. Oberfläche nach `main` bringen (Sirat merged).
2. Danach S4b aus [AP-205](../arbeitspakete/AP-205-betreiber-bereich-bau.md) planen: Rechnungsdaten als Block auf der Kundenseite. Der Server dafür steht seit [AP-216](../arbeitspakete/AP-216-betreiber-rechnungsdaten-server.md); Vorbild für Block, Schalter und Formular ist `apps/web-operator/src/areas/customers/contract/`.

## Entscheidungen

- Nachtrag 2026-12-22 zu [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md): Der Betreiber fügt Vertrags-Fassungen an, je Vorgang für genau einen Kunden.
- Vorbelegung und Vertragsbeginn: Wortlaut im [Arbeitspaket](../arbeitspakete/AP-246-betreiber-vertrag.md).

## Retrospektive

- **Gut:** Der bestätigte Entwurf im Prototyp ersparte Umbauten an der Gestaltung.
- **Gebremst:** Die Regel zur Vorbelegung war für geplante Fassungen falsch; das fiel erst kurz vor der Vorführung auf und kostete einen Umbau und eine zweite Prüfrunde.
- **Ändern:** Bei allem mit Stichtag gehört ein Beispiel mit einer schon geplanten Änderung in den Plan, bevor gebaut wird.
- **WIP:** Das Limit von zwei Paketen ist überschritten; mehrere Sitzungen arbeiten nebeneinander.

# Übergabe 2026-11-17 · Straßenliste einspielen

## Offen / blockiert

- **Warten auf Sirat:** Ansage zu Commit, Push und Pull Request für den Zweig `feat/ap-173-strassenliste` (Arbeitsordner `.claude/worktrees/w-ap-173`). Nichts ist committet.
- **Warten auf Sirat:** die Postleitzahlen des Piloten. Die Straßen holt Sirat mit `tools/osm-streets` und spielt sie selbst in die Pilot-Kopie ein (`pnpm streets:import … --apply --tenant <id>`, Anleitung in `docs/entwicklung.md`). Agenten fassen die Pilot-Kopie nicht an.
- **Offen:** Q57 (Weitergabe der OpenStreetMap-Daten unter ODbL) bleibt unverändert offen.
- **Kleinigkeiten für ein eigenes Paket:** Die Live-Region der Zonen-Seite erscheint erst zusammen mit den Daten. Lange Zonennamen brechen in Hinweis-Kästen nicht um. Die Reihenfolge der übrigen Warnungen weicht vom Prototyp ab.
- **Ungeprüft:** der Weg über den Betreiber-Container auf dem Server (`docker compose run --rm -T ops … --file - --apply < datei.csv`). Getestet ist nur der lokale Lauf.
- **Hauptordner:** Die Übersicht dort führt AP-173 noch als „freigegeben“. Maßgeblich ist der Stand im Zweig.

## Nächster Schritt

Auf Sirats Ansage den Zweig committen und pushen, einen Pull Request per `gh` öffnen und die CI abwarten. Sirat mergt. Danach kommt AP-170 (Umbenennung der Variablen), das auf diesen Stand wartet.

## Entscheidungen

- Sirat 2026-11-16: Weg B. Der Betreiber spielt die Straßen je PLZ ein, dazu kommt ein Hinweis auf der Zonen-Seite. Grundlage ist [ADR 0029](../decisions/0029-strassenliste-ohne-tenant-id.md); ein neuer ADR war nicht nötig.
- Hinweis-Kästen auf den Inhaber-Seiten haben volle Breite, wie im Prototyp.

## Retrospektive

- **Gut:** Der Filter „nur Straßen der Zonen-PLZ“ war schon gebaut, das Paket blieb klein. Der Bildschirmabgleich mit dem Prototyp fand einen alten Breitenfehler.
- **Gebremst:** Der Planer las im falschen Arbeitsordner. Docker und der Prototyp-Server mussten erst gestartet werden. Im Inhaber-Bereich führt Neuladen zurück zur Annahme.
- **Ändern:** Dem Planer den Arbeitsordner ausdrücklich nennen. Vor der Vorführung Docker und Server prüfen. WIP-Limit eingehalten: ein Bau-Platz.

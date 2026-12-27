---
description: Führt alle Prüfungen und den Durchstich-Test Anruf → Bestellung → Bon aus
---

Prüfe den Gesamtstand von flovu.

1. Falls noch kein `package.json` im Repo-Wurzelverzeichnis liegt: Sag, dass es noch keinen Code gibt, und höre auf.
2. Der Reihe nach ausführen und die Ausgabe sammeln: die volle Kette auf diesem Stand (grüner Lauf auf GitHub; fehlt er, `pnpm check:throwaway`), danach `pnpm demo` (Durchstich über die Kern-Befehle gegen die lokale DB). Beide nie parallel zu einem anderen DB-Lauf.
3. Erst wenn es Ende-zu-Ende-Tests gibt (Playwright-Konfiguration im Repo): Agent `e2e-runner` für Ablauf 1 (Durchstich) und die weiteren Abläufe seiner Liste.
4. Bericht: je Prüfung grün/rot mit der relevanten Ausgabe, welche Abläufe noch fehlen. Nichts beschönigen.

Schwere Läufe einzeln und hinter der Wartehilfe, Ende-zu-Ende lokal nur die betroffenen Dateien: Skill `fluvo-testlauf` (Pflicht).

Bei roten Prüfungen nicht selbst reparieren — erst berichten.

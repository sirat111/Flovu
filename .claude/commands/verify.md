---
description: Phase 5 des Arbeitszyklus — Standards, Sicherheit und Testabdeckung verifizieren
argument-hint: [AP-Nummer, optional]
---

Verifiziere den aktuellen Stand (Arbeitspaket: $ARGUMENTS). Das ist Phase 5 des Arbeitszyklus; sie kommt nach `/review` und vor `/handoff`.

1. Falls im Repo-Wurzelverzeichnis noch kein `package.json` liegt: Sag, dass es noch nichts zu verifizieren gibt, und höre auf.
2. **Auf dem PC** (ADR 0028) — `pnpm check:quick`, dann `pnpm test:affected`. Nennt der Befehl Dateien ohne Datenbank-Test, die passenden selbst wählen und laufen lassen, bei Datenbank, Geld, Anmeldung, Telefon-KI und Personendaten immer. Bei geänderter Oberfläche die betroffenen Browser-Tests (`pnpm test:e2e:throwaway e2e/<datei>.spec.ts`).
3. **Abdeckung** — Die Zahl misst GitHub wöchentlich; auf dem PC (`pnpm check:throwaway test:coverage`, gut 10 Minuten) nur bei Verdacht auf eine Lücke. Prüfe von Hand gegen `.claude/rules/testing.md`: Gibt es für jeden in diesem Paket berührten Pflichtbereich Tests (Zustandsmaschine, Preise, `createOrder`, Mandantentrennung mit Zwei-Tenant-Test, Idempotenz, Event-Log, Kassensturz, Webhooks)? Eine Prozentzahl allein genügt nicht.
4. **Sicherheit** — Agent `security-reviewer` auf die Änderungen dieses Pakets; dazu `pnpm audit --prod`. Kam nach `/review` etwas dazu, das einen Prüfer angeht, läuft er erneut.
5. **Auf GitHub** — Sirats Freigabe des Pakets deckt das Hochladen (ADR 0028, Nachtrag 2026-12-27 Nr. 6; dort stehen die Ausnahmen): hochladen und den Pull Request als Entwurf öffnen, als eigener Befehl ohne Angehängtes, sonst startet der Merge-Wächter womöglich nicht. Dort läuft die volle Kette, der Wächter meldet Rot und Grün **einmal**: Nach jedem weiteren Hochladen neu starten, im Hintergrund, `node .claude/hooks/pr-merge-guard.mjs <Nummer>`. Nur sie gilt als grün, Teilprüfungen ersetzen sie nicht.
   - Browser-Tests laufen dort nur bei geänderter Oberfläche; bei Server oder Kern den Lauf von Hand anstoßen (ADR 0035): `gh workflow run e2e.yml --ref <zweig>`, dann `gh run watch <Lauf> --exit-status` im Hintergrund. Der Wächter meldet diesen Lauf nicht.
   - Darf noch nicht hochgeladen werden oder ist GitHub gestört: die volle Kette auf dem PC, `pnpm check:throwaway`.
6. **Bericht** als Tabelle: Prüfung · grün/rot · relevante Ausgabe. Danach: Was blockiert den Abschluss, was ist eine benannte Abweichung, die Sirat akzeptieren müsste.
7. Trage das Ergebnis in die Zyklus-Checkliste des Arbeitspakets ein. Ist alles grün: Phase auf `Sichern` setzen. Sonst: zurück in Phase 2 oder 3, mit Begründung.

Schwere Läufe (`pnpm test:affected`, `pnpm check:throwaway`, `pnpm test:coverage`) nacheinander und jeweils hinter der Wartehilfe: Skill `fluvo-testlauf` (Pflicht).

Nichts reparieren, bevor berichtet wurde. Nichts beschönigen.

# Übergabe 2026-12-22 · Fünf Pull Requests nach `main`

## Offen / blockiert

- **Gemergt, nicht ausgeliefert:** [Flovu#365](https://github.com/sirat111/Flovu/pull/365) (AP-243), [Flovu#366](https://github.com/sirat111/Flovu/pull/366) und [Flovu#367](https://github.com/sirat111/Flovu/pull/367) (Versions-Updates), [Flovu#368](https://github.com/sirat111/Flovu/pull/368) (AP-223), [Flovu#369](https://github.com/sirat111/Flovu/pull/369) (AP-224). Die Produktion läuft auf dem alten Stand.
- **Abbilder für `main`:** liegen in der Registry. Das Hochladen nach dem letzten Merge gelang erst im zweiten Anlauf (Registry-Fehler „unknown blob“).
- **Vorführung offen:** [AP-223](../arbeitspakete/AP-223-betreiber-kundenzugriff-schreiben.md) und [AP-244](../arbeitspakete/AP-244-werkzeug-luecken.md).
- **Wartet auf Sirats Merge:** [Flovu#370](https://github.com/sirat111/Flovu/pull/370) (AP-247): Leck-Tests kippen zufällig, wenn eine zufällige Kennung die Prüf-PIN enthält.
- **Schalter Betreiber-Zugriff** bleibt aus bis Q116; vorher `FLOVU_ERROR_REPORT_RESET_URL` setzen.
- **Lokale Datenbanken:** Lief dort die Migration von AP-224 schon unter der Nummer 0070, meldet der Server `migrations_missing`. Dann die Datenbank neu aufsetzen. Die Produktion ist nicht betroffen.
- **Ungeprüft:** Migrationen 0070 bis 0072 am Produktions-Server; die volle Prüfkette lief nach dem letzten Nachziehen nur in der CI, nicht lokal.

## Nächster Schritt

1. Sirat sieht `pnpm demo:betreiber:throwaway`, Abschnitte 81 bis 87, an und bestätigt AP-223.
2. Außerhalb der Öffnungszeit ausliefern. Vorher prüfen, dass der Workflow `Image` für den ausgelieferten Commit grün ist.
3. Flovu#370 nach grüner CI mergen (Sirat).

## Entscheidungen

- Keine neue. Die Migration von AP-224 trägt die Nummer 0072, weil 0070 und 0071 auf `main` vergeben waren.

## Retrospektive

- **Gut:** Probe-Merge und Suche nach Vertraulichem vor jedem Push; ein Prüfer ohne Vorwissen bestätigte die umnummerierte Migration.
- **Gebremst:** Jeder Merge machte die übrigen Pull Requests veraltet, je rund 30 Minuten CI. Ein Zufalls-Test und ein Registry-Fehler kosteten je einen Lauf.
- **Ändern:** Fertige Zweige nicht tagelang lokal liegen lassen; `main` läuft sonst davon.
- **WIP:** 19 Pakete stehen auf „in Arbeit“ (ohne Epics), erlaubt sind 2. Mehrere sind gemergt und warten nur auf die Vorführung.

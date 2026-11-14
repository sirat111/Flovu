# AP-048 · Abhängigkeiten: Sicherheits-Updates für zod, fast-uri, fastify

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-26 · **Zuletzt geändert:** 2026-11-01
- **Herkunft:** Vorschlag Jarvis (Befund `pnpm audit --prod` in Phase 5 von AP-069 Teil C; Auftrag Sirat, als eigenes AP zu führen)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-01 („Mach mir erstmal den AP 048“), Plan freigegeben 2026-11-01
- **Phase:** Sichern
- **Rang:** 2.87 — Risiko: eine hohe Schwachstelle in `zod` (Speicher bei übergroßen Listen) betrifft jede Eingabeprüfung; vor der Vorschau-Route (AP-069 Teil D) und vor jedem Betrieb im Internet schließen
- **Epic:** —
- **In Arbeit seit:** 2026-11-01 · **Fertig am:** 2026-11-01
- **Zweig:** `chore/ap-048-security-updates`

## Ziel

> Als Betreiber von fluvo will ich, dass die verwendeten Fremdpakete keine bekannten Schwachstellen mehr haben, damit eine präparierte Anfrage den Server nicht lahmlegen oder Prüfungen umgehen kann.

`pnpm audit --prod` meldet am 2026-10-26 zehn Funde: 1 hoch (`zod`, behoben ab 4.6.6: Speicher läuft voll beim Prüfen übergroßer, begrenzter Listen), 4 mittel und 4 niedrig in `fast-uri` (behoben ab 3.1.9 bzw. 4.2.3; kommt über `fastify`/`ajv`), 1 niedrig in `fastify` (behoben ab 5.12.6: Header-Prüfung über Groß-/Kleinschreibung umgehbar). Keiner stammt aus einer Änderung von AP-069; die Abhängigkeiten sind gegenüber `main` unverändert. Das `fastify`-Update stand bereits seit AP-072 aus.

**Vorführung:** `pnpm audit --prod` ohne hohe und mittlere Funde; `pnpm check` und Ende-zu-Ende-Tests grün.

## Einordnung

- **Berührt:** [STACK] Fastify, Zod (nur Versionen, keine Wechsel) · `.claude/rules/typescript.md` (neue Abhängigkeit nur mit Rückfrage — hier Update bestehender)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** neue Pakete, Wechsel von Bibliotheken, Umbau von Schemas

## Abnahmekriterien

- [x] `zod` ≥ 4.6.6, `fastify` ≥ 5.12.6, `fast-uri` in allen Pfaden ≥ 3.1.9 bzw. ≥ 4.2.3 (ggf. über `pnpm.overrides`, begründet) — geprüft 2026-11-01: zod 4.6.7, fastify 5.12.7, fast-uri 3.1.9/4.2.3; glob/minimatch per Override
- [x] `pnpm audit --prod` ohne hohe und mittlere Funde; verbleibende niedrige einzeln benannt — geprüft 2026-11-01: „No known vulnerabilities found“, auch keine niedrigen
- [x] `pnpm check` grün, Ende-zu-Ende-Tests grün — geprüft 2026-11-01: 3513 Unit/Web, 1295 DB (11 übersprungen), e2e 174/174
- [x] Änderungen an Verhalten aus den Release-Notes (zod, fastify) geprüft und im Ergebnis vermerkt — geprüft 2026-11-01, siehe Ergebnis

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `build-error-resolver` | Updates einspielen, Typ-/Lint-Folgen mit kleinstmöglichen Änderungen beheben |
| 2 | `security-reviewer` | Audit erneut, Header- und Eingabeprüfung nach dem Update |
| 3 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Sirats Ansage für das Update einholen.
2. Updates auf eigenem Zweig `chore/…`, `pnpm check`, E2E, Audit.
3. Review, Commit und PR auf Ansage.

## Braucht von Sirat

- Ansage, dass die Abhängigkeiten aktualisiert werden dürfen (angefragt 2026-10-26) — **erteilt 2026-11-01**, Plan freigegeben; AP-070 pausiert solange (WIP-Limit).

## Ergebnis

**Stand 2026-11-01:** in `main` über [PR #47](https://github.com/sirat111/Fluvo/pull/47) (CI grün, gemergt von Sirat 2026-11-01). Vorführung = Audit-Lauf ohne Funde; Sirat hat Commit und PR angesagt.

Befund vor dem Update (`pnpm audit --prod`, 2026-11-01): 12 Funde — 1 hoch (`zod`), 6 mittel (`fast-uri` 3×, `minimatch`, `glob` — die beiden letzten neu gegenüber dem 26.10., über `@fastify/static`), 5 niedrig (`fast-uri` 4×, `fastify`).

Was geändert wurde — alles innerhalb der bestehenden Versionsbereiche, keine neue Bibliothek, kein Wechsel:
- `zod` 4.6.5 → 4.6.7 in `apps/api`, `packages/db`, `packages/schemas`, `tools/osm-streets`.
- `fastify` 5.12.5 → 5.12.7, `@fastify/static` 10.1.6 → 10.1.8, `@fastify/cookie` 11.1.3 → 11.1.5 (`apps/api`).
- Transitiv: `fast-uri` 3.1.9 / 4.2.3, `@fastify/send` 4.2.0.
- Override `'@fastify/static>glob': '^14.0.2'` in `pnpm-workspace.yaml` (GHSA-3g3m-2fjr-6pw4, GHSA-g3hv-75wg-m249): `@fastify/static` verlangt noch `glob ^13`; glob 14.0.3 zieht `minimatch` 11.0.3, `path-scurry` 3.0.0 und das neue, abhängigkeitsfreie `@isaacs/nonrecursive-glob-match` 1.0.3 (gleicher Maintainer) in die Produktiv-Kette. Der Override gilt nur unter `@fastify/static`; andere glob/minimatch-Fassungen bleiben unverändert. Rückbau, sobald `@fastify/static` glob ^14 verlangt.

Nach dem Update: `pnpm audit --prod` → **keine bekannten Schwachstellen**. `pnpm check` grün (3513 Unit/Web, 1295 DB, 11 übersprungen), Ende-zu-Ende 174/174 (4,4 min).

Release-Notes, geprüft gegen den Code:
- **zod 4.6.6** (#6652): Größengrenzen von Listen werden jetzt **vor** den Elementen geprüft — das ist der Fix der hohen Lücke. Folge: bei > 50 Positionen kommt nur noch `items: too_big`, keine Element-Fehler mehr. Kein Test und kein Code hängt an Reihenfolge oder Anzahl der Issues (geprüft: `create-order.ts`, `menu-reads.ts`, `close-business-day.ts` und ihre Tests); die Oberfläche begrenzt selbst auf 50 (`order-draft.ts`). 4.6.7 ohne Notes.
- **fastify 5.12.6** (Sicherheitsrelease GHSA-389g-gv7q-r4x8): Header-Namen-Prüfung in `propertyNames` jetzt unabhängig von Groß-/Kleinschreibung; `set-cookie`-Array wird kopiert statt referenziert; Leistung (Body-Dekodierung einmal, Content-Type-Cache FIFO). In `apps/api` gibt es keine Routen-Schemas mit `headers` und nur Einzel-Cookies über `reply.setCookie`/`clearCookie` → keine Auswirkung; `auth-login-cookie`/`auth-logout`-DB-Tests und `security-headers`-Tests grün. 5.12.7 ohne Notes.
- **glob 14**: Bruch nur in internen APIs (`Matcher` statt `RegExp`, `walk()` liefert Arrays, `ignore` mit `/` an `root` verankert). `@fastify/static` ruft nur `glob('**/**', {cwd, nodir, dot, follow, ignore})` einmal beim Start mit `wildcard: false` (`apps/api/src/app.ts:211`) → unverändertes Verhalten; `static-serving.test.ts` und e2e decken es ab.

Prüfung ohne Vorwissen (`security-reviewer`, `code-reviewer`): keine Blocker, kein Muss; vier Sollte umgesetzt (Override auf `^14` begrenzt, GHSA-Nummern im Kommentar, Phase-Feld nach Vorlage, Datumsfelder). Lockfile: alle Einträge mit sha512, keine fremde Registry, keine `tarball:`-Einträge. Nichts Vertrauliches im Diff.

**Offen, nicht Teil dieses Pakets:**
- `pnpm audit` **ohne** `--prod` meldet 11 Dev-Funde (1 hoch: `vite` ≤ 7.3.6 → GHSA-587h-7wmj-h5pm; mittel: `@vitest/mocker` < 5.0.3, `glob`/`minimatch` über `vite-plugin-pwa > workbox-build` und `eslint`; niedrig: `serialize-javascript`, `deepmerge` ohne Fix). Betrifft nur Build- und Test-Werkzeuge; der Dev-Server darf nicht im Netz erreichbar sein. → eigenes AP vor dem Internet-Betrieb.
- Peer-Warnungen (`eslint` 10 gegen `eslint-plugin-react`/`jsx-a11y`; `@vitest/coverage-v8` 5.0.3 gegen `vitest` 5.0.1) bestehen unabhängig von diesem Paket.

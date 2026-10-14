// GEGENPROBE-FIXTURE (AP-018, ADR 0020): eine Datei INNERHALB von `packages/db`, die `@fluvo/core`
// importiert — also die VERBOTENE Richtung db → core. Die Schichtung ist core → db (nie umgekehrt):
// `db` ist Infrastruktur UNTER `core`. Die geplante dependency-cruiser-Regel `db-allowed-deps`
// (Phase 3, Bauschritt B5) muss genau diesen Import als Verstoss melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/core-db-layering.test.ts` cruist diese Datei gezielt.
import { businessDateFor } from '@fluvo/core';

export const probe = businessDateFor;

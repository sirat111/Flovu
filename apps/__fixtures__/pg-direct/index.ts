// GEGENPROBE-FIXTURE (AP-017): eine Datei AUSSERHALB von `packages/db`, die `pg` direkt importiert.
// Regel 10 (Anbieter hinter Adaptern) und der einzige DB-Zugang `withTenant` verlangen, dass der
// pg-Treiber nur innerhalb `packages/db` auftaucht. Die geplante dependency-cruiser-Regel
// `no-direct-pg` (Phase 3, Bauschritt B4) muss genau diesen Import als Verstoss melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/no-direct-pg.test.ts` cruist diese Datei gezielt.
import { Client } from 'pg';

export const probe = Client;

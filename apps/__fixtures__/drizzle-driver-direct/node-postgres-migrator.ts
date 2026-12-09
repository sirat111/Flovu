// GEGENPROBE-FIXTURE: eine Datei AUSSERHALB von `packages/db`, die über den Treiber-Eingang
// `drizzle-orm/node-postgres/migrator` von drizzle eine eigene Verbindung öffnen könnte. Die Regel `no-direct-pg` muss das
// melden. Wird von `pnpm depcruise` per `--exclude __fixtures__` nicht mitgeprüft.
import * as driver from 'drizzle-orm/node-postgres/migrator';

export const probe = driver;

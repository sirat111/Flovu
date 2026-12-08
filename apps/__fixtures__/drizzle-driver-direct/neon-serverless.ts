// GEGENPROBE-FIXTURE: eine Datei AUSSERHALB von `packages/db`, die über den Treiber-Eingang
// `drizzle-orm/neon-serverless` von drizzle eine eigene Verbindung öffnen könnte. Die Regel `no-direct-pg` muss das
// melden. Wird von `pnpm depcruise` per `--exclude __fixtures__` nicht mitgeprüft.
import * as driver from 'drizzle-orm/neon-serverless';

export const probe = driver;

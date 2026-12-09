// GEGENPROBE-FIXTURE: eine Datei AUSSERHALB von `packages/db`, die über den Treiber-Eingang
// `drizzle-orm/node-postgres` von drizzle einen eigenen Pool öffnet, an `withTenant` vorbei. Die Regel
// `no-direct-pg` muss das melden. Wird von `pnpm depcruise` per `--exclude __fixtures__` nicht mitgeprüft.
import { drizzle } from 'drizzle-orm/node-postgres';

export const db = drizzle({ connection: { host: 'db.example.invalid' } });

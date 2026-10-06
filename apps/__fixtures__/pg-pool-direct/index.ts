// GEGENPROBE-FIXTURE (AP-017, Phase-4-Nachbesserung): eine Datei AUSSERHALB von `packages/db`, die
// `pg-pool` direkt importiert. Die Regel `no-direct-pg` muss nicht nur `pg`, sondern auch die
// verwandten Treiber-Pakete (pg-pool, pg-native, pg-cursor, postgres) außerhalb `packages/db` als
// Verstoß melden. Wird von `pnpm depcruise` per `--exclude __fixtures__` nicht mitgeprüft.
import PgPool from 'pg-pool';

export const probe = PgPool;

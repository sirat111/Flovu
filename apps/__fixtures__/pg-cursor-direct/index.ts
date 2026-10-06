// GEGENPROBE-FIXTURE (AP-017): `pg-cursor` direkt ausserhalb packages/db importiert → muss
// `no-direct-pg` verletzen. Von `pnpm depcruise` per `--exclude __fixtures__` ausgenommen.
import Cursor from 'pg-cursor';

export const probe = Cursor;

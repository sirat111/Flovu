// GEGENPROBE-FIXTURE (AP-017): `postgres` (postgres.js) direkt ausserhalb packages/db importiert →
// muss `no-direct-pg` verletzen. Von `pnpm depcruise` per `--exclude __fixtures__` ausgenommen.
import postgres from 'postgres';

export const probe = postgres;

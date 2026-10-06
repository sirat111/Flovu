// GEGENPROBE-FIXTURE (AP-017): `pg-native` direkt ausserhalb packages/db importiert → muss
// `no-direct-pg` verletzen. Von `pnpm depcruise` per `--exclude __fixtures__` ausgenommen.
import Native from 'pg-native';

export const probe = Native;

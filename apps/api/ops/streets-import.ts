import {
  importStreetRows,
  isDatabaseRejection,
  openMaintenanceConnection,
  safeFailureSummary,
} from '@fluvo/db/maintenance';
import { MAX_STREET_CSV_BYTES } from '@fluvo/schemas';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { readStreetSource } from './read-street-source.js';
import { runStreetsImport } from './run-streets-import.js';
import { findPostalCodesWithoutZone } from './streets-import-zones.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm streets:import --file <Datei|-> [--apply] [--tenant <id>]`: spielt eine Strassen-CSV aus tools/osm-streets
// in die gemeinsame Strassenliste ein (ADR 0029), als Import-Rolle und nur ueber einen lokalen Host oder im
// Betreiber-Container des Servers (ADR 0026, ADR 0059). Der Ablauf steht in `run-streets-import.ts`; hier werden nur
// die echten Ports eingesetzt.

let code: number;
try {
  code = await runStreetsImport(
    process.argv.slice(2),
    process.env,
    {
      readSource: (file) =>
        readStreetSource(file, { maxBytes: MAX_STREET_CSV_BYTES, stdin: process.stdin }),
      assertRuntimeEnv,
      checkZones: findPostalCodesWithoutZone,
      openConnection: openMaintenanceConnection,
      importStreetRows,
      isDatabaseRejection,
      stdinIsInteractive: () => process.stdin.isTTY === true,
    },
    { out: write(process.stdout), err: write(process.stderr) },
  );
} catch (error) {
  process.stderr.write(`Abbruch: ${safeFailureSummary(error)}\n`);
  code = 1;
}
await flush(process.stdout);
await flush(process.stderr);
// Der Laufzeit-Pool aus `withTenant` haelt sonst Verbindungen offen und der Prozess endete nicht.
process.exit(code);

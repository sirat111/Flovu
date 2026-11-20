import { randomBytes, randomUUID } from 'node:crypto';
import { createInvitation, findTenantIdentity, menuIsEmpty } from '@fluvo/core';
import { pingDatabase, withTenant } from '@fluvo/db';
import {
  createTenant,
  findSameTenants,
  isDatabaseRejection,
  openMaintenanceConnection,
  safeFailureSummary,
} from '@fluvo/db/maintenance';
import { readCustomerFolderStream } from './customer-folder-stream.js';
import { importWithContact } from './onboard-write.js';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { readCustomerFolder } from './read-customer-folder.js';
import { runOnboard } from './run-onboard.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm onboard`: richtet ein Restaurant aus einem Kunden-Ordner ein — Stammdaten, Speisekarte und auf Wunsch
// Lieferzonen und Öffnungszeiten prüfen, mit
// `--apply` anlegen und importieren (ADR 0057), mit `--invite` die erste Inhaber-Einladung ausstellen. Läuft wie
// `pnpm tenant:create` nur über einen lokalen Host (ADR 0026 Teilentscheidung 6-A). Der Ablauf steht in
// `run-onboard.ts`; hier werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runOnboard(
    process.argv.slice(2),
    process.env,
    {
      readFolder: readCustomerFolder,
      readStream: () =>
        readCustomerFolderStream(process.stdin, {
          notice: write(process.stderr),
          startTimer: (ms, onTimeout) => {
            const timer = setTimeout(onTimeout, ms);
            return () => {
              clearTimeout(timer);
            };
          },
        }),
      stdinIsInteractive: () => process.stdin.isTTY === true,
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      openConnection: openMaintenanceConnection,
      createTenant,
      createInvitation,
      isDatabaseRejection,
      // Die Laufzeitrolle sieht unter `withTenant` nur dieses eine Restaurant.
      readTenant: (tenantId) => withTenant(tenantId, (tx) => findTenantIdentity(tx)),
      importMenu: importWithContact,
      menuIsEmpty: (tenantId) => withTenant(tenantId, (tx) => menuIsEmpty(tx)),
      findSameTenants,
    },
    {
      now: () => new Date(),
      newId: () => randomUUID(),
      randomBytes: (size) => randomBytes(size),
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

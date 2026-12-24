import { createInvitation, findTenantIdentity, menuIsEmpty, readOwnerAccess } from '@fluvo/core';
import { pingDatabase, withTenant } from '@fluvo/db';
import {
  createTenant,
  findSameTenants,
  isDatabaseRejection,
  openMaintenanceConnection,
} from '@fluvo/db/maintenance';
import { readCustomerFolderStream } from './customer-folder-stream.js';
import { importWithContact } from './onboard-write.js';
import { assertRuntimeEnv, write } from './ops-process.js';
import { readCustomerFolder } from './read-customer-folder.js';
import type { OnboardPorts } from './run-onboard.js';

// Die echten Ports von `pnpm onboard`: Ordner von der Platte oder Zeile von stdin, Wartungsverbindung zum Anlegen,
// Laufzeitrolle für Import und Abgleich. Genutzt vom Befehl selbst und von der Vorführung, damit beide denselben Weg
// gehen.
export function onboardPorts(): OnboardPorts {
  return {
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
    readOwnerAccess: (tenantId, deps) => withTenant(tenantId, (tx) => readOwnerAccess(tx, deps)),
    importMenu: importWithContact,
    menuIsEmpty: (tenantId) => withTenant(tenantId, (tx) => menuIsEmpty(tx)),
    findSameTenants,
  };
}

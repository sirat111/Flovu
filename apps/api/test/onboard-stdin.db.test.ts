import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvitation, findTenantIdentity, menuIsEmpty } from '@fluvo/core';
import { assertDatabaseEnv, pingDatabase, withTenant } from '@fluvo/db';
import { createTenant, findSameTenants, isDatabaseRejection } from '@fluvo/db/maintenance';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { ImportSheetSchema, menuImportSourceSha256 } from '@fluvo/schemas';
import { readCustomerFolderStream } from '../ops/customer-folder-stream.js';
import { importWithContact } from '../ops/onboard-write.js';
import { readCustomerFolder } from '../ops/read-customer-folder.js';
import { runOnboardPack } from '../ops/run-onboard-pack.js';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import {
  menuFiles,
  NO_WAIT,
  restaurantCsv,
  TEMPLATE_COUNTS,
  templateText,
} from './helpers/onboard-folder.js';

// Der Weg auf den Server gegen echtes PostgreSQL: Ein Kunden-Ordner auf der Platte geht durch den echten Packer
// (`onboard:pack`) und den echten Leser von stdin, und `onboard --stdin --apply` legt daraus Restaurant und Karte an.
// Die Karte muss dieselbe sein wie über `--dir` aus demselben Ordner; der Quell-Hash im Ereignis-Log belegt das.
// Erfundene Namen; jeder Lauf nimmt eigene, damit die Suche nach gleichen Namen nicht anschlägt.

const NOW = new Date('2026-11-20T09:00:00.000Z');
const RUN_ENV = { PGHOST: 'localhost' };

async function* chunks(parts: readonly string[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield new TextEncoder().encode(part);
}

describe('pnpm onboard --stdin against the database', () => {
  let migrator: DbClient;
  let dir: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    dir = await mkdtemp(join(tmpdir(), 'fluvo-onboard-stdin-'));
    for (const sheet of ImportSheetSchema.options) {
      await writeFile(join(dir, sheet), templateText(sheet));
    }
  });

  afterAll(async () => {
    await closeQuietly(migrator);
    await rm(dir, { recursive: true, force: true });
  });

  // Die eine Zeile, die `pnpm --silent onboard:pack --dir <dir>` auf stdout schriebe.
  async function packed(): Promise<string> {
    const outs: string[] = [];
    const errs: string[] = [];
    const code = await runOnboardPack(
      ['--dir', dir],
      { readFolder: readCustomerFolder, stdoutIsInteractive: () => false },
      {
        out: (text) => {
          outs.push(text);
        },
        err: (text) => {
          errs.push(text);
        },
      },
    );
    expect(code, errs.join('\n')).toBe(0);
    expect(outs).toHaveLength(1);
    return outs[0] ?? '';
  }

  async function onboard(
    argv: readonly string[],
    readStream: OnboardPorts['readStream'],
  ): Promise<{ code: number; out: string; err: string }> {
    const out: string[] = [];
    const err: string[] = [];
    const ports: OnboardPorts = {
      readFolder: readCustomerFolder,
      readStream,
      stdinIsInteractive: () => false,
      readTenant: (tenantId) => withTenant(tenantId, (tx) => findTenantIdentity(tx)),
      assertRuntimeEnv: () => {
        assertDatabaseEnv(process.env);
      },
      pingRuntime: pingDatabase,
      openConnection: async () => ({ client: migrator, close: async () => undefined }),
      createTenant,
      createInvitation,
      isDatabaseRejection,
      importMenu: importWithContact,
      // Nur `--owner-reset` liest den Inhaber; diese Läufe nie.
      readOwnerAccess: async () => ({ owner_ids: [], is_test: false, sign_in_locked: false }),
      menuIsEmpty: (tenantId) => withTenant(tenantId, (tx) => menuIsEmpty(tx)),
      findSameTenants,
    };
    const code = await runOnboard(
      argv,
      RUN_ENV,
      ports,
      { now: () => NOW, newId: () => randomUUID(), randomBytes: (size) => randomBytes(size) },
      {
        out: (text) => {
          out.push(text);
        },
        err: (text) => {
          err.push(text);
        },
      },
    );
    return { code, out: out.join('\n'), err: err.join('\n') };
  }

  function tenantIdIn(out: string): string {
    const id = /Tenant-ID\s+([0-9a-f-]{36})/.exec(out)?.[1];
    if (id === undefined) throw new Error('no tenant id on stdout');
    return id;
  }

  async function events(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; payload: Record<string, unknown> }>(
        `select type, payload from order_events where tenant_id = $1`,
        [tenantId],
      );
      return res.rows;
    });
  }

  type EventRow = { type: string; payload: Record<string, unknown> };

  const sourceOf = (rows: readonly EventRow[]) =>
    rows.find((row) => row.type === 'menu.imported')?.payload['source_sha256'];

  // Je genau ein `tenant.created` und ein `menu.imported`; daneben stehen die Ereignisse der einzelnen Kartenteile.
  const expectCreatedAndImported = (rows: readonly EventRow[]): void => {
    for (const type of ['tenant.created', 'menu.imported']) {
      expect(
        rows.filter((row) => row.type === type),
        type,
      ).toHaveLength(1);
    }
  };

  it('creates restaurant and menu from the packed line, with the same source hash as from the folder', async () => {
    const viaStdin = `Testlokal Leitung ${randomUUID().slice(0, 8)} (erfunden)`;
    await writeFile(join(dir, 'restaurant.csv'), restaurantCsv(viaStdin));
    const line = await packed();
    const fromStdin = await onboard(['--stdin', '--apply'], () =>
      readCustomerFolderStream(chunks([line, '\r\n']), NO_WAIT),
    );
    expect(fromStdin.code, fromStdin.err).toBe(0);
    const viaStdinId = tenantIdIn(fromStdin.out);
    const stdinEvents = await events(viaStdinId);
    expectCreatedAndImported(stdinEvents);
    expect(stdinEvents.find((row) => row.type === 'menu.imported')?.payload).toEqual({
      ...TEMPLATE_COUNTS,
      source_sha256: await menuImportSourceSha256(menuFiles()),
    });

    // Derselbe Ordner, nur ein anderer Name in restaurant.csv, über `--dir`.
    const viaDir = `Testlokal Ordner ${randomUUID().slice(0, 8)} (erfunden)`;
    await writeFile(join(dir, 'restaurant.csv'), restaurantCsv(viaDir));
    const fromDir = await onboard(['--dir', dir, '--apply'], () =>
      Promise.reject(new Error('dieser Lauf liest den Ordner, nicht stdin')),
    );
    expect(fromDir.code, fromDir.err).toBe(0);
    const viaDirId = tenantIdIn(fromDir.out);
    expect(viaDirId).not.toBe(viaStdinId);
    const dirEvents = await events(viaDirId);
    expectCreatedAndImported(dirEvents);
    expect(sourceOf(stdinEvents)).toBe(sourceOf(dirEvents));
    expect(typeof sourceOf(stdinEvents)).toBe('string');
  });
});

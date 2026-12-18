import { describe, expect, it } from 'vitest';
import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { runCreateTenant, type CreateTenantPorts } from '../ops/run-create-tenant.js';

// Ablauf von `pnpm tenant:create` ohne Datenbank: Verbindung, Anlage und Einladung werden am Rand
// ersetzt. Geprueft wird vor allem, dass die Tenant-ID nach dem Anlegen nie verloren geht — sonst legt
// ein zweiter Lauf unerkennbar ein Doppel an. Erfundene Namen und IDs.

const TENANT_ID = '7e57e57e-0000-4000-8000-00000000000a';
const USER_ID = '7e57e57e-0000-4000-8000-00000000000b';
const MENU_ID = '7e57e57e-0000-4000-8000-00000000000c';
const LINK_TOKEN = 'tok-erfunden';
const NAME = 'Testlokal Ablauf (erfunden)';
const ARGS = ['--name', NAME, '--timezone', 'Europe/Berlin', '--cutoff', '04:00'];
const ENV = { PGHOST: 'localhost' };

// Jeder Aufruf von newId liefert eine andere ID; die erste wird die Tenant-ID. So fiele auf, wenn der
// Ablauf für die Einladung eine frische statt der angelegten ID nähme.
function freshDeps(): {
  now(): Date;
  newId(): string;
  randomBytes(size: number): Buffer;
} {
  let calls = 0;
  return {
    now: () => new Date('2026-11-11T09:00:00.000Z'),
    newId: () => {
      calls += 1;
      return calls === 1 ? TENANT_ID : `7e57e57e-0000-4000-8000-${String(calls).padStart(12, '0')}`;
    },
    randomBytes: (size: number) => Buffer.alloc(size),
  };
}

// Steht fuer eine Ablehnung durch den Datenbank-Server (mit SQLSTATE): dann ist sicher nichts angelegt.
class FakeServerRejection extends Error {
  readonly code = '23505';
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
  readonly invitations: readonly unknown[];
}

async function run(
  argv: readonly string[],
  overrides: Partial<CreateTenantPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const steps: string[] = [];
  const invitations: unknown[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: CreateTenantPorts = {
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    openConnection: async () => {
      steps.push('open');
      return {
        client: { query: async () => ({}) },
        close: async () => {
          steps.push('close');
        },
      };
    },
    createTenant: async (_client, tenantId) => {
      steps.push(`createTenant:${tenantId}`);
      return { ok: true, tenantId, menuId: MENU_ID };
    },
    createInvitation: async (input) => {
      steps.push('createInvitation');
      invitations.push(input);
      return { ok: true, invitation_id: MENU_ID, user_id: USER_ID, token: LINK_TOKEN };
    },
    isDatabaseRejection: (error) => error instanceof FakeServerRejection,
    // Die zweite Nummer zum Durchstellen kommt als Zeile von stdin; erfunden.
    readTransferPhone: async () => '+49 30 23125 921',
    ...overrides,
  };
  const code = await runCreateTenant(argv, env, ports, freshDeps(), {
    out: (text) => {
      steps.push('out');
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps, invitations };
}

const failingClose = {
  openConnection: async () => ({
    client: { query: async () => ({}) },
    close: async () => {
      throw Object.assign(new Error('socket gone'), { code: 'ECONNRESET' });
    },
  }),
};

describe('runCreateTenant', () => {
  it('invites the owner of exactly the tenant it created', async () => {
    const r = await run([...ARGS, '--invite']);
    expect(r.code).toBe(0);
    expect(r.invitations).toEqual([{ tenantId: TENANT_ID, purpose: 'owner_setup' }]);
  });

  it('prints the tenant id right after creating, before closing, and skips the runtime checks', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.out).toContain(TENANT_ID);
    expect(r.out).not.toContain('/einladung');
    expect(r.steps).toEqual(['open', `createTenant:${TENANT_ID}`, 'out', 'close']);
  });

  it('checks the runtime role first, prints the id before the invitation, then the link on its own line', async () => {
    const r = await run([...ARGS, '--invite']);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'assertRuntimeEnv',
      'pingRuntime',
      'open',
      `createTenant:${TENANT_ID}`,
      'out',
      'close',
      'createInvitation',
      'out',
    ]);
    const lines = r.out.split('\n');
    expect(lines[0]).toContain(TENANT_ID);
    expect(
      lines.some((l) => l.includes(`/einladung#t=${LINK_TOKEN}`) && !l.includes(TENANT_ID)),
    ).toBe(true);
  });

  // Reisst die Verbindung waehrend der Transaktion oder beim COMMIT ab, weiss niemand, ob das Restaurant
  // steht. Die vorher vergebene id erlaubt die Pruefung, ein zweiter Lauf legte ein Doppel an.
  it('names the pre-assigned tenant id when the outcome is unclear (no SQLSTATE)', async () => {
    const r = await run([...ARGS, '--invite'], {
      createTenant: async () => {
        throw Object.assign(new Error(`connection lost ${NAME}`), { code: 'ECONNRESET' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('Ausgang unklar');
    expect(r.err).toContain(TENANT_ID);
    expect(r.err).toContain('nicht wiederholen');
    expect(r.err).toContain('ECONNRESET');
    expect(r.err).not.toContain(NAME);
    expect(r.steps).not.toContain('createInvitation');
  });

  it('says plainly that nothing was created when the database refused (SQLSTATE)', async () => {
    const r = await run(ARGS, {
      ...failingClose,
      createTenant: async () => {
        throw new FakeServerRejection(`duplicate ${NAME}`);
      },
    });
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toContain('Restaurant nicht angelegt');
    expect(r.err).not.toContain('Ausgang unklar');
    expect(r.err).toContain('23505');
    expect(r.err).toContain('ECONNRESET');
    expect(r.err).not.toContain(NAME);
  });

  it('keeps the tenant id on stdout when the invitation throws, and says how to catch up', async () => {
    const r = await run([...ARGS, '--invite'], {
      createInvitation: async () => {
        throw Object.assign(new Error(`connect failed ${NAME}`), { code: 'ECONNREFUSED' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(TENANT_ID);
    expect(r.err).toContain('Restaurant angelegt, Einladung fehlgeschlagen');
    expect(r.err).toContain('POST /invitations');
    expect(r.err).toContain('ECONNREFUSED');
    expect(r.err).not.toContain(NAME);
  });

  it('keeps the tenant id on stdout when the invitation is refused', async () => {
    const r = await run([...ARGS, '--invite'], {
      createInvitation: async () => ({ ok: false, error: 'owner_exists' }),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(TENANT_ID);
    expect(r.err).toContain('owner_exists');
    expect(r.err).toContain('POST /invitations');
  });

  it('reports a failing close separately without hiding the created tenant', async () => {
    const r = await run([...ARGS, '--invite'], failingClose);
    expect(r.out).toContain(TENANT_ID);
    expect(r.out).toContain(`/einladung#t=${LINK_TOKEN}`);
    expect(r.err).toContain('ECONNRESET');
    expect(r.code).toBe(0);
  });

  it('stops before creating anything when the runtime environment is invalid', async () => {
    const own = await run([...ARGS, '--invite'], {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLOVU_APP_PASSWORD)');
      },
    });
    expect(own.code).toBe(1);
    expect(own.err).toContain('FLOVU_APP_PASSWORD');
    expect(own.steps).toEqual([]);

    // Fremde Fehlertexte gehen nicht nach aussen, nur Klasse und Code.
    const foreign = await run([...ARGS, '--invite'], {
      assertRuntimeEnv: () => {
        throw new Error('geheim-beispiel steht im Text');
      },
    });
    expect(foreign.code).toBe(1);
    expect(foreign.err).not.toContain('geheim-beispiel');
    expect(foreign.steps).toEqual([]);
  });

  it('stops before creating anything when the runtime role cannot reach the database', async () => {
    const r = await run([...ARGS, '--invite'], {
      pingRuntime: async () => {
        throw Object.assign(new Error('auth failed for fluvo_app'), { code: '28P01' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('28P01');
    expect(r.err).not.toContain('fluvo_app');
    expect(r.steps).toEqual(['assertRuntimeEnv']);
  });

  it('refuses to invite in a test environment, where the pool would fall back to test defaults', async () => {
    for (const env of [
      { ...ENV, VITEST: 'true' },
      { ...ENV, VITEST: '1' },
      { ...ENV, NODE_ENV: 'test' },
    ]) {
      const r = await run([...ARGS, '--invite'], {}, env);
      expect(r.code).toBe(1);
      expect(r.steps).toEqual([]);
      expect(r.err).toMatch(/Testumgebung/);
    }
  });

  it('passes the fixed text of a setup error through and nothing else', async () => {
    const setup = await run(ARGS, {
      openConnection: async () => {
        throw new MaintenanceSetupError('Datenbank nicht erreichbar');
      },
    });
    expect(setup.code).toBe(1);
    expect(setup.err).toContain('Datenbank nicht erreichbar');

    const other = await run(ARGS, {
      openConnection: async () => {
        throw new Error('authentication failed for user fluvo_migrator');
      },
    });
    expect(other.code).toBe(1);
    expect(other.err).not.toContain('authentication');
    expect(other.err).not.toContain('fluvo_migrator');
  });

  it('answers a wrong call with the usage and touches nothing', async () => {
    const r = await run([...ARGS, '--force']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Aufruf:');
    expect(r.steps).toEqual([]);
  });

  it('refuses a remote host before touching anything', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'db.example.invalid' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
  });

  it('never prints the restaurant name', async () => {
    const r = await run([...ARGS, '--invite']);
    expect(r.out).not.toContain(NAME);
    expect(r.err).not.toContain(NAME);
  });
});

// Testmarke (ADR 0069, ADR 0070 Punkt 6): `--test` legt ein Test-Restaurant an; seine Bestellungen tragen die Marke.
describe('runCreateTenant with --test', () => {
  function capturingCreate(inputs: unknown[]): Partial<CreateTenantPorts> {
    return {
      createTenant: async (_client, tenantId, input) => {
        inputs.push(input);
        return { ok: true, tenantId, menuId: MENU_ID };
      },
    };
  }

  it('hands the test mark to createTenant and says plainly that a test restaurant was created', async () => {
    const inputs: unknown[] = [];
    const r = await run([...ARGS, '--test'], capturingCreate(inputs));
    expect(r.code).toBe(0);
    expect(inputs).toEqual([expect.objectContaining({ is_test: true })]);
    const lines = r.out.split('\n');
    expect(lines[0]).toContain(TENANT_ID);
    expect(lines.some((l) => l.includes('TEST-Restaurant'))).toBe(true);
    expect(r.out).not.toContain(NAME);
    expect(r.err).toBe('');
  });

  it('creates a real restaurant without --test and says nothing about a test', async () => {
    const inputs: unknown[] = [];
    const r = await run(ARGS, capturingCreate(inputs));
    expect(r.code).toBe(0);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).not.toHaveProperty('is_test');
    expect(r.out).not.toMatch(/test/i);
  });

  it('combines with --invite: id, test notice, then the link for the same tenant', async () => {
    const inputs: unknown[] = [];
    const r = await run([...ARGS, '--test', '--invite'], capturingCreate(inputs));
    expect(r.code).toBe(0);
    expect(inputs).toEqual([expect.objectContaining({ is_test: true })]);
    expect(r.invitations).toEqual([{ tenantId: TENANT_ID, purpose: 'owner_setup' }]);
    const lines = r.out.split('\n');
    const idLine = lines.findIndex((l) => l.includes(TENANT_ID));
    const testLine = lines.findIndex((l) => l.includes('TEST-Restaurant'));
    const linkLine = lines.findIndex((l) => l.includes(`/einladung#t=${LINK_TOKEN}`));
    expect(idLine).toBe(0);
    expect(testLine).toBeGreaterThan(idLine);
    expect(linkLine).toBeGreaterThan(testLine);
  });

  it('claims no test restaurant when nothing was created', async () => {
    const r = await run([...ARGS, '--test'], {
      createTenant: async () => {
        throw new FakeServerRejection('duplicate');
      },
    });
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
  });

  it('answers a value on --test with the usage, which names --test, and touches nothing', async () => {
    const r = await run([...ARGS, '--test=ja']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--test');
    expect(r.steps).toEqual([]);
  });
});

// Im Betreiber-Container der Server-Aufstellung arbeitet das Skript gegen den Rechner `db`.
describe('runCreateTenant inside the server container', () => {
  it('runs against the host db when the server-container context is set', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-container' });
    expect(r.code).toBe(0);
    expect(r.steps).not.toEqual([]);
  });

  it('refuses an unknown context before touching anything and names only the variable', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'localhost', FLOVU_OPS_CONTEXT: 'server-erfunden' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
    expect(r.err).toContain('FLOVU_OPS_CONTEXT');
    expect(r.err).not.toContain('server-erfunden');
  });
});

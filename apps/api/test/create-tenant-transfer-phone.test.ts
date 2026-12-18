import { describe, expect, it } from 'vitest';
import { CREATE_TENANT_USAGE, parseCreateTenantArgs } from '../ops/create-tenant-args.js';
import { runCreateTenant, type CreateTenantPorts } from '../ops/run-create-tenant.js';

// `pnpm tenant:create` verlangt die zweite Nummer zum Durchstellen (Nachtrag ADR 0013). Sie kommt nicht als Schalter,
// denn eine Befehlszeile steht im Shell-Verlauf, in der Ausgabe von pnpm und in der Prozessliste, sondern als eine
// Zeile von stdin. Ohne Nummer bricht der Aufruf ab, bevor er die Datenbank beruehrt. Die Nummer kann ein privates Handy
// sein; sie steht nie in einer Ausgabe, auch nicht bei einer ungueltigen Angabe oder einem Fehler der Datenbank, dessen
// Text sie nennt. Erfundene Namen, IDs und Rufnummern aus dem Bereich +49 30 23125 xxx.

const LOCAL = { PGHOST: 'localhost' };
const NUMBER = '+49 30 23125 701';
const NUMBER_E164 = '+493023125701';
const NUMBER_DIGITS = '3023125701';
const BASE = [
  '--name',
  'Testlokal Durchstellen (erfunden)',
  '--timezone',
  'Europe/Berlin',
  '--cutoff',
  '04:00',
];
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000007a1';
const MENU_ID = '7e57e57e-0000-4000-8000-0000000007a2';

describe('parseCreateTenantArgs without a switch for the number', () => {
  it('refuses --transfer-phone as an unknown switch, also in the equals form', () => {
    expect(parseCreateTenantArgs([...BASE, '--transfer-phone', NUMBER], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
    expect(parseCreateTenantArgs([...BASE, `--transfer-phone=${NUMBER}`], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('names stdin as the way for the number in the usage, and no switch', () => {
    expect(CREATE_TENANT_USAGE).not.toContain('--transfer-phone');
    expect(CREATE_TENANT_USAGE).toContain('stdin');
  });
});

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
  readonly inputs: readonly unknown[];
}

async function run(
  argv: readonly string[],
  line: string | undefined,
  overrides: Partial<CreateTenantPorts> = {},
): Promise<Run> {
  const steps: string[] = [];
  const inputs: unknown[] = [];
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
    createTenant: async (_client, tenantId, input) => {
      steps.push('createTenant');
      inputs.push(input);
      return { ok: true, tenantId, menuId: MENU_ID };
    },
    createInvitation: async () => {
      throw new Error('no invitation in these tests');
    },
    isDatabaseRejection: (error) => typeof error === 'object' && error !== null && 'code' in error,
    readTransferPhone: async () => {
      steps.push('readTransferPhone');
      return line;
    },
    ...overrides,
  };
  const deps = {
    now: () => new Date('2026-12-17T09:00:00.000Z'),
    newId: () => TENANT_ID,
    randomBytes: (size: number) => Buffer.alloc(size),
  };
  const code = await runCreateTenant(argv, LOCAL, ports, deps, {
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps, inputs };
}

function expectNoNumber(r: Run): void {
  const printed = `${r.out}\n${r.err}`;
  for (const forbidden of [NUMBER, NUMBER_DIGITS, '23125 701', '23125']) {
    expect(printed).not.toContain(forbidden);
  }
}

describe('runCreateTenant with the transfer phone from stdin', () => {
  it.each([
    ['no line at all', undefined],
    ['an empty line', ''],
    ['blanks only', '   '],
  ])('touches nothing with %s and exits with code 2', async (_label, line) => {
    const r = await run(BASE, line);
    expect(r.code).toBe(2);
    expect(r.steps).toEqual(['readTransferPhone']);
    expect(r.err).toContain('Durchstellnummer');
  });

  it('reads the number only after the switches are fine', async () => {
    const r = await run([...BASE, '--cutoff', '05:00'], NUMBER);
    expect(r.code).toBe(2);
    expect(r.steps).toEqual([]);
  });

  it('hands the number as E.164 to createTenant and never prints it', async () => {
    const r = await run(BASE, NUMBER);
    expect(r.code).toBe(0);
    expect(r.inputs).toEqual([expect.objectContaining({ transfer_phone: NUMBER_E164 })]);
    expect(r.out).toContain(TENANT_ID);
    expectNoNumber(r);
  });

  it.each([
    ['nonsense', 'Ruf mich an'],
    ['a letter among digits', '+49 30 23125 7x1'],
    ['too short', '+49 30'],
    ['a premium rate number', '0900 23125 701'],
    ['a number abroad', '+44 20 23125 701'],
  ])('touches no database for %s and names only the field', async (_label, line) => {
    const r = await run(BASE, line);
    expect(r.code).toBe(2);
    expect(r.steps).toEqual(['readTransferPhone']);
    expect(r.err).toContain('Durchstellnummer');
    expect(r.err).not.toContain(line);
    expectNoNumber(r);
  });

  it('touches no database when stdin cannot be read, for example a line without end', async () => {
    const r = await run(BASE, undefined, {
      readTransferPhone: async () => {
        throw new Error(`Zeile zu lang: ${NUMBER}`);
      },
    });
    expect(r.code).toBe(2);
    expect(r.steps).toEqual([]);
    expect(r.err).toContain('Durchstellnummer');
    expectNoNumber(r);
  });

  it('names every excluded block in the message about a number not allowed', async () => {
    const r = await run(BASE, '0900 23125 701');
    for (const block of ['0700', '0800', '0900', '0180', '0137', '0118', '031', '032']) {
      expect(r.err).toContain(block);
    }
  });

  it('keeps the number out of the output when the database refuses with a text that names it', async () => {
    // pg nennt bei einer Pruefverletzung die Werte der Zeile im Text.
    const refusal = Object.assign(new Error(`Failing row contains (${NUMBER})`), {
      code: '23514',
      detail: `Failing row contains (${NUMBER}).`,
    });
    const r = await run(BASE, NUMBER, {
      createTenant: async () => {
        throw refusal;
      },
    });
    expect(r.code).toBe(1);
    expectNoNumber(r);
  });

  it('keeps the number out of the output when the outcome is unclear', async () => {
    const r = await run(BASE, NUMBER, {
      createTenant: async () => {
        throw new Error(`connection lost while writing ${NUMBER}`);
      },
    });
    expect(r.code).toBe(1);
    expectNoNumber(r);
  });
});

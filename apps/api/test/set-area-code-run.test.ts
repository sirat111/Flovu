import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';
import { runSetAreaCode, type SetAreaCodePorts } from '../ops/run-set-area-code.js';
import { searchableFor } from './helpers/control-values.js';

// Ablauf von `pnpm tenant:area-code` ohne Datenbank (Muster ADR 0026): Umgebung, Verbindung und Setzen der Vorwahl
// werden am Rand ersetzt. Ausgegeben werden nur Anzahlen, nie eine Rufnummer; ueber Fehler nur Klasse und SQLSTATE.
// Erfundene IDs.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000002a1';
const ENV = { PGHOST: 'localhost' };

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
}

async function run(
  argv: readonly string[],
  overrides: Partial<SetAreaCodePorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: SetAreaCodePorts = {
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    setAreaCode: async (tenantId, areaCode) => {
      steps.push(`set:${tenantId}:${areaCode ?? 'none'}`);
      return {
        ok: true,
        changed: true,
        customers_rekeyed: 3,
        orders_rekeyed: 7,
        customers_merged: 1,
      };
    },
    ...overrides,
  };
  const code = await runSetAreaCode(argv, env, ports, {
    out: (text) => {
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps };
}

describe('pnpm tenant:area-code', () => {
  it('sets the area code for exactly the named tenant and reports counts only', async () => {
    const result = await run(['--tenant', TENANT_ID, '--area-code', '30']);
    expect(result.code).toBe(0);
    expect(result.steps).toEqual(['assertRuntimeEnv', 'pingRuntime', `set:${TENANT_ID}:30`]);
    expect(result.out).toContain('Ortsvorwahl 030 gesetzt');
    expect(result.out).toContain('Kundeneinträge umgestellt: 3');
    expect(result.out).toContain('Bestellungen umgestellt: 7');
    expect(result.out).toContain('Zusammengeführt (älterer Eintrag gelöscht): 1');
  });

  it('takes the area code back with "none"', async () => {
    const result = await run(['--tenant', TENANT_ID, '--area-code', 'none']);
    expect(result.code).toBe(0);
    expect(result.steps).toContain(`set:${TENANT_ID}:none`);
    expect(result.out).toContain('Ortsvorwahl zurückgenommen');
  });

  it('says so when nothing changed', async () => {
    const result = await run(['--tenant', TENANT_ID, '--area-code', '30'], {
      setAreaCode: async () => ({
        ok: true,
        changed: false,
        customers_rekeyed: 0,
        orders_rekeyed: 0,
        customers_merged: 0,
      }),
    });
    expect(result.code).toBe(0);
    expect(result.out).toContain('Unverändert');
  });

  it('names an invalid area code without touching the database', async () => {
    for (const invalid of ['030', '151', '123456', 'x']) {
      const result = await run(['--tenant', TENANT_ID, '--area-code', invalid]);
      expect(result.code, invalid).toBe(2);
      expect(result.steps, invalid).toEqual([]);
      expect(result.err, invalid).toContain('--area-code');
    }
  });

  it('answers a wrong call with the usage and touches nothing', async () => {
    for (const argv of [
      [],
      ['--tenant', TENANT_ID],
      ['--area-code', '30'],
      ['--tenant', TENANT_ID, '--area-code', '30', '--area-code', '40'],
      ['--tenant', TENANT_ID, '--area-code', '30', 'extra'],
    ]) {
      const result = await run(argv);
      expect(result.code, argv.join(' ')).toBe(2);
      expect(result.steps, argv.join(' ')).toEqual([]);
      expect(result.err, argv.join(' ')).toContain('pnpm tenant:area-code');
    }
  });

  it('refuses a remote host and a test environment before touching anything', async () => {
    const remote = await run(
      ['--tenant', TENANT_ID, '--area-code', '30'],
      {},
      {
        PGHOST: 'db.example.invalid',
      },
    );
    expect(remote.code).toBe(1);
    expect(remote.steps).toEqual([]);
    const test = await run(
      ['--tenant', TENANT_ID, '--area-code', '30'],
      {},
      {
        ...ENV,
        VITEST: 'true',
      },
    );
    expect(test.code).toBe(1);
    expect(test.steps).toEqual([]);
  });

  it('stops before the database when the runtime environment is invalid', async () => {
    const result = await run(['--tenant', TENANT_ID, '--area-code', '30'], {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung fehlt (erfunden)');
      },
    });
    expect(result.code).toBe(1);
    expect(result.err).toContain('Laufzeit-Umgebung fehlt (erfunden)');
  });

  it('fails when there is no restaurant under the tenant id or the core refuses', async () => {
    const missing = await run(['--tenant', TENANT_ID, '--area-code', '30'], {
      setAreaCode: async () => ({ ok: false, error: 'tenant_not_found' }),
    });
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('kein Restaurant');
    const refused = await run(['--tenant', TENANT_ID, '--area-code', '30'], {
      setAreaCode: async () => ({ ok: false, error: 'invalid_input' }),
    });
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('invalid_input');
  });

  it('explains a refusal because the phone would equal the transfer phone', async () => {
    const r = await run(['--tenant', TENANT_ID, '--area-code', '30'], {
      setAreaCode: async () => ({ ok: false, error: 'same_as_main_phone' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('Unter dieser Vorwahl wäre das Telefon gleich der Durchstellnummer.');
    expect(r.err).toContain('Nichts umgestellt');
  });

  it('reports a database failure with class and SQLSTATE only', async () => {
    const failure = Object.assign(new Error('duplicate key value violates "+49 30 23125 042"'), {
      code: '23505',
    });
    const result = await run(['--tenant', TENANT_ID, '--area-code', '30'], {
      setAreaCode: async () => {
        throw failure;
      },
    });
    expect(result.code).toBe(1);
    expect(result.err).toContain('23505');
    expect(searchableFor(result.err, '23125')).not.toContain('23125');
    expect(result.err).toContain('nichts umgestellt');
  });
});

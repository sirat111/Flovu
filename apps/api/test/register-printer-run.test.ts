import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';
import { runRegisterPrinter, type RegisterPrinterPorts } from '../ops/run-register-printer.js';

// Ablauf von `pnpm printer:register` ohne Datenbank (Muster ADR 0026): Umgebung, Verbindung und Anmelden des
// Druckers werden am Rand ersetzt. Der Schluessel ist ein Geheimnis (ADR 0058): Er steht genau einmal auf stdout und
// nie in einer Fehlermeldung. Ueber Fehler gehen nur Klasse und SQLSTATE hinaus. Erfundene IDs, Schluessel und
// Personendaten.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const DEVICE_ID = '7e57e57e-0000-4000-8000-0000000000d1';
const FAKE_KEY = 'unecht-nur-fuer-tests-0123456789abcdef';
const LABEL = 'Drucker Tresen (erfunden)';
const ARGS = ['--tenant', TENANT_ID, '--label', LABEL];
const ENV = { PGHOST: 'localhost' };

const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const FAKE_PHONE = '+49 30 23125 042';

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
}

async function run(
  argv: readonly string[],
  overrides: Partial<RegisterPrinterPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: RegisterPrinterPorts = {
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    register: async (tenantId, label) => {
      steps.push(`register:${tenantId}:${label ?? '-'}`);
      return { ok: true, device_id: DEVICE_ID, token: FAKE_KEY };
    },
    ...overrides,
  };
  const code = await runRegisterPrinter(argv, env, ports, {
    out: (text) => {
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps };
}

const occurrences = (text: string, part: string): number => text.split(part).length - 1;

describe('runRegisterPrinter', () => {
  it('checks the runtime role, registers a printer for exactly the named tenant and prints device id and key', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['assertRuntimeEnv', 'pingRuntime', `register:${TENANT_ID}:${LABEL}`]);
    expect(r.out).toMatch(new RegExp(`^Geräte-ID\\s+${DEVICE_ID}$`, 'm'));
    expect(r.out).toMatch(new RegExp(`^Schlüssel\\s+${FAKE_KEY}$`, 'm'));
    expect(r.out).toContain(TENANT_ID);
    expect(r.err).toBe('');
  });

  it('passes no label when none is given', async () => {
    const r = await run(['--tenant', TENANT_ID]);
    expect(r.code).toBe(0);
    expect(r.steps).toContain(`register:${TENANT_ID}:-`);
  });

  it('prints the key exactly once and says it will not be shown again', async () => {
    const r = await run(ARGS);
    expect(occurrences(r.out, FAKE_KEY)).toBe(1);
    expect(r.out).toMatch(/nur dieses eine Mal/);
  });

  it('tells what to enter in the printer web interface: server path, user and password', async () => {
    const r = await run(ARGS);
    expect(r.out).toContain('/api/cloudprnt');
    expect(r.out).toMatch(/Benutzer/);
    expect(r.out).toMatch(/Passwort/);
  });

  it('never echoes the label, which is free text', async () => {
    const r = await run(['--tenant', TENANT_ID, '--label', FAKE_NAME]);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain(FAKE_NAME);
    expect(r.err).not.toContain(FAKE_NAME);
  });

  it('fails without a key when there is no restaurant under the tenant id', async () => {
    const r = await run(ARGS, {
      register: async () => ({ ok: false, error: 'tenant_not_found' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/kein Restaurant/);
    expect(r.err).toMatch(/[Nn]ichts angelegt/);
    expect(r.out).toBe('');
  });

  it('fails without a key when the core refuses', async () => {
    for (const error of ['forbidden', 'invalid_input'] as const) {
      const r = await run(ARGS, { register: async () => ({ ok: false, error }) });
      expect(r.code).toBe(1);
      expect(r.err).toContain(error);
      expect(r.err).toMatch(/[Nn]ichts angelegt/);
      expect(r.out).toBe('');
    }
  });

  it('refuses to run in a test environment and touches nothing, whatever else is set', async () => {
    for (const env of [
      { ...ENV, VITEST: 'true' },
      { ...ENV, VITEST: '1' },
      { ...ENV, NODE_ENV: 'test' },
    ]) {
      const r = await run(ARGS, {}, env);
      expect(r.code).toBe(1);
      expect(r.steps).toEqual([]);
      expect(r.err).toMatch(/Testumgebung/);
    }
  });

  it('refuses a remote host before touching anything', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'db.example.invalid' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
    expect(r.err).toMatch(/auf diesem Rechner/);
  });

  it('answers a wrong call with the usage and touches nothing', async () => {
    const r = await run([...ARGS, '--all']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Aufruf:');
    expect(r.steps).toEqual([]);
  });

  it('names an invalid switch without its value', async () => {
    const r = await run(['--tenant', FAKE_NAME]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--tenant');
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.steps).toEqual([]);
  });

  it('stops before the database when the runtime environment is invalid', async () => {
    const own = await run(ARGS, {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLUVO_APP_PASSWORD)');
      },
    });
    expect(own.code).toBe(1);
    expect(own.err).toContain('FLUVO_APP_PASSWORD');
    expect(own.steps).toEqual([]);

    const foreign = await run(ARGS, {
      assertRuntimeEnv: () => {
        throw new Error('geheim-beispiel steht im Text');
      },
    });
    expect(foreign.code).toBe(1);
    expect(foreign.err).not.toContain('geheim-beispiel');
    expect(foreign.steps).toEqual([]);
  });

  it('stops before registering when the runtime role cannot reach the database', async () => {
    const r = await run(ARGS, {
      pingRuntime: async () => {
        throw Object.assign(new Error('auth failed for fluvo_app'), { code: '28P01' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/erreicht die Datenbank nicht/);
    expect(r.err).toContain('28P01');
    expect(r.err).not.toContain('fluvo_app');
    expect(r.steps).toEqual(['assertRuntimeEnv']);
    expect(r.out).toBe('');
  });

  it('reports a database failure with class and SQLSTATE only and prints no key', async () => {
    const r = await run(ARGS, {
      register: async () => {
        throw Object.assign(new Error(`could not insert row of ${FAKE_NAME}, ${FAKE_PHONE}`), {
          code: '40001',
        });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('40001');
    expect(r.err).toMatch(/kein Schlüssel/);
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.err).not.toContain(FAKE_PHONE);
    expect(r.err).not.toContain('insert');
    expect(r.out).toBe('');
  });

  it('a thrown text never reaches the output', async () => {
    const r = await run(ARGS, {
      register: async () => {
        // Absichtlich kein Error-Objekt.
        throw `${FAKE_NAME} ${FAKE_PHONE}`;
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.err).not.toContain(FAKE_PHONE);
  });
});

// Im Betreiber-Container der Server-Aufstellung arbeitet das Skript gegen den Rechner `db`.
describe('runRegisterPrinter inside the server container', () => {
  it('runs against the host db when the server-container context is set', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'db', FLUVO_OPS_CONTEXT: 'server-container' });
    expect(r.code).toBe(0);
    expect(r.steps).not.toEqual([]);
  });

  it('refuses an unknown context before touching anything and names only the variable', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'localhost', FLUVO_OPS_CONTEXT: 'server-erfunden' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
    expect(r.err).toContain('FLUVO_OPS_CONTEXT');
    expect(r.err).not.toContain('server-erfunden');
  });
});

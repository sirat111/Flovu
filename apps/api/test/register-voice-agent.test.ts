import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';
import {
  parseRegisterVoiceAgentArgs,
  REGISTER_VOICE_AGENT_USAGE,
} from '../ops/register-voice-agent-args.js';
import {
  runRegisterVoiceAgent,
  type RegisterVoiceAgentPorts,
} from '../ops/run-register-voice-agent.js';

// `pnpm voice:register-agent` ohne Datenbank (Muster `printer:register`): Argumente rein geprueft, Umgebung,
// Verbindung und Eintragen am Rand ersetzt. Ein Tippfehler traegt nie einen Agenten beim falschen Restaurant ein.
// Ueber Fehler gehen nur Klasse und SQLSTATE hinaus. Erfundene IDs.

const LOCAL = { PGHOST: 'localhost' };
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000b1';
const AGENT_ID = 'agent_unecht_0123456789abcdef';
const VOICE_AGENT_ID = '7e57e57e-0000-4000-8000-0000000000b2';
const ARGS = ['--tenant', TENANT_ID, '--agent', AGENT_ID];
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';

describe('parseRegisterVoiceAgentArgs', () => {
  it('reads tenant and agent, in any order and in the equals form', () => {
    expect(parseRegisterVoiceAgentArgs(ARGS, LOCAL)).toEqual({
      ok: true,
      tenantId: TENANT_ID,
      agentId: AGENT_ID,
    });
    expect(
      parseRegisterVoiceAgentArgs([`--agent=${AGENT_ID}`, `--tenant=${TENANT_ID}`], LOCAL),
    ).toEqual({ ok: true, tenantId: TENANT_ID, agentId: AGENT_ID });
  });

  it('rejects a missing switch, an unknown switch, a repeated switch and a stray argument', () => {
    for (const argv of [
      [],
      ['--tenant', TENANT_ID],
      ['--agent', AGENT_ID],
      [...ARGS, '--label', 'x'],
      [...ARGS, '--agent', 'agent_zwei'],
      [...ARGS, 'extra'],
      ['--tenant', TENANT_ID, '--agent'],
    ]) {
      expect(parseRegisterVoiceAgentArgs(argv, LOCAL), argv.join(' ')).toEqual({
        ok: false,
        error: 'usage',
      });
    }
  });

  it('names the invalid switches without their values', () => {
    expect(
      parseRegisterVoiceAgentArgs(['--tenant', FAKE_NAME, '--agent', FAKE_NAME], LOCAL),
    ).toEqual({ ok: false, error: 'invalid_input', fields: ['tenant', 'agent'] });
    for (const agent of ['', 'agent mit leerzeichen', 'agent%', 'a'.repeat(129)]) {
      expect(parseRegisterVoiceAgentArgs(['--tenant', TENANT_ID, '--agent', agent], LOCAL)).toEqual(
        { ok: false, error: 'invalid_input', fields: ['agent'] },
      );
    }
  });

  it('refuses a database host that is not local', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      expect(parseRegisterVoiceAgentArgs(ARGS, { PGHOST: host })).toEqual({
        ok: false,
        error: 'remote_host',
      });
    }
  });

  it('the usage names both switches', () => {
    expect(REGISTER_VOICE_AGENT_USAGE).toContain('pnpm voice:register-agent');
    expect(REGISTER_VOICE_AGENT_USAGE).toContain('--tenant');
    expect(REGISTER_VOICE_AGENT_USAGE).toContain('--agent');
  });
});

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
}

async function run(
  argv: readonly string[],
  overrides: Partial<RegisterVoiceAgentPorts> = {},
  env: Readonly<Record<string, string | undefined>> = LOCAL,
): Promise<Run> {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: RegisterVoiceAgentPorts = {
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    register: async (tenantId, agentId) => {
      steps.push(`register:${tenantId}:${agentId}`);
      return { ok: true, voice_agent_id: VOICE_AGENT_ID };
    },
    ...overrides,
  };
  const code = await runRegisterVoiceAgent(argv, env, ports, {
    out: (text) => {
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps };
}

describe('runRegisterVoiceAgent', () => {
  it('checks the runtime role, registers the agent for exactly the named tenant and says so', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'assertRuntimeEnv',
      'pingRuntime',
      `register:${TENANT_ID}:${AGENT_ID}`,
    ]);
    expect(r.out).toContain(TENANT_ID);
    expect(r.out).toContain(AGENT_ID);
    expect(r.err).toBe('');
  });

  it('fails when there is no restaurant under the tenant id', async () => {
    const r = await run(ARGS, { register: async () => ({ ok: false, error: 'tenant_not_found' }) });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/kein Restaurant/);
    expect(r.err).toMatch(/[Nn]ichts eingetragen/);
    expect(r.out).toBe('');
  });

  it('fails when the agent id is taken, without saying by whom', async () => {
    const r = await run(ARGS, { register: async () => ({ ok: false, error: 'agent_taken' }) });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/schon vergeben/);
    expect(r.err).toMatch(/[Nn]ichts eingetragen/);
    expect(r.out).toBe('');
  });

  it('refuses a test environment and a remote host before touching anything', async () => {
    for (const env of [
      { ...LOCAL, VITEST: 'true' },
      { ...LOCAL, NODE_ENV: 'test' },
    ]) {
      const r = await run(ARGS, {}, env);
      expect(r.code).toBe(1);
      expect(r.steps).toEqual([]);
      expect(r.err).toMatch(/Testumgebung/);
    }
    const remote = await run(ARGS, {}, { PGHOST: 'db.example.invalid' });
    expect(remote.code).toBe(1);
    expect(remote.steps).toEqual([]);
  });

  it('answers a wrong call with the usage, naming invalid switches without their values', async () => {
    const wrong = await run([...ARGS, '--all']);
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain('Aufruf:');
    expect(wrong.steps).toEqual([]);
    const invalid = await run(['--tenant', FAKE_NAME, '--agent', AGENT_ID]);
    expect(invalid.code).toBe(2);
    expect(invalid.err).toContain('--tenant');
    expect(invalid.err).not.toContain(FAKE_NAME);
    expect(invalid.steps).toEqual([]);
  });

  it('stops before the database when the runtime environment is invalid', async () => {
    const r = await run(ARGS, {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLOVU_APP_PASSWORD)');
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('FLOVU_APP_PASSWORD');
    expect(r.steps).toEqual([]);
  });

  it('reports a database failure with class and SQLSTATE only', async () => {
    const r = await run(ARGS, {
      register: async () => {
        throw Object.assign(new Error(`could not insert row of ${FAKE_NAME}`), { code: '40001' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('40001');
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.out).toBe('');
  });
});

import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';
import { parseRevokeVoiceAgentArgs } from '../ops/revoke-voice-agent-args.js';
import { runRevokeVoiceAgent, type RevokeVoiceAgentPorts } from '../ops/run-revoke-voice-agent.js';

// `pnpm voice:revoke-agent` ohne Datenbank (Muster `voice:register-agent`): Argumente rein geprueft, Umgebung,
// Verbindung und Widerruf am Rand ersetzt. Ein Tippfehler widerruft nie einen Agenten beim falschen Restaurant.
// Ueber Fehler gehen nur Klasse und SQLSTATE hinaus, ueber ungueltige Angaben nur der Name des Schalters. Erfundene IDs.

const LOCAL = { PGHOST: 'localhost' };
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000c1';
const AGENT_ID = 'agent_unecht_widerruf_0123456789';
const ARGS = ['--tenant', TENANT_ID, '--agent', AGENT_ID];
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';

describe('parseRevokeVoiceAgentArgs', () => {
  it('reads tenant and agent, in any order and in the equals form', () => {
    expect(parseRevokeVoiceAgentArgs(ARGS, LOCAL)).toEqual({
      ok: true,
      tenantId: TENANT_ID,
      agentId: AGENT_ID,
    });
    expect(
      parseRevokeVoiceAgentArgs([`--agent=${AGENT_ID}`, `--tenant=${TENANT_ID}`], LOCAL),
    ).toEqual({ ok: true, tenantId: TENANT_ID, agentId: AGENT_ID });
  });

  it('rejects a missing switch, an unknown switch, a repeated switch and a stray argument', () => {
    for (const argv of [
      [],
      ['--tenant', TENANT_ID],
      ['--agent', AGENT_ID],
      [...ARGS, '--all'],
      [...ARGS, '--agent', 'agent_zwei'],
      [...ARGS, '--tenant', TENANT_ID],
      [...ARGS, 'extra'],
      ['--tenant', TENANT_ID, '--agent'],
    ]) {
      expect(parseRevokeVoiceAgentArgs(argv, LOCAL), argv.join(' ')).toEqual({
        ok: false,
        error: 'usage',
      });
    }
  });

  it('names the invalid switches without their values', () => {
    expect(parseRevokeVoiceAgentArgs(['--tenant', FAKE_NAME, '--agent', FAKE_NAME], LOCAL)).toEqual(
      { ok: false, error: 'invalid_input', fields: ['tenant', 'agent'] },
    );
    for (const agent of ['', 'agent mit leerzeichen', 'agent%', 'a'.repeat(129)]) {
      expect(parseRevokeVoiceAgentArgs(['--tenant', TENANT_ID, '--agent', agent], LOCAL)).toEqual({
        ok: false,
        error: 'invalid_input',
        fields: ['agent'],
      });
    }
  });

  it('refuses a database host that is not local', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      expect(parseRevokeVoiceAgentArgs(ARGS, { PGHOST: host })).toEqual({
        ok: false,
        error: 'remote_host',
      });
    }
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
  overrides: Partial<RevokeVoiceAgentPorts> = {},
  env: Readonly<Record<string, string | undefined>> = LOCAL,
): Promise<Run> {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: RevokeVoiceAgentPorts = {
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    revoke: async (tenantId, agentId) => {
      steps.push(`revoke:${tenantId}:${agentId}`);
      return { ok: true, status: 'revoked' };
    },
    ...overrides,
  };
  const code = await runRevokeVoiceAgent(argv, env, ports, {
    out: (text) => {
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps };
}

describe('runRevokeVoiceAgent', () => {
  it('checks the runtime role, revokes the agent for exactly the named tenant and says so', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['assertRuntimeEnv', 'pingRuntime', `revoke:${TENANT_ID}:${AGENT_ID}`]);
    expect(r.out).toMatch(/widerrufen/);
    expect(r.err).toBe('');
  });

  it('a second run succeeds as well and says that nothing changed', async () => {
    const r = await run(ARGS, { revoke: async () => ({ ok: true, status: 'already_revoked' }) });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/schon widerrufen/);
    expect(r.out).toMatch(/[Nn]ichts geändert/);
    expect(r.err).toBe('');
  });

  it('fails when the restaurant has no such agent, without saying whether another one has it', async () => {
    const r = await run(ARGS, { revoke: async () => ({ ok: false, error: 'not_found' }) });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/[Nn]ichts widerrufen/);
    expect(r.err).not.toMatch(/anderen Restaurant/);
    expect(r.out).toBe('');
  });

  it('fails when there is no restaurant under the tenant id', async () => {
    const r = await run(ARGS, { revoke: async () => ({ ok: false, error: 'tenant_not_found' }) });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/kein Restaurant/);
    expect(r.err).toMatch(/[Nn]ichts widerrufen/);
    expect(r.out).toBe('');
  });

  it('fails on an agent id the provider could not issue', async () => {
    const r = await run(ARGS, { revoke: async () => ({ ok: false, error: 'invalid_agent_id' }) });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/[Nn]ichts widerrufen/);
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
    expect(wrong.err).toContain('pnpm voice:revoke-agent');
    expect(wrong.err).toContain('--tenant');
    expect(wrong.err).toContain('--agent');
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

  it('stops before revoking when the runtime role cannot log in', async () => {
    const r = await run(ARGS, {
      pingRuntime: async () => {
        throw Object.assign(new Error(`password failed for ${FAKE_NAME}`), { code: '28P01' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('28P01');
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.steps).toEqual(['assertRuntimeEnv']);
  });

  it('reports a database failure with class and SQLSTATE only', async () => {
    const r = await run(ARGS, {
      revoke: async () => {
        throw Object.assign(new Error(`could not update row of ${FAKE_NAME}`), { code: '40001' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('40001');
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.out).toBe('');
  });
});

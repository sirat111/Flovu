import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import type { CreateVoiceAgentResult } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { parseSyncVoiceAgentArgs, SYNC_VOICE_AGENT_USAGE } from '../ops/sync-voice-agent-args.js';
import {
  runSyncVoiceAgent,
  type SyncVoiceAgentForTenantResult,
  type SyncVoiceAgentPorts,
} from '../ops/run-sync-voice-agent.js';
import type { VoiceAdminConfig } from '../src/voice-env.js';

// `pnpm voice:sync-agent --tenant <id> [--create]` ohne Datenbank und ohne Retell: Argumente rein geprüft, Umgebung,
// Verbindung, Anlegen und Abgleich am Rand ersetzt. Ohne Verwaltungs-Schlüssel oder Rechnernamen läuft nichts. Ausgegeben
// werden nur Codes und Kennungen: nie der Schlüssel, nie der Name des Restaurants, über Fehler nur Klasse und SQLSTATE.
// Erfundene IDs und Schlüssel.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000c1';
const VOICE_AGENT_ID = '7e57e57e-0000-4000-8000-0000000000c2';
const AGENT_ID = 'agent_unecht_0123456789abcdef';
const FLOW_ID = 'conversation_flow_unecht_0123456789abcdef';
const ORPHAN_AGENT_ID = 'agent_unecht_verwaist_0123456789';
const ADMIN_KEY = 'key_unecht_verwaltung_0123456789abcdef';
const HOST = 'fluvo-test.invalid';
const FAKE_NAME = 'Trattoria Beispiel (erfunden)';
const ENV = { PGHOST: 'localhost', FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY, FLOVU_PUBLIC_HOST: HOST };
const LOCAL = { PGHOST: 'localhost' };
const ARGS = ['--tenant', TENANT_ID];

describe('parseSyncVoiceAgentArgs', () => {
  it('reads the tenant, with or without --create, in any order and in the equals form', () => {
    expect(parseSyncVoiceAgentArgs(ARGS, LOCAL)).toEqual({
      ok: true,
      tenantId: TENANT_ID,
      create: false,
    });
    expect(parseSyncVoiceAgentArgs(['--create', `--tenant=${TENANT_ID}`], LOCAL)).toEqual({
      ok: true,
      tenantId: TENANT_ID,
      create: true,
    });
  });

  it('rejects a missing tenant, an unknown or repeated switch, a value for --create and a stray argument', () => {
    for (const argv of [
      [],
      ['--create'],
      ['--tenant'],
      [...ARGS, '--agent', AGENT_ID],
      [...ARGS, '--tenant', TENANT_ID],
      [...ARGS, '--create', '--create'],
      [...ARGS, '--create=ja'],
      [...ARGS, 'extra'],
    ]) {
      expect(parseSyncVoiceAgentArgs(argv, LOCAL), argv.join(' ')).toEqual({
        ok: false,
        error: 'usage',
      });
    }
  });

  it('names an invalid tenant without its value', () => {
    expect(parseSyncVoiceAgentArgs(['--tenant', FAKE_NAME], LOCAL)).toEqual({
      ok: false,
      error: 'invalid_input',
      fields: ['tenant'],
    });
  });

  it('refuses a database host that is not local', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      expect(parseSyncVoiceAgentArgs(ARGS, { PGHOST: host })).toEqual({
        ok: false,
        error: 'remote_host',
      });
    }
  });

  it('the usage names the command and both switches', () => {
    expect(SYNC_VOICE_AGENT_USAGE).toContain('pnpm voice:sync-agent');
    expect(SYNC_VOICE_AGENT_USAGE).toContain('--tenant');
    expect(SYNC_VOICE_AGENT_USAGE).toContain('--create');
  });
});

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
  readonly configs: readonly VoiceAdminConfig[];
}

async function run(
  argv: readonly string[],
  overrides: Partial<SyncVoiceAgentPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const steps: string[] = [];
  const configs: VoiceAdminConfig[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: SyncVoiceAgentPorts = {
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    create: async (tenantId, config) => {
      steps.push(`create:${tenantId}`);
      configs.push(config);
      return {
        ok: true,
        voice_agent_id: VOICE_AGENT_ID,
        provider_agent_id: AGENT_ID,
        status: 'synced',
      };
    },
    sync: async (tenantId, config) => {
      steps.push(`sync:${tenantId}`);
      configs.push(config);
      return { ok: true, outcome: 'written', status: 'synced', published: false };
    },
    ...overrides,
  };
  const code = await runSyncVoiceAgent(argv, env, ports, {
    out: (text) => {
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  const result = { code, out: out.join('\n'), err: err.join('\n'), steps, configs };
  // Gilt für jeden Lauf: Schlüssel und Name des Restaurants erscheinen nie.
  expect(result.out + result.err).not.toContain(ADMIN_KEY);
  expect(result.out + result.err).not.toContain(FAKE_NAME);
  return result;
}

const syncAnswer =
  (result: SyncVoiceAgentForTenantResult): SyncVoiceAgentPorts['sync'] =>
  async () =>
    result;

describe('runSyncVoiceAgent', () => {
  it('checks the runtime role, syncs exactly the named restaurant with the configured access and reports codes', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['assertRuntimeEnv', 'pingRuntime', `sync:${TENANT_ID}`]);
    expect(r.configs).toEqual([
      { apiKey: ADMIN_KEY, autoPublish: 'off', serverBaseUrl: `https://${HOST}` },
    ]);
    expect(r.out).toContain(TENANT_ID);
    expect(r.out).toContain('written');
    expect(r.out).toContain('synced');
    expect(r.err).toBe('');
  });

  it('an unchanged restaurant is a success as well', async () => {
    const r = await run(ARGS, { sync: syncAnswer({ ok: true, outcome: 'unchanged' }) });
    expect(r.code).toBe(0);
    expect(r.out).toContain('unchanged');
    expect(r.out).not.toContain('veraltet');
  });

  it('an unchanged draft whose publish is pending says the live version is outdated', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({ ok: true, outcome: 'unchanged', publish_pending: true }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('Entwurf aktuell, Live-Fassung veraltet');
    expect(r.out).toContain('pnpm voice:publish-agent');
    expect(r.out).not.toContain('Einrichtung bei Retell ist aktuell');
  });

  it('a written draft that is still pending says to call the command again', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({ ok: true, outcome: 'written', status: 'pending', published: false }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('noch nicht abgeglichen');
    expect(r.out).toContain('erneut aufrufen');
  });

  it('a create that is still pending says to call the command again', async () => {
    const r = await run([...ARGS, '--create'], {
      create: async () => ({
        ok: true,
        voice_agent_id: VOICE_AGENT_ID,
        provider_agent_id: AGENT_ID,
        status: 'pending',
      }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('noch nicht abgeglichen');
    expect(r.out).toContain('erneut aufrufen');
  });

  it('a create whose read-back failed for good names the code, the HTTP status and the state failed', async () => {
    const r = await run([...ARGS, '--create'], {
      create: async () => ({
        ok: true,
        voice_agent_id: VOICE_AGENT_ID,
        provider_agent_id: AGENT_ID,
        status: 'failed',
        read_back_error: 'unauthorized',
        read_back_http_status: 401,
      }),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain('failed');
    expect(r.err).toContain('unauthorized');
    expect(r.err).toContain('HTTP 401');
  });

  it.each<[string, CreateVoiceAgentResult, readonly string[]]>([
    [
      'not entered here',
      {
        ok: false,
        error: 'not_registered',
        orphaned: { provider_flow_id: FLOW_ID, provider_agent_id: ORPHAN_AGENT_ID },
        error_class: 'database',
        sqlstate: '23505',
      },
      [
        'nicht eingetragen',
        FLOW_ID,
        ORPHAN_AGENT_ID,
        'bei Retell von Hand löschen, dann erneut mit --create',
        'Fehlerklasse database 23505',
      ],
    ],
    [
      'perhaps entered here',
      {
        ok: false,
        error: 'not_registered',
        uncertain: true,
        orphaned: { provider_flow_id: FLOW_ID, provider_agent_id: ORPHAN_AGENT_ID },
        error_class: 'other',
      },
      [
        'unklar, ob eingetragen',
        FLOW_ID,
        ORPHAN_AGENT_ID,
        'pnpm voice:sync-agent ohne --create',
        'Fehlerklasse other',
      ],
    ],
  ])('an agent created at Retell but %s names its ids', async (_name, answer, parts) => {
    const r = await run([...ARGS, '--create'], { create: async () => answer });
    expect(r.code).toBe(1);
    expect(r.err).toContain('not_registered');
    for (const part of parts) expect(r.err).toContain(part);
    expect(r.err).not.toContain('„agent_exists“ heißt dann angelegt');
  });

  it('an orphaned agent without a flow is named alone', async () => {
    const r = await run([...ARGS, '--create'], {
      create: async () => ({
        ok: false,
        error: 'provider_error',
        code: 'unexpected_response',
        uncertain: true,
        orphaned: { provider_agent_id: ORPHAN_AGENT_ID },
      }),
    });
    expect(r.err).toContain(ORPHAN_AGENT_ID);
    expect(r.err).toContain('bei Retell von Hand löschen');
    expect(r.err).not.toContain('Ablauf');
  });

  it('a read-back before a delayed publish names its step', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({
        ok: false,
        error: 'provider_error',
        code: 'timeout',
        status: 'pending',
        step: 'read_back',
      }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('Gegenprobe');
    expect(r.err).toContain('pending');
  });

  it('with --create it creates the agent and names its id at the provider', async () => {
    const r = await run([...ARGS, '--create']);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['assertRuntimeEnv', 'pingRuntime', `create:${TENANT_ID}`]);
    expect(r.out).toContain(AGENT_ID);
    expect(r.out).toContain('synced');
  });

  it('a --create for a restaurant whose setup cannot be built says that nothing was created', async () => {
    const r = await run([...ARGS, '--create'], {
      create: async () => ({ ok: false, error: 'spec_invalid' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('spec_invalid');
    expect(r.err).toContain('Nichts angelegt');
    expect(r.out).toBe('');
  });

  it('a second --create reports agent_exists', async () => {
    const r = await run([...ARGS, '--create'], {
      create: async () => ({ ok: false, error: 'agent_exists' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('agent_exists');
    expect(r.out).toBe('');
  });

  it('a second --create without anything left at Retell says that nothing was created', async () => {
    const r = await run([...ARGS, '--create'], {
      create: async () => ({ ok: false, error: 'agent_exists' }),
    });
    expect(r.err).toContain('Nichts angelegt');
  });

  it('a --create that lost the race names what it left at Retell, to be deleted by hand', async () => {
    const r = await run([...ARGS, '--create'], {
      create: async () => ({
        ok: false,
        error: 'agent_exists',
        orphaned: { provider_flow_id: FLOW_ID, provider_agent_id: ORPHAN_AGENT_ID },
      }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('agent_exists');
    expect(r.err).not.toContain('Nichts angelegt');
    expect(r.err).toContain(FLOW_ID);
    expect(r.err).toContain(ORPHAN_AGENT_ID);
    expect(r.err).toContain('bei Retell von Hand löschen');
  });

  const CREATE_ERRORS: readonly [string, CreateVoiceAgentResult, RegExp, readonly string[]][] = [
    [
      'a setup the checklist rejects: nothing was sent',
      { ok: false, error: 'provider_error', code: 'setup_rejected' },
      /nichts an Retell gesendet/,
      [],
    ],
    [
      'a refusal by Retell',
      { ok: false, error: 'provider_error', code: 'invalid_request', http_status: 422 },
      /Retell hat das Anlegen abgelehnt/,
      ['HTTP 422'],
    ],
    [
      'an unclear answer of Retell',
      {
        ok: false,
        error: 'provider_error',
        code: 'timeout',
        uncertain: true,
        orphaned: { provider_flow_id: FLOW_ID },
      },
      /unklar/,
      [FLOW_ID, 'bei Retell von Hand löschen'],
    ],
    [
      'a refusal whose flow could not be removed',
      {
        ok: false,
        error: 'provider_error',
        code: 'invalid_request',
        orphaned: { provider_flow_id: FLOW_ID },
      },
      /Retell hat das Anlegen abgelehnt/,
      [FLOW_ID, 'bei Retell von Hand löschen'],
    ],
    [
      'an agent id taken here',
      {
        ok: false,
        error: 'agent_taken',
        orphaned: { provider_flow_id: FLOW_ID, provider_agent_id: ORPHAN_AGENT_ID },
      },
      /agent_taken/,
      [FLOW_ID, ORPHAN_AGENT_ID, 'bei Retell von Hand löschen'],
    ],
  ];

  it.each(CREATE_ERRORS)(
    '--create after %s says so honestly',
    async (_name, answer, text, parts) => {
      const r = await run([...ARGS, '--create'], { create: async () => answer });
      expect(r.code).toBe(1);
      expect(r.err).toMatch(text);
      for (const part of parts) expect(r.err).toContain(part);
      expect(r.out).toBe('');
    },
  );

  it('a create whose read-back failed warns and ends with exit code 1', async () => {
    const r = await run([...ARGS, '--create'], {
      create: async () => ({
        ok: true,
        voice_agent_id: VOICE_AGENT_ID,
        provider_agent_id: AGENT_ID,
        status: 'pending',
        read_back_error: 'timeout',
      }),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(AGENT_ID);
    expect(r.err).toContain('Gegenprobe');
    expect(r.err).toContain('timeout');
  });

  it('a written draft is only a draft: the output names the way to publish it', async () => {
    const r = await run(ARGS);
    expect(r.out).toContain('Entwurf');
    expect(r.out).toContain('pnpm voice:publish-agent');
    expect(r.out).not.toMatch(/Veröffentlicht +ja/);
  });

  it('an error at the provider names the HTTP status', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({
        ok: false,
        error: 'provider_error',
        code: 'server_error',
        http_status: 503,
        status: 'pending',
      }),
    });
    expect(r.err).toContain('server_error');
    expect(r.err).toContain('HTTP 503');
  });

  it.each<[string, SyncVoiceAgentForTenantResult]>([
    ['tenant_not_found', { ok: false, error: 'tenant_not_found' }],
    ['no_agent', { ok: false, error: 'no_agent' }],
    ['not_managed', { ok: false, error: 'not_managed' }],
    ['busy', { ok: false, error: 'busy' }],
    ['lease_lost', { ok: false, error: 'lease_lost' }],
    ['failed', { ok: false, error: 'failed' }],
    ['spec_invalid', { ok: false, error: 'spec_invalid' }],
  ])('a refusal is exit code 1 and names its code: %s', async (code, result) => {
    const r = await run(ARGS, { sync: syncAnswer(result) });
    expect(r.code).toBe(1);
    expect(r.err).toContain(code);
  });

  it('a lost lease does not guess why', async () => {
    const r = await run(ARGS, { sync: syncAnswer({ ok: false, error: 'lease_lost' }) });
    expect(r.err).toContain('abgelöst oder der Agent widerrufen');
  });

  it('an error at the provider names its code and the state, never a text of the provider', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({
        ok: false,
        error: 'provider_error',
        code: 'rate_limited',
        status: 'pending',
      }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('rate_limited');
    expect(r.err).toContain('pending');
  });

  it('without the admin key or the host name it stops before creating or syncing anything', async () => {
    for (const [env, name] of [
      [{ PGHOST: 'localhost', FLOVU_PUBLIC_HOST: HOST }, 'FLOVU_RETELL_ADMIN_API_KEY'],
      [{ PGHOST: 'localhost', FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY }, 'FLOVU_PUBLIC_HOST'],
    ] as const) {
      for (const argv of [ARGS, [...ARGS, '--create']]) {
        const r = await run(argv, {}, env);
        expect(r.code).toBe(1);
        expect(r.err).toContain(name);
        expect(r.steps.filter((step) => /^(create|sync):/.test(step))).toEqual([]);
      }
    }
  });

  it('a broken admin key stops the command, naming only the variable', async () => {
    const r = await run(ARGS, {}, { ...ENV, FLOVU_RETELL_ADMIN_API_KEY: 'k3y-unecht' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('FLOVU_RETELL_ADMIN_API_KEY');
    expect(r.err).not.toContain('k3y-unecht');
    expect(r.steps.filter((step) => /^(create|sync):/.test(step))).toEqual([]);
  });

  it('refuses a test environment and a remote host before touching anything', async () => {
    for (const env of [
      { ...ENV, VITEST: 'true' },
      { ...ENV, NODE_ENV: 'test' },
    ]) {
      const r = await run(ARGS, {}, env);
      expect(r.code).toBe(1);
      expect(r.steps).toEqual([]);
      expect(r.err).toMatch(/Testumgebung/);
    }
    const remote = await run(ARGS, {}, { ...ENV, PGHOST: 'db.example.invalid' });
    expect(remote.code).toBe(1);
    expect(remote.steps).toEqual([]);
  });

  it('answers a wrong call with the usage, naming an invalid switch without its value', async () => {
    const wrong = await run([...ARGS, '--all']);
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain('Aufruf:');
    expect(wrong.steps).toEqual([]);
    const invalid = await run(['--tenant', FAKE_NAME]);
    expect(invalid.code).toBe(2);
    expect(invalid.err).toContain('--tenant');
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

  it('reports an unexpected failure with class and SQLSTATE only', async () => {
    const r = await run(ARGS, {
      sync: async () => {
        throw Object.assign(new Error(`could not sync ${FAKE_NAME} with ${ADMIN_KEY}`), {
          code: '40001',
        });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('40001');
    expect(r.out).toBe('');
  });
});

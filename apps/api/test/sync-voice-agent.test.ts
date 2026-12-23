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

  it('says when the menu is too large for the instructions, after every kind of run, and never otherwise', async () => {
    const LEFT_OUT = 'Die Karte ist zu groß für die Anweisungen der KI';
    const left = { menu_names_left_out: true } as const;
    for (const result of [
      { ok: true, outcome: 'unchanged' },
      { ok: true, outcome: 'published', published_version: 3 },
      { ok: true, outcome: 'written', status: 'synced', published: false },
    ] as const) {
      const large = await run(ARGS, { sync: syncAnswer({ ...result, ...left }) });
      expect(large.code, result.outcome).toBe(0);
      expect(large.out, result.outcome).toContain(LEFT_OUT);
      expect((await run(ARGS, { sync: syncAnswer(result) })).out).not.toContain(LEFT_OUT);
    }

    const created = {
      ok: true,
      voice_agent_id: VOICE_AGENT_ID,
      provider_agent_id: AGENT_ID,
      status: 'synced',
    } as const;
    const { ok: _ok, ...fallback } = created;
    for (const result of [created, { ...created, fallback }]) {
      const argv = [...ARGS, '--create'];
      const large = await run(argv, { create: async () => ({ ...result, ...left }) });
      expect(large.code).toBe(0);
      expect(large.out).toContain(LEFT_OUT);
      expect((await run(argv, { create: async () => result })).out).not.toContain(LEFT_OUT);
    }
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

// Laufen beide Agenten, sagt die Ausgabe, welcher gemeint ist: Ein Fehler trägt `role`, scheitern beide, hängt der des
// Notfall-Agenten als `fallback` daran. Ergebnisse ohne beides geben die Texte von oben aus.
describe('runSyncVoiceAgent with a fallback agent', () => {
  const FALLBACK_VOICE_AGENT_ID = '7e57e57e-0000-4000-8000-0000000000c3';
  const FALLBACK_AGENT_ID = 'agent_unecht_notfall_0123456789ab';

  const linesOf = (text: string, prefix: string): readonly string[] =>
    text.split('\n').filter((line) => line.startsWith(prefix));
  const createAnswer =
    (result: CreateVoiceAgentResult): SyncVoiceAgentPorts['create'] =>
    async () =>
      result;

  it('a missing fallback agent is named as such: create it with --create, the order agent is synced', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({ ok: false, error: 'no_agent', role: 'fallback' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Notfall-Agent: /);
    expect(r.err).toContain('no_agent');
    expect(r.err).toContain('--create');
    expect(r.err).not.toContain('keinen aktiven Bestell-Agenten');
    expect(`${r.out}\n${r.err}`).toMatch(/Bestell-Agent[^\n]*abgeglichen/);
  });

  it.each([
    ['sync', ARGS],
    ['create', [...ARGS, '--create']],
  ] as const)(
    'a fallback setup that cannot be built (%s) points to the second number and the name, not to the menu',
    async (_name, argv) => {
      const failure = { ok: false, error: 'spec_invalid', role: 'fallback' } as const;
      const r = await run(argv, { sync: syncAnswer(failure), create: createAnswer(failure) });
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/^Notfall-Agent: /);
      expect(r.err).toContain('spec_invalid');
      expect(r.err).toContain('zweite Nummer');
      expect(r.err).toMatch(/Restaurantname|Name des Restaurants/);
      expect(r.err).not.toContain('Karte');
    },
  );

  it('a --create without a usable fallback setup never claims that the order agent was created', async () => {
    const r = await run([...ARGS, '--create'], {
      create: createAnswer({ ok: false, error: 'spec_invalid', role: 'fallback' }),
    });
    const text = `${r.out}\n${r.err}`;
    expect(text).toMatch(/Notfall-Agent[^\n]*nichts angelegt/i);
    expect(text).toMatch(/Bestell-Agent[^\n]*unverändert/);
    expect(text).not.toMatch(/Bestell-Agent[^\n.;]*(angelegt|schon da)/);
  });

  it('an error of the provider at the fallback agent keeps code, HTTP status and state', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({
        ok: false,
        error: 'provider_error',
        code: 'server_error',
        http_status: 503,
        status: 'pending',
        role: 'fallback',
      }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Notfall-Agent: /);
    for (const part of ['server_error', 'HTTP 503', 'pending']) expect(r.err).toContain(part);
    expect(`${r.out}\n${r.err}`).toMatch(/Bestell-Agent[^\n]*abgeglichen/);
  });

  it('an error of the order agent alone is named as that of the order agent', async () => {
    const r = await run(ARGS, { sync: syncAnswer({ ok: false, error: 'busy', role: 'order' }) });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Bestell-Agent: /);
    expect(r.err).toContain('busy');
  });

  it('when both fail, each has its own line with its own code', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({
        ok: false,
        error: 'provider_error',
        code: 'unauthorized',
        http_status: 401,
        status: 'failed',
        role: 'order',
        fallback: { ok: false, error: 'spec_invalid' },
      }),
    });
    expect(r.code).toBe(1);
    expect(linesOf(r.err, 'Bestell-Agent: ').join('\n')).toContain('unauthorized');
    const fallback = linesOf(r.err, 'Notfall-Agent: ');
    expect(fallback).toHaveLength(1);
    expect(fallback[0]).toContain('spec_invalid');
    expect(fallback[0]).toContain('zweite Nummer');
    expect(`${r.out}\n${r.err}`).not.toMatch(/Bestell-Agent[^\n]*ist abgeglichen/);
  });

  it('when only the order fails, the synced fallback agent still gets its own line', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({
        ok: false,
        error: 'provider_error',
        code: 'unauthorized',
        http_status: 401,
        status: 'failed',
        role: 'order',
        fallback: { ok: true, outcome: 'written', status: 'synced', published: false },
      }),
    });
    expect(r.code).toBe(1);
    expect(linesOf(r.err, 'Bestell-Agent: ').join('\n')).toContain('unauthorized');
    // Der abgeglichene Notfall-Agent steht trotz des Fehlers beim Bestell-Agenten in der Ausgabe.
    expect(linesOf(r.out, 'Notfall-Agent').join('\n')).toContain('written');
    expect(r.out).toContain('pnpm voice:publish-agent');
  });

  it('when both succeed, the fallback agent has its own line', async () => {
    const r = await run(ARGS, {
      sync: syncAnswer({
        ok: true,
        outcome: 'unchanged',
        fallback: { ok: true, outcome: 'written', status: 'synced', published: false },
      }),
    });
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(r.out).toContain('unchanged');
    expect(linesOf(r.out, 'Notfall-Agent').join('\n')).toContain('written');
    // Veröffentlicht wird der Notfall-Agent nur per Befehl; die Ausgabe darf ihn nicht als fertig erscheinen lassen.
    expect(r.out).toContain('pnpm voice:publish-agent');
  });

  // Ein gelungenes Anlegen beider Agenten; je Agent lässt sich ergänzen, was dabei auffiel.
  type Created = Extract<CreateVoiceAgentResult, { ok: true }>;
  const createdBoth = (
    order: Partial<Omit<Created, 'fallback'>> = {},
    fallback: Partial<NonNullable<Created['fallback']>> = {},
  ): Partial<SyncVoiceAgentPorts> => ({
    create: createAnswer({
      ok: true,
      voice_agent_id: VOICE_AGENT_ID,
      provider_agent_id: AGENT_ID,
      status: 'synced',
      ...order,
      fallback: {
        voice_agent_id: FALLBACK_VOICE_AGENT_ID,
        provider_agent_id: FALLBACK_AGENT_ID,
        status: 'synced',
        ...fallback,
      },
    }),
  });
  const CREATE_ARGS = [...ARGS, '--create'];

  it('with --create both agents are named with their ids and states; a pending one says what to do', async () => {
    const r = await run(CREATE_ARGS, createdBoth({}, { status: 'pending' }));
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(r.out).toContain(AGENT_ID);
    const fallback = linesOf(r.out, 'Notfall-Agent').join('\n');
    expect(fallback).toContain(FALLBACK_AGENT_ID);
    expect(fallback).toContain('pending');
    expect(r.out).toContain('noch nicht abgeglichen');
    expect(r.out).toContain('erneut aufrufen');
  });

  it('a --create whose read-back failed at the fallback agent warns for that agent alone, exit code 1', async () => {
    const r = await run(
      CREATE_ARGS,
      createdBoth(
        {},
        { status: 'failed', read_back_error: 'unauthorized', read_back_http_status: 401 },
      ),
    );
    expect(r.code).toBe(1);
    expect(r.out).toContain(AGENT_ID);
    expect(r.out).toContain(FALLBACK_AGENT_ID);
    const warning = linesOf(r.err, 'Notfall-Agent: ').join('\n');
    for (const part of ['Gegenprobe', 'unauthorized', 'HTTP 401']) expect(warning).toContain(part);
    expect(linesOf(r.err, 'Bestell-Agent: ')).toEqual([]);
  });

  it('a --create whose read-back failed at the order agent warns for that agent alone, exit code 1', async () => {
    const r = await run(
      CREATE_ARGS,
      createdBoth({ status: 'pending', read_back_error: 'timeout' }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toContain(FALLBACK_AGENT_ID);
    const warning = linesOf(r.err, 'Bestell-Agent: ').join('\n');
    for (const part of ['Gegenprobe', 'timeout']) expect(warning).toContain(part);
    expect(linesOf(r.err, 'Notfall-Agent: ')).toEqual([]);
  });

  it('a --create whose read-back failed at both agents warns for each with its own code', async () => {
    const r = await run(
      CREATE_ARGS,
      createdBoth(
        { status: 'pending', read_back_error: 'timeout' },
        { status: 'failed', read_back_error: 'verify_mismatch' },
      ),
    );
    expect(r.code).toBe(1);
    const order = linesOf(r.err, 'Bestell-Agent: ').join('\n');
    const fallback = linesOf(r.err, 'Notfall-Agent: ').join('\n');
    expect(order).toContain('timeout');
    expect(order).not.toContain('verify_mismatch');
    expect(fallback).toContain('verify_mismatch');
    expect(fallback).not.toContain('timeout');
  });

  // Der andere Agent war schon da und sein Abgleich ist aufgegeben: Das Anlegen ist kein glatter Erfolg.
  it.each([
    ['Bestell-Agent: ', 'Notfall-Agent: ', createdBoth({ status: 'failed' })],
    ['Notfall-Agent: ', 'Bestell-Agent: ', createdBoth({}, { status: 'failed' })],
  ])(
    'a --create that finds an agent given up warns how to bring it back, exit code 1 (%s)',
    async (prefix, other, ports) => {
      const r = await run(CREATE_ARGS, ports);
      expect(r.code).toBe(1);
      const warning = linesOf(r.err, prefix).join('\n');
      expect(warning).toContain('failed');
      expect(warning).toContain('pnpm voice:sync-agent');
      expect(linesOf(r.err, other)).toEqual([]);
    },
  );

  it('a --create that fails at the provider for the fallback agent says the order agent is there, and names the rest', async () => {
    const r = await run([...ARGS, '--create'], {
      create: createAnswer({
        ok: false,
        error: 'provider_error',
        code: 'timeout',
        uncertain: true,
        orphaned: { provider_flow_id: FLOW_ID },
        role: 'fallback',
      }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Notfall-Agent: /);
    expect(r.err).toContain('timeout');
    expect(r.err).toContain(FLOW_ID);
    expect(`${r.out}\n${r.err}`).toMatch(/Bestell-Agent[^\n]*(angelegt|da\b)/);
  });

  it('a --create that fails for the order agent names the order agent', async () => {
    const r = await run([...ARGS, '--create'], {
      create: createAnswer({
        ok: false,
        error: 'provider_error',
        code: 'invalid_request',
        http_status: 422,
        role: 'order',
      }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Bestell-Agent: /);
    expect(r.err).toContain('HTTP 422');
  });
});

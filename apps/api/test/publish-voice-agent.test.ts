import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';
import {
  parsePublishVoiceAgentArgs,
  PUBLISH_VOICE_AGENT_USAGE,
} from '../ops/publish-voice-agent-args.js';
import {
  runPublishVoiceAgent,
  type PublishVoiceAgentForTenantResult,
  type PublishVoiceAgentPorts,
} from '../ops/run-publish-voice-agent.js';

// `pnpm voice:publish-agent --tenant <id>` ohne Datenbank und ohne Retell: Veröffentlicht wird nur ein abgeglichener
// Entwurf; ausgegeben werden nur Codes, Kennungen und die Version, nie der Schlüssel. Erfundene IDs und Schlüssel.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000d1';
const ADMIN_KEY = 'key_unecht_verwaltung_0123456789abcdef';
const HOST = 'fluvo-test.invalid';
const FAKE_NAME = 'Trattoria Beispiel (erfunden)';
const ENV = { PGHOST: 'localhost', FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY, FLOVU_PUBLIC_HOST: HOST };
const LOCAL = { PGHOST: 'localhost' };
const ARGS = ['--tenant', TENANT_ID];

describe('parsePublishVoiceAgentArgs', () => {
  it('reads the tenant, also in the equals form', () => {
    const expected = { ok: true, tenantId: TENANT_ID, replaceRestored: false };
    expect(parsePublishVoiceAgentArgs(ARGS, LOCAL)).toEqual(expected);
    expect(parsePublishVoiceAgentArgs([`--tenant=${TENANT_ID}`], LOCAL)).toEqual(expected);
  });

  it('replacing a restored version needs its own switch, without a value and only once', () => {
    expect(parsePublishVoiceAgentArgs([...ARGS, '--replace-restored'], LOCAL)).toEqual({
      ok: true,
      tenantId: TENANT_ID,
      replaceRestored: true,
    });
    for (const extra of [
      ['--replace-restored=ja'],
      ['--replace-restored', '--replace-restored'],
      ['--no-replace-restored'],
    ]) {
      expect(parsePublishVoiceAgentArgs([...ARGS, ...extra], LOCAL), extra.join(' ')).toEqual({
        ok: false,
        error: 'usage',
      });
    }
    expect(PUBLISH_VOICE_AGENT_USAGE).toContain('--replace-restored');
  });

  it('rejects a missing tenant, an unknown or repeated switch and a stray argument', () => {
    for (const argv of [
      [],
      ['--tenant'],
      [...ARGS, '--create'],
      [...ARGS, '--tenant', TENANT_ID],
      [...ARGS, 'extra'],
    ]) {
      expect(parsePublishVoiceAgentArgs(argv, LOCAL), argv.join(' ')).toEqual({
        ok: false,
        error: 'usage',
      });
    }
  });

  it('names an invalid tenant without its value, and refuses a remote host', () => {
    expect(parsePublishVoiceAgentArgs(['--tenant', FAKE_NAME], LOCAL)).toEqual({
      ok: false,
      error: 'invalid_input',
      fields: ['tenant'],
    });
    expect(parsePublishVoiceAgentArgs(ARGS, { PGHOST: 'db.example.invalid' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
  });

  it('the usage names the command and the switch', () => {
    expect(PUBLISH_VOICE_AGENT_USAGE).toContain('pnpm voice:publish-agent');
    expect(PUBLISH_VOICE_AGENT_USAGE).toContain('--tenant');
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
  answer: PublishVoiceAgentForTenantResult = {
    ok: true,
    status: 'published',
    published_version: 3,
  },
  overrides: Partial<PublishVoiceAgentPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: PublishVoiceAgentPorts = {
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    publish: async (tenantId, config, options) => {
      steps.push(
        `publish:${tenantId}:${config.serverBaseUrl}${options.replaceRestored ? ':replace' : ''}`,
      );
      return answer;
    },
    ...overrides,
  };
  const code = await runPublishVoiceAgent(argv, env, ports, {
    out: (text) => {
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  const result = { code, out: out.join('\n'), err: err.join('\n'), steps };
  expect(result.out + result.err).not.toContain(ADMIN_KEY);
  expect(result.out + result.err).not.toContain(FAKE_NAME);
  return result;
}

describe('runPublishVoiceAgent', () => {
  it('publishes for exactly the named restaurant and names the version', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'assertRuntimeEnv',
      'pingRuntime',
      `publish:${TENANT_ID}:https://${HOST}`,
    ]);
    expect(r.out).toContain(TENANT_ID);
    expect(r.out).toContain('published');
    expect(r.out).toMatch(/\b3\b/);
    expect(r.err).toBe('');
  });

  it('a restored version in force is not replaced: exit code 1, with the switch that does it', async () => {
    const r = await run(ARGS, {
      ok: false,
      error: 'restored_in_force',
      role: 'order',
      fallback: { ok: true, status: 'published', published_version: 7 },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('Bestell-Agent: restored_in_force');
    expect(r.err).toContain('--replace-restored');
    expect(r.err).toContain('Nichts veröffentlicht');
    expect(r.out).toMatch(/Notfall-Agent: published — Version 7\b/);

    const replaced = await run([...ARGS, '--replace-restored']);
    expect(replaced.code).toBe(0);
    expect(replaced.steps).toContain(`publish:${TENANT_ID}:https://${HOST}:replace`);
  });

  it('a draft that is already published is a success without change', async () => {
    const r = await run(ARGS, { ok: true, status: 'already_published', published_version: 3 });
    expect(r.code).toBe(0);
    expect(r.out).toContain('already_published');
  });

  it.each<[string, PublishVoiceAgentForTenantResult]>([
    ['not_synced', { ok: false, error: 'not_synced' }],
    ['no_agent', { ok: false, error: 'no_agent' }],
    ['not_managed', { ok: false, error: 'not_managed' }],
    ['busy', { ok: false, error: 'busy' }],
    ['tenant_not_found', { ok: false, error: 'tenant_not_found' }],
    ['spec_invalid', { ok: false, error: 'spec_invalid' }],
    ['server_error', { ok: false, error: 'provider_error', code: 'server_error', step: 'publish' }],
  ])('a refusal is exit code 1 and names its code: %s', async (code, answer) => {
    const r = await run(ARGS, answer);
    expect(r.code).toBe(1);
    expect(r.err).toContain(code);
    expect(r.out).toBe('');
  });

  it.each<[string, PublishVoiceAgentForTenantResult]>([
    ['a lost answer', { ok: false, error: 'provider_error', code: 'timeout', step: 'publish' }],
    ['a failing network', { ok: false, error: 'provider_error', code: 'network', step: 'publish' }],
    [
      'a server error',
      { ok: false, error: 'provider_error', code: 'server_error', step: 'publish' },
    ],
    [
      'a failed check after the publish',
      { ok: false, error: 'provider_error', code: 'not_found', uncertain: true, step: 'publish' },
    ],
  ])(
    'after %s it is unclear whether it was published: check and call again',
    async (_name, answer) => {
      const r = await run(ARGS, answer);
      expect(r.code).toBe(1);
      expect(r.err).toContain('unklar, ob veröffentlicht');
      expect(r.err).toContain('erneut aufrufen');
      expect(r.err).not.toContain('Nichts veröffentlicht');
    },
  );

  it('a refusal by Retell says that nothing was published and names the HTTP status', async () => {
    const r = await run(ARGS, {
      ok: false,
      error: 'provider_error',
      code: 'invalid_request',
      http_status: 400,
      step: 'publish',
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('Retell hat das Veröffentlichen abgelehnt');
    expect(r.err).toContain('Nichts veröffentlicht');
    expect(r.err).toContain('HTTP 400');
  });

  it.each(['verify_mismatch', 'not_found', 'unexpected_response'] as const)(
    'a read-back before the publish that fails with %s: the draft differs, sync first',
    async (code) => {
      const r = await run(ARGS, { ok: false, error: 'provider_error', code, step: 'read_back' });
      expect(r.code).toBe(1);
      expect(r.err).toContain(code);
      expect(r.err).toContain('Entwurf bei Retell weicht ab');
      expect(r.err).toContain('Nichts veröffentlicht');
      expect(r.err).toContain('pnpm voice:sync-agent');
      expect(r.err).not.toContain('unklar');
    },
  );

  it.each(['timeout', 'network', 'server_error'] as const)(
    'a read-back before the publish that fails with %s sent nothing: try again',
    async (code) => {
      const r = await run(ARGS, {
        ok: false,
        error: 'provider_error',
        code,
        http_status: 503,
        step: 'read_back',
      });
      expect(r.code).toBe(1);
      expect(r.err).toContain('nichts an Retell gesendet');
      expect(r.err).toContain('erneut versuchen');
      expect(r.err).toContain('HTTP 503');
      expect(r.err).not.toContain('unklar');
    },
  );

  it('a publish whose lease was taken over says it is live but not booked, without guessing why', async () => {
    const r = await run(ARGS, { ok: false, error: 'lease_lost' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('lease_lost');
    expect(r.err).toContain('nicht gebucht');
    expect(r.err).toContain('abgelöst oder der Agent widerrufen');
    expect(r.err).not.toContain('Nichts veröffentlicht');
  });

  it('without the admin key it stops before publishing anything', async () => {
    const r = await run(ARGS, undefined, {}, { PGHOST: 'localhost', FLOVU_PUBLIC_HOST: HOST });
    expect(r.code).toBe(1);
    expect(r.err).toContain('FLOVU_RETELL_ADMIN_API_KEY');
    expect(r.steps.filter((step) => step.startsWith('publish:'))).toEqual([]);
  });

  it('refuses a test environment, a remote host and a wrong call before touching anything', async () => {
    const test = await run(ARGS, undefined, {}, { ...ENV, VITEST: 'true' });
    expect(test.code).toBe(1);
    expect(test.steps).toEqual([]);
    const remote = await run(ARGS, undefined, {}, { ...ENV, PGHOST: 'db.example.invalid' });
    expect(remote.code).toBe(1);
    expect(remote.steps).toEqual([]);
    const wrong = await run([...ARGS, '--all']);
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain('Aufruf:');
    expect(wrong.steps).toEqual([]);
  });

  it('stops before the database when the runtime environment is invalid', async () => {
    const r = await run(ARGS, undefined, {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLOVU_APP_PASSWORD)');
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('FLOVU_APP_PASSWORD');
    expect(r.steps).toEqual([]);
  });

  it('reports an unexpected failure with class and SQLSTATE only', async () => {
    const r = await run(ARGS, undefined, {
      publish: async () => {
        throw Object.assign(new Error(`could not publish ${FAKE_NAME} with ${ADMIN_KEY}`), {
          code: '40001',
        });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('40001');
  });
});

// Laufen beide Agenten, sagt die Ausgabe, welcher gemeint ist. Ergebnisse ohne `role` und `fallback` geben die Texte von
// oben aus.
describe('runPublishVoiceAgent with a fallback agent', () => {
  const linesOf = (text: string, prefix: string): readonly string[] =>
    text.split('\n').filter((line) => line.startsWith(prefix));

  it('a missing fallback agent is named as such: create it with --create, the order agent is published', async () => {
    const r = await run(ARGS, { ok: false, error: 'no_agent', role: 'fallback' });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Notfall-Agent: /);
    expect(r.err).toContain('no_agent');
    expect(r.err).toContain('--create');
    expect(r.err).not.toContain('keinen aktiven Bestell-Agenten');
    expect(`${r.out}\n${r.err}`).toMatch(/Bestell-Agent[^\n]*veröffentlicht/);
  });

  it('a fallback setup that cannot be built points to the second number and the name, not to the menu', async () => {
    const r = await run(ARGS, { ok: false, error: 'spec_invalid', role: 'fallback' });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Notfall-Agent: /);
    expect(r.err).toContain('spec_invalid');
    expect(r.err).toContain('zweite Nummer');
    expect(r.err).toMatch(/Restaurantname|Name des Restaurants/);
    expect(r.err).not.toContain('Karte');
  });

  // Der Bestell-Agent ist da schon veröffentlicht: „Nichts veröffentlicht“ ohne Zusatz widerspräche dem.
  it.each<[string, Parameters<typeof run>[1]]>([
    ['no_agent', { ok: false, error: 'no_agent', role: 'fallback' }],
    ['not_managed', { ok: false, error: 'not_managed', role: 'fallback' }],
    ['not_synced', { ok: false, error: 'not_synced', role: 'fallback' }],
    ['busy', { ok: false, error: 'busy', role: 'fallback' }],
    ['spec_invalid', { ok: false, error: 'spec_invalid', role: 'fallback' }],
    [
      'invalid_request',
      {
        ok: false,
        error: 'provider_error',
        code: 'invalid_request',
        step: 'publish',
        role: 'fallback',
      },
    ],
    [
      'verify_mismatch',
      {
        ok: false,
        error: 'provider_error',
        code: 'verify_mismatch',
        step: 'read_back',
        role: 'fallback',
      },
    ],
  ])('says that nothing was published of the fallback agent only: %s', async (code, result) => {
    const r = await run(ARGS, result);
    expect(r.code).toBe(1);
    const text = `${r.out}\n${r.err}`;
    expect(text).toContain(code);
    expect(text).toMatch(/vom Notfall-Agenten nichts veröffentlicht/i);
    expect(text).not.toMatch(/(?<!vom Notfall-Agenten )nichts veröffentlicht/i);
    expect(text).toMatch(/Bestell-Agent[^\n]*veröffentlicht/);
  });

  it('an error of the provider at the fallback agent keeps its code, status and meaning', async () => {
    const r = await run(ARGS, {
      ok: false,
      error: 'provider_error',
      code: 'timeout',
      http_status: 504,
      step: 'publish',
      role: 'fallback',
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Notfall-Agent: /);
    for (const part of ['timeout', 'HTTP 504', 'unklar, ob veröffentlicht']) {
      expect(r.err).toContain(part);
    }
  });

  it('an error of the order agent alone is named as that of the order agent', async () => {
    const r = await run(ARGS, { ok: false, error: 'not_synced', role: 'order' });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Bestell-Agent: /);
    expect(r.err).toContain('not_synced');
  });

  it('when both fail, each has its own line with its own code', async () => {
    const r = await run(ARGS, {
      ok: false,
      error: 'not_synced',
      role: 'order',
      fallback: { ok: false, error: 'no_agent' },
    });
    expect(r.code).toBe(1);
    expect(linesOf(r.err, 'Bestell-Agent: ').join('\n')).toContain('not_synced');
    const fallback = linesOf(r.err, 'Notfall-Agent: ');
    expect(fallback).toHaveLength(1);
    expect(fallback[0]).toContain('no_agent');
    expect(fallback[0]).toContain('--create');
  });

  it('when only the order fails, the published fallback agent still gets its own line', async () => {
    const r = await run(ARGS, {
      ok: false,
      error: 'not_synced',
      role: 'order',
      fallback: { ok: true, status: 'published', published_version: 7 },
    });
    expect(r.code).toBe(1);
    expect(linesOf(r.err, 'Bestell-Agent: ').join('\n')).toContain('not_synced');
    // Der live geschaltete Notfall-Agent steht trotz des Fehlers beim Bestell-Agenten in der Ausgabe.
    const fallback = linesOf(r.out, 'Notfall-Agent').join('\n');
    expect(fallback).toMatch(/(?<!already_)published/);
    expect(fallback).toMatch(/\b7\b/);
  });

  it('when both succeed, the fallback agent has its own line with its status and version', async () => {
    const r = await run(ARGS, {
      ok: true,
      status: 'already_published',
      published_version: 3,
      fallback: { ok: true, status: 'published', published_version: 7 },
    });
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(r.out).toContain('already_published');
    const fallback = linesOf(r.out, 'Notfall-Agent').join('\n');
    expect(fallback).toMatch(/(?<!already_)published/);
    expect(fallback).toMatch(/\b7\b/);
  });
});

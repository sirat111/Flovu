import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { RETELL_TEMPLATE_VERSION } from '@fluvo/module-voice';
import { describe, expect, it } from 'vitest';
import {
  RESTORE_VOICE_AGENT_USAGE,
  runRestoreVoiceAgent,
  type RestoreVoiceAgentForTenantResult,
  type RestoreVoiceAgentPorts,
} from '../ops/run-restore-voice-agent.js';

// `pnpm voice:restore-agent --tenant <id>` ohne Datenbank und ohne Retell: stellt die vorige veröffentlichte Fassung des
// Bestell-Agenten wieder her. Jede Ablehnung nennt ihren Code und dass weiter die bisherige Fassung gilt; ausgegeben
// werden nur Codes, Kennungen und Versionen, nie der Schlüssel. Erfundene IDs und Schlüssel.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000d1';
const ADMIN_KEY = 'key_unecht_verwaltung_0123456789abcdef';
const HOST = 'fluvo-test.invalid';
const FAKE_NAME = 'Trattoria Beispiel (erfunden)';
const ENV = { PGHOST: 'localhost', FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY, FLOVU_PUBLIC_HOST: HOST };
const ARGS = ['--tenant', TENANT_ID];
const RESTORED: RestoreVoiceAgentForTenantResult = {
  ok: true,
  restored_version: 4,
  withdrawn_version: 6,
  template_version: RETELL_TEMPLATE_VERSION,
};

async function run(
  argv: readonly string[],
  answer: RestoreVoiceAgentForTenantResult = RESTORED,
  overrides: Partial<RestoreVoiceAgentPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
) {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const code = await runRestoreVoiceAgent(
    argv,
    env,
    {
      assertRuntimeEnv: () => void steps.push('assertRuntimeEnv'),
      pingRuntime: async () => void steps.push('pingRuntime'),
      restore: async (tenantId, config) => {
        steps.push(`restore:${tenantId}:${config.serverBaseUrl}`);
        return answer;
      },
      ...overrides,
    },
    { out: (text) => void out.push(text), err: (text) => void err.push(text) },
  );
  const result = { code, out: out.join('\n'), err: err.join('\n'), steps };
  expect(result.out + result.err).not.toContain(ADMIN_KEY);
  expect(result.out + result.err).not.toContain(FAKE_NAME);
  return result;
}

describe('runRestoreVoiceAgent', () => {
  it('restores for exactly the named restaurant and names both versions and the way back', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'assertRuntimeEnv',
      'pingRuntime',
      `restore:${TENANT_ID}:https://${HOST}`,
    ]);
    expect(r.out).toContain(TENANT_ID);
    expect(r.out).toMatch(/Version 4\b/);
    expect(r.out).toMatch(/Version 6\b/);
    expect(r.out).toContain(`(Vorlage ${RETELL_TEMPLATE_VERSION})`);
    expect(r.out).toContain('pnpm voice:publish-agent');
    expect(r.out).toContain('--replace-restored');
    expect(r.err).toBe('');
  });

  it.each([
    ['older', RETELL_TEMPLATE_VERSION - 1],
    ['newer', RETELL_TEMPLATE_VERSION + 1],
  ])(
    'warns when the template of the restored version is %s than that of the server, and restores it all the same',
    async (_label, template) => {
      const r = await run(ARGS, { ...RESTORED, template_version: template });
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/Version 4\b/);
      expect(r.out).toContain('--replace-restored');
      expect(r.err).toMatch(/^Warnung:/);
      expect(r.err).toContain(`Vorlage ${template}`);
      expect(r.err).toContain(`Vorlage ${RETELL_TEMPLATE_VERSION}`);
      expect(r.err).toContain('KI-Annahme');
      expect(r.err).toContain('docs/betrieb-notfallplan.md, Fall K');
      expect(r.err).toContain('nicht noch einmal ausführen');
    },
  );

  it.each<[string, RestoreVoiceAgentForTenantResult]>([
    ['no_previous_version', { ok: false, error: 'no_previous_version' }],
    ['no_agent', { ok: false, error: 'no_agent' }],
    ['not_managed', { ok: false, error: 'not_managed' }],
    ['busy', { ok: false, error: 'busy' }],
    ['lease_lost', { ok: false, error: 'lease_lost' }],
    ['tenant_not_found', { ok: false, error: 'tenant_not_found' }],
    ['verify_mismatch', { ok: false, error: 'provider_error', code: 'verify_mismatch' }],
    ['HTTP 503', { ok: false, error: 'provider_error', code: 'server_error', http_status: 503 }],
  ])('a refusal is exit code 1, names %s and that nothing changed', async (code, answer) => {
    const r = await run(ARGS, answer);
    expect(r.code).toBe(1);
    expect(r.err).toContain(code);
    expect(r.err).toContain('Nichts geändert');
    expect(r.out).toBe('');
  });

  it('a throw while restoring is exit code 1 and says it may be repeated, without the text of the error', async () => {
    const r = await run(ARGS, RESTORED, {
      restore: () => Promise.reject(new Error(`Verbindung verloren bei ${FAKE_NAME}`)),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('unklar');
    // Die Fassung, die dann womöglich schon gilt, kann aus einer anderen Vorlage stammen.
    expect(r.err).toContain('KI-Annahme');
    expect(r.err).toContain('docs/betrieb-notfallplan.md, Fall K');
  });

  it('a wrong call is exit code 2 with the usage and reaches no port', async () => {
    for (const argv of [
      [],
      ['--tenant'],
      [...ARGS, 'extra'],
      [...ARGS, '--replace-restored'],
      ['--tenant', FAKE_NAME],
    ]) {
      const r = await run(argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.err).toContain(RESTORE_VOICE_AGENT_USAGE);
      expect(r.steps).toEqual([]);
    }
    expect(RESTORE_VOICE_AGENT_USAGE).toContain('pnpm voice:restore-agent --tenant');
  });

  it('a remote host, a test environment, a missing key and a wrong role stop before restoring', async () => {
    const remote = await run(ARGS, RESTORED, {}, { ...ENV, PGHOST: 'db.example.invalid' });
    const testEnv = await run(ARGS, RESTORED, {}, { ...ENV, NODE_ENV: 'test' });
    const noKey = await run(ARGS, RESTORED, {}, { PGHOST: 'localhost', FLOVU_PUBLIC_HOST: HOST });
    const wrongRole = await run(ARGS, RESTORED, {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeitrolle fehlt');
      },
    });
    for (const r of [remote, testEnv, noKey, wrongRole]) {
      expect(r.code).toBe(1);
      expect(r.steps.filter((step) => step.startsWith('restore'))).toEqual([]);
    }
  });
});

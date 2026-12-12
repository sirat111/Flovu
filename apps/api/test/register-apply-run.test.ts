import { readFileSync } from 'node:fs';
import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { DeletionRegisterEntrySchema, MAX_REPLAY_TARGETS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { runRegisterApply, type RegisterApplyPorts } from '../ops/run-register-apply.js';

// Ablauf von `pnpm register:apply` ohne Datenbank (ADR 0066 Abschnitt 7): Nach einem Rueckspielen liest der Befehl die
// geoeffnete Liste des Loeschregisters und holt jede Loeschung je Restaurant mit der Laufzeitrolle nach. Erst wird die
// ganze Liste geprueft — eine kaputte Zeile, und nichts geschieht —, dann je Restaurant in Stuecken nachgeholt. Die
// Ausgabe nennt Zeilennummern, Kennungen und Anzahlen, nie den Inhalt einer Zeile. Erfundene Kennungen.

const TENANT_A = '7e57e57e-0000-4000-8000-0000000000a1';
const TENANT_B = '7e57e57e-0000-4000-8000-0000000000a2';
const ORDER_1 = '7e57e57e-0000-4000-8000-0000000000b1';
const CUSTOMER_1 = '7e57e57e-0000-4000-8000-0000000000c1';
const ENV = { PGHOST: 'localhost' };
const ARGS = ['--file', '-'];

function line(
  seq: number,
  tenant: string,
  kind: 'customer' | 'order_details' | 'order_notes' | 'callback_ticket',
  target: string,
): string {
  return JSON.stringify({
    seq: String(seq),
    tenant_id: tenant,
    target_kind: kind,
    target_id: target,
    occurred_at: '2026-11-20T10:00:00.000Z',
  });
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
}

async function run(
  text: string,
  overrides: Partial<RegisterApplyPorts> = {},
  argv: readonly string[] = ARGS,
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: RegisterApplyPorts = {
    readSource: async (file) => {
      steps.push(`read:${file}`);
      return { kind: 'ok', text };
    },
    stdinIsInteractive: () => false,
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    replay: async (tenantId, input) => {
      steps.push(
        `replay:${tenantId}:${input.actor}:${input.targets.map((t) => `${t.target_kind}/${t.target_id}`).join(',')}`,
      );
      const customers = input.targets.filter((t) => t.target_kind === 'customer').length;
      const orders = new Set(
        input.targets.filter((t) => t.target_kind.startsWith('order_')).map((t) => t.target_id),
      ).size;
      const tickets = input.targets.filter((t) => t.target_kind === 'callback_ticket').length;
      return {
        ok: true,
        customer_entries: customers,
        orders,
        ...(tickets === 0 ? {} : { callback_tickets: tickets }),
      };
    },
    ...overrides,
  };
  const code = await runRegisterApply(argv, env, ports, {
    out: (t) => {
      out.push(t);
    },
    err: (t) => {
      err.push(t);
    },
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps };
}

describe('runRegisterApply', () => {
  it('replays every entry per restaurant as the system actor and reports the counts', async () => {
    const text = [
      line(3, TENANT_A, 'order_details', ORDER_1),
      line(4, TENANT_A, 'order_notes', ORDER_1),
      line(5, TENANT_A, 'customer', CUSTOMER_1),
      line(9, TENANT_B, 'customer', CUSTOMER_1),
      line(10, TENANT_B, 'callback_ticket', ORDER_1),
      '',
    ].join('\n');
    const r = await run(text);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'read:-',
      'assertRuntimeEnv',
      'pingRuntime',
      `replay:${TENANT_A}:system:order_details/${ORDER_1},order_notes/${ORDER_1},customer/${CUSTOMER_1}`,
      `replay:${TENANT_B}:system:customer/${CUSTOMER_1},callback_ticket/${ORDER_1}`,
    ]);
    expect(r.out).toContain('Einträge im Register  5');
    expect(r.out).toContain(`${TENANT_A}  Kundeneinträge 1  Bestellungen 1  Rückruf-Zettel 0`);
    expect(r.out).toContain(`${TENANT_B}  Kundeneinträge 1  Bestellungen 0  Rückruf-Zettel 1`);
    expect(r.err).toBe('');
  });

  it('accepts the line the backup container writes, so both sides agree on the format', async () => {
    const fixture = readFileSync(
      new URL('../../backup/test/__fixtures__/register-entry.jsonl', import.meta.url),
      'utf8',
    );
    const lines = fixture.split('\n').filter((l) => l !== '');
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines)
      expect(DeletionRegisterEntrySchema.safeParse(JSON.parse(l)).success).toBe(true);
    const r = await run(fixture);
    expect(r.code).toBe(0);
  });

  it('replays an entry only once when the register holds it twice (seq reused after an earlier restore)', async () => {
    const text = [
      line(3, TENANT_A, 'customer', CUSTOMER_1),
      line(3, TENANT_A, 'customer', CUSTOMER_1),
    ].join('\n');
    const r = await run(text);
    expect(r.code).toBe(0);
    expect(r.steps.filter((s) => s.startsWith('replay:'))).toEqual([
      `replay:${TENANT_A}:system:customer/${CUSTOMER_1}`,
    ]);
  });

  it('splits a long list of one restaurant into chunks the core accepts', async () => {
    const count = MAX_REPLAY_TARGETS + 3;
    const text = Array.from({ length: count }, (_, i) =>
      line(
        i + 1,
        TENANT_A,
        'order_details',
        `7e57e57e-0000-4000-8000-${String(i).padStart(12, '0')}`,
      ),
    ).join('\n');
    const r = await run(text);
    expect(r.code).toBe(0);
    const replays = r.steps.filter((s) => s.startsWith('replay:'));
    expect(replays).toHaveLength(2);
    expect(replays.map((s) => s.split(',').length)).toEqual([MAX_REPLAY_TARGETS, 3]);
    expect(r.out).toContain(`Bestellungen ${count}`);
  });

  it('keeps both targets of one order in the same chunk, so an order is counted once', async () => {
    const pairs = MAX_REPLAY_TARGETS / 2;
    const lines = [line(1, TENANT_A, 'customer', CUSTOMER_1)];
    for (let i = 0; i < pairs; i += 1) {
      const order = `7e57e57e-0000-4000-8000-${String(i).padStart(12, '0')}`;
      lines.push(line(2 * i + 2, TENANT_A, 'order_details', order));
      lines.push(line(2 * i + 3, TENANT_A, 'order_notes', order));
    }
    const r = await run(lines.join('\n'));
    expect(r.code).toBe(0);
    expect(r.out).toContain(`${TENANT_A}  Kundeneinträge 1  Bestellungen ${pairs}`);
  });

  it('applies nothing when a single line is broken, and names only its line number', async () => {
    const secretLooking = '{"seq":"1","tenant_id":"Erika Beispielfrau (erfunden)"}';
    const text = [line(3, TENANT_A, 'customer', CUSTOMER_1), secretLooking, 'kein json'].join('\n');
    const r = await run(text);
    expect(r.code).toBe(1);
    expect(r.steps).toEqual(['read:-']);
    expect(r.err).toContain('Zeile 2');
    expect(r.err).toContain('Zeile 3');
    expect(r.err).not.toContain('Erika');
    expect(r.err).not.toContain('kein json');
    expect(r.out).toBe('');
  });

  it('says so and succeeds when the register is empty', async () => {
    const r = await run('\n');
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['read:-', 'assertRuntimeEnv', 'pingRuntime']);
    expect(r.out).toContain('Einträge im Register  0');
  });

  it('stops with a repeatable message when the core fails, and shows no error text', async () => {
    const r = await run(line(3, TENANT_A, 'customer', CUSTOMER_1), {
      replay: async () => {
        throw new Error('connection lost near Erika Beispielfrau (erfunden)');
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('kann wiederholt werden');
    expect(r.err).not.toContain('Erika');
  });

  it('stops when the core rejects the input', async () => {
    const r = await run(line(3, TENANT_A, 'customer', CUSTOMER_1), {
      replay: async () => ({ ok: false, error: 'invalid_input' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('invalid_input');
  });

  it('refuses to wait for typed input when stdin is a terminal', async () => {
    const r = await run('', { stdinIsInteractive: () => true });
    expect(r.code).toBe(2);
    expect(r.steps).toEqual([]);
  });

  it('refuses a remote database host, an unknown ops context and a test environment', async () => {
    expect((await run('', {}, ARGS, { PGHOST: 'db.example.test' })).code).toBe(1);
    expect((await run('', {}, ARGS, { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'elsewhere' })).code).toBe(
      1,
    );
    expect((await run('', {}, ARGS, { PGHOST: 'localhost', VITEST: 'true' })).code).toBe(1);
    expect(
      (await run('', {}, ARGS, { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-container' })).code,
    ).toBe(0);
  });

  it('shows the usage for missing, repeated or unknown switches', async () => {
    for (const argv of [[], ['--file'], ['--file', '-', '--file', '-'], ['--file', '-', '--x']]) {
      const r = await run('', {}, argv);
      expect(r.code).toBe(2);
      expect(r.err).toContain('Aufruf: pnpm register:apply');
    }
  });

  it('reports a missing, unreadable or oversized source without its path', async () => {
    for (const kind of ['missing', 'unreadable', 'too_large', 'not_utf8', 'changed'] as const) {
      const r = await run('', { readSource: async () => ({ kind }) }, [
        '--file',
        '/geheim/pfad.jsonl',
      ]);
      expect(r.code).toBe(1);
      expect(r.err).not.toContain('/geheim/pfad.jsonl');
    }
  });

  it('stops before any replay when the runtime role is not usable', async () => {
    const env = await run(line(3, TENANT_A, 'customer', CUSTOMER_1), {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('FLOVU_APP_PASSWORD fehlt');
      },
    });
    expect(env.code).toBe(1);
    expect(env.err).toContain('FLOVU_APP_PASSWORD fehlt');
    const ping = await run(line(3, TENANT_A, 'customer', CUSTOMER_1), {
      pingRuntime: async () => {
        throw new Error('password authentication failed');
      },
    });
    expect(ping.code).toBe(1);
    expect(ping.steps.some((s) => s.startsWith('replay:'))).toBe(false);
  });
});

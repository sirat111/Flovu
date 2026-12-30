import { closingLockKey, updateMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCall,
  type CheckCallContext,
  type CheckCallDeps,
} from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import {
  OrderCheckAnswerSchema,
  QuoteOrderArgsSchema,
  type OrderCheckAnswer,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Ein Angebot wird erst festgeschrieben, wenn die Antwort mit seiner Zusammenfassung ihre Pruefung bestanden hat
// (ADR 0070): Scheitert die Pruefung, bleibt keine Zeile in `order_quotes` liegen, die bis zum Gespraechsende nur
// stoeren wuerde, und die KI uebergibt wie bei jedem anderen Fehlschlag. Auf normalem Weg scheitert die Pruefung nie;
// der Test reicht deshalb eine scheiternde herein. Dasselbe gilt fuer das neue Angebot, das `create_order` nach einer
// Preisaenderung anlegt. Scheitert das Siegel eines neuen Angebots von `quote_order`, hat der Gast seine Bestellung
// trotzdem geaendert: Die aelteren Angebote des Gespraechs werden ungueltig, auch ohne neues, und zwar in derselben
// Transaktion wie der Versuch, auch wenn das Siegel wirft. Echte Datenbank, Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
// Der Geschaeftstag zu NOW (11:00 in Europe/Berlin, nach der Tagesgrenze).
const DAY = '2026-12-01';
const PHONE = '+49 30 23125 471';
const NAME = 'Testkund';
const OWNER = `user:${randomUUID()}`;

let migrator: DbClient;
let tenantId: string;
let categoryId: string;

function pickupArgs(item: OrderableItem): Record<string, unknown> {
  return {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 2 }],
    contact_name: NAME,
  };
}

const passing = (answer: OrderCheckAnswer): OrderCheckAnswer | undefined => {
  const checked = OrderCheckAnswerSchema.safeParse(answer);
  return checked.success ? checked.data : undefined;
};
const refusing = (): undefined => undefined;

function deps(
  checkAnswer: CheckCallDeps['checkAnswer'],
  reports: OrderCheckReport[] = [],
  expired: () => boolean = () => false,
): CheckCallDeps {
  let clock = 0;
  return {
    checks: tenantCheckPort(tenantId),
    report: (entry) => reports.push(entry),
    elapsedMs: () => (clock += 1),
    startedMs: 0,
    checkAnswer,
    expired,
    repeats: createCallRepeats().of('tenant', 'call'),
  };
}

// `quote_order` antwortet immer; `create_order` endet hier nie ohne Antwort.
async function handleCheckCall(
  call: CheckCall,
  ctx: CheckCallContext,
  given: CheckCallDeps,
): Promise<OrderCheckAnswer> {
  const answer = await handleFunctionCall(call, ctx, given);
  if ('unavailable' in answer) throw new Error('expected an answer');
  return answer;
}

async function quoteIdOf(callId: string, item: OrderableItem): Promise<string> {
  const quoted = await handleCheckCall(
    { name: 'quote_order', args: pickupArgs(item) },
    ctxOf(callId),
    deps(checkAnswerBySchema),
  );
  if (!quoted.ok || quoted.tool !== 'quote_order' || quoted.result.outcome !== 'ok') {
    throw new Error('kein Angebot');
  }
  return quoted.result.quote_id;
}

function ctxOf(callId: string): CheckCallContext {
  return { callId, now: NOW, callerPhone: PHONE };
}

async function quotesOf(callId: string): Promise<readonly { id: string; superseded: boolean }[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ id: string; superseded: boolean }>(
      `select q.id::text as id, q.superseded_at is not null as superseded
         from order_quotes q join voice_calls c on c.id = q.conversation_ref
        where c.provider_call_id = $1 order by q.created_at, q.id`,
      [callId],
    );
    return res.rows;
  });
}

async function ordersOf(callId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from voice_calls where provider_call_id = $1 and order_id is not null`,
      [callId],
    );
    return res.rows[0]?.n ?? -1;
  });
}

async function newItem(name: string): Promise<OrderableItem> {
  return seedOrderableItem(migrator, tenantId, categoryId, { name, priceCents: 990 });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Pruefung (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  categoryId = (await seedMenuTree(migrator, tenantId)).categoryId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('quote_order saves a quote only with an answer that passed its check', () => {
  it('a refused answer leaves no quote and hands over like any other failure', async () => {
    const item = await newItem('Pizza Pruefung verweigert (erfunden)');
    const callId = fakeProviderId('call_sealed_refused');
    const reports: OrderCheckReport[] = [];

    const answer = await handleCheckCall(
      { name: 'quote_order', args: pickupArgs(item) },
      ctxOf(callId),
      deps(refusing, reports),
    );

    expect(await quotesOf(callId)).toEqual([]);
    expect(answer).toEqual({
      ok: false,
      tool: 'quote_order',
      error: 'check_failed',
      next_step: 'hand_to_human',
      say: expect.any(String),
    });
    expect(reports).toEqual([
      expect.objectContaining({
        tool: 'quote_order',
        outcome: 'check_failed',
        error_class: 'invalid_answer',
      }),
    ]);
  });

  it('the same call with the answer passing saves exactly one quote', async () => {
    const item = await newItem('Pizza Pruefung bestanden (erfunden)');
    const callId = fakeProviderId('call_sealed_passed');

    const answer = await handleCheckCall(
      { name: 'quote_order', args: pickupArgs(item) },
      ctxOf(callId),
      deps(passing),
    );

    expect(answer).toMatchObject({ ok: true, tool: 'quote_order', result: { outcome: 'ok' } });
    expect(await quotesOf(callId)).toEqual([{ id: expect.any(String), superseded: false }]);
  });
});

describe('create_order saves the new quote after a price change only with an answer that passed', () => {
  it('a refused answer leaves the old quote valid, adds none and creates no order', async () => {
    const item = await newItem('Pizza Pruefung teurer (erfunden)');
    const callId = fakeProviderId('call_sealed_requote');
    const quoted = await handleCheckCall(
      { name: 'quote_order', args: pickupArgs(item) },
      ctxOf(callId),
      deps(passing),
    );
    if (!quoted.ok || quoted.tool !== 'quote_order' || quoted.result.outcome !== 'ok') {
      throw new Error('kein Angebot');
    }
    const changed = await withTenant(tenantId, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: item.itemId,
          variant_prices: [{ variant_id: item.variantId, price_cents: 1090 }],
        },
        { now: () => NOW },
      ),
    );
    expect(changed).toEqual({ ok: true, changed: true });
    const refusingCreate = (answer: OrderCheckAnswer): OrderCheckAnswer | undefined =>
      'tool' in answer && answer.tool === 'create_order' ? undefined : passing(answer);

    const answer = await handleCheckCall(
      { name: 'create_order', args: { quote_id: quoted.result.quote_id } },
      ctxOf(callId),
      deps(refusingCreate),
    );

    expect(await quotesOf(callId)).toEqual([{ id: quoted.result.quote_id, superseded: false }]);
    expect(await ordersOf(callId)).toBe(0);
    expect(answer).toMatchObject({
      ok: false,
      tool: 'create_order',
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
  });
});

describe('quote_order with a refused seal still makes the older quotes of the call invalid', () => {
  const never = (): boolean => false;
  const always = (): boolean => true;
  it.each([
    ['the answer failed its check', refusing, never],
    ['the deadline had passed', checkAnswerBySchema, always],
  ] as const)(
    'after %s, create_order with the first number answers quote_superseded',
    async (label, check, expired) => {
      const item = await newItem(`Pizza Siegel ${label} (erfunden)`);
      const callId = fakeProviderId('call_sealed_supersede');
      const first = await quoteIdOf(callId, item);

      const second = await handleCheckCall(
        {
          name: 'quote_order',
          args: {
            ...pickupArgs(item),
            items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 3 }],
          },
        },
        ctxOf(callId),
        deps(check, [], expired),
      );
      expect(second).toMatchObject({
        ok: false,
        error: 'check_failed',
        next_step: 'hand_to_human',
      });
      expect(await quotesOf(callId)).toEqual([{ id: first, superseded: true }]);

      const answer = await handleCheckCall(
        { name: 'create_order', args: { quote_id: first } },
        ctxOf(callId),
        deps(checkAnswerBySchema),
      );

      expect(answer).toMatchObject({
        ok: true,
        tool: 'create_order',
        result: { outcome: 'quote_superseded', next_step: 'hand_to_human' },
      });
      expect(await ordersOf(callId)).toBe(0);
    },
  );
});

// Ein Fehler beim Bauen der Antwort (etwa in der Zusammenfassung) wirft im Siegel. Auch dann hat der Gast seine
// Bestellung geaendert; die KI uebergibt wie bei jedem Fehler im Kern.
class SummaryBroke extends Error {
  override readonly name = 'SummaryBroke';
}

describe('quote_order with a throwing seal still makes the older quotes of the call invalid', () => {
  it('hands over, reports the class and create_order with the first number answers quote_superseded', async () => {
    const item = await newItem('Pizza Siegel wirft (erfunden)');
    const callId = fakeProviderId('call_sealed_throws');
    const first = await quoteIdOf(callId, item);
    const reports: OrderCheckReport[] = [];
    const throwing = (answer: OrderCheckAnswer): OrderCheckAnswer | undefined => {
      if ('tool' in answer && answer.tool === 'quote_order') throw new SummaryBroke('erfunden');
      return passing(answer);
    };

    const second = await handleCheckCall(
      {
        name: 'quote_order',
        args: {
          ...pickupArgs(item),
          items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 3 }],
        },
      },
      ctxOf(callId),
      deps(throwing, reports),
    );

    expect(second).toMatchObject({
      ok: false,
      tool: 'quote_order',
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
    expect(reports).toEqual([
      expect.objectContaining({
        tool: 'quote_order',
        outcome: 'check_failed',
        error_class: 'SummaryBroke',
      }),
    ]);
    expect(await quotesOf(callId)).toEqual([{ id: first, superseded: true }]);

    const answer = await handleCheckCall(
      { name: 'create_order', args: { quote_id: first } },
      ctxOf(callId),
      deps(checkAnswerBySchema),
    );
    expect(answer).toMatchObject({
      ok: true,
      tool: 'create_order',
      result: { outcome: 'quote_superseded', next_step: 'hand_to_human' },
    });
    expect(await ordersOf(callId)).toBe(0);
  });
});

// Ohne Handler: Das Ablegen selbst macht die aelteren Angebote in seiner Transaktion ungueltig, auch wenn das Siegel
// ablehnt oder wirft. Kein zweiter Schritt, zwischen dem ein `create_order` das alte Angebot noch anlegen koennte.
describe('the port makes the older quotes invalid in the same transaction as the refused quote', () => {
  it('a refusing seal: not_sealed, the older quote superseded, no new one', async () => {
    const item = await newItem('Pizza Port lehnt ab (erfunden)');
    const callId = fakeProviderId('call_port_refused');
    const first = await quoteIdOf(callId, item);

    const saved = await tenantCheckPort(tenantId).saveQuote(
      QuoteOrderArgsSchema.parse(pickupArgs(item)),
      ctxOf(callId),
      () => false,
      undefined,
    );

    expect(saved).toEqual({ unavailable: 'not_sealed' });
    expect(await quotesOf(callId)).toEqual([{ id: first, superseded: true }]);
  });

  it('a throwing seal: the error goes on, the older quote is superseded, no new one', async () => {
    const item = await newItem('Pizza Port wirft (erfunden)');
    const callId = fakeProviderId('call_port_throws');
    const first = await quoteIdOf(callId, item);

    await expect(
      tenantCheckPort(tenantId).saveQuote(
        QuoteOrderArgsSchema.parse(pickupArgs(item)),
        ctxOf(callId),
        () => {
          throw new SummaryBroke('erfunden');
        },
        undefined,
      ),
    ).rejects.toBeInstanceOf(SummaryBroke);
    expect(await quotesOf(callId)).toEqual([{ id: first, superseded: true }]);
  });
});

// Haelt ein Tagesabschluss die Sperre seines Tages, laeuft beim Ablegen des neuen Angebots die Sperrfrist ab. Das rollt
// nur den Savepoint zurueck: Der Gast hat seine Bestellung trotzdem geaendert, das Ungueltigmachen wird festgeschrieben,
// und die KI uebergibt, weil das Gespraech belegt ist.
describe('quote_order while the closing holds the lock of the day', () => {
  it('hands over as busy, the older quote is superseded and no new one exists', async () => {
    const item = await newItem('Pizza Abschluss sperrt (erfunden)');
    const callId = fakeProviderId('call_closing_locked');
    const first = await quoteIdOf(callId, item);
    const reports: OrderCheckReport[] = [];

    // Zweite Sitzung: Der Abschluss haelt die Sperre bis zum Ende seiner Transaktion, also bis der Aufruf zurueck ist.
    const second = await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        closingLockKey(tenantId, DAY),
      ]);
      return handleCheckCall(
        {
          name: 'quote_order',
          args: {
            ...pickupArgs(item),
            items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 3 }],
          },
        },
        ctxOf(callId),
        deps(checkAnswerBySchema, reports),
      );
    });

    expect(second).toMatchObject({
      ok: false,
      tool: 'quote_order',
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
    expect(reports).toEqual([
      expect.objectContaining({
        tool: 'quote_order',
        outcome: 'check_failed',
        error_class: 'conversation_busy',
      }),
    ]);
    expect(await quotesOf(callId)).toEqual([{ id: first, superseded: true }]);
  });
});

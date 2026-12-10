import { randomUUID } from 'node:crypto';
import type { SavedQuoteDraft } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  type QuoteFixture,
} from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  deliveryDraft,
  minutesAfter,
  orderFromQuote,
  ordersWithKey,
  pickupDraft,
  quoteKey,
  saveQuote,
  savedQuote,
  storedQuote,
  storedQuotes,
} from './helpers/stored-quotes.js';

// Was der Entwurf eines Angebots nie mitbringt und was die Anlage aus ihm nie uebernimmt (ADR 0070 Punkt 3):
//  - Quittiert wird eine Bestellung nur von der Annahme (ADR 0010). Ein Entwurf mit `acknowledged` ist ungueltig. Traegt
//    eine Zeile in der Tabelle das Merkmal doch, ist sie beschaedigt: Die Anlage wirft, und keine Bestellung entsteht.
//  - Eine zugesagte Dauer ausserhalb des Rasters ist ungueltig, wie beim Anlegen (FA-05-T11).
//  - Auch ein ungueltiger Entwurf macht die aelteren Angebote des Gespraechs ungueltig (nur der juengste Stand gilt).
//  - Die Ausnahmen einer Person (Gesamtpreis von Hand, Mindestbestellwert erlassen, fehlende Hausnummer) gelten nur fuer
//    eine Person. Legt die Telefon-KI ein so abgelegtes Angebot an, ist das `invalid_input`, und nichts entsteht.
// Als Laufzeitrolle; die Zeile mit `acknowledged` legt der Eigentuemer an. Die Uhr wird hereingereicht, Daten erfunden.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000351';
const NOON_ISO = '2026-10-06T10:00:00.000Z';
const NOON_PLUS_TEN_ISO = '2026-10-06T10:10:00.000Z';

describe('order quote draft guards', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot Entwurf Grenzen (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  function quoteCount(): Promise<number> {
    return storedQuotes(reader, a.tenantId).then((quotes) => quotes.length);
  }

  async function earlierQuote(conversation: string): Promise<string> {
    return savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).quote_id;
  }

  async function acknowledgedOfKey(key: string): Promise<readonly boolean[]> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ acknowledged: boolean }>(
        'select acknowledged from orders where idempotency_key = $1',
        [key],
      );
      return res.rows.map((row) => row.acknowledged);
    });
  }

  describe('the acknowledged mark', () => {
    it.each([true, false])(
      'rejects a draft carrying acknowledged: %s as invalid input and supersedes the earlier quote',
      async (value) => {
        const conversation = randomUUID();
        const earlier = await earlierQuote(conversation);
        const before = await quoteCount();
        // Absichtlich ausserhalb des Typs: geprueft wird die Grenze am Befehlseingang.
        const withMark: unknown = { ...pickupDraft([{ dish: a.pizza }]), acknowledged: value };
        const draft = withMark as SavedQuoteDraft;

        expect(await saveQuote(a.tenantId, conversation, draft, at(1))).toEqual({
          ok: false,
          error: 'invalid_input',
        });
        expect(await quoteCount()).toBe(before);
        expect(await orderFromQuote(a.tenantId, earlier, conversation, at(2))).toEqual({
          ok: false,
          error: 'quote_superseded',
        });
      },
    );

    it('creates an order from a quote that is not acknowledged', async () => {
      const conversation = randomUUID();
      const quote = await earlierQuote(conversation);
      createdFromQuote(await orderFromQuote(a.tenantId, quote, conversation, at(1)));
      expect(await acknowledgedOfKey(quoteKey(quote))).toEqual([false]);
    });

    // Eine Zeile, die das Merkmal doch traegt (etwa aus einem Fehler oder von Hand), ist beschaedigt: Der strenge
    // Entwurf laesst das Feld nicht zu.
    it('throws on a stored draft that carries acknowledged: true and creates no order', async () => {
      const conversation = randomUUID();
      const quoteId = randomUUID();
      const draft = { ...pickupDraft([{ dish: a.pizza }]), acknowledged: true };
      await runAsTenant(migrator, a.tenantId, async () => {
        await migrator.query(
          `insert into order_quotes
             (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at)
           values ($1, $2, $3, $4::jsonb, 1200, $5, $6)`,
          [a.tenantId, quoteId, conversation, JSON.stringify(draft), NOON_ISO, NOON_PLUS_TEN_ISO],
        );
      });

      const before = await orderTableCounts(migrator, a.tenantId);

      await expect(orderFromQuote(a.tenantId, quoteId, conversation, at(1))).rejects.toThrow(Error);

      expect(await acknowledgedOfKey(quoteKey(quoteId))).toEqual([]);
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });

    it('keeps the answer to remember the address in the draft', async () => {
      const conversation = randomUUID();
      const draft: SavedQuoteDraft = {
        ...deliveryDraft([{ dish: a.pizza, quantity: 2 }]),
        remember_customer: 'yes',
      };
      const quote = savedQuote(
        await saveQuote(a.tenantId, conversation, draft, TUESDAY_NOON_BERLIN),
      );
      expect((await storedQuote(reader, a.tenantId, quote.quote_id))?.draft).toMatchObject({
        remember_customer: 'yes',
      });
    });
  });

  // Abholen im Raster von 10 Minuten bis 60 Minuten.
  describe('the promised duration', () => {
    it.each([
      ['off the step', 15],
      ['beyond the maximum', 70],
    ] as const)(
      'rejects a duration %s as invalid input and supersedes the earlier quote',
      async (_label, minutes) => {
        const conversation = randomUUID();
        const earlier = await earlierQuote(conversation);
        const before = await quoteCount();

        expect(
          await saveQuote(
            a.tenantId,
            conversation,
            { ...pickupDraft([{ dish: a.pizza }]), confirmed_minutes: minutes },
            at(1),
          ),
        ).toEqual({ ok: false, error: 'invalid_input' });
        expect(await quoteCount()).toBe(before);
        expect(await orderFromQuote(a.tenantId, earlier, conversation, at(2))).toEqual({
          ok: false,
          error: 'quote_superseded',
        });
      },
    );

    it('saves a duration on the step', async () => {
      expect(
        await saveQuote(
          a.tenantId,
          randomUUID(),
          { ...pickupDraft([{ dish: a.pizza }]), confirmed_minutes: 20 },
          TUESDAY_NOON_BERLIN,
        ),
      ).toMatchObject({ ok: true });
    });
  });

  describe('a person exception saved by the voice agent', () => {
    it.each<{ readonly label: string; readonly draft: (f: QuoteFixture) => unknown }>([
      {
        label: 'a waived minimum order',
        draft: (f) => ({ ...deliveryDraft([{ dish: f.small }]), waive_minimum_order: true }),
      },
      {
        label: 'a delivery address without house number',
        draft: (f) => ({
          ...deliveryDraft([{ dish: f.pizza, quantity: 2 }]),
          delivery_address: { street: 'Erfundene Angebotsgasse', postal_code: POSTAL.centre },
        }),
      },
    ])('is invalid input, $label', async ({ draft }) => {
      const before = await quoteCount();
      // Absichtlich ausserhalb des Typs: geprueft wird die Grenze am Befehlseingang.
      const unchecked = draft(a) as SavedQuoteDraft;
      expect(await saveQuote(a.tenantId, randomUUID(), unchecked, TUESDAY_NOON_BERLIN)).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await quoteCount()).toBe(before);
    });
  });

  describe('a person exception saved by a staff member', () => {
    it.each<{ readonly label: string; readonly draft: (f: QuoteFixture) => SavedQuoteDraft }>([
      {
        label: 'a total set by hand',
        draft: (f) => ({ ...pickupDraft([{ dish: f.pizza }]), manual_total_cents: 1000 }),
      },
      {
        label: 'a waived minimum order',
        draft: (f) => ({ ...deliveryDraft([{ dish: f.small }]), waive_minimum_order: true }),
      },
    ])(
      'is invalid input when the voice agent creates the order from it, $label',
      async ({ draft }) => {
        const conversation = randomUUID();
        const quote = savedQuote(
          await saveQuote(a.tenantId, conversation, draft(a), TUESDAY_NOON_BERLIN, STAFF),
        );
        const before = await orderTableCounts(migrator, a.tenantId);

        expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1))).toEqual({
          ok: false,
          error: 'invalid_input',
        });
        expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
        expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(0);
      },
    );
  });
});

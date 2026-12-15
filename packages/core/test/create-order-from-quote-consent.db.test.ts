import { createOrderFromQuote } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  SavedQuoteDraftSchema,
  type RememberCustomerConsent,
  type SavedQuoteDraft,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { customerIdsWithKey } from './helpers/erasure-shop.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  deliveryDraft,
  minutesAfter,
  pickupDraft,
  savedQuote,
  saveQuote,
} from './helpers/stored-quotes.js';

// „Adresse merken?" beim Anlegen aus einem Angebot (ADR 0066 Abschnitt 1, ADR 0074): Die Antwort kommt nach dem
// Vorlesen dazu, mit der Fassung der Frage. Nur „Ja" bei einer Lieferung legt den Eintrag an; „Nein" wird nur
// festgehalten; ohne Antwort wurde nicht gefragt, und es entsteht kein Nachweis. Eine Wiederholung schreibt nichts dazu.
// Laufzeitrolle, erfundene Daten.

describe('createOrderFromQuote — remember the customer', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: QuoteFixture;
  let other: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shop = await seedQuoteFixture(migrator, 'Angebot Einwilligung (erfunden)');
    other = await seedQuoteFixture(migrator, 'Angebot Einwilligung B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const BEFORE = minutesAfter(TUESDAY_NOON_BERLIN, -60 * 24);
  const YES: RememberCustomerConsent = { answer: 'yes', question_version: 2 };
  const NO: RememberCustomerConsent = { answer: 'no', question_version: 2 };

  async function ordered(
    draft: SavedQuoteDraft,
    consent: RememberCustomerConsent | undefined,
    repeatWith?: RememberCustomerConsent,
    keepKnownAddress = false,
  ): Promise<string> {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(shop.tenantId, conversation, draft, TUESDAY_NOON_BERLIN),
    );
    const create = (answer: RememberCustomerConsent | undefined) =>
      withTenant(shop.tenantId, (tx) =>
        createOrderFromQuote(
          tx,
          {
            quote_id: quote.quote_id,
            conversation_ref: conversation,
            actor: 'voice',
            channel: 'voice',
            ...(answer === undefined ? {} : { remember_customer: answer }),
            ...(keepKnownAddress ? { keep_known_address: true } : {}),
          },
          fixedDeps(minutesAfter(TUESDAY_NOON_BERLIN, 1)),
        ),
      );
    const orderId = createdFromQuote(await create(consent)).order_id;
    if (repeatWith !== undefined) {
      expect(createdFromQuote(await create(repeatWith)).order_id).toBe(orderId);
    }
    return orderId;
  }

  async function consentOf(orderId: string): Promise<readonly unknown[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ payload: unknown }>(
        `select payload from order_events where order_id = $1 and type = 'consent.recorded'`,
        [orderId],
      );
      return res.rows.map((row) => row.payload);
    });
  }

  const delivery = (phone: string): SavedQuoteDraft => ({
    ...deliveryDraft([{ dish: shop.pizza, quantity: 2 }]),
    contact_phone: phone,
  });

  it('a yes creates the entry and records the version of the question, once', async () => {
    const orderId = await ordered(delivery('+49 30 23125 731'), YES, NO);
    const ids = await customerIdsWithKey(reader, shop.tenantId, '493023125731');
    expect(ids).toHaveLength(1);
    expect(await consentOf(orderId)).toEqual([
      { question: 'remember_customer', question_version: 2, answer: 'yes', customer_id: ids[0] },
    ]);
    expect(await customerIdsWithKey(reader, other.tenantId, '493023125731')).toEqual([]);
  });

  function orderedAddress() {
    const draft = deliveryDraft([{ dish: shop.pizza }]);
    if (draft.order_type !== 'delivery') throw new Error('Testaufbau: keine Lieferung');
    return draft.delivery_address;
  }

  // Eine Anrufernummer laesst sich faelschen (ADR 0074 B7): Der Aufrufer verlangt, dass eine gemerkte Adresse bleibt.
  describe('keeping the known address', () => {
    async function remember(
      phoneKey: string,
      address: Record<string, string | null>,
      tenantId = shop.tenantId,
      name: string | null = 'Testkunde Bestand (erfunden)',
    ) {
      const id = randomUUID();
      await runAsTenant(migrator, tenantId, () =>
        migrator.query(
          `insert into customers
             (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code, floor,
              city_district, consent_logged_at, created_at, last_order_at)
           values ($1, $2, '+' || $3::text, $3, $8, $4, $5, $6, 'Hinterhaus',
                   $9, $7, $7, $7)`,
          [
            id,
            tenantId,
            phoneKey,
            address['street'],
            address['house_number'],
            address['postal_code'],
            BEFORE,
            name,
            address['city_district'] ?? null,
          ],
        ),
      );
      return id;
    }

    async function entryOf(phoneKey: string, tenantId = shop.tenantId) {
      return runAsTenant(reader, tenantId, async () => {
        const res = await reader.query(
          `select id, name, street, house_number, postal_code, city_district, floor, consent_logged_at,
                  last_order_at
             from customers where phone_key = $1`,
          [phoneKey],
        );
        return res.rows;
      });
    }

    it('leaves another address untouched, and the order belongs to no entry', async () => {
      const known = { street: 'Altgasse (erfunden)', house_number: '1', postal_code: '99901' };
      const id = await remember('493023125735', known);
      const orderId = await ordered(delivery('+49 30 23125 735'), YES, undefined, true);
      expect(await entryOf('493023125735')).toEqual([
        {
          id,
          name: 'Testkunde Bestand (erfunden)',
          ...known,
          city_district: null,
          floor: 'Hinterhaus',
          consent_logged_at: BEFORE,
          last_order_at: BEFORE,
        },
      ]);
      expect(await consentOf(orderId)).toEqual([
        { question: 'remember_customer', question_version: 2, answer: 'yes' },
      ]);
    });

    it('refreshes the same address in any case, and keeps what it knew', async () => {
      const address = orderedAddress();
      const street = String(address.street).toUpperCase();
      const same = {
        street,
        house_number: String(address.house_number),
        postal_code: address.postal_code,
      };
      const id = await remember('493023125736', same);
      const orderId = await ordered(delivery('+49 30 23125 736'), YES, undefined, true);
      const at = minutesAfter(TUESDAY_NOON_BERLIN, 1);
      expect(await entryOf('493023125736')).toEqual([
        {
          id,
          name: 'Testkunde Bestand (erfunden)',
          ...same,
          city_district: null,
          floor: 'Hinterhaus',
          consent_logged_at: at,
          last_order_at: at,
        },
      ]);
      expect(await consentOf(orderId)).toEqual([expect.objectContaining({ customer_id: id })]);
    });

    it('fills an entry without a whole address, and creates a missing one', async () => {
      const address = orderedAddress();
      const now = { street: address.street, house_number: address.house_number };
      await remember('493023125737', { street: null, house_number: null, postal_code: '99901' });
      await ordered(delivery('+49 30 23125 737'), YES, undefined, true);
      expect(await entryOf('493023125737')).toEqual([expect.objectContaining(now)]);
      await ordered(delivery('+49 30 23125 738'), YES, undefined, true);
      expect(await entryOf('493023125738')).toEqual([expect.objectContaining(now)]);
    });

    it('never replaces a known part of an address by another one', async () => {
      const part = { street: 'Altgasse (erfunden)', house_number: null, postal_code: '99901' };
      await remember('493023125740', part);
      await ordered(delivery('+49 30 23125 740'), YES, undefined, true);
      expect(await entryOf('493023125740')).toEqual([
        expect.objectContaining({ ...part, consent_logged_at: BEFORE }),
      ]);
    });

    it.each([
      ['a partial entry', { street: null, house_number: null, postal_code: '99901' }, '744'],
      ['the same address', { street: 'own', house_number: 'own', postal_code: '99901' }, '745'],
      ['an empty entry', { street: null, house_number: null, postal_code: null }, '746'],
    ])('the district of the order wins over an older one at %s', async (_label, known, tail) => {
      const address = { ...orderedAddress(), city_district: 'Testviertel (erfunden)' };
      const entry =
        known.street === null
          ? known
          : {
              ...known,
              street: String(address.street),
              house_number: String(address.house_number),
            };
      await remember(`493023125${tail}`, { ...entry, city_district: 'Altviertel (erfunden)' });
      const draft = SavedQuoteDraftSchema.parse({
        ...delivery(`+49 30 23125 ${tail}`),
        delivery_address: address,
      });
      await ordered(draft, YES, undefined, true);
      // Was die Bestellung nicht nennt, bleibt.
      expect(await entryOf(`493023125${tail}`)).toEqual([
        expect.objectContaining({ ...address, floor: 'Hinterhaus' }),
      ]);
    });

    it('never keeps an old district without its postal code', async () => {
      await remember('493023125747', {
        street: null,
        house_number: null,
        postal_code: null,
        city_district: 'Altviertel (erfunden)',
      });
      await ordered(delivery('+49 30 23125 747'), YES, undefined, true);
      expect(await entryOf('493023125747')).toEqual([
        expect.objectContaining({ ...orderedAddress(), city_district: null }),
      ]);
    });

    it('learns the district of the same address, and no name', async () => {
      const address = { ...orderedAddress(), city_district: 'Testviertel (erfunden)' };
      const same = {
        street: String(address.street),
        house_number: ` ${String(address.house_number)} `,
        postal_code: address.postal_code,
      };
      await remember('493023125741', same, shop.tenantId, null);
      const draft = SavedQuoteDraftSchema.parse({
        ...delivery('+49 30 23125 741'),
        delivery_address: address,
      });
      await ordered(draft, YES, undefined, true);
      expect(await entryOf('493023125741')).toEqual([
        expect.objectContaining({ name: null, city_district: 'Testviertel (erfunden)' }),
      ]);
    });

    it.each([
      ['another', '493023125742', '+49 30 23125 742', 'Altgasse (erfunden)'],
      ['the same', '493023125743', '+49 30 23125 743', undefined],
    ])(
      'with %s address, the entry of the same number at another restaurant plays no part',
      async (_label, key, phone, street) => {
        const address = orderedAddress();
        const own = {
          street: street ?? String(address.street),
          house_number: String(address.house_number),
          postal_code: address.postal_code,
        };
        const foreign = {
          ...own,
          street: street === undefined ? 'Fremdgasse (erfunden)' : String(address.street),
        };
        await remember(key, own);
        await remember(key, foreign, other.tenantId);
        const before = await entryOf(key, other.tenantId);
        await ordered(delivery(phone), YES, undefined, true);
        expect(await entryOf(key, other.tenantId)).toEqual(before);
        const refreshed = street === undefined ? minutesAfter(TUESDAY_NOON_BERLIN, 1) : BEFORE;
        expect(await entryOf(key)).toEqual([
          expect.objectContaining({ ...own, last_order_at: refreshed }),
        ]);
      },
    );

    it('without the wish the new address replaces the old one, as before', async () => {
      const known = { street: 'Altgasse (erfunden)', house_number: '1', postal_code: '99901' };
      await remember('493023125739', known);
      await ordered(delivery('+49 30 23125 739'), YES);
      const address = orderedAddress();
      expect(await entryOf('493023125739')).toEqual([
        expect.objectContaining({ street: address.street }),
      ]);
    });
  });

  it('a no records the answer only', async () => {
    const orderId = await ordered(delivery('+49 30 23125 732'), NO);
    expect(await customerIdsWithKey(reader, shop.tenantId, '493023125732')).toEqual([]);
    expect(await consentOf(orderId)).toEqual([
      { question: 'remember_customer', question_version: 2, answer: 'no' },
    ]);
  });

  it('without an answer nobody was asked', async () => {
    const orderId = await ordered(delivery('+49 30 23125 733'), undefined);
    expect(await customerIdsWithKey(reader, shop.tenantId, '493023125733')).toEqual([]);
    expect(await consentOf(orderId)).toEqual([]);
  });

  it('a pickup remembers nothing, whatever the answer', async () => {
    const orderId = await ordered(
      { ...pickupDraft([{ dish: shop.pizza }]), contact_phone: '+49 30 23125 734' },
      YES,
    );
    expect(await customerIdsWithKey(reader, shop.tenantId, '493023125734')).toEqual([]);
    expect(await consentOf(orderId)).toEqual([]);
  });
});

import { createOrderFromQuote } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { RememberCustomerConsent, SavedQuoteDraft } from '@fluvo/schemas';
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

  const YES: RememberCustomerConsent = { answer: 'yes', question_version: 2 };
  const NO: RememberCustomerConsent = { answer: 'no', question_version: 2 };

  async function ordered(
    draft: SavedQuoteDraft,
    consent: RememberCustomerConsent | undefined,
    repeatWith?: RememberCustomerConsent,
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

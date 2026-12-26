import {
  agentSpecOf,
  buildFallbackSetup,
  buildRetellSetup,
  checkFallbackSetup,
  checkRetellSetup,
  RETELL_TEMPLATE_VERSION,
} from '@fluvo/module-voice';
import type { RetellSharedSetup } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  BASE_URL,
  brokenFallback,
  fallbackSpecWith,
  RESTAURANT_NAME,
  TRANSFER_NUMBER,
} from './helpers/retell-fallback-setup.js';
import { broken } from './helpers/retell-setup.js';

// Was für beide Agenten eines Restaurants gleich gelten muss, prüft eine gemeinsame Sicherheitsliste: Dieselbe verdorbene
// Stelle fällt beim Bestell- wie beim Notfall-Agenten auf, unter demselben Namen. Erfundene Namen, Rufnummern aus dem
// Bereich +49 30 23125 xxx.

const EXPECTED = { restaurantName: RESTAURANT_NAME, transferNumber: TRANSFER_NUMBER };

type Mutation = (setup: RetellSharedSetup) => void;
const bothFindings = (mutate: Mutation) => ({
  order: checkRetellSetup(broken(mutate)),
  fallback: checkFallbackSetup(brokenFallback(mutate), EXPECTED),
});
const startOf = (s: RetellSharedSetup) => {
  const start = s.flow.nodes.find((node) => node.id === s.flow.start_node_id);
  if (start === undefined) throw new Error('Testaufbau: kein Startknoten');
  return start;
};
const inGlobalPrompt =
  (text: string): Mutation =>
  (s) => {
    s.flow.global_prompt = `${s.flow.global_prompt ?? ''} ${text}`;
  };

describe('the safety list both agents share', () => {
  it.each([
    '030.23125.001',
    '030 23125 001',
    '030/23125-001',
    '+49.30.23125.001',
    '+49 30 23125 001',
    '+49 (0)30 23125001',
    '0049.30.23125.001',
    '+493023125001',
  ])('finds the phone number %s in both agents', (number) => {
    const found = bothFindings(inGlobalPrompt(`Rückfragen unter ${number}.`));
    // „49.30“ liest der Bestell-Agent zugleich als Betrag.
    expect(found.order).toContain('phone_number');
    expect(found.fallback).toEqual(['phone_number']);
  });

  it.each([
    'Adventsmenü ab 01.12.2026',
    'Mittagstisch 01.12.-05.12.',
    'Karte 01.12.26 – 05.12.26',
    'Aktion 03.12.2026 4 Gänge',
  ])('takes a date in a name for a date: %s', (name) => {
    expect(
      checkRetellSetup(
        broken((s) => {
          s.agent.boosted_keywords = [name];
        }),
      ),
    ).toEqual([]);
    const fallback = buildFallbackSetup(fallbackSpecWith({ restaurant_name: name }));
    expect(
      checkFallbackSetup(fallback, { restaurantName: name, transferNumber: TRANSFER_NUMBER }),
    ).toEqual([]);
  });

  it.each([
    '030.23.12.50.01',
    '+49.30.23.12.50.01',
    '030 23.12.5001',
    '030.23.12.5.01',
    '03.02.31 25001',
    '03.02.31 25 0 01',
    '030–23125–001',
    '030\u00a023125\u00a0001',
  ])('still finds a phone number that looks like a date: %s', (number) => {
    const found = bothFindings(inGlobalPrompt(`Rückfragen unter ${number}.`));
    expect(found.order).toContain('phone_number');
    expect(found.fallback).toEqual(['phone_number']);
  });

  it.each(['Pizzeria Testa', 'Testkund', 'Teststraße', 'stub.invalid'])(
    'finds the studio test value %s in both agents',
    (value) => {
      expect(bothFindings(inGlobalPrompt(`Probe: ${value}.`))).toEqual({
        order: ['test_value'],
        fallback: ['test_value'],
      });
    },
  );

  it.each<[string, Mutation]>([
    [
      'greeting_interruption',
      (s) => {
        startOf(s).interruption_sensitivity = 0.5;
      },
    ],
    [
      'flex_mode',
      (s) => {
        s.flow.flex_mode = true;
      },
    ],
    [
      'data_storage',
      (s) => {
        s.agent.data_storage_retention_days = 30;
      },
    ],
    [
      'contact_memory',
      (s) => {
        s.agent.contact_memory_config = { enable_read: true, enable_update: false };
      },
    ],
    [
      'transfer_mode',
      (s) => {
        const transfer = s.flow.nodes.find((node) => node.type === 'transfer_call');
        const option = { type: 'cold_transfer', cold_transfer_mode: 'sip_invite' };
        if (transfer !== undefined) {
          transfer.transfer_option = option;
          return;
        }
        s.flow.nodes.push({
          id: 'transfer_probe',
          name: 'Durchstellen (Probe)',
          type: 'transfer_call',
          transfer_option: option,
        });
      },
    ],
    [
      'webhook',
      (s) => {
        s.agent.webhook_events = ['call_ended', 'call_analyzed'];
      },
    ],
    [
      'webhook',
      (s) => {
        s.agent.webhook_url = `${BASE_URL}/api/voice/retell/events?call={{call_id}}`;
      },
    ],
  ])('finds the same broken setting in both agents: %s', (rule, mutate) => {
    const found = bothFindings(mutate);
    expect(found.order).toContain(rule);
    expect(found.fallback).toEqual([rule]);
  });
});

describe('a restaurant with a full stop in its name', () => {
  it.each(['Dr. Döner (erfunden)', 'St. Probe Grill (erfunden)', 'Pizzeria Nr. 1', 'Probe e. V.'])(
    'gets both agents: %s',
    (name) => {
      const order = buildRetellSetup(
        agentSpecOf({
          role: 'order',
          restaurantName: name,
          menuNames: [],
          templateVersion: RETELL_TEMPLATE_VERSION,
          serverBaseUrl: BASE_URL,
        }),
      );
      expect(checkRetellSetup(order)).toEqual([]);
      for (const notice of [false, true]) {
        const fallback = buildFallbackSetup(
          fallbackSpecWith({ restaurant_name: name, privacy_notice: notice }),
        );
        expect(
          checkFallbackSetup(fallback, { restaurantName: name, transferNumber: TRANSFER_NUMBER }),
        ).toEqual([]);
      }
    },
  );

  it('does not hide another sentence behind the name', () => {
    const name = 'Dr. Döner (erfunden)';
    const fallback = buildFallbackSetup(fallbackSpecWith({ restaurant_name: name }));
    const start = startOf(fallback);
    start.instruction = {
      type: 'static_text',
      text: (start.instruction?.text ?? '').replace(
        `${name}. `,
        `${name}. Dieser Anruf wird nicht aufgezeichnet. `,
      ),
    };
    expect(
      checkFallbackSetup(fallback, { restaurantName: name, transferNumber: TRANSFER_NUMBER }),
    ).toEqual(['privacy_notice']);
  });

  it('finds the greeting of another restaurant', () => {
    const fallback = buildFallbackSetup(fallbackSpecWith({ restaurant_name: 'Anderes Lokal' }));
    expect(checkFallbackSetup(fallback, EXPECTED)).toEqual(['greeting']);
  });
});

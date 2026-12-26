import {
  agentSpecOf,
  buildFallbackSetup,
  buildRetellSetup,
  checkFallbackSetup,
  checkRetellSetup,
  fallbackAgentSpecOf,
  RETELL_FALLBACK_TEMPLATE_VERSION,
  RETELL_TEMPLATE_VERSION,
} from '@fluvo/module-voice';
import type { RetellNode, RetellSharedSetup } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  BASE_URL,
  brokenFallback,
  fallbackGreeting,
  nodeById,
  OTHER_NUMBER,
  privacyNotice,
  RESTAURANT_NAME,
  startNodeOf,
  TRANSFER_FAILED,
  TRANSFER_NUMBER,
  validFallbackSetup,
} from './helpers/retell-fallback-setup.js';
import { generated } from './helpers/retell-setup.js';

// Die Prüfliste des Notfall-Agenten: Eine richtige Einrichtung besteht sie, und jede Regel erkennt eine Einrichtung, die
// genau an ihrer Stelle verdorben ist, als einzige Regel. Neu gegenüber dem Bestell-Agenten: genau ein Durchstell-Knoten
// mit genau der hereingereichten zweiten Nummer (`transfer_number_fixed`); außerhalb dieses Knotens bleibt jede
// Rufnummer verboten (`phone_number`). Die Prüfliste des Bestell-Agenten bleibt dabei unverändert geschlossen.
// Erfundene Namen, Rufnummern aus dem Bereich +49 30 23125 xxx.

type Mutation = (setup: RetellSharedSetup) => void;

const EXPECTED = { restaurantName: RESTAURANT_NAME, transferNumber: TRANSFER_NUMBER };
const findings = (mutate: Mutation, restaurantName = RESTAURANT_NAME) =>
  checkFallbackSetup(brokenFallback(mutate), { ...EXPECTED, restaurantName });

const setGreeting =
  (text: string): Mutation =>
  (s) => {
    startNodeOf(s).instruction = { type: 'static_text', text };
  };

const transfer = (s: RetellSharedSetup): RetellNode => nodeById(s, 'transfer');
const failedEnd = (s: RetellSharedSetup): RetellNode => nodeById(s, 'transfer_failed');

const secondTransfer = (number: string): RetellNode => ({
  id: 'transfer_two',
  name: 'Durchstellen zwei',
  type: 'transfer_call',
  transfer_destination: { type: 'predefined', number },
  transfer_option: { type: 'cold_transfer', cold_transfer_mode: 'sip_refer' },
});

describe('checkFallbackSetup', () => {
  describe('passes', () => {
    it('a correct setup written by hand', () => {
      expect(checkFallbackSetup(validFallbackSetup(), EXPECTED)).toEqual([]);
    });

    it('with the fields it has no use for spelled out as empty', () => {
      expect(
        findings((s) => {
          s.flow.tools = [];
          s.flow.global_prompt = '';
          s.flow.default_dynamic_variables = {};
          s.agent.boosted_keywords = [];
        }),
      ).toEqual([]);
    });

    it('with the privacy notice S27 in the greeting', () => {
      expect(
        findings(setGreeting(fallbackGreeting(RESTAURANT_NAME, privacyNotice(RESTAURANT_NAME)))),
      ).toEqual([]);
    });

    it.each(['Pizzeria 1 (erfunden)', 'Euro-Döner (erfunden)', 'Notfall'])(
      'for a restaurant named %s',
      (name) => {
        expect(findings(setGreeting(fallbackGreeting(name)), name)).toEqual([]);
      },
    );

    it('with a shorter maximum duration', () => {
      expect(
        findings((s) => {
          s.agent.max_call_duration_ms = 60_000;
        }),
      ).toEqual([]);
    });
  });

  describe('finds each broken rule, and only that one', () => {
    it.each<[string, Mutation]>([
      ['another first sentence', setGreeting('Hallo, was darf es sein?')],
      [
        'the order greeting S1',
        setGreeting(`KI-Assistent von ${RESTAURANT_NAME}. Was darf es sein?`),
      ],
      [
        'the long greeting of an older template version',
        setGreeting(
          `Hallo, Sie sprechen mit dem KI-Assistenten von ${RESTAURANT_NAME}. Ich kann gerade keine Bestellung aufnehmen und verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an.`,
        ),
      ],
      [
        'S16 with a variable instead of the name',
        setGreeting(fallbackGreeting('{{restaurant_name}}')),
      ],
      [
        'the greeting as a prompt',
        (s) => {
          startNodeOf(s).instruction = {
            type: 'prompt',
            text: fallbackGreeting(RESTAURANT_NAME),
          };
        },
      ],
      [
        'the caller speaking first',
        (s) => {
          s.flow.start_speaker = 'user';
        },
      ],
      [
        'a begin message on the agent',
        (s) => {
          Object.assign(s.agent, { begin_message: 'Hallo!' });
        },
      ],
    ])('greeting — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['greeting']);
    });

    it.each<[string, Mutation]>([
      [
        'interruptible',
        (s) => {
          startNodeOf(s).interruption_sensitivity = 0.5;
        },
      ],
      [
        'without the setting',
        (s) => {
          delete startNodeOf(s).interruption_sensitivity;
        },
      ],
    ])('greeting_interruption — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['greeting_interruption']);
    });

    it('flex_mode', () => {
      expect(
        findings((s) => {
          s.flow.flex_mode = true;
        }),
      ).toEqual(['flex_mode']);
    });

    it.each<[string, Mutation]>([
      [
        'everything stored',
        (s) => {
          s.agent.data_storage_setting = 'everything';
        },
      ],
      [
        'everything but personal data stored',
        (s) => {
          s.agent.data_storage_setting = 'everything_except_pii';
        },
      ],
      [
        'kept for 30 days',
        (s) => {
          s.agent.data_storage_retention_days = 30;
        },
      ],
    ])('data_storage — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['data_storage']);
    });

    it.each<[string, Mutation]>([
      [
        'reading the contact memory',
        (s) => {
          s.agent.contact_memory_config = { enable_read: true, enable_update: false };
        },
      ],
      [
        'updating the contact memory',
        (s) => {
          s.agent.contact_memory_config = { enable_read: false, enable_update: true };
        },
      ],
      [
        'detecting do-not-call numbers',
        (s) => {
          s.agent.enable_dnc_detection = true;
        },
      ],
    ])('contact_memory — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['contact_memory']);
    });

    it.each(['Pizzeria Testa', 'Pizzeria Testa (erfunden)'])(
      'test_value — the studio name %s instead of the real one',
      (name) => {
        expect(findings(setGreeting(fallbackGreeting(name)), name)).toEqual(['test_value']);
      },
    );

    it.each<[string, string]>([
      ['another sentence', 'Wir speichern nichts. '],
      [
        'S27 without its last sentence',
        `Ihre Angaben nutzt ${RESTAURANT_NAME} nur für Ihre Bestellung. `,
      ],
      ['a promise not to record', 'Dieser Anruf wird nicht aufgezeichnet. '],
    ])('privacy_notice — %s', (_label, notice) => {
      expect(findings(setGreeting(fallbackGreeting(RESTAURANT_NAME, notice)))).toEqual([
        'privacy_notice',
      ]);
    });

    it.each<[string, Mutation]>([
      [
        'SIP INVITE',
        (s) => {
          transfer(s).transfer_option = { type: 'cold_transfer', cold_transfer_mode: 'sip_invite' };
        },
      ],
      [
        'no mode, which Retell reads as SIP INVITE',
        (s) => {
          transfer(s).transfer_option = { type: 'cold_transfer' };
        },
      ],
      [
        'a warm transfer',
        (s) => {
          transfer(s).transfer_option = { type: 'warm_transfer' };
        },
      ],
    ])('transfer_mode — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['transfer_mode']);
    });

    it.each<[string, Mutation]>([
      [
        'another number',
        (s) => {
          transfer(s).transfer_destination = { type: 'predefined', number: OTHER_NUMBER };
        },
      ],
      [
        'the number as a variable',
        (s) => {
          transfer(s).transfer_destination = {
            type: 'predefined',
            number: '{{transfer_number}}',
          };
        },
      ],
      [
        'the number in another notation',
        (s) => {
          transfer(s).transfer_destination = { type: 'predefined', number: '+49 30 23125 001' };
        },
      ],
      [
        'no transfer node',
        (s) => {
          s.flow.nodes = s.flow.nodes.filter((n) => n.type !== 'transfer_call');
          startNodeOf(s).skip_response_edge = {
            id: 'e_greeting',
            transition_condition: { type: 'prompt', prompt: 'Skip response' },
            destination_node_id: 'transfer_failed',
          };
        },
      ],
      [
        'a second transfer node with the same number',
        (s) => {
          s.flow.nodes.push(secondTransfer(TRANSFER_NUMBER));
        },
      ],
    ])('transfer_number_fixed — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['transfer_number_fixed']);
    });

    it.each<[string, Mutation]>([
      [
        'in the global prompt',
        (s) => {
          s.flow.global_prompt = 'Im Zweifel an +49 30 23125 004 verweisen.';
        },
      ],
      [
        'in a default value',
        (s) => {
          s.flow.default_dynamic_variables = { zweite_nummer: '+493023125001' };
        },
      ],
      [
        'in the agent settings',
        (s) => {
          s.agent.boosted_keywords = ['030 23125 001'];
        },
      ],
      [
        'in a second, unused node',
        (s) => {
          s.flow.nodes.push({
            id: 'unused',
            name: 'Ungenutzt',
            type: 'conversation',
            instruction: {
              type: 'static_text',
              text: 'Unter 0049-30-23125-001 erreichen Sie uns.',
            },
          });
        },
      ],
    ])('phone_number — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['phone_number']);
    });

    // Das Ende spricht genau S15: Eine Nummer dort verletzt beide Regeln.
    it('phone_number and end_speaks — a number in the closing sentence', () => {
      expect(
        findings((s) => {
          failedEnd(s).instruction = {
            type: 'static_text',
            text: `${TRANSFER_FAILED} Rufen Sie direkt unter 030 23125 001 an.`,
          };
        }),
      ).toEqual(['phone_number', 'end_speaks']);
    });

    it.each<[string, Mutation]>([
      [
        'a custom tool',
        (s) => {
          s.flow.tools = [
            {
              tool_id: 't_probe',
              type: 'custom',
              name: 'check_menu_item',
              url: `${BASE_URL}/api/voice/retell/functions`,
              method: 'POST',
              description: 'Probe',
              parameters: { type: 'object', properties: {} },
              speak_during_execution: false,
              speak_after_execution: false,
              timeout_ms: 4_000,
              max_retry: 0,
            },
          ];
        },
      ],
      [
        'a function node',
        (s) => {
          s.flow.nodes.push({
            id: 'function_probe',
            name: 'Funktion',
            type: 'function',
            tool_id: 't_probe',
          });
        },
      ],
      [
        'a node naming tools',
        (s) => {
          startNodeOf(s).tool_ids = ['t_probe'];
        },
      ],
    ])('no_tools — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['no_tools']);
    });

    // Ohne die Einstellung legt Retell auf, ohne den Satz des Endes zu sprechen; ohne festen Text formuliert ihn das
    // Sprachmodell.
    it.each<[string, Mutation]>([
      [
        'the setting is missing',
        (s) => {
          delete failedEnd(s)['speak_during_execution'];
        },
      ],
      [
        'the setting is off',
        (s) => {
          failedEnd(s)['speak_during_execution'] = false;
        },
      ],
      [
        'a second end without it',
        (s) => {
          s.flow.nodes.push({
            id: 'silent_end',
            name: 'Stummes Ende',
            type: 'end',
            instruction: { type: 'static_text', text: TRANSFER_FAILED },
          });
        },
      ],
      [
        'no end at all',
        (s) => {
          s.flow.nodes = s.flow.nodes.filter((node) => node.type !== 'end');
        },
      ],
      [
        'the model words the sentence',
        (s) => {
          failedEnd(s).instruction = { type: 'prompt', text: TRANSFER_FAILED };
        },
      ],
      [
        'another sentence',
        (s) => {
          failedEnd(s).instruction = { type: 'static_text', text: 'Auf Wiederhören!' };
        },
      ],
      [
        'no sentence at all',
        (s) => {
          delete failedEnd(s).instruction;
        },
      ],
    ])('end_speaks — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['end_speaks']);
    });

    it.each([120_001, 600_000])('max_call_duration — %i ms', (ms) => {
      expect(
        findings((s) => {
          s.agent.max_call_duration_ms = ms;
        }),
      ).toEqual(['max_call_duration']);
    });

    it.each<[string, Mutation]>([
      [
        'transcript updates',
        (s) => {
          s.agent.webhook_events = ['call_ended', 'transcript_updated'];
        },
      ],
      [
        'the analysis after the call',
        (s) => {
          s.agent.webhook_events = ['call_ended', 'call_analyzed'];
        },
      ],
      [
        'analysis data',
        (s) => {
          s.agent.post_call_analysis_data = [{ type: 'string', name: 'anrufer' }];
        },
      ],
      [
        'a placeholder in the address',
        (s) => {
          s.agent.webhook_url = `${BASE_URL}/api/voice/retell/events?call={{call_id}}`;
        },
      ],
    ])('webhook — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['webhook']);
    });
  });

  it('names rules, never the number', () => {
    const found = findings((s) => {
      transfer(s).transfer_destination = { type: 'predefined', number: OTHER_NUMBER };
    });
    expect(found.length).toBeGreaterThan(0);
    expect(JSON.stringify(found)).not.toContain('23125');
  });
});

describe('the order checklist stays closed for numbers', () => {
  // Wächter: Die enge Öffnung gilt nur für den Notfall-Agenten. Eine feste Nummer im Bestell-Agenten bleibt verboten,
  // auch in einem Durchstell-Knoten.
  it('rejects a fixed number in a transfer node of the order agent', () => {
    const setup = structuredClone(generated());
    setup.flow.nodes.push({
      id: 'transfer_probe',
      name: 'Durchstellen (Probe)',
      type: 'transfer_call',
      transfer_destination: { type: 'predefined', number: TRANSFER_NUMBER },
      transfer_option: { type: 'cold_transfer', cold_transfer_mode: 'sip_refer' },
    });
    expect(checkRetellSetup(setup)).toContain('phone_number');
  });
});

describe('both agents of one restaurant, built from the templates', () => {
  const restaurant = 'Osteria Beide (erfunden)';

  it('pass both checklists', () => {
    const order = buildRetellSetup(
      agentSpecOf({
        role: 'order',
        restaurantName: restaurant,
        menuNames: [{ name: 'Pizza Probe (erfunden)', kinds: ['item'] }],
        templateVersion: RETELL_TEMPLATE_VERSION,
        serverBaseUrl: BASE_URL,
      }),
    );
    const fallback = buildFallbackSetup(
      fallbackAgentSpecOf({
        restaurantName: restaurant,
        privacyNotice: false,
        transferNumber: TRANSFER_NUMBER,
        templateVersion: RETELL_FALLBACK_TEMPLATE_VERSION,
        serverBaseUrl: BASE_URL,
      }),
    );
    expect(checkRetellSetup(order)).toEqual([]);
    expect(
      checkFallbackSetup(fallback, { restaurantName: restaurant, transferNumber: TRANSFER_NUMBER }),
    ).toEqual([]);
  });

  it('the fallback setup fails the check against another second number', () => {
    const fallback = buildFallbackSetup(
      fallbackAgentSpecOf({
        restaurantName: restaurant,
        privacyNotice: true,
        transferNumber: TRANSFER_NUMBER,
        templateVersion: RETELL_FALLBACK_TEMPLATE_VERSION,
        serverBaseUrl: BASE_URL,
      }),
    );
    expect(
      checkFallbackSetup(fallback, { restaurantName: restaurant, transferNumber: TRANSFER_NUMBER }),
    ).toEqual([]);
    expect(
      checkFallbackSetup(fallback, { restaurantName: restaurant, transferNumber: OTHER_NUMBER }),
    ).toEqual(['transfer_number_fixed']);
  });
});

import { checkRetellSetup } from '@fluvo/module-voice';
import {
  RETELL_MENU_DISH_PREFIX,
  RETELL_SETUP_LIMITS,
  type AgentSpec,
  type RetellNode,
  type RetellSetup,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  broken,
  edgesOf,
  firstPromptNode,
  generated,
  manyNames,
  PRIVACY_TEXT_RENDERED,
  startNode,
} from './helpers/retell-setup.js';

// Die Prüfliste der Einrichtung (ADR 0068 Punkt 4, Leitplanken R1–R14 des Studios): Die erzeugte Einrichtung besteht
// sie, und jede Regel erkennt eine Einrichtung, die genau an ihrer Stelle verdorben ist — als einzige Regel, damit
// keine Regel sich hinter einer anderen versteckt. Die Liste nennt Regeln, keine Werte. Erfundene Werte; die Rufnummern
// aus dem Bereich +49 30 23125 xxx.

type Mutation = (setup: RetellSetup) => void;

const findings = (mutate: Mutation) => checkRetellSetup(broken(mutate));

const transferNode = (mode: string): RetellNode => ({
  id: 'transfer_probe',
  name: 'Durchstellen (Probe)',
  type: 'transfer_call',
  instruction: { type: 'static_text', text: 'Ich verbinde Sie jetzt mit dem Restaurant.' },
  transfer_destination: { type: 'predefined', number: '{{transfer_number}}' },
  transfer_option: { type: 'cold_transfer', cold_transfer_mode: mode },
});

const addTransfer =
  (mode: string): Mutation =>
  (s) => {
    s.flow.nodes.push(transferNode(mode));
    s.flow.default_dynamic_variables['transfer_number'] = '';
  };

const appendToGlobalPrompt =
  (text: string): Mutation =>
  (s) => {
    s.flow.global_prompt = `${s.flow.global_prompt} ${text}`;
  };

// Auf einer neuen Zeile, nicht angehängt: Der Aufnahme-Prompt endet seit Vorlage v10 mit den Namenszeilen der Karte, die
// die Prüfliste aus ihren Text-Regeln ausblendet; ein Zusatz auf derselben Zeile fiele sonst mit heraus.
const appendToNodePrompt =
  (text: string): Mutation =>
  (s) => {
    const node = firstPromptNode(s.flow);
    node.instruction = { type: 'prompt', text: `${node.instruction?.text ?? ''}\n${text}` };
  };

const sttOf = (s: RetellSetup, id: string) => {
  const config = nodeWith(s, id).custom_stt_config;
  if (config === undefined) throw new Error(`Testaufbau: ${id} ohne eigene Spracherkennung`);
  return config;
};

const nodeWith = (s: RetellSetup, id: string): RetellNode => {
  const node = s.flow.nodes.find((n) => n.id === id);
  if (node === undefined) throw new Error(`Testaufbau: Knoten ${id} fehlt`);
  return node;
};

const toolNamed = (s: RetellSetup, name: string) => {
  const tool = s.flow.tools.find((t) => t.name === name);
  if (tool === undefined) throw new Error(`Testaufbau: Werkzeug ${name} fehlt`);
  return tool;
};

describe('checkRetellSetup', () => {
  describe('passes what the template builds', () => {
    it.each<[string, Partial<AgentSpec>]>([
      ['a small menu', {}],
      ['an empty menu', { menu_names: [] }],
      ['a menu over the keyword limit', { menu_names: manyNames(150) }],
    ])('for %s', (_label, overrides) => {
      expect(checkRetellSetup(generated(overrides))).toEqual([]);
    });

    it('with a transfer node that refers cold by SIP', () => {
      expect(findings(addTransfer('sip_refer'))).toEqual([]);
    });

    it('with a variable Retell fills by itself', () => {
      expect(findings(appendToGlobalPrompt('Jetzt ist {{current_time}}.'))).toEqual([]);
    });

    it('with the privacy notice S27 switched on', () => {
      expect(
        findings((s) => {
          s.flow.default_dynamic_variables['privacy_notice'] = `${PRIVACY_TEXT_RENDERED} `;
        }),
      ).toEqual([]);
    });

    // Eine Prüfung wartet bei Retell mindestens die Frist des Servers (2 s) plus 1 s, damit dessen Übergabe Retell noch
    // erreicht, und höchstens 4 s.
    it.each([3_000, 4_000])('with checks waiting %i ms', (timeoutMs) => {
      expect(
        findings((s) => {
          for (const name of ['check_menu_item', 'validate_address', 'quote_order']) {
            toolNamed(s, name).timeout_ms = timeoutMs;
          }
        }),
      ).toEqual([]);
    });

    it.each(['gpt-6.1-terra', 'gpt-4.1'])('with the model %s from the list', (model) => {
      expect(
        findings((s) => {
          s.flow.model_config.primary.model = model;
        }),
      ).toEqual([]);
    });

    it.each(['Euro-Döner (erfunden)', 'Bestellung', 'Vorlage', '1'])(
      'for a restaurant named %s',
      (restaurantName) => {
        expect(checkRetellSetup(generated({ restaurant_name: restaurantName }))).toEqual([]);
      },
    );
  });

  it('lists each broken rule once, in the fixed order of the rules', () => {
    const found = findings((s) => {
      s.agent.language = 'en-US';
      s.flow.flex_mode = true;
      s.flow.global_prompt = `${s.flow.global_prompt} {{ohne_wert_eins}} {{ohne_wert_zwei}}`;
    });
    expect(found).toEqual(['flex_mode', 'language', 'variable_default']);
  });

  describe('finds each broken rule', () => {
    it.each<[string, Mutation]>([
      [
        'another first sentence',
        (s) => {
          startNode(s.flow).instruction = { type: 'static_text', text: 'Hallo, was darf es sein?' };
        },
      ],
      [
        'S1 as a prompt the model rephrases',
        (s) => {
          const start = startNode(s.flow);
          start.instruction = { type: 'prompt', text: start.instruction?.text ?? '' };
        },
      ],
      [
        'the greeting of an older template',
        (s) => {
          startNode(s.flow).instruction = {
            type: 'static_text',
            text: 'Hallo, Sie sprechen mit dem KI-Assistenten von {{restaurant_name}}. {{privacy_notice}}Was darf es sein?',
          };
        },
      ],
      [
        'the caller speaks first',
        (s) => {
          s.flow.start_speaker = 'user';
        },
      ],
    ])('greeting — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['greeting']);
    });

    it.each<[string, Mutation]>([
      [
        'interruptible',
        (s) => {
          startNode(s.flow).interruption_sensitivity = 0.5;
        },
      ],
      [
        'no setting, so the agent default applies',
        (s) => {
          delete startNode(s.flow).interruption_sensitivity;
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

    it('privacy_notice', () => {
      expect(
        findings((s) => {
          s.flow.default_dynamic_variables['privacy_notice'] = 'Wir speichern alles. ';
        }),
      ).toEqual(['privacy_notice']);
    });

    it.each<[string, Mutation]>([
      [
        'another answer',
        (s) => {
          s.flow.default_dynamic_variables['privacy_answer'] = 'Wir speichern nichts.';
        },
      ],
      [
        'the notice with its trailing space',
        (s) => {
          s.flow.default_dynamic_variables['privacy_answer'] = `${PRIVACY_TEXT_RENDERED} `;
        },
      ],
      // Ohne Text sagte der Prompt „sag wörtlich: „““, und die KI antwortete frei (Leitplanke P10).
      [
        'an empty answer',
        (s) => {
          s.flow.default_dynamic_variables['privacy_answer'] = '';
        },
      ],
    ])('privacy_answer — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['privacy_answer']);
    });

    it('transfer_mode', () => {
      expect(findings(addTransfer('sip_invite'))).toEqual(['transfer_mode']);
    });

    it.each<[string, Mutation]>([
      [
        'a server sentence spoken right before the end',
        (s) => {
          const end = s.flow.nodes.find((node) => node.type === 'end');
          if (end === undefined) throw new Error('Testaufbau: kein Endknoten');
          s.flow.nodes.push({
            id: 'hint_probe',
            name: 'Server-Hinweis (Probe)',
            type: 'conversation',
            instruction: { type: 'static_text', text: '{{quote_say}}' },
            skip_response_edge: {
              id: 'e_hint_probe',
              transition_condition: { type: 'prompt', prompt: 'Skip response' },
              destination_node_id: end.id,
            },
          });
        },
      ],
      [
        'an end that promises to connect',
        (s) => {
          const end = s.flow.nodes.find((node) => node.type === 'end');
          if (end === undefined) throw new Error('Testaufbau: kein Endknoten');
          end.instruction = {
            type: 'static_text',
            text: 'Ich verbinde Sie mit dem Restaurant. Auf Wiederhören!',
          };
        },
      ],
      [
        'a prompt that reads every server sentence aloud',
        (s) => {
          firstPromptNode(s.flow).instruction = {
            type: 'prompt',
            text: 'Prüf jedes Gericht. Sag den Satz aus say wörtlich.',
          };
        },
      ],
      [
        'a server sentence reached on any answer, a handover included',
        (s) => {
          const hint = s.flow.nodes.find(
            (node) => node.type === 'conversation' && node.instruction?.text === '{{quote_say}}',
          );
          const branch = s.flow.nodes.find((node) => node.type === 'branch');
          if (hint === undefined || branch?.else_edge === undefined) {
            throw new Error('Testaufbau: Hinweis oder Verzweigung fehlt');
          }
          branch.else_edge.destination_node_id = hint.id;
        },
      ],
    ])('handover_promise — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['handover_promise']);
    });

    it.each<[string, Mutation]>([
      [
        'a looser storage setting',
        (s) => {
          s.agent.data_storage_setting = 'everything_except_pii';
        },
      ],
      [
        'a longer retention',
        (s) => {
          s.agent.data_storage_retention_days = 30;
        },
      ],
    ])('data_storage — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['data_storage']);
    });

    it.each<[string, Mutation]>([
      [
        'memory read',
        (s) => {
          s.agent.contact_memory_config.enable_read = true;
        },
      ],
      [
        'memory update',
        (s) => {
          s.agent.contact_memory_config.enable_update = true;
        },
      ],
      [
        'DNC detection',
        (s) => {
          s.agent.enable_dnc_detection = true;
        },
      ],
    ])('contact_memory — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['contact_memory']);
    });

    it('max_call_duration', () => {
      expect(
        findings((s) => {
          s.agent.max_call_duration_ms = 3_600_000;
        }),
      ).toEqual(['max_call_duration']);
    });

    it.each<[string, Mutation]>([
      [
        'ten minutes of silence',
        (s) => {
          s.agent.end_call_after_silence_ms = 600_000;
        },
      ],
      [
        'more reminders',
        (s) => {
          s.agent.reminder_max_count = 5;
        },
      ],
      [
        'a later reminder',
        (s) => {
          s.agent.reminder_trigger_ms = 60_000;
        },
      ],
    ])('silence — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['silence']);
    });

    it.each<[string, Mutation]>([
      [
        'another path',
        (s) => {
          toolNamed(s, 'check_menu_item').url = 'https://fluvo-test.invalid/api/voice/retell/check';
        },
      ],
      [
        'another host',
        (s) => {
          toolNamed(s, 'check_menu_item').url = 'https://fremd.invalid/api/voice/retell/functions';
        },
      ],
      [
        'arguments at the root, without the signed call',
        (s) => {
          toolNamed(s, 'quote_order').args_at_root = true;
        },
      ],
      [
        'GET instead of POST',
        (s) => {
          toolNamed(s, 'validate_address').method = 'GET';
        },
      ],
    ])('function_endpoint — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['function_endpoint']);
    });

    it('function_unknown', () => {
      expect(
        findings((s) => {
          toolNamed(s, 'validate_address').name = 'grant_discount';
        }),
      ).toEqual(['function_unknown']);
    });

    it.each<[string, Mutation]>([
      [
        'the Retell default of two minutes',
        (s) => {
          toolNamed(s, 'check_menu_item').timeout_ms = 120_000;
        },
      ],
      [
        'longer than the adapter allows',
        (s) => {
          toolNamed(s, 'quote_order').timeout_ms = 6_000;
        },
      ],
      [
        'a retry on a check',
        (s) => {
          toolNamed(s, 'validate_address').max_retry = 2;
        },
      ],
      [
        'a check giving up before the deadline of the server plus 1 s',
        (s) => {
          toolNamed(s, 'check_menu_item').timeout_ms = 2_999;
        },
      ],
      [
        'a check giving up after 1 s',
        (s) => {
          toolNamed(s, 'validate_address').timeout_ms = 1_000;
        },
      ],
    ])('function_timeout — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['function_timeout']);
    });

    it('guardrails', () => {
      expect(
        findings((s) => {
          s.agent.guardrail_config.input_topics = [];
        }),
      ).toEqual(['guardrails']);
    });

    it.each<[string, Mutation]>([
      [
        'call_started on top',
        (s) => {
          s.agent.webhook_events = ['call_started', 'call_ended'];
        },
      ],
      [
        'the transcript while talking',
        (s) => {
          s.agent.webhook_events = ['call_ended', 'transcript_updated'];
        },
      ],
      [
        'the analysis afterwards',
        (s) => {
          s.agent.webhook_events = ['call_ended', 'call_analyzed'];
        },
      ],
      [
        'a placeholder in the address',
        (s) => {
          s.agent.webhook_url = `${s.agent.webhook_url}?call={{call_id}}`;
        },
      ],
      [
        'the functions path as address',
        (s) => {
          s.agent.webhook_url = 'https://fluvo-test.invalid/api/voice/retell/functions';
        },
      ],
      [
        'post-call analysis',
        (s) => {
          s.agent.post_call_analysis_data = [{ type: 'string', name: 'summary' }];
        },
      ],
    ])('webhook — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['webhook']);
    });

    it('transfer_number_scope', () => {
      expect(
        findings((s) => {
          appendToGlobalPrompt('Durchgestellt wird an {{transfer_number}}.')(s);
          s.flow.default_dynamic_variables['transfer_number'] = '';
        }),
      ).toEqual(['transfer_number_scope']);
    });

    it.each<[string, Mutation]>([
      [
        'too many words at the agent',
        (s) => {
          s.agent.boosted_keywords = manyNames(101);
        },
      ],
      [
        'too many words at a node',
        (s) => {
          startNode(s.flow).boosted_keywords = manyNames(101);
        },
      ],
      [
        'a placeholder as a word',
        (s) => {
          s.agent.boosted_keywords = [...s.agent.boosted_keywords.slice(0, 5), '{{call_id}}'];
        },
      ],
    ])('boosted_keywords — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['boosted_keywords']);
    });

    // Die Namen der Karte stehen als Daten im Aufnahme-Knoten. Eine geschweifte Klammer darin ergäbe eine Retell-Variable;
    // im globalen Prompt stünden sie bei jedem Knoten (ADR 0068 Nachtrag 2026-12-23).
    it.each<[string, Mutation]>([
      [
        'a brace in a name line',
        (s) => {
          const take = nodeWith(s, 'take');
          take.instruction = {
            type: 'prompt',
            text: (take.instruction?.text ?? '').replace(
              RETELL_MENU_DISH_PREFIX,
              `${RETELL_MENU_DISH_PREFIX}Klammer{ `,
            ),
          };
        },
      ],
      [
        'the name list in the global prompt',
        appendToGlobalPrompt(`\n${RETELL_MENU_DISH_PREFIX}Pizza Extra (erfunden)`),
      ],
      [
        'the name list in another node than the order-taking one',
        (s) => {
          const delivery = nodeWith(s, 'delivery');
          delivery.instruction = {
            type: 'prompt',
            text: `${delivery.instruction?.text ?? ''}\n${RETELL_MENU_DISH_PREFIX}Pizza Extra (erfunden)`,
          };
        },
      ],
    ])('menu_names — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['menu_names']);
    });

    it('language', () => {
      expect(
        findings((s) => {
          s.agent.language = 'en-US';
        }),
      ).toEqual(['language']);
    });

    // Nur Text-Modelle aus der festen Liste der Vorlage; Speech-to-Speech und Duplex scheiden aus (ADR 0068).
    it.each<[string, Mutation]>([
      [
        'a model outside the list',
        (s) => {
          s.flow.model_config.primary.model = 'gpt-5';
        },
      ],
      [
        'a smaller variant of a model in the list',
        (s) => {
          s.flow.model_config.primary.model = 'gpt-4.1-mini';
        },
      ],
      [
        'a speech-to-speech model',
        (s) => {
          s.flow.model_config.type = 's2s';
          s.flow.model_config.primary.model = 'gpt-realtime';
        },
      ],
      [
        'a model of the list run as speech-to-speech',
        (s) => {
          s.flow.model_config.type = 's2s';
        },
      ],
      [
        'a model of the list run as duplex',
        (s) => {
          s.flow.model_config.type = 'duplex';
        },
      ],
    ])('model — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['model']);
    });

    it.each<[string, Mutation]>([
      ['digits with the euro sign', appendToGlobalPrompt('Die Pizza Probe kostet 8,50 €.')],
      ['digits with EUR', appendToGlobalPrompt('Die Lieferung kostet 2.50 EUR.')],
      ['an amount in words', appendToGlobalPrompt('Die Cola kostet zwei Euro fünfzig.')],
      ['an amount in a node prompt', appendToNodePrompt('Extra Käse kostet 12 Euro.')],
      ['digits without a currency', appendToGlobalPrompt('Die Pizza Probe kostet 8,50.')],
      ['digits with a point', appendToGlobalPrompt('Die Lieferung kostet 2.50.')],
      ['Swiss francs', appendToGlobalPrompt('Die Cola kostet 4 CHF.')],
    ])('price_in_text — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['price_in_text']);
    });

    it.each<[string, Mutation]>([
      ['in the global prompt', appendToGlobalPrompt('Heute gilt {{rabatt_heute}}.')],
      ['in a node prompt', appendToNodePrompt('{{ohne_standardwert}}')],
    ])('variable_default — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['variable_default']);
    });

    it.each<[string, Mutation]>([
      [
        'the studio restaurant',
        (s) => {
          s.flow.default_dynamic_variables['restaurant_name'] = 'Pizzeria Testa';
        },
      ],
      ['the studio street', appendToGlobalPrompt('Wir liefern auch in die Teststraße.')],
    ])('test_value — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['test_value']);
    });

    it.each<[string, Mutation]>([
      [
        'as a default',
        (s) => {
          s.flow.default_dynamic_variables['zweite_nummer'] = '+493023125000';
        },
      ],
      ['in a prompt', appendToGlobalPrompt('Rückfragen unter 030 23125 001.')],
      ['international with spaces', appendToGlobalPrompt('Rückfragen unter +49 30 23125 001.')],
      ['with a double zero', appendToGlobalPrompt('Rückfragen unter 0049 30 23125 001.')],
      ['with hyphens', appendToGlobalPrompt('Rückfragen unter +49-30-23125-001.')],
      [
        'with the trunk zero in brackets',
        appendToGlobalPrompt('Rückfragen unter +49 (0)30 23125001.'),
      ],
    ])('phone_number — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['phone_number']);
    });

    it('code_node', () => {
      expect(
        findings((s) => {
          s.flow.nodes.push({ id: 'code_probe', name: 'Code (Probe)', type: 'code' });
        }),
      ).toEqual(['code_node']);
    });

    it.each<[string, Mutation]>([
      [
        'an edge to a missing node',
        (s) => {
          const edge = s.flow.nodes.flatMap(edgesOf)[0];
          if (edge === undefined) throw new Error('Testaufbau: keine Kante');
          edge.destination_node_id = 'fehlt';
        },
      ],
      [
        'a missing tool',
        (s) => {
          s.flow.nodes.push({
            id: 'tool_probe',
            name: 'Werkzeug (Probe)',
            type: 'subagent',
            instruction: { type: 'prompt', text: 'Prüfe das Gericht.' },
            tool_ids: ['t_fehlt'],
          });
        },
      ],
      [
        'a node id twice',
        (s) => {
          const start = startNode(s.flow);
          s.flow.nodes.push({ ...structuredClone(start), name: 'Kopie (Probe)' });
        },
      ],
      // Unter einer Kennung zweier Werkzeuge stünde nicht fest, welches ein Knoten ruft; die Prüfliste sähe womöglich ein
      // anderes als Retell.
      [
        'a tool id twice',
        (s) => {
          s.flow.tools.push(structuredClone(toolNamed(s, 'check_menu_item')));
        },
      ],
      [
        'two different tools under one id',
        (s) => {
          const check = toolNamed(s, 'check_menu_item');
          toolNamed(s, 'validate_address').tool_id = check.tool_id;
          for (const node of s.flow.nodes) {
            if (node.tool_ids !== undefined) node.tool_ids = [check.tool_id];
          }
        },
      ],
    ])('dangling_reference — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['dangling_reference']);
    });

    // Pausen des Gastes: feste Wartezeit nur in den beiden Knoten, in denen er Bestellung, Namen und Adresse sagt, sonst
    // nirgends, auch nicht für den ganzen Agenten; dazu die Anpassung an sein Tempo.
    it.each<[string, Mutation]>([
      [
        'no wait in the order round',
        (s) => {
          delete nodeWith(s, 'take').responsiveness;
        },
      ],
      [
        'a wait of 1, so none, in the delivery step',
        (s) => {
          nodeWith(s, 'delivery').responsiveness = 1;
        },
      ],
      [
        'no wait when the server asks for the name or the street',
        (s) => {
          delete nodeWith(s, 'quote_ask').responsiveness;
        },
      ],
      [
        'a wait in a further subagent',
        (s) => {
          s.flow.nodes.push({
            id: 'subagent_probe',
            name: 'Unteragent (Probe)',
            type: 'subagent',
            instruction: { type: 'prompt', text: 'Frag nach dem Wunsch des Gastes.' },
            responsiveness: RETELL_SETUP_LIMITS.listeningResponsiveness,
          });
        },
      ],
      [
        'a speech recognition mode at the agent',
        (s) => {
          s.agent.stt_mode = 'accurate';
        },
      ],
      [
        'the long pause for the whole agent',
        (s) => {
          s.agent.stt_mode = 'custom';
          s.agent.custom_stt_config = structuredClone(nodeWith(s, 'take').custom_stt_config);
        },
      ],
      [
        'another speech recognition mode in the order round',
        (s) => {
          nodeWith(s, 'take').stt_mode = 'accurate';
        },
      ],
      [
        'the default speech recognition in the order round',
        (s) => {
          delete nodeWith(s, 'take').stt_mode;
          delete nodeWith(s, 'take').custom_stt_config;
        },
      ],
      [
        'another provider of speech recognition',
        (s) => {
          sttOf(s, 'take').provider = 'soniox';
        },
      ],
      [
        'another model of speech recognition',
        (s) => {
          sttOf(s, 'delivery').model = 'stt-rt-v6';
        },
      ],
      [
        'no fixed model of speech recognition',
        (s) => {
          delete sttOf(s, 'delivery').model;
        },
      ],
      [
        'a shorter pause than the template sets',
        (s) => {
          sttOf(s, 'start').endpointing_ms = 100;
        },
      ],
      [
        'the long pause where the guest only says yes or no',
        (s) => {
          const summary = nodeWith(s, 'summary');
          summary.stt_mode = 'custom';
          summary.custom_stt_config = structuredClone(sttOf(s, 'take'));
        },
      ],
      [
        'an own speech recognition setting in a node with a fixed sentence',
        (s) => {
          nodeWith(s, 'summary').custom_stt_config = { provider: 'azure', endpointing_ms: 1500 };
        },
      ],
      [
        'a longer wait than the template sets',
        (s) => {
          nodeWith(s, 'take').responsiveness = 0.5;
        },
      ],
      [
        'a wait at the greeting',
        (s) => {
          startNode(s.flow).responsiveness = RETELL_SETUP_LIMITS.listeningResponsiveness;
        },
      ],
      [
        'a wait before the summary is read',
        (s) => {
          nodeWith(s, 'summary').responsiveness = RETELL_SETUP_LIMITS.listeningResponsiveness;
        },
      ],
      [
        'a fixed wait for the whole agent',
        (s) => {
          s.agent.responsiveness = RETELL_SETUP_LIMITS.listeningResponsiveness;
        },
      ],
      [
        'no adjustment to the pace of the guest',
        (s) => {
          s.agent.enable_dynamic_responsiveness = false;
        },
      ],
      [
        'the adjustment left to the default of Retell',
        (s) => {
          Reflect.deleteProperty(s.agent, 'enable_dynamic_responsiveness');
        },
      ],
    ])('turn_taking — %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['turn_taking']);
    });

    it('agent_name', () => {
      expect(
        findings((s) => {
          s.agent.agent_name = 'Trattoria Probe (erfunden) Bestellung';
        }),
      ).toEqual(['agent_name']);
    });
  });

  // `create_order` legt die Bestellung an und braucht mehr Zeit als eine Prüfung. Bei unklarem Ausgang antwortet der
  // Server 503; genau eine Wiederholung bei Retell holt dann die Bestellung oder legt sie an (ADR 0070 Punkt 4). Retell
  // wiederholt nur mit `max_retry` > 0, und die Wartezeit gilt je Versuch. Die Prüf-Funktionen bleiben bei 4 s ohne
  // Wiederholung. Die Vorlage bringt `create_order` mit; geändert werden nur seine Grenzen.
  describe('limits per function', () => {
    const createOrderLimits =
      (timeoutMs: number, maxRetry: number): Mutation =>
      (s) => {
        const tool = toolNamed(s, 'create_order');
        tool.timeout_ms = timeoutMs;
        tool.max_retry = maxRetry;
      };

    it('passes create_order with 8 s and exactly one retry', () => {
      expect(findings(createOrderLimits(8_000, 1))).toEqual([]);
    });

    it.each<[string, number, number]>([
      ['the 4 s of a check, without retry', 4_000, 0],
      ['8 s without retry', 8_000, 0],
      ['8 s with two retries', 8_000, 2],
      ['9 s with one retry', 9_000, 1],
      ['just over 8 s with one retry', 8_001, 1],
    ])('rejects create_order with %s as function_timeout only', (_label, timeoutMs, maxRetry) => {
      expect(findings(createOrderLimits(timeoutMs, maxRetry))).toEqual(['function_timeout']);
    });

    it.each(['check_menu_item', 'validate_address', 'quote_order'])(
      'rejects %s with the 8 s and the retry of create_order',
      (name) => {
        expect(
          findings((s) => {
            createOrderLimits(8_000, 1)(s);
            const check = toolNamed(s, name);
            check.timeout_ms = 8_000;
            check.max_retry = 1;
          }),
        ).toEqual(['function_timeout']);
      },
    );

    it('rejects a check with one retry even within 4 s', () => {
      expect(
        findings((s) => {
          createOrderLimits(8_000, 1)(s);
          toolNamed(s, 'check_menu_item').max_retry = 1;
        }),
      ).toEqual(['function_timeout']);
    });
  });
});

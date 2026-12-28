import {
  buildRetellSetup,
  checkAnswerBySchema,
  checkRetellSetup,
  createCallRepeats,
  handleFunctionCall,
  menuNamesLeftOut,
  RETELL_MODEL,
  RETELL_TEMPLATE_VERSION,
  type EscalationRequest,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  CheckMenuItemArgsSchema,
  compareMenuNames,
  OrderCheckAnswerSchema,
  QuoteOrderArgsSchema,
  RETELL_HANDOVER_TEXTS,
  RETELL_HANDOVER_VARIABLES,
  RETELL_MAX_BOOSTED_KEYWORDS,
  RETELL_MENU_DISH_PREFIX,
  RETELL_MENU_NAMES_PROMPT_MAX_CHARS,
  RETELL_MENU_SIZE_PREFIX,
  RETELL_ORDER_RESPONSE_VARIABLES,
  RETELL_ORDER_VARIABLES,
  RETELL_QUOTE_OUTCOME_FIELDS,
  RETELL_QUOTE_PART_FIELDS,
  RETELL_QUOTE_VARIABLE_FIELDS,
  RETELL_QUOTE_VARIABLES,
  RETELL_MODELS,
  RETELL_SETUP_LIMITS,
  RetellCreateOrderParametersSchema,
  RetellHandoverParametersSchema,
  RetellModelSchema,
  RetellSetupSchema,
  type RetellCustomTool,
  type RetellFlow,
  type RetellNode,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { NODE, TICKET_NODES } from './helpers/retell-create-order.js';
import {
  BASE_URL,
  DISH_NAMES,
  edgesOf,
  GREETING,
  generated,
  manyNames,
  RESTAURANT_NAME,
  RETELL_BUILTIN_VARIABLES,
  SIZE_NAMES,
  specWith,
  startNode,
  stringsOf,
} from './helpers/retell-setup.js';

// Die Vorlage im Retell-Adapter (ADR 0068 Punkt 1): aus einer `AgentSpec` die Einrichtung als Daten, Ablauf nach
// Variante A des Studios. Geprüft werden Regeln, nicht Wortlaute — außer der KI-Ansage S1, die wörtlich und als erster
// Satz kommt ([FEST 14]). Herkunft der Werte: Leitplanken R1–R14 (`retell-ai/flow/bestellung/leitplanken.md`),
// Fristen aus `funktionen.md` §1, Modell nach E31 und E32. Erfundene Namen, Server unter `.invalid`.

// R8 und `funktionen.md` §1: die drei Prüf-Funktionen mit 4 s und ohne Wiederholung, `create_order` mit 8 s und genau
// einer Wiederholung (ADR 0070 Punkt 4), die Übergabe mit 4 s und genau einer Wiederholung (ADR 0074): Der Zettel
// entsteht je Gespräch höchstens einmal. Die gemerkte Adresse (`get_customer_by_phone`) bietet die Vorlage nicht an.
const FUNCTION_LIMITS: Readonly<Record<string, { timeout_ms: number; max_retry: number }>> = {
  check_menu_item: { timeout_ms: 4000, max_retry: 0 },
  validate_address: { timeout_ms: 4000, max_retry: 0 },
  quote_order: { timeout_ms: 4000, max_retry: 0 },
  create_order: { timeout_ms: 8000, max_retry: 1 },
  escalate_to_human: { timeout_ms: 4000, max_retry: 1 },
};

const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function render(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(VARIABLE, (_match, name: string) => values[name] ?? `{{${name}}}`);
}

// Ein Testdoppel des Kerns, das nur den Rückruf-Zettel kennt.
function ticketPort(opened: (request: EscalationRequest) => void): OrderCheckPort {
  const refuse = async (): Promise<never> => {
    throw new Error('not expected here');
  };
  return {
    checkMenuItem: refuse,
    isRestaurantPhone: refuse,
    expectsContactName: refuse,
    checkDeliveryAddress: refuse,
    checkOpeningState: refuse,
    findKnownCustomer: refuse,
    saveQuote: refuse,
    supersedeQuotes: refuse,
    createOrder: refuse,
    openCallbackTicket: async (request) => {
      opened(request);
      return {
        outcome: 'ticket_opened',
        has_callback_number: true,
        created: true,
        number_added: false,
        resolved: false,
        dropped_count: 0,
      };
    },
  };
}

describe('buildRetellSetup', () => {
  it('yields a setup in the shape of the schema', () => {
    const setup = generated();
    expect(RetellSetupSchema.parse(setup)).toEqual(setup);
  });

  it('is pure: the same spec yields the same setup and stays untouched', () => {
    const spec = specWith();
    const copy = structuredClone(spec);
    expect(buildRetellSetup(spec)).toEqual(buildRetellSetup(copy));
    expect(spec).toEqual(copy);
  });

  it('refuses a spec made for another template version', () => {
    expect(() => generated()).not.toThrow();
    expect(() => generated({ template_version: RETELL_TEMPLATE_VERSION + 1 })).toThrow();
  });

  describe('the AI disclosure S1 (R1)', () => {
    it('is the first sentence, spoken by the agent, word for word', () => {
      const { flow } = generated();
      expect(flow.start_speaker).toBe('agent');
      const start = startNode(flow);
      expect(start.type).toBe('conversation');
      expect(start.instruction).toEqual({ type: 'static_text', text: GREETING });
    });

    it('starts with the AI hint and the restaurant name when the defaults are filled in', () => {
      const { flow } = generated();
      const spoken = render(
        startNode(flow).instruction?.text ?? '',
        flow.default_dynamic_variables,
      );
      expect(spoken).toMatch(/^KI-Assistent von Trattoria Probe \(erfunden\)\. /);
      expect(spoken.endsWith('Was darf es sein?')).toBe(true);
      expect(flow.default_dynamic_variables['restaurant_name']).toBe(RESTAURANT_NAME);
    });

    it('cannot be interrupted, and no flex mode merges it into a prompt', () => {
      const { flow } = generated();
      expect(startNode(flow).interruption_sensitivity).toBe(0);
      expect(flow.flex_mode).toBe(false);
    });

    it('is not replaced by a begin message of the agent', () => {
      const { agent } = generated();
      expect(agent).not.toHaveProperty('begin_message');
    });
  });

  it('stores the least data Retell allows, for the shortest time (R4)', () => {
    const { agent } = generated();
    expect(agent.data_storage_setting).toBe('basic_attributes_only');
    expect(agent.data_storage_retention_days).toBe(1);
  });

  it('switches off contact memory and DNC detection (R5)', () => {
    const { agent } = generated();
    expect(agent.contact_memory_config).toEqual({ enable_read: false, enable_update: false });
    expect(agent.enable_dnc_detection).toBe(false);
  });

  it('caps the call at ten minutes and ends after half a minute of silence (R6, R7)', () => {
    const { agent } = generated();
    expect(agent.max_call_duration_ms).toBe(600_000);
    expect(agent.reminder_trigger_ms).toBe(10_000);
    expect(agent.reminder_max_count).toBe(2);
    expect(agent.end_call_after_silence_ms).toBe(30_000);
  });

  it('sets the guardrails (R11)', () => {
    const { agent } = generated();
    expect(agent.guardrail_config.input_topics).toContain('platform_integrity_jailbreaking');
    expect(agent.guardrail_config.output_topics).toEqual(
      expect.arrayContaining([
        'regulated_professional_advice',
        'harassment',
        'child_safety_and_exploitation',
      ]),
    );
  });

  it('sends only call_ended to the fixed events address, without a placeholder (R12)', () => {
    const { agent } = generated();
    expect(agent.webhook_url).toBe(`${BASE_URL}/api/voice/retell/events`);
    expect(agent.webhook_events).toEqual(['call_ended']);
    expect(agent.post_call_analysis_data ?? []).toEqual([]);
  });

  it('speaks German', () => {
    expect(generated().agent.language).toBe('de-DE');
  });

  describe('the language model', () => {
    // Die Vorlage nimmt ihr Modell aus einer festen Liste erlaubter Text-Modelle (`cascading`), Standard
    // `gpt-6.1-terra`, `gpt-4.1` als geprüfter Rückweg (ADR 0068).
    it('takes it from a fixed list of text models, with gpt-6.1-terra as the default', () => {
      expect([...RETELL_MODELS]).toEqual(['gpt-6.1-terra', 'gpt-4.1']);
      expect(RetellModelSchema.options).toEqual([...RETELL_MODELS]);
      expect(RETELL_SETUP_LIMITS.model).toBe('gpt-6.1-terra');
      expect(RetellModelSchema.safeParse(RETELL_SETUP_LIMITS.model).success).toBe(true);
      expect(RETELL_MODEL).toBe(RETELL_SETUP_LIMITS.model);
    });

    it('accepts no model outside the list', () => {
      for (const model of ['gpt-5', 'gpt-4.1-mini', 'gpt-realtime', '']) {
        expect(RetellModelSchema.safeParse(model).success).toBe(false);
      }
    });

    it('sets the default as a cascading text model, at temperature 0', () => {
      expect(generated().flow.model_config).toEqual({
        type: 'cascading',
        primary: { model: 'gpt-6.1-terra' },
        temperature: 0,
      });
    });

    // Retell schaltet die alten Modellfelder ab; gesendet wird das Sprachmodell nur in `model_config.primary.model`. Das
    // Modell der Spracherkennung (`custom_stt_config.model`) ist ein anderes Feld.
    it('sends none of the old model fields, at no depth of flow or agent', () => {
      const LEGACY = new Set([
        'model',
        'model_choice',
        'model_temperature',
        's2s_model',
        'backup_model',
      ]);
      const found: string[] = [];
      const walk = (value: unknown, path: string): void => {
        if (Array.isArray(value)) {
          value.forEach((item, i) => {
            walk(item, `${path}[${String(i)}]`);
          });
          return;
        }
        if (typeof value !== 'object' || value === null) return;
        for (const [key, inner] of Object.entries(value)) {
          const at = `${path}.${key}`;
          const isCurrent =
            at === 'flow.model_config.primary.model' || at.endsWith('.custom_stt_config.model');
          if (LEGACY.has(key) && !isCurrent) found.push(at);
          walk(inner, at);
        }
      };
      const { flow, agent } = generated();
      walk(flow, 'flow');
      walk(agent, 'agent');
      expect(found).toEqual([]);
    });
  });

  describe('functions', () => {
    it('offers the three checks of the server, create_order and the handover, each at the one functions address', () => {
      const { tools } = generated().flow;
      expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(FUNCTION_LIMITS).sort());
      for (const tool of tools) {
        expect(tool.type).toBe('custom');
        expect(tool.url).toBe(`${BASE_URL}/api/voice/retell/functions`);
        expect(tool.method).toBe('POST');
        // Ohne `args_at_root` legt Retell das signierte `call` bei; daraus liest der Server Restaurant und Anruf.
        expect(tool.args_at_root).not.toBe(true);
      }
    });

    it('waits as long as R8 says', () => {
      for (const tool of generated().flow.tools) {
        const limits = FUNCTION_LIMITS[tool.name];
        expect(limits).toBeDefined();
        expect({ timeout_ms: tool.timeout_ms, max_retry: tool.max_retry }).toEqual(limits);
      }
    });

    it('lets every node call only tools of the flow', () => {
      const { flow } = generated();
      const ids = new Set(flow.tools.map((tool) => tool.tool_id));
      for (const node of flow.nodes) {
        for (const id of [
          ...(node.tool_ids ?? []),
          ...(node.tool_id === undefined ? [] : [node.tool_id]),
        ]) {
          expect(ids.has(id)).toBe(true);
        }
      }
    });
  });

  describe('boosted keywords (R14)', () => {
    const lists = (setup: ReturnType<typeof generated>): string[][] => [
      setup.agent.boosted_keywords,
      ...setup.flow.nodes.flatMap((node) =>
        node.boosted_keywords === undefined ? [] : [node.boosted_keywords],
      ),
    ];

    it('carries every name of the menu when it fits into one list', () => {
      const setup = generated();
      expect([...setup.agent.boosted_keywords].sort()).toEqual([...specWith().menu_names].sort());
    });

    it('takes words only from the menu names and keeps each list within the limit', () => {
      for (const names of [specWith().menu_names, manyNames(150), []]) {
        const setup = generated({ menu_names: names, prompt_dish_names: names });
        for (const list of lists(setup)) {
          expect(list.length).toBeLessThanOrEqual(RETELL_MAX_BOOSTED_KEYWORDS);
          for (const word of list) expect(names.some((name) => name.includes(word))).toBe(true);
        }
      }
    });

    it('picks the same words for the same large menu', () => {
      const names = manyNames(150);
      const build = () => lists(generated({ menu_names: names, prompt_dish_names: names }));
      expect(build()).toEqual(build());
    });

    // Passt nicht jeder Name hinein, zählt nicht das Alphabet, sondern was die Spracherkennung am ehesten verhört.
    describe('on a large menu', () => {
      // 150 verschiedene erfundene Wörter ohne italienische Schreibweise.
      const PARTS = ['bar', 'del', 'fir', 'kom', 'lun', 'mar', 'nol', 'pir', 'rem', 'sol', 'tur'];
      const everydayWord = (i: number): string =>
        `${PARTS[i % 11] ?? ''}${PARTS[Math.floor(i / 11) % 11] ?? ''}${i < 121 ? 'en' : 'er'}`;
      const plain = Array.from(
        { length: 60 },
        (_, i) => `Abendteller ${String.fromCharCode(65 + (i % 26))}${String(i)}`,
      );
      const drinks = Array.from({ length: 60 }, (_, i) => `0,${String(i + 10)} l`);
      const foreign = ['Zuppa Finta', 'Vongole Prova', 'Tonno Prova', 'Gnocchi Finta'];
      const dishes = [...plain, ...foreign].sort(compareMenuNames);
      const sizes = [...drinks].sort(compareMenuNames);
      const kinds = ['Pizza', 'Salate'];
      const spec = {
        menu_names: [...dishes, ...sizes, ...kinds].sort(compareMenuNames),
        prompt_dish_names: dishes,
        prompt_size_names: sizes,
        category_names: kinds,
      };
      const words = (overrides = {}) => generated({ ...spec, ...overrides }).agent.boosted_keywords;

      it('carries the foreign words of every dish and the kinds, wherever they stand', () => {
        expect(words()).toEqual(
          expect.arrayContaining([
            'Pizza',
            'Salate',
            'Zuppa',
            'Finta',
            'Vongole',
            'Tonno',
            'Prova',
            'Gnocchi',
          ]),
        );
      });

      it('names each word once and no measure', () => {
        const list = words();
        expect(new Set(list.map((word) => word.toLowerCase())).size).toBe(list.length);
        for (const word of list) expect(word).toMatch(/^\p{L}{4,}$/u);
      });

      it('puts foreign words before everyday ones when not all fit', () => {
        const everyday = Array.from({ length: 150 }, (_, i) => `Teller ${everydayWord(i)}`);
        const list = words({
          menu_names: [...everyday, ...foreign, ...kinds].sort(compareMenuNames),
          prompt_dish_names: [...everyday, ...foreign].sort(compareMenuNames),
          prompt_size_names: [],
        });
        expect(list).toHaveLength(RETELL_MAX_BOOSTED_KEYWORDS);
        expect(list).toEqual(expect.arrayContaining(['Pizza', 'Zuppa', 'Tonno', 'Gnocchi']));
      });
    });
  });

  it('gives every variable in the flow a default', () => {
    for (const names of [specWith().menu_names, manyNames(150)]) {
      const { flow } = generated({ menu_names: names });
      const used = stringsOf(flow).flatMap((text) =>
        [...text.matchAll(VARIABLE)].map((match) => match[1] ?? ''),
      );
      for (const name of used) {
        if (RETELL_BUILTIN_VARIABLES.includes(name)) continue;
        expect(flow.default_dynamic_variables).toHaveProperty(name);
      }
    }
  });

  it('puts no price into anything the AI reads or says (rule 5)', () => {
    const texts = stringsOf(generated().flow);
    for (const text of texts) {
      expect(text).not.toMatch(/€|\bEUR\b|\bEuro\b|\bCent\b/i);
    }
  });

  it('builds no code node: the menu and its checks live on the server (rule 9)', () => {
    expect(generated().flow.nodes.map((node) => node.type)).not.toContain('code');
  });

  it('carries no phone number, no customer and no test value of the studio (rule 8)', () => {
    const text = stringsOf(generated()).join('\n');
    expect(text).not.toMatch(/\+\d{6,}|\b0\d{2,4}[ /-]?\d{3,}/);
    for (const testValue of ['Pizzeria Testa', 'Testkund', 'Teststraße', 'stub.invalid', '23125']) {
      expect(text).not.toContain(testValue);
    }
  });

  it('names the agent without the restaurant name', () => {
    const { agent } = generated();
    expect(agent.agent_name).not.toContain(RESTAURANT_NAME);
    expect(agent.agent_name.toLowerCase()).not.toContain('trattoria');
  });
});

// Kommt die KI nicht weiter, legt sie zuerst den Rückruf-Zettel an und stellt dann durch (ADR 0074). Den Satz des Servers,
// der ein Verbinden ankündigt, spricht sie nie selbst; verbinden und zurückrufen verspricht nur der feste Satz am
// Durchstell-Knoten. Wohin jede Antwort führt, prüft `retell-template-edges.test.ts`, die feste Form die Prüfliste.
describe('handing over to a human', () => {
  const HANDOVER = new Set(['hand_to_human', 'check_failed', 'unknown_tool']);

  const nodeById = (flow: RetellFlow, id: string): RetellNode => {
    const node = flow.nodes.find((n) => n.id === id);
    if (node === undefined) throw new Error(`Testaufbau: Knoten ${id} fehlt`);
    return node;
  };
  const ticketTool = (flow: RetellFlow): RetellCustomTool => {
    const tool = flow.tools.find((t) => t.name === 'escalate_to_human');
    if (tool === undefined) throw new Error('Testaufbau: Werkzeug escalate_to_human fehlt');
    return tool;
  };
  const opensTicket = (flow: RetellFlow, node: RetellNode | undefined): boolean =>
    node?.type === 'function' && node.tool_id === ticketTool(flow).tool_id;

  const globalSetting = () => {
    const nodes = generated().flow.nodes.filter((node) => 'global_node_setting' in node);
    expect(nodes.map((node) => node.id)).toEqual([NODE.ticket]);
    const setting: unknown = nodes[0]?.['global_node_setting'];
    if (typeof setting !== 'object' || setting === null) throw new Error('Testaufbau: kein Objekt');
    const field = (name: string): unknown => Reflect.get(setting, name);
    return {
      fields: Object.keys(setting),
      condition: String(field('condition')),
      positive: field('positive_finetune_examples'),
      negative: field('negative_finetune_examples'),
      coolDown: field('cool_down'),
    };
  };

  it('opens the ticket on every handover result, not an end and not straight the transfer', () => {
    const { flow } = generated();
    const handovers = flow.nodes
      .flatMap(edgesOf)
      .filter(
        (edge) =>
          edge.transition_condition.type === 'equation' &&
          edge.transition_condition.equations.some((eq) => HANDOVER.has(eq.right ?? '')),
      );
    expect(handovers.length).toBeGreaterThanOrEqual(3);
    for (const edge of handovers) {
      expect(opensTicket(flow, nodeById(flow, edge.destination_node_id)), edge.id).toBe(true);
    }
  });

  it('opens the ticket too when Retell gets no answer to a check', () => {
    const { flow } = generated();
    for (const id of ['take', 'delivery']) {
      const failed = (nodeById(flow, id).edges ?? []).filter((edge) =>
        JSON.stringify(edge.transition_condition).includes('"failure"'),
      );
      expect(failed, id).toHaveLength(1);
      expect(opensTicket(flow, nodeById(flow, failed[0]?.destination_node_id ?? '')), id).toBe(
        true,
      );
    }
  });

  it('leaves the ticket to its own nodes, never to a prompt of the model', () => {
    const { flow } = generated();
    const { tool_id: toolId } = ticketTool(flow);
    expect(flow.nodes.filter((node) => node.tool_ids?.includes(toolId))).toEqual([]);
    expect(flow.nodes.filter((node) => node.tool_id === toolId).map((node) => node.id)).toEqual(
      expect.arrayContaining([...TICKET_NODES]),
    );
  });

  it('tells the model not to read the server sentence aloud on a handover', () => {
    const { flow } = generated();
    const prompts = flow.nodes
      .filter((node) => node.instruction?.type === 'prompt')
      .map((node) => node.instruction?.text ?? '')
      .filter((text) => /\bsay\b/.test(text));
    expect(prompts.length).toBeGreaterThan(0);
    for (const text of prompts) expect(text).toContain('hand_to_human');
  });

  // Retell prüft die Kanten dieser Knoten erst nach einem Wort des Gastes. Schwiege die KI, hörte er nur Stille.
  it('asks instead of falling silent, so that the word of the guest leads on to the handover', () => {
    const { flow } = generated();
    for (const id of ['take', 'delivery']) {
      const text = nodeById(flow, id).instruction?.text ?? '';
      expect(text, id).toContain(
        'Ist next_step hand_to_human, sprich say nicht, sondern sag nur: „Hier komme ich leider nicht weiter. Sind Sie noch dran?"',
      );
      expect(text, id).not.toContain('endet das Gespräch');
    }
  });

  it('is reached from anywhere by exactly one node, in every case only a human can help with', () => {
    const { condition } = globalSetting();
    expect(condition).toMatch(/mit einem Menschen sprechen/);
    expect(condition).toMatch(/Ja auf deine Frage, ob du ihn verbinden sollst/);
    expect(condition).toMatch(/schon aufgegebene Bestellung ändern, stornieren oder wissen/);
    expect(condition).toMatch(/beschwert sich/);
    expect(condition).toMatch(/zweimaligem Nachfragen unverständlich/);
  });

  // Beides gehört zur Bestellung, die gerade läuft, ebenso die Frage nach einem Rabatt und eine Denkpause.
  it.each([
    'Das ist aber teuer.',
    'Stornieren Sie die Cola wieder.',
    'Sind Sie ein Mensch?',
    "Gibt's da Rabatt?",
    'Mein Name ist … äh …',
  ])('stays in the order on „%s“', (words) => {
    expect(globalSetting().negative).toContainEqual({
      transcript: [{ role: 'user', content: words }],
    });
  });

  it('does not take the running order for an earlier one, nor an unfinished sentence for something unclear', () => {
    const { condition } = globalSetting();
    expect(condition).toContain(
      'die Bestellung, die er gerade in diesem Gespräch nennt, ist nicht gemeint',
    );
    expect(condition).toContain(
      'ein abgebrochener oder unvollständiger Satz zählt nicht als unverständlich',
    );
  });

  it('takes a yes to its own question for a wish to be connected', () => {
    expect(globalSetting().positive).toContainEqual({
      transcript: [
        { role: 'agent', content: RETELL_HANDOVER_TEXTS.question },
        { role: 'user', content: 'Ja, bitte.' },
      ],
    });
  });

  // Nach einem gescheiterten Durchstellen träfe „Der Gast will einen Menschen“ sonst gleich wieder zu.
  it('does not start again right after a failed transfer', () => {
    const { coolDown, fields } = globalSetting();
    expect(coolDown).toBe(RETELL_SETUP_LIMITS.handoverCoolDown);
    expect(fields).not.toContain('go_back_conditions');
  });

  it('refuses a discount first and offers the restaurant only when the guest insists', () => {
    const line = generated()
      .flow.global_prompt.split('\n')
      .find((l) => l.includes('Rabatt'));
    expect(line).toContain('„Das kann ich leider nicht zusagen."');
    expect(line).toMatch(/Besteht er darauf, frag: „Soll ich Sie mit dem Restaurant verbinden\?"/);
  });

  // Nach der Ansage antwortet die KI womöglich, bevor Retell den Wunsch nach einem Menschen abwägt; ohne den Satz sagte
  // sie „da kann ich nicht helfen“.
  it('offers the restaurant to a guest who needs a human, and promises no callback itself', () => {
    const line = generated()
      .flow.global_prompt.split('\n')
      .find((l) => l.includes('zurückruft'));
    expect(line).toMatch(/^- Du versprichst nie, dass jemand zurückruft/);
    expect(line).toMatch(/Menschen sprechen.*beschweren.*schon aufgegebenen Bestellung/);
    expect(line).toContain(`„${RETELL_HANDOVER_TEXTS.question}"`);
  });

  // Die Nummer steht nie bei Retell in der Einrichtung; sie kommt je Anruf vom Server.
  it('connects to the number the server sends with the call, empty by default', () => {
    const { flow } = generated();
    const transfers = flow.nodes.filter((node) => node.type === 'transfer_call');
    expect(transfers.map((node) => node.id)).toEqual([
      NODE.transferCallback,
      NODE.transferNoCallback,
    ]);
    for (const node of transfers) {
      expect(node.transfer_destination).toEqual({
        type: 'predefined',
        number: '{{transfer_number}}',
      });
      expect(node.transfer_option).toEqual({
        type: 'cold_transfer',
        cold_transfer_mode: 'sip_refer',
      });
      expect(node['speak_during_execution']).toBe(true);
      // Das Feld gibt es bei Retell an diesem Knoten nicht.
      expect(node).not.toHaveProperty('interruption_sensitivity');
    }
    expect(flow.default_dynamic_variables['transfer_number']).toBe('');
  });

  it('gives the reason from the list without an allergy, and what was taken down as identifiers', () => {
    const { parameters } = ticketTool(generated().flow);
    expect(RetellHandoverParametersSchema.safeParse(parameters).success).toBe(true);
    expect(JSON.stringify(parameters)).not.toMatch(/allergy|note|quote_id|_cents/);
  });

  // Schickt das Modell genau, was das Werkzeug beschreibt, liest der Server alles; nichts fällt weg.
  it('describes only what the server reads', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const parameters = RetellHandoverParametersSchema.parse(
      ticketTool(generated().flow).parameters,
    );
    const item = parameters.properties.draft.properties.items.items.properties;
    const address = parameters.properties.draft.properties.delivery_address.properties;
    const values = {
      item: {
        item_id: id,
        variant_id: id,
        quantity: 2,
        choice_ids: [id],
        option_ids: [id],
        removed_ingredient_ids: [id],
      },
      address: {
        street: 'Erfundene Gasse',
        house_number: '7',
        postal_code: '99901',
        city_district: 'Nord (erfunden)',
        floor: '2',
      },
    };
    expect(Object.keys(values.item)).toEqual(Object.keys(item));
    expect(Object.keys(values.address)).toEqual(Object.keys(address));
    const draft = {
      order_type: 'delivery',
      items: [values.item],
      contact_name: 'Probe (erfunden)',
      delivery_address: values.address,
    };
    expect(Object.keys(draft)).toEqual(Object.keys(parameters.properties.draft.properties));
    const sent = { reason: 'asked_for_human', callback_phone: '030 23125 742', draft };
    expect(Object.keys(sent)).toEqual(Object.keys(parameters.properties));
    const requests: EscalationRequest[] = [];
    await handleFunctionCall(
      { name: 'escalate_to_human', args: sent },
      {
        callId: 'call_test_handover',
        now: new Date('2026-12-01T10:00:00.000Z'),
        callerPhone: null,
      },
      {
        checks: ticketPort((request) => requests.push(request)),
        report: () => undefined,
        elapsedMs: () => 0,
        startedMs: 0,
        checkAnswer: checkAnswerBySchema,
        expired: () => false,
        repeats: createCallRepeats().of('tenant', 'call'),
      },
    );
    expect(requests).toEqual([sent]);
  });

  // „Nicht abschließen“ allein lässt offen, ob das Restaurant die Bestellung trotzdem macht.
  it('says that nothing is ordered at every end without an order', () => {
    const { flow } = generated();
    for (const id of ['end_cancel', 'end_closed']) {
      expect(nodeById(flow, id).instruction?.text, id).toMatch(
        /nichts bestellt|nehme ich nichts auf/,
      );
    }
  });

  it('has no other end than these', () => {
    const ends = generated().flow.nodes.filter((node) => node.type === 'end');
    expect(ends.map((node) => node.id).sort()).toEqual(
      [
        NODE.endCancel,
        NODE.endClosed,
        NODE.endOrdered,
        NODE.endTransferCallback,
        NODE.endTransferNoCallback,
      ].sort(),
    );
  });
});

// Retell legt Felder einer Antwort in Variablen ab. Fehlt ein Feld in einer Antwort, bleibt vermutlich der alte Wert
// stehen. Darum liest der Ablauf ein Feld nur, wenn es in jeder Antwortform des Servers steht, die an dieser Stelle
// möglich ist: entweder in jeder Form überhaupt (`ok`, `say`), oder in jeder Form mit demselben `ok`, und dann nur mit
// einer Bedingung auf dieses `ok` in derselben Kante. Nummer und Zusammenfassung des Angebots stehen nur in den
// Antworten mit einem neuen Angebot; der Ablauf liest sie nur hinter einer Kante, die genau diesen nächsten Schritt
// ihrer Funktion verlangt.
describe('response variables never carry a stale value', () => {
  // Zod-Schemas, nur so weit gelesen, wie der Test sie braucht: Objekt (`shape`), Vereinigung (`options`), Art
  // (`def.type`) und Wert eines Literals (`def.values`).
  type Schema = {
    readonly shape?: Readonly<Record<string, unknown>>;
    readonly options?: readonly unknown[];
    readonly def?: { readonly type?: string; readonly values?: readonly unknown[] };
  };
  const asSchema = (value: unknown): Schema =>
    typeof value === 'object' && value !== null ? value : {};

  // Der Wert eines Literals, sonst `undefined`.
  const literalOf = (schema: unknown): string | undefined => {
    const def = asSchema(schema).def;
    return def?.type === 'literal' && def.values?.length === 1 ? String(def.values[0]) : undefined;
  };

  // Eine Vereinigung in ihre Formen zerlegt, verschachtelte eingeschlossen.
  const formsOf = (schema: unknown): unknown[] => {
    const options = asSchema(schema).options;
    return Array.isArray(options) ? options.flatMap(formsOf) : [schema];
  };

  // Gilt die Antwortform für diese Funktion? Eine Form ohne festen Namen (`unknown_tool`) gilt für keine.
  const answersFor = (variant: unknown, tool: string): boolean => {
    const name = asSchema(variant).shape?.['tool'];
    const options = asSchema(name).options;
    if (Array.isArray(options)) return options.includes(tool);
    return literalOf(name) === tool;
  };

  // Steht der Pfad in jeder Variante dieses Schemas, und nicht nur wahlweise?
  function alwaysHas(schema: unknown, path: readonly string[]): boolean {
    const [head, ...rest] = path;
    if (head === undefined) return true;
    const s = asSchema(schema);
    if (Array.isArray(s.options)) return s.options.every((option) => alwaysHas(option, path));
    const field = s.shape?.[head];
    if (field === undefined || asSchema(field).def?.type === 'optional') return false;
    return alwaysHas(field, rest);
  }

  const variants: readonly unknown[] = OrderCheckAnswerSchema.options;
  const okOf = (variant: unknown): string => {
    const ok = asSchema(asSchema(variant).shape?.['ok']).def;
    if (ok?.type !== 'literal' || ok.values?.length !== 1) {
      throw new Error('Testaufbau: Antwort ohne festes ok');
    }
    return String(ok.values[0]);
  };

  // `always`: in jeder Antwort; sonst der Wert von `ok`, unter dem der Pfad in jeder Antwort steht.
  function gateOf(path: string): string | undefined {
    const parts = path.split('.');
    if (variants.every((v) => alwaysHas(v, parts))) return 'always';
    for (const ok of ['true', 'false']) {
      if (variants.filter((v) => okOf(v) === ok).every((v) => alwaysHas(v, parts))) return ok;
    }
    return undefined;
  }

  // Die nächsten Schritte dieser Funktion, bei denen jede Antwort mit `ok` true den Pfad trägt.
  function stepsOf(tool: string, path: string): string[] {
    const [head, ...rest] = path.split('.');
    const steps = new Map<string, boolean>();
    for (const variant of variants.filter((v) => okOf(v) === 'true' && answersFor(v, tool))) {
      for (const result of formsOf(asSchema(variant).shape?.['result'])) {
        const step = literalOf(asSchema(result).shape?.['next_step']);
        if (step === undefined)
          throw new Error('Testaufbau: Ergebnis ohne festen nächsten Schritt');
        const carried =
          head === 'result' ? alwaysHas(result, rest) : alwaysHas(variant, path.split('.'));
        steps.set(step, (steps.get(step) ?? true) && carried);
      }
    }
    return [...steps].filter(([, carried]) => carried).map(([step]) => step);
  }

  it('maps only paths that every answer of the server carries, or every answer with the same ok and next step', () => {
    for (const tool of generated().flow.tools) {
      const paths = Object.values(tool.response_variables ?? {});
      expect(paths).toContain('ok');
      for (const path of paths) {
        if (gateOf(path) !== undefined) continue;
        expect(stepsOf(tool.name, path), `${tool.name} ${path}`).not.toEqual([]);
      }
    }
  });

  // Nur Nummer, Zusammenfassung und Teile des Angebots hängen am nächsten Schritt: bei `quote_order` am neuen Angebot
  // (`proceed`), bei `create_order` am neuen Angebot nach einer Preisänderung (`requote`), dort ohne Teile. Ein Knoten,
  // der etwas davon spricht, wird nur über eine Kante erreicht, die `ok == true` und genau diesen Schritt der setzenden
  // Funktion verlangt, oder vom Teil davor, der selbst so erreicht wird.
  it('reads the quote only behind the next step on which every answer carries it', () => {
    const { flow } = generated();
    const gates = new Map<string, { ok: string; next: string; steps: string[] }[]>();
    // Ob es eine Rückrufnummer gibt, steht in jeder gelungenen Antwort der Übergabe; dafür genügt `ok` (nächster Test).
    for (const tool of flow.tools.filter((t) => t.name !== 'escalate_to_human')) {
      const entries = Object.entries(tool.response_variables ?? {});
      const ok = entries.find(([, path]) => path === 'ok')?.[0];
      const next = entries.find(([, path]) => path === 'result.next_step')?.[0];
      for (const [variable, path] of entries) {
        if (gateOf(path) !== undefined) continue;
        if (ok === undefined || next === undefined)
          throw new Error('Testaufbau: ok oder next fehlt');
        gates.set(variable, [
          ...(gates.get(variable) ?? []),
          { ok, next, steps: stepsOf(tool.name, path) },
        ]);
      }
    }
    const parts = Object.keys(RETELL_QUOTE_PART_FIELDS);
    expect([...gates.keys()].sort()).toEqual(
      [...Object.keys(RETELL_QUOTE_VARIABLE_FIELDS), ...parts].sort(),
    );
    expect(
      Object.fromEntries(
        [...gates].map(([variable, list]) => [variable, list.map((gate) => gate.steps)]),
      ),
    ).toEqual({
      quote_id: [['proceed'], ['requote']],
      quote_summary: [['proceed'], ['requote']],
      ...Object.fromEntries(parts.map((name) => [name, [['proceed']]])),
    });

    const readers = flow.nodes.filter((node) =>
      [...gates.keys()].some((variable) =>
        (node.instruction?.text ?? '').includes(`{{${variable}}}`),
      ),
    );
    expect(readers.length).toBeGreaterThanOrEqual(2);
    for (const reader of readers) {
      const variables = [...gates.keys()].filter((variable) =>
        (reader.instruction?.text ?? '').includes(`{{${variable}}}`),
      );
      const incoming = flow.nodes
        .filter((node) => !node.id.startsWith('part_'))
        .flatMap(edgesOf)
        .filter((edge) => edge.destination_node_id === reader.id);
      expect(incoming.length).toBeGreaterThan(0);
      for (const edge of incoming) {
        const condition = edge.transition_condition;
        expect(condition.type).toBe('equation');
        if (condition.type !== 'equation') continue;
        expect(condition.operator).toBe('&&');
        const asks = (left: string, right: string) =>
          condition.equations.some(
            (eq) => eq.left === `{{${left}}}` && eq.operator === '==' && eq.right === right,
          );
        for (const variable of variables) {
          expect(
            (gates.get(variable) ?? []).some(
              (gate) => asks(gate.ok, 'true') && gate.steps.some((step) => asks(gate.next, step)),
            ),
            `${reader.id} ${variable} ${edge.id}`,
          ).toBe(true);
        }
      }
    }
  });

  it('reads whether a callback is possible only together with ok of the same answer', () => {
    const { ok, hasCallbackNumber } = RETELL_HANDOVER_VARIABLES;
    const { flow } = generated();
    const forms = variants
      .filter((v) => okOf(v) === 'true' && answersFor(v, 'escalate_to_human'))
      .flatMap((v) => formsOf(asSchema(v).shape?.['result']));
    expect(forms.length).toBeGreaterThan(0);
    expect(forms.every((form) => alwaysHas(form, ['has_callback_number']))).toBe(true);
    const reading = flow.nodes
      .flatMap(edgesOf)
      .map((edge) => edge.transition_condition)
      .filter((condition) => JSON.stringify(condition).includes(`{{${hasCallbackNumber}}}`));
    expect(reading).toHaveLength(TICKET_NODES.length);
    for (const condition of reading) {
      expect(condition).toEqual({
        type: 'equation',
        operator: '&&',
        equations: [
          { left: `{{${ok}}}`, operator: '==', right: 'true' },
          { left: `{{${hasCallbackNumber}}}`, operator: '==', right: 'ja' },
        ],
      });
    }
  });

  it('reads a variable that depends on ok only together with that ok', () => {
    const { flow } = generated();
    const guard = new Map<string, { okVariable: string; ok: string }>();
    for (const tool of flow.tools) {
      const entries = Object.entries(tool.response_variables ?? {});
      const okVariable = entries.find(([, path]) => path === 'ok')?.[0];
      if (okVariable === undefined) throw new Error('Testaufbau: kein ok');
      for (const [variable, path] of entries) {
        const gate = gateOf(path);
        if (gate !== undefined && gate !== 'always') guard.set(variable, { okVariable, ok: gate });
      }
    }
    expect(guard.size).toBeGreaterThan(0);
    for (const edge of flow.nodes.flatMap(edgesOf)) {
      const condition = edge.transition_condition;
      if (condition.type !== 'equation') continue;
      for (const eq of condition.equations) {
        const needed = guard.get(eq.left.replace(/[{}\s]/g, ''));
        if (needed === undefined) continue;
        expect(condition.operator).toBe('&&');
        expect(condition.equations).toContainEqual({
          left: `{{${needed.okVariable}}}`,
          operator: '==',
          right: needed.ok,
        });
      }
    }
  });

  it('checks the failures of the quote before it goes on to the summary', () => {
    const { flow } = generated();
    const branch = flow.nodes.find((node) => node.type === 'branch');
    const edges = branch?.edges ?? [];
    const proceed = edges.findIndex((edge) =>
      JSON.stringify(edge.transition_condition).includes('"proceed"'),
    );
    const failures = edges
      .map((edge, i) => ({ text: JSON.stringify(edge.transition_condition), i }))
      .filter(({ text }) => /failure|"false"|hand_to_human/.test(text))
      .map(({ i }) => i);
    expect(proceed).toBeGreaterThan(-1);
    expect(failures.length).toBeGreaterThanOrEqual(3);
    for (const i of failures) expect(i).toBeLessThan(proceed);
  });

  // Kommt eine Antwort an, die keine Kante erkennt (etwa weil `ok` anders abgelegt ist als erwartet), darf kein Satz
  // des Servers folgen: Er könnte ein Verbinden ankündigen.
  it('hands over on any answer of the quote it does not recognise', () => {
    const { flow } = generated();
    const branches = flow.nodes.filter((node) => node.type === 'branch');
    expect(branches.length).toBeGreaterThan(0);
    for (const branch of branches) {
      expect(branch.else_edge?.destination_node_id, branch.id).toBe(NODE.ticket);
    }
  });

  it('speaks a server sentence only after a known next step that is no handover', () => {
    const { flow } = generated();
    const speaking = new Set(
      flow.nodes
        .filter((node) => /\{\{\s*quote_say\s*\}\}/.test(node.instruction?.text ?? ''))
        .map((node) => node.id),
    );
    const incoming = flow.nodes.flatMap(edgesOf).filter((e) => speaking.has(e.destination_node_id));
    expect(incoming.length).toBeGreaterThan(1);
    for (const edge of incoming) {
      const condition = edge.transition_condition;
      expect(condition.type).toBe('equation');
      if (condition.type !== 'equation') continue;
      const steps = condition.equations
        .filter((eq) => eq.left === '{{quote_next}}')
        .map((eq) => eq.right);
      expect(steps).toHaveLength(1);
      expect(steps).not.toContain('hand_to_human');
    }
  });
});

// Extras und „ohne“ prüft der Server wie ein Gericht; was extra kostet, ist keine Notiz. Zu Allergenen hat die Vorlage nur
// die festen Sätze ohne Angabe; keiner sagt zu, dass etwas frei von einem Allergen ist, und keiner verspricht ein
// Verbinden.
describe('extras, removed ingredients and allergens in the prompt', () => {
  const prompts = (): string[] => {
    const { flow } = generated();
    return [
      flow.global_prompt,
      ...flow.nodes.map((node) =>
        node.instruction?.type === 'prompt' ? node.instruction.text : '',
      ),
    ];
  };
  const checkParameter = (field: string): string => {
    const check = generated().flow.tools.find((t) => t.name === 'check_menu_item');
    const child = (value: unknown, key: string): unknown =>
      typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
    const text = child(child(child(check?.parameters, 'properties'), field), 'description');
    return typeof text === 'string' ? text : '';
  };

  // Ein Extra oder „ohne“ kostet oder ändert das Gericht; als Notiz käme es am Preis und an der Prüfung vorbei.
  it('checks every extra and every removal with check_menu_item, never as a note', () => {
    const text = prompts().join('\n');
    expect(text).toMatch(/check_menu_item jedes Gericht, jedes Extra und jedes „ohne"/);
    // Ein Satz genuegt; ein zweiter, der dasselbe sagt, ist Ballast.
    expect(text).not.toContain('prüfst du immer mit check_menu_item');
    expect(text).toMatch(/Keine Notiz sind[^.]*Extras, „ohne"/);
    expect(text).toContain('Gibt es ein Extra oder „ohne" nicht, wird daraus auch keine Notiz.');
  });

  it('after every question replaces only the asked detail and sends everything else about the dish again', () => {
    const text = prompts().join('\n');
    expect(text).toContain(
      'Nach jeder anderen Rückfrage des Systems (Wahl, Gericht, Extra, Zutat) ersetzt du nur die erfragte Angabe durch die Kennung und gibst alle übrigen Angaben zum Gericht wieder mit.',
    );
    // Die Größe ordnet der Server aus den Worten des Gastes zu (Regel 5); keine Regel lässt das Modell sie als Kennung
    // nachreichen.
    expect(text).not.toContain('(Größe, Wahl, Gericht, Extra, Zutat) ersetzt du');
    // Größe als Name und als Kennung zugleich lehnt das Schema ab; bei neuer Größe fällt die alte Kennung weg.
    expect(text).toContain(
      'Ändert sich etwas am Gericht (Größe, Wahl, Extra, „ohne"), prüf es neu mit den bisherigen Kennungen und der neuen Angabe. Bleibt die Größe gleich, gibst du variant_id mit; ändert sie sich, lässt du variant_id weg und gibst die Worte des Gastes zur Größe als size mit. size und variant_id gibst du nie zusammen mit. Sonst prüf dasselbe nicht noch einmal.',
    );
    expect(text).not.toContain('mit allen bisherigen Kennungen');
    // Eine Regel je Fall: kein zweiter Satz, der dasselbe anders sagt.
    expect(text).not.toContain('Liegt das Ergebnis schon vor');
    expect(text).not.toContain('Nennt der Gast zu einem schon geprüften Gericht');
    expect(text).not.toContain('Nach einer Rückfrage zu einem Extra oder einer Zutat');
    const { flow } = generated();
    const check = flow.tools.find((t) => t.name === 'check_menu_item');
    const words = stringsOf(check?.parameters).join('\n');
    expect(words).not.toMatch(/statt des Namens/);
    // Schon Zugeordnetes geht nur noch als Kennung, nie doppelt als Name und Kennung.
    expect(words).toContain('nur als Kennung in option_ids, nicht zusätzlich als Namen');
    expect(words).toContain(
      'nur als Kennung in removed_ingredient_ids, nicht zusätzlich als Namen',
    );
  });

  // Regel 5: Welche Größe gemeint ist, entscheidet der Server aus den Worten des Gastes, auch nach „Welche Größe?“ und
  // wenn der Gast zurückfragt, welche es gibt. Eine Kennung der Größe aus einer Liste wählt das Modell nie.
  // Der Server erkennt Größenwörter mit wenigen Füllwörtern daneben; ein ganzer Satz mit dem Gericht darin passt keiner
  // Größe. Darum nur die Worte zur Größe.
  it('sends only the words of the guest about the size after the question for the size, never a size identifier it picked', () => {
    const text = prompts().join('\n');
    expect(text).toContain(
      'Nach der Frage nach der Größe gibst du als size nur die Worte des Gastes zur Größe zurück, ohne das Gericht, etwa „die große" aus „Ja, dann nehm ich die große Pizza", mit der item_id des Gerichts und allen übrigen Angaben.',
    );
    expect(text).not.toContain('wörtlich als size');
    expect(text).toContain('Eine Kennung der Größe wählst du nie selbst aus einer Liste.');
    // Ohne size und mit item_id nennt der Server die Größen; eine erfundene size passte keiner.
    expect(text).toContain(
      'Fragt der Gast zurück, welche Größen es gibt, ruf erneut mit der item_id auf, ohne size: Dann nennt das System sie.',
    );
    expect(text).not.toContain('Das gilt auch, wenn der Gast zurückfragt');
    expect(checkParameter('variant_id')).toMatch(/schon bestätigt/);
    expect(checkParameter('variant_id')).not.toMatch(/aus einer Rückfrage/);
  });

  // Ein Gericht für ein Angebot bekommt seine Größe aus choices; der Name der Kategorie davor passt keiner Größe des
  // Gerichts.
  it('describes size as the words of the guest, or the size from the choices of an offer', () => {
    const size = checkParameter('size');
    expect(size).toContain('Nur die Worte des Gastes zur Größe, ohne das Gericht');
    expect(size).toContain('auch als Antwort auf die Frage nach der Größe');
    // In choices kann vor der Größe auch der Name eines Gerichts stehen, nicht nur der einer Kategorie.
    expect(size).toContain(
      'Bei einem Gericht für ein Angebot die Größe aus choices, ohne den Namen davor.',
    );
    expect(size).not.toContain('Kategorie');
    expect(size).toContain('Sonst weglassen.');
    expect(size).not.toMatch(/wörtlich/);
  });

  // Auch beim erneuten Prüfen eines bestätigten Gerichts kommt die Kennung aus einer Antwort, nicht nur aus einer
  // Rückfrage.
  it('takes the item_id from any answer of the system', () => {
    expect(checkParameter('item_id')).toBe(
      'Kennung des Gerichts aus einer Antwort des Systems. Statt query.',
    );
  });

  // Den Preis nennt der Server nach einem Gericht nur mit Bestellart; geraten werden darf sie nicht.
  it('sends the order type with every check once it is certain, and leaves it out while it is open', () => {
    const text = prompts().join('\n');
    expect(text).toContain(
      'Steht fest, ob abgeholt oder geliefert wird, gibst du order_type bei jedem Aufruf von check_menu_item mit; steht es noch nicht fest, lässt du es weg und rätst nicht.',
    );
    expect(checkParameter('order_type')).toBe(
      'pickup = der Gast holt ab, delivery = es wird geliefert. Steht fest, ob abgeholt oder geliefert wird, gib es bei jedem Aufruf mit; steht es noch nicht fest, lass es weg. Nicht raten.',
    );
    // Bei quote_order ist die Bestellart Pflicht; dort gilt kein „weglassen“.
    const quote = generated().flow.tools.find((t) => t.name === 'quote_order');
    expect(JSON.stringify(quote?.parameters)).not.toContain('lass es weg');
  });

  // Der Server bestätigt ein gefundenes Gericht schon selbst („…, notiert.“); ein zweites „notiert“ klänge doppelt.
  it('does not confirm a dish again that the system already confirmed', () => {
    const { flow } = generated();
    expect(flow.global_prompt).toContain(
      '- Vor der Zusammenfassung ist noch nichts bestellt. Sag dann zu Gerichten, Name, Adresse, Abholung und Lieferung nur „notiert", nie „aufgenommen" oder „vorgemerkt", und bestätige keine Zeit und keinen Tag.',
    );
    expect(flow.global_prompt).toContain(
      'Hat das System ein Gericht schon bestätigt, bestätigst du es nicht noch einmal.',
    );
  });

  // Eine Antwort retry_call hat einen leeren Satz; ohne diese Regel ginge die KI einfach weiter und das Gericht bliebe
  // ungeprüft.
  it('corrects a rejected check_menu_item call at once and silently', () => {
    const { flow } = generated();
    const check = flow.tools.find((t) => t.name === 'check_menu_item');
    expect(check?.description).toContain(
      'Ist next_step retry_call, ruf sofort erneut auf und berichtige genau die Felder aus issues, ohne dem Gast etwas zu sagen.',
    );
  });

  // Der Satz des Servers spricht den gesagten Namen nicht nach; welchen Namen er meint, sagt nur spoken_index.
  it('explains spoken_index, and drops exactly that name when the guest wants none of the candidates', () => {
    const text = prompts().join('\n');
    expect(text).toContain(
      'Nennt eine Antwort spoken_index, betrifft sie den Namen an dieser Stelle in extras oder without (ab 0): Nach einer Rückfrage ersetzt du genau ihn durch die gewählte Kennung; gibt es ihn nicht, lässt du genau ihn weg.',
    );
    expect(text).toContain(
      'Will der Gast keins der genannten, lass genau diesen Namen weg, sag ihm, dass es das so nicht gibt, und prüf erneut.',
    );
    const { flow } = generated();
    const check = flow.tools.find((t) => t.name === 'check_menu_item');
    expect(stringsOf(check?.parameters).join('\n')).toContain('spoken_index');
  });

  it('quotes every sentence the same way as the older ones', () => {
    const text = prompts().join('\n');
    expect(text).not.toContain('“');
  });

  it('answers a question about allergens with the fixed sentences only', () => {
    const text = prompts().join('\n');
    expect(text).toContain('„Dazu habe ich leider keine Angabe."');
    expect(text).toContain('„Zu Extras habe ich keine Angabe."');
    expect(text).toContain(
      'Fragt der Gast nach Spuren, sag: „Spuren kann ich leider nicht ausschließen."',
    );
    const quoted = [...text.matchAll(/„([^“"]*)[“"]/g)].map((m) => m[1] ?? '');
    for (const sentence of quoted) {
      expect(sentence).not.toMatch(/frei von|enthält kein/i);
      // Nach Allergenen bietet die KI das Verbinden nicht an; die Frage gehört zu Rabatt, Storno und Beschwerde.
      if (sentence !== RETELL_HANDOVER_TEXTS.question) expect(sentence).not.toMatch(/verbinde/i);
    }
  });

  // Notiert wird eine Allergie nie (Gesundheitsangabe). Hörte der Gast das nicht, hielte er die Küche für gewarnt.
  describe('when the guest names an allergy', () => {
    const rule = (): string =>
      generated()
        .flow.global_prompt.split('\n')
        .find((line) => line.startsWith('- Nennt der Gast eine Allergie oder Unverträglichkeit')) ??
      '';

    it('says in every step that it does not reach the kitchen, once per call', () => {
      expect(rule()).toContain(
        '„Spuren kann ich leider nicht ausschließen. Eine Allergie oder Unverträglichkeit kann ich leider nicht an die Küche weitergeben."',
      );
      expect(rule()).toContain('Den zweiten Satz sagst du nur einmal im Gespräch.');
    });

    it('writes nothing down, promises nothing and leaves the decision to the guest', () => {
      expect(rule()).toMatch(/Rate nichts, versprich nichts und notier sie nicht/);
      expect(rule()).toContain('ob er bestellt, entscheidet der Gast');
    });

    // Retell prüft die Wege erst nach einem Wort des Gastes. Ein Ja auf „Soll ich das so bestellen?“ legte hier nichts an.
    it('ends with a question, but never asks whether to order', () => {
      expect(rule()).toContain(
        'Schließ immer mit einer Frage: mit der, die noch offen ist, sonst mit „Ist das dann alles?"; ob du bestellen sollst, fragst du hier nie.',
      );
    });

    // „Ich möchte bestellen, habe aber eine Nussallergie“: Ohne Gericht fragt die KI sonst nur nach der Bestellung.
    it('is not silenced by the short question at the start', () => {
      expect(prompts().join('\n')).toContain(
        'Sag nichts dazu, auch nichts zu Menge oder Bestellart; nur wenn er eine Allergie nennt, sagst du das dazu Nötige vor der Frage.',
      );
    });

    it('still checks a dish, an extra or a "without" named along with it', () => {
      expect(rule()).toContain(
        'Nennt er dabei ein Gericht, ein Extra oder „ohne", prüfst du das trotzdem wie sonst',
      );
    });

    // „Spuren kann ich nicht ausschließen“ allein klänge, als wäre die Zutat selbst nicht drin.
    it('says first that it has no information when the guest asks for the ingredients too', () => {
      expect(rule()).toContain(
        'Fragt er dabei, was in einem Gericht ist, sag zuerst: „Dazu habe ich leider keine Angabe."',
      );
    });

    it('keeps the answer to a mere question about a dish as it is', () => {
      expect(rule()).toContain(
        'Fragt er nur, was in einem Gericht ist, ohne eine Allergie zu nennen, gilt nichts davon.',
      );
      expect(prompts().join('\n')).toContain(
        'Fragt der Gast nach Allergenen oder Inhaltsstoffen eines Gerichts, sag: „Dazu habe ich leider keine Angabe."',
      );
    });
  });
});

// Kombis (ADR 0065): Die KI prüft ein genanntes Angebot wie ein Gericht und nennt danach nur seine Kennung. Zum Preis sagt
// sie nichts, und von sich aus bietet sie keines an; den einen Hinweis gibt der Server.
describe('combos in the prompt', () => {
  const take = () => {
    const { flow } = generated();
    const node = flow.nodes.find((n) => n.type === 'subagent');
    return node?.instruction?.text ?? '';
  };

  it('checks a named combo, keeps its identifier and treats its price like any other', () => {
    const text = take();
    expect(text).toContain('prüf dessen Namen ebenso mit check_menu_item');
    expect(text).toContain('merk dir offer_id');
    expect(text).toContain('Für den Preis des Angebots gilt dieselbe Regel wie für jeden Preis.');
  });

  it('never brings up a combo on its own', () => {
    expect(take()).toContain('Ein Angebot, das der Gast nicht nennt, erwähnst du nicht.');
  });

  it('says nothing when the server has nothing to say', () => {
    expect(take()).toContain('Ist say leer, mach einfach weiter.');
  });
});

describe('the quote and its arguments', () => {
  const toolNamed = (name: string) => {
    const tool = generated().flow.tools.find((t) => t.name === name);
    if (tool === undefined) throw new Error(`Testaufbau: Werkzeug ${name} fehlt`);
    return tool;
  };

  it('lets only the fixed summary speak the total, never the model in its own words (rule 5)', () => {
    expect(toolNamed('quote_order').speak_after_execution).toBe(false);
  });

  it('needs the postal code whenever a delivery address is sent', () => {
    const properties = toolNamed('quote_order').parameters['properties'];
    expect(properties).toMatchObject({ delivery_address: { required: ['postal_code'] } });
  });

  it('asks to leave an argument out, never to send it empty', () => {
    for (const tool of generated().flow.tools) {
      expect(stringsOf(tool.parameters).join('\n')).not.toMatch(/\bleer\b/i);
    }
  });

  // Die Kennungen kommen bei `quote_order` aus dem Ergebnis von `check_menu_item`, auch aus einem direkten Treffer.
  // `quote_order` kennt weder `query` noch `size`; ein Verweis darauf führte das Modell in die Irre.
  it('describes the identifiers of quote_order without pointing to arguments it does not have', () => {
    const texts = stringsOf(toolNamed('quote_order').parameters);
    for (const text of texts) expect(text).not.toMatch(/\b(query|size)\b/);
    const position = JSON.stringify(toolNamed('quote_order').parameters['properties']);
    expect(position).toMatch(/"item_id":\{[^}]*check_menu_item/);
    expect(position).toMatch(/"variant_id":\{[^}]*check_menu_item/);
  });

  // Optionale Felder der Adresse lässt das Modell weg, wenn der Gast sie nicht genannt hat, und die Adresse schickt es
  // nur bei Lieferung.
  it('tells the model to leave out unspoken address fields and to send the address only for a delivery', () => {
    // Ein Wert im JSON-Schema der Parameter, `undefined`, wenn der Pfad fehlt.
    const at = (value: unknown, ...path: string[]): unknown =>
      path.reduce<unknown>(
        (current, key) =>
          typeof current === 'object' && current !== null ? Reflect.get(current, key) : undefined,
        value,
      );
    const address = at(toolNamed('quote_order').parameters, 'properties', 'delivery_address');
    expect(String(at(address, 'description'))).toMatch(/nur bei Lieferung/i);
    for (const field of ['street', 'house_number', 'city_district', 'floor']) {
      const text = String(at(address, 'properties', field, 'description'));
      expect(text, field).toMatch(/weglassen|lässt du weg/i);
    }
  });

  it('tells the model never to speak an identifier', () => {
    const { flow } = generated();
    const prompts = [
      flow.global_prompt,
      ...flow.nodes.map((node) =>
        node.instruction?.type === 'prompt' ? node.instruction.text : '',
      ),
    ];
    expect(prompts.some((text) => /Kennungen[^.]*nie aus/.test(text))).toBe(true);
  });

  it('does not offer the remembered address', () => {
    expect(generated().flow.tools.map((tool) => tool.name)).not.toContain('get_customer_by_phone');
  });

  // Die Argumente als Baum ihrer Namen: ein Name mit seinen Unterargumenten (Objekt, Liste von Objekten) oder `true`.
  type Tree = { readonly [name: string]: Tree | true };

  // Aus den Parametern des Werkzeugs (JSON-Schema, wie Retell es dem Sprachmodell gibt).
  function parameterTree(schema: unknown): Tree | true {
    if (typeof schema !== 'object' || schema === null) return true;
    const properties: unknown = Reflect.get(schema, 'properties');
    const items: unknown = Reflect.get(schema, 'items');
    if (typeof properties === 'object' && properties !== null) {
      return Object.fromEntries(
        Object.entries(properties).map(([name, value]) => [name, parameterTree(value)]),
      );
    }
    return Reflect.get(schema, 'type') === 'array' ? parameterTree(items) : true;
  }

  // Aus dem Zod-Schema der Argumente, wie der Server sie prüft: alle Formen einer Vereinigung zusammen, Hüllen
  // (optional, nur lesbar) ausgepackt, bei Listen die Einträge.
  function argumentTree(schema: unknown): Tree | true {
    if (typeof schema !== 'object' || schema === null) return true;
    // Auch eine Aufzählung hat `options`, aber aus Werten statt Formen; sie ist ein einzelnes Argument.
    const options: unknown = Reflect.get(schema, 'options');
    if (Array.isArray(options) && options.every((o) => typeof o === 'object' && o !== null)) {
      const merged: Record<string, Tree | true> = {};
      for (const option of options) {
        const tree = argumentTree(option);
        if (tree !== true) Object.assign(merged, tree);
      }
      return merged;
    }
    const shape: unknown = Reflect.get(schema, 'shape');
    if (typeof shape === 'object' && shape !== null) {
      return Object.fromEntries(
        Object.entries(shape).map(([name, value]) => [name, argumentTree(value)]),
      );
    }
    const def: unknown = Reflect.get(schema, 'def');
    if (typeof def !== 'object' || def === null) return true;
    const type: unknown = Reflect.get(def, 'type');
    if (type === 'optional' || type === 'readonly' || type === 'nullable') {
      return argumentTree(Reflect.get(def, 'innerType'));
    }
    if (type === 'array') return argumentTree(Reflect.get(def, 'element'));
    return true;
  }

  // Name und Lieferadresse kommen mit dem Angebot (ADR 0070); was der Server setzt, nie.
  // Die gemerkte Adresse und die Wunschzeit nimmt der Server schon an; die Vorlage fragt nicht danach und schickt sie
  // nicht.
  it('lets quote_order send every argument its schema allows but the remembered address and the requested time', () => {
    const tree = parameterTree(toolNamed('quote_order').parameters);
    const notSentYet = { use_remembered_address: true, requested_day: true, requested_time: true };
    for (const name of Object.keys(notSentYet)) expect(tree).not.toHaveProperty(name);
    expect({ ...(tree === true ? {} : tree), ...notSentYet }).toEqual(
      argumentTree(QuoteOrderArgsSchema),
    );
    expect(tree).toMatchObject({
      contact_name: true,
      delivery_address: { street: true, house_number: true, postal_code: true },
    });
  });

  // Extras und „ohne“ als gesprochene Namen und als Kennungen aus der Rückfrage; die Kennungen gehen an quote_order.
  it('lets check_menu_item send every argument its schema allows, and nothing else', () => {
    const tree = parameterTree(toolNamed('check_menu_item').parameters);
    expect(tree).toEqual(argumentTree(CheckMenuItemArgsSchema));
    expect(tree).toMatchObject({
      extras: true,
      without: true,
      option_ids: true,
      removed_ingredient_ids: true,
    });
    expect(parameterTree(toolNamed('quote_order').parameters)).toMatchObject({
      items: { option_ids: true, removed_ingredient_ids: true },
    });
  });

  // Die Rufnummer setzt der Server. Nur für einen Gast ohne übermittelte Nummer nimmt das Angebot eine genannte an, und
  // nur, wenn der Server danach gefragt hat; ebenso der Rückruf-Zettel.
  it('never asks the model for an amount or an identifier of the server, and for a phone number only on demand', () => {
    const names = (tree: Tree | true): string[] =>
      tree === true ? [] : Object.entries(tree).flatMap(([name, sub]) => [name, ...names(sub)]);
    for (const tool of generated().flow.tools) {
      for (const name of names(parameterTree(tool.parameters))) {
        if (tool.name === 'quote_order' && name === 'contact_phone') continue;
        if (tool.name === 'escalate_to_human' && name === 'callback_phone') continue;
        expect(name, `${tool.name}.${name}`).not.toMatch(
          /phone|cents|total|price|amount|tenant|call_id|conversation|idempotency|actor|channel/i,
        );
        if (tool.name !== 'create_order') expect(name).not.toBe('quote_id');
      }
    }
    const properties: unknown = toolNamed('quote_order').parameters['properties'];
    expect(
      JSON.stringify(
        typeof properties === 'object' && properties !== null
          ? Reflect.get(properties, 'contact_phone')
          : undefined,
      ),
    ).toMatch(/auf die Frage des Systems/);
  });
});

describe('the name before the first quote', () => {
  const take = generated().flow.nodes.find((node) => node.id === 'take');

  // Gerichte, dann „sonst noch“, dann nur bei offener Bestellart die Frage danach, dann der Name.
  it('is asked for once the guest has named everything, in the words of the server', () => {
    const text = take?.instruction?.text ?? '';
    const what = text.indexOf('„Was möchten Sie bestellen?"');
    const anythingElse = text.indexOf('„Darf es sonst noch etwas sein?"');
    const orderType = text.indexOf('„Möchten Sie abholen, oder sollen wir liefern?"');
    const name = text.indexOf('„Auf welchen Namen darf ich die Bestellung aufnehmen?"');
    expect(what).toBeGreaterThan(0);
    expect(anythingElse).toBeGreaterThan(what);
    expect(orderType).toBeGreaterThan(anythingElse);
    expect(name).toBeGreaterThan(orderType);
    expect(text).toContain('Name und Bestellart fragst du nur einmal, auch nach einer Änderung,');
  });

  it('asks for the name again when it came only in part', () => {
    expect(take?.instruction?.text).toContain(
      'Name und Bestellart fragst du nur einmal, auch nach einer Änderung, außer der Name kam unvollständig an: Dann frag „Wie war Ihr Name?"',
    );
  });

  // Eine Pflicht „mit Menge“ verleitet das Modell zu einer Doppelfrage nach Gericht und Menge. Ohne genannte Menge gilt
  // eins; `quote_order` bekommt die Menge trotzdem als Zahl.
  it('asks a guest who has named nothing yet only what he wants to order', () => {
    const text = take?.instruction?.text ?? '';
    expect(text).toContain(
      'Hat der Gast noch kein Gericht genannt, etwa „Ich würde gerne bestellen", frag nur: „Was möchten Sie bestellen?"',
    );
    expect(text).not.toContain('mit Menge');
    expect(text).toContain('Nennt der Gast keine Menge, ist es eins.');
    expect(text).toContain('Nach der Menge fragst du nur, wenn sie wirklich unklar ist.');
  });

  it('takes pickup, delivery or an address the guest names on his own without asking', () => {
    const text = take?.instruction?.text ?? '';
    expect(text).toContain('Nennt der Gast eine Adresse, ist es Lieferung: Bestätige das kurz.');
    expect(text).toContain(
      'Sagt er von sich aus, dass er abholt oder dass geliefert wird, übernimm das ohne Nachfrage.',
    );
  });

  // Der Server verlangt den Namen für Abholung und Lieferung; ein „ohne geht auch“ führte in eine Rückfrage ohne Ende.
  it('is never called optional, the guest hears why it is needed', () => {
    const text = take?.instruction?.text ?? '';
    expect(text).toContain(
      '„Ohne Namen kann ich die Bestellung nicht aufnehmen. Ein Vorname genügt."',
    );
    expect(text).not.toContain('mach ohne weiter');
  });

  // Retell prüft die Wege aus der Aufnahme erst nach einem Wort des Gastes; ohne Frage am Schluss bliebe es still.
  it('is followed by a question whenever nothing is open, so that the line never goes silent', () => {
    expect(take?.instruction?.text).toContain(
      'Ist nach einer Prüfung, Änderung oder Wiederholung nichts mehr offen, schließ immer mit der Frage: „Ist das dann alles?"',
    );
    const delivery = generated().flow.nodes.find((node) => node.id === 'delivery');
    expect(delivery?.instruction?.text).toContain('„Passt das für Sie?"');
    expect(delivery?.instruction?.text).toContain(
      '„Haben Sie eine andere Adresse, oder möchten Sie abholen?"',
    );
  });

  // „Ja, und noch eine Cola“ nach der Adressprüfung: Das Gericht muss erst geprüft werden.
  it('takes a new wish after the address back to the order round', () => {
    const edges = generated().flow.nodes.find((node) => node.id === 'delivery')?.edges ?? [];
    const prompt = (id: string): string => {
      const condition = edges.find((edge) => edge.id === id)?.transition_condition;
      return condition?.type === 'prompt' ? condition.prompt : '';
    };
    expect(prompt('e_delivery_done')).toContain('will nichts ändern');
    expect(prompt('e_delivery_switch')).toContain('an den Gerichten etwas ändern oder ergänzen');
  });

  it('holds back both ways out of the order round', () => {
    const conditions = (take?.edges ?? [])
      .filter((edge) => ['e_take_done', 'e_take_deliver'].includes(edge.id))
      .map((edge) =>
        edge.transition_condition.type === 'prompt' ? edge.transition_condition.prompt : '',
      );
    expect(conditions).toHaveLength(2);
    for (const condition of conditions) {
      expect(condition).toContain('er hat einen Namen genannt');
      expect(condition).toContain('mindestens ein Gericht, jedes vom System geprüft');
      expect(condition).not.toContain('keinen nennen');
    }
  });
});

// Wo der Gast Gerichte, Namen und Adresse sagt, macht er Pausen („Mein Name ist … Meier“), auch wenn der Server nach
// Name oder Straße fragt. Hört er dort auf zu sprechen, wartet die KI vor ihrer Antwort mindestens eine Sekunde (Retell-Doku `build/conversation-flow/global-setting.md`: `responsiveness` 0,9
// heißt eine Sekunde, jedes weitere Zehntel eine halbe mehr); überall sonst antwortet sie ohne feste Pause. Retell
// passt die Wartezeit dazu an das Tempo des Gastes an.
describe('turn-taking while the guest speaks', () => {
  const { flow, agent } = generated();
  const LISTENING = ['take', 'delivery', 'quote_ask'];

  // Grenzen statt eines festen Werts: Nach dem Testgespräch darf er zwischen einer und anderthalb Sekunden wandern.
  it.each(LISTENING)('waits between one and one and a half seconds in %s', (id) => {
    const value = flow.nodes.find((node) => node.id === id)?.responsiveness;
    expect(typeof value).toBe('number');
    expect(value).toBeLessThanOrEqual(0.9);
    expect(value).toBeGreaterThanOrEqual(0.8);
  });

  it('waits equally long wherever the guest speaks', () => {
    const values = LISTENING.map((id) => flow.nodes.find((node) => node.id === id)?.responsiveness);
    expect(new Set(values).size).toBe(1);
  });

  it('answers without a fixed pause in every other node', () => {
    const others = flow.nodes.filter((node) => !LISTENING.includes(node.id));
    expect(others.length).toBeGreaterThan(0);
    for (const node of others) expect(node.responsiveness, node.id).toBeUndefined();
  });

  it('sets no fixed pause for the whole agent, but lets Retell follow the pace of the guest', () => {
    expect(agent.enable_dynamic_responsiveness).toBe(true);
    expect(agent.responsiveness).toBeUndefined();
  });

  // Retell schließt einen Satz sonst schon nach einer Zehntelsekunde Stille ab. Anbieter und Modell bleiben die, die
  // Retell für diesen Agenten ohnehin nimmt; ein anderer wäre ein neuer Unterauftragsverarbeiter (ADR 0068).
  it('lets the speech recognition wait for more words wherever the guest orders or answers', () => {
    for (const id of ['start', 'take', 'delivery', 'quote_again', 'quote_ask', 'hint_back']) {
      const node = flow.nodes.find((n) => n.id === id);
      expect(node?.stt_mode, id).toBe('custom');
      expect(node?.custom_stt_config, id).toMatchObject({
        provider: 'deepgram',
        model: 'nova-3',
      });
      const pause = node?.custom_stt_config?.endpointing_ms ?? 0;
      // Mehr als eine Sprechpause im Satz, nicht mehr als die Sekunde, die die KI dort ohnehin wartet.
      expect(pause, id).toBeGreaterThanOrEqual(500);
      expect(pause, id).toBeLessThanOrEqual(1000);
    }
  });

  it('keeps the default recognition for a yes, the order itself and the agent', () => {
    const patient = ['start', 'take', 'delivery', 'quote_again', 'quote_ask', 'hint_back'];
    for (const where of [agent, ...flow.nodes.filter((node) => !patient.includes(node.id))]) {
      expect(where.stt_mode).toBeUndefined();
      expect(where.custom_stt_config).toBeUndefined();
    }
  });

  it('keeps the greeting uninterruptible and without a pause', () => {
    const start = startNode(flow);
    expect(start.interruption_sensitivity).toBe(0);
    expect(start.responsiveness).toBeUndefined();
  });
});

// Die KI liest nie die ganze Karte vor; die Karte kennt nur der Server (CLAUDE.md, „Eine Speisekarte“). Auf „Was haben
// Sie denn?“ antwortet sie mit einem festen Satz statt mit dem Satz für fremde Themen. Fragen zu einem genannten Gericht
// oder einer Sorte beantwortet weiter das System.
describe('a question about the whole menu', () => {
  const MENU_SENTENCE =
    '„Die ganze Karte kann ich am Telefon nicht vorlesen. Sagen Sie mir gern, worauf Sie Lust haben."';
  const { flow } = generated();
  const take = flow.nodes.find((node) => node.id === 'take');
  const allPrompts = [
    flow.global_prompt,
    ...flow.nodes.map((node) => (node.instruction?.type === 'prompt' ? node.instruction.text : '')),
  ].join('\n');

  it('gets the fixed sentence once, in the prompt for every node', () => {
    expect(flow.global_prompt).toContain(MENU_SENTENCE);
    expect(allPrompts.split(MENU_SENTENCE)).toHaveLength(2);
  });

  it('is only for the whole menu, not for sizes, choices or extras of a named dish', () => {
    const line = flow.global_prompt.split('\n').find((l) => l.includes(MENU_SENTENCE));
    expect(line).toContain(
      'nach der ganzen Karte oder allgemein, was es gibt, ohne eine Sorte zu nennen',
    );
    expect(line).toContain(
      'Nicht gemeint sind Größen, Wahlen oder Extras eines genannten Gerichts.',
    );
    // „Welche Größen gibt es?“ fragt weiter das System.
    expect(take?.instruction?.text).toContain(
      'Fragt der Gast zurück, welche Größen es gibt, ruf erneut mit der item_id auf, ohne size',
    );
  });

  it('names what is in a dish only when the system said so', () => {
    expect(flow.global_prompt).toContain(
      '- Was in einem Gericht ist, sagst du nur, wenn das System es dir genannt hat. Sonst sag: „Dazu habe ich leider keine Angabe."',
    );
  });

  // Die Suche des Servers findet Gerichte nur über den Anfang ihres Namens oder ihre Nummer, keine Zutaten. Eine Sorte
  // wie „Pizza“ führt zur Rückfrage, welches Gericht; nach einer Zutat sucht die KI gar nicht erst.
  it('checks a kind of dish with the system, and does not search for an ingredient', () => {
    const text = take?.instruction?.text ?? '';
    expect(text).toContain(
      'Nennt der Gast nur eine Sorte wie „Pizza", prüf sie mit check_menu_item; das System fragt nach, welches Gericht. Zähl nie selbst Gerichte auf.',
    );
    expect(text).toContain(
      'Fragt er nach einer Zutat ohne Gericht, etwa „Was haben Sie mit Thunfisch?", such nicht danach und sag: „Sagen Sie mir gern, welches Gericht Sie möchten."',
    );
    expect(text).not.toContain('Kategorie');
    expect(text).not.toContain('was mit Salami');
    expect(text).not.toContain('nennt passende Gerichte');
  });

  it('is no other topic', () => {
    const otherTopics = flow.global_prompt
      .split('\n')
      .find((line) => line.includes('Da kann ich leider nicht helfen.'));
    expect(otherTopics).toContain('Fragen zur Karte');
  });
});

// Der Server findet ein Gericht jetzt auch mit der Sorte davor oder dahinter und über seine Nummer. Darum prüft die KI
// jeden neu oder anders genannten Namen neu, sagt nie von sich aus, dass es ein Gericht nicht gibt, und gibt die Sorte
// mit, auch aus einem früheren Satz. Fragt der Server ohne Kandidaten, welches Gericht gemeint ist, geht wieder der Name
// (query) hin, nicht eine Kennung.
describe('finding a dish by kind or number', () => {
  const takePrompt = (): string => {
    const node = generated().flow.nodes.find((n) => n.id === 'take');
    return node?.instruction?.text ?? '';
  };
  const queryDescription = (): string => {
    const check = generated().flow.tools.find((t) => t.name === 'check_menu_item');
    const properties = check?.parameters['properties'];
    const query =
      typeof properties === 'object' && properties !== null
        ? Reflect.get(properties, 'query')
        : undefined;
    const description =
      typeof query === 'object' && query !== null ? Reflect.get(query, 'description') : undefined;
    return typeof description === 'string' ? description : '';
  };

  it('rechecks every newly or differently named dish and never reports a missing dish on its own', () => {
    const text = takePrompt();
    expect(text).toContain(
      'Nennt der Gast nach einer Rückfrage oder nachdem das System ein Gericht nicht gefunden hat, einen Namen oder eine Nummer neu oder anders, prüf ihn wieder mit check_menu_item, auch wenn er einem früheren ähnelt.',
    );
    expect(text).toContain(
      'Ob es ein Gericht gibt, sagst du nie von dir aus; das sagt nur das System.',
    );
  });

  it('gives the name or number again as query when the system asks which dish without candidates', () => {
    expect(takePrompt()).toContain(
      'Fragt das System danach, welches Gericht, ohne Gerichte zur Auswahl zu nennen, gib Namen oder Nummer wieder als query, mit der Sorte, wenn der Gast sie genannt hat („Pizza", dann „Vesuvio": „Pizza Vesuvio").',
    );
  });

  it('describes query as name or number with the kind, from any earlier sentence, and not size, quantity or extras', () => {
    const query = queryDescription();
    expect(query).toContain(
      'Name oder Nummer des Gerichts oder Angebots, wie der Gast sie sagt, mit der Sorte davor, wenn er sie genannt hat, auch aus einem früheren Satz',
    );
    expect(query).toContain('Nicht Größe, Menge, Extras oder „ohne".');
    expect(query).toContain('Für jeden Namen, den der Gast neu oder anders nennt');
    // Die alte Einschränkung „nur beim ersten Aufruf“ widersprach dem erneuten Prüfen.
    expect(query).not.toContain('Nur beim ersten Aufruf');
    expect(query).not.toContain('Kategorie');
  });
});

// Die Namen der Karte in den Anweisungen (ADR 0068 Nachtrag 2026-12-23): Gerichte und Größen stehen als Daten nur im
// Aufnahme-Knoten, nur zum Verstehen. Nie Preise, Verfügbarkeit, Allergene, Zutaten oder Nummern-Zuordnung. Eine zu große
// Karte entfällt ganz, nicht halb; dann ist die Aufnahme wie ohne Liste.
describe('the menu names in the order-taking node', () => {
  const takeOf = (overrides: Parameters<typeof generated>[0] = {}): string => {
    const node = generated(overrides).flow.nodes.find((n) => n.id === 'take');
    return node?.instruction?.text ?? '';
  };

  it('lists the dishes and the sizes as data, framed as understanding only', () => {
    const text = takeOf();
    expect(text).toContain(`${RETELL_MENU_DISH_PREFIX}${[...DISH_NAMES].join(', ')}`);
    expect(text).toContain(`${RETELL_MENU_SIZE_PREFIX}${[...SIZE_NAMES].join(', ')}`);
    expect(text).toContain('nur damit du den Gast richtig verstehst');
    expect(text).toContain('Lies die Liste nie vor und biete nichts daraus von dir aus an.');
  });

  it('keeps the list out of the global prompt, where it would weigh on every node', () => {
    const { flow } = generated();
    expect(flow.global_prompt).not.toContain(RETELL_MENU_DISH_PREFIX);
    expect(flow.global_prompt).not.toContain(RETELL_MENU_SIZE_PREFIX);
  });

  it('tells how to use a near-match and a size, and keeps the rule to never guess', () => {
    const text = takeOf();
    expect(text).toContain('einen grünen Salat');
    expect(text).toContain('Frutti di Maro');
    expect(text).toContain('„Meinen Sie …?"');
    expect(text).toContain('die Partygröße');
    // Die „Rate nie“-Regel steht weiter im globalen Prompt.
    expect(generated().flow.global_prompt).toContain('Rate nie.');
  });

  it('gives the name of the list in place of the words of the guest, with the kind and number he said', () => {
    // Ohne diesen Vorrang stünde die Liste gegen die Beschreibung von `query` („wie der Gast sie sagt“).
    expect(takeOf()).toContain(
      'gib als query den Namen aus der Liste statt seiner Worte, mit Sorte und Nummer davor, wenn er sie genannt hat',
    );
  });

  it('puts only the bare names on the two data lines, nothing about price or availability', () => {
    const lines = takeOf().split('\n');
    const dishLine = lines.find((line) => line.startsWith(RETELL_MENU_DISH_PREFIX)) ?? '';
    const sizeLine = lines.find((line) => line.startsWith(RETELL_MENU_SIZE_PREFIX)) ?? '';
    expect(dishLine).toBe(`${RETELL_MENU_DISH_PREFIX}${[...DISH_NAMES].join(', ')}`);
    expect(sizeLine).toBe(`${RETELL_MENU_SIZE_PREFIX}${[...SIZE_NAMES].join(', ')}`);
    // Nur Namen: kein Betrag, keine Verfügbarkeit, keine Zutat auf den Datenzeilen.
    for (const line of [dishLine, sizeLine]) {
      expect(line).not.toMatch(/€|\bEUR\b|\bEuro\b|verfügbar|kostet/);
    }
  });

  it('passes the setup check even though a size name reads like a measure', () => {
    // „0,33 l“ ist eine Größe, kein Preis: Die Prüfliste blendet die Namenszeilen aus ihren Text-Regeln aus.
    expect(SIZE_NAMES).toContain('0,33 l');
    expect(checkRetellSetup(generated())).toEqual([]);
    expect(menuNamesLeftOut(specWith())).toBe(false);
  });

  it('drops the whole list when it would not fit, leaving the order-taking as without a list', () => {
    const huge = manyNames(300);
    const withList = takeOf();
    const text = takeOf({ prompt_dish_names: huge });
    expect(text).not.toContain(RETELL_MENU_DISH_PREFIX);
    expect(text).not.toContain('nur damit du den Gast richtig verstehst');
    // Ohne Liste ist der Aufnahme-Prompt wieder die reine Vorlage.
    expect(withList.length).toBeGreaterThan(text.length);
    expect(menuNamesLeftOut(specWith({ prompt_dish_names: huge }))).toBe(true);
    expect(checkRetellSetup(generated({ prompt_dish_names: huge }))).toEqual([]);
    expect(huge.join(', ').length).toBeGreaterThan(RETELL_MENU_NAMES_PROMPT_MAX_CHARS);
  });

  it('shows no list for an empty menu, and nothing is left out', () => {
    const text = takeOf({ menu_names: [], prompt_dish_names: [], prompt_size_names: [] });
    expect(text).not.toContain(RETELL_MENU_DISH_PREFIX);
    expect(text).not.toContain(RETELL_MENU_SIZE_PREFIX);
    expect(
      menuNamesLeftOut(specWith({ menu_names: [], prompt_dish_names: [], prompt_size_names: [] })),
    ).toBe(false);
  });
});

// Nur die Ansicht im Dashboard: Ohne Positionen legt Retell alle Knoten übereinander.
describe('the layout in the dashboard', () => {
  const { flow } = generated();
  const placed = flow.nodes.map((node) => ({ id: node.id, at: node.display_position }));
  const xOf = (id: string): number => placed.find((node) => node.id === id)?.at?.x ?? Number.NaN;

  it('gives every node its own place, none over another', () => {
    for (const a of placed) {
      expect(a.at, a.id).toBeDefined();
      for (const b of placed) {
        if (a.id === b.id || a.at === undefined || b.at === undefined) continue;
        const apart = Math.abs(a.at.x - b.at.x) >= 500 || Math.abs(a.at.y - b.at.y) >= 400;
        expect(apart, `${a.id} / ${b.id}`).toBe(true);
      }
    }
  });

  it('runs from left to right along the order', () => {
    const way = [
      'start',
      'take',
      'delivery',
      'quote',
      'quote_check',
      'summary',
      'order',
      'end_ordered',
    ];
    const xs = way.map(xOf);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(way.length);
  });
});

// Die Vorlage nimmt die Bestellung vollständig auf (ADR 0070): Angebot mit Name und Adresse, die Zusammenfassung des
// Servers, auf das ausdrückliche Ja `create_order` mit der Nummer des Angebots, danach genau ein freigegebener Endsatz.
describe('the order from the quote to create_order', () => {
  const toolNamed = (name: string) => {
    const tool = generated().flow.tools.find((t) => t.name === name);
    if (tool === undefined) throw new Error(`Testaufbau: Werkzeug ${name} fehlt`);
    return tool;
  };
  const nodeById = (flow: RetellFlow, id: string): RetellNode => {
    const node = flow.nodes.find((n) => n.id === id);
    if (node === undefined) throw new Error(`Testaufbau: Knoten ${id} fehlt`);
    return node;
  };

  it('is a new version of the template', () => {
    expect(RETELL_TEMPLATE_VERSION).toBe(13);
  });

  it('passes the setup check with a node that creates the order', () => {
    const setup = generated();
    expect(checkRetellSetup(setup)).toEqual([]);
    const createOrder = toolNamed('create_order');
    const callers = setup.flow.nodes.filter(
      (node) =>
        node.tool_id === createOrder.tool_id || node.tool_ids?.includes(createOrder.tool_id),
    );
    expect(callers.map((node) => node.type)).toEqual(['function']);
  });

  it('lets create_order send only the number of the quote, filled in by Retell', () => {
    const tool = toolNamed('create_order');
    expect(RetellCreateOrderParametersSchema.safeParse(tool.parameters).success).toBe(true);
    expect({ timeout_ms: tool.timeout_ms, max_retry: tool.max_retry }).toEqual({
      timeout_ms: RETELL_SETUP_LIMITS.createOrderTimeoutMs,
      max_retry: RETELL_SETUP_LIMITS.createOrderMaxRetry,
    });
    expect(tool.speak_during_execution).toBe(false);
    expect(tool.speak_after_execution).toBe(false);
    expect(tool.response_variables).toEqual(RETELL_ORDER_RESPONSE_VARIABLES);
    expect(tool.execution_status_variable).toBe(RETELL_ORDER_VARIABLES.status);
  });

  it('lets quote_order keep the number, the summary and the outcome of the quote from the answer', () => {
    const tool = toolNamed('quote_order');
    expect(tool.response_variables).toMatchObject({
      ...RETELL_QUOTE_VARIABLE_FIELDS,
      ...RETELL_QUOTE_OUTCOME_FIELDS,
    });
    expect(tool.execution_status_variable).toBe(RETELL_QUOTE_VARIABLES.status);
    expect(tool.speak_during_execution).toBe(false);
    expect(tool.speak_after_execution).toBe(false);
  });

  it('starts every variable of the quote and of create_order empty', () => {
    const defaults = generated().flow.default_dynamic_variables;
    for (const name of [
      ...Object.keys(RETELL_QUOTE_VARIABLE_FIELDS),
      ...Object.values(RETELL_QUOTE_VARIABLES),
      ...Object.values(RETELL_ORDER_VARIABLES),
    ]) {
      expect(defaults[name], name).toBe('');
    }
  });

  // Fehlt dem Angebot der Name oder die Straße, fragt die KI mit dem Satz des Servers danach und legt das Angebot
  // nach der Antwort neu an. Will der Gast doch nichts bestellen, endet das Gespräch ohne Bestellung; will er etwas
  // ändern, geht es zurück in die Aufnahme.
  it.each(['ask_name', 'ask_street', 'ask_phone'])(
    'asks with the sentence of the server on %s and quotes again',
    (step) => {
      const { flow } = generated();
      const quote = flow.nodes.find(
        (node) => node.type === 'function' && node.tool_id === toolNamed('quote_order').tool_id,
      );
      const edges = flow.nodes.flatMap(edgesOf).filter((edge) => {
        const condition = edge.transition_condition;
        return (
          condition.type === 'equation' &&
          condition.equations.some(
            (eq) => eq.left === `{{${RETELL_QUOTE_VARIABLES.next}}}` && eq.right === step,
          )
        );
      });
      // Nach dem Angebot und nach seiner stillen Berichtigung: zwei Prüfstellen, dieselbe Rückfrage.
      expect(edges).toHaveLength(2);
      expect(new Set(edges.map((edge) => edge.destination_node_id)).size).toBe(1);
      const ask = nodeById(flow, edges[0]?.destination_node_id ?? '');
      expect(ask.type).toBe('conversation');
      expect(ask.instruction).toEqual({
        type: 'static_text',
        text: `{{${RETELL_QUOTE_VARIABLES.say}}}`,
      });
      expect(ask.always_edge).toBeUndefined();
      expect(ask.else_edge?.destination_node_id).toBe(quote?.id);
      const cancel = (ask.edges ?? []).map((edge) => nodeById(flow, edge.destination_node_id));
      expect(cancel.map((node) => node.type)).toEqual(['end', 'subagent']);
      expect(cancel[0]?.instruction?.text ?? '').not.toMatch(/aufgenommen/);
    },
  );
});

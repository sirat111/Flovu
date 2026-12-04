import {
  buildRetellSetup,
  RETELL_FUNCTION_TIMEOUT_MS,
  RETELL_MODEL,
  RETELL_TEMPLATE_VERSION,
} from '@fluvo/module-voice';
import {
  OrderCheckAnswerSchema,
  RETELL_MAX_BOOSTED_KEYWORDS,
  RetellSetupSchema,
  type RetellFlow,
  type RetellNode,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  BASE_URL,
  edgesOf,
  GREETING,
  generated,
  manyNames,
  RESTAURANT_NAME,
  RETELL_BUILTIN_VARIABLES,
  specWith,
  startNode,
  stringsOf,
} from './helpers/retell-setup.js';

// Die Vorlage im Retell-Adapter (ADR 0068 Punkt 1): aus einer `AgentSpec` die Einrichtung als Daten, Ablauf nach
// Variante A des Studios. Geprüft werden Regeln, nicht Wortlaute — außer der KI-Ansage S1, die wörtlich und als erster
// Satz kommt ([FEST 14]). Herkunft der Werte: Leitplanken R1–R14 (`retell-ai/flow/bestellung/leitplanken.md`),
// Fristen aus `funktionen.md` §1, Modell nach E27. Erfundene Namen, Server unter `.invalid`.

// R8 und `funktionen.md` §1: die drei Prüf-Funktionen mit 4 s und ohne Wiederholung. Weitere Funktionen (Anlegen,
// Übergabe) beantwortet der Server heute nicht. Die gemerkte Adresse (`get_customer_by_phone`) fehlt, solange die
// Vorlage keine Bestellung anlegt: Ohne Anlegen soll keine gemerkte Adresse vorgelesen werden (Datensparsamkeit).
const FUNCTION_LIMITS: Readonly<Record<string, { timeout_ms: number; max_retry: number }>> = {
  check_menu_item: { timeout_ms: 4000, max_retry: 0 },
  validate_address: { timeout_ms: 4000, max_retry: 0 },
  quote_order: { timeout_ms: 4000, max_retry: 0 },
};

const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function render(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(VARIABLE, (_match, name: string) => values[name] ?? `{{${name}}}`);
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
      expect(spoken).toMatch(
        /^Hallo, Sie sprechen mit dem KI-Assistenten von Trattoria Probe \(erfunden\)\. /,
      );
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

  it('uses the model of the template', () => {
    expect(RETELL_MODEL).toBe('gpt-4.1');
    expect(generated().flow.model_config.primary.model).toBe(RETELL_MODEL);
  });

  describe('functions', () => {
    it('offers the three checks of the server, each at the one functions address', () => {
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

    it('waits as long as R8 says and never longer than the adapter tells Retell', () => {
      for (const tool of generated().flow.tools) {
        const limits = FUNCTION_LIMITS[tool.name];
        expect(limits).toBeDefined();
        expect({ timeout_ms: tool.timeout_ms, max_retry: tool.max_retry }).toEqual(limits);
        expect(tool.timeout_ms).toBeLessThanOrEqual(RETELL_FUNCTION_TIMEOUT_MS);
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
        const setup = generated({ menu_names: names });
        for (const list of lists(setup)) {
          expect(list.length).toBeLessThanOrEqual(RETELL_MAX_BOOSTED_KEYWORDS);
          for (const word of list) expect(names).toContain(word);
        }
      }
    });

    it('picks the same words for the same large menu', () => {
      const names = manyNames(150);
      expect(lists(generated({ menu_names: names }))).toEqual(
        lists(generated({ menu_names: names })),
      );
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

// Diese Vorlage legt keine Bestellung an, legt keinen Rückruf-Zettel an und stellt nicht durch. Jeder Weg zum Menschen
// endet deshalb im ehrlichen Endsatz, ohne vorher einen Satz des Servers zu sprechen, der ein Verbinden verspricht.
describe('handing over without a broken promise', () => {
  const PROMISE = /verbinde|verbunden|zurückruf|ruft sie[^.]*zurück/i;
  const HANDOVER = new Set(['hand_to_human', 'check_failed', 'unknown_tool']);

  const nodeById = (flow: RetellFlow, id: string): RetellNode => {
    const node = flow.nodes.find((n) => n.id === id);
    if (node === undefined) throw new Error(`Testaufbau: Knoten ${id} fehlt`);
    return node;
  };

  it('goes from every handover result straight to an end that promises nothing', () => {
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
      const end = nodeById(flow, edge.destination_node_id);
      expect(end.type).toBe('end');
      expect(end.instruction?.type).toBe('static_text');
      expect(end.instruction?.text ?? '').not.toMatch(PROMISE);
    }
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

  it('has a global way out for a guest who wants a person or complains, ending honestly', () => {
    const { flow } = generated();
    const global = flow.nodes.filter((node) => 'global_node_setting' in node);
    expect(global).toHaveLength(1);
    const [node] = global;
    expect(node?.type).toBe('end');
    expect(node?.instruction?.text ?? '').not.toMatch(PROMISE);
    expect(JSON.stringify(node?.['global_node_setting'])).toMatch(/Mensch/);
    expect(JSON.stringify(node?.['global_node_setting'])).toMatch(/beschwer/);
  });
});

// Retell legt Felder einer Antwort in Variablen ab. Fehlt ein Feld in einer Antwort, bleibt vermutlich der alte Wert
// stehen. Darum liest der Ablauf ein Feld nur, wenn es in jeder Antwortform des Servers steht, die an dieser Stelle
// möglich ist: entweder in jeder Form überhaupt (`ok`, `say`), oder in jeder Form mit demselben `ok`, und dann nur mit
// einer Bedingung auf dieses `ok` in derselben Kante.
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

  it('maps only paths that every answer of the server carries, or every answer with the same ok', () => {
    for (const tool of generated().flow.tools) {
      const paths = Object.values(tool.response_variables ?? {});
      expect(paths).toContain('ok');
      for (const path of paths) expect(gateOf(path)).toBeDefined();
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
  it('ends the call on any answer of the quote it does not recognise', () => {
    const { flow } = generated();
    const branch = flow.nodes.find((node) => node.type === 'branch');
    const fallback = branch?.else_edge?.destination_node_id;
    expect(flow.nodes.find((node) => node.id === fallback)?.type).toBe('end');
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

  it('does not offer the remembered address while nothing is ordered', () => {
    expect(generated().flow.tools.map((tool) => tool.name)).not.toContain('get_customer_by_phone');
  });
});

import { buildFallbackSetup, RETELL_FALLBACK_TEMPLATE_VERSION } from '@fluvo/module-voice';
import { RetellSharedSetupSchema } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  digitsOf,
  EVENTS_URL,
  FALLBACK_MAX_CALL_DURATION_MS,
  fallbackGreeting,
  fallbackSpecWith,
  nodeById,
  privacyNotice,
  RESTAURANT_NAME,
  startNodeOf,
  stringsOf,
  TRANSFER_FAILED,
  TRANSFER_NUMBER,
  transferNodesOf,
} from './helpers/retell-fallback-setup.js';
import { generated } from './helpers/retell-setup.js';

// Die Vorlage des Notfall-Agenten: Startknoten S16 wörtlich mit Name und Datenschutzhinweis fest im Text, nicht
// unterbrechbar; danach kalt per SIP REFER an die zweite Nummer als feste E.164-Nummer; startet das Durchstellen nicht,
// S15. Ohne Server, ohne Werkzeuge, ohne Variablen, strengste Speicherstufe, 2 Minuten. Erfundene Namen, Rufnummern aus
// dem Bereich +49 30 23125 xxx.

const setup = () => buildFallbackSetup(fallbackSpecWith());

const transferNode = () => {
  const nodes = transferNodesOf(setup());
  expect(nodes).toHaveLength(1);
  const node = nodes[0];
  if (node === undefined) throw new Error('Testaufbau: kein Durchstell-Knoten');
  return node;
};

describe('buildFallbackSetup', () => {
  it('yields a setup in the shape both agents share', () => {
    expect(RetellSharedSetupSchema.safeParse(setup()).success).toBe(true);
  });

  it('is pure: the same spec gives the same setup', () => {
    expect(setup()).toEqual(setup());
  });

  it('refuses a spec made for another version of the fallback template', () => {
    expect(() => setup()).not.toThrow();
    expect(() =>
      buildFallbackSetup(
        fallbackSpecWith({ template_version: RETELL_FALLBACK_TEMPLATE_VERSION + 1 }),
      ),
    ).toThrow();
  });

  describe('starts with S16', () => {
    it('spoken by the agent first, from the start node, as a fixed text', () => {
      const s = setup();
      expect(s.flow.start_speaker).toBe('agent');
      const start = startNodeOf(s);
      expect(start.type).toBe('conversation');
      expect(start.instruction?.type).toBe('static_text');
      expect('begin_message' in s.agent).toBe(false);
    });

    it('word for word with the restaurant name in the text, without the privacy notice', () => {
      expect(startNodeOf(setup()).instruction?.text).toBe(fallbackGreeting(RESTAURANT_NAME));
    });

    it('word for word with S27 in the text, when the privacy notice is on', () => {
      const s = buildFallbackSetup(fallbackSpecWith({ privacy_notice: true }));
      expect(startNodeOf(s).instruction?.text).toBe(
        fallbackGreeting(RESTAURANT_NAME, privacyNotice(RESTAURANT_NAME)),
      );
    });

    it('that the caller cannot interrupt', () => {
      expect(startNodeOf(setup()).interruption_sensitivity).toBe(0);
    });

    it('and moves on to the transfer without waiting for an answer', () => {
      const s = setup();
      const start = startNodeOf(s);
      expect(start.skip_response_edge?.destination_node_id).toBe(transferNode().id);
      expect(start.edges ?? []).toEqual([]);
    });
  });

  // Fällt der Server aus, kommt keine Variable an; jede Variable bliebe als Klammer stehen oder würde leer gesprochen.
  it('uses no variable anywhere', () => {
    const s = setup();
    expect(s.flow).not.toHaveProperty('default_dynamic_variables');
    expect(stringsOf(s).filter((text) => text.includes('{{'))).toEqual([]);
  });

  describe('transfers', () => {
    it('cold by SIP REFER', () => {
      expect(transferNode().transfer_option).toEqual({
        type: 'cold_transfer',
        cold_transfer_mode: 'sip_refer',
      });
    });

    it('to the second number as a fixed E.164 number', () => {
      expect(transferNode().transfer_destination).toEqual({
        type: 'predefined',
        number: TRANSFER_NUMBER,
      });
    });

    it('without a sentence of its own', () => {
      expect(transferNode().instruction).toBeUndefined();
    });

    it('and says S15 if the transfer does not start', () => {
      const s = setup();
      const failedEdge = transferNode().edge;
      expect(failedEdge).toBeDefined();
      const end = nodeById(s, failedEdge?.destination_node_id ?? '');
      expect(end.type).toBe('end');
      expect(end.instruction).toEqual({ type: 'static_text', text: TRANSFER_FAILED });
    });

    it('and speaks S15 before it hangs up', () => {
      const ends = setup().flow.nodes.filter((node) => node.type === 'end');
      expect(ends).toHaveLength(1);
      expect(ends.map((node) => node['speak_during_execution'])).toEqual([true]);
    });
  });

  it('carries the second number nowhere but in the transfer node', () => {
    const s = setup();
    const outside = {
      ...s,
      flow: { ...s.flow, nodes: s.flow.nodes.filter((n) => n.type !== 'transfer_call') },
    };
    const digits = digitsOf(TRANSFER_NUMBER);
    expect(stringsOf(outside).filter((text) => digitsOf(text).includes(digits))).toEqual([]);
  });

  it('has no tools, no function node and no flex mode', () => {
    const s = setup();
    expect(s.flow).not.toHaveProperty('tools');
    expect(s.flow.flex_mode).not.toBe(true);
    for (const node of s.flow.nodes) {
      expect(node.type).not.toBe('function');
      expect(node.type).not.toBe('code');
      expect(node.tool_id).toBeUndefined();
      expect(node.tool_ids ?? []).toEqual([]);
    }
  });

  // Lässt Retell eine leere Angabe beim Zurücklesen weg, hielte die Gegenprobe das für eine Abweichung.
  it('sends no empty list, text or object', () => {
    const emptyValues = (value: unknown, path: string): string[] => {
      if (value === '' || value === null) return [path];
      if (typeof value !== 'object') return [];
      const entries = Object.entries(value);
      return entries.length === 0
        ? [path]
        : entries.flatMap(([key, entry]) => emptyValues(entry, `${path}.${key}`));
    };
    expect(emptyValues(setup(), 'setup')).toEqual([]);
    expect(setup().agent).not.toHaveProperty('boosted_keywords');
  });

  it('keeps nothing longer than needed: strictest storage, shortest retention, no contact memory', () => {
    const { agent } = setup();
    expect(agent.data_storage_setting).toBe('basic_attributes_only');
    expect(agent.data_storage_retention_days).toBe(1);
    expect(agent.contact_memory_config).toEqual({ enable_read: false, enable_update: false });
    expect(agent.enable_dnc_detection).toBe(false);
  });

  it('ends every call after 2 minutes at the latest', () => {
    expect(setup().agent.max_call_duration_ms).toBe(FALLBACK_MAX_CALL_DURATION_MS);
  });

  // Nur das Ende des Anrufs kommt beim Server an: Daran erkennt er einen Notfall-Agenten, der ohne seine Entscheidung
  // abgehoben hat. Kein Ereignis mit Transkript, keine Auswertung danach.
  it('sends only call_ended to a fixed events address, with no analysis', () => {
    const { agent } = setup();
    expect(agent.webhook_events).toEqual(['call_ended']);
    expect(agent.webhook_url).toBe(EVENTS_URL);
    expect(agent.post_call_analysis_data ?? []).toEqual([]);
  });

  it('names the agent without the restaurant name and apart from the order agent', () => {
    const { agent } = setup();
    expect(agent.agent_name).not.toContain(RESTAURANT_NAME);
    expect(agent.agent_name).not.toBe(generated().agent.agent_name);
  });
});

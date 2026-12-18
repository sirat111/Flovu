import { RETELL_FALLBACK_TEMPLATE_VERSION } from '@fluvo/module-voice';
import type { FallbackAgentSpec, RetellNode, RetellSetup } from '@fluvo/schemas';

// Beschreibung und Einrichtung des Notfall-Agenten für die Tests seiner Vorlage und Prüfliste. Die Sätze stehen hier
// wörtlich aus dem Studio (`retell-ai/flow/bestellung/texte.md` S15, S16, S27), damit die Tests nicht gegen den Bauer
// selbst prüfen. Erfundene Namen, Rufnummern aus dem Bereich +49 30 23125 xxx, der Server unter `.invalid`.

export const BASE_URL = 'https://fluvo-test.invalid';
export const EVENTS_URL = `${BASE_URL}/api/voice/retell/events`;
export const RESTAURANT_NAME = 'Trattoria Notruf (erfunden)';
export const TRANSFER_NUMBER = '+493023125001';
export const OTHER_NUMBER = '+493023125009';

// S16: KI-Hinweis zuerst, dann Name und Datenschutzhinweis fest im Text, dann die Ankündigung des Durchstellens.
export const fallbackGreeting = (name: string, notice = ''): string =>
  `KI-Assistent von ${name}. ${notice}Ich kann gerade keine Bestellung aufnehmen und verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an.`;

// S27 mit eingesetztem Namen und dem Leerzeichen, mit dem er in S16 vor dem Rest des Satzes steht.
export const privacyNotice = (name: string): string =>
  `Ihre Angaben nutzt ${name} nur für Ihre Bestellung. Mehr zum Datenschutz steht auf der Webseite des Restaurants. `;

// S15: Durchstellen gescheitert, ohne Rückrufnummer.
export const TRANSFER_FAILED =
  'Das Durchstellen hat leider nicht geklappt. Bitte rufen Sie später noch einmal an. Auf Wiederhören!';

// Höchstdauer des Notfall-Agenten (Leitplanke R6): 2 Minuten.
export const FALLBACK_MAX_CALL_DURATION_MS = 120_000;

export function fallbackSpecWith(overrides: Partial<FallbackAgentSpec> = {}): FallbackAgentSpec {
  return {
    role: 'fallback',
    restaurant_name: RESTAURANT_NAME,
    privacy_notice: false,
    transfer_number: TRANSFER_NUMBER,
    template_version: RETELL_FALLBACK_TEMPLATE_VERSION,
    server_base_url: BASE_URL,
    ...overrides,
  };
}

// Eine von Hand geschriebene, richtige Einrichtung des Notfall-Agenten: S16 → kalt per SIP REFER an die zweite Nummer →
// bei Fehlschlag S15. Unabhängig vom Bauer, damit die Prüfliste nicht nur das erkennt, was der Bauer gerade baut.
export function validFallbackSetup(): RetellSetup {
  return {
    flow: {
      start_speaker: 'agent',
      start_node_id: 'greeting',
      flex_mode: false,
      global_prompt: '',
      model_config: { type: 'cascading', primary: { model: 'gpt-4.1' }, temperature: 0 },
      tools: [],
      default_dynamic_variables: {},
      nodes: [
        {
          id: 'greeting',
          name: 'KI-Ansage',
          type: 'conversation',
          instruction: { type: 'static_text', text: fallbackGreeting(RESTAURANT_NAME) },
          interruption_sensitivity: 0,
          skip_response_edge: {
            id: 'e_greeting',
            transition_condition: { type: 'prompt', prompt: 'Skip response' },
            destination_node_id: 'transfer',
          },
        },
        {
          id: 'transfer',
          name: 'Durchstellen',
          type: 'transfer_call',
          transfer_destination: { type: 'predefined', number: TRANSFER_NUMBER },
          transfer_option: { type: 'cold_transfer', cold_transfer_mode: 'sip_refer' },
          edge: {
            id: 'e_transfer_failed',
            transition_condition: { type: 'prompt', prompt: 'Transfer failed' },
            destination_node_id: 'transfer_failed',
          },
        },
        {
          id: 'transfer_failed',
          name: 'Durchstellen gescheitert',
          type: 'end',
          instruction: { type: 'static_text', text: TRANSFER_FAILED },
        },
      ],
    },
    agent: {
      agent_name: 'flovu Notfall',
      voice_id: 'cartesia-Lina',
      language: 'de-DE',
      timezone: 'Europe/Berlin',
      data_storage_setting: 'basic_attributes_only',
      data_storage_retention_days: 1,
      contact_memory_config: { enable_read: false, enable_update: false },
      enable_dnc_detection: false,
      webhook_url: EVENTS_URL,
      webhook_events: ['call_ended'],
      max_call_duration_ms: FALLBACK_MAX_CALL_DURATION_MS,
      reminder_trigger_ms: 10_000,
      reminder_max_count: 2,
      end_call_after_silence_ms: 30_000,
      enable_dynamic_responsiveness: true,
      boosted_keywords: [],
      guardrail_config: { input_topics: [], output_topics: [] },
    },
  };
}

// Eine Kopie der richtigen Einrichtung, an der ein Test genau eine Stelle verdirbt.
export function brokenFallback(mutate: (setup: RetellSetup) => void): RetellSetup {
  const setup = structuredClone(validFallbackSetup());
  mutate(setup);
  return setup;
}

export function nodeById(setup: RetellSetup, id: string): RetellNode {
  const node = setup.flow.nodes.find((n) => n.id === id);
  if (node === undefined) throw new Error(`Testaufbau: Knoten ${id} fehlt`);
  return node;
}

export function startNodeOf(setup: RetellSetup): RetellNode {
  return nodeById(setup, setup.flow.start_node_id);
}

export function transferNodesOf(setup: RetellSetup): RetellNode[] {
  return setup.flow.nodes.filter((n) => n.type === 'transfer_call');
}

// Alle Texte eines Werts, wo immer sie stehen.
export function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

// Die Ziffern einer Nummer ohne Plus, um sie auch in anderer Schreibweise zu finden.
export const digitsOf = (number: string): string => number.replace(/\D/g, '');

import {
  RETELL_EVENTS_PATH,
  RETELL_FALLBACK_AGENT_NAME,
  RETELL_FALLBACK_GREETING_PREFIX,
  RETELL_FALLBACK_GREETING_SUFFIX,
  RETELL_FALLBACK_TRANSFER_FAILED,
  RETELL_PRIVACY_TEXT,
  RETELL_SETUP_LIMITS,
  type FallbackAgentSpec,
  type RetellSharedSetup,
} from '@fluvo/schemas';
import { RETELL_MODEL } from './version.js';

// Die Retell-Einrichtung des Notfall-Agenten eines Restaurants (texte.md S15, S16, funktionen.md §2): KI-Satz S16 → kalt
// per SIP REFER an die zweite Nummer → bei Fehlschlag S15. Rein und ohne Netz; dieselbe Spezifikation ergibt dieselbe
// Einrichtung. Eigene Vorlage mit eigener Version, damit eine Änderung hier nicht den Bestell-Agenten neu abgleicht und
// umgekehrt.
//
// Kein Server, keine Werkzeuge, keine Variablen: Der Agent läuft gerade dann, wenn der Server nichts liefert; eine
// Variable bliebe als Klammer stehen oder würde leer gesprochen. Name und Datenschutzhinweis stehen deshalb fest im Text.
//
// Was er nicht braucht (Werkzeuge, globaler Prompt, Variablen, Hörhilfe), fehlt ganz, statt leer mitzugehen: Lässt Retell
// eine leere Angabe beim Zurücklesen weg, hielte die Gegenprobe das für eine Abweichung, und der Agent ginge nicht live.
// Dass dort nichts steht, prüft sie trotzdem.

export const FALLBACK_TEMPLATE_VERSION = 2;

const VOICE_ID = 'cartesia-Lina';
const TIMEZONE = 'Europe/Berlin';

const NODE = {
  greeting: 'greeting',
  transfer: 'transfer',
  transferFailed: 'transfer_failed',
} as const;

// S27 mit eingesetztem Namen und dem Leerzeichen, mit dem er in S16 vor der Ankündigung steht; aus, solange der Hinweis
// nicht eingeschaltet ist.
function noticeOf(spec: FallbackAgentSpec): string {
  if (!spec.privacy_notice) return '';
  return `${RETELL_PRIVACY_TEXT.replace('{{restaurant_name}}', () => spec.restaurant_name)} `;
}

// S16: KI-Hinweis mit Namen, dann der Datenschutzhinweis, dann die Ankündigung des Durchstellens — alles fest im Text.
function greetingOf(spec: FallbackAgentSpec): string {
  return `${RETELL_FALLBACK_GREETING_PREFIX}${spec.restaurant_name}. ${noticeOf(spec)}${RETELL_FALLBACK_GREETING_SUFFIX}`;
}

function flowOf(spec: FallbackAgentSpec): RetellSharedSetup['flow'] {
  return {
    start_speaker: 'agent',
    start_node_id: NODE.greeting,
    flex_mode: false,
    model_config: { type: 'cascading', primary: { model: RETELL_MODEL }, temperature: 0 },
    nodes: [
      {
        id: NODE.greeting,
        name: 'KI-Ansage S16',
        type: 'conversation',
        instruction: { type: 'static_text', text: greetingOf(spec) },
        interruption_sensitivity: 0,
        // Ohne Antwort des Gastes weiter zum Durchstellen: Der Agent nimmt nur ab und verbindet.
        skip_response_edge: {
          id: 'e_greeting',
          transition_condition: { type: 'prompt', prompt: 'Skip response' },
          destination_node_id: NODE.transfer,
        },
      },
      {
        id: NODE.transfer,
        name: 'Durchstellen',
        type: 'transfer_call',
        transfer_destination: { type: 'predefined', number: spec.transfer_number },
        transfer_option: { type: 'cold_transfer', cold_transfer_mode: 'sip_refer' },
        // Nach dem Versuch: Startet das Durchstellen nicht, endet der Anruf mit S15.
        edge: {
          id: 'e_transfer_failed',
          transition_condition: { type: 'prompt', prompt: 'Transfer failed' },
          destination_node_id: NODE.transferFailed,
        },
      },
      {
        id: NODE.transferFailed,
        name: 'Durchstellen gescheitert S15',
        type: 'end',
        // Sonst legte Retell sofort auf, und der Gast hörte S15 nicht.
        speak_during_execution: true,
        instruction: { type: 'static_text', text: RETELL_FALLBACK_TRANSFER_FAILED },
      },
    ],
  };
}

function agentOf(spec: FallbackAgentSpec): RetellSharedSetup['agent'] {
  const limits = RETELL_SETUP_LIMITS;
  return {
    agent_name: RETELL_FALLBACK_AGENT_NAME,
    voice_id: VOICE_ID,
    language: limits.language,
    timezone: TIMEZONE,
    data_storage_setting: limits.dataStorageSetting,
    data_storage_retention_days: limits.dataStorageRetentionDays,
    contact_memory_config: { enable_read: false, enable_update: false },
    enable_dnc_detection: false,
    webhook_url: `${spec.server_base_url}${RETELL_EVENTS_PATH}`,
    webhook_events: [...limits.webhookEvents],
    // Leitplanke R6: 2 Minuten. Der Agent verbindet nur; er braucht nicht die volle Höchstdauer des Bestell-Agenten.
    max_call_duration_ms: 120_000,
    reminder_trigger_ms: limits.reminderTriggerMs,
    reminder_max_count: limits.reminderMaxCount,
    end_call_after_silence_ms: limits.endCallAfterSilenceMs,
    enable_dynamic_responsiveness: limits.dynamicResponsiveness,
    guardrail_config: {
      input_topics: [...limits.guardrailInputTopics],
      output_topics: [...limits.guardrailOutputTopics],
    },
  };
}

export function buildFallbackSetup(spec: FallbackAgentSpec): RetellSharedSetup {
  if (spec.template_version !== FALLBACK_TEMPLATE_VERSION) {
    throw new Error('buildFallbackSetup: spec was made for another template version');
  }
  return { flow: flowOf(spec), agent: agentOf(spec) };
}

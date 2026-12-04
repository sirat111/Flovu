import { z } from 'zod';

// Die Einrichtung eines Agenten bei Retell als Daten (Doku-Spiegel des Studios, Stand 2026-12-02): Gesprächsablauf
// (`create-conversation-flow`) und Agent-Einstellungen (`create-agent`). Erzeugt wird sie im Retell-Adapter aus einer
// `AgentSpec`; geprüft gegen die Leitplanken R1–R14 des Studios. Nur die Felder, die fluvo setzt oder prüft, sind
// typisiert; weitere Retell-Felder dürfen dabei sein. Die ID des Ablaufs am Agenten setzt erst der Abgleich.

// Retell nimmt höchstens so viele Hörhilfe-Wörter je Liste, am Agenten wie an einem Knoten.
export const RETELL_MAX_BOOSTED_KEYWORDS = 100;

// Die festen Werte der Einrichtung an einer Stelle: Die Vorlage im Adapter setzt sie, die Prüfliste prüft gegen sie.
// So prüft die Prüfliste nicht gegen den Bauer selbst. Jede Änderung braucht eine neue Vorlagen-Version (ADR 0068).

// S1, KI-Ansage, wörtlich und als erster Satz ([FEST 14], AI Act Art. 50; `retell-ai/flow/bestellung/texte.md` S1).
export const RETELL_GREETING =
  'Hallo, Sie sprechen mit dem KI-Assistenten von {{restaurant_name}}. {{privacy_notice}}Was darf es sein?';

// S27, Datenschutz-Kurzhinweis in der KI-Ansage, und S28, derselbe Text als Antwort auf Fragen zu Datenschutz oder
// Aufzeichnung. Je Restaurant zuschaltbar; bis zur Antwort des Anwalts aus.
export const RETELL_PRIVACY_TEXT =
  'Ihre Angaben nutzt {{restaurant_name}} nur für Ihre Bestellung. Mehr zum Datenschutz steht auf der Webseite des Restaurants.';

// Fester Name jedes Bestell-Agenten, ohne Restaurantnamen: Warnmails von Retell nennen den Agenten.
export const RETELL_AGENT_NAME = 'fluvo Bestellung';

// Pfade am Server; der Ursprung kommt aus der `AgentSpec`.
export const RETELL_FUNCTIONS_PATH = '/api/voice/retell/functions';
export const RETELL_EVENTS_PATH = '/api/voice/retell/events';

// Leitplanken R4–R8, R11, R12 (`leitplanken.md`, `funktionen.md` §1) und das Sprachmodell (E9 offen; bis dahin das
// Modell des Prüfstands).
export const RETELL_SETUP_LIMITS = {
  model: 'gpt-4.1',
  language: 'de-DE',
  dataStorageSetting: 'basic_attributes_only',
  dataStorageRetentionDays: 1,
  maxCallDurationMs: 600_000,
  reminderTriggerMs: 10_000,
  reminderMaxCount: 2,
  endCallAfterSilenceMs: 30_000,
  // Prüf-Funktionen lesen nur: 4 s je Versuch, ohne Wiederholung.
  functionTimeoutMs: 4_000,
  functionMaxRetry: 0,
  webhookEvents: ['call_ended'],
  guardrailInputTopics: ['platform_integrity_jailbreaking'],
  guardrailOutputTopics: [
    'regulated_professional_advice',
    'harassment',
    'child_safety_and_exploitation',
  ],
} as const;

// Die Leitplanken, die `checkRetellSetup` einzeln prüft, in fester Reihenfolge. In Klammern die Herkunft im Studio
// (`retell-ai/flow/bestellung/leitplanken.md`) bzw. die Regel aus CLAUDE.md.
export const RETELL_SETUP_RULES = [
  'greeting', // R1: KI-Ansage S1 wörtlich als fester erster Satz der KI
  'greeting_interruption', // R1: KI-Ansage nicht unterbrechbar
  'flex_mode', // R1: kein Flex Mode
  'privacy_notice', // ADR 0068 Punkt 4: Datenschutz-Kurzhinweis in der KI-Ansage leer oder S27
  'privacy_answer', // Antwort auf Fragen zum Datenschutz leer oder S28
  'transfer_mode', // R2: Durchstellen nur kalt per SIP REFER
  'handover_promise', // kein Versprechen zu verbinden oder zurückzurufen, das der Ablauf nicht hält
  'data_storage', // R4: strengste Speicherstufe, kürzeste Frist
  'contact_memory', // R5: Kontaktgedächtnis und DNC-Erkennung aus
  'max_call_duration', // R6: Höchstdauer
  'silence', // R7: Erinnerung und Ende bei Stille
  'function_endpoint', // ein Eingang für alle Funktionen, mit signiertem `call`
  'function_unknown', // nur Funktionen, die der Server beantwortet
  'function_timeout', // R8: Frist und Wiederholung je Funktion
  'guardrails', // R11: Schutzregeln
  'webhook', // R12: nur `call_ended`, feste Adresse ohne Platzhalter
  'transfer_number_scope', // R13: Durchstell-Nummer nur im Durchstell-Knoten
  'boosted_keywords', // R14: Hörhilfe-Wörter in der Grenze, ohne Platzhalter
  'language', // Deutsch
  'model', // Sprachmodell der Vorlage (E9 offen)
  'price_in_text', // Regel 5: kein Betrag in einem Text, den die KI liest oder spricht
  'variable_default', // jede Variable mit Standardwert
  'test_value', // kein Testwert des Studios
  'phone_number', // Regel 8: keine Rufnummer in der Einrichtung
  'code_node', // Regel 9: keine Code-Knoten (keine zweite Karte, kein Stellvertreter)
  'dangling_reference', // Startknoten, Kanten und Werkzeuge zeigen auf Vorhandenes
  'agent_name', // Agent-Name ohne Restaurantnamen (Warnmails von Retell ohne Bezug zum Restaurant)
] as const;
export const RetellSetupRuleSchema = z.enum(RETELL_SETUP_RULES);
export type RetellSetupRule = z.infer<typeof RetellSetupRuleSchema>;

export const RetellInstructionSchema = z
  .object({ type: z.enum(['static_text', 'prompt']), text: z.string() })
  .strict();
export type RetellInstruction = z.infer<typeof RetellInstructionSchema>;

const RetellEquationSchema = z
  .object({ left: z.string(), operator: z.string().min(1), right: z.string().optional() })
  .strict();

export const RetellTransitionConditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('prompt'), prompt: z.string() }).strict(),
  z
    .object({
      type: z.literal('equation'),
      operator: z.enum(['&&', '||']),
      equations: z.array(RetellEquationSchema).min(1),
    })
    .strict(),
]);

export const RetellEdgeSchema = z
  .object({
    id: z.string().min(1),
    transition_condition: RetellTransitionConditionSchema,
    destination_node_id: z.string().min(1),
  })
  .strict();
export type RetellEdge = z.infer<typeof RetellEdgeSchema>;

// `code` steht in der Liste, damit die Prüfung einen Code-Knoten erkennt; die Vorlage baut keinen.
export const RETELL_NODE_TYPES = [
  'conversation',
  'subagent',
  'extract_dynamic_variables',
  'branch',
  'function',
  'transfer_call',
  'end',
  'code',
] as const;
export const RetellNodeTypeSchema = z.enum(RETELL_NODE_TYPES);
export type RetellNodeType = z.infer<typeof RetellNodeTypeSchema>;

export const RetellNodeSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string().min(1),
  type: RetellNodeTypeSchema,
  instruction: RetellInstructionSchema.optional(),
  interruption_sensitivity: z.number().min(0).max(1).optional(),
  boosted_keywords: z.array(z.string()).optional(),
  edges: z.array(RetellEdgeSchema).optional(),
  else_edge: RetellEdgeSchema.optional(),
  always_edge: RetellEdgeSchema.optional(),
  skip_response_edge: RetellEdgeSchema.optional(),
  edge: RetellEdgeSchema.optional(),
  tool_ids: z.array(z.string()).optional(),
  tool_id: z.string().optional(),
  transfer_destination: z
    .object({ type: z.literal('predefined'), number: z.string() })
    .strict()
    .optional(),
  transfer_option: z
    .object({ type: z.string().min(1), cold_transfer_mode: z.string().optional() })
    .strict()
    .optional(),
});
export type RetellNode = z.infer<typeof RetellNodeSchema>;

export const RetellCustomToolSchema = z.looseObject({
  tool_id: z.string().min(1),
  type: z.literal('custom'),
  name: z.string().min(1),
  url: z.string(),
  method: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
  response_variables: z.record(z.string(), z.string()).optional(),
  execution_status_variable: z.string().optional(),
  speak_during_execution: z.boolean(),
  speak_after_execution: z.boolean(),
  timeout_ms: z.number().int().positive(),
  max_retry: z.number().int().nonnegative(),
  args_at_root: z.boolean().optional(),
});
export type RetellCustomTool = z.infer<typeof RetellCustomToolSchema>;

export const RetellFlowSchema = z.looseObject({
  start_speaker: z.enum(['agent', 'user']),
  start_node_id: z.string().min(1),
  flex_mode: z.boolean().optional(),
  global_prompt: z.string(),
  model_config: z.looseObject({
    type: z.string().min(1),
    primary: z.looseObject({ model: z.string().min(1) }),
    temperature: z.number().optional(),
  }),
  tools: z.array(RetellCustomToolSchema),
  default_dynamic_variables: z.record(z.string(), z.string()),
  nodes: z.array(RetellNodeSchema).min(1),
});
export type RetellFlow = z.infer<typeof RetellFlowSchema>;

export const RETELL_DATA_STORAGE_SETTINGS = [
  'everything',
  'everything_except_pii',
  'basic_attributes_only',
] as const;

export const RetellAgentSettingsSchema = z.looseObject({
  agent_name: z.string().min(1),
  voice_id: z.string().min(1),
  language: z.string().min(1),
  timezone: z.string().min(1),
  data_storage_setting: z.enum(RETELL_DATA_STORAGE_SETTINGS),
  data_storage_retention_days: z.number().int().positive(),
  contact_memory_config: z
    .object({ enable_read: z.boolean(), enable_update: z.boolean() })
    .strict(),
  enable_dnc_detection: z.boolean(),
  webhook_url: z.string(),
  webhook_events: z.array(z.string()),
  post_call_analysis_data: z.array(z.unknown()).optional(),
  max_call_duration_ms: z.number().int().positive(),
  reminder_trigger_ms: z.number().int().positive(),
  reminder_max_count: z.number().int().nonnegative(),
  end_call_after_silence_ms: z.number().int().positive(),
  boosted_keywords: z.array(z.string()),
  guardrail_config: z
    .object({ input_topics: z.array(z.string()), output_topics: z.array(z.string()) })
    .strict(),
});
export type RetellAgentSettings = z.infer<typeof RetellAgentSettingsSchema>;

export const RetellSetupSchema = z
  .object({ flow: RetellFlowSchema, agent: RetellAgentSettingsSchema })
  .strict();
export type RetellSetup = z.infer<typeof RetellSetupSchema>;

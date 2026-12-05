import { z } from 'zod';
import { ProviderAgentIdSchema } from './voice-call.js';

// Antworten der Verwaltungs-API von Retell (Doku-Spiegel `retell-ai/doku/api-references`), soweit der Adapter sie liest.
// Nur die gelesenen Felder sind typisiert; alles Weitere darf dabei sein und wird nicht ausgewertet.

const VersionSchema = z.number().int().nonnegative();

// `create-conversation-flow`, `update-conversation-flow`: Kennung und Version des Ablaufs.
export const RetellFlowVersionSchema = z.looseObject({
  conversation_flow_id: ProviderAgentIdSchema,
  version: VersionSchema,
});
export type RetellFlowVersion = z.infer<typeof RetellFlowVersionSchema>;

// Nur die Kennung eines Agenten: aus einer Antwort, die sonst nicht passt, damit ein womöglich angelegter Agent benannt
// werden kann.
export const RetellAgentIdSchema = z.looseObject({ agent_id: ProviderAgentIdSchema });

// Wohin eine Agent-Version zeigt: Ablauf und dessen Version.
export const RetellFlowEngineSchema = z.looseObject({
  type: z.literal('conversation-flow'),
  conversation_flow_id: ProviderAgentIdSchema,
  version: VersionSchema,
});

// `create-agent`, `get-agent`, `create-agent-version`, `update-agent`: eine Version eines Agenten.
export const RetellAgentVersionSchema = z.looseObject({
  agent_id: ProviderAgentIdSchema,
  version: VersionSchema,
  is_published: z.boolean().optional(),
  response_engine: RetellFlowEngineSchema,
});
export type RetellAgentVersion = z.infer<typeof RetellAgentVersionSchema>;

// `get-agent`, wo entschieden wird, ob in eine Version geschrieben werden darf oder ob sie live ist: Ohne
// `is_published` ist das nicht zu entscheiden.
export const RetellAgentStateSchema = RetellAgentVersionSchema.extend({
  is_published: z.boolean(),
});
export type RetellAgentState = z.infer<typeof RetellAgentStateSchema>;

// `list-agent-versions`: eine Seite der Zusammenfassungen; `base_version` ist die Version, aus der ein Entwurf entstand.
export const RetellAgentVersionSummarySchema = z.looseObject({
  version: VersionSchema,
  is_published: z.boolean(),
  base_version: VersionSchema.optional(),
});
export type RetellAgentVersionSummary = z.infer<typeof RetellAgentVersionSummarySchema>;

export const RetellAgentVersionPageSchema = z.looseObject({
  items: z.array(RetellAgentVersionSummarySchema),
  has_more: z.boolean(),
  pagination_key: z.string().min(1).max(512).optional(),
});

// Fehlerantwort; gelesen wird die Meldung nur, um „nicht gefunden“ von anderen 422 zu unterscheiden, nie weitergegeben.
export const RetellErrorBodySchema = z.looseObject({ message: z.string() });

// Die Meldung, mit der Retell bei 422 ein unbekanntes Objekt beantwortet.
export const RETELL_ASSET_NOT_FOUND_MESSAGE = 'Cannot find requested asset under given api key.';

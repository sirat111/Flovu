import { z } from 'zod';
import { ProviderAgentIdSchema } from './voice-call.js';
import { VoiceAgentRoleSchema } from './voice-agent-spec.js';

// Abgleich der Einrichtung eines Agenten mit dem Telefon-Anbieter (ADR 0068), ohne Anbieter-Formen. Der Stand je
// Restaurant steht in `voice_agent_syncs`; Status und Fehlercodes dort sind per CHECK genau die Werte hier. Keine
// Personendaten, kein Fehlertext des Anbieters: Nach außen gehen nur Codes, Kennungen und Versionen.

// `pending`: Soll und Ist weichen ab oder sind ungeprüft. `synced`: Der Entwurf beim Anbieter entspricht dem Soll und ist
// zurückgelesen. `failed`: nach zu vielen Versuchen aufgegeben, nur der Befehl holt ihn zurück. `retired`: Der Agent ist
// widerrufen; endgültig.
export const VOICE_AGENT_SYNC_STATUSES = ['pending', 'synced', 'failed', 'retired'] as const;
export const VoiceAgentSyncStatusSchema = z.enum(VOICE_AGENT_SYNC_STATUSES);
export type VoiceAgentSyncStatus = z.infer<typeof VoiceAgentSyncStatusSchema>;

// Was beim Anbieter schiefgehen kann, ohne seine Texte. `setup_rejected`: Die Prüfliste hat die Einrichtung vor dem
// Senden abgelehnt. `verify_mismatch`: Die Gegenprobe las etwas anderes zurück, als gesendet wurde.
// `live_flow_shared`: Der Entwurf teilt die Ablauf-Version der veröffentlichten Version; geschrieben wurde nichts, weil
// es die laufenden Anrufe geändert hätte.
export const VOICE_AGENT_ADMIN_ERRORS = [
  'unauthorized',
  'not_found',
  'rate_limited',
  'invalid_request',
  'server_error',
  'timeout',
  'network',
  'unexpected_response',
  'setup_rejected',
  'verify_mismatch',
  'live_flow_shared',
] as const;
export const VoiceAgentAdminErrorSchema = z.enum(VOICE_AGENT_ADMIN_ERRORS);
export type VoiceAgentAdminError = z.infer<typeof VoiceAgentAdminErrorSchema>;

// Was ohne den Anbieter scheitert. `spec_invalid`: Aus Profil und Karte lässt sich keine gültige Einrichtung bauen,
// etwa weil ein Name nicht zur Spezifikation passt; Warten behebt das nicht. `no_agent` und `not_managed` wie im
// Ergebnis eines Abgleichs; der Takt zählt sie als Versuch und gibt nach zu vielen auf.
export const VOICE_AGENT_SETUP_ERRORS = ['spec_invalid', 'no_agent', 'not_managed'] as const;
export const VoiceAgentSetupErrorSchema = z.enum(VOICE_AGENT_SETUP_ERRORS);
export type VoiceAgentSetupError = z.infer<typeof VoiceAgentSetupErrorSchema>;

// Der Fehler, den der Abgleich-Stand bucht und meldet: einer des Anbieters oder einer ohne ihn.
export const VOICE_AGENT_SYNC_ERRORS = [
  ...VOICE_AGENT_ADMIN_ERRORS,
  ...VOICE_AGENT_SETUP_ERRORS,
] as const;
export const VoiceAgentSyncErrorSchema = z.enum(VOICE_AGENT_SYNC_ERRORS);
export type VoiceAgentSyncError = z.infer<typeof VoiceAgentSyncErrorSchema>;

// Schalter für das automatische Veröffentlichen nach einer Kartenänderung. `off` ist der Standard.
export const VOICE_AUTO_PUBLISH_MODES = ['off', 'data_only'] as const;
export const VoiceAutoPublishSchema = z.enum(VOICE_AUTO_PUBLISH_MODES);
export type VoiceAutoPublish = z.infer<typeof VoiceAutoPublishSchema>;

// `http_status`: Status der Antwort des Anbieters, wenn es eine gab. `uncertain`: Der Anbieter kann die Änderung
// trotz des Fehlers ausgeführt haben (Frist, Netz, Serverfehler, unlesbare Antwort oder eine gescheiterte Kontrolle
// danach). `role`: die Rolle des Agenten, der scheiterte, wenn beide Rollen abgeglichen wurden (ADR 0068, Notfall-Agent).
const ProviderErrorSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('provider_error'),
    code: VoiceAgentAdminErrorSchema,
    http_status: z.number().int().min(100).max(599).optional(),
    uncertain: z.literal(true).optional(),
    role: VoiceAgentRoleSchema.optional(),
  })
  .strict();

// Kennungen und Abgleich-Status eines Agenten für die Zusammenfassung beim Anlegen beider Rollen.
const AgentSummarySchema = z
  .object({
    voice_agent_id: z.uuid(),
    provider_agent_id: ProviderAgentIdSchema,
    status: z.enum(['synced', 'pending', 'failed']),
  })
  .strict();

// Was beim Anbieter womöglich ohne Eintrag hier liegt und von Hand gelöscht werden muss: der Ablauf, wenn er sich nicht
// löschen ließ, und der Agent, wenn seine Kennung bekannt ist; mindestens eines von beiden.
export const VoiceAgentOrphansSchema = z.union([
  z
    .object({
      provider_flow_id: ProviderAgentIdSchema,
      provider_agent_id: ProviderAgentIdSchema.optional(),
    })
    .strict(),
  z.object({ provider_agent_id: ProviderAgentIdSchema }).strict(),
]);
export type VoiceAgentOrphans = z.infer<typeof VoiceAgentOrphansSchema>;

// Anlegen bei Anbieter und in `voice_agents`. `spec_invalid`: Aus Profil und Karte lässt sich keine gültige Einrichtung
// bauen; beim Anbieter wurde nichts angelegt. `read_back_error`: angelegt und eingetragen, aber die Gegenprobe ist
// gescheitert, mit dem HTTP-Status in `read_back_http_status`; der Stand ist `pending` oder, nach einem Fehler, den
// Warten nicht behebt, `failed`. `agent_exists`: Das Restaurant hat schon einen aktiven Agenten dieser Rolle; ohne
// `orphaned` wurde nichts beim Anbieter angelegt, mit `orphaned` kam ein gleichzeitiger Lauf zuvor und das hier
// Angelegte ist verwaist. `agent_taken`: Die Kennung des Anbieters ist hier schon vergeben. `not_registered`: beim
// Anbieter angelegt, aber hier nicht eingetragen (ein unerwarteter Fehler danach); mit `uncertain` ist offen, ob der
// Eintrag doch gelang. `error_class` und `sqlstate` sagen, welcher Art der Fehler war, nie seinen Text.
export const CreateVoiceAgentResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      voice_agent_id: z.uuid(),
      provider_agent_id: ProviderAgentIdSchema,
      status: z.enum(['synced', 'pending', 'failed']),
      read_back_error: VoiceAgentAdminErrorSchema.optional(),
      read_back_http_status: z.number().int().min(100).max(599).optional(),
      // Der mit angelegte Notfall-Agent, wenn der Lauf beide Rollen anlegt (ADR 0068).
      fallback: AgentSummarySchema.optional(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      error: z.enum(['tenant_not_found', 'agent_exists', 'agent_taken', 'spec_invalid']),
      orphaned: VoiceAgentOrphansSchema.optional(),
      // Die Rolle des Agenten, an dem es scheiterte, wenn beide Rollen angelegt werden.
      role: VoiceAgentRoleSchema.optional(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      error: z.literal('not_registered'),
      orphaned: VoiceAgentOrphansSchema,
      uncertain: z.literal(true).optional(),
      error_class: z.enum(['database', 'validation', 'other']),
      sqlstate: z
        .string()
        .regex(/^[0-9A-Z]{5}$/)
        .optional(),
      role: VoiceAgentRoleSchema.optional(),
    })
    .strict(),
  ProviderErrorSchema.extend({ orphaned: VoiceAgentOrphansSchema.optional() }).strict(),
]);
export type CreateVoiceAgentResult = z.infer<typeof CreateVoiceAgentResultSchema>;

// Bei welchem Schritt ein Fehler des Anbieters kam: Gegenprobe vor dem Veröffentlichen oder Veröffentlichen selbst.
const PublishStepSchema = z.enum(['read_back', 'publish']);

// Ein Abgleich. `unchanged`: Soll gleich Ist, kein Aufruf beim Anbieter; `publish_pending`: Der Entwurf ist aktuell,
// aber die veröffentlichte Fassung nicht (Veröffentlichen per Befehl steht aus, oder das automatische scheiterte).
// `published`: Soll gleich Ist, aber ein fälliges automatisches Veröffentlichen wurde nachgeholt. `written`: vollständig
// geschrieben und zurückgelesen; `status` ist `pending`, wenn während des Schreibens eine neue Änderung kam. `no_agent`:
// kein aktiver Agent. `not_managed`: ein von Hand eingetragener Agent ohne Abgleich-Stand. `busy`: ein anderer Abgleich
// hält die Sperre. `lease_lost`: Die Sperre ging an einen anderen Lauf oder der Agent wurde widerrufen; nichts gebucht.
// `failed`: aufgegeben, nur der Befehl holt ihn zurück. Ein Fehler mit `step`: beim Nachholen des Veröffentlichens
// (`read_back`: die Gegenprobe davor) oder beim automatischen Veröffentlichen (`publish`); der Entwurf selbst ist dann
// abgeglichen, außer die Gegenprobe wich ab. `spec_invalid`: Aus Profil und Karte lässt sich keine gültige Einrichtung
// bauen; der Abgleich ist aufgegeben, nichts ging an den Anbieter.
const syncOkUnchanged = z
  .object({
    ok: z.literal(true),
    outcome: z.literal('unchanged'),
    publish_pending: z.literal(true).optional(),
  })
  .strict();
const syncOkPublished = z
  .object({
    ok: z.literal(true),
    outcome: z.literal('published'),
    published_version: z.number().int().nonnegative(),
  })
  .strict();
const syncOkWritten = z
  .object({
    ok: z.literal(true),
    outcome: z.literal('written'),
    status: z.enum(['synced', 'pending']),
    published: z.boolean(),
  })
  .strict();
const syncFailure = z
  .object({
    ok: z.literal(false),
    error: z.enum(['no_agent', 'not_managed', 'busy', 'lease_lost', 'failed', 'spec_invalid']),
    role: VoiceAgentRoleSchema.optional(),
  })
  .strict();
const syncProvider = ProviderErrorSchema.extend({
  status: z.enum(['pending', 'synced', 'failed']),
  step: PublishStepSchema.optional(),
}).strict();

// Ein gelungener Abgleich einer einzelnen Rolle: die Form, die als `fallback` eines gelungenen Gesamtergebnisses steht.
// Nie ein Fehler — den `fallback` trägt ein gelungenes Ergebnis nur, wenn auch die zweite Rolle gelang.
const SyncRoleOkSchema = z.union([syncOkUnchanged, syncOkPublished, syncOkWritten]);
// Ein gescheiterter Abgleich einer Rolle: die Form, die an einem gescheiterten Gesamtergebnis als `fallback` hängt,
// wenn beide Rollen scheitern, damit der Fehler des Notfall-Agenten nicht verlorengeht.
const SyncRoleFailureSchema = z.union([syncFailure, syncProvider]);

// Das Gesamtergebnis: Beim Befehl gleicht ein Lauf beide Rollen ab. Gelingen beide, trägt das Ergebnis des
// Bestell-Agenten den des Notfall-Agenten als `fallback`; scheitert einer, ist das Ergebnis seines mit `role`, und
// scheitern beide, hängt der Fehler des Notfall-Agenten als `fallback` am Fehler des Bestell-Agenten.
// Keine `z.discriminatedUnion`: Die gelungenen Zweige teilen `ok: true` und unterscheiden sich erst an `outcome`, die
// gescheiterten teilen `ok: false` — ein einzelner Schlüssel trennt sie nicht ohne geschachtelte Umstellung.
export const SyncVoiceAgentResultSchema = z.union([
  syncOkUnchanged.extend({ fallback: SyncRoleOkSchema.optional() }),
  syncOkPublished.extend({ fallback: SyncRoleOkSchema.optional() }),
  syncOkWritten.extend({ fallback: SyncRoleOkSchema.optional() }),
  syncFailure.extend({ fallback: SyncRoleFailureSchema.optional() }),
  syncProvider.extend({ fallback: SyncRoleFailureSchema.optional() }),
]);
export type SyncVoiceAgentResult = z.infer<typeof SyncVoiceAgentResultSchema>;

// Veröffentlichen per Befehl. `not_synced`: Der Entwurf ist nicht abgeglichen oder die Karte hat sich seitdem geändert;
// es wird nichts veröffentlicht. `already_published`: genau dieser Entwurf ist schon veröffentlicht; kein Aufruf beim
// Anbieter. `lease_lost`: veröffentlicht, aber nicht gebucht, weil ein anderer Lauf die Sperre übernahm oder der Agent
// widerrufen wurde. `spec_invalid`: Aus Profil und Karte lässt sich keine gültige Einrichtung bauen; der Abgleich ist
// aufgegeben, nichts veröffentlicht. Ein Fehler des Anbieters nennt den Schritt: `read_back` (Gegenprobe, nichts
// gesendet) oder `publish`.
const publishOk = z
  .object({
    ok: z.literal(true),
    status: z.enum(['published', 'already_published']),
    published_version: z.number().int().nonnegative(),
  })
  .strict();
const publishFailure = z
  .object({
    ok: z.literal(false),
    error: z.enum(['no_agent', 'not_managed', 'not_synced', 'busy', 'lease_lost', 'spec_invalid']),
    role: VoiceAgentRoleSchema.optional(),
  })
  .strict();
const publishProvider = ProviderErrorSchema.extend({ step: PublishStepSchema }).strict();

// Ein gescheitertes Veröffentlichen einer Rolle: die Form, die bei doppeltem Fehler als `fallback` hängt.
const PublishRoleFailureSchema = z.union([publishFailure, publishProvider]);

export const PublishVoiceAgentResultSchema = z.union([
  // Der eingebettete `fallback` eines gelungenen Veröffentlichens ist stets selbst gelungen (siehe oben).
  publishOk.extend({ fallback: publishOk.optional() }),
  publishFailure.extend({ fallback: PublishRoleFailureSchema.optional() }),
  publishProvider.extend({ fallback: PublishRoleFailureSchema.optional() }),
]);
export type PublishVoiceAgentResult = z.infer<typeof PublishVoiceAgentResultSchema>;

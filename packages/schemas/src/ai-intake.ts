import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { OpeningCheckSchema } from './order-checks.js';
import { UserRoleSchema } from './user-role.js';

// Ob die Telefon-KI eines Restaurants gerade Anrufe annimmt (FA-13, Q15, Regel 5): nur eingeschaltet und innerhalb der
// Oeffnungszeit. Ist sie ausgeschaltet, zaehlt das vor der Oeffnungszeit: Der Inhaber soll „aus" sehen, nicht
// „geschlossen". Die Oeffnung hat dieselbe Form wie die Oeffnungspruefung des Kerns, damit es nur eine gibt.

export const AiIntakeDecisionSchema = z.enum(['active', 'switched_off', 'closed']);
export type AiIntakeDecision = z.infer<typeof AiIntakeDecisionSchema>;

// Zustand zur Uhr des Servers, fuer die Telefon-KI und in der Antwort von `GET /api/ai-intake`. Entscheidung, Schalter und Oeffnung muessen zueinander passen; ein Widerspruch ist
// kein gueltiger Zustand.
export const AiIntakeStateSchema = z
  .object({
    decision: AiIntakeDecisionSchema,
    switched_on: z.boolean(),
    opening: OpeningCheckSchema,
  })
  .strict()
  .refine(
    (state) =>
      state.decision ===
      (!state.switched_on
        ? 'switched_off'
        : state.opening.outcome === 'open'
          ? 'active'
          : 'closed'),
    { message: 'decision must follow from switch and opening', path: ['decision'] },
  );
export type AiIntakeState = z.infer<typeof AiIntakeStateSchema>;

// Antwort von `GET /api/ai-intake`: der Zustand und die Uhr des Servers, zu der er gilt. Die Oberflaeche nennt danach
// den Stand und „heute/morgen" der Wiederoeffnung, nicht nach der Uhr des Geraets oder einer aelteren Sitzungszeit.
// Der Zustand selbst bleibt ohne Zeit, weil die Telefon-KI ihn in derselben Form liest.
export const AiIntakeReadResponseSchema = z
  .object({ state: AiIntakeStateSchema, server_time: z.iso.datetime() })
  .strict();
export type AiIntakeReadResponse = z.infer<typeof AiIntakeReadResponseSchema>;

// Body von `PUT /api/ai-intake`: nur der Schalter.
export const SetAiIntakeBodySchema = z.object({ enabled: z.boolean() }).strict();
export type SetAiIntakeBody = z.infer<typeof SetAiIntakeBodySchema>;

// Rolle und Akteur setzt die aufrufende Schicht aus der Sitzung, nie aus dem Body.
export const SetAiIntakeInputSchema = SetAiIntakeBodySchema.extend({
  role: UserRoleSchema,
  actor: ActorSchema,
}).strict();
export type SetAiIntakeInput = z.infer<typeof SetAiIntakeInputSchema>;

// Antwort von `PUT /api/ai-intake`: ob sich etwas geaendert hat. Abgelehnt antwortet die Route 400 `invalid_input`
// (mit Feldpfaden) oder 403.
export const SetAiIntakeResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type SetAiIntakeResponse = z.infer<typeof SetAiIntakeResponseSchema>;

// Payload von `voice_intake.switched`: alter und neuer Wert, sonst nichts — keine Personendaten.
export const VoiceIntakeSwitchedPayloadSchema = z
  .object({ from: z.boolean(), to: z.boolean() })
  .strict()
  .refine((payload) => payload.from !== payload.to, { message: 'switch did not change' });
export type VoiceIntakeSwitchedPayload = z.infer<typeof VoiceIntakeSwitchedPayloadSchema>;

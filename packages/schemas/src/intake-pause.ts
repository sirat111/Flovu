import { z } from 'zod';

// Die Telefon-KI gab einen Anruf ab, weil sich seit zwei Minuten kein Annahme-Tablet gemeldet hatte (ADR 0013). Was die
// Stille zuerst traf: die Entscheidung vor dem Abheben oder ein Funktionsaufruf mitten im Gespraech.
export const IntakePauseTriggerSchema = z.enum(['inbound', 'function_call']);
export type IntakePauseTrigger = z.infer<typeof IntakePauseTriggerSchema>;

// Payload von `voice_intake.device_unreachable`: der Ausloeser und das letzte Lebenszeichen, `null`, wenn es nie eines
// gab. Weder Geraet noch Anruf noch Person.
export const VoiceIntakeDeviceUnreachablePayloadSchema = z.strictObject({
  trigger: IntakePauseTriggerSchema,
  last_seen_at: z.iso.datetime().nullable(),
});
export type VoiceIntakeDeviceUnreachablePayload = z.infer<
  typeof VoiceIntakeDeviceUnreachablePayloadSchema
>;

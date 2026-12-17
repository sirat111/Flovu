import { z } from 'zod';
import { singleLineText } from './street.js';
import { ServerBaseUrlSchema } from './voice-agent-spec.js';

// Was der Notfall-Agent eines Restaurants wissen muss, ohne Anbieter-Namen (Regel 10, ADR 0068). Getrennt von
// `AgentSpec`, weil hier die zweite Nummer des Restaurants dazugehört: Fällt der Server aus, kommt keine Variable an,
// deshalb stehen Name, Datenschutzhinweis und Nummer fest in der Einrichtung.

// Die zweite Nummer liegt fest im Agenten und muss eine saubere E.164-Nummer sein: „+", eine Landesvorwahl (nicht 0),
// dann nur Ziffern, zusammen 8 bis 15 Stellen. So fällt jede nationale Schreibweise, jede Null-Null-Vorwahl, jede
// Formatierung mit Leerzeichen oder Bindestrichen und jeder Platzhalter heraus — bei Serverausfall wird die Nummer roh
// gewählt.
const E164 = /^\+[1-9]\d{7,14}$/;
// Die Fehlermeldung nennt nie die Nummer selbst (Regel 8).
export const TransferNumberSchema = z
  .string()
  .refine((value) => E164.test(value), 'transfer_number must be a plain E.164 number');

export const FallbackAgentSpecSchema = z
  .object({
    role: z.literal('fallback'),
    restaurant_name: singleLineText(120),
    privacy_notice: z.boolean(),
    transfer_number: TransferNumberSchema,
    template_version: z.number().int().positive(),
    server_base_url: ServerBaseUrlSchema,
  })
  .strict();
export type FallbackAgentSpec = z.infer<typeof FallbackAgentSpecSchema>;

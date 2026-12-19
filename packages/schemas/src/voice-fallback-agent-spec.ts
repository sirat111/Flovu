import { z } from 'zod';
import { singleLineText } from './street.js';
import { TransferPhoneSchema } from './tenant-transfer-phone.js';
import { ServerBaseUrlSchema } from './voice-agent-spec.js';

// Was der Notfall-Agent eines Restaurants wissen muss, ohne Anbieter-Namen (Regel 10, ADR 0068). Getrennt von
// `AgentSpec`, weil hier die zweite Nummer des Restaurants dazugehört: Fällt der Server aus, kommt keine Variable an,
// deshalb stehen Name, Datenschutzhinweis und Nummer fest in der Einrichtung.

// Die zweite Nummer liegt fest im Agenten und wird bei Serverausfall roh gewählt. Darum genau das, was auch das Setzen
// der zweiten Nummer annimmt (`TransferPhoneSchema`): ein erlaubtes deutsches Ziel zum gewöhnlichen Tarif, schon als
// saubere E.164-Nummer. Eine Schreibweise, die `TransferPhoneSchema` erst umformen müsste (nationale Form, Leerzeichen,
// Klammern), gilt nicht — nur eine Nummer, die unverändert durchkommt. So fallen Sonder-, Dienst- und Auslandsnummern
// sowie jede Formatierung und jeder Platzhalter heraus. Die Fehlermeldung nennt nie die Nummer selbst (Regel 8).
export const TransferNumberSchema = z.string().refine((value) => {
  const parsed = TransferPhoneSchema.safeParse(value);
  return parsed.success && parsed.data === value;
}, 'transfer_number must be a plain, allowed E.164 number');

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

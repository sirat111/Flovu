import { z } from 'zod';
import { compareMenuNames } from './menu-names.js';
import { singleLineText } from './street.js';

// Was eine KI am Telefon über ein Restaurant wissen muss, ohne Anbieter-Namen (Regel 10, ADR 0068). Daraus baut der
// Adapter des Anbieters seine Einrichtung; der Fingerabdruck darüber sagt, ob sie neu abgeglichen werden muss. Die
// Karte steht nur als Namensliste darin: Preise und Verfügbarkeit fragt die KI je Gespräch beim Server ab (Regel 9).
// Keine Personendaten, keine Rufnummer, kein Kunde.

// Der Bestell-Agent und der Notfall-Agent, der fest an jeder Nummer haengt und durchstellt.
export const VOICE_AGENT_ROLES = ['order', 'fallback'] as const;
export const VoiceAgentRoleSchema = z.enum(VOICE_AGENT_ROLES);
export type VoiceAgentRole = z.infer<typeof VoiceAgentRoleSchema>;

// Wie der Name beim Anlegen eines Restaurants.
const MAX_RESTAURANT_NAME_LENGTH = 120;
// Wie ein Gericht der Karte.
const MAX_MENU_NAME_LENGTH = 100;

// Nur der Ursprung des Servers: https, ohne Pfad, Abfrage, Anker, Zugangsdaten und ohne Platzhalter. Die Pfade der
// Funktionen und Ereignisse setzt der Adapter; ein Platzhalter in einer Adresse wäre ein Weg für Gesprächswerte in eine
// URL (Regel 8).
function isPlainHttpsOrigin(value: string): boolean {
  if (value.includes('{') || value.includes('}')) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.origin === value;
}

export const ServerBaseUrlSchema = z
  .string()
  .max(200)
  .refine(isPlainHttpsOrigin, 'server base URL must be a plain https origin');

const sortedAndUnique = (names: readonly string[]): boolean =>
  names.every((name, i) => {
    const previous = names[i - 1];
    return previous === undefined || compareMenuNames(previous, name) < 0;
  });

// Eine Namensliste der Karte: geordnet nach `menuNameKey`, jeder Schlüssel einmal.
const sortedUniqueNames = z
  .array(singleLineText(MAX_MENU_NAME_LENGTH))
  .refine(sortedAndUnique, 'menu names must be sorted and unique');

export const AgentSpecSchema = z
  .object({
    role: VoiceAgentRoleSchema,
    restaurant_name: singleLineText(MAX_RESTAURANT_NAME_LENGTH),
    // So hat dieselbe Karte genau eine Spezifikation.
    menu_names: sortedUniqueNames,
    // Die Namen für die Anweisungen der KI (ADR 0068 Punkt 3, Nachtrag 2026-12-23): Gerichte (mit Kombis) und Größen
    // getrennt, damit die KI Verhörtes selbst erkennt und zurückfragt. Nur Namen — nie Preise, Verfügbarkeit, Allergene,
    // Zutaten oder Nummern. Teilmenge von `menu_names`; der volle Fingerabdruck trägt sie, der Rahmen nicht.
    prompt_dish_names: sortedUniqueNames,
    prompt_size_names: sortedUniqueNames,
    // Die Kategorien („Pizza“), ebenfalls aus `menu_names`: Der Gast sagt sie fast immer mit, und die Hörhilfe braucht sie
    // auch, wenn nicht alle Namen hineinpassen.
    category_names: sortedUniqueNames,
    template_version: z.number().int().positive(),
    server_base_url: ServerBaseUrlSchema,
  })
  .strict();
export type AgentSpec = z.infer<typeof AgentSpecSchema>;

// SHA-256 in Hex, klein.
export const AgentSpecFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/);
export type AgentSpecFingerprint = z.infer<typeof AgentSpecFingerprintSchema>;

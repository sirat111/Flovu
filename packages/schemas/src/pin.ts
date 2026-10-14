import { z } from 'zod';

// Form eines PIN beim Setzen: 4 Ziffern Standard, bis 6 erlaubt, am Touchscreen ohne Schulung
// bedienbar (ADR 0025). Bewusst nicht am `signIn`-Schema: dort bleibt die reine Laengengrenze, damit
// ein falsch geformter PIN nicht von einem falschen unterscheidbar ist (kein Orakel).
const PIN_PATTERN = /^[0-9]{4,6}$/;
export const PinSchema = z.string().regex(PIN_PATTERN);
export type Pin = z.infer<typeof PinSchema>;

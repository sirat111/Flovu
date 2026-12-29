import { z } from 'zod';

// Eine Wunschzeit weiter im Voraus, als die KI am Telefon annimmt: Das nimmt das Restaurant selbst auf.
export const PREORDER_TOO_FAR = z
  .object({ outcome: z.literal('preorder_too_far'), next_step: z.literal('hand_to_human') })
  .strict();

// Warum `quote_order` kein Angebot ablegt und die KI den Gast an einen Menschen uebergibt, ohne nachzufragen: Nichts, was
// er am Telefon noch sagen kann, aendert daran etwas.
export const QUOTE_HANDOVERS = [
  // Das Gespraech hat schon so viele Angebote, wie es haben darf.
  z
    .object({ outcome: z.literal('quote_limit_reached'), next_step: z.literal('hand_to_human') })
    .strict(),
  // Der Geschaeftstag ist abgeschlossen; eine Bestellung fuer heute nimmt der Kern nicht mehr an (Q50).
  z.object({ outcome: z.literal('day_closed'), next_step: z.literal('hand_to_human') }).strict(),
  // Seit zwei Minuten meldet sich kein Annahme-Tablet: Die Bestellung saehe niemand (ADR 0013).
  z
    .object({ outcome: z.literal('intake_unreachable'), next_step: z.literal('hand_to_human') })
    .strict(),
  // Mehr Artikel, als die KI ohne Vorlauf selbst annimmt (FA-01 9b).
  z.object({ outcome: z.literal('large_order'), next_step: z.literal('hand_to_human') }).strict(),
  PREORDER_TOO_FAR,
] as const;

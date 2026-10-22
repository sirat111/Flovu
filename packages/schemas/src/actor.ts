import { z } from 'zod';

// Akteur eines Ereignisses, immer eine ID, nie ein Name oder Freitext:
// `user:<uuid>` | `device:<uuid>` | `voice` | `system`.
//
// Das UUID-Muster ist bewusst lockerer als `z.uuid()` (keine Version/Variant-Pruefung): es sind
// unsere eigenen IDs, der eigentliche Grenzschutz ist das Praefix-Format.
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const ACTOR_PATTERN = new RegExp(`^(?:voice|system|(?:user|device):${UUID})$`);

export const ActorSchema = z.string().regex(ACTOR_PATTERN);

export type Actor = z.infer<typeof ActorSchema>;

// Art des Akteurs fuer Lesewege: wer gehandelt hat, ohne wer genau (Beschaeftigtendaten, Q10).
export const HistoryActorKindSchema = z.enum(['voice', 'staff', 'device', 'system']);
export type HistoryActorKind = z.infer<typeof HistoryActorKindSchema>;

// Praefix-Tabelle: `user:<uuid>` ist ein Mitarbeiter, `device:<uuid>` ein Geraet. Erwartet einen schon
// mit `ActorSchema` geprueften Akteur.
const KIND_BY_PREFIX: Readonly<Record<string, HistoryActorKind>> = {
  user: 'staff',
  device: 'device',
};

export function actorKindOf(actor: Actor): HistoryActorKind {
  if (actor === 'voice' || actor === 'system') return actor;
  const kind = KIND_BY_PREFIX[actor.slice(0, actor.indexOf(':'))];
  if (kind === undefined) throw new Error('actorKindOf: Akteur ausserhalb von ActorSchema');
  return kind;
}

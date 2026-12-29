import { z } from 'zod';

// Akteur eines Ereignisses, immer eine ID, nie ein Name oder Freitext:
// `user:<uuid>` | `device:<uuid>` | `operator:<uuid>` | `voice` | `website` | `system`.
//
// `operator:<uuid>` ist ein Betreiber-Konto der Plattform, das im Betrieb eines Restaurants handelt (ADR 0075
// Punkt 3). Die Konto-ID ist kein Gaestedatum und gehoert zu keiner Person des Restaurants.
//
// `website` traegt wie `voice` keine Kennung: Es handelt der Bestellweg selbst, keine Person und kein Geraet (ADR 0081
// Punkt 1).

// Art des Akteurs fuer Lesewege: wer gehandelt hat, ohne wer genau (Beschaeftigtendaten, Q10).
export const HistoryActorKindSchema = z.enum([
  'voice',
  'staff',
  'device',
  'system',
  'operator',
  'website',
]);
export type HistoryActorKind = z.infer<typeof HistoryActorKindSchema>;

// Praefix-Tabelle: `user:<uuid>` ist ein Mitarbeiter, `device:<uuid>` ein Geraet, `operator:<uuid>` der Betreiber.
// Einzige Quelle der Praefixe: Das Muster unten entsteht aus ihren Schluesseln, damit jeder Akteur, den das Schema
// annimmt, eine Art hat. Schluessel sind schlichte Woerter ohne Zeichen mit Bedeutung im regulaeren Ausdruck.
const KIND_BY_PREFIX: Readonly<Record<string, HistoryActorKind>> = {
  user: 'staff',
  device: 'device',
  operator: 'operator',
};

// Akteure ohne Kennung: Der Akteur ist zugleich seine Art. Einzige Quelle fuer Muster und Art, wie die Tabelle oben.
const KINDS_WITHOUT_ID = [
  'voice',
  'website',
  'system',
] as const satisfies readonly HistoryActorKind[];

// Das UUID-Muster ist bewusst lockerer als `z.uuid()` (keine Version/Variant-Pruefung): es sind
// unsere eigenen IDs, der eigentliche Grenzschutz ist das Praefix-Format.
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const PREFIXES = Object.keys(KIND_BY_PREFIX).join('|');
const ACTOR_PATTERN = new RegExp(`^(?:${KINDS_WITHOUT_ID.join('|')}|(?:${PREFIXES}):${UUID})$`);

export const ActorSchema = z.string().regex(ACTOR_PATTERN);

export type Actor = z.infer<typeof ActorSchema>;

// Erwartet einen schon mit `ActorSchema` geprueften Akteur.
export function actorKindOf(actor: Actor): HistoryActorKind {
  const own = KINDS_WITHOUT_ID.find((kind) => kind === actor);
  if (own !== undefined) return own;
  const prefix = actor.slice(0, actor.indexOf(':'));
  // Nur eigene Schluessel: `constructor` oder `__proto__` lieferten sonst einen geerbten Wert.
  const kind = Object.hasOwn(KIND_BY_PREFIX, prefix) ? KIND_BY_PREFIX[prefix] : undefined;
  if (kind === undefined) throw new Error('actorKindOf: Akteur ausserhalb von ActorSchema');
  return kind;
}

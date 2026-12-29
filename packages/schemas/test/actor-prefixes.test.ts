import { describe, expect, it } from 'vitest';
import { ActorSchema, actorKindOf, HistoryActorKindSchema } from '@fluvo/schemas';

// Schema und Art eines Akteurs hängen an derselben Quelle, mit und ohne Kennung: Ein Akteur, den `ActorSchema` annimmt, hat immer eine Art.
// Sonst bestünde ein Ereignis die Prüfung beim Schreiben und brächte den Leseweg zum Werfen. Erfundene ID.

const ID = '7e57e57e-0000-4000-8000-0000000000a1';

describe('the prefixes of an actor', () => {
  it('every prefix the schema accepts has a kind, and a foreign one is accepted by neither', () => {
    const accepted: string[] = [];
    for (const prefix of ['user', 'device', 'operator', 'admin', 'owner', 'guest', 'printer']) {
      const parsed = ActorSchema.safeParse(`${prefix}:${ID}`);
      if (!parsed.success) continue;
      accepted.push(prefix);
      expect(() => actorKindOf(parsed.data), prefix).not.toThrow();
      expect(HistoryActorKindSchema.options, prefix).toContain(actorKindOf(parsed.data));
    }
    expect(accepted).toEqual(['user', 'device', 'operator']);
  });

  // Auch Namen, die jedes gewöhnliche Objekt erbt, sind kein Präfix: Die Art kommt nur aus der eigenen Tabelle.
  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'admin'])(
    'throws for an actor with the prefix %s, which the schema refuses',
    (prefix) => {
      const actor = `${prefix}:${ID}`;
      expect(ActorSchema.safeParse(actor).success).toBe(false);
      expect(() => actorKindOf(actor)).toThrow('actorKindOf: Akteur ausserhalb von ActorSchema');
    },
  );
});

describe('the actors without an id', () => {
  it('every word the schema accepts is its own kind', () => {
    const words = [...HistoryActorKindSchema.options, 'user', 'guest', 'printer', 'boss'];
    const accepted = words.filter((word) => ActorSchema.safeParse(word).success);
    expect(new Set(accepted)).toEqual(new Set(['voice', 'website', 'system']));
    for (const word of accepted) expect(actorKindOf(word), word).toBe(word);
  });
});

import type { Tx } from '@fluvo/db';

// Laesst nebenlaeufige Befehle gemeinsam los: Jeder wartet an der Schranke, bis alle `parties` angekommen sind.
export interface Barrier {
  arrive(): Promise<void>;
}

export function makeBarrier(parties: number): Barrier {
  let count = 0;
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  return {
    arrive() {
      count += 1;
      if (count >= parties) release();
      return gate;
    },
  };
}

// Die Transaktion schickt ihre erste Abfrage erst ab, wenn alle an der Schranke sind.
export function barrieredTx(tx: Tx, barrier: Barrier): Tx {
  let first = true;
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return async (...args: unknown[]) => {
          if (first) {
            first = false;
            await barrier.arrive();
          }
          // @ts-expect-error — Spread auf die Overload-Signatur ist fuer den Proxy nicht ausdrueckbar.
          return target.execute(...args);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

import {
  buildFallbackSetup,
  RETELL_FALLBACK_TEMPLATE_VERSION,
  RETELL_TEMPLATE_VERSION,
} from '@fluvo/module-voice';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fallbackSpecWith } from './helpers/retell-fallback-setup.js';
import { generated } from './helpers/retell-setup.js';

// Der Abgleich mit Retell vergleicht nur den Fingerabdruck der Spezifikation, und darin steht von der Vorlage allein ihre
// Version (ADR 0068). Aendert sich die erzeugte Einrichtung ohne neue Version, bliebe der Agent bei Retell auf dem alten
// Stand, ohne dass es jemand merkt. Darum ist die Einrichtung je Version hier festgehalten.

const FROZEN: Readonly<Record<number, { readonly sha256: string; readonly bytes: number }>> = {
  2: { sha256: 'bb225f05e63feaa04f8f3c060b6056ddc113365f88fa0b7ff2bcd69da612356a', bytes: 25068 },
  3: { sha256: '09ff2c3caada30e0a7e77e7b1a13e4c2f343c63c1c7ff6564baf28b53108d86f', bytes: 27365 },
  4: { sha256: 'a19ac7ff9344ef201702f8dc9aec32380a9864546983bd68f1813b09abb96f6c', bytes: 31429 },
  5: { sha256: '2008eae97dee14d74c7ea39a4dcb7f04c2826d0b38be6a028d47dc134407b7d3', bytes: 39126 },
  6: { sha256: 'f884631c6fc4d39a1e33dce705832b59e26ea0ad9219ba3d96f8b4505cc7c24c', bytes: 41026 },
  7: { sha256: 'cf18792c469f5c1ceb8646da1dac194c79cf8f08ca741803ea4a5935ece66674', bytes: 42105 },
  8: { sha256: '70e2eec5274b572d387ca53b6c63a7030846b4580d57bcc33d090949a865aaa6', bytes: 42111 },
  9: { sha256: '7a95a5652e60a326f1d4d9cba02d4bd22dbe6e7f48c98c9f8f619e55c60307bb', bytes: 42880 },
  10: { sha256: '2e79f5ef9f910cf95bc0071ee000701d84c7cb4357acb2dcfa0d415a3704b081', bytes: 44457 },
  11: { sha256: '3e5418d0864f6434162d4561934f7813caf0f522fb479bf3889332045e6f4b47', bytes: 45069 },
  12: { sha256: '36f24a328dc8b7054974d97615842bd2f7a951cf3dfe9713d514f29f23cfcfce', bytes: 68004 },
  13: { sha256: 'b44d2b0e53ff9dda9bff8129d86587e03f5afee4db36123a9812af2286b87c50', bytes: 75270 },
};

// Der Notfall-Agent hat eine eigene Vorlage mit eigener Version.
const FROZEN_FALLBACK: typeof FROZEN = {
  1: { sha256: 'b661063f6767733fb1595f7805664eb9a542511b1fafc40c606256fc9a61e122', bytes: 2021 },
  2: { sha256: '70bb871252089512d7011b4bfd7b8555db768265b4426c6c9ae9084ce0dc86cb', bytes: 1968 },
};

const fingerprint = (setup: unknown) => {
  const json = JSON.stringify(setup);
  return {
    sha256: createHash('sha256').update(json, 'utf8').digest('hex'),
    bytes: Buffer.byteLength(json, 'utf8'),
  };
};

describe('the Retell template is frozen per version', () => {
  it('the setup built from the reference spec matches the fingerprint of its version', () => {
    const actual = fingerprint(generated());
    expect(
      actual,
      `The Retell template changed under TEMPLATE_VERSION ${String(RETELL_TEMPLATE_VERSION)}. ` +
        'Whoever changes the template raises TEMPLATE_VERSION; the sync then updates the agent at Retell. ' +
        'Then record the new fingerprint here under the new version.',
    ).toEqual(FROZEN[RETELL_TEMPLATE_VERSION]);
  });

  it('so does the setup of the fallback agent', () => {
    expect(
      fingerprint(buildFallbackSetup(fallbackSpecWith())),
      `The fallback template changed under FALLBACK_TEMPLATE_VERSION ${String(RETELL_FALLBACK_TEMPLATE_VERSION)}. ` +
        'Whoever changes it raises that version and records the new fingerprint here.',
    ).toEqual(FROZEN_FALLBACK[RETELL_FALLBACK_TEMPLATE_VERSION]);
  });
});

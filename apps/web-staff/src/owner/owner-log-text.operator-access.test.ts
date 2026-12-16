import { describe, expect, it } from 'vitest';
import { OwnerLogChangeSchema, type OwnerLogChange } from '@fluvo/schemas';
import { ownerLogOrderId, ownerLogText } from './owner-log-text';

// Die Zeilen des Protokolls, wenn der Betreiber im Betrieb war (ADR 0075 Punkt 4): nur Beginn und Ende, ohne Namen und
// ohne Konto; als Handelnder steht „Betreiber“ daneben (`ownerLogWho`).

const entered: OwnerLogChange = OwnerLogChangeSchema.parse({ type: 'operator.entered' });
const left: OwnerLogChange = OwnerLogChangeSchema.parse({ type: 'operator.left' });

describe('ownerLogText for the operator access', () => {
  it('says that the operator started the access', () => {
    expect(ownerLogText(entered)).toBe('Zugriff auf den Betrieb begonnen');
  });

  it('says that the operator ended the access', () => {
    expect(ownerLogText(left)).toBe('Zugriff auf den Betrieb beendet');
  });

  it('opens no order from these rows', () => {
    expect(ownerLogOrderId(entered)).toBeNull();
    expect(ownerLogOrderId(left)).toBeNull();
  });
});

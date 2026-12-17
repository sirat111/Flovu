import { describe, expect, it } from 'vitest';
import type { OwnerLogChange } from '@fluvo/schemas';
import { ownerLogText } from './owner-log-text';

// Die Zeile des Protokolls, wenn jemand die KI-Annahme umgeschaltet hat (FA-13): nur ein- oder ausgeschaltet, keine
// Personendaten.

describe('ownerLogText for the AI intake switch', () => {
  it('names switching on', () => {
    const change: OwnerLogChange = { type: 'voice_intake.switched', from: false, to: true };
    expect(ownerLogText(change)).toBe('KI-Annahme eingeschaltet');
  });

  it('names switching off', () => {
    const change: OwnerLogChange = { type: 'voice_intake.switched', from: true, to: false };
    expect(ownerLogText(change)).toBe('KI-Annahme ausgeschaltet');
  });
});

import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer PinSchema (AP-027 Review-Runde 2, ADR 0025 Punkt 3): beim SETZEN 4–6 Ziffern.
// Beim Anmelden (`SignInInputSchema.pin`) gilt die Regel bewusst NICHT — dort nur die Laengengrenze, damit
// ein Formatfehler nicht von „falscher PIN" unterscheidbar ist (kein Oracle).
import {
  CreateStaffUserInputSchema,
  PinSchema,
  RedeemInvitationInputSchema,
  SetStaffPinInputSchema,
  SignInInputSchema,
} from '@fluvo/schemas';

const ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000a1';
const USER_ID = '0a11ce00-0000-4000-8000-0000000000b2';

describe('PinSchema — 4 to 6 digits when setting a PIN', () => {
  it('accepts 4, 5 and 6 digits', () => {
    for (const pin of ['1357', '24680', '135790']) {
      expect(PinSchema.safeParse(pin).success).toBe(true);
    }
  });

  it('rejects too short, too long and non-numeric values', () => {
    for (const pin of ['', '12', '123', '1234567', 'abcd', '12a4', ' 1234', '12-34']) {
      expect(PinSchema.safeParse(pin).success).toBe(false);
    }
  });

  it('is enforced on every setting path: redeemInvitation, createStaffUser, setStaffPin', () => {
    const bad = 'abcd';
    expect(RedeemInvitationInputSchema.safeParse({ token: 't', pin: bad }).success).toBe(false);
    expect(
      CreateStaffUserInputSchema.safeParse({
        displayName: 'Person (erfunden)',
        pin: bad,
        role_of_caller: 'owner',
        actor: ACTOR,
      }).success,
    ).toBe(false);
    expect(
      SetStaffPinInputSchema.safeParse({
        userId: USER_ID,
        pin: bad,
        role_of_caller: 'owner',
        actor: ACTOR,
      }).success,
    ).toBe(false);
  });

  it('is NOT enforced on signIn (length limit only — no format oracle)', () => {
    expect(
      SignInInputSchema.safeParse({ deviceToken: 't', userId: USER_ID, pin: 'abcd' }).success,
    ).toBe(true);
  });
});

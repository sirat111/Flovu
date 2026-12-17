import { withOperator } from '@fluvo/db/operator';
import { lockAccountById } from './account-rows.js';
import { openTotpSecret } from './secret-box.js';
import type { OperatorSession } from './sessions.js';
import {
  countWrongCode,
  type OperatorSignInDeps,
  recordKeyMismatch,
  useUpCode,
  type WrongCode,
} from './sign-in.js';

// Erneute Code-Abfrage einer laufenden Betreiber-Sitzung, unmittelbar bevor ein Zugriff auf den Betrieb eines
// Restaurants entsteht (ADR 0075 Punkt 6, Nachtrag 2026-12-14 Punkt 3): Ein gestohlenes Cookie allein reicht nicht.
//
// Derselbe Code-Schutz wie bei der Anmeldung, mit demselben Zaehler: Jeder Code gilt einmal, auch der eben zur Anmeldung
// benutzte, und fuenf falsche in Folge sperren das Konto. Gelesen und geschrieben wird mit gesperrter Kontozeile. Ein
// falscher Code steht wie bei der Anmeldung als `operator.sign_in_wrong_code` im Protokoll; ein richtiger schreibt
// nichts, der Beginn des Zugriffs steht erst mit dem Einloesen dort.
//
// Gilt die Sitzung nicht mehr (Konto abgeschaltet, gesperrt oder Zugang neu gesetzt), wird kein Code gewertet.

export interface ConfirmOperatorCodeInput extends OperatorSession {
  readonly code: string;
}

export type ConfirmOperatorCodeDeps = Pick<OperatorSignInDeps, 'now' | 'totpKey' | 'verifyCode'>;

export type ConfirmOperatorCodeResult =
  | { readonly ok: true }
  | WrongCode
  | { readonly ok: false; readonly reason: 'session_invalid' }
  | { readonly ok: false; readonly reason: 'totp_key_mismatch' };

export async function confirmOperatorCode(
  input: ConfirmOperatorCodeInput,
  deps: ConfirmOperatorCodeDeps,
): Promise<ConfirmOperatorCodeResult> {
  return withOperator(async (tx): Promise<ConfirmOperatorCodeResult> => {
    const account = await lockAccountById(tx, input.accountId);
    if (
      account === undefined ||
      account.disabled ||
      account.locked ||
      account.credentialsMark !== input.credentialsMark
    ) {
      return { ok: false, reason: 'session_invalid' };
    }
    const secret = openTotpSecret(account.totpSecretEnc, account.id, deps.totpKey);
    if (secret === null) {
      await recordKeyMismatch(tx, account.id);
      return { ok: false, reason: 'totp_key_mismatch' };
    }
    // Erst nach dem Warten auf die Sperre: Die Uhr entscheidet, welcher Abschnitt gilt.
    const now = deps.now();
    const code = deps.verifyCode(secret, input.code, now, account.totpLastStep);
    if (!code.ok) return countWrongCode(tx, account, now);
    await useUpCode(tx, account.id, code.step);
    return { ok: true };
  });
}

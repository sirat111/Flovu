import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { operatorAccountPorts, prepareOperatorCommand } from '../ops/operator-account-ports.js';

// Ein Betreiber-Konto mit vorgegebenem Namen, Passwort und Geheimnis — nur fuer Browser-Tests und die lokale
// Vorfuehrung gegen eine Wegwerf-Datenbank. Echte Konten entstehen nur ueber `operator-account create` am Terminal,
// wo das Geheimnis einmal gezeigt und nie hereingereicht wird. Angelegt wird ueber denselben Kern-Befehl; der Code des
// aktuellen Abschnitts ist danach verbraucht, die erste Anmeldung braucht einen spaeteren.

export interface FixedOperatorAccount {
  readonly login: string;
  readonly password: string;
  readonly secret: Buffer;
}

export type FixedOperatorAccountResult =
  { readonly ok: true; readonly step: number } | { readonly ok: false; readonly reason: string };

export async function createFixedOperatorAccount(
  account: FixedOperatorAccount,
  env: Readonly<Record<string, string | undefined>>,
  now: Date = new Date(),
): Promise<FixedOperatorAccountResult> {
  const { totpKey } = prepareOperatorCommand(env);
  const step = totpStepAt(now);
  const result = await operatorAccountPorts(totpKey).create({
    login: account.login,
    password: account.password,
    secret: account.secret,
    code: totpCodeAt(account.secret, step),
  });
  return result.ok ? { ok: true, step } : { ok: false, reason: result.reason };
}

// Schaltet ein solches Konto nach dem Testfall ueber den Kern-Befehl ab, wie `operator-account disable`.
export async function disableFixedOperatorAccount(
  login: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  const { totpKey } = prepareOperatorCommand(env);
  const result = await operatorAccountPorts(totpKey).disable({ login });
  return result.ok ? { ok: true } : { ok: false, reason: result.reason };
}

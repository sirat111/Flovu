import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { operatorAccountPorts, prepareOperatorCommand } from '../ops/operator-account-ports.js';

// Ein Betreiber-Konto mit vorgegebenem Namen, Passwort und Geheimnis — nur fuer Browser-Tests und die lokale
// Vorfuehrung gegen eine Wegwerf-Datenbank. Echte Konten entstehen nur ueber `operator-account create` am Terminal,
// wo das Geheimnis einmal gezeigt und nie hereingereicht wird. Angelegt wird ueber denselben Kern-Befehl, aber mit dem
// Code des vorigen Abschnitts: Der aktuelle und der naechste bleiben frei, einer fuer die Anmeldung und einer fuer die
// erneute Abfrage vor dem Zugriff auf einen Betrieb, beide ohne auf die Uhr zu warten.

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
): Promise<FixedOperatorAccountResult> {
  const { totpKey } = prepareOperatorCommand(env);
  const create = async (): Promise<FixedOperatorAccountResult> => {
    const step = totpStepAt(new Date()) - 1;
    const result = await operatorAccountPorts(totpKey).create({
      login: account.login,
      password: account.password,
      secret: account.secret,
      code: totpCodeAt(account.secret, step),
    });
    return result.ok ? { ok: true, step } : { ok: false, reason: result.reason };
  };
  const first = await create();
  // Beginnt waehrend des Anlegens ein neuer Abschnitt, ist der Code um einen zu alt und nichts angelegt.
  return first.ok || first.reason !== 'wrong_code' ? first : create();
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

import { randomBytes, randomUUID } from 'node:crypto';
import {
  createOperatorAccount,
  disableOperatorAccount,
  readOperatorAccountStatus,
  resetOperatorPassword,
  resetOperatorTotp,
  unlockOperatorAccount,
} from '@fluvo/core/operator-account-admin';
import { newTotpSecret, parseTotpKey } from '@fluvo/core/operator-auth';
import { assertOperatorDatabaseEnv, limitOperatorPool } from '@fluvo/db/operator';
import type { OperatorAccountPorts } from './operator-account-run.js';

// Echte Ports des Befehls `operator-account`: die Konto-Schreibfunktionen des Kerns mit Uhr, IDs und Zufall des
// Prozesses und dem Schluessel `FLOVU_OPERATOR_TOTP_KEY`.

// Der Befehl laeuft neben dem Server, der bis zu zwei Verbindungen als `fluvo_operator` haelt; die Rolle erlaubt drei
// (`CONNECTION LIMIT 3`, Rollen-Skript). Der Befehl braucht nie zwei Transaktionen zugleich.
export const OPERATOR_COMMAND_POOL_MAX = 1;

type Env = Readonly<Record<string, string | undefined>>;

// Umgebung einmal beim Start pruefen und den Pool auf eine Verbindung stellen, bevor er entsteht. Die Meldung nennt
// nur Feldnamen, nie Werte.
export function prepareOperatorCommand(env: Env): { readonly totpKey: Buffer } {
  assertOperatorDatabaseEnv(env);
  const totpKey = parseTotpKey(env['FLOVU_OPERATOR_TOTP_KEY'] ?? '');
  if (totpKey === null) {
    throw new Error('Umgebung des Befehls ungueltig (pruefe: FLOVU_OPERATOR_TOTP_KEY).');
  }
  limitOperatorPool(OPERATOR_COMMAND_POOL_MAX);
  return { totpKey };
}

export function operatorAccountPorts(totpKey: Buffer): OperatorAccountPorts {
  const deps = {
    now: () => new Date(),
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
    totpKey,
  };
  return {
    newSecret: () => newTotpSecret(deps),
    create: (input) => createOperatorAccount(input, deps),
    resetPassword: (input) => resetOperatorPassword(input, deps),
    resetTotp: (input) => resetOperatorTotp(input, deps),
    unlock: (input) => unlockOperatorAccount(input, deps),
    disable: (input) => disableOperatorAccount(input, deps),
    status: (input) => readOperatorAccountStatus(input),
  };
}

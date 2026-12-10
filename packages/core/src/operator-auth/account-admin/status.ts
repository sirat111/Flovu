import { sql, withOperator } from '@fluvo/db/operator';
import {
  type OperatorAuditAction,
  OperatorAuditActionSchema,
  OPERATOR_SIGN_IN_FAILURE_ACTIONS,
} from '@fluvo/schemas';

// Befehl `status` (ADR 0071 Punkt 5): harte Sperre, Abschaltung, letzte Anmeldung und die letzten Fehlversuche mit
// ihrer Art aus dem Protokoll. Liest nur und schreibt keine Protokollzeile. Die weiche Sperre liegt im Arbeitsspeicher
// des Servers und ist hier nicht zu sehen.

// Fehlversuche und der Eintritt der harten Sperre, wie sie das Protokoll fuer ein Konto fuehrt. Die Liste der
// Fehlversuche kommt aus `@fluvo/schemas`; ein unbekannter Name traegt nie ein Konto und faellt hier ohnehin heraus.
const FAILURE_ACTIONS: readonly OperatorAuditAction[] = [
  ...OPERATOR_SIGN_IN_FAILURE_ACTIONS,
  'operator.locked',
];
const RECENT_FAILURES = 10;

export interface OperatorAccountStatus {
  readonly locked: boolean;
  readonly disabled: boolean;
  readonly lastSignInAt: Date | null;
  // Aelteste zuerst.
  readonly recentFailures: readonly { readonly action: OperatorAuditAction; readonly at: Date }[];
}

export type OperatorAccountStatusResult =
  | { readonly ok: true; readonly status: OperatorAccountStatus }
  | { readonly ok: false; readonly reason: 'unknown_login' };

interface AccountStateRow {
  id: string;
  locked: boolean;
  disabled: boolean;
  // Millisekunden seit 1970 als Zahl, damit keine Zeitzone der Textform mitspielt.
  last_sign_in_ms: number | null;
}

export async function readOperatorAccountStatus(input: {
  readonly login: string;
}): Promise<OperatorAccountStatusResult> {
  return withOperator(async (tx) => {
    const accounts = await tx.execute<AccountStateRow>(
      sql`select a.id, a.locked_at is not null as locked, a.disabled_at is not null as disabled,
                 (select (extract(epoch from max(l.occurred_at)) * 1000)::float8
                    from operator_audit_log l
                   where l.account_id = a.id and l.action = 'operator.signed_in') as last_sign_in_ms
            from operator_accounts a
           where a.login_name = ${input.login}`,
    );
    const account = accounts.rows[0];
    if (account === undefined) return { ok: false, reason: 'unknown_login' };
    const failures = await tx.execute<{ action: string; at_ms: number }>(
      sql`select action, (extract(epoch from occurred_at) * 1000)::float8 as at_ms
            from operator_audit_log
           where account_id = ${account.id} and action in ${FAILURE_ACTIONS}
           order by seq desc
           limit ${RECENT_FAILURES}`,
    );
    return {
      ok: true,
      status: {
        locked: account.locked,
        disabled: account.disabled,
        lastSignInAt:
          account.last_sign_in_ms === null ? null : new Date(Number(account.last_sign_in_ms)),
        recentFailures: failures.rows
          .map((row) => ({
            action: OperatorAuditActionSchema.parse(row.action),
            at: new Date(Number(row.at_ms)),
          }))
          .reverse(),
      },
    };
  });
}

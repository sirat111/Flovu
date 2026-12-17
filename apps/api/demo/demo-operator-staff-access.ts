import { randomBytes, randomUUID } from 'node:crypto';
import { createOperatorAccount } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import type { buildApp } from '../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../src/plugins/auth.js';
import type { StaffAccessStore } from '../src/staff-access/session-store.js';

// Eine Zugriffs-Sitzung des Betreibers auf ein Restaurant fuer die Vorfuehrung: ein erfundenes Konto, ein Ticket im
// hereingereichten Speicher und der echte Einloese-Weg, wie in den Tests des Zugriffs. Liefert die Cookie-Kopfzeile.

type App = ReturnType<typeof buildApp>;

export interface DemoStaffAccess {
  readonly app: App;
  readonly store: StaffAccessStore;
  readonly totpKey: Buffer;
  readonly restaurantHost: string;
  readonly operatorOrigin: string;
  readonly now: Date;
}

export async function enterAsDemoOperator(
  access: DemoStaffAccess,
  tenantId: string,
): Promise<string> {
  const secret = randomBytes(20);
  const account = await createOperatorAccount(
    {
      login: `op.${randomUUID().slice(0, 8)}`,
      password: 'erfundenes Betreiber Passwort Vorführung',
      secret,
      code: totpCodeAt(secret, totpStepAt(access.now)),
    },
    {
      now: () => access.now,
      newId: () => randomUUID(),
      randomBytes: (size: number) => randomBytes(size),
      totpKey: access.totpKey,
    },
  );
  if (!account.ok)
    throw new Error(`Vorführung: Betreiber-Konto nicht angelegt (${account.reason})`);
  const mark = await withOperator((tx) =>
    tx.execute<{ mark: string }>(
      sql`select credentials_changed_at::text as mark from operator_accounts where id = ${account.accountId}`,
    ),
  );
  const ticket = access.store.issueTicket(
    { accountId: account.accountId, tenantId, credentialsMark: mark.rows[0]?.mark ?? '' },
    access.now,
  );
  const redeemed = await access.app.inject({
    method: 'POST',
    url: '/api/staff-access/redeem',
    headers: {
      host: access.restaurantHost,
      origin: access.operatorOrigin,
      'sec-fetch-site': 'same-site',
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: `ticket=${encodeURIComponent(ticket)}`,
  });
  const setCookie = redeemed.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie : [String(setCookie ?? '')])
    .map((c) => c.split(';', 1)[0] ?? '')
    .find((c) => c.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
  if (cookie === undefined) throw new Error('Vorführung: kein Zugriff für den Betreiber');
  return cookie;
}

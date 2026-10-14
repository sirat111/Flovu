import { findSessionByToken, sql, withTenant } from '@fluvo/db';
import type { SignOutResult } from '@fluvo/schemas';
import { rowCountOf } from './sql-helpers.js';

// Unbekanntes und bereits beendetes Token sehen gleich aus (`session_unknown`), ohne Existenz-Auskunft.
// `changed:false` gibt es nur im Rennen, wenn die Sitzung zwischen Aufloesen und Beenden schon
// anderweitig beendet wurde (z. B. Personenwechsel am Geraet). Die Signatur traegt keine Uhr, daher
// setzt die Datenbank `ended_at`.

export async function signOut(sessionToken: string): Promise<SignOutResult> {
  const found = await findSessionByToken(sessionToken);
  if (found === null || found.ended_at !== null) return { ok: false, reason: 'session_unknown' };

  const changed = await withTenant(found.tenant_id, async (tx) => {
    const res = await tx.execute(sql`
      update auth_sessions
         set ended_at = now(), end_reason = 'signed_out'
       where id = ${found.session_id} and ended_at is null
    `);
    return rowCountOf(res) === 1;
  });
  return { ok: true, changed };
}

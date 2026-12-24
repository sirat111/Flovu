import { sql, type Tx } from '@fluvo/db';
import type { Clock } from './deps.js';
import { TENANT } from './sql-helpers.js';
import { tenantIsTest } from './tenant-test-mark.js';

// Was ein Betreiber-Werkzeug wissen muss, bevor es dem Inhaber einen neuen Link ausstellt (ADR 0026): wer der aktive
// Inhaber des Restaurants der Sitzung ist, ob es ein Test-Restaurant ist und ob seine Anmeldung gerade gesperrt ist.
// Liest nur, und nur IDs und Ja/Nein: nie Name, E-Mail oder PIN-Hash.
export interface OwnerAccess {
  // Die Datenbank erlaubt höchstens einen aktiven Inhaber je Restaurant; mehr als einer hieße, dass diese Sicherung
  // fehlt. Der Aufrufer bricht dann ab, statt einen auszuwählen.
  readonly owner_ids: readonly string[];
  readonly is_test: boolean;
  // Zu viele falsche Codes an der Person; die Sperre am einzelnen Gerät zählt hier nicht.
  readonly sign_in_locked: boolean;
}

export async function readOwnerAccess(tx: Tx, deps: Clock): Promise<OwnerAccess> {
  const owners = await tx.execute<{ id: string }>(sql`
    select id from users
     where tenant_id = ${TENANT} and role = 'owner' and active = true
     order by id
  `);
  // Vergleich mit der hereingereichten Uhr, wie bei der Anmeldung.
  const locked = await tx.execute(sql`
    select 1
      from auth_attempts a
      join users u on u.id = a.subject_id and u.tenant_id = a.tenant_id
     where a.tenant_id = ${TENANT} and a.subject_kind = 'user'
       and u.role = 'owner' and u.active = true
       and a.locked_until is not null and a.locked_until > ${deps.now()}::timestamptz
     limit 1
  `);
  return {
    owner_ids: owners.rows.map((row) => row.id),
    is_test: await tenantIsTest(tx),
    sign_in_locked: locked.rows[0] !== undefined,
  };
}

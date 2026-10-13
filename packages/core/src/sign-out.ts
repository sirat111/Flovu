import { findSessionByToken, sql, withTenant } from '@fluvo/db';
import type { SignOutResult } from '@fluvo/schemas';

// Abmelde-Befehl `signOut` (AP-026, Plan B3; ADR 0025 Punkt 5). Beendet die aktive Sitzung zum
// `sessionToken`: setzt `ended_at` und `end_reason = 'signed_out'`. Loest das Token tenant-agnostisch
// auf (Hash, `findSessionByToken`) und beendet die Zeile unter `withTenant`. Ein unbekanntes oder
// bereits beendetes Token → `session_unknown` (typisiert, nie geworfen; keine Existenz-Auskunft).
// `changed:false` nur im Rennen: die Sitzung wurde zwischen Auflösen und Beenden bereits anderweitig
// beendet (z. B. durch einen Personenwechsel am Geraet) — dann ist nichts mehr zu tun.
//
// Die Signatur traegt keine Uhr (nur das Token); `ended_at` setzt deshalb die Datenbank (`now()`).

function rowCountOf(res: { readonly rowCount?: number | null }): number {
  return res.rowCount ?? 0;
}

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

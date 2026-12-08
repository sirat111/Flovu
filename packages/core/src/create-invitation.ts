import { appendOrderEvent, hashAuthToken, sql, withTenant } from '@fluvo/db';
import {
  CreateInvitationInputSchema,
  type CreateInvitationInput,
  type CreateInvitationResult,
} from '@fluvo/schemas';
import type { Clock, IdSource, RandomBytes } from './deps.js';
import { isUniqueViolation, TENANT } from './sql-helpers.js';

// Stellt eine einmalige, ablaufende Inhaber-Einladung aus. Gespeichert wird nur der Hash des Tokens,
// der Klartext verlaesst das System genau einmal. Laeuft vor jeder Inhaber-Sitzung und setzt den
// Tenant daher selbst. Je Restaurant gibt es genau einen aktiven Inhaber (ADR 0026).
//
// Eine neue Einladung entwertet aeltere nicht durch Umschreiben (die Laufzeitrolle darf nur `used_at`
// aendern), sondern ueber die Regel „nur die juengste offene Einladung gilt" in `redeemInvitation`.

// 256 Bit Zufall.
const INVITATION_TOKEN_BYTES = 32;
const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
// Kein Personendatum; Umbenennen ist bewusst nicht vorgesehen (ADR 0026).
const DEFAULT_OWNER_DISPLAY_NAME = 'Inhaber';
// Partieller Unique: hoechstens ein aktiver Inhaber je Tenant.
const SINGLE_OWNER_UNIQUE = 'users_tenant_single_owner_uq';

type UserRow = { id: string; role: string; active: boolean };
type InsertedRow = { id: string };

export async function createInvitation(
  input: CreateInvitationInput,
  deps: Clock & IdSource & RandomBytes,
): Promise<CreateInvitationResult> {
  const parsed = CreateInvitationInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  // Ohne bestehende Person laesst sich nur die Erst-Einrichtung ausstellen; ein Reset braucht sie.
  if (data.userId === undefined && data.purpose !== 'owner_setup') {
    return { ok: false, error: 'invalid_input' };
  }

  const token = deps.randomBytes(INVITATION_TOKEN_BYTES).toString('base64url');
  const tokenHash = hashAuthToken(token);
  const now = deps.now();
  const expiresAt = new Date(now.getTime() + INVITATION_LIFETIME_MS);
  const actor = data.actor ?? 'system';

  return withTenant(data.tenantId, async (tx) => {
    // Der Betreiber nennt den Tenant im Body; ein unbekannter liefert `not_found` statt eines FK-Fehlers.
    // Unter `withTenant` ist die Zeile per RLS genau dann sichtbar, wenn sie existiert.
    const tenantRes = await tx.execute<{ id: string }>(
      sql`select id from tenants where id = ${TENANT}`,
    );
    if (tenantRes.rows[0] === undefined) return { ok: false, error: 'not_found' };

    let userId: string;
    if (data.userId === undefined) {
      const ownerRes = await tx.execute<{ id: string }>(
        sql`select id from users where tenant_id = ${TENANT} and role = 'owner' and active = true`,
      );
      if (ownerRes.rows[0] !== undefined) return { ok: false, error: 'owner_exists' };

      userId = deps.newId();
      // SAVEPOINT: verliert dieser Aufruf das Rennen gegen eine gleichzeitige Erst-Einladung, wird der
      // Unique-Verstoss zu `owner_exists` und die Transaktion bleibt benutzbar.
      const ownerIdForInsert = userId;
      try {
        await tx.transaction(async (sp) => {
          await sp.execute(sql`
            insert into users (id, tenant_id, role, display_name, pin_hash, email, active, created_at)
            values (${ownerIdForInsert}, ${TENANT}, 'owner',
                    ${data.displayName ?? DEFAULT_OWNER_DISPLAY_NAME},
                    null, ${data.email ?? null}, true, ${now})
          `);
        });
      } catch (error) {
        if (isUniqueViolation(error, SINGLE_OWNER_UNIQUE)) {
          return { ok: false, error: 'owner_exists' };
        }
        throw error;
      }
    } else {
      // Eine Inhaber-Einladung gibt es nur fuer den aktiven Inhaber. Fremd, unbekannt, andere Rolle oder
      // deaktiviert sehen gleich aus (`not_found`), ohne Existenz-Auskunft.
      const userRes = await tx.execute<UserRow>(
        sql`select id, role, active from users where tenant_id = ${TENANT} and id = ${data.userId}`,
      );
      const user = userRes.rows[0];
      if (user === undefined || user.role !== 'owner' || !user.active) {
        return { ok: false, error: 'not_found' };
      }
      userId = data.userId;
    }

    const invitationId = deps.newId();
    const res = await tx.execute<InsertedRow>(sql`
      insert into invitations
        (id, tenant_id, purpose, user_id, token_hash, expires_at, used_at, created_by, created_at)
      values (${invitationId}, ${TENANT}, ${data.purpose}, ${userId}, ${tokenHash},
              ${expiresAt}, null, ${actor}, ${now})
      returning id
    `);
    if (res.rows[0] === undefined) throw new Error('createInvitation: insert returned no row');

    await appendOrderEvent(tx, {
      type: 'invitation.created',
      actor,
      payload: { invitation_id: invitationId, user_id: userId, purpose: data.purpose },
    });

    // Einzige Stelle, an der der Klartext das System verlaesst (zum Versand durch den Betreiber).
    // Das Ereignis oben traegt nur IDs, nie E-Mail, Token oder Name.
    return { ok: true, invitation_id: invitationId, user_id: userId, token };
  });
}

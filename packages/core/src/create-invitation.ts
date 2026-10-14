import { appendOrderEvent, hashAuthToken, pgError, sql, withTenant } from '@fluvo/db';
import {
  CreateInvitationInputSchema,
  type CreateInvitationInput,
  type CreateInvitationResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';
import type { RandomBytes } from './pin-hash.js';

// Kern-Befehl `createInvitation` (AP-027, Plan B2; ADR 0026 Teilentscheidung 3). Stellt eine einmalige,
// ablaufende Einladung aus: erzeugt ein 32-Byte-Zufallstoken (`deps.randomBytes`), legt die
// `invitations`-Zeile NUR mit dem SHA-256-Hash an und gibt den Klartext GENAU EINMAL zurueck. Bei
// `owner_setup` ohne `userId` legt er zuvor den Inhaber-`users`-Satz an (role `owner`, `pin_hash` null,
// `email`, `active`). `expires_at = now + 7 Tage`. Ereignis `invitation.created` (order_id null, Payload
// nur IDs — nie E-Mail, nie Token, nie Name). Setzt den Tenant selbst via `withTenant` (laeuft vor jeder
// Inhaber-Sitzung). Uhr/ID/Zufall hereingereicht (testbar).
//
// Eine neue Einladung entwertet aeltere offene Einladungen derselben Person NICHT durch Umschreiben
// (die Laufzeitrolle darf nur `used_at` aendern), sondern ueber die Regel "nur die juengste offene
// Einladung gilt" in `redeemInvitation` — so bleibt die Zeile unveraenderlich und trotzdem ist immer
// hoechstens eine Einladung einloesbar.
//
// GENAU EIN INHABER je Restaurant (Sirat, 2026-10-13; Review AP-027 S1/K2):
//  - `owner_setup` OHNE `userId` legt den Inhaber nur an, wenn der Tenant noch keinen aktiven Inhaber hat →
//    sonst `owner_exists`. Das Rennen zweier gleichzeitiger Erst-Einladungen faengt die DB (partieller
//    Unique `users_tenant_single_owner_uq`, Migration 0009): der Inhaber-INSERT laeuft im SAVEPOINT, ein
//    23505 auf genau diesem Constraint wird zum typisierten `owner_exists` (Muster `beginShift`/
//    `confirmSettlement`; security-reviewer R2). Jeder andere Fehler wird weiterhin geworfen.
//  - `owner_setup`/`owner_reset` MIT `userId`: nur fuer einen bestehenden AKTIVEN Inhaber dieses Tenants;
//    alles andere (fremd, unbekannt, `annahme`, deaktiviert) ist `not_found` — ohne Existenz-Auskunft.
//  - Unbekannter Tenant → `not_found` statt FK-Fehler aus der Tiefe: `tenants` traegt dieselbe RLS-Policy
//    (`id = app.tenant_id`), die Zeile ist unter `withTenant` genau dann sichtbar, wenn sie existiert.

// 256 Bit Zufall (> geforderte 128 Bit, security.md), base64url — ADR 0026 Teilentscheidung 3.
const INVITATION_TOKEN_BYTES = 32;
// Gueltigkeit: 7 Tage (Sirat, 2026-10-13).
const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
// Anzeigename des Inhaber-Satzes, wenn der Betreiber keinen mitgibt (kein Personendatum; der Inhaber
// kann spaeter einen eigenen Satz anlegen lassen — Umbenennen ist bewusst nicht vorgesehen, ADR 0026 P5).
const DEFAULT_OWNER_DISPLAY_NAME = 'Inhaber';
// Partieller Unique aus Migration 0009: hoechstens ein aktiver Inhaber je Tenant.
const SINGLE_OWNER_UNIQUE = 'users_tenant_single_owner_uq';

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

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
    // Tenant muss existieren (Betreiber-Pfad nennt ihn im Body) — erwartbarer Fall, typisiert.
    const tenantRes = await tx.execute<{ id: string }>(
      sql`select id from tenants where id = ${TENANT}`,
    );
    if (tenantRes.rows[0] === undefined) return { ok: false, error: 'not_found' };

    let userId: string;
    if (data.userId === undefined) {
      // Erst-Einrichtung: nur, wenn es noch keinen aktiven Inhaber gibt (ein Inhaber je Restaurant).
      const ownerRes = await tx.execute<{ id: string }>(
        sql`select id from users where role = 'owner' and active = true`,
      );
      if (ownerRes.rows[0] !== undefined) return { ok: false, error: 'owner_exists' };

      userId = deps.newId();
      // Insert im SAVEPOINT: verliert dieser Aufruf das Rennen gegen eine gleichzeitige Erst-Einladung
      // (die Vorabpruefung oben sah noch keinen Inhaber), faengt der 23505 auf dem partiellen Unique ihn
      // ab → `owner_exists`, die Transaktion bleibt benutzbar und wird mit dem Ergebnis beendet.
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
        const { code, constraint } = pgError(error);
        if (code === '23505' && constraint === SINGLE_OWNER_UNIQUE) {
          return { ok: false, error: 'owner_exists' };
        }
        throw error;
      }
    } else {
      // Die Person muss zu diesem Tenant gehoeren (RLS: fremd == unbekannt) UND der aktive Inhaber sein:
      // eine Inhaber-Einladung fuer jemand anderen gibt es nicht. Erwartbarer Fall, kein FK-Fehler aus
      // der Tiefe — typisiert als `not_found` (Route: 404 ohne Existenz-Auskunft).
      const userRes = await tx.execute<UserRow>(
        sql`select id, role, active from users where id = ${data.userId}`,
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
    return { ok: true, invitation_id: invitationId, user_id: userId, token };
  });
}

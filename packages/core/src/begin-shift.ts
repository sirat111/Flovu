import { pgError, sql, type Tx } from '@fluvo/db';
import { BeginShiftInputSchema, type BeginShiftInput, type BeginShiftResult } from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';
import { shiftBusinessDate } from './shift-business-date.js';

// Kern-Befehl `beginShift` (AP-024, Plan B1; FA-19, K5 `staff_shifts`, ADR 0023 Punkt 9/10). Eroeffnet
// eine offene Schicht fuer eine Person (ID), optional an einem Geraet, OHNE PIN/Geraete-Bindung
// (Q11/FA-20). `started_at` = `deps.now()`; `business_date` = Geschaeftstag des Beginns
// (`shiftBusinessDate` mit `tenants.business_day_cutoff`). Transaktion/Uhr/ID hereingereicht; den Tenant
// setzt der Aufrufer ueber `withTenant` (RLS/Policy traegt ihn in die Zeile). KEIN Ereignis, kein
// Wechselgeld-Start (ADR 0012). `actor` wird an der Grenze geprueft (Audit-ID), in dieser minimalen
// Scheibe aber nicht protokolliert (kein `shift.opened`-Ereignis — nichts auf Vorrat).
//
// DEDUP (Review 5): Doppeltipp/Offline-Retry darf KEINE zweite offene Schicht erzeugen (sonst blockiert
// sie den Tagesabschluss). Pro Person hoechstens eine offene Schicht (partieller Unique-Index
// `(tenant_id, user_id) WHERE status = 'open'`): ein zweiter `beginShift` fuer denselben `user_id` gibt
// die bestehende offene Schicht mit `changed:false` zurueck. Vorabpruefung + SAVEPOINT gegen das Rennen.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;
const OPEN_SHIFT_UNIQUE = 'staff_shifts_tenant_user_open_uq';

type OpenShiftRow = { id: string; business_date: string };

export async function beginShift(
  tx: Tx,
  input: BeginShiftInput,
  deps: Clock & IdSource,
): Promise<BeginShiftResult> {
  const parsed = BeginShiftInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const findOpen = async (): Promise<OpenShiftRow | undefined> => {
    const res = await tx.execute<OpenShiftRow>(sql`
      select id, business_date::text as business_date
        from staff_shifts where user_id = ${data.user_id} and status = 'open' limit 1
    `);
    return res.rows[0];
  };

  // Bereits eine offene Schicht dieser Person → unveraendert zurueckgeben (changed:false).
  const existing = await findOpen();
  if (existing !== undefined) {
    return {
      ok: true,
      shift_id: existing.id,
      business_date: existing.business_date,
      status: 'open',
      changed: false,
    };
  }

  const tenantRes = await tx.execute<{ timezone: string; business_day_cutoff: string }>(
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) throw new Error('beginShift: Tenant nicht lesbar');

  const now = deps.now();
  const businessDate = shiftBusinessDate(now, tenant.timezone, tenant.business_day_cutoff);
  const shiftId = deps.newId();

  // Insert im SAVEPOINT: gewinnt ein gleichzeitiger beginShift das Rennen (partieller Unique), faengt der
  // 23505 ihn ab und wir geben die bestehende offene Schicht zurueck (changed:false) — nie zwei offene.
  try {
    return await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into staff_shifts (id, tenant_id, user_id, device_id, started_at, status, business_date)
        values (${shiftId}, ${TENANT}, ${data.user_id}, ${data.device_id ?? null}, ${now}, 'open', ${businessDate}::date)
      `);
      return {
        ok: true as const,
        shift_id: shiftId,
        business_date: businessDate,
        status: 'open' as const,
        changed: true,
      };
    });
  } catch (error) {
    const { code, constraint } = pgError(error);
    if (code === '23505' && constraint === OPEN_SHIFT_UNIQUE) {
      const raced = await findOpen();
      if (raced === undefined) {
        throw new Error('beginShift: Unique-Kollision, aber keine offene Schicht gefunden');
      }
      return {
        ok: true,
        shift_id: raced.id,
        business_date: raced.business_date,
        status: 'open',
        changed: false,
      };
    }
    throw error;
  }
}

import { sql, type Tx } from '@fluvo/db';
import { BeginShiftInputSchema, type BeginShiftInput, type BeginShiftResult } from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { shiftBusinessDate } from './business-date.js';
import { isUniqueViolation, TENANT } from './sql-helpers.js';

// Eroeffnet eine Schicht fuer eine Person; sie zaehlt zum Geschaeftstag ihres Beginns. Kein Ereignis
// und kein Wechselgeld-Start (ADR 0012); `actor` wird geprueft, aber noch nicht protokolliert.
//
// Je Person hoechstens eine offene Schicht (partieller Unique-Index): ein Doppeltipp oder Offline-Retry
// darf keine zweite erzeugen, sonst blockierte sie den Tagesabschluss. Ein zweiter Aufruf liefert die
// bestehende Schicht mit `changed:false`.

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
        from staff_shifts where tenant_id = ${TENANT} and user_id = ${data.user_id} and status = 'open' limit 1
    `);
    return res.rows[0];
  };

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

  // SAVEPOINT: gewinnt ein gleichzeitiger beginShift das Rennen, wird der Unique-Verstoss abgefangen und
  // die bestehende Schicht zurueckgegeben.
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
    if (isUniqueViolation(error, OPEN_SHIFT_UNIQUE)) {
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

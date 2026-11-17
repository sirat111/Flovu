import { findTenantIdentity, postalCodesWithoutZone } from '@fluvo/core';
import { withTenant } from '@fluvo/db';

// Zonen-Pruefung von `pnpm streets:import --tenant`: in EINER Transaktion der Laufzeitrolle erst pruefen, dass es
// unter der Tenant-ID ein Restaurant gibt, dann die PLZ ohne aktive Lieferzone lesen. Unter `withTenant` sieht die
// Rolle nur dieses Restaurant (RLS); eine vertippte ID ergibt `tenant_not_found` statt „keine Zone fuer alle PLZ".

export type CheckZonesResult =
  | { readonly ok: true; readonly withoutZone: readonly string[] }
  | { readonly ok: false; readonly error: 'tenant_not_found' };

export async function findPostalCodesWithoutZone(
  tenantId: string,
  postalCodes: readonly string[],
): Promise<CheckZonesResult> {
  return withTenant(tenantId, async (tx): Promise<CheckZonesResult> => {
    if ((await findTenantIdentity(tx)) === undefined) {
      return { ok: false, error: 'tenant_not_found' };
    }
    return { ok: true, withoutZone: await postalCodesWithoutZone(tx, postalCodes) };
  });
}

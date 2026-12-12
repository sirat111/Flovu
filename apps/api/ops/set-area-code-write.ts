import { findTenantIdentity, setTenantAreaCode, type Clock } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { SetAreaCodeForTenantResult } from './run-set-area-code.js';

// Der Schreibweg von `pnpm tenant:area-code`: in EINER Transaktion der Laufzeitrolle erst pruefen, dass es unter der
// Tenant-ID ein Restaurant gibt, dann die Vorwahl setzen und den Bestand umstellen. Unter `withTenant` sieht die Rolle
// nur dieses eine Restaurant; eine vertippte ID ergibt deshalb `tenant_not_found`.
//
// Akteur `system` und Rolle `owner` stehen fest hier, nie aus einer Eingabe, wie bei `pnpm printer:register`: Der
// Betreiber handelt im Auftrag des Inhabers, ohne als Person angemeldet zu sein (E16, D1 = Befehl statt Formular).

export async function setAreaCodeForTenant(
  tenantId: string,
  areaCode: string | null,
  deps: Clock,
): Promise<SetAreaCodeForTenantResult> {
  return withTenant(tenantId, async (tx): Promise<SetAreaCodeForTenantResult> => {
    if ((await findTenantIdentity(tx)) === undefined)
      return { ok: false, error: 'tenant_not_found' };
    return setTenantAreaCode(
      tx,
      { role_of_caller: 'owner', actor: 'system', area_code: areaCode },
      deps,
    );
  });
}

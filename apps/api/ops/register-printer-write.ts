import { findTenantIdentity, registerPrinter, type Clock, type RandomBytes } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { RegisterPrinterForTenantResult } from './run-register-printer.js';

// Der Schreibweg von `pnpm printer:register`: in EINER Transaktion der Laufzeitrolle erst pruefen, dass es unter der
// Tenant-ID ein Restaurant gibt, dann den Drucker anlegen. Unter `withTenant` sieht die Rolle nur dieses eine
// Restaurant; eine vertippte ID ergibt deshalb `tenant_not_found` statt eines Geraets ohne Restaurant.
//
// Akteur `system` und Rolle `owner` stehen fest hier, nie aus einer Eingabe, wie beim Import aus `pnpm onboard`
// (ADR 0057): Der Betreiber handelt im Auftrag des Inhabers, ohne als Person angemeldet zu sein.

export async function registerPrinterForTenant(
  tenantId: string,
  label: string | undefined,
  deps: Clock & RandomBytes,
): Promise<RegisterPrinterForTenantResult> {
  return withTenant(tenantId, async (tx): Promise<RegisterPrinterForTenantResult> => {
    if ((await findTenantIdentity(tx)) === undefined)
      return { ok: false, error: 'tenant_not_found' };
    return registerPrinter(
      tx,
      { role_of_caller: 'owner', actor: 'system', ...(label === undefined ? {} : { label }) },
      deps,
    );
  });
}

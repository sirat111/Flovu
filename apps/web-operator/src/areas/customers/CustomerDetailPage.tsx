import { ContractPage } from './contract/ContractPages';
import { customerRouteOf } from './contract/paths';
import { CustomerPage } from './CustomerPage';

// Unterseiten des Bereichs Kunden: die Seite eines Kunden und darunter sein Vertrag. Jede Adresse bekommt ihre Seite
// neu (`key`), damit nie Werte des vorigen Kunden stehen bleiben.
export function CustomerDetailPage({ rest }: { readonly rest: string }) {
  const route = customerRouteOf(rest);
  switch (route.kind) {
    case 'customer':
      return <CustomerPage rest={rest} />;
    case 'contract-new':
      return <ContractPage key={rest} tenantId={route.tenantId} part="new" />;
    case 'contract-version':
      return <ContractPage key={rest} tenantId={route.tenantId} part={route.versionNo} />;
    case 'contract-unknown':
      return <ContractPage key={rest} tenantId={route.tenantId} part="unknown" />;
  }
}

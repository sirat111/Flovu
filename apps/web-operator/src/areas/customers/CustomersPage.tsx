import { OPERATOR_CUSTOMERS_PATH, type OperatorCustomer } from '@fluvo/schemas/operator-customers';
import { Link } from '../../router';
import { loadCustomers, type CustomersResult } from './api';
import { Failure, RETRY_HINT } from './Failure';
import { useLoaded } from './use-loaded';
import { customerSince, ENTRY_INCOMPLETE, NAME_CLEARED } from './words';

/* Der Baustein `Table` verlangt die Rollen ausdrücklich im HTML (`bausteine.css`, Abschnitt Tabelle): Schmal stellt
   er Zeilen und Zellen als Blöcke dar, und Browser nehmen einer Tabelle dabei ihre Bedeutung für Vorleser. Die beiden
   Regeln halten die Rollen für überflüssig bzw. `td` für ein Bedienelement; hier sind sie nötig. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */

// Kundenliste: alle Restaurants aus dem Verzeichnis als Tabelle (Baustein `Table`), in der Reihenfolge des Servers.
// Eine Zeile öffnet die Seite des Kunden unter seiner Kennung; der Name steht nie in einer Adresse.

// Derselbe Pfad, aus dem der Server den Rückweg aus dem Betrieb eines Restaurants bildet.
export const CUSTOMERS_PATH = OPERATOR_CUSTOMERS_PATH;
const UNAVAILABLE: CustomersResult = { kind: 'unavailable' };
const FAILED = 'Die Kundenliste ist gerade nicht verfügbar.';

export function customerPath(tenantId: string): string {
  return `${CUSTOMERS_PATH}/${tenantId}`;
}

// Der Anfang der Kennung reicht, um einen unvollständigen Eintrag wiederzufinden; die ganze steht auf seiner Seite.
function nameOf(customer: OperatorCustomer): { readonly text: string; readonly quiet: boolean } {
  if (customer.entry === 'incomplete') {
    return {
      text: `${ENTRY_INCOMPLETE} · Kennung ${customer.tenant_id.slice(0, 8)}…`,
      quiet: true,
    };
  }
  return customer.name === null
    ? { text: NAME_CLEARED, quiet: true }
    : { text: customer.name, quiet: false };
}

function CustomerRow({ customer }: { readonly customer: OperatorCustomer }) {
  const name = nameOf(customer);
  const dated = customer.entry === 'complete';
  return (
    <tr role="row">
      <th scope="row" role="rowheader">
        <Link
          className={name.quiet ? 'table__link table__quiet' : 'table__link'}
          to={customerPath(customer.tenant_id)}
        >
          <bdi>{name.text}</bdi>
          {/* Mehrere Zeilen können „Name geleert“ heißen; für Vorleser unterscheidet sie der Anfang der Kennung. */}
          {customer.entry === 'complete' && customer.name === null ? (
            <span className="visually-hidden">, Kennung {customer.tenant_id.slice(0, 8)}</span>
          ) : null}
        </Link>
      </th>
      <td
        role="cell"
        className={dated ? 'table__num' : 'table__num table__quiet'}
        data-label="Kunde seit"
      >
        {customerSince(customer)}
      </td>
    </tr>
  );
}

export function CustomersPage() {
  const { state, retry } = useLoaded(loadCustomers, UNAVAILABLE, `${FAILED} ${RETRY_HINT}`);

  if (state.kind === 'loading') return <p className="op-quiet">Kunden werden geladen …</p>;
  if (state.kind !== 'ok') return <Failure title={FAILED} onRetry={retry} />;
  if (state.customers.length === 0) {
    return (
      <div className="empty">
        <h2>Noch keine Kunden.</h2>
        <p>Ein Kunde erscheint hier, sobald sein Restaurant angelegt ist.</p>
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table className="table" role="table">
        <caption className="visually-hidden">Alle Restaurants</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              Name
            </th>
            <th scope="col" role="columnheader" className="table__num">
              Kunde seit
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {state.customers.map((customer) => (
            <CustomerRow key={customer.tenant_id} customer={customer} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

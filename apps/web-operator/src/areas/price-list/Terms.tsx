import { PRICE_LIST_MODULES, type PriceListTerms } from '@fluvo/schemas/operator-price-list';
import { formatCents, formatDay, formatRate, MODULE_NAMES, NET } from './words';

/* Der Baustein `Table` verlangt die Rollen ausdrücklich im HTML (`bausteine.css`, Abschnitt Tabelle): Schmal stellt
   er Zeilen und Zellen als Blöcke dar, und Browser nehmen einer Tabelle dabei ihre Bedeutung für Vorleser. Die beiden
   Regeln halten die Rollen für überflüssig bzw. `td` für ein Bedienelement; hier sind sie nötig. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */

const MONTHLY = 'Preis im Monat';

// Inhalt einer Fassung: Datum, Provision, Einrichtung und der Preis je Modul.
export function Terms({ terms }: { readonly terms: PriceListTerms }) {
  return (
    <>
      <dl className="op-terms">
        <div>
          <dt>Gültig ab</dt>
          <dd>{formatDay(terms.valid_from)}</dd>
        </div>
        <div>
          <dt>Provision KI-Bestellungen</dt>
          <dd>{formatRate(terms.commission_rate_bp)}</dd>
        </div>
        <div>
          <dt>Einrichtung, einmalig</dt>
          <dd>{formatCents(terms.setup_fee_cents)}</dd>
        </div>
      </dl>
      <div className="table-wrap">
        <table className="table" role="table">
          <caption className="visually-hidden">Preis je Modul und Monat, netto</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">
                Modul
              </th>
              <th scope="col" role="columnheader" className="table__num">
                {MONTHLY}
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {PRICE_LIST_MODULES.map((module) => (
              <tr key={module} role="row">
                <th scope="row" role="rowheader">
                  {MODULE_NAMES[module]}
                </th>
                <td role="cell" className="table__num" data-label={MONTHLY}>
                  {formatCents(terms.module_prices_cents[module])}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="op-quiet">{NET}</p>
    </>
  );
}

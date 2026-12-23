import type { ContractTerms } from '@fluvo/schemas/operator-contract';
import { PRICE_LIST_MODULES } from '@fluvo/schemas/operator-price-list';
import { formatCents, formatRate, MODULE_NAMES, NET } from '../../price-list/words';

/* Rollen ausdrücklich im HTML, weil der Baustein `Table` sie verlangt; Begründung in `price-list/Terms.tsx`. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */

const MONTHLY = 'Preis im Monat';

// Eckdaten einer Fassung: zuerst, was die Seite davor nennt (Status, Tage), dann Provision, Mindestbetrag und
// Einrichtung. Keine Summe: Was ein Monat kostet, rechnet die Abrechnung.
export function ContractFacts({
  first,
  terms,
}: {
  readonly first: readonly (readonly [string, string])[];
  readonly terms: ContractTerms;
}) {
  const facts: readonly (readonly [string, string])[] = [
    ...first,
    ['Provision KI-Bestellungen', formatRate(terms.commission_rate_bp)],
    [
      'Mindestbetrag im Monat',
      terms.minimum_cents === null ? 'keiner' : formatCents(terms.minimum_cents),
    ],
    ['Einrichtung, einmalig', formatCents(terms.setup_fee_cents)],
  ];
  return (
    <dl className="op-terms">
      {facts.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// Kurz fürs Auge, ausgeschrieben für Vorleser; jeder liest nur eine der beiden Fassungen.
function StationPrice({ count, price }: { readonly count: number; readonly price: string }) {
  return (
    <>
      <span aria-hidden="true">{`${count} × ${price}`}</span>
      <span className="visually-hidden">
        {`${count} ${count === 1 ? 'Station' : 'Stationen'} je ${price}`}
      </span>
    </>
  );
}

// Gebuchte Module mit ihrem Preis im Monat; die Station mit ihrer Anzahl. Was fehlt, steht als Satz darunter.
export function BookedModules({ terms }: { readonly terms: ContractTerms }) {
  const { modules } = terms;
  const booked = PRICE_LIST_MODULES.flatMap((module) => {
    const entry = modules[module];
    return entry === null ? [] : [{ module, price: formatCents(entry.price_cents) }];
  });
  const missing = PRICE_LIST_MODULES.filter((module) => modules[module] === null).map(
    (module) => MODULE_NAMES[module],
  );
  const station = modules.kitchen_station;
  return (
    <>
      <div className="table-wrap">
        <table className="table" role="table">
          <caption className="visually-hidden">Gebuchte Module, Preis je Monat, netto</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">
                Gebuchtes Modul
              </th>
              <th scope="col" role="columnheader" className="table__num">
                {MONTHLY}
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {booked.map(({ module, price }) => (
              <tr key={module} role="row">
                <th scope="row" role="rowheader">
                  {MODULE_NAMES[module]}
                </th>
                <td role="cell" className="table__num" data-label={MONTHLY}>
                  {module === 'kitchen_station' && station !== null ? (
                    <StationPrice count={station.count} price={price} />
                  ) : (
                    price
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="op-quiet">
        {missing.length > 0 ? `Nicht gebucht: ${missing.join(', ')}. ${NET}` : NET}
      </p>
    </>
  );
}

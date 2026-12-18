import type { PriceListVersion } from '@fluvo/schemas/operator-price-list';
import { Link } from '../../router';
import { versionPath } from './paths';
import { formatDay, formatMoment, statusWord } from './words';

/* Rollen ausdrücklich im HTML, weil der Baustein `Table` sie verlangt; Begründung in `Terms.tsx`. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */

function VersionRow({ version }: { readonly version: PriceListVersion }) {
  const created = formatMoment(version.created_at);
  return (
    <tr role="row">
      <th scope="row" role="rowheader">
        <Link className="table__link" to={versionPath(version.id)}>
          {formatDay(version.valid_from)}
          {/* Eine ersetzte Fassung teilt ihr Datum mit der neuen; für Vorleser unterscheidet sie der Zusatz. */}
          {version.status === 'superseded' ? (
            <span className="visually-hidden">, ersetzt, angelegt {created}</span>
          ) : null}
        </Link>
      </th>
      <td role="cell" data-label="Zustand">
        {statusWord(version)}
      </td>
      <td role="cell" className="table__num" data-label="Angelegt">
        {created}
      </td>
    </tr>
  );
}

// Alle Fassungen in der Reihenfolge des Servers; eine Zeile öffnet die Seite der Fassung.
export function VersionsTable({ versions }: { readonly versions: readonly PriceListVersion[] }) {
  return (
    <div className="table-wrap">
      <table className="table" role="table">
        <caption>Alle Fassungen</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              Gültig ab
            </th>
            <th scope="col" role="columnheader">
              Zustand
            </th>
            <th scope="col" role="columnheader" className="table__num">
              Angelegt
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {versions.map((version) => (
            <VersionRow key={version.id} version={version} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

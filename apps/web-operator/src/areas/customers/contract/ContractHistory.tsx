import type { ContractVersion } from '@fluvo/schemas/operator-contract';
import { Link } from '../../../router';
import { formatDay, formatMoment, statusWord } from '../../price-list/words';
import { contractVersionPath } from './paths';
import { STATUS_WORDS } from './words';

/* Rollen ausdrücklich im HTML, weil der Baustein `Table` sie verlangt; Begründung in `price-list/Terms.tsx`. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */

const EXPLAINED =
  'Abgelöst: Eine Fassung mit späterem Datum gilt. Ersetzt: am selben Tag durch eine neuere berichtigt.';

function HistoryRow({
  tenantId,
  version,
}: {
  readonly tenantId: string;
  readonly version: ContractVersion;
}) {
  const created = formatMoment(version.created_at);
  const validity = statusWord({ status: version.state, valid_from: version.terms.valid_from });
  return (
    <tr role="row">
      <th scope="row" role="rowheader">
        <Link className="table__link" to={contractVersionPath(tenantId, version.version_no)}>
          {formatDay(version.terms.valid_from)}
          {/* Eine ersetzte Fassung teilt ihr Datum mit der neuen; für Vorleser unterscheidet sie der Zusatz. */}
          {version.state === 'superseded' ? (
            <span className="visually-hidden">, ersetzt, angelegt {created}</span>
          ) : null}
        </Link>
      </th>
      <td role="cell" data-label="Status">
        {STATUS_WORDS[version.terms.status]}
      </td>
      <td role="cell" data-label="Gültigkeit">
        {validity}
      </td>
      <td role="cell" className="table__num" data-label="Angelegt">
        {created}
      </td>
    </tr>
  );
}

// Alle Fassungen in der Reihenfolge des Servers; eine Zeile öffnet die Seite der Fassung.
export function ContractHistory({
  tenantId,
  versions,
}: {
  readonly tenantId: string;
  readonly versions: readonly ContractVersion[];
}) {
  const explained = versions.some(
    (version) => version.state === 'superseded' || version.state === 'past',
  );
  return (
    <>
      <div className="table-wrap">
        <table className="table" role="table">
          <caption>Verlauf</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">
                Gültig ab
              </th>
              <th scope="col" role="columnheader">
                Status
              </th>
              <th scope="col" role="columnheader">
                Gültigkeit
              </th>
              <th scope="col" role="columnheader" className="table__num">
                Angelegt
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {versions.map((version) => (
              <HistoryRow key={version.version_no} tenantId={tenantId} version={version} />
            ))}
          </tbody>
        </table>
      </div>
      {explained ? <p className="op-quiet">{EXPLAINED}</p> : null}
    </>
  );
}

import { Link } from '../../router';
import { Failure, RETRY_HINT } from '../customers/Failure';
import { useLoaded } from '../customers/use-loaded';
import { loadPriceList, type PriceListResult } from './api';
import { DayPricesBlock } from './DayPrices';
import { NEW_VERSION_PATH } from './paths';
import { VersionsTable } from './VersionsTable';
import { FAILED } from './words';

// Übersicht der Preisliste. Beim Öffnen stehen die Preise von heute da: die Fassung, die der Server in derselben
// Antwort als gültig kennzeichnet. Mit einer zweiten Antwort könnten sich Liste und Stichtag widersprechen.

const UNAVAILABLE: PriceListResult = { kind: 'unavailable' };

function NewVersionLink() {
  return (
    <Link className="btn btn--primary op-start" to={NEW_VERSION_PATH}>
      Neue Fassung
    </Link>
  );
}

export function PriceListPage() {
  const { state, retry } = useLoaded(loadPriceList, UNAVAILABLE, `${FAILED} ${RETRY_HINT}`);

  if (state.kind === 'loading') return <p className="op-quiet">Preisliste wird geladen …</p>;
  if (state.kind !== 'ok') return <Failure title={FAILED} onRetry={retry} />;
  if (state.versions.length === 0) {
    return (
      <>
        <div className="empty">
          <h2>Noch keine Preisliste.</h2>
          <p>Lege die erste Fassung an. Verträge werden später daraus abgeleitet.</p>
        </div>
        <NewVersionLink />
      </>
    );
  }
  const current = state.versions.find((version) => version.status === 'current') ?? null;
  return (
    <>
      <NewVersionLink />
      <DayPricesBlock today={state.today} initial={{ on: state.today, version: current }} />
      <VersionsTable versions={state.versions} />
    </>
  );
}

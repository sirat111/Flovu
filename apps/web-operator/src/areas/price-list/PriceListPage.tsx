import { Link } from '../../router';
import { useAfterSave } from '../../unsaved-input';
import { Failure, RETRY_HINT, StaleNote } from '../customers/Failure';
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
  const { state, stale, retry, refresh } = useLoaded(
    loadPriceList,
    UNAVAILABLE,
    `${FAILED} ${RETRY_HINT}`,
  );
  useAfterSave(refresh);

  if (state.kind === 'loading') return <p className="op-quiet">Preisliste wird geladen …</p>;
  if (state.kind !== 'ok') return <Failure title={FAILED} onRetry={retry} />;
  if (state.versions.length === 0) {
    return (
      <>
        <StaleNote stale={stale} onRetry={retry} />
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
      <StaleNote stale={stale} onRetry={retry} />
      <NewVersionLink />
      <DayPricesBlock
        today={state.today}
        initial={{ on: state.today, version: current }}
        list={state}
      />
      <VersionsTable versions={state.versions} />
    </>
  );
}

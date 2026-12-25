import { StoredPriceListVersionSchema } from '@fluvo/schemas/operator-price-list';
import { useId } from 'react';
import { Link } from '../../router';
import { useAfterSave } from '../../unsaved-input';
import { Failure, RETRY_HINT, StaleNote } from '../customers/Failure';
import { useLoaded } from '../customers/use-loaded';
import { loadPriceList, type PriceListResult } from './api';
import { NewVersionPage } from './NewVersionPage';
import { NEW_VERSION, PRICE_LIST_PATH } from './paths';
import { Terms } from './Terms';
import { FAILED, statusWord } from './words';

// Unterseiten der Preisliste: das Formular unter `/preisliste/neu`, sonst eine Fassung unter ihrer Kennung.

const UNAVAILABLE: PriceListResult = { kind: 'unavailable' };

function NotFound() {
  return (
    <div className="empty">
      <p>Diese Fassung gibt es nicht.</p>
    </div>
  );
}

function Version({ id }: { readonly id: string }) {
  const headingId = useId();
  const { state, stale, retry, refresh } = useLoaded(
    loadPriceList,
    UNAVAILABLE,
    `${FAILED} ${RETRY_HINT}`,
  );
  useAfterSave(refresh);

  if (state.kind === 'loading') return <p className="op-quiet">Fassung wird geladen …</p>;
  if (state.kind !== 'ok') return <Failure title={FAILED} onRetry={retry} />;
  const version = state.versions.find((candidate) => candidate.id === id);
  const staleNote = <StaleNote stale={stale} onRetry={retry} />;
  if (version === undefined) {
    return (
      <>
        {staleNote}
        <NotFound />
      </>
    );
  }
  const word = statusWord(version);
  return (
    <>
      {staleNote}
      <section className="op-block" aria-labelledby={headingId}>
        <h2 id={headingId}>{word.charAt(0).toUpperCase() + word.slice(1)}</h2>
        <Terms terms={version} />
      </section>
    </>
  );
}

// Alles, was keine Kennung ist, ist auch keine Fassung; dafür braucht es keine Anfrage.
function isVersionId(value: string): boolean {
  return StoredPriceListVersionSchema.shape.id.safeParse(value).success;
}

function subPage(rest: string) {
  if (rest === NEW_VERSION) return <NewVersionPage />;
  return isVersionId(rest) ? <Version key={rest} id={rest} /> : <NotFound />;
}

export function VersionPage({ rest }: { readonly rest: string }) {
  return (
    <>
      <p className="op-back">
        <Link to={PRICE_LIST_PATH}>Zur Preisliste</Link>
      </p>
      {subPage(rest)}
    </>
  );
}

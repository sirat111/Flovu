import type { ContractVersion, OperatorContractResponse } from '@fluvo/schemas/operator-contract';
import { useCallback } from 'react';
import { Link } from '../../../router';
import { useAfterSave } from '../../../unsaved-input';
import { formatDay } from '../../price-list/words';
import { Failure, RETRY_HINT, StaleNote } from '../Failure';
import { useLoaded } from '../use-loaded';
import { loadContract, type ContractResult } from './api';
import { ContractHistory } from './ContractHistory';
import { BookedModules, ContractFacts } from './ContractTerms';
import { newContractPath } from './paths';
import { cancelledSince, currentOf, livingAfter, nextUpcoming } from './rules';
import { FAILED, STATUS_WORDS } from './words';

// Block „Vertrag“ auf der Kundenseite: was heute gilt, was noch kommt, der Verlauf und der Weg zu einer neuen Fassung.
// Die Überschrift setzt die Kundenseite; der Block erscheint nur, wenn der Server den Vertrag anbietet.

const UNAVAILABLE: ContractResult = { kind: 'unavailable' };

function NewVersionLink({
  tenantId,
  first,
}: {
  readonly tenantId: string;
  readonly first: boolean;
}) {
  return (
    <Link className="btn btn--primary op-start" to={newContractPath(tenantId)}>
      {first ? 'Vertrag anlegen' : 'Neue Fassung'}
    </Link>
  );
}

function comingLine(next: ContractVersion | null) {
  return next === null ? null : (
    <p className="op-line">{`Ab ${formatDay(next.terms.valid_from)} gilt eine neue Fassung: ${STATUS_WORDS[next.terms.status]}.`}</p>
  );
}

function Summary({
  tenantId,
  contract,
}: {
  readonly tenantId: string;
  readonly contract: OperatorContractResponse;
}) {
  const { versions } = contract;
  if (versions.length === 0) {
    return (
      <>
        <p className="op-quiet">
          Noch kein Vertrag. Die erste Fassung wird aus der Preisliste vorausgefüllt.
        </p>
        <NewVersionLink tenantId={tenantId} first />
      </>
    );
  }
  const current = currentOf(versions);
  const next = nextUpcoming(versions);
  const tail = (
    <>
      <NewVersionLink tenantId={tenantId} first={false} />
      <ContractHistory tenantId={tenantId} versions={versions} />
    </>
  );

  if (current === null) {
    return (
      <>
        {next === null ? null : (
          <p className="op-line">{`Heute gilt noch keine Fassung. Die erste gilt ab ${formatDay(next.terms.valid_from)}.`}</p>
        )}
        {tail}
      </>
    );
  }
  const { terms } = current;
  const since = cancelledSince(versions);
  if (since !== null) {
    // Kommt nur noch Gekündigtes, gibt es keine neue Fassung anzukündigen.
    return (
      <>
        {comingLine(livingAfter(versions, terms.valid_from)[0] ?? null)}
        <p className="op-line">{`Gekündigt: Seit ${formatDay(since)} besteht kein Vertrag mehr.`}</p>
        {tail}
      </>
    );
  }
  return (
    <>
      <ContractFacts
        first={[
          ['Status', STATUS_WORDS[terms.status]],
          [
            'Vertragsbeginn',
            contract.contract_start === null ? 'noch offen' : formatDay(contract.contract_start),
          ],
          ['Gültig ab', formatDay(terms.valid_from)],
        ]}
        terms={terms}
      />
      {comingLine(next)}
      <BookedModules terms={terms} />
      {tail}
    </>
  );
}

export function ContractBlock({ tenantId }: { readonly tenantId: string }) {
  // Ein unbekannter Weg heißt hier: Der Vertrag ist gerade nicht zu haben, etwa weil der Schalter inzwischen aus ist.
  const load = useCallback(
    async (signal: AbortSignal): Promise<ContractResult> => {
      const result = await loadContract(tenantId, signal);
      return result.kind === 'not-found' ? UNAVAILABLE : result;
    },
    [tenantId],
  );
  const { state, stale, retry, refresh } = useLoaded(load, UNAVAILABLE, `${FAILED} ${RETRY_HINT}`);
  useAfterSave(refresh);

  if (state.kind === 'loading') return <p className="op-quiet">Vertrag wird geladen …</p>;
  if (state.kind !== 'ok') return <Failure title={FAILED} onRetry={retry} />;
  return (
    <>
      <StaleNote stale={stale} onRetry={retry} />
      <Summary tenantId={tenantId} contract={state.contract} />
    </>
  );
}

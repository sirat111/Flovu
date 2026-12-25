import type { OperatorContractResponse } from '@fluvo/schemas/operator-contract';
import type { OperatorCustomer } from '@fluvo/schemas/operator-customers';
import { useCallback, useId } from 'react';
import { Link } from '../../../router';
import { useAfterSave } from '../../../unsaved-input';
import { formatDay, formatMoment } from '../../price-list/words';
import { Failure, RETRY_HINT, StaleNote } from '../Failure';
import { useLoaded } from '../use-loaded';
import {
  loadContractPage,
  loadFormPage,
  type ContractPageResult,
  type FormPageResult,
} from './api';
import { ContractForm } from './ContractForm';
import { BookedModules, ContractFacts } from './ContractTerms';
import { customerPagePath } from './paths';
import { customerLabel, FAILED, NO_VERSION, STATE_TITLES, STATUS_WORDS } from './words';

// Seiten unter `/kunden/<Kennung>/vertrag`: eine einzelne Fassung unter ihrer Nummer und das Formular. Beide laden den
// Kunden (für seinen Namen) und, nur wenn der Server ihn anbietet, den Vertrag.

const UNAVAILABLE_PAGE: ContractPageResult = { kind: 'unavailable' };
const UNAVAILABLE_FORM: FormPageResult = { kind: 'unavailable' };
const FAILURE_TEXT = `${FAILED} ${RETRY_HINT}`;

function Empty({ text }: { readonly text: string }) {
  return (
    <div className="empty">
      <p>{text}</p>
    </div>
  );
}

export function NoVersion() {
  return <Empty text={NO_VERSION} />;
}

// Was statt der Seite steht, wenn nichts zu zeigen ist.
function Unshown({
  state,
  retry,
}: {
  readonly state: Exclude<ContractPageResult, { readonly kind: 'ok' }>;
  readonly retry: () => void;
}) {
  if (state.kind === 'customer-not-found') return <Empty text="Diesen Kunden gibt es nicht." />;
  if (state.kind === 'no-contract') return <NoVersion />;
  return <Failure title={FAILED} onRetry={retry} />;
}

function VersionView({
  customer,
  contract,
  versionNo,
}: {
  readonly customer: OperatorCustomer;
  readonly contract: OperatorContractResponse;
  readonly versionNo: number;
}) {
  const headingId = useId();
  const version = contract.versions.find((candidate) => candidate.version_no === versionNo);
  if (version === undefined) return <NoVersion />;
  const { terms } = version;
  return (
    <section className="op-block" aria-labelledby={headingId}>
      <h2 id={headingId}>
        {STATE_TITLES[version.state]} Fassung für <bdi>{customerLabel(customer)}</bdi>
      </h2>
      <ContractFacts
        first={[
          ['Status', STATUS_WORDS[terms.status]],
          ['Gültig ab', formatDay(terms.valid_from)],
          ['Angelegt', formatMoment(version.created_at)],
        ]}
        terms={terms}
      />
      <BookedModules terms={terms} />
    </section>
  );
}

function VersionPage({
  tenantId,
  versionNo,
}: {
  readonly tenantId: string;
  readonly versionNo: number;
}) {
  const load = useCallback((signal: AbortSignal) => loadContractPage(tenantId, signal), [tenantId]);
  const { state, stale, retry, refresh } = useLoaded(load, UNAVAILABLE_PAGE, FAILURE_TEXT);
  useAfterSave(refresh);
  if (state.kind === 'loading') return <p className="op-quiet">Fassung wird geladen …</p>;
  return (
    <>
      <StaleNote stale={stale} onRetry={retry} />
      {state.kind === 'ok' ? (
        <VersionView customer={state.customer} contract={state.contract} versionNo={versionNo} />
      ) : (
        <Unshown state={state} retry={retry} />
      )}
    </>
  );
}

function FormPage({ tenantId }: { readonly tenantId: string }) {
  const load = useCallback((signal: AbortSignal) => loadFormPage(tenantId, signal), [tenantId]);
  const { state, retry } = useLoaded(load, UNAVAILABLE_FORM, FAILURE_TEXT);
  if (state.kind === 'loading') return <p className="op-quiet">Formular wird geladen …</p>;
  if (state.kind !== 'ok') return <Unshown state={state} retry={retry} />;
  return (
    <ContractForm customer={state.customer} contract={state.contract} todayList={state.todayList} />
  );
}

// Eine Seite unter dem Vertrag; `unknown` braucht keine Anfrage.
export function ContractPage({
  tenantId,
  part,
}: {
  readonly tenantId: string;
  readonly part: 'new' | 'unknown' | number;
}) {
  return (
    <>
      <p className="op-back">
        <Link to={customerPagePath(tenantId)}>Zum Kunden</Link>
      </p>
      {part === 'new' ? <FormPage tenantId={tenantId} /> : null}
      {part === 'unknown' ? <NoVersion /> : null}
      {typeof part === 'number' ? <VersionPage tenantId={tenantId} versionNo={part} /> : null}
    </>
  );
}

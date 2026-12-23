import type { OperatorCustomer } from '@fluvo/schemas/operator-customers';
import { useCallback, useId } from 'react';
import { Link } from '../../router';
import { isTenantId, loadCustomer, type CustomerResult } from './api';
import { CUSTOMER_BLOCKS, type CustomerBlock } from './blocks';
import { CUSTOMERS_PATH } from './CustomersPage';
import { EnterRestaurant } from './EnterRestaurant';
import { Failure, RETRY_HINT } from './Failure';
import { useLoaded } from './use-loaded';
import { customerSince, ENTRY_INCOMPLETE, NAME_CLEARED } from './words';

// Seite eines Kunden unter `/kunden/<Kennung>`: Stammdaten aus dem Verzeichnis, der Weg in den Betrieb, wenn der Server
// ihn anbietet, darunter die Blöcke der Blockliste.
// Der Name steht nur hier auf der Seite, nie in Adresse, Fenstertitel, Ansage oder Fehlermeldung.

const UNAVAILABLE: CustomerResult = { kind: 'unavailable' };
const FAILED = 'Der Kunde ist gerade nicht verfügbar.';

function NotFound() {
  return (
    <div className="empty">
      <p>Diesen Kunden gibt es nicht.</p>
    </div>
  );
}

function nameOf(customer: OperatorCustomer): { readonly text: string; readonly quiet: boolean } {
  if (customer.entry === 'incomplete') return { text: ENTRY_INCOMPLETE, quiet: true };
  return customer.name === null
    ? { text: NAME_CLEARED, quiet: true }
    : { text: customer.name, quiet: false };
}

function Head({ customer }: { readonly customer: OperatorCustomer }) {
  const name = nameOf(customer);
  return (
    <div className="op-facts" role="group" aria-label="Stammdaten">
      <dl>
        <div className="op-facts__main">
          <dt>Name</dt>
          <dd className={name.quiet ? 'op-quiet' : undefined}>
            <bdi>{name.text}</bdi>
          </dd>
        </div>
        <div>
          <dt>Kunde seit</dt>
          <dd className={customer.entry === 'complete' ? undefined : 'op-quiet'}>
            {customerSince(customer)}
          </dd>
        </div>
        <div>
          <dt>Kennung</dt>
          <dd>{customer.tenant_id}</dd>
        </div>
      </dl>
    </div>
  );
}

function Block({ block, tenantId }: { readonly block: CustomerBlock; readonly tenantId: string }) {
  const headingId = useId();
  return (
    <section className="op-block" aria-labelledby={headingId}>
      <h2 id={headingId}>{block.title}</h2>
      <block.Block tenantId={tenantId} />
    </section>
  );
}

function Customer({
  tenantId,
  blocks,
}: {
  readonly tenantId: string;
  readonly blocks: readonly CustomerBlock[];
}) {
  const load = useCallback((signal: AbortSignal) => loadCustomer(tenantId, signal), [tenantId]);
  const { state, retry } = useLoaded(load, UNAVAILABLE, `${FAILED} ${RETRY_HINT}`);

  if (state.kind === 'loading') return <p className="op-quiet">Kunde wird geladen …</p>;
  if (state.kind === 'not-found') return <NotFound />;
  if (state.kind !== 'ok') return <Failure title={FAILED} onRetry={retry} />;
  return (
    <>
      <Head customer={state.customer} />
      {state.canEnter ? <EnterRestaurant tenantId={tenantId} /> : null}
      {blocks
        .filter((block) => block.offered?.(state) ?? true)
        .map((block) => (
          <Block key={block.id} block={block} tenantId={tenantId} />
        ))}
    </>
  );
}

export function CustomerPage({
  rest,
  blocks = CUSTOMER_BLOCKS,
}: {
  readonly rest: string;
  readonly blocks?: readonly CustomerBlock[];
}) {
  return (
    <>
      <p className="op-back">
        <Link to={CUSTOMERS_PATH}>Alle Kunden</Link>
      </p>
      {isTenantId(rest) ? <Customer key={rest} tenantId={rest} blocks={blocks} /> : <NotFound />}
    </>
  );
}

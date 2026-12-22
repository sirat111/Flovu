// Testhelfer des Vertrags je Kunde: erfundene Kunden und Fassungen, Antworten des Servers und die Hülle mit nur dem
// Bereich Kunden. Beträge, Satz und Namen sind erkennbar erfunden.
import {
  OperatorContractResponseSchema,
  type ContractTerms,
  type ContractVersion,
} from '@fluvo/schemas/operator-contract';
import { OperatorCustomerResponseSchema } from '@fluvo/schemas/operator-customers';
import {
  OperatorPriceListOnDateResponseSchema,
  type PriceListTerms,
} from '@fluvo/schemas/operator-price-list';
import { render } from '@testing-library/react';
import { LiveRegions, useAnnouncer } from '../src/announcer';
import { customersArea } from '../src/areas/customers/area';
import { Shell } from '../src/Shell';
import {
  rawReply,
  stubOperatorServer,
  type OperatorServerDouble,
  type RawReply,
  type Reply,
} from './operator-server-double';

export const TODAY = '2026-12-16';
export const ALPHA = '7e57e57e-0000-4000-8000-0000000000a1';
export const BETA = '7e57e57e-0000-4000-8000-0000000000b2';
export const NAME_ALPHA = 'Testrestaurant Alpha (erfunden)';
export const NAME_BETA = 'Testrestaurant Beta (erfunden)';

export const customerPath = (id: string): string => `/api/operator/customers/${id}`;
export const contractPath = (id: string): string => `/api/operator/customers/${id}/contract`;
export const EFFECTIVE_PATH = '/api/operator/price-list/effective';
export const effectivePath = (on: string): string => `${EFFECTIVE_PATH}?on=${on}`;

export function customerReply(
  id: string,
  name: string | null,
  offers: { readonly contract?: boolean } = { contract: true },
): RawReply {
  const body = OperatorCustomerResponseSchema.parse({
    customer: { entry: 'complete', tenant_id: id, name, created_at: '2026-11-03T09:00:00.000Z' },
    ...(offers.contract === true ? { has_contract: true } : {}),
  });
  return rawReply(200, JSON.stringify(body));
}

// Gebucht: Basis, Küchenmanager, zwei weitere Stationen, KI-Telefon kostenlos; nicht gebucht: Fahrermanager, Website,
// WhatsApp.
export const TERMS: ContractTerms = {
  valid_from: TODAY,
  status: 'active',
  commission_rate_bp: 123,
  setup_fee_cents: 9999,
  minimum_cents: 1234,
  modules: {
    base: { price_cents: 1111 },
    kitchen: { price_cents: 2000 },
    kitchen_station: { price_cents: 333, count: 2 },
    driver: null,
    website: null,
    phone_ai: { price_cents: 0 },
    whatsapp: null,
  },
};

export function version(
  versionNo: number,
  state: ContractVersion['state'],
  change: Partial<ContractTerms> = {},
  createdAt = '2026-12-16T09:12:00.000Z',
): ContractVersion {
  return { version_no: versionNo, created_at: createdAt, state, terms: { ...TERMS, ...change } };
}

export function contractReply(
  id: string,
  versions: readonly ContractVersion[],
  options: { readonly contractStart?: string | null; readonly today?: string } = {},
): RawReply {
  const latest = versions.reduce<number | null>(
    (highest, v) => Math.max(highest ?? 0, v.version_no),
    null,
  );
  const body = OperatorContractResponseSchema.parse({
    tenant_id: id,
    today: options.today ?? TODAY,
    contract_start:
      options.contractStart === undefined
        ? (versions.find((v) => v.terms.status === 'active')?.terms.valid_from ?? null)
        : options.contractStart,
    latest_version_no: latest,
    versions,
  });
  return rawReply(200, JSON.stringify(body));
}

// Preisliste, wie sie der Server für einen Tag nennt.
export const LIST: PriceListTerms = {
  valid_from: '2026-12-01',
  commission_rate_bp: 150,
  setup_fee_cents: 8888,
  module_prices_cents: {
    base: 1111,
    kitchen: 2222,
    kitchen_station: 333,
    driver: 4444,
    website: 5555,
    phone_ai: 0,
    whatsapp: 0,
  },
};

export function listOn(
  on: string,
  terms: PriceListTerms | null,
  id = '7e57e57e-0000-4000-8000-0000000000f1',
): RawReply {
  const body = OperatorPriceListOnDateResponseSchema.parse({
    on,
    version: terms === null ? null : { ...terms, id, created_at: '2026-11-30T09:00:00.000Z' },
  });
  return rawReply(200, JSON.stringify(body));
}

export function serverWith(
  gets: Readonly<Record<string, Reply>>,
  posts: Readonly<Record<string, Reply>> = {},
): OperatorServerDouble {
  const server = stubOperatorServer({ session: 200 });
  for (const [path, reply] of Object.entries(gets)) server.gets.set(path, reply);
  for (const [path, reply] of Object.entries(posts)) server.posts.set(path, reply);
  return server;
}

function App({ onSessionLost }: { readonly onSessionLost: () => void }) {
  const announcer = useAnnouncer();
  return (
    <>
      <Shell
        focusHeading={false}
        onSignedOut={() => undefined}
        onSessionLost={onSessionLost}
        say={announcer.say}
        shout={announcer.shout}
        areas={[customersArea]}
      />
      <LiveRegions announcer={announcer} />
    </>
  );
}

export function showCustomers(path: string, onSessionLost: () => void = () => undefined) {
  window.history.replaceState(null, '', path);
  return render(<App onSessionLost={onSessionLost} />);
}

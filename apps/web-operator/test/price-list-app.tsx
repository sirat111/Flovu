// Testhelfer der Preisliste: erfundene Fassungen, Antworten des Servers und die Hülle mit nur diesem Bereich. Beträge
// und Satz sind erkennbar erfunden.
import {
  OperatorPriceListOnDateResponseSchema,
  OperatorPriceListResponseSchema,
  type PriceListTerms,
  type PriceListVersion,
} from '@fluvo/schemas/operator-price-list';
import { render } from '@testing-library/react';
import { LiveRegions, useAnnouncer } from '../src/announcer';
import { priceListArea } from '../src/areas/price-list/area';
import { Shell } from '../src/Shell';
import {
  rawReply,
  stubOperatorServer,
  type OperatorServerDouble,
  type RawReply,
  type Reply,
} from './operator-server-double';

export const LIST_PATH = '/api/operator/price-list';
export const EFFECTIVE_PATH = '/api/operator/price-list/effective';
export const TODAY = '2026-12-16';

const TERMS: PriceListTerms = {
  valid_from: TODAY,
  commission_rate_bp: 123,
  setup_fee_cents: 9999,
  module_prices_cents: {
    base: 1111,
    kitchen: 2222,
    kitchen_station: 333,
    driver: 4444,
    website: 5555,
    phone_ai: 0,
    whatsapp: 5,
  },
};

function version(
  end: string,
  values: Pick<PriceListVersion, 'valid_from' | 'created_at' | 'status'>,
  base: number,
): PriceListVersion {
  return {
    ...TERMS,
    ...values,
    id: `7e57e57e-0000-4000-8000-0000000000${end}`,
    module_prices_cents: { ...TERMS.module_prices_cents, base },
  };
}

export const UPCOMING = version(
  'a1',
  { valid_from: '2027-02-01', created_at: '2026-12-16T09:20:00.000Z', status: 'upcoming' },
  2211,
);
export const CURRENT = version(
  'b2',
  { valid_from: TODAY, created_at: '2026-12-16T09:12:00.000Z', status: 'current' },
  1111,
);
export const REPLACED = version(
  'c3',
  { valid_from: TODAY, created_at: '2026-12-16T09:05:00.000Z', status: 'superseded' },
  3311,
);
// Kurz vor Mitternacht in UTC ist in Deutschland schon der nächste Tag.
export const PAST = version(
  'd4',
  { valid_from: '2026-12-01', created_at: '2026-11-30T23:30:00.000Z', status: 'past' },
  4411,
);
// Reihenfolge des Servers: spätestes Datum zuerst, bei gleichem Datum die zuletzt angelegte zuerst.
export const ALL: readonly PriceListVersion[] = [UPCOMING, CURRENT, REPLACED, PAST];

export function listReply(versions: readonly PriceListVersion[], today = TODAY): RawReply {
  const latest = [...versions].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const body = { today, latest_version_id: latest?.id ?? null, versions };
  return rawReply(200, JSON.stringify(OperatorPriceListResponseSchema.parse(body)));
}

export function effectiveReply(on: string, found: PriceListVersion | null): RawReply {
  if (found === null) return rawReply(200, JSON.stringify({ on, version: null }));
  const { status: _status, ...stored } = found;
  return rawReply(
    200,
    JSON.stringify(OperatorPriceListOnDateResponseSchema.parse({ on, version: stored })),
  );
}

export const effectivePath = (on: string): string => `${EFFECTIVE_PATH}?on=${on}`;
// Beträge stehen mit geschütztem Leerzeichen da, damit Zahl und Zeichen zusammenbleiben.
export const euro = (text: string): string => `${text} €`;
export const percent = (text: string): string => `${text} %`;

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
        shout={announcer.shout}
        areas={[priceListArea]}
      />
      <LiveRegions announcer={announcer} />
    </>
  );
}

export function showPriceList(path = '/preisliste', onSessionLost: () => void = () => undefined) {
  window.history.replaceState(null, '', path);
  return render(<App onSessionLost={onSessionLost} />);
}

import { afterEach, describe, expect, it } from 'vitest';
import {
  ALPHA,
  BETA,
  LIST,
  NAME_ALPHA,
  TERMS,
  contractPath,
  contractReply,
  customerPath,
  customerReply,
  effectivePath,
  listOn,
  version,
} from '../../test/contract-app';
import {
  SESSION_PATH,
  rawReply,
  stubOperatorServer,
  type RawReply,
} from '../../test/operator-server-double';
import { ALL, CURRENT, LIST_PATH, listReply } from '../../test/price-list-app';
import { checkSession } from '../session/api';
import { appendContract, loadContract } from './customers/contract/api';
import { loadCustomer, loadCustomers, requestEntry } from './customers/api';
import { createVersion, loadPriceList, loadVersionOn } from './price-list/api';

// Ein neuerer Server darf Felder schicken, die diese Fassung der Betreiber-App nicht kennt (ADR 0025, Nachtrag): Sie
// werden überlesen und kommen nicht im Ergebnis an. Alles andere an einer Antwort bleibt ein Fehler. Jede Stelle, die
// eine Antwort des Servers liest, steht hier einmal. Erfundene Testdaten.

const CUSTOMERS_PATH = '/api/operator/customers';
const DAY = '2026-12-16';
const TICKET = 'A'.repeat(43);
const ENTRY = { ticket: TICKET, redeem_url: 'https://tablet.example.test/einloesen' };
const CUSTOMERS = {
  customers: [
    {
      entry: 'complete',
      tenant_id: ALPHA,
      name: NAME_ALPHA,
      created_at: '2026-11-03T09:00:00.000Z',
    },
  ],
};

// Hängt an jedes Objekt der Antwort, auf jeder Tiefe, ein Feld, das diese Fassung nicht kennt.
function withUnknownFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withUnknownFields);
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value).map(([key, inner]) => [key, withUnknownFields(inner)]);
  return { ...Object.fromEntries(entries), added_later: { any: ['thing'] } };
}

function newer(reply: RawReply): RawReply {
  const body: unknown = JSON.parse(reply.body);
  return rawReply(reply.status, JSON.stringify(withUnknownFields(body)));
}

const json = (status: number, body: unknown): RawReply => rawReply(status, JSON.stringify(body));
const signal = (): AbortSignal => new AbortController().signal;
const listBody = { expected_version_id: null, terms: LIST };
const appendBody = { tenant_id: ALPHA, expected_version_no: null, terms: TERMS };

interface ReadSite {
  readonly name: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly reply: RawReply;
  readonly read: () => Promise<unknown>;
  // Was die Stelle sagt, wenn die Antwort nicht lesbar ist.
  readonly unreadable: unknown;
}

const SITES: readonly ReadSite[] = [
  {
    name: 'session state',
    method: 'GET',
    path: SESSION_PATH,
    reply: json(200, { signed_in: true }),
    read: () => checkSession(),
    unreadable: 'unknown',
  },
  {
    name: 'customer list',
    method: 'GET',
    path: CUSTOMERS_PATH,
    reply: json(200, CUSTOMERS),
    read: () => loadCustomers(signal()),
    unreadable: { kind: 'unavailable' },
  },
  {
    name: 'one customer',
    method: 'GET',
    path: customerPath(ALPHA),
    reply: customerReply(ALPHA, NAME_ALPHA),
    read: () => loadCustomer(ALPHA, signal()),
    unreadable: { kind: 'unavailable' },
  },
  {
    name: 'ticket into a restaurant',
    method: 'POST',
    path: `${customerPath(ALPHA)}/access`,
    reply: json(200, ENTRY),
    read: () => requestEntry(ALPHA, '246810', signal()),
    unreadable: { kind: 'unavailable' },
  },
  {
    name: 'contract',
    method: 'GET',
    path: contractPath(ALPHA),
    reply: contractReply(ALPHA, [version(2, 'current'), version(1, 'superseded')]),
    read: () => loadContract(ALPHA, signal()),
    unreadable: { kind: 'unavailable' },
  },
  {
    name: 'new contract version',
    method: 'POST',
    path: contractPath(ALPHA),
    reply: json(201, { tenant_id: ALPHA, version_no: 3 }),
    read: () => appendContract(appendBody),
    unreadable: { kind: 'unclear' },
  },
  {
    name: 'refused contract version',
    method: 'POST',
    path: contractPath(ALPHA),
    reply: json(409, { error: 'version_conflict' }),
    read: () => appendContract(appendBody),
    unreadable: { kind: 'unclear' },
  },
  {
    name: 'price list',
    method: 'GET',
    path: LIST_PATH,
    reply: listReply(ALL),
    read: () => loadPriceList(signal()),
    unreadable: { kind: 'unavailable' },
  },
  {
    name: 'price list of one day',
    method: 'GET',
    path: effectivePath(DAY),
    reply: listOn(DAY, LIST),
    read: () => loadVersionOn(DAY, signal()),
    unreadable: { kind: 'unavailable' },
  },
  {
    name: 'new price list version',
    method: 'POST',
    path: LIST_PATH,
    reply: json(201, { version: CURRENT }),
    read: () => createVersion(listBody),
    unreadable: { kind: 'unclear' },
  },
  {
    name: 'refused price list version',
    method: 'POST',
    path: LIST_PATH,
    reply: json(400, { error: 'valid_from_in_past' }),
    read: () => createVersion(listBody),
    unreadable: { kind: 'rejected' },
  },
  {
    name: 'price list version on an outdated state',
    method: 'POST',
    path: LIST_PATH,
    reply: json(409, { error: 'version_conflict' }),
    read: () => createVersion(listBody),
    unreadable: { kind: 'unclear' },
  },
];

async function readWith(site: ReadSite, reply: RawReply): Promise<unknown> {
  const server = stubOperatorServer();
  if (site.path === SESSION_PATH) server.session = reply;
  else (site.method === 'GET' ? server.gets : server.posts).set(site.path, reply);
  return site.read();
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe.each(SITES)('$name', (site) => {
  it('reads the same from a server that sends fields this version does not know', async () => {
    const plain = await readWith(site, site.reply);
    expect(plain).not.toEqual(site.unreadable);
    expect(await readWith(site, newer(site.reply))).toEqual(plain);
  });

  it('still refuses a reply in another shape, also next to unknown fields', async () => {
    const other = json(site.reply.status, { added_later: 1, versions: 'x', error: 7 });
    expect(await readWith(site, other)).toEqual(site.unreadable);
  });
});

describe('what a reply means stays decided by its known fields', () => {
  it('a reply about another customer is still not shown', async () => {
    const server = stubOperatorServer();
    server.gets.set(customerPath(ALPHA), newer(customerReply(BETA, NAME_ALPHA)));
    server.gets.set(contractPath(ALPHA), newer(contractReply(BETA, [version(1, 'current')])));
    server.posts.set(contractPath(ALPHA), newer(json(201, { tenant_id: BETA, version_no: 3 })));
    expect(await loadCustomer(ALPHA, signal())).toEqual({ kind: 'unavailable' });
    expect(await loadContract(ALPHA, signal())).toEqual({ kind: 'unavailable' });
    expect(await appendContract(appendBody)).toEqual({ kind: 'unclear' });
  });

  it('an unknown reason stays no known refusal', async () => {
    const server = stubOperatorServer();
    server.posts.set(contractPath(ALPHA), json(409, { error: 'something_new', added_later: 1 }));
    server.posts.set(LIST_PATH, json(400, { error: 'something_new', added_later: 1 }));
    expect(await appendContract(appendBody)).toEqual({ kind: 'unclear' });
    expect(await createVersion(listBody)).toEqual({ kind: 'rejected' });
  });

  it('a session that is not confirmed stays unknown', async () => {
    const server = stubOperatorServer();
    server.session = json(200, { signed_in: false, added_later: 1 });
    expect(await checkSession()).toBe('unknown');
  });

  it('a ticket in another form is still refused', async () => {
    const server = stubOperatorServer();
    server.posts.set(
      `${customerPath(ALPHA)}/access`,
      json(200, { ...ENTRY, ticket: 'kurz', added_later: 1 }),
    );
    expect(await requestEntry(ALPHA, '246810', signal())).toEqual({ kind: 'unavailable' });
  });
});

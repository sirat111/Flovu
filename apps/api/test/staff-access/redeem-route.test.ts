import { randomBytes } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorReport } from '@fluvo/schemas';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import { COOKIE_NAME, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import type { StaffAccessAuditWrite } from '../../src/staff-access/access-audit.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_ABSOLUTE_MS,
  STAFF_ACCESS_TICKET_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import type { IpThrottleConfig } from '../../src/throttle.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Einlöse-Weg `POST /api/staff-access/redeem` und das Einhängen der Zugriffs-Sitzung (ADR 0075 Punkt 1 und 2,
// Nachtrag 2026-12-14 Punkt 1, 4 und 5), ohne Datenbank: Die Kontoprüfung je Anfrage ist am Betreiber-Teil ersetzt
// (`operator.checkSession`, Muster `session-guard.ts`), Tickets legt der Test direkt im Speicher an, den er `buildApp`
// hereinreicht; den Weg des Betreiber-Bereichs zum Ticket zeigen die Tests unter `test/operator/`.
//
// Ob die Zugriffs-Sitzung im Sitzungs-Hook ankommt, zeigt eine schreibende Restaurant-Route ohne Datenbank: Ohne
// Sitzung antwortet sie 401, mit Zugriffs-Sitzung 403, weil sie für den Betreiber gesperrt ist (Standard „abgewiesen“
// im Hook, vor jedem Datenbankzugriff).
//
// Vorgeschlagene Formen, die diese Tests festlegen:
// - `BuildAppOptions.operator.customerAccess` schaltet den Zugriff an (nur mit Betreiber-Bereich, deshalb dort); darin
//   `store` (geteilter `StaffAccessStore`, sonst baut die App einen) und `redeemIpThrottle`.
// - `BuildAppOptions.operator.checkSession` ersetzt die Kontoprüfung der Betreiber-Sitzung und der Zugriffs-Sitzung
//   (gleiche Form wie `checkOperatorSession`: Konto und Stand der Zugangsdaten).
// - Das Ticket trägt den Stand der Zugangsdaten (`credentialsMark`) der Betreiber-Sitzung, aus der es entsteht; nur
//   so beendet ein neu gesetzter Zugang den Zugriff je Anfrage.
// - Fehlschlag beim Einlösen: einheitlich `401 {"error":"unauthorized"}` ohne Set-Cookie; fremde oder fehlende
//   Herkunft `403 {"error":"forbidden_origin"}` wie die übrige Herkunftsprüfung; Drossel `429`.
//
// SameSite: Das Zugriffs-Cookie ist `Strict`. Gesetzt wird es in der Antwort auf eine Navigation der obersten Ebene
// (das Formular, das der Browser selbst abschickt); solche Antworten dürfen auch ein `Strict`-Cookie setzen, selbst wenn
// die Navigation von einer anderen Site kommt (RFC 6265bis, Speichermodell). Die Folge-Navigation nach dem 303 holt nur
// die App-Hülle unter `/`, die kein Cookie braucht. Lokal (`operator.localhost` gegen `127.0.0.1`, zwei Sites) trägt
// diese eine Navigation das Cookie deshalb nicht mit, ohne dass etwas fehlt; jede Anfrage der geladenen App an
// `/api/...` ist danach same-site zum obersten Dokument und trägt es. In Produktion sind beide Namen ohnehin dieselbe
// Site. `Lax` brächte also nichts, würde aber das Cookie an fremd ausgelöste Navigationen hängen.
//
// Erfundene Namen unter `.test`, Adressen aus den Dokumentationsbereichen.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const OPERATOR_ORIGIN = `https://${OPERATOR_HOST}`;
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const START = new Date('2026-12-14T09:00:00.000Z');
const SOURCE = '198.51.100.21';
const OTHER_SOURCE = '198.51.100.22';
const REDEEM = '/api/staff-access/redeem';
const FORM = 'application/x-www-form-urlencoded';

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
// Stand der Zugangsdaten, wie die Betreiber-Sitzung ihn bei der Anmeldung bekommt (Text der Datenbank).
const MARK = '2026-12-14 08:00:00.123456+00';

const FAILED = { error: 'unauthorized' };
const FORBIDDEN_ORIGIN = { error: 'forbidden_origin' };
// Merker ohne Geheimnis: Die Restaurant-App liest daran, dass sie im Zugriff des Betreibers läuft.
const MARK_COOKIE = '__Host-flovu_staff_access_mark';
// Woran der Server eine Navigation des Browsers erkennt (Fetch Metadata), im Gegensatz zu einem Abruf aus einer Seite.
const NAVIGATION = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } as const;
const REFUSED_PAGE = '/zugriff/abgewiesen';
const TOO_MANY_PAGE = '/zugriff/zu-viele-versuche';
const FAILURE_PAGE = '/zugriff/stoerung';

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly logLines: string[];
  readonly reports: ErrorReport[];
  // Was die ersetzte Kontoprüfung zu sehen bekam, und was sie antwortet.
  readonly checks: (readonly [string, string])[];
  readonly account: { usable: boolean };
}

interface HarnessOptions {
  readonly customerAccess?: boolean;
  readonly redeemIpThrottle?: IpThrottleConfig;
  readonly operator?: Partial<NonNullable<BuildAppOptions['operator']>>;
  readonly withoutOperatorArea?: boolean;
  // Ersetzt das Schreiben ins Betreiber-Protokoll; ohne Angabe gelingt es immer.
  readonly audit?: StaffAccessAuditWrite;
}

let open: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of open) await app.close();
  open = [];
});

function harness(options: HarnessOptions = {}): Harness {
  const clock = movableClock(START);
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const logLines: string[] = [];
  const reports: ErrorReport[] = [];
  const checks: (readonly [string, string])[] = [];
  const account = { usable: true };
  const customerAccess = options.customerAccess ?? true;
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'trace', stream: { write: (line: string) => void logLines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    ...(options.withoutOperatorArea === true
      ? {}
      : {
          operator: {
            host: OPERATOR_HOST,
            port: 443,
            totpKey: TOTP_KEY,
            checkSession: async (accountId: string, credentialsMark: string) => {
              checks.push([accountId, credentialsMark]);
              return account.usable;
            },
            ...(customerAccess
              ? {
                  customerAccess: {
                    restaurantOrigin: `https://${RESTAURANT_HOST}`,
                    store,
                    // Ohne Datenbank: Das Schreiben ins Betreiber-Protokoll ist am Rand ersetzt.
                    audit: options.audit ?? (async () => undefined),
                    ...(options.redeemIpThrottle === undefined
                      ? {}
                      : { redeemIpThrottle: options.redeemIpThrottle }),
                  },
                }
              : {}),
            ...options.operator,
          },
        }),
  });
  open.push(app);
  return { app, clock, store, logLines, reports, checks, account };
}

function issue(h: Harness, tenantId: string = RESTAURANT_A): string {
  return h.store.issueTicket(
    { accountId: ACCOUNT, tenantId, credentialsMark: MARK },
    h.clock.deps.now(),
  );
}

interface RedeemRequest {
  readonly payload?: string;
  readonly contentType?: string | null;
  readonly origin?: string | null;
  readonly host?: string;
  readonly secFetchSite?: string | null;
  readonly cookie?: string;
  readonly remoteAddress?: string;
  readonly url?: string;
  readonly headers?: Record<string, string>;
}

function redeem(h: Harness, request: RedeemRequest = {}): Promise<LightMyRequestResponse> {
  const contentType = request.contentType === undefined ? FORM : request.contentType;
  const origin = request.origin === undefined ? OPERATOR_ORIGIN : request.origin;
  const secFetchSite = request.secFetchSite === undefined ? 'same-site' : request.secFetchSite;
  return h.app.inject({
    method: 'POST',
    url: request.url ?? REDEEM,
    remoteAddress: request.remoteAddress ?? SOURCE,
    headers: {
      host: request.host ?? RESTAURANT_HOST,
      ...(origin === null ? {} : { origin }),
      ...(secFetchSite === null ? {} : { 'sec-fetch-site': secFetchSite }),
      ...(contentType === null ? {} : { 'content-type': contentType }),
      ...(request.cookie === undefined ? {} : { cookie: request.cookie }),
      ...request.headers,
    },
    ...(request.payload === undefined ? {} : { payload: request.payload }),
  });
}

const formOf = (ticket: string): string => `ticket=${encodeURIComponent(ticket)}`;

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

function cookieNamed(res: LightMyRequestResponse, name: string): string | undefined {
  return setCookies(res).find((cookie) => cookie.startsWith(`${name}=`));
}

// Der Wert des neuen Zugriffs-Cookies; fehlt er, scheitert der Test hier.
function accessValueOf(res: LightMyRequestResponse): string {
  const cookie = cookieNamed(res, STAFF_ACCESS_COOKIE_NAME);
  if (cookie === undefined) throw new Error('no access cookie set');
  return decodeURIComponent(
    (cookie.split(';', 1)[0] ?? '').slice(STAFF_ACCESS_COOKIE_NAME.length + 1),
  );
}

// Eine schreibende Restaurant-Route ohne Datenbankzugriff vor der Sitzung, die für den Betreiber gesperrt bleibt
// (Person anlegen, ADR 0075 Punkt 3): 401 ohne gültige Sitzung, 403 für die Zugriffs-Sitzung.
function writeAsRestaurant(h: Harness, cookie?: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/users',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      'content-type': 'application/json',
      ...(cookie === undefined ? {} : { cookie }),
    },
    payload: '{}',
  });
}

const accessCookie = (value: string): string => `${STAFF_ACCESS_COOKIE_NAME}=${value}`;

// Ein Ticket ist noch unverbraucht, wenn es sich danach regulär einlösen lässt.
async function expectStillRedeemable(h: Harness, ticket: string): Promise<void> {
  const res = await redeem(h, { payload: formOf(ticket), remoteAddress: OTHER_SOURCE });
  expect(res.statusCode).toBe(303);
}

describe('redeem switched off', () => {
  // Ohne Schalter gibt es den Weg nicht: dieselbe Antwort wie ein Pfad, den es nie gab, unter denselben Kopfzeilen.
  it.each([
    ['without the customer access option', { customerAccess: false }],
    ['without the operator area', { withoutOperatorArea: true }],
  ])('answers like an unknown route %s', async (_label, options: HarnessOptions) => {
    const h = harness(options);
    const ticket = issue(h);
    for (const origin of [OPERATOR_ORIGIN, null]) {
      const res = await redeem(h, { payload: formOf(ticket), origin, secFetchSite: null });
      const unknown = await redeem(h, {
        url: '/api/staff-access/not-a-route',
        payload: formOf(ticket),
        origin,
        secFetchSite: null,
      });
      expect({ status: res.statusCode, body: res.body }).toEqual({
        status: unknown.statusCode,
        body: unknown.body,
      });
      expect(cookieNamed(res, STAFF_ACCESS_COOKIE_NAME)).toBeUndefined();
    }
    const plain = await redeem(h, { payload: formOf(ticket), origin: null, secFetchSite: null });
    expect(plain.statusCode).toBe(404);
    expect(plain.json()).toEqual({ error: 'not_found' });
  });

  it('ignores the access cookie in the session hook', async () => {
    const on = harness();
    const off = harness({ customerAccess: false });
    const value = redeemTicket(on.store, issue(on), START)?.session;
    if (value === undefined) throw new Error('test setup: ticket not redeemed');
    // Mit Schalter erkennt der Hook die Sitzung (403, Route für den Betreiber gesperrt); ohne Schalter ist sie keine
    // (401).
    expect((await writeAsRestaurant(on, accessCookie(value))).statusCode).toBe(403);
    const ignored = await writeAsRestaurant(off, accessCookie(value));
    expect(ignored.statusCode).toBe(401);
    expect(ignored.json()).toEqual(FAILED);
  });
});

describe('redeem a ticket', () => {
  it('answers 303 to / and sets the access cookie with the attributes of a __Host- session cookie', async () => {
    const h = harness();
    const ticket = issue(h);
    const res = await redeem(h, { payload: formOf(ticket) });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/');
    const cookie = cookieNamed(res, STAFF_ACCESS_COOKIE_NAME) ?? '';
    const attributes = cookie
      .split(';')
      .slice(1)
      .map((part) => part.trim().toLowerCase());
    expect(attributes).toEqual(
      expect.arrayContaining(['httponly', 'secure', 'samesite=strict', 'path=/']),
    );
    expect(attributes.some((part) => part.startsWith('domain'))).toBe(false);
    expect(attributes.some((part) => part.startsWith('max-age'))).toBe(false);
    expect(attributes.some((part) => part.startsWith('expires'))).toBe(false);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('opens an access session for the restaurant and account of the ticket in the shared store', async () => {
    const h = harness();
    const res = await redeem(h, { payload: formOf(issue(h)) });
    const value = accessValueOf(res);
    expect(h.store.resolve(value, h.clock.deps.now())).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
      startedAt: START,
    });
    // Der Sitzungs-Hook kennt dieselbe Sitzung: Schreiben wird abgewiesen statt nicht angemeldet.
    expect((await writeAsRestaurant(h)).statusCode).toBe(401);
    const write = await writeAsRestaurant(h, accessCookie(value));
    expect(write.statusCode).toBe(403);
    expect(write.json()).toEqual({ error: 'forbidden' });
  });

  it('puts ticket and session value nowhere but into the Set-Cookie of the access cookie', async () => {
    const h = harness();
    const ticket = issue(h);
    const res = await redeem(h, { payload: formOf(ticket) });
    const value = accessValueOf(res);
    const otherHeaders = Object.entries(res.headers).filter(([name]) => name !== 'set-cookie');
    const visible = JSON.stringify(otherHeaders) + res.body;
    for (const secret of [ticket, value]) expect(visible).not.toContain(secret);
    expect(String(res.headers.location)).not.toContain(ticket);
    expect(cookieNamed(res, STAFF_ACCESS_COOKIE_NAME)).not.toContain(ticket);
  });

  // Die Regel „beide Cookies → 401“ sperrte den Betreiber sonst aus, wenn sein Browser schon eine Personen-Sitzung
  // dieses Restaurant-Namens trägt. Gelöscht wird nur das Cookie im Browser; die Sitzung selbst bleibt (Datenbank-Test).
  it('clears a person session cookie sent along, with the attributes of that cookie', async () => {
    const h = harness();
    const res = await redeem(h, {
      payload: formOf(issue(h)),
      cookie: `${COOKIE_NAME}=erfundene-personen-sitzung`,
    });
    expect(res.statusCode).toBe(303);
    const cleared = cookieNamed(res, COOKIE_NAME) ?? '';
    expect(cleared.startsWith(`${COOKIE_NAME}=;`)).toBe(true);
    expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=thu, 01 jan 1970/);
    expect(cleared).toContain('Path=/');
    expect(cleared).toContain('Secure');
    expect(cleared.toLowerCase()).not.toContain('domain=');
    expect(cookieNamed(res, STAFF_ACCESS_COOKIE_NAME)).toBeDefined();
  });

  // Das Formular kommt vom Betreiber-Namen; ist das eine andere Site, schickt der Browser das `Strict`-Cookie der Person
  // nicht mit, obwohl es im Browser liegt. Danach trüge jede Anfrage der App beide Cookies und bekäme 401.
  it('clears the person session cookie even when the browser did not send it along', async () => {
    const h = harness();
    const res = await redeem(h, { payload: formOf(issue(h)), secFetchSite: 'cross-site' });
    expect(res.statusCode).toBe(303);
    const cleared = cookieNamed(res, COOKIE_NAME) ?? '';
    expect(cleared.startsWith(`${COOKIE_NAME}=;`)).toBe(true);
    expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=thu, 01 jan 1970/);
    expect(cleared).toContain('Path=/');
    expect(cleared).toContain('Secure');
    expect(cleared.toLowerCase()).not.toContain('domain=');
    expect(cookieNamed(res, STAFF_ACCESS_COOKIE_NAME)).toBeDefined();
  });

  it('accepts the local setup, where the operator page is another site and the browser says cross-site', async () => {
    const local = harness({
      operator: { host: 'operator.localhost', port: 3000 },
    });
    const ticket = issue(local);
    const res = await redeem(local, {
      payload: formOf(ticket),
      host: '127.0.0.1:3000',
      origin: 'http://operator.localhost:3000',
      secFetchSite: 'cross-site',
    });
    expect(res.statusCode).toBe(303);
    expect(cookieNamed(res, STAFF_ACCESS_COOKIE_NAME)).toBeDefined();
  });
});

// Jeder Fehlschlag sieht gleich aus: kein Hinweis, ob es das Ticket gab, ob es abgelaufen oder schon eingelöst war oder
// die Form nicht stimmte. Kein Cookie wird gesetzt oder gelöscht.
describe('a failed redeem', () => {
  async function expectUniformFailure(
    h: Harness,
    res: LightMyRequestResponse,
    existing: string,
  ): Promise<void> {
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(FAILED);
    expect(setCookies(res)).toEqual([]);
    // Das mitgeschickte Zugriffs-Cookie gilt weiter.
    expect(h.store.resolve(existing, h.clock.deps.now())).not.toBeNull();
  }

  function existingAccess(h: Harness): string {
    const other = h.store.issueTicket(
      {
        accountId: '7e57e57e-0000-4000-8000-0000000000a9',
        tenantId: RESTAURANT_A,
        credentialsMark: MARK,
      },
      h.clock.deps.now(),
    );
    const session = redeemTicket(h.store, other, h.clock.deps.now())?.session;
    if (session === undefined) throw new Error('test setup: ticket not redeemed');
    return session;
  }

  it('answers an unknown ticket uniformly', async () => {
    const h = harness();
    const existing = existingAccess(h);
    const res = await redeem(h, {
      payload: formOf(randomBytes(32).toString('base64url')),
      cookie: accessCookie(existing),
    });
    await expectUniformFailure(h, res, existing);
  });

  it('answers an expired ticket uniformly', async () => {
    const h = harness();
    const existing = existingAccess(h);
    const ticket = issue(h);
    h.clock.advance(STAFF_ACCESS_TICKET_MS);
    const res = await redeem(h, { payload: formOf(ticket), cookie: accessCookie(existing) });
    await expectUniformFailure(h, res, existing);
  });

  it('answers a ticket redeemed before uniformly, and the first session stays', async () => {
    const h = harness();
    const ticket = issue(h);
    const first = await redeem(h, { payload: formOf(ticket) });
    const value = accessValueOf(first);
    const again = await redeem(h, { payload: formOf(ticket), cookie: accessCookie(value) });
    await expectUniformFailure(h, again, value);
  });

  it.each([
    ['an empty form', ''],
    ['another field name', 'tickets=abc'],
  ])('answers %s uniformly', async (_label, payload) => {
    const h = harness();
    const existing = existingAccess(h);
    const res = await redeem(h, { payload, cookie: accessCookie(existing) });
    await expectUniformFailure(h, res, existing);
  });

  it('answers a request without body and content type uniformly', async () => {
    const h = harness();
    const existing = existingAccess(h);
    const res = await redeem(h, { contentType: null, cookie: accessCookie(existing) });
    await expectUniformFailure(h, res, existing);
  });

  // Die Form wird vor dem Einlösen geprüft: Das Ticket bleibt dabei unverbraucht.
  it.each([
    ['a second field', (t: string) => `${formOf(t)}&next=%2F`],
    ['the field twice', (t: string) => `${formOf(t)}&${formOf(t)}`],
  ])('answers a form with %s uniformly, without spending the ticket', async (_label, build) => {
    const h = harness();
    const existing = existingAccess(h);
    const ticket = issue(h);
    const res = await redeem(h, { payload: build(ticket), cookie: accessCookie(existing) });
    await expectUniformFailure(h, res, existing);
    await expectStillRedeemable(h, ticket);
  });

  // Nur ein Formular, das der Browser selbst abschickt, navigiert; JSON und alles andere kommt nie von dort.
  it.each([
    ['JSON', 'application/json', (t: string) => JSON.stringify({ ticket: t })],
    ['plain text', 'text/plain', (t: string) => formOf(t)],
    ['multipart', 'multipart/form-data; boundary=x', (t: string) => formOf(t)],
  ])('answers %s uniformly, without spending the ticket', async (_label, contentType, build) => {
    const h = harness();
    const existing = existingAccess(h);
    const ticket = issue(h);
    const res = await redeem(h, {
      contentType,
      payload: build(ticket),
      cookie: accessCookie(existing),
    });
    await expectUniformFailure(h, res, existing);
    await expectStillRedeemable(h, ticket);
  });

  // Das Ticket zählt nur im Formular-Körper, nie aus Adresse, Kopfzeile oder Cookie.
  it.each([
    ['the query', (t: string): RedeemRequest => ({ url: `${REDEEM}?ticket=${t}`, payload: '' })],
    [
      'a header',
      (t: string): RedeemRequest => ({ payload: '', headers: { ticket: t, 'x-ticket': t } }),
    ],
    ['a cookie', (t: string): RedeemRequest => ({ payload: '', cookie: `ticket=${t}` })],
  ])('never takes the ticket from %s', async (_label, build) => {
    const h = harness();
    const ticket = issue(h);
    const res = await redeem(h, build(ticket));
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(FAILED);
    expect(setCookies(res)).toEqual([]);
    await expectStillRedeemable(h, ticket);
  });
});

// Der Einlöse-Weg ist bewusst eine Anfrage von einem anderen Namen. Er nimmt nur genau die Herkunft des
// Betreiber-Bereichs an (gebildet wie `expectedOrigin` des Betreiber-Teils) und weist jede andere ab, bevor er das
// Ticket ansieht.
describe('origin of a redeem', () => {
  it.each([
    ['missing', null],
    ['the restaurant itself', `https://${RESTAURANT_HOST}`],
    ['a foreign site', 'https://fremd-erfunden.example'],
    ['the operator name over http', `http://${OPERATOR_HOST}`],
    ['the operator name on another port', `${OPERATOR_ORIGIN}:8443`],
    ['a name under the operator name', `https://x.${OPERATOR_HOST}`],
    ['null', 'null'],
  ])('refuses an origin that is %s before looking at the ticket', async (_label, origin) => {
    const h = harness();
    const ticket = issue(h);
    const res = await redeem(h, { payload: formOf(ticket), origin });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(FORBIDDEN_ORIGIN);
    expect(setCookies(res)).toEqual([]);
    await expectStillRedeemable(h, ticket);
  });

  // Die nachsichtige Prüfung aller übrigen Wege bleibt: Die Herkunft des Betreiber-Bereichs öffnet dort nichts.
  it('keeps refusing the operator origin on every other restaurant write route', async () => {
    const h = harness();
    for (const url of ['/api/auth/logout', '/api/orders', '/api/staff-access/not-a-route']) {
      const res = await h.app.inject({
        method: 'POST',
        url,
        remoteAddress: SOURCE,
        headers: {
          host: RESTAURANT_HOST,
          origin: OPERATOR_ORIGIN,
          'sec-fetch-site': 'same-site',
          'content-type': FORM,
        },
        payload: 'ticket=x',
      });
      expect({ url, status: res.statusCode, body: res.json<unknown>() }).toEqual({
        url,
        status: 403,
        body: FORBIDDEN_ORIGIN,
      });
    }
  });
});

describe('where the redeem route lives', () => {
  it('is not there under the operator host name, and the ticket stays unspent', async () => {
    const h = harness();
    const ticket = issue(h);
    const res = await redeem(h, { payload: formOf(ticket), host: OPERATOR_HOST });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
    await expectStillRedeemable(h, ticket);
  });

  // Eine Schreibweise mit `..` fehlt hier bewusst: Der Test-Client löst sie wie ein Browser vor dem Absenden auf, am
  // Server käme wortgleich der echte Pfad an.
  it.each(['/api/operator/staff-access/redeem', '/api/operator%2Fstaff-access/redeem'])(
    'does not answer at %s under the restaurant host name',
    async (url) => {
      const h = harness();
      const ticket = issue(h);
      const res = await redeem(h, { payload: formOf(ticket), url });
      expect(res.statusCode).not.toBe(303);
      expect(setCookies(res)).toEqual([]);
      await expectStillRedeemable(h, ticket);
    },
  );
});

describe('throttle of the redeem route', () => {
  it('answers 429 per source address before redeeming, and the ticket stays unspent', async () => {
    const h = harness({ redeemIpThrottle: { limit: 2, windowMs: 60_000, maxKeys: 100 } });
    const ticket = issue(h);
    for (let i = 0; i < 2; i += 1) {
      const miss = await redeem(h, { payload: formOf(randomBytes(32).toString('base64url')) });
      expect(miss.statusCode).toBe(401);
    }
    const blocked = await redeem(h, { payload: formOf(ticket) });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: 'too_many_requests' });
    expect(setCookies(blocked)).toEqual([]);
    // Eine andere Adresse hat ihr eigenes Budget; das Ticket gilt noch.
    await expectStillRedeemable(h, ticket);
  });
});

// Weder Ticket noch Sitzungswert steht in einer Logzeile, auch nicht auf der feinsten Stufe und auch nicht bei
// Fehlschlägen, in denen der Wert an falscher Stelle mitkam.
describe('logs of the redeem route', () => {
  it('never contain a ticket or a session value', async () => {
    const h = harness();
    const ticket = issue(h);
    const ok = await redeem(h, { payload: formOf(ticket) });
    const value = accessValueOf(ok);
    const misplaced = issue(h);
    const unknown = randomBytes(32).toString('base64url');
    await redeem(h, { payload: formOf(unknown) });
    await redeem(h, { payload: formOf(ticket) });
    await redeem(h, {
      contentType: 'application/json',
      payload: JSON.stringify({ ticket: misplaced }),
    });
    await redeem(h, { url: `${REDEEM}?ticket=${misplaced}`, payload: '' });
    await redeem(h, { payload: formOf(misplaced), origin: 'https://fremd-erfunden.example' });
    await writeAsRestaurant(h, accessCookie(value));
    expect(h.logLines.length).toBeGreaterThan(0);
    const text = h.logLines.join('\n');
    for (const secret of [ticket, value, misplaced, unknown]) expect(text).not.toContain(secret);
  });
});

// Kontoprüfung je Anfrage (ADR 0075 Punkt 2): Der Sitzungs-Hook prüft neben dem Speicher das Betreiber-Konto mit dem
// Stand der Zugangsdaten des Tickets. Gilt es nicht mehr (abgeschaltet, gesperrt, Zugang neu gesetzt), endet der Zugriff
// sofort und bleibt beendet, auch wenn die Prüfung danach wieder gelten würde.
describe('account check of the access session', () => {
  it('checks the account and its credentials mark of the ticket on every request', async () => {
    const h = harness();
    const value = accessValueOf(await redeem(h, { payload: formOf(issue(h)) }));
    h.checks.length = 0;
    expect((await writeAsRestaurant(h, accessCookie(value))).statusCode).toBe(403);
    expect((await writeAsRestaurant(h, accessCookie(value))).statusCode).toBe(403);
    expect(h.checks).toEqual([
      [ACCOUNT, MARK],
      [ACCOUNT, MARK],
    ]);
  });

  it('ends the access session for good when the account no longer holds', async () => {
    const h = harness();
    const value = accessValueOf(await redeem(h, { payload: formOf(issue(h)) }));
    h.account.usable = false;
    const refused = await writeAsRestaurant(h, accessCookie(value));
    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toEqual(FAILED);
    // Beendet, nicht nur abgewiesen: Auch mit wieder gültigem Konto öffnet der Wert nichts mehr.
    h.account.usable = true;
    expect(h.store.resolve(value, h.clock.deps.now())).toBeNull();
    expect((await writeAsRestaurant(h, accessCookie(value))).statusCode).toBe(401);
  });

  it('does not check the account for a request without access cookie', async () => {
    const h = harness();
    h.checks.length = 0;
    await writeAsRestaurant(h);
    expect(h.checks).toEqual([]);
  });
});

// Abweisungen am Einlöse-Weg fallen im Protokoll auf (falsch eingestellter Name oder Port, oder ein Versuch von fremder
// Seite), höchstens einmal je Minute und ohne Herkunft, Rechnername, Adresse oder Ticket. Die Antwort bleibt dieselbe.
describe('warnings of the redeem route', () => {
  const WARNING_WINDOW_MS = 60_000;
  const FOREIGN_ORIGIN = 'https://fremd-erfunden.example';
  const linesOf = (h: Harness, event: string): string[] =>
    h.logLines.filter((line) => line.includes(`"${event}"`));
  // Über der Größengrenze des Formulars: Das Rahmenwerk weist den Körper ab, bevor der Weg ihn sieht.
  const oversized = (ticket: string): string => `${formOf(ticket)}&pad=${'x'.repeat(300)}`;

  it('writes one warning per window for a foreign origin, without origin, host name, address or ticket', async () => {
    const h = harness();
    const ticket = issue(h);
    for (let i = 0; i < 2; i += 1) {
      const res = await redeem(h, { payload: formOf(ticket), origin: FOREIGN_ORIGIN });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(FORBIDDEN_ORIGIN);
    }
    const lines = linesOf(h, 'staff_access.forbidden_origin');
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(JSON.parse(line)).toMatchObject({ level: 40, event: 'staff_access.forbidden_origin' });
    for (const forbidden of [FOREIGN_ORIGIN, 'fremd-erfunden', RESTAURANT_HOST, SOURCE, ticket]) {
      expect(line, `Logzeile enthaelt ${forbidden}`).not.toContain(forbidden);
    }
    // Eine fehlende Herkunft weist erst der Weg selbst ab; sie teilt das Fenster mit der fremden.
    await redeem(h, { payload: formOf(ticket), origin: null });
    expect(linesOf(h, 'staff_access.forbidden_origin')).toHaveLength(1);
    h.clock.advance(WARNING_WINDOW_MS);
    await redeem(h, { payload: formOf(ticket), origin: null });
    expect(linesOf(h, 'staff_access.forbidden_origin')).toHaveLength(2);
  });

  it('writes one warning per window with the status code for a request the framework refuses', async () => {
    const h = harness();
    const ticket = issue(h);
    for (let i = 0; i < 2; i += 1) {
      const res = await redeem(h, { payload: oversized(ticket) });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(FAILED);
    }
    const lines = linesOf(h, 'staff_access.redeem_rejected');
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(JSON.parse(line)).toMatchObject({
      level: 40,
      event: 'staff_access.redeem_rejected',
      status: 413,
    });
    for (const forbidden of [OPERATOR_ORIGIN, RESTAURANT_HOST, SOURCE, ticket]) {
      expect(line, `Logzeile enthaelt ${forbidden}`).not.toContain(forbidden);
    }
    h.clock.advance(WARNING_WINDOW_MS);
    await redeem(h, { payload: oversized(ticket) });
    expect(linesOf(h, 'staff_access.redeem_rejected')).toHaveLength(2);
  });

  it('writes neither warning for a redeemed ticket or an unknown one', async () => {
    const h = harness();
    expect((await redeem(h, { payload: formOf(issue(h)) })).statusCode).toBe(303);
    const miss = await redeem(h, { payload: formOf(randomBytes(32).toString('base64url')) });
    expect(miss.statusCode).toBe(401);
    expect(linesOf(h, 'staff_access.forbidden_origin')).toEqual([]);
    expect(linesOf(h, 'staff_access.redeem_rejected')).toEqual([]);
  });
});

describe('hostile forms at the redeem route', () => {
  it('answers a form over the size limit uniformly, without spending the ticket', async () => {
    const h = harness();
    const ticket = issue(h);
    const res = await redeem(h, { payload: `${formOf(ticket)}&pad=${'x'.repeat(300)}` });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(FAILED);
    expect(setCookies(res)).toEqual([]);
    await expectStillRedeemable(h, ticket);
  });

  it.each([
    ['__proto__', (t: string) => `__proto__=${t}`],
    ['constructor', (t: string) => `constructor=${t}`],
    ['__proto__[ticket]', (t: string) => `__proto__%5Bticket%5D=${t}`],
    [
      'constructor[prototype][ticket]',
      (t: string) => `constructor%5Bprototype%5D%5Bticket%5D=${t}`,
    ],
  ])(
    'answers a field %s uniformly, without spending the ticket or touching any object',
    async (_label, build) => {
      const h = harness();
      const ticket = issue(h);
      const prototypeKeys = Object.getOwnPropertyNames(Object.prototype).sort();
      const res = await redeem(h, { payload: build(ticket) });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(FAILED);
      expect(setCookies(res)).toEqual([]);
      expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(prototypeKeys);
      expect(Reflect.get({}, 'ticket')).toBeUndefined();
      await expectStillRedeemable(h, ticket);
    },
  );
});

describe('an access session under stress', () => {
  // Eine Störung der Kontoprüfung (Datenbank nicht erreichbar) ist kein Urteil über das Konto: Die Anfrage scheitert,
  // die Sitzung bleibt.
  it('answers 500 when the account check throws, and the session holds again afterwards', async () => {
    const outage = { on: false };
    const h = harness({
      operator: {
        checkSession: async () => {
          if (outage.on) throw new Error('erfundene Stoerung der Datenbank');
          return true;
        },
      },
    });
    const value = accessValueOf(await redeem(h, { payload: formOf(issue(h)) }));
    outage.on = true;
    const broken = await writeAsRestaurant(h, accessCookie(value));
    expect(broken.statusCode).toBe(500);
    expect(broken.json()).toEqual({ error: 'internal_error' });
    expect(setCookies(broken)).toEqual([]);
    outage.on = false;
    expect(h.store.resolve(value, h.clock.deps.now())).not.toBeNull();
    expect((await writeAsRestaurant(h, accessCookie(value))).statusCode).toBe(403);
  });

  it('does not let refused writes carry the session past the absolute limit', async () => {
    const h = harness();
    const value = accessValueOf(await redeem(h, { payload: formOf(issue(h)) }));
    const step = 10 * 60 * 1000;
    // Jede Anfrage liegt innerhalb des Leerlaufs; nur der absolute Deckel kann die Sitzung beenden.
    for (let elapsed = step; elapsed < STAFF_ACCESS_ABSOLUTE_MS; elapsed += step) {
      h.clock.advance(step);
      expect((await writeAsRestaurant(h, accessCookie(value))).statusCode).toBe(403);
    }
    h.clock.advance(step);
    const late = await writeAsRestaurant(h, accessCookie(value));
    expect(late.statusCode).toBe(401);
    expect(late.json()).toEqual(FAILED);
  });
});

// Merker neben dem Zugriffs-Cookie: Die Restaurant-App liest ihn per `document.cookie` und legt im Zugriff nichts auf
// dem Rechner ab. Er trägt kein Geheimnis, nur `1`; ohne ihn kann die Seite das HttpOnly-Cookie nicht sehen.
describe('the access mark set on redeem', () => {
  function attributesOf(cookie: string): string[] {
    return cookie
      .split(';')
      .slice(1)
      .map((part) => part.trim().toLowerCase())
      .sort();
  }

  it('is set next to the access cookie, readable by the page, as a session cookie of exactly these attributes', async () => {
    const h = harness();
    const res = await redeem(h, { payload: formOf(issue(h)) });
    expect(res.statusCode).toBe(303);
    const mark = cookieNamed(res, MARK_COOKIE);
    expect(mark).toBeDefined();
    expect((mark ?? '').split(';', 1)[0]).toBe(`${MARK_COOKIE}=1`);
    expect(attributesOf(mark ?? '')).toEqual(['path=/', 'samesite=strict', 'secure']);
    expect(cookieNamed(res, STAFF_ACCESS_COOKIE_NAME)).toBeDefined();
  });

  it('carries neither the ticket nor the session value', async () => {
    const h = harness();
    const ticket = issue(h);
    const res = await redeem(h, { payload: formOf(ticket) });
    const value = accessValueOf(res);
    const mark = cookieNamed(res, MARK_COOKIE) ?? '';
    for (const secret of [ticket, value]) expect(mark).not.toContain(secret);
  });

  it('is not set when the redeem fails', async () => {
    const h = harness();
    const res = await redeem(h, { payload: formOf(randomBytes(32).toString('base64url')) });
    expect(res.statusCode).toBe(401);
    expect(cookieNamed(res, MARK_COOKIE)).toBeUndefined();
  });
});

// Scheitert das Einlösen, hat der Browser das Formular selbst abgeschickt und zeigte die nackte Antwort des Servers. Bei
// einer Navigation leitet der Weg deshalb auf eine Seite der Restaurant-App, die sagt, was los ist. Alle Abweisungen
// des Tickets enden auf derselben Seite mit byteweise derselben Antwort, damit nichts verrät, woran es lag.
describe('a failed redeem as a browser navigation', () => {
  function navigate(h: Harness, request: RedeemRequest = {}): Promise<LightMyRequestResponse> {
    return redeem(h, { ...request, headers: { ...NAVIGATION, ...request.headers } });
  }

  // Die ganze Antwort ohne das Datum, das je Sekunde wechselt.
  function wholeAnswer(res: LightMyRequestResponse): string {
    const headers = Object.entries(res.headers)
      .filter(([name]) => name !== 'date')
      .sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify({ status: res.statusCode, headers, body: res.body });
  }

  it('answers an unknown, expired, used or misshapen ticket with the same 303 to the refused page', async () => {
    const h = harness();
    const used = issue(h);
    expect((await redeem(h, { payload: formOf(used) })).statusCode).toBe(303);
    const expired = issue(h);
    h.clock.advance(STAFF_ACCESS_TICKET_MS);
    const answers = [
      await navigate(h, { payload: formOf(randomBytes(32).toString('base64url')) }),
      await navigate(h, { payload: formOf(expired) }),
      await navigate(h, { payload: formOf(used) }),
      await navigate(h, { payload: '' }),
      await navigate(h, { payload: 'tickets=abc' }),
      await navigate(h, { payload: `${formOf(issue(h))}&next=%2F` }),
      await navigate(h, {
        contentType: 'application/json',
        payload: JSON.stringify({ ticket: issue(h) }),
      }),
      await navigate(h, { contentType: null }),
    ];
    for (const res of answers) {
      expect(res.statusCode).toBe(303);
      expect(res.headers.location).toBe(REFUSED_PAGE);
      expect(res.body).toBe('');
      expect(setCookies(res)).toEqual([]);
    }
    const first = wholeAnswer(answers[0] ?? (await navigate(h)));
    for (const res of answers) expect(wholeAnswer(res)).toBe(first);
  });

  it('answers a body the framework refuses with the refused page', async () => {
    const h = harness();
    const ticket = issue(h);
    const res = await navigate(h, { payload: `${formOf(ticket)}&pad=${'x'.repeat(300)}` });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(REFUSED_PAGE);
    expect(setCookies(res)).toEqual([]);
    await expectStillRedeemable(h, ticket);
  });

  // Die allgemeine Herkunftsprüfung weist eine fremde Herkunft ab, bevor der Weg sie sieht; der Weg selbst eine fehlende
  // oder die eigene. Die Prüfung bleibt dieselbe, nur die Antwort an den Browser ist eine Seite.
  it.each([
    ['a foreign site', 'https://fremd-erfunden.example'],
    ['missing', null],
    ['the restaurant itself', `https://${RESTAURANT_HOST}`],
    ['null', 'null'],
  ])(
    'answers an origin that is %s with the refused page, without spending the ticket',
    async (_label, origin) => {
      const h = harness();
      const ticket = issue(h);
      const res = await navigate(h, { payload: formOf(ticket), origin });
      expect(res.statusCode).toBe(303);
      expect(res.headers.location).toBe(REFUSED_PAGE);
      expect(setCookies(res)).toEqual([]);
      await expectStillRedeemable(h, ticket);
    },
  );

  it('still warns once per window about a foreign origin', async () => {
    const h = harness();
    for (let i = 0; i < 2; i += 1) {
      await navigate(h, {
        payload: formOf(issue(h)),
        origin: 'https://fremd-erfunden.example',
      });
    }
    const lines = h.logLines.filter((line) => line.includes('"staff_access.forbidden_origin"'));
    expect(lines).toHaveLength(1);
  });

  it('answers the throttle with the page for too many attempts', async () => {
    const h = harness({ redeemIpThrottle: { limit: 1, windowMs: 60_000, maxKeys: 100 } });
    expect(
      (await navigate(h, { payload: formOf(randomBytes(32).toString('base64url')) })).statusCode,
    ).toBe(303);
    const ticket = issue(h);
    const res = await navigate(h, { payload: formOf(ticket) });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(TOO_MANY_PAGE);
    expect(setCookies(res)).toEqual([]);
    await expectStillRedeemable(h, ticket);
  });

  it('answers a start that cannot be written with the failure page, logs and reports it like the plain request', async () => {
    const failing: StaffAccessAuditWrite = async (entry) => {
      if (entry.event === 'started') throw new Error('erfundene Stoerung des Protokolls');
    };
    const plain = harness({ audit: failing });
    const plainTicket = issue(plain);
    const plainRes = await redeem(plain, { payload: formOf(plainTicket) });
    expect(plainRes.statusCode).toBe(500);
    expect(plainRes.json()).toEqual({ error: 'internal_error' });

    const h = harness({ audit: failing });
    const ticket = issue(h);
    const res = await navigate(h, { payload: formOf(ticket) });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(FAILURE_PAGE);
    expect(setCookies(res)).toEqual([]);
    expect(h.store.storedKeys()).toEqual([]);

    const failed = h.logLines.filter((line) => line.includes('"staff_access.redeem_failed"'));
    expect(failed).toHaveLength(1);
    expect(JSON.parse(failed[0] ?? '{}')).toMatchObject({ level: 50 });
    const strip = ({ report_id: _id, at: _at, ...rest }: ErrorReport) => rest;
    expect(h.reports.map(strip)).toEqual(plain.reports.map(strip));
    expect(h.reports).toHaveLength(1);
    const visible = JSON.stringify(res.headers) + res.body + h.logLines.join('\n');
    for (const secret of [ticket, SOURCE, 'erfundene Stoerung']) {
      expect(visible + JSON.stringify(h.reports)).not.toContain(secret);
    }
  });

  // Nur beide Kopfzeilen zusammen sind eine Navigation des obersten Fensters; ein Rahmen oder ein Abruf bekommt die
  // Antwort wie bisher.
  it.each([
    ['a navigation into a frame', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }],
    ['a fetch for a document', { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'document' }],
    ['only the mode', { 'sec-fetch-mode': 'navigate' }],
    ['only the destination', { 'sec-fetch-dest': 'document' }],
  ])('keeps the plain answer for %s', async (_label, headers: Record<string, string>) => {
    const h = harness();
    const res = await redeem(h, {
      payload: formOf(randomBytes(32).toString('base64url')),
      headers,
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(FAILED);
    const foreign = await redeem(h, {
      payload: formOf(issue(h)),
      origin: 'https://fremd-erfunden.example',
      headers,
    });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json()).toEqual(FORBIDDEN_ORIGIN);
  });

  it('leaves the success of a navigation as it is', async () => {
    const h = harness();
    const res = await navigate(h, { payload: formOf(issue(h)) });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/');
    expect(cookieNamed(res, STAFF_ACCESS_COOKIE_NAME)).toBeDefined();
  });

  it('puts no ticket into the page address, the answer or the log', async () => {
    const h = harness();
    const unknown = randomBytes(32).toString('base64url');
    const misplaced = issue(h);
    const answers = [
      await navigate(h, { payload: formOf(unknown) }),
      await navigate(h, { url: `${REDEEM}?ticket=${misplaced}`, payload: '' }),
      await navigate(h, { payload: formOf(misplaced), origin: 'https://fremd-erfunden.example' }),
    ];
    const visible =
      answers.map((res) => JSON.stringify(res.headers) + res.body).join('\n') +
      h.logLines.join('\n');
    for (const secret of [unknown, misplaced]) expect(visible).not.toContain(secret);
  });
});

// Ein abgewiesenes Ticket war bisher still. Jetzt fällt es im Protokoll auf, höchstens einmal je Minute, ohne Ticket,
// Adresse und Herkunft, gleich ob als Navigation oder nicht.
describe('the warning about a refused ticket', () => {
  const WARNING_WINDOW_MS = 60_000;
  const linesOf = (h: Harness): string[] =>
    h.logLines.filter((line) => line.includes('"staff_access.redeem_refused"'));

  it('is written once per window, without ticket, address or origin', async () => {
    const h = harness();
    const tickets = [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')];
    await redeem(h, { payload: formOf(tickets[0] ?? '') });
    await redeem(h, { payload: formOf(tickets[1] ?? ''), headers: { ...NAVIGATION } });
    await redeem(h, { payload: '' });
    const lines = linesOf(h);
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(JSON.parse(line)).toMatchObject({ level: 40, event: 'staff_access.redeem_refused' });
    for (const forbidden of [...tickets, SOURCE, OPERATOR_ORIGIN, RESTAURANT_HOST]) {
      expect(line, `Logzeile enthaelt ${forbidden}`).not.toContain(forbidden);
    }
    h.clock.advance(WARNING_WINDOW_MS);
    await redeem(h, { payload: formOf(randomBytes(32).toString('base64url')) });
    expect(linesOf(h)).toHaveLength(2);
  });

  it('is not written for a redeemed ticket', async () => {
    const h = harness();
    expect((await redeem(h, { payload: formOf(issue(h)) })).statusCode).toBe(303);
    expect(linesOf(h)).toEqual([]);
  });
});

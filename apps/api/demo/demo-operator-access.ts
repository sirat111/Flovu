import { randomBytes, randomUUID } from 'node:crypto';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { withTenant } from '@fluvo/db';
import { assertOperatorDatabaseEnv, sql, withOperator } from '@fluvo/db/operator';
import { freshToken, seedDevice, seedSession, seedUser, sha256Hex } from '@fluvo/db/testing';
import {
  CreateOrderReceiptSchema,
  ErrorCodeResponseSchema,
  OperatorSessionInfoSchema,
  OrderHistoryResponseSchema,
  OwnerLogResponseSchema,
  OwnerOrderViewSchema,
  type HistoryActorKind,
  type OwnerLogEntry,
} from '@fluvo/schemas';
import type { LightMyRequestResponse } from 'fastify';
import { z } from 'zod';
import { operatorAccountPorts } from '../ops/operator-account-ports.js';
import { buildApp } from '../src/app.js';
import { OPERATOR_COOKIE_NAME } from '../src/operator/session-guard.js';
import { COOKIE_NAME, STAFF_ACCESS_COOKIE_NAME } from '../src/plugins/auth.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';
import { checkDemoDatabase, DEMO_DATABASE_MESSAGES } from './demo-database-guard.js';
import {
  clockAt,
  seedDayRestaurant,
  type DemoRestaurant,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';

// Vorfuehrung des Betreiber-Zugriffs auf den Betrieb eines Restaurants (ADR 0075, Nachtrag 2026-12-16): Der Betreiber
// geht ueber den Einloese-Weg in Restaurant A, legt eine Bestellung an und steht dabei als „Betreiber“ im Verlauf und
// als `operator:<Konto-ID>` im Ereignis-Protokoll. Personen und PIN bleiben ihm verschlossen, ein Gesamtpreis von Hand
// ebenso. Der Zugriff endet mit dem Abmelden des Betreiber-Kontos; die Inhaberin von A sieht Beginn und Ende im eigenen
// Protokoll, Restaurant B sieht nichts davon.
//
// Die App laeuft im Prozess (`inject`) mit eingeschaltetem Zugriff und den Schreibern, die auch der Server benutzt:
// Beginn und Ende stehen wirklich im Betreiber-Protokoll und im Ereignis-Protokoll des Restaurants. Das Ticket legt
// der Abschnitt direkt im Speicher der App an, weil es den Weg dafuer im Betreiber-Bereich noch nicht gibt; eingeloest
// wird es ueber den Weg der App. Restaurants, Personen, Gast und Konto sind erfunden. Die Ausgabe nennt Kennungen nur
// gekuerzt und nie Ticket, Sitzungswert, Gast oder Kontonamen.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const OPERATOR_ORIGIN = `https://${OPERATOR_HOST}`;
const SOURCE = '198.51.100.23';
const TOTP_STEP_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEZONE = 'Europe/Berlin';

const NAME_A = 'Pizzeria Zugriff A (erfunden)';
const NAME_B = 'Pizzeria Zugriff B (erfunden)';
const GUEST_NAME = 'Gast Zugriff (erfunden)';
const GUEST_PHONE = '+49 30 23125 223';
const NEW_PERSON_NAME = 'Aushilfe Zugriff (erfunden)';
const INVENTED_PIN = '2468';
const MANUAL_TOTAL_CENTS = 500;

const ACTOR_KIND_LABEL: Readonly<Record<HistoryActorKind, string>> = {
  voice: 'Telefon-KI',
  staff: 'Person des Restaurants',
  device: 'Gerät',
  system: 'System',
  operator: 'Betreiber',
};

const ACCESS_LABEL: Readonly<Record<string, string>> = {
  'operator.entered': 'Zugriff auf den Betrieb begonnen',
  'operator.left': 'Zugriff auf den Betrieb beendet',
};

const CountsSchema = z.object({
  orders: z.number().int(),
  events: z.number().int(),
  people: z.number().int(),
  pins: z.number().int(),
});
type Counts = z.infer<typeof CountsSchema>;

const ActorRowSchema = z.object({ actor: z.string() });
const MarkRowSchema = z.object({ mark: z.string() });
const AuditRowSchema = z.object({
  action: z.string(),
  via: z.string(),
  customer: z.string().nullable(),
});

interface Account {
  readonly accountId: string;
  readonly login: string;
  readonly password: string;
  readonly secret: Buffer;
}

interface Restaurant extends DemoRestaurant {
  readonly ownerCookie: string;
}

const shortId = (id: string): string => `${id.slice(0, 8)}…`;

// Eine Zeile mit erwartetem und tatsaechlichem Ergebnis; bei Abweichung steht das Erwartete dahinter.
function expectValue(ui: DemoUi, label: string, expected: string, actual: string): void {
  ui.check(
    actual === expected,
    actual === expected ? `${label}: ${actual}` : `${label}: ${actual} (erwartet: ${expected})`,
  );
}

function describeCounts(counts: Counts): string {
  return `Bestellungen ${counts.orders}, Ereignisse ${counts.events}, Personen ${counts.people}, davon mit PIN ${counts.pins}`;
}

function timeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString('de-DE', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

// Der Wert eines gesetzten Cookies als Kopfzeile fuer die naechste Anfrage; ein geloeschtes Cookie zaehlt nicht.
function cookieSetBy(res: LightMyRequestResponse, name: string): string | undefined {
  const header = res.headers['set-cookie'];
  const all = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  const pair = all.find((cookie) => cookie.startsWith(`${name}=`))?.split(';', 1)[0];
  return pair === undefined || pair.length <= name.length + 1 ? undefined : pair;
}

// Ein Konto ueber denselben Kern-Befehl wie `operator-account create`. Name, Passwort und Schluessel sind erfunden
// und gelten nur in diesem Lauf.
async function createDemoAccount(totpKey: Buffer): Promise<Account | undefined> {
  const account = {
    login: `op.zugriff.${randomBytes(3).toString('hex')}`,
    password: `erfundenes Zugriff Passwort ${randomBytes(4).toString('hex')}`,
    secret: randomBytes(20),
  };
  const result = await operatorAccountPorts(totpKey).create({
    ...account,
    code: totpCodeAt(account.secret, totpStepAt(new Date())),
  });
  return result.ok ? { ...account, accountId: result.accountId } : undefined;
}

// Der Stand der Zugangsdaten, wie die Anmeldung ihn der Betreiber-Sitzung mitgibt; an ihm prueft die App je Anfrage,
// ob das Konto noch gilt.
async function credentialsMarkOf(accountId: string): Promise<string> {
  const result = await withOperator((tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select credentials_changed_at::text as mark from operator_accounts where id = ${accountId}`,
    ),
  );
  return MarkRowSchema.parse(result.rows[0]).mark;
}

async function auditOf(accountId: string): Promise<z.infer<typeof AuditRowSchema>[]> {
  const result = await withOperator((tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select action, via, customer_tenant_id::text as customer from operator_audit_log
           where account_id = ${accountId} order by seq`,
    ),
  );
  return z.array(AuditRowSchema).parse(result.rows);
}

// Gelesen auf dem Restaurant-Weg (Laufzeitrolle unter dem Tenant, RLS greift): was das Restaurant selbst sieht.
async function countsOf(tenantId: string): Promise<Counts> {
  const result = await withTenant(tenantId, (tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select (select count(*)::int from orders) as orders,
                 (select count(*)::int from order_events) as events,
                 (select count(*)::int from users) as people,
                 (select count(*)::int from users where pin_hash is not null) as pins`,
    ),
  );
  return CountsSchema.parse(result.rows[0]);
}

async function actorsOfCreation(tenantId: string, orderId: string): Promise<string[]> {
  const result = await withTenant(tenantId, (tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select actor from order_events where order_id = ${orderId} and type = 'order.created'`,
    ),
  );
  return z
    .array(ActorRowSchema)
    .parse(result.rows)
    .map((row) => row.actor);
}

async function seedOwnerCookie(migrator: Migrator, tenantId: string, now: Date): Promise<string> {
  const userId = await seedUser(migrator, tenantId, {
    role: 'owner',
    pinHash: null,
    displayName: 'Inhaberin Zugriff (erfunden)',
  });
  const deviceId = await seedDevice(migrator, tenantId, {
    kind: 'owner_phone',
    tokenHash: sha256Hex(freshToken()),
  });
  const sessionToken = freshToken();
  await seedSession(migrator, tenantId, {
    userId,
    deviceId,
    tokenHash: sha256Hex(sessionToken),
    createdAt: now,
    expiresAt: new Date(now.getTime() + DAY_MS),
  });
  return `${COOKIE_NAME}=${sessionToken}`;
}

async function seedRestaurant(migrator: Migrator, name: string, now: Date): Promise<Restaurant> {
  const restaurant = await seedDayRestaurant(migrator, name);
  return { ...restaurant, ownerCookie: await seedOwnerCookie(migrator, restaurant.id, now) };
}

function orderBody(r: DemoRestaurant, extra: Record<string, unknown> = {}) {
  return {
    order_type: 'takeaway',
    idempotency_key: `demo-operator-access-${randomUUID()}`,
    items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 1 }],
    contact_name: GUEST_NAME,
    contact_phone: GUEST_PHONE,
    ...extra,
  };
}

function describeLogEntry(entry: OwnerLogEntry): string {
  const what = ACCESS_LABEL[entry.change.type] ?? entry.change.type;
  return `${timeOfDay(entry.at)} · ${what} · ${ACTOR_KIND_LABEL[entry.actor.kind]}`;
}

export async function demoOperatorAccess(migrator: Migrator, ui: DemoUi): Promise<void> {
  try {
    assertOperatorDatabaseEnv(process.env);
  } catch (error) {
    // Die Pruefung nennt nur Feldnamen, nie Werte; ihre Meldung darf auf den Bildschirm.
    const reason = error instanceof Error ? error.message : 'Datenbank-Umgebung ungueltig.';
    ui.print(
      `\nBetreiber-Zugriff übersprungen: ${reason} (pnpm demo:betreiber:throwaway setzt die Umgebung).`,
    );
    return;
  }
  // Der Abschnitt legt Restaurants und ein Betreiber-Konto an: nie gegen eine Datenbank ausserhalb dieses Rechners.
  const guard = checkDemoDatabase(process.env);
  if (!guard.ok) {
    ui.print(`\n${DEMO_DATABASE_MESSAGES[guard.reason]}`);
    ui.check(false, 'Betreiber-Zugriff nur gegen eine Datenbank auf diesem Rechner');
    return;
  }

  ui.heading(
    73,
    'Betreiber-Zugriff: der Betreiber geht in Restaurant A',
    'Er meldet sich an und tauscht ein Einmal-Ticket gegen eine eigene Sitzung im Betrieb von A, ohne Person und Gerät des Restaurants.',
  );
  const totpKey = randomBytes(32);
  const account = await createDemoAccount(totpKey);
  ui.check(account !== undefined, 'Erfundenes Betreiber-Konto angelegt');
  if (account === undefined) return;
  // Der Code, mit dem das Konto entstand, ist verbraucht: Die App-Uhr steht zwei Abschnitte spaeter.
  const now = new Date(Date.now() + 2 * TOTP_STEP_MS);
  const deps = clockAt(now);
  const a = await seedRestaurant(migrator, NAME_A, now);
  const b = await seedRestaurant(migrator, NAME_B, now);
  const staffUserId = await seedUser(migrator, a.id, {
    role: 'annahme',
    pinHash: null,
    displayName: 'Annahme Zugriff (erfunden)',
  });

  const store = createStaffAccessStore({ randomBytes: deps.randomBytes });
  const app = buildApp({
    deps,
    operator: { host: OPERATOR_HOST, port: 443, totpKey, customerAccess: { store } },
  });
  const get = (url: string, cookie: string) =>
    app.inject({
      method: 'GET',
      url,
      remoteAddress: SOURCE,
      headers: { host: RESTAURANT_HOST, cookie },
    });
  const post = (url: string, cookie: string, payload: Record<string, unknown>) =>
    app.inject({
      method: 'POST',
      url,
      remoteAddress: SOURCE,
      headers: { host: RESTAURANT_HOST, cookie },
      payload,
    });
  const postAsOperator = (url: string, payload: Record<string, unknown>, cookie?: string) =>
    app.inject({
      method: 'POST',
      url,
      remoteAddress: SOURCE,
      headers: {
        host: OPERATOR_HOST,
        origin: OPERATOR_ORIGIN,
        'content-type': 'application/json',
        ...(cookie === undefined ? {} : { cookie }),
      },
      payload: JSON.stringify(payload),
    });

  try {
    const ownOrderOfB = await post('/api/orders', b.ownerCookie, orderBody(b));
    ui.check(
      ownOrderOfB.statusCode === 201,
      'Zwei erfundene Restaurants A und B, je mit Inhaberin; B hat schon eine eigene Bestellung',
    );
    const startOfB = await countsOf(b.id);

    const signedIn = await ui.expectStatus('Betreiber meldet sich an', 204, () =>
      postAsOperator('/api/operator/session', {
        login: account.login,
        password: account.password,
        code: totpCodeAt(account.secret, totpStepAt(now)),
      }),
    );
    const operatorCookie = cookieSetBy(signedIn, OPERATOR_COOKIE_NAME);
    ui.check(operatorCookie !== undefined, 'Betreiber-Sitzung im Cookie des Betreiber-Bereichs');
    if (operatorCookie === undefined) return;

    const ticket = store.issueTicket(
      {
        accountId: account.accountId,
        tenantId: a.id,
        credentialsMark: await credentialsMarkOf(account.accountId),
      },
      now,
    );
    ui.print(
      '   Einmal-Ticket für A direkt im Speicher der App angelegt: Den Knopf dafür im Betreiber-Bereich gibt es auf diesem Stand noch nicht.',
    );
    const redeemed = await ui.expectStatus(
      'Ticket einlösen (POST /api/staff-access/redeem)',
      303,
      () =>
        app.inject({
          method: 'POST',
          url: '/api/staff-access/redeem',
          remoteAddress: SOURCE,
          headers: {
            host: RESTAURANT_HOST,
            origin: OPERATOR_ORIGIN,
            'sec-fetch-site': 'same-site',
            'content-type': 'application/x-www-form-urlencoded',
          },
          payload: `ticket=${encodeURIComponent(ticket)}`,
        }),
    );
    const accessCookie = cookieSetBy(redeemed, STAFF_ACCESS_COOKIE_NAME);
    ui.check(
      accessCookie !== undefined && cookieSetBy(redeemed, COOKIE_NAME) === undefined,
      `Eigenes Cookie ${STAFF_ACCESS_COOKIE_NAME} gesetzt, kein Personen-Cookie des Restaurants`,
    );
    if (accessCookie === undefined) return;
    const sessionRes = await ui.expectStatus('GET /api/session mit dem Zugriff', 200, () =>
      get('/api/session', accessCookie),
    );
    const session = OperatorSessionInfoSchema.parse(sessionRes.json());
    expectValue(
      ui,
      'Die App sieht',
      `Betreiber in „${NAME_A}“, Rechte wie Inhaber`,
      `${session.access === 'operator' ? 'Betreiber' : session.access} in „${session.restaurant.name}“, Rechte wie ${session.role === 'owner' ? 'Inhaber' : session.role}`,
    );
    ui.check(
      session.tenant_id === a.id && !sessionRes.body.includes(account.accountId),
      'Sitzung gehört zu Restaurant A; die Antwort nennt kein Konto und keine Person',
    );

    ui.heading(
      74,
      'Der Betreiber legt in A eine Bestellung an',
      'Die Bestellung entsteht wie am Tresen; im Verlauf steht „Betreiber“, in der Datenbank sein Konto als Akteur.',
    );
    const created = await ui.expectStatus('POST /api/orders als Betreiber', 201, () =>
      post('/api/orders', accessCookie, orderBody(a)),
    );
    const order = CreateOrderReceiptSchema.parse(created.json());
    ui.print(`   Bestellung Nr. ${order.order_number} (${shortId(order.order_id)}) angelegt.`);
    const historyRes = await ui.expectStatus(
      'Inhaberin von A öffnet den Verlauf (GET /api/orders/:id/history)',
      200,
      () => get(`/api/orders/${order.order_id}/history`, a.ownerCookie),
    );
    const history = OrderHistoryResponseSchema.parse(historyRes.json());
    for (const entry of history.entries) {
      ui.print(`       • ${entry.type} · ${ACTOR_KIND_LABEL[entry.actor_kind]}`);
    }
    expectValue(
      ui,
      'Verlauf',
      'order.created durch operator',
      history.entries.map((entry) => `${entry.type} durch ${entry.actor_kind}`).join(', '),
    );
    ui.check(
      history.omitted === 0 &&
        !historyRes.body.includes(account.accountId) &&
        !historyRes.body.includes('"actor"') &&
        !historyRes.body.includes('"name"'),
      'Verlauf nennt nur die Art „Betreiber“: kein Name, keine Konto-Kennung',
    );
    const ownerViewRes = await ui.expectStatus(
      'Inhaberin von A öffnet die Bestellung im Protokoll (GET /api/owner-log/orders/:id)',
      200,
      () => get(`/api/owner-log/orders/${order.order_id}`, a.ownerCookie),
    );
    const ownerView = OwnerOrderViewSchema.parse(ownerViewRes.json());
    expectValue(
      ui,
      'Dort steht als Handelnder',
      'Betreiber, ohne Name, ohne Rolle',
      ownerView.history.entries
        .map(
          ({ actor }) =>
            `${ACTOR_KIND_LABEL[actor.kind]}, ${actor.name === null ? 'ohne Name' : 'mit Name'}, ${actor.role === null ? 'ohne Rolle' : 'mit Rolle'}`,
        )
        .join(' | '),
    );
    const actors = await actorsOfCreation(a.id, order.order_id);
    ui.check(
      actors.length === 1 && actors[0] === `operator:${account.accountId}`,
      `In der Datenbank steht als Akteur operator:${shortId(account.accountId)} — das Betreiber-Konto, keine Person des Restaurants`,
    );

    ui.heading(
      75,
      'Gesperrt: Personen und PIN',
      'Personen anlegen und PINs setzen bleibt dem Restaurant vorbehalten; der Server weist den Betreiber ab, und es entsteht nichts.',
    );
    const beforeBlocked = await countsOf(a.id);
    const newPerson = await ui.expectStatus('Person anlegen (POST /api/users)', 403, () =>
      post('/api/users', accessCookie, {
        displayName: NEW_PERSON_NAME,
        idempotency_key: `demo-operator-access-${randomUUID()}`,
      }),
    );
    const newPin = await ui.expectStatus(
      'PIN einer Person setzen (POST /api/users/:id/pin)',
      403,
      () => post(`/api/users/${staffUserId}/pin`, accessCookie, { pin: INVENTED_PIN }),
    );
    expectValue(
      ui,
      'Fehlercode beider Antworten',
      'forbidden, forbidden',
      [newPerson, newPin].map((res) => ErrorCodeResponseSchema.parse(res.json()).error).join(', '),
    );
    expectValue(
      ui,
      'Datenbank von A danach unverändert',
      describeCounts(beforeBlocked),
      describeCounts(await countsOf(a.id)),
    );

    ui.heading(
      76,
      'Personen-Ausnahme: Gesamtpreis von Hand',
      'Einen Gesamtpreis von Hand darf nur eine Person des Restaurants setzen; dem Betreiber lehnt der Kern die Bestellung ab.',
    );
    const beforeManual = await countsOf(a.id);
    const manual = await ui.expectStatus(
      'POST /api/orders mit Gesamtpreis von Hand als Betreiber',
      400,
      () =>
        post('/api/orders', accessCookie, orderBody(a, { manual_total_cents: MANUAL_TOTAL_CENTS })),
    );
    expectValue(
      ui,
      'Fehlercode',
      'invalid_input',
      ErrorCodeResponseSchema.parse(manual.json()).error,
    );
    expectValue(
      ui,
      'Datenbank von A danach unverändert',
      describeCounts(beforeManual),
      describeCounts(await countsOf(a.id)),
    );
    await ui.expectStatus('Gegenprobe: dieselbe Bestellung von der Inhaberin von A', 201, () =>
      post('/api/orders', a.ownerCookie, orderBody(a, { manual_total_cents: MANUAL_TOTAL_CENTS })),
    );

    ui.heading(
      77,
      'Der Zugriff endet',
      'Auf diesem Stand endet er, wenn sich der Betreiber in seinem Bereich abmeldet (oder nach 15 Minuten Leerlauf, spätestens nach 60 Minuten); einen eigenen Knopf „Betrieb verlassen“ gibt es noch nicht.',
    );
    await ui.expectStatus('Betreiber meldet sich ab (POST /api/operator/session/end)', 204, () =>
      postAsOperator('/api/operator/session/end', {}, operatorCookie),
    );
    await ui.expectStatus('GET /api/session mit dem alten Zugriff', 401, () =>
      get('/api/session', accessCookie),
    );
    await ui.expectStatus('POST /api/orders mit dem alten Zugriff', 401, () =>
      post('/api/orders', accessCookie, orderBody(a)),
    );
    const audit = await auditOf(account.accountId);
    ui.print('   Betreiber-Protokoll zu diesem Konto:');
    for (const row of audit) {
      const customer = row.customer === null ? '' : ` · Restaurant ${shortId(row.customer)}`;
      ui.print(`       • ${row.via.padEnd(15)} ${row.action}${customer}`);
    }
    expectValue(
      ui,
      'Zugriffe im Betreiber-Protokoll',
      `begonnen für ${shortId(a.id)}, beendet für ${shortId(a.id)}`,
      audit
        .filter((row) => row.customer !== null)
        .map(
          (row) =>
            `${row.action === 'operator.customer_access_started' ? 'begonnen' : row.action === 'operator.customer_access_ended' ? 'beendet' : row.action} für ${shortId(row.customer ?? '')}`,
        )
        .join(', '),
    );

    ui.heading(
      78,
      'Die Inhaberin von A sieht den Zugriff',
      'Im Inhaber-Protokoll, Bereich „Betreiber-Zugriff“: Beginn und Ende, sonst nichts.',
    );
    const logRes = await ui.expectStatus(
      'GET /api/owner-log?area=operator_access als Inhaberin von A',
      200,
      () => get('/api/owner-log?area=operator_access', a.ownerCookie),
    );
    const log = OwnerLogResponseSchema.parse(logRes.json());
    const chronological = [...log.entries].sort((left, right) => left.at.localeCompare(right.at));
    for (const entry of chronological) ui.print(`       • ${describeLogEntry(entry)}`);
    expectValue(
      ui,
      'Einträge in der Reihenfolge der Zeit',
      'operator.entered, operator.left',
      chronological.map((entry) => entry.change.type).join(', '),
    );
    ui.check(
      log.entries.every(
        ({ actor }) => actor.kind === 'operator' && actor.name === null && actor.role === null,
      ),
      'Handelnder jeder Zeile: „Betreiber“, ohne Name und ohne Rolle',
    );
    ui.check(
      ![account.accountId, account.login, GUEST_NAME, GUEST_PHONE, order.order_id].some((value) =>
        logRes.body.includes(value),
      ),
      'Antwort ohne Konto-Kennung, ohne Kontonamen, ohne Gästedaten, ohne Bestellung',
    );

    ui.heading(
      79,
      'Restaurant B: nichts davon',
      'Der Zugriff galt nur A. In B ist nichts entstanden, und die Inhaberin von B sieht keinen Zugriff.',
    );
    expectValue(
      ui,
      'Datenbank von B seit Beginn unverändert',
      describeCounts(startOfB),
      describeCounts(await countsOf(b.id)),
    );
    const logOfB = await ui.expectStatus(
      'GET /api/owner-log?area=operator_access als Inhaberin von B',
      200,
      () => get('/api/owner-log?area=operator_access', b.ownerCookie),
    );
    expectValue(
      ui,
      'Einträge im Bereich „Betreiber-Zugriff“ von B',
      '0',
      String(OwnerLogResponseSchema.parse(logOfB.json()).entries.length),
    );
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}

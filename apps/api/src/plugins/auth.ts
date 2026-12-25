import fastifyCookie from '@fastify/cookie';
import type {
  FastifyPluginAsync,
  FastifyReply,
  FastifyRequest,
  preHandlerAsyncHookHandler,
} from 'fastify';
import { resolveSession } from '@fluvo/db';
import type { OperatorPermission, UserRole } from '@fluvo/schemas';
import {
  nameOfStaffAccess,
  namedStaffAccess,
  refuseOtherStaffAccess,
  refuseUnnamedStaffAccess,
} from '../staff-access/access-name.js';
import type { StaffAccess } from '../staff-access/session-store.js';
import type { KeyedThrottleKey } from '../throttle.js';

// Auth-Grenze (ADR 0025). Tenant, Rolle und Akteur der Kern-Befehle stammen ausschliesslich aus
// `request.auth`, nie aus dem Body.
export interface StaffAuth {
  readonly kind: 'staff';
  readonly tenantId: string;
  readonly userId: string;
  readonly role: UserRole;
  readonly deviceId: string;
  // Anmeldezeitpunkt der Sitzung (created_at) fuer „angemeldet seit".
  readonly signedInAt: Date;
}

// Betreiber im Betrieb eines Restaurants (ADR 0075 Punkt 2): eigene Sitzungsart ohne Person und Geraet des
// Restaurants, deshalb ohne `userId` und `deviceId` statt mit erfundenen Werten.
export interface OperatorAuth {
  readonly kind: 'operator';
  readonly tenantId: string;
  readonly accountId: string;
  readonly role: 'owner';
  // Beginn der Zugriffs-Sitzung.
  readonly signedInAt: Date;
}

export type RequestAuth = StaffAuth | OperatorAuth;

// Praefix __Host- (ADR 0025 Punkt 1, ADR 0063): Test- und Produktions-Adresse liegen unter derselben Domain und
// sind fuer den Browser dieselbe Site. Mit dem Praefix nimmt der Browser das Cookie nur ohne `Domain`, mit
// `Secure` und `Path=/` an; es gilt dann nur fuer genau die Adresse, die es gesetzt hat. Der Rest des Namens
// bleibt `fluvo`, weil er gespeichert ist (ADR 0063). Ein Cookie unter dem frueheren Namen ohne Praefix wird
// nicht mehr gelesen: das Geraet gilt als nicht angemeldet und meldet sich einmal neu an.
export const COOKIE_NAME = '__Host-fluvo_session';

// Beim Loeschen dieselben Attribute, damit der Browser das richtige Cookie trifft. `Secure` und `Path=/`, aber
// nie `domain`: sonst verweigert der Browser ein Cookie mit Praefix __Host- (siehe COOKIE_NAME).
export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/',
} as const;

// Eigenes Cookie der Zugriffs-Sitzung des Betreibers, getrennt vom Cookie der Personen-Sitzung (ADR 0075 Nachtrag
// 2026-12-14 Punkt 5).
export const STAFF_ACCESS_COOKIE_NAME = '__Host-flovu_staff_access';

// Reines Sitzungs-Cookie wie das der Betreiber-Sitzung: ohne `Domain` (Praefix __Host-), ohne `Max-Age` und
// `Expires`. Die Sitzung laeuft am Server ab und ist nach jedem Einspielen ohnehin weg. Eine Definition fuer Setzen
// und Loeschen, damit der Browser beim Loeschen dasselbe Cookie trifft.
export const STAFF_ACCESS_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
} as const;

// Ein Zugriffs-Cookie, das neben einer Personen-Sitzung im Browser laege, sperrte die Person aus: Beide Cookies
// zusammen weist der Sitzungs-Hook ab. Wer eine Personen-Sitzung beginnt oder beendet, raeumt es deshalb im Browser
// weg, gleich ob der Zugriff gerade an ist. Die Zugriffs-Sitzung am Server beendet die Anmelderoute selbst
// (`leave-access.ts`).
export function clearStaffAccessCookie(request: FastifyRequest, reply: FastifyReply): void {
  if (request.cookies[STAFF_ACCESS_COOKIE_NAME] === undefined) return;
  reply.clearCookie(STAFF_ACCESS_COOKIE_NAME, STAFF_ACCESS_COOKIE_OPTIONS);
}

// Der Akteur einer Handlung hinter der Sitzung. Fuer die Person dieselbe Form, die `signIn` protokolliert. Der
// Betreiber handelt als er selbst und nie als Person des Restaurants (ADR 0075 Punkt 3): Das Praefix trennt ihn von
// jeder Person, auch wenn Konto- und Personen-ID denselben Wert haetten.
export function actorOf(auth: RequestAuth): string {
  if (auth.kind === 'operator') return `operator:${auth.accountId}`;
  return `user:${auth.userId}`;
}

declare module 'fastify' {
  interface FastifyRequest {
    // `null`, bis der Sitzungs-Hook eine gueltige Sitzung gesetzt hat.
    auth: RequestAuth | null;
  }
  interface FastifyInstance {
    requireSession: preHandlerAsyncHookHandler;
  }
  interface FastifyContextConfig {
    // Befugnis, mit der sich eine aendernde Route fuer die Zugriffs-Sitzung des Betreibers freischaltet; ohne Angabe
    // liest er nur.
    operatorAccess?: OperatorPermission;
    // Im Zugriff auch ohne Angabe des angezeigten Zugriffs lesbar. Nur die Sitzungsabfrage: Aus ihrer Antwort erfaehrt
    // die App erst, welchen Zugriff sie zeigt.
    readableWithoutAccessName?: true;
  }
}

export interface AuthPluginOptions {
  readonly now: () => Date;
  // Loest die Zugriffs-Sitzung des Betreibers auf. Als Funktion hereingereicht, damit diese Datei keinen
  // Betreiber-Code importiert; fehlt sie, wird das Zugriffs-Cookie nicht gelesen (ADR 0075 Nachtrag 2026-12-14
  // Punkt 4 und 5). Sie darf warten: Die Einhaengestelle prueft darin auch das Betreiber-Konto.
  readonly resolveStaffAccess?: (
    session: string,
    now: Date,
  ) => StaffAccess | null | Promise<StaffAccess | null>;
}

// Fehlt die Sitzung, wurde die Route ohne `requireSession` registriert — Programmierfehler, laut werfen.
export function authOf(request: FastifyRequest): RequestAuth {
  if (request.auth === null) throw new Error('authOf: route reached without a resolved session');
  return request.auth;
}

// Drosselschluessel der Routen hinter der Sitzung: das Geraet, nicht die Sitzung, damit eine Neuanmeldung kein
// frisches Budget gibt. Die Geraete-ID lebt nur im Speicher der Drossel und wird in deren Zeilen nie geloggt
// (ADR 0036); Ausnahme sind die Zeilen des Fehler-Meldewegs im Server-Protokoll (ADR 0060 Abschnitt 3).
export function deviceThrottleKey(request: FastifyRequest): KeyedThrottleKey {
  return throttleKeyOf(authOf(request));
}

// Der Betreiber hat kein Geraet: sein Budget haengt am Konto und ueberdauert damit seine Zugriffs-Sitzungen. Das
// Praefix trennt es von jedem Geraete-Schluessel, auch wenn Konto- und Geraete-ID denselben Wert haetten.
export function throttleKeyOf(auth: RequestAuth): KeyedThrottleKey {
  if (auth.kind === 'operator') {
    return { tenantId: auth.tenantId, deviceId: `operator:${auth.accountId}` };
  }
  return { tenantId: auth.tenantId, deviceId: auth.deviceId };
}

// Inhaber-Routen (ADR 0050 Punkt 5), hinter `requireSession`. Vor der Body-Pruefung, damit Nicht-Inhaber nichts
// ueber die Body-Form erfahren.
export const requireOwner: preHandlerAsyncHookHandler = async (request, reply) => {
  if (authOf(request).role !== 'owner') {
    await reply.code(403).send({ error: 'forbidden' });
  }
};

// Routen, die eine Person oder ein Geraet des Restaurants brauchen, hinter `requireSession`. Der Betreiber hat
// beides nicht (ADR 0075 Punkt 2) und wird abgewiesen.
export const requireStaff: preHandlerAsyncHookHandler = async (request, reply) => {
  if (authOf(request).kind !== 'staff') {
    await reply.code(403).send({ error: 'forbidden' });
  }
};

// Die Personen-Sitzung hinter `requireStaff`. Eine andere Sitzungsart heisst, die Route wurde ohne `requireStaff`
// registriert — Programmierfehler, laut werfen.
export function staffAuthOf(request: FastifyRequest): StaffAuth {
  const auth = authOf(request);
  if (auth.kind !== 'staff') throw new Error('staffAuthOf: route reached without a staff session');
  return auth;
}

// Was die Zugriffs-Sitzung des Betreibers ohne Freischaltung der Route darf (ADR 0075 Nachtrag 2026-12-14 Punkt 2).
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

// Routen-Option, mit der sich eine aendernde Route fuer die Zugriffs-Sitzung des Betreibers freischaltet (ADR 0075
// Punkt 3). Die Befugnis ist Pflicht: Sie geht ueber die Sitzungsabfrage an die App (Nachtrag 2026-12-19). Eine Route
// mit eigenen Optionen nimmt sie dazu: `{ ...operatorMay('orders'), preHandler: … }`. Hat die Route ein eigenes
// `config`, gehoert die Freischaltung dort hinein (`config: { ...operatorMay('orders').config, … }`), weil das flache
// Zusammenfuehren sie sonst mit dem eigenen `config` ueberschreibt und die Route fuer den Betreiber gesperrt bleibt.
export function operatorMay(permission: OperatorPermission): {
  readonly config: { readonly operatorAccess: OperatorPermission };
} {
  return { config: { operatorAccess: permission } };
}

// Fuer welchen Zugriff eine Anfrage gedacht ist (ADR 0075 Nachtrag 2026-12-25): Nennt sie einen, muss es genau der der
// Sitzung sein. Zu einer Personen-Sitzung passt keiner; ein Fenster des Betreibers handelte sonst als die Person, die
// sich inzwischen im selben Browser angemeldet hat.
function isForOtherAccess(auth: RequestAuth, named: string | undefined): boolean {
  if (named === undefined) return false;
  return (
    auth.kind !== 'operator' ||
    named !== nameOfStaffAccess({ tenantId: auth.tenantId, startedAt: auth.signedInAt })
  );
}

export const authPlugin: FastifyPluginAsync<AuthPluginOptions> = async (app, opts) => {
  // Unsigniert: das Sitzungs-Token ist selbst 256 Bit Zufall und wird serverseitig nachgeschlagen.
  await app.register(fastifyCookie);
  app.decorateRequest('auth', null);

  async function resolveStaffAuth(token: string): Promise<StaffAuth | null> {
    const session = await resolveSession(token, opts.now());
    if (session === null) return null;
    return {
      kind: 'staff',
      tenantId: session.tenant_id,
      userId: session.user_id,
      role: session.role,
      deviceId: session.device_id,
      signedInAt: session.signed_in_at,
    };
  }

  // Der Restaurant-Bezug stammt allein aus der Zugriffs-Sitzung, nie aus der Anfrage.
  async function resolveOperatorAuth(token: string): Promise<OperatorAuth | null> {
    const access = (await opts.resolveStaffAccess?.(token, opts.now())) ?? null;
    if (access === null) return null;
    return {
      kind: 'operator',
      tenantId: access.tenantId,
      accountId: access.accountId,
      role: 'owner',
      signedInAt: access.startedAt,
    };
  }

  const requireSession: preHandlerAsyncHookHandler = async (request, reply) => {
    // Nur das Cookie zaehlt — nie ein Token aus Body, Query oder einem anderen Header des Clients.
    const token = request.cookies[COOKIE_NAME];
    const accessToken =
      opts.resolveStaffAccess === undefined ? undefined : request.cookies[STAFF_ACCESS_COOKIE_NAME];
    // Beide Cookies zugleich: abweisen, ohne eines nachzuschlagen. Sonst entschiede die Reihenfolge hier, wem eine
    // Handlung zugeschrieben wird, und ein untergeschobenes Cookie koennte eine gueltige Sitzung umdeuten.
    const auth =
      token !== undefined && accessToken !== undefined
        ? null
        : accessToken !== undefined
          ? await resolveOperatorAuth(accessToken)
          : token !== undefined
            ? await resolveStaffAuth(token)
            : null;
    if (auth === null) {
      await reply.code(401).send({ error: 'unauthorized' });
      return;
    }
    const named = namedStaffAccess(request);
    if (isForOtherAccess(auth, named)) {
      await refuseOtherStaffAccess(reply);
      return;
    }
    request.auth = auth;
    if (auth.kind !== 'operator') return;
    const { operatorAccess, readableWithoutAccessName } = request.routeOptions.config;
    // Nur lesen als Standard, hier im Hook und damit fuer jede Route, auch kuenftige: Was der Betreiber aendern darf,
    // schaltet jede Route einzeln frei (ADR 0075 Punkt 3). Eine Route, die niemand eingeordnet hat, bleibt ihm
    // damit verschlossen, auch die gesperrten Handlungen an Personen, Fristen und Kasse.
    if (!READ_METHODS.has(request.method) && operatorAccess === undefined) {
      await reply.code(403).send({ error: 'forbidden' });
      return;
    }
    // Nur fuer ein Fenster, das sagt, welchen Zugriff es zeigt. Auch beim Lesen: Das Fenster einer Person, in deren
    // Browser der Betreiber inzwischen hineinging, zeigte sonst die Daten des betretenen Restaurants als die eigenen.
    if (named === undefined && readableWithoutAccessName !== true) {
      await refuseUnnamedStaffAccess(reply);
    }
  };
  app.decorate('requireSession', requireSession);
};

// Die Dekorationen muessen die Routen-Plugins erreichen; das Symbol hebt Fastifys Kapselung auf wie
// `fastify-plugin`, ohne die Zusatzabhaengigkeit.
Object.defineProperty(authPlugin, Symbol.for('skip-override'), { value: true });

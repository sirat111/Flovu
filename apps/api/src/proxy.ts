import type { ServerErrorKind } from '@fluvo/schemas';
import type { FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify';
import { isIP, SocketAddress } from 'node:net';
import { createWindowGate } from './throttle.js';

// Betriebsart hinter dem Tuersteher (ADR 0061 Punkte 2 und 3). fluvo glaubt die Absender-Angabe
// (`X-Forwarded-For`) nur vom direkten Socket-Sprung der einen eingestellten Tuersteher-Adresse und nimmt
// ausser von ihr nur Anfragen von Loopback an (Sonde im eigenen Container). Die Adressen sind hier nur
// Vergleichswerte und stehen in keiner Logzeile und keiner Antwort (Regel 8).

const IPV4_IN_IPV6_PREFIX = '::ffff:';
const UNSPECIFIED: ReadonlySet<string> = new Set(['0.0.0.0', '::', '255.255.255.255']);
// Warnzeilen hoechstens einmal je Minute und Art: eine Fehlkonfiguration faellt auf, ohne das Log zu fluten.
const WARNING_WINDOW_MS = 60_000;

// Einheitliche Schreibweise einer IP-Adresse; `undefined`, wenn der Wert keine ist. Eine IPv4-Adresse in
// IPv6-Schreibweise gilt wie die IPv4-Adresse.
export function canonicalIp(value: string): string | undefined {
  const family = isIP(value);
  if (family === 4) return value;
  if (family !== 6) return undefined;
  let canonical: string;
  try {
    canonical = new SocketAddress({ address: value, family: 'ipv6' }).address;
  } catch {
    return undefined;
  }
  if (canonical.startsWith(IPV4_IN_IPV6_PREFIX)) {
    const embedded = canonical.slice(IPV4_IN_IPV6_PREFIX.length);
    if (isIP(embedded) === 4) return embedded;
  }
  return canonical;
}

// Loopback in jeder Schreibweise (127.0.0.0/8, ::1, auch als ::ffff:127.x.y.z) und unter den ueblichen Namen.
const LOOPBACK_NAMES: ReadonlySet<string> = new Set(['localhost', 'ip6-localhost', 'ip6-loopback']);

export function isLoopbackHost(value: string): boolean {
  if (LOOPBACK_NAMES.has(value.toLowerCase())) return true;
  const canonical = canonicalIp(value);
  return canonical !== undefined && isLoopback(canonical);
}

function isLoopback(canonical: string): boolean {
  return canonical === '::1' || canonical.startsWith('127.');
}

function isMulticast(canonical: string): boolean {
  if (isIP(canonical) === 6) return canonical.startsWith('ff');
  const first = Number(canonical.split('.', 1)[0]);
  return first >= 224 && first <= 239;
}

// Genau eine Adresse, die einen einzelnen Absender bezeichnet — kein Bereich, keine Liste, kein Name, keine
// Zone, nicht die unbestimmte, Rundruf- oder Gruppenadresse und nicht Loopback, das der Sonde vorbehalten ist.
export function isSingleProxyAddress(value: string): boolean {
  if (value.includes('%')) return false;
  const canonical = canonicalIp(value);
  return (
    canonical !== undefined &&
    !UNSPECIFIED.has(canonical) &&
    !canonical.startsWith('0.') &&
    !isLoopback(canonical) &&
    !isMulticast(canonical)
  );
}

// Ein Rechnername in Kleinschreibung mit mindestens zwei Teilen: keine IP-Adresse, kein Port, kein Pfad, kein
// Schema, kein Platzhalter, keine Liste. Der letzte Teil ist nie rein numerisch, sonst waere es eine Adresse.
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_HOST_NAME_LENGTH = 253;

export function isPublicHostName(value: string): boolean {
  if (value.length === 0 || value.length > MAX_HOST_NAME_LENGTH) return false;
  if (isIP(value) !== 0 || isLoopbackHost(value)) return false;
  const labels = value.split('.');
  const last = labels[labels.length - 1] ?? '';
  return labels.length >= 2 && labels.every((l) => HOST_LABEL.test(l)) && !/^\d+$/.test(last);
}

// Rechnername aus der rohen `Host`-Kopfzeile, ohne Port. `undefined` fuer alles, was kein Name mit hoechstens
// einem Port ist (auch IPv6-Literale in Klammern und Angaben mit Nutzerteil).
export function hostNameOf(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  const match = /^([^:@[\]\s]+)(?::\d{1,5})?$/.exec(header);
  return match?.[1]?.toLowerCase();
}

const PROBE_PATH = '/api/health';

export interface HostGate {
  readonly onRequest: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<FastifyReply | void>;
}

// Test- und Produktions-Adresse liegen unter derselben Domain und sind fuer den Browser dieselbe Site. fluvo
// beantwortet hinter dem Tuersteher nur Anfragen an genau seinen Namen, gelesen aus der rohen Kopfzeile `Host`
// — nie aus `X-Forwarded-Host`, dem Fastifys Host-Felder unter `trustProxy` folgen. Einzige Ausnahme ist
// die Sonde im eigenen Container ueber Loopback, die den Namen nicht kennt (wie die Socket-Sperre, ADR 0061
// Punkt 3). Antwort 421 mit festem Inhalt, ohne Echo des Namens. Ist der Betreiber-Bereich an, gilt sein eigener
// Name hier ebenso (ADR 0071 Punkt 1); welche Wege unter welchem Namen antworten, entscheidet danach die Aufteilung
// in `operator/host-split.ts`.
export function createHostGate(
  publicHost: string,
  now: () => Date,
  otherHosts: readonly string[] = [],
): HostGate {
  if (![publicHost, ...otherHosts].every(isPublicHostName)) {
    // Ohne den Wert: die Start-Pruefung nennt das Feld.
    throw new Error('publicHost ist kein Rechnername');
  }
  const hosts: ReadonlySet<string> = new Set([publicHost, ...otherHosts]);
  const foreignHostWarning = createWindowGate(WARNING_WINDOW_MS);

  function isProbe(request: FastifyRequest): boolean {
    const socket = canonicalIp(request.socket.remoteAddress ?? '');
    const path = request.url.split('?', 1)[0];
    return (
      socket !== undefined &&
      isLoopback(socket) &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      path === PROBE_PATH
    );
  }

  return {
    onRequest: async (request, reply) => {
      const host = hostNameOf(request.raw.headers.host);
      if ((host !== undefined && hosts.has(host)) || isProbe(request)) return undefined;
      if (foreignHostWarning.firstInWindow(now())) {
        request.log.warn({ event: 'proxy.foreign_host' }, 'proxy: request for a foreign host name');
      }
      reply.header('x-content-type-options', 'nosniff').header('cache-control', 'no-store');
      return reply.code(421).send({ error: 'misdirected_request' });
    },
  };
}

function requireProxyAddress(trustedProxy: string): string {
  const trusted = canonicalIp(trustedProxy);
  if (trusted === undefined || !isSingleProxyAddress(trustedProxy)) {
    // Ohne den Wert: die Start-Pruefung nennt das Feld, hier reicht der Hinweis auf die Einstellung.
    throw new Error('trustedProxy ist keine einzelne IP-Adresse');
  }
  return trusted;
}

// Fuer Fastifys `trustProxy`: vertraut wird nur dem ersten Sprung (dem Socket) und nur, wenn er vom
// Tuersteher kommt. `request.ip` ist dann der Eintrag, den der Tuersteher selbst angehaengt hat.
export function proxyTrust(trustedProxy: string): (address: string, hop: number) => boolean {
  const trusted = requireProxyAddress(trustedProxy);
  return (address, hop) => hop === 0 && canonicalIp(address) === trusted;
}

const family = (canonical: string | undefined): string =>
  canonical === undefined ? 'unknown' : isIP(canonical) === 6 ? 'ipv6' : 'ipv4';

export interface ProxyGate {
  // Erster Schritt jeder Anfrage, vor Drossel und Datenbank.
  readonly onRequest: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<FastifyReply | void>;
  // Nur die Socket-Pruefung, fuer Fastifys eigene Fehlerwege: Dort baut Fastify die Anfrage ohne
  // `trustProxy`, die Absender-Angabe ist nicht lesbar. Diese Wege erreichen weder Drossel noch Datenbank.
  // `true`, wenn die Anfrage schon abgewiesen wurde.
  readonly rejectedSocket: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
}

// Warnungen des Tuerstehers, die zusaetzlich an den Meldeweg gehen (ADR 0060). Nur die Fehlerart, nie eine
// Adresse oder ein anderer Wert der Anfrage.
export type ProxyWarningKind = Extract<
  ServerErrorKind,
  'server.proxy_rejected_socket' | 'server.proxy_unreadable_sender'
>;
export type ProxyWarningReport = (kind: ProxyWarningKind) => void;

// Antworten mit festem Inhalt, ohne Echo von Pfad, Adresse oder Kopfzeilen. Geprueft wird genau der Wert,
// den Fastify als Absender nimmt (`request.ips`/`request.ip`), nicht eine eigene Lesart der Kopfzeile.
// Die Warnungen gehen hinter derselben Drossel wie die Logzeile an `report`: hoechstens eine je Fenster und Art.
export function createProxyGate(
  trustedProxy: string,
  now: () => Date,
  report: ProxyWarningReport = () => undefined,
): ProxyGate {
  const trusted = requireProxyAddress(trustedProxy);
  const rejectedSocketWarning = createWindowGate(WARNING_WINDOW_MS);
  const unreadableSenderWarning = createWindowGate(WARNING_WINDOW_MS);

  async function rejectedSocket(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    const socket = canonicalIp(request.socket.remoteAddress ?? '');
    if (socket !== undefined && (socket === trusted || isLoopback(socket))) return false;
    // Nur die Adressfamilien: eine falsch eingestellte Tuersteher-Adresse oder eine IPv4/IPv6-Verwechslung
    // soll im Log auffallen, die Adresse selbst gehoert nicht hinein.
    const warn = rejectedSocketWarning.firstInWindow(now());
    if (warn) {
      request.log.warn(
        {
          event: 'proxy.rejected_socket',
          socket_family: family(socket),
          trusted_family: family(trusted),
        },
        'proxy: request not from the trusted proxy',
      );
    }
    // Auch auf Fastifys eigenen Fehlerwegen, an denen die Hooks der Sicherheits-Header vorbeilaufen.
    reply.header('x-content-type-options', 'nosniff').header('cache-control', 'no-store');
    await reply.code(403).send({ error: 'forbidden' });
    // Erst antworten, dann melden: Die Antwort haengt nie am Meldeweg.
    if (warn) report('server.proxy_rejected_socket');
    return true;
  }

  async function rejected(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    if (await rejectedSocket(request, reply)) return true;
    const socket = canonicalIp(request.socket.remoteAddress ?? '');
    if (socket === trusted) {
      // `ips` ist [Socket, Eintrag des Tuerstehers]; fehlt die Kopfzeile, steht nur der Socket darin.
      const hasSender = (request.ips?.length ?? 0) >= 2;
      if (hasSender && canonicalIp(request.ip) !== undefined) return false;
      const warn = unreadableSenderWarning.firstInWindow(now());
      if (warn) {
        request.log.warn(
          { event: 'proxy.unreadable_sender' },
          'proxy: sender address missing or unreadable',
        );
      }
      await reply.code(400).send({ error: 'bad_request', code: 'sender_address' });
      if (warn) report('server.proxy_unreadable_sender');
      return true;
    }
    return false;
  }

  return {
    rejectedSocket,
    onRequest: async (request, reply) => {
      if (await rejected(request, reply)) return reply;
      return undefined;
    },
  };
}

// Feste Antwort ohne Echo; nur Status und Fehlercode von Fastify, nie Meldung oder Pfad. Dieser Weg laeuft
// an den Hooks vorbei, die sonst die Sicherheits-Header setzen; die beiden fuer festes JSON noetigen hier.
async function sendBadRequest(reply: FastifyReply, status: number, code: string): Promise<void> {
  reply.header('x-content-type-options', 'nosniff').header('cache-control', 'no-store');
  await reply.code(status).send({ error: 'bad_request', code });
}

// Fastify beantwortet kaputte URLs (ungueltige Kodierung, zu langer Pfad-Parameter) vor jedem Hook und
// spiegelte dabei den Pfad zurueck. Hier laufen sie durch dieselbe Sperre und bekommen eine feste Antwort.
export function frameworkErrors(
  gate: ProxyGate | undefined,
): NonNullable<FastifyServerOptions['frameworkErrors']> {
  return (error, request, reply) => {
    const code = typeof error.code === 'string' ? error.code : 'unknown';
    const status = typeof error.statusCode === 'number' ? error.statusCode : 400;
    const respond = async (): Promise<void> => {
      if (gate !== undefined && (await gate.rejectedSocket(request, reply))) return;
      await sendBadRequest(reply, status, code);
    };
    respond().catch((cause: unknown) => {
      request.log.error(
        { event: 'framework_error_response_failed', err: cause },
        'framework error response failed',
      );
      // Nie eine offene Antwort zuruecklassen: der Client haenge sonst, bis er selbst aufgibt.
      if (!reply.sent) reply.raw.destroy();
    });
  };
}

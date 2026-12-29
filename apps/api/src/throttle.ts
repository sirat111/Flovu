import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { isIP, SocketAddress } from 'node:net';

// Prozesslokale In-Memory-Drossel (ADR 0036 D2). Gilt fuer genau einen Serverprozess (der Pilot laeuft
// als eine Instanz, ADR 0035) — kein Redis, keine neue Abhaengigkeit (Regel 1). Die Uhr wird je Aufruf
// hereingereicht, damit der Zustand ohne echte Wartezeiten testbar bleibt.
//
// Der Speicher ist in der Groesse begrenzt: eine Obergrenze an Schluesseln mit Verdraengung (der am
// laengsten nicht getroffene Schluessel faellt heraus) plus ein globaler Prozess-Deckel. So loest eine
// Flut unbekannter Token kein unbegrenztes Wachstum aus (Speicher-Erschoepfung).

export interface ThrottleConfig {
  // Erlaubte Treffer je Schluessel innerhalb eines Fensters.
  readonly limit: number;
  // Fensterlaenge in Millisekunden.
  readonly windowMs: number;
  // Obergrenze gespeicherter Schluessel; darueber wird der aelteste verdraengt.
  readonly maxKeys: number;
  // Erlaubte Treffer ueber ALLE Schluessel innerhalb eines Fensters.
  readonly globalLimit: number;
}

// Warum ein Treffer gebremst wurde. Die engste Stufe hat Vorrang in der Begruendung (Schluessel vor
// Mandant vor global): ein gleichzeitig erreichter weiterer Deckel bleibt unbenannt, solange schon die
// engere Stufe bremst.
export type ThrottleReason = 'key_limited' | 'tenant_limited' | 'global_limited';

export interface ThrottleDecision {
  // `false` → 429. Der Treffer wird nur gezaehlt, wenn er erlaubt ist.
  readonly allowed: boolean;
  // `null`, wenn erlaubt; sonst die Begruendung.
  readonly reason: ThrottleReason | null;
  // `true` genau beim ERSTEN globalen Deckel-Treffer je Fenster — fuer genau eine Logzeile je Fenster,
  // damit eine Flut das Log nicht flutet.
  readonly logGlobalCap: boolean;
}

export interface Throttle {
  hit(key: string, now: Date): ThrottleDecision;
  // Zahl gespeicherter Schluessel (fuer den Verdraengungs-Nachweis im Test).
  size(): number;
}

interface Window {
  count: number;
  resetAt: number;
  // Nur fuer das globale Fenster von Belang: ob die eine Deckel-Warnung dieses Fensters schon fiel.
  warnedGlobalCap: boolean;
}

export function createThrottle(config: ThrottleConfig): Throttle {
  // Map haelt die Einfuege-/Zugriffsreihenfolge: bei jedem Treffer wird der Schluessel ans Ende gesetzt,
  // sodass der aelteste (am laengsten nicht getroffene) vorne steht und zuerst verdraengt wird.
  const keys = new Map<string, Window>();
  let globalWindow: Window = { count: 0, resetAt: 0, warnedGlobalCap: false };

  function windowFor(existing: Window | undefined, t: number): Window {
    if (existing === undefined || t >= existing.resetAt) {
      return { count: 0, resetAt: t + config.windowMs, warnedGlobalCap: false };
    }
    return existing;
  }

  return {
    hit(key: string, now: Date): ThrottleDecision {
      const t = now.getTime();
      globalWindow = windowFor(globalWindow, t);
      const entry = windowFor(keys.get(key), t);

      const keyOk = entry.count < config.limit;
      const globalOk = globalWindow.count < config.globalLimit;
      const allowed = keyOk && globalOk;
      if (allowed) {
        entry.count += 1;
        globalWindow.count += 1;
      }

      // Schluessel ans Ende ruecken (juengster Zugriff) und ueberzaehlige vorne verdraengen.
      keys.delete(key);
      keys.set(key, entry);
      while (keys.size > config.maxKeys) {
        const oldest = keys.keys().next().value;
        if (oldest === undefined) break;
        keys.delete(oldest);
      }

      if (allowed) return { allowed: true, reason: null, logGlobalCap: false };
      // Bremst schon der Schluessel selbst, bleibt es dabei — der globale Deckel wird dann nicht gemeldet.
      if (!keyOk) return { allowed: false, reason: 'key_limited', logGlobalCap: false };
      const logGlobalCap = !globalWindow.warnedGlobalCap;
      globalWindow.warnedGlobalCap = true;
      return { allowed: false, reason: 'global_limited', logGlobalCap };
    },
    size(): number {
      return keys.size;
    },
  };
}

// Drossel in drei Stufen (ADR 0036 D2): je Geraet, je Tenant, global; je eine eigene Instanz fuer
// Rufnummern-, Artikel- und Strassensuche und die Bestell-Vorschau. Gezaehlt wird nur, wenn alle drei
// Stufen den Treffer erlauben — eine gebremste Anfrage verbraucht kein Budget einer anderen Stufe. Die
// Tenant-Stufe greift vor dem globalen Deckel, damit ein Restaurant mit vielen Geraeten die anderen
// Restaurants nicht ausbremst.
export interface KeyedThrottleConfig extends ThrottleConfig {
  // Erlaubte Treffer je Tenant innerhalb eines Fensters (ueber alle seine Geraete).
  readonly tenantLimit?: number;
}

export const DEFAULT_KEYED_TENANT_LIMIT = 300;

export interface KeyedThrottleKey {
  readonly tenantId: string;
  readonly deviceId: string;
}

export type KeyedThrottleDecision = ThrottleDecision & {
  // Je Stufe genau eine Warnung je Fenster (und Schluessel), damit eine Flut das Log nicht flutet.
  readonly logTenantCap: boolean;
  readonly logKeyLimited: boolean;
  // Sekunden bis zum Ende des Fensters, das gebremst hat (`Retry-After`).
  readonly retryAfterSeconds: number;
  // Personenfreie Felder fuer die Warnzeile: nur der Tenant, nie Geraete-ID oder Schluessel.
  readonly logFields: Readonly<Record<string, string>>;
};

export interface KeyedThrottle {
  hit(key: KeyedThrottleKey, now: Date): KeyedThrottleDecision;
}

interface StageWindow {
  count: number;
  resetAt: number;
  warned: boolean;
}

// Fenster je Schluessel mit Verdraengung des am laengsten nicht getroffenen (wie oben).
function createStage(windowMs: number, maxKeys: number) {
  const windows = new Map<string, StageWindow>();
  return {
    get(key: string, t: number): StageWindow {
      const existing = windows.get(key);
      const window =
        existing === undefined || t >= existing.resetAt
          ? { count: 0, resetAt: t + windowMs, warned: false }
          : existing;
      windows.delete(key);
      windows.set(key, window);
      while (windows.size > maxKeys) {
        const oldest = windows.keys().next().value;
        if (oldest === undefined) break;
        windows.delete(oldest);
      }
      return window;
    },
    // Lesen ohne Anlegen und ohne Umsortieren: eine Frage legt keinen Schluessel an.
    peek(key: string, t: number): StageWindow | undefined {
      const existing = windows.get(key);
      return existing === undefined || t >= existing.resetAt ? undefined : existing;
    },
    size(): number {
      return windows.size;
    },
  };
}

// Zaehler abgelehnter Versuche je Schluessel, dessen Sperre VOR der Pruefung gefragt wird: Ist das Budget im Fenster
// verbraucht, bleibt der Schluessel bis zum Fensterende gesperrt, ohne dass noch nachgeschlagen wird — sonst bremste
// er das Raten nicht. Ein Versuch wird vor dem Nachschlagen vorgemerkt (`record`) und bei Erfolg wieder abgezogen
// (`release`): So ueberholen gleichzeitige Versuche die Sperre nicht, und ein gueltiger Ausweis verbraucht im
// Ergebnis nichts. Eine Frage legt keinen Schluessel an.
export interface RejectionCounter {
  // Sekunden bis zum Fensterende (`Retry-After`), solange das Budget verbraucht ist; sonst `undefined`.
  blockedFor(key: string, now: Date): number | undefined;
  // Merkt einen Versuch vor und nennt das Fenster, in dem er zaehlt.
  record(key: string, now: Date): number;
  // Zieht einen vorgemerkten Versuch wieder ab — nur im Fenster, in dem er vorgemerkt wurde; ein inzwischen neues
  // Fenster bleibt unberuehrt.
  release(key: string, window: number, now: Date): void;
  // Zahl gespeicherter Schluessel (fuer den Verdraengungs-Nachweis im Test).
  size(): number;
}

export function createRejectionCounter(config: IpThrottleConfig): RejectionCounter {
  const stage = createStage(config.windowMs, config.maxKeys);
  return {
    blockedFor(key: string, now: Date): number | undefined {
      const t = now.getTime();
      const window = stage.peek(key, t);
      if (window === undefined || window.count < config.limit) return undefined;
      return Math.max(1, Math.ceil((window.resetAt - t) / 1000));
    },
    record(key: string, now: Date): number {
      const window = stage.get(key, now.getTime());
      window.count += 1;
      return window.resetAt;
    },
    release(key: string, recordedIn: number, now: Date): void {
      const window = stage.peek(key, now.getTime());
      if (window !== undefined && window.resetAt === recordedIn && window.count > 0)
        window.count -= 1;
    },
    size(): number {
      return stage.size();
    },
  };
}

// Hoechstens einmal je Fenster `true` — fuer Warnzeilen, die auffallen sollen, ohne das Log zu fluten.
export interface WindowGate {
  // Mit `key` zaehlt jeder Schluessel fuer sich, etwa je Restaurant.
  firstInWindow(now: Date, key?: string): boolean;
}

export function createWindowGate(windowMs: number, maxKeys = 1): WindowGate {
  const stage = createStage(windowMs, maxKeys);
  return {
    firstInWindow(now: Date, key = 'gate'): boolean {
      const window = stage.get(key, now.getTime());
      const first = !window.warned;
      window.warned = true;
      return first;
    },
  };
}

// Laesst das Erste je Fenster durch und zaehlt den Rest; beim naechsten Durchlass nennt es, wie viele seit dem letzten
// unterdrueckt wurden.
export interface CountingGate {
  // Die Zahl der seit dem letzten Durchlass unterdrueckten, wenn dieser Aufruf durchgeht; sonst `undefined`.
  pass(now: Date): number | undefined;
}

export function createCountingGate(windowMs: number): CountingGate {
  let windowEnd = Number.NEGATIVE_INFINITY;
  let suppressed = 0;
  return {
    pass(now: Date): number | undefined {
      const t = now.getTime();
      if (t < windowEnd) {
        suppressed += 1;
        return undefined;
      }
      const held = suppressed;
      suppressed = 0;
      windowEnd = t + windowMs;
      return held;
    },
  };
}

// Zaehler je Quell-IP OHNE Deckel ueber alle Adressen: ein solcher Deckel liesse eine einzelne flutende
// Quelle alle anderen aussperren. Den Speicher begrenzt allein die Schluessel-Obergrenze (Verdraengung).
// Die Adresse ist nur Schluessel im Speicher des Prozesses und wird nie geloggt (Regel 8).
//
// Die Quell-IP ist im LAN-Betrieb die des Sockets, hinter dem Tuersteher die echte Absender-Adresse aus
// dessen Angabe (ADR 0061); die Bremse am Netzrand ergaenzt diese Stufe, sie ersetzt sie nicht.
export type IpThrottleConfig = Omit<ThrottleConfig, 'globalLimit'>;

export interface IpThrottleDecision {
  // Der Treffer wird nur gezaehlt, wenn er erlaubt ist.
  readonly allowed: boolean;
  // Sekunden bis zum Ende des Fensters dieser Adresse (`Retry-After`); 0, wenn erlaubt.
  readonly retryAfterSeconds: number;
  // `true` genau bei der ersten Bremsung je Fenster, gleich fuer welche Adresse.
  readonly logCap: boolean;
}

export interface IpThrottle {
  hit(ip: string, now: Date): IpThrottleDecision;
  // Zahl gespeicherter Adressen (fuer den Verdraengungs-Nachweis im Test).
  size(): number;
}

const IPV4_IN_IPV6_PREFIX = '::ffff:';

// Zaehler-Schluessel zu einer Quell-IP. IPv4 zaehlt je Adresse. IPv6 zaehlt je /64: ein Anschluss bekommt
// ueblicherweise ein ganzes /64 und koennte sonst mit jeder Anfrage eine neue Adresse und damit ein
// frisches Budget nehmen. Eine IPv4-Adresse in IPv6-Schreibweise zaehlt wie die IPv4-Adresse, damit
// derselbe Client nicht ueber zwei Schreibweisen zwei Budgets hat.
//
// Was sich nicht als Adresse lesen laesst, bleibt unveraendert der Schluessel. Ein gemeinsamer Schluessel
// fuer alles Unlesbare liesse eine solche Quelle alle anderen mitbremsen, und ein Fehler wuerde die
// oeffentliche Route mit 500 beantworten. Umgehen laesst sich die Stufe so nicht: der Wert kommt vom
// Socket oder, hinter dem Tuersteher, nur aus dessen eigenem Eintrag; einen unlesbaren weist schon die
// Sperre am Eingang ab (ADR 0061).
export function ipThrottleKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  let canonical: string;
  try {
    // Vereinheitlicht die Schreibweise (Kurzform, Grossbuchstaben, Zonen-Anhang).
    canonical = new SocketAddress({ address: ip, family: 'ipv6' }).address;
  } catch {
    // `isIP` und `SocketAddress` sind sich uneins: wie unlesbar behandeln.
    return ip;
  }
  if (canonical.startsWith(IPV4_IN_IPV6_PREFIX)) {
    const embedded = canonical.slice(IPV4_IN_IPV6_PREFIX.length);
    if (isIP(embedded) === 4) return embedded;
  }
  // Die vereinheitlichte Form kuerzt hoechstens eine Null-Folge mit `::`; sie wird wieder aufgefuellt.
  const [head = '', tail = ''] = canonical.split('::');
  const leading = head === '' ? [] : head.split(':');
  const trailing = tail === '' ? [] : tail.split(':');
  const groups = canonical.includes('::')
    ? [...leading, ...Array<string>(8 - leading.length - trailing.length).fill('0'), ...trailing]
    : leading;
  return `${groups.slice(0, 4).join(':')}::/64`;
}

export function createIpThrottle(config: IpThrottleConfig): IpThrottle {
  const addresses = createStage(config.windowMs, config.maxKeys);
  const warning = createWindowGate(config.windowMs);
  return {
    hit(ip: string, now: Date): IpThrottleDecision {
      const t = now.getTime();
      const window = addresses.get(ipThrottleKey(ip), t);
      if (window.count < config.limit) {
        window.count += 1;
        return { allowed: true, retryAfterSeconds: 0, logCap: false };
      }
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - t) / 1000)),
        logCap: warning.firstInWindow(now),
      };
    },
    size(): number {
      return addresses.size();
    },
  };
}

// Vorlauf je Quell-IP fuer oeffentliche Routen: laeuft VOR allem, was Arbeit kostet (Token-Hash,
// Datenbank, weitere Drosseln), damit eine gebremste Anfrage deren Budget nicht verbraucht. Antwort 429
// mit festem Body ohne Echo; die Warnzeile traegt nur den Ereignisnamen.
//
// Als preHandler laeuft die Stufe NACH dem Lesen des Bodys (Fastify begrenzt dessen Groesse, das Lesen
// ist billig), aber VOR Token-Hash, Datenbank und Token-Drossel. Frueher (`onRequest`) saesse sie nur,
// wenn das Lesen des Bodys selbst zur Last wuerde.
export function ipThrottlePreHandler(
  throttle: IpThrottle,
  now: () => Date,
  event: string,
): preHandlerAsyncHookHandler {
  return async (request, reply) => {
    const decision = throttle.hit(request.ip, now());
    if (decision.allowed) return;
    if (decision.logCap) request.log.warn({ event }, 'throttle: per-source limit reached');
    reply.header('Retry-After', String(decision.retryAfterSeconds));
    await reply.code(429).send({ error: 'too_many_requests' });
    return reply;
  };
}

export function createKeyedThrottle(config: KeyedThrottleConfig): KeyedThrottle {
  const tenantLimit = config.tenantLimit ?? DEFAULT_KEYED_TENANT_LIMIT;
  const devices = createStage(config.windowMs, config.maxKeys);
  const tenants = createStage(config.windowMs, config.maxKeys);
  const global = createStage(config.windowMs, 1);

  return {
    hit(key: KeyedThrottleKey, now: Date): KeyedThrottleDecision {
      const t = now.getTime();
      const device = devices.get(`${key.tenantId}:${key.deviceId}`, t);
      const tenant = tenants.get(key.tenantId, t);
      const all = global.get('global', t);
      const logFields = { tenant_id: key.tenantId };
      const blocked = (reason: ThrottleReason, window: StageWindow): KeyedThrottleDecision => {
        const firstInWindow = !window.warned;
        window.warned = true;
        return {
          allowed: false,
          reason,
          logGlobalCap: reason === 'global_limited' && firstInWindow,
          logTenantCap: reason === 'tenant_limited' && firstInWindow,
          logKeyLimited: reason === 'key_limited' && firstInWindow,
          retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - t) / 1000)),
          logFields,
        };
      };
      // Reihenfolge der Begruendung: Geraet vor Tenant vor global.
      if (device.count >= config.limit) return blocked('key_limited', device);
      if (tenant.count >= tenantLimit) return blocked('tenant_limited', tenant);
      if (all.count >= config.globalLimit) return blocked('global_limited', all);
      device.count += 1;
      tenant.count += 1;
      all.count += 1;
      return {
        allowed: true,
        reason: null,
        logGlobalCap: false,
        logTenantCap: false,
        logKeyLimited: false,
        retryAfterSeconds: 0,
        logFields,
      };
    },
  };
}

// Gemeinsamer Drossel-Vorlauf fuer Routen (ADR 0036 D2): Schluessel aus dem Request, Entscheidung,
// bei Ueberschreitung 429 mit festem Body ohne Echo. Warnzeilen tragen nur den Ereignisnamen
// (`<event>.global_cap` usw.) und die personenfreien Felder der Drossel. Gibt `keyOf` keinen Schluessel
// (z. B. fehlerhafter Body), wird nicht gedrosselt.
export function throttlePreHandler<K>(
  throttle: {
    hit(
      key: K,
      now: Date,
    ): ThrottleDecision & {
      readonly logTenantCap?: boolean;
      readonly logKeyLimited?: boolean;
      readonly retryAfterSeconds?: number;
      readonly logFields?: Readonly<Record<string, string>>;
    };
  },
  keyOf: (request: FastifyRequest) => K | undefined,
  now: () => Date,
  event: string,
): preHandlerAsyncHookHandler {
  return async (request, reply) => {
    const key = keyOf(request);
    if (key === undefined) return;
    const decision = throttle.hit(key, now());
    if (decision.allowed) return;
    const fields = decision.logFields ?? {};
    if (decision.logGlobalCap) {
      request.log.warn({ event: `${event}.global_cap`, ...fields }, 'throttle: global cap reached');
    }
    if (decision.logTenantCap === true) {
      request.log.warn({ event: `${event}.tenant_cap`, ...fields }, 'throttle: tenant cap reached');
    }
    if (decision.logKeyLimited === true) {
      request.log.warn({ event: `${event}.key_limited`, ...fields }, 'throttle: key limit reached');
    }
    if (decision.retryAfterSeconds !== undefined) {
      reply.header('Retry-After', String(decision.retryAfterSeconds));
    }
    await reply.code(429).send({ error: 'too_many_requests' });
    return reply;
  };
}

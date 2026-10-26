import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';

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

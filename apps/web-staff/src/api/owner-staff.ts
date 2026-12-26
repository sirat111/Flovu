import {
  CreateStaffUserResultSchema,
  DeactivateUserResultSchema,
  ErrorCodeResponseSchema,
  RegisterDeviceResultSchema,
  RevokeDeviceResultSchema,
  SetStaffPinResultSchema,
  StaffDevicesResponseSchema,
  StaffPeopleResponseSchema,
  type CreateStaffUserBody,
  type DeviceKind,
  type RegisterDeviceBody,
  type StaffDevice,
  type StaffPerson,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';

// Mitarbeiter und Geräte des Inhabers (ADR 0025, ADR 0026). Same-origin `fetch` mit Zeitlimit, jede Antwort an der
// Grenze geprüft, nichts wird geworfen. Eine PIN steht nur im Body, nie in der Adresse; der Geräte-Code kommt genau
// einmal zurück und wird hier weder gespeichert noch geloggt.
//
// `unclear` heißt: Ob es angekommen ist, ist offen (Netz, Zeitlimit, 5xx, unverständliche Antwort). Die Seite lädt
// dann neu und sagt das ehrlich. Anlegen trägt einen Idempotenz-Schlüssel, den der Aufrufer bei einer Wiederholung
// gleich lässt: Dann entsteht nichts doppelt, und ein Gerät gibt seinen Code nie ein zweites Mal heraus.

export type StaffListResult<K extends string, T> =
  | ({ readonly status: 'ok' } & { readonly [P in K]: readonly T[] })
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export type Rejection =
  | { readonly status: 'invalid' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'not_found' }
  | { readonly status: 'last_owner' }
  | { readonly status: 'own_device' }
  | { readonly status: 'idempotency_key_reused' }
  | { readonly status: 'code_already_issued' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'unclear' };

// Typisierte Konflikte (409), die der Server mit Code schickt.
const CONFLICTS = [
  'last_owner',
  'own_device',
  'idempotency_key_reused',
  'code_already_issued',
] as const;
type Conflict = (typeof CONFLICTS)[number];

function conflictOf(code: string): Conflict | undefined {
  return CONFLICTS.find((known) => known === code);
}

export type CreatePersonOutcome = { readonly status: 'ok'; readonly userId: string } | Rejection;
export type SetPinOutcome = { readonly status: 'ok' } | Rejection;
export type PersonCommandOutcome = { readonly status: 'ok'; readonly changed: boolean } | Rejection;
export type DeviceCommandOutcome = { readonly status: 'ok'; readonly changed: boolean } | Rejection;
export type RegisterDeviceOutcome =
  { readonly status: 'ok'; readonly deviceId: string; readonly code: string } | Rejection;

export interface OwnerStaffApi {
  listPeople(): Promise<StaffListResult<'people', StaffPerson>>;
  listDevices(): Promise<StaffListResult<'devices', StaffDevice>>;
  createPerson(displayName: string, idempotencyKey: string): Promise<CreatePersonOutcome>;
  setPin(userId: string, pin: string): Promise<SetPinOutcome>;
  deactivate(userId: string): Promise<PersonCommandOutcome>;
  revokeDevice(deviceId: string): Promise<DeviceCommandOutcome>;
  registerDevice(
    kind: DeviceKind,
    label: string | undefined,
    idempotencyKey: string,
  ): Promise<RegisterDeviceOutcome>;
}

const API_BASE = '/api';
const UNCLEAR = { status: 'unclear' } as const;
const FAILED = { status: 'failed' } as const;

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

async function rejectionOf(res: Response): Promise<Rejection> {
  switch (res.status) {
    case 400:
      return { status: 'invalid' };
    case 401:
      return { status: 'session_expired' };
    case 403:
      return { status: 'forbidden' };
    case 404:
      return { status: 'not_found' };
    case 409: {
      const body = await readParsed(res, ErrorCodeResponseSchema);
      const conflict = body === undefined ? undefined : conflictOf(body.error);
      return conflict === undefined ? UNCLEAR : { status: conflict };
    }
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return UNCLEAR;
  }
}

export function createOwnerStaffApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerStaffApi {
  async function get<T extends { readonly status: string }>(
    path: string,
    handle: (res: Response) => Promise<T>,
  ): Promise<T | typeof FAILED> {
    const result = await timedRequest(
      fetchImpl,
      `${API_BASE}${path}`,
      { method: 'GET', credentials: 'same-origin', redirect: 'error' },
      timeoutMs,
      handle,
      undefined,
      transport,
    );
    return isTransportFailure(result) ? FAILED : result;
  }

  async function post<T extends { readonly status: string }>(
    path: string,
    body: unknown,
    okStatus: 200 | 201,
    handle: (res: Response) => Promise<T | Rejection>,
  ): Promise<T | Rejection> {
    const result = await timedRequest(
      fetchImpl,
      `${API_BASE}${path}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs,
      async (res) => (res.status === okStatus ? handle(res) : rejectionOf(res)),
      undefined,
      transport,
    );
    return isTransportFailure(result) ? UNCLEAR : result;
  }

  return {
    listPeople() {
      return get('/users', async (res): Promise<StaffListResult<'people', StaffPerson>> => {
        if (res.status === 401) return { status: 'session_expired' };
        if (res.status !== 200) return FAILED;
        const parsed = await readParsed(res, StaffPeopleResponseSchema);
        return parsed === undefined ? FAILED : { status: 'ok', people: parsed.people };
      });
    },

    listDevices() {
      return get('/devices', async (res): Promise<StaffListResult<'devices', StaffDevice>> => {
        if (res.status === 401) return { status: 'session_expired' };
        if (res.status !== 200) return FAILED;
        const parsed = await readParsed(res, StaffDevicesResponseSchema);
        return parsed === undefined ? FAILED : { status: 'ok', devices: parsed.devices };
      });
    },

    createPerson(displayName, idempotencyKey) {
      const body: CreateStaffUserBody = { displayName, idempotency_key: idempotencyKey };
      return post<CreatePersonOutcome>('/users', body, 201, async (res) => {
        const parsed = await readParsed(res, CreateStaffUserResultSchema);
        return parsed?.ok === true ? { status: 'ok', userId: parsed.user_id } : UNCLEAR;
      });
    },

    setPin(userId, pin) {
      return post<SetPinOutcome>(
        `/users/${encodeURIComponent(userId)}/pin`,
        { pin },
        200,
        async (res) => {
          const parsed = await readParsed(res, SetStaffPinResultSchema);
          return parsed?.ok === true ? { status: 'ok' } : UNCLEAR;
        },
      );
    },

    deactivate(userId) {
      return post<PersonCommandOutcome>(
        `/users/${encodeURIComponent(userId)}/deactivate`,
        {},
        200,
        async (res) => {
          const parsed = await readParsed(res, DeactivateUserResultSchema);
          return parsed?.ok === true ? { status: 'ok', changed: parsed.changed } : UNCLEAR;
        },
      );
    },

    revokeDevice(deviceId) {
      return post<DeviceCommandOutcome>(
        `/devices/${encodeURIComponent(deviceId)}/revoke`,
        {},
        200,
        async (res) => {
          const parsed = await readParsed(res, RevokeDeviceResultSchema);
          return parsed?.ok === true ? { status: 'ok', changed: parsed.changed } : UNCLEAR;
        },
      );
    },

    registerDevice(kind, label, idempotencyKey) {
      const body: RegisterDeviceBody = {
        kind,
        ...(label === undefined ? {} : { label }),
        idempotency_key: idempotencyKey,
      };
      return post<RegisterDeviceOutcome>('/devices', body, 201, async (res) => {
        const parsed = await readParsed(res, RegisterDeviceResultSchema);
        return parsed?.ok === true
          ? { status: 'ok', deviceId: parsed.device_id, code: parsed.token }
          : UNCLEAR;
      });
    },
  };
}

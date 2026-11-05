import {
  CreateMenuItemIngredientResponseSchema,
  ErrorCodeResponseSchema,
  MenuItemIngredientCommandResponseSchema,
  type CreateMenuItemIngredientBody,
  type UpdateMenuItemIngredientBody,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';
import { createNewOrderApi, type GetMenuResult } from './new-order';

// Zutatenpflege des Inhabers (ADR 0049 Punkt 8). Gelesen wird dieselbe Karte wie in der Annahme, geschrieben je
// Zutat einzeln. Same-origin `fetch` mit Zeitlimit, jede Antwort an der Grenze geprüft, nichts wird geworfen.
//
// `unclear` heißt: Ob es gespeichert ist, ist offen (Netz, Zeitlimit, 5xx, unverständliche Antwort). Wiederholen ist
// ungefährlich, ganz ohne Schlüssel: Anlegen scheitert dann an `name_taken`, Ändern und Entfernen melden `changed: false`.

type Rejection =
  | { readonly status: 'name_taken' }
  | { readonly status: 'not_found' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'invalid' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'unclear' };

export type CreateIngredientOutcome =
  { readonly status: 'ok'; readonly ingredientId: string } | Rejection;

export type IngredientCommandOutcome =
  { readonly status: 'ok'; readonly changed: boolean } | Rejection;

export interface OwnerMenuApi {
  getMenu(): Promise<GetMenuResult>;
  createIngredient(
    itemId: string,
    body: CreateMenuItemIngredientBody,
  ): Promise<CreateIngredientOutcome>;
  updateIngredient(
    ingredientId: string,
    body: UpdateMenuItemIngredientBody,
  ): Promise<IngredientCommandOutcome>;
  archiveIngredient(ingredientId: string): Promise<IngredientCommandOutcome>;
}

const API_BASE = '/api';
const UNCLEAR = { status: 'unclear' } as const;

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
      return body?.error === 'name_taken' ? { status: 'name_taken' } : UNCLEAR;
    }
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return UNCLEAR;
  }
}

export function createOwnerMenuApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerMenuApi {
  async function post<T extends { readonly status: string }>(
    path: string,
    body: unknown,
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
      handle,
      undefined,
      transport,
    );
    // Netz, Zeitlimit und Lesefehler lassen den Ausgang offen.
    return isTransportFailure(result) ? UNCLEAR : result;
  }

  async function command(path: string, body: unknown): Promise<IngredientCommandOutcome> {
    return post<IngredientCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, MenuItemIngredientCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  return {
    getMenu: createNewOrderApi(fetchImpl, timeoutMs, Date.now, transport).getMenu,

    createIngredient(itemId, body) {
      return post<CreateIngredientOutcome>(
        `/menu/items/${encodeURIComponent(itemId)}/ingredients`,
        body,
        async (res) => {
          if (res.status !== 201) return rejectionOf(res);
          const parsed = await readParsed(res, CreateMenuItemIngredientResponseSchema);
          return parsed === undefined
            ? UNCLEAR
            : { status: 'ok', ingredientId: parsed.ingredientId };
        },
      );
    },

    updateIngredient(ingredientId, body) {
      return command(`/menu/ingredients/${encodeURIComponent(ingredientId)}`, body);
    },

    archiveIngredient(ingredientId) {
      return command(`/menu/ingredients/${encodeURIComponent(ingredientId)}/archive`, {});
    },
  };
}

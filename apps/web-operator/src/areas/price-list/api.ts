import {
  CreatePriceListVersionErrorSchema,
  CreatePriceListVersionResponseSchema,
  OperatorPriceListOnDateResponseSchema,
  OperatorPriceListResponseSchema,
  type CreatePriceListVersionBody,
  type OperatorPriceListOnDateResponse,
  type OperatorPriceListResponse,
  type PriceListVersion,
} from '@fluvo/schemas/operator-price-list';
import { readReply } from '@fluvo/schemas/read-reply';
import { send } from '../../session/api';

// Die drei Wege der Preisliste. Jede Antwort wird an der Grenze gegen ihr Schema geprüft. Fehler werden zum Ergebnis
// und nie geloggt: Eine Antwort trägt Beträge.

const LIST_PATH = '/api/operator/price-list';

// `signed-out`: Der Server kennt die Sitzung nicht mehr. `unavailable`: Netz oder Server haben nichts Verwertbares
// gesagt.
type Unanswered = { readonly kind: 'signed-out' } | { readonly kind: 'unavailable' };

export type PriceListResult =
  ({ readonly kind: 'ok' } & Readonly<OperatorPriceListResponse>) | Unanswered;

export type VersionOnResult =
  ({ readonly kind: 'ok' } & Readonly<OperatorPriceListOnDateResponse>) | Unanswered;

export async function loadPriceList(signal: AbortSignal): Promise<PriceListResult> {
  const reply = await send(LIST_PATH, { method: 'GET' }, signal);
  if (reply?.status === 401) return { kind: 'signed-out' };
  if (reply?.status !== 200) return { kind: 'unavailable' };
  const parsed = readReply(OperatorPriceListResponseSchema, reply.body);
  return parsed.success ? { kind: 'ok', ...parsed.data } : { kind: 'unavailable' };
}

export async function loadVersionOn(on: string, signal: AbortSignal): Promise<VersionOnResult> {
  const path = `${LIST_PATH}/effective?${new URLSearchParams({ on }).toString()}`;
  const reply = await send(path, { method: 'GET' }, signal);
  if (reply?.status === 401) return { kind: 'signed-out' };
  if (reply?.status !== 200) return { kind: 'unavailable' };
  const parsed = readReply(OperatorPriceListOnDateResponseSchema, reply.body);
  // Eine Antwort über einen anderen Tag wird nicht gezeigt.
  if (!parsed.success || parsed.data.on !== on) return { kind: 'unavailable' };
  return { kind: 'ok', ...parsed.data };
}

// `rejected`: Der Server hat die Anfrage abgelehnt, es gibt keine neue Fassung. `unclear`: Niemand hat gesagt, ob sie
// entstanden ist.
export type CreateResult =
  | { readonly kind: 'created'; readonly version: PriceListVersion }
  | { readonly kind: 'valid-from-in-past' }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unclear' };

// Ablehnungen des Betreiber-Teils, bevor er etwas schreibt: Eingabe, Herkunft und Art des Inhalts.
const REFUSALS: readonly number[] = [400, 403, 415];

export async function createVersion(body: CreatePriceListVersionBody): Promise<CreateResult> {
  const reply = await send(LIST_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (reply === null) return { kind: 'unclear' };
  if (reply.status === 401) return { kind: 'signed-out' };
  if (reply.status === 201) {
    const parsed = readReply(CreatePriceListVersionResponseSchema, reply.body);
    return parsed.success ? { kind: 'created', version: parsed.data.version } : { kind: 'unclear' };
  }
  if (!REFUSALS.includes(reply.status)) return { kind: 'unclear' };
  const refusal = readReply(CreatePriceListVersionErrorSchema, reply.body);
  return refusal.success && refusal.data.error === 'valid_from_in_past'
    ? { kind: 'valid-from-in-past' }
    : { kind: 'rejected' };
}

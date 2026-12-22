import { createHash } from 'node:crypto';
import { findTenantIdentity } from '@fluvo/core';
import type { Tx } from '@fluvo/db';
import {
  FallbackAgentSpecSchema,
  type AgentSpecFingerprint,
  type FallbackAgentSpec,
} from '@fluvo/schemas';
import { AgentSpecInvalidError } from './agent-spec.js';

// Die neutrale Beschreibung des Notfall-Agenten (Rolle `fallback`): Restaurantname, Datenschutzhinweis an oder aus, die
// zweite Nummer als feste E.164-Nummer, Vorlagen-Version und Ursprung des Servers. Der Fingerabdruck enthält die Nummer;
// Zustände des Restaurants (geschlossen, KI aus, Karte) gehören nicht hinein.

export interface FallbackAgentSpecInput {
  readonly restaurantName: string;
  readonly privacyNotice: boolean;
  readonly transferNumber: string;
  readonly templateVersion: number;
  readonly serverBaseUrl: string;
}

// Die zweite Nummer des Restaurants der Sitzung, gelesen im `withTenant`-Kontext des Aufrufers; `null`, wenn keine
// hinterlegt ist.
export type ReadTransferNumber = (tx: Tx) => Promise<string | null>;

export interface ReadFallbackAgentSpecOptions {
  readonly templateVersion: number;
  readonly serverBaseUrl: string;
  readonly readTransferNumber: ReadTransferNumber;
}

// Prüft gegen `FallbackAgentSpecSchema`; eine ungültige Eingabe (auch eine fehlende oder ungültige Nummer) wird
// geworfen, ohne Werte — die Meldung nennt nur Felder, nie die Nummer.
export function fallbackAgentSpecOf(input: FallbackAgentSpecInput): FallbackAgentSpec {
  const parsed = FallbackAgentSpecSchema.safeParse({
    role: 'fallback',
    restaurant_name: input.restaurantName,
    privacy_notice: input.privacyNotice,
    transfer_number: input.transferNumber,
    template_version: input.templateVersion,
    server_base_url: input.serverBaseUrl,
  });
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new AgentSpecInvalidError(`fallbackAgentSpecOf: invalid ${fields.join(', ')}`);
  }
  return parsed.data;
}

// SHA-256 über eine feste Schreibweise der Spezifikation. Rein: gleiche Spezifikation, gleicher Fingerabdruck. Die Rolle
// `fallback` steht vorn, damit sich der Fingerabdruck nie mit dem des Bestell-Agenten desselben Restaurants deckt.
export function fallbackAgentSpecFingerprint(spec: FallbackAgentSpec): AgentSpecFingerprint {
  const canonical = JSON.stringify([
    spec.role,
    spec.restaurant_name,
    spec.privacy_notice,
    spec.transfer_number,
    spec.template_version,
    spec.server_base_url,
  ]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

// Der Rahmen des Notfall-Agenten: alles, was ihn ausmacht. Er hat keine Karte, deshalb ist jede Änderung eine
// Rahmenänderung; ein automatisches Veröffentlichen einer reinen Datenänderung gibt es für ihn nie.
export function fallbackAgentSpecFrameFingerprint(spec: FallbackAgentSpec): AgentSpecFingerprint {
  const canonical = JSON.stringify(['fallback-frame', fallbackAgentSpecFingerprint(spec)]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

// Die Spezifikation des Restaurants der Sitzung: Name aus dem Profil, zweite Nummer über den hereingereichten Port.
// Läuft im `withTenant`-Kontext des Aufrufers und liest nur. Der Datenschutzhinweis bleibt aus, bis der Anwalt
// entschieden hat (texte.md S27). Fehlt oder taugt die Nummer nicht, wirft `fallbackAgentSpecOf` `AgentSpecInvalidError`.
export async function readFallbackAgentSpec(
  tx: Tx,
  options: ReadFallbackAgentSpecOptions,
): Promise<FallbackAgentSpec> {
  const identity = await findTenantIdentity(tx);
  if (identity === undefined)
    throw new Error('readFallbackAgentSpec: no restaurant in this session');
  const transferNumber = (await options.readTransferNumber(tx)) ?? '';
  return fallbackAgentSpecOf({
    restaurantName: identity.name,
    privacyNotice: false,
    transferNumber,
    templateVersion: options.templateVersion,
    serverBaseUrl: options.serverBaseUrl,
  });
}

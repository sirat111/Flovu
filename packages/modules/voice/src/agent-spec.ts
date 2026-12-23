import { createHash } from 'node:crypto';
import { findTenantIdentity, readMenuNames } from '@fluvo/core';
import type { Tx } from '@fluvo/db';
import {
  AgentSpecSchema,
  compareMenuNames,
  type AgentSpec,
  type AgentSpecFingerprint,
  type MenuNameKind,
  type MenuNames,
  type VoiceAgentRole,
} from '@fluvo/schemas';

// Die neutrale Beschreibung eines Agenten (ADR 0068): Rolle, Restaurantname, Namensliste der Karte, Vorlagen-Version
// und Ursprung des Servers. Daraus baut der Adapter des Anbieters die Einrichtung. Der Fingerabdruck sagt, ob sich
// etwas geändert hat, das einen neuen Abgleich braucht: Umbenennen und Archivieren ja, „gerade nicht verfügbar“ nein.

export interface AgentSpecInput {
  readonly role: VoiceAgentRole;
  readonly restaurantName: string;
  readonly menuNames: MenuNames;
  readonly templateVersion: number;
  readonly serverBaseUrl: string;
}

// Aus Profil und Karte lässt sich keine gültige Spezifikation bauen. Eigene Klasse, damit der Abgleich das von jedem
// anderen Fehler unterscheiden kann; die Meldung nennt nur Felder, nie Werte.
export class AgentSpecInvalidError extends Error {
  override readonly name = 'AgentSpecInvalidError';
}

// Die Namen einer Art für die Anweisungen: eindeutig und in der Reihenfolge, die `AgentSpecSchema` verlangt. `menuNames`
// ist schon je Schlüssel ein Eintrag, also genügt das Übernehmen in fester Reihenfolge.
function namesOfKinds(menuNames: MenuNames, kinds: readonly MenuNameKind[]): string[] {
  return menuNames
    .filter((entry) => entry.kinds.some((kind) => kinds.includes(kind)))
    .map((entry) => entry.name)
    .sort(compareMenuNames);
}

// Für die Anweisungen getrennt (ADR 0068 Nachtrag 2026-12-23): Gerichte mit Kombis, Größen eigens. Extras und Wahlen
// bleiben draußen (Länge), ihre Erkennung trägt die Hörhilfe.
export const promptNamesOf = (
  menuNames: MenuNames,
): Pick<AgentSpec, 'prompt_dish_names' | 'prompt_size_names'> => ({
  prompt_dish_names: namesOfKinds(menuNames, ['item', 'combo']),
  prompt_size_names: namesOfKinds(menuNames, ['size']),
});

// Prüft gegen `AgentSpecSchema`; eine ungültige Eingabe wird geworfen, ohne Werte.
export function agentSpecOf(input: AgentSpecInput): AgentSpec {
  const parsed = AgentSpecSchema.safeParse({
    role: input.role,
    restaurant_name: input.restaurantName,
    // Die Hörhilfe braucht alle Namen; die Arten gehen hier nicht ein. In der Reihenfolge, die `AgentSpecSchema` verlangt.
    menu_names: input.menuNames.map((entry) => entry.name).sort(compareMenuNames),
    ...promptNamesOf(input.menuNames),
    category_names: namesOfKinds(input.menuNames, ['category']),
    template_version: input.templateVersion,
    server_base_url: input.serverBaseUrl,
  });
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new AgentSpecInvalidError(`agentSpecOf: invalid ${fields.join(', ')}`);
  }
  return parsed.data;
}

// SHA-256 über eine feste Schreibweise der Spezifikation. Rein: gleiche Spezifikation, gleicher Fingerabdruck. Die
// Felder stehen als Liste in fester Reihenfolge, die Namen als JSON-Liste: So hängt nichts an der Reihenfolge der
// Schlüssel, und kein Trennzeichen in einem Namen kann zwei Listen gleich aussehen lassen.
export function agentSpecFingerprint(spec: AgentSpec): AgentSpecFingerprint {
  const canonical = JSON.stringify([
    spec.role,
    spec.restaurant_name,
    spec.menu_names,
    // Auch die Namen für die Anweisungen: Eine Umbenennung eines Gerichts oder einer Größe ändert den Prompt.
    spec.prompt_dish_names,
    spec.prompt_size_names,
    spec.category_names,
    spec.template_version,
    spec.server_base_url,
  ]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

// Der Rahmen eines Agenten: alles außer den Namen der Karte (Rolle, Restaurantname, Vorlage, Server). Ist er seit der
// zuletzt veröffentlichten Version gleich, hat sich nur die Karte geändert; nur das darf ohne Befehl live gehen.
export function agentSpecFrameFingerprint(spec: AgentSpec): AgentSpecFingerprint {
  const canonical = JSON.stringify([
    'frame',
    spec.role,
    spec.restaurant_name,
    spec.template_version,
    spec.server_base_url,
  ]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export interface ReadAgentSpecOptions {
  readonly role: VoiceAgentRole;
  readonly templateVersion: number;
  readonly serverBaseUrl: string;
}

// Die Spezifikation des Restaurants der Sitzung: Name aus dem Profil, Namen aus der Karte. Läuft im
// `withTenant`-Kontext des Aufrufers und liest nur.
export async function readAgentSpec(tx: Tx, options: ReadAgentSpecOptions): Promise<AgentSpec> {
  const identity = await findTenantIdentity(tx);
  // Ein Agent gehört immer zu einem angelegten Restaurant; fehlt es, ist der Aufruf falsch.
  if (identity === undefined) throw new Error('readAgentSpec: no restaurant in this session');
  const menuNames = await readMenuNames(tx);
  return agentSpecOf({
    role: options.role,
    restaurantName: identity.name,
    menuNames,
    templateVersion: options.templateVersion,
    serverBaseUrl: options.serverBaseUrl,
  });
}

import type { RetellEdge, RetellNode, RetellSetup } from '@fluvo/schemas';

// Hilfen, die die allgemeinen Regeln der Prüfliste (`check.ts`) und die Regeln zu Angebot und Anlegen
// (`check-order.ts`) gleich lesen müssen: Eine Kante oder ein Werkzeug, das die eine Datei übersieht, sähe die andere
// sonst womöglich doch.

// Ist die Regel eingehalten?
export type Check = (setup: RetellSetup) => boolean;

// Kein Kontaktgedächtnis und keine Sperrlisten-Erkennung: `enable_read`, `enable_update` und `enable_dnc_detection`
// müssen aus sein. Für Bestell- und Notfall-Agent gleich — der Anbieter soll keinen Anrufer über Anrufe hinweg
// wiedererkennen und keine Rufnummern in einer Sperrliste führen.
export function contactMemoryOff(setup: RetellSetup): boolean {
  return (
    !setup.agent.contact_memory_config.enable_read &&
    !setup.agent.contact_memory_config.enable_update &&
    !setup.agent.enable_dnc_detection
  );
}

export const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

// Alle Texte eines Werts, wo immer sie stehen.
export function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

export function edgesOf(node: RetellNode): RetellEdge[] {
  return [
    ...(node.edges ?? []),
    node.else_edge,
    node.always_edge,
    node.skip_response_edge,
    node.edge,
  ].filter((edge) => edge !== undefined);
}

// Jedes Werkzeug, das ein Knoten nennt, ob unter `tool_ids` oder `tool_id`.
export function toolRefsOf(node: RetellNode): string[] {
  return [...(node.tool_ids ?? []), ...(node.tool_id === undefined ? [] : [node.tool_id])];
}

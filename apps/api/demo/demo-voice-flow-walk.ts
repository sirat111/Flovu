import {
  RETELL_HANDOVER,
  type RetellCustomTool,
  type RetellEdge,
  type RetellFlow,
  type RetellNode,
} from '@fluvo/schemas';

// Ein Gang durch den Gesprächsablauf für die Vorführung, ohne Retell. Die Kanten wertet er so aus, wie die Retell-Doku
// es beschreibt (`transition-condition`): Gleichungen der Reihe nach, die erste wahre gewinnt, `==` ohne Groß- und
// Kleinschreibung, sonst die Sonst-Kante; ein Verzweigungsknoten entscheidet sofort beim Betreten. Eine Antwort legt er
// wie Retell nach `response_variables` als Text ab; fehlt ein Feld, bleibt der alte Wert. Bedingungen in Worten wägt
// bei Retell das Sprachmodell ab: Hier wählt die Vorführung die Kante fest, zu einer fest vorgegebenen Antwort des
// Gasts. Dasselbe gilt für den globalen Knoten, den der Gast von überall erreicht, und für die Kante eines gescheiterten
// Durchstellens. Ob Retell sich so verhält, zeigt erst ein echter Anruf.

type Variables = Readonly<Record<string, string>>;

// Retell bekommt keine Antwort: Zeitüberschreitung oder 503 auch nach der Wiederholung.
export const NO_ANSWER = Symbol('no answer');
export type Delivered = unknown;

const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_VALUE = 28;

const filled = (vars: Variables, text: string): string =>
  text.replace(VARIABLE, (_match, name: string) => vars[name] ?? '');

export function fieldOf(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = Reflect.get(current, part);
  }
  return current;
}

// Kennungen gekürzt, damit die Ausgabe lesbar bleibt.
export const shortJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'string' && UUID.test(v) ? `${v.slice(0, 8)}…` : v,
  );

const shown = (value: string): string =>
  UUID.test(value)
    ? `${value.slice(0, 8)}…`
    : value.length > LONG_VALUE
      ? '(Satz)'
      : value === ''
        ? '(leer)'
        : value;

function conditionText(edge: RetellEdge): string {
  const condition = edge.transition_condition;
  if (condition.type === 'prompt') return `in Worten: „${condition.prompt}“`;
  const parts = condition.equations.map((eq) => `${eq.left} ${eq.operator} ${eq.right ?? ''}`);
  return `Gleichung: ${parts.join(condition.operator === '&&' ? ' und ' : ' oder ')}`;
}

function holds(edge: RetellEdge, vars: Variables): boolean {
  const condition = edge.transition_condition;
  if (condition.type !== 'equation') return false;
  const results = condition.equations.map((eq) => {
    if (eq.operator !== '==') throw new Error(`Vorführung: Operator ${eq.operator}`);
    return filled(vars, eq.left).toLowerCase() === (eq.right ?? '').toLowerCase();
  });
  return condition.operator === '&&' ? results.every(Boolean) : results.some(Boolean);
}

export interface FlowWalk {
  readonly at: () => RetellNode;
  // Der zuletzt fest gesprochene Satz.
  readonly lastSaid: () => string | undefined;
  readonly enter: (nodeId: string) => void;
  // Der Gast antwortet (fest vorgegeben); die Vorführung wählt die passende Kante in Worten.
  readonly guest: (said: string, edgeId: string) => void;
  // Der Gast verlangt von irgendwo im Gespräch einen Menschen: der globale Knoten des Ablaufs.
  readonly globalNode: (said: string) => void;
  // Das Durchstellen kommt nicht zustande.
  readonly transferFails: () => void;
  // Das Werkzeug des Knotens wird aufgerufen; `args` fehlt, wenn die Vorlage die Argumente fest vorgibt.
  readonly call: (
    deliver: (args: unknown) => Promise<Delivered>,
    args?: Readonly<Record<string, unknown>>,
  ) => Promise<Delivered>;
}

// `perCall`: was der Server vor dem Abheben für diesen Anruf mitgibt.
export function walkFlow(
  flow: RetellFlow,
  print: (line: string) => void,
  perCall: Variables = {},
): FlowWalk {
  let vars: Variables = { ...flow.default_dynamic_variables, ...perCall };
  let node: RetellNode | undefined;
  let said: string | undefined;

  const nodeById = (id: string): RetellNode => {
    const found = flow.nodes.find((n) => n.id === id);
    if (found === undefined) throw new Error(`Vorführung: Knoten ${id} fehlt`);
    return found;
  };
  const current = (): RetellNode => {
    if (node === undefined) throw new Error('Vorführung: Gang nicht begonnen');
    return node;
  };
  const toolOf = (n: RetellNode): RetellCustomTool => {
    const ids = n.tool_id === undefined ? (n.tool_ids ?? []) : [n.tool_id];
    const tool = flow.tools.find((t) => ids.includes(t.tool_id));
    if (tool === undefined) throw new Error(`Vorführung: ${n.id} ohne Werkzeug`);
    return tool;
  };

  const follow = (edge: RetellEdge, why: string): void => {
    print(`        Kante ${edge.id} (${why})`);
    enter(edge.destination_node_id);
  };

  // Die erste wahre Gleichung; sonst die Sonst-Kante, falls `useElse`.
  const byValues = (n: RetellNode, useElse: boolean): boolean => {
    const edge = (n.edges ?? []).find((e) => holds(e, vars));
    if (edge !== undefined) {
      follow(edge, conditionText(edge));
      return true;
    }
    if (useElse && n.else_edge !== undefined) {
      follow(n.else_edge, 'sonst');
      return true;
    }
    return false;
  };

  function enter(nodeId: string): void {
    const next = nodeById(nodeId);
    node = next;
    print(`   → Knoten „${next.name}“`);
    if (next.instruction?.type === 'static_text') {
      said = filled(vars, next.instruction.text);
      print(`        KI sagt fest: „${said}“`);
    } else if (next.instruction?.type === 'prompt') {
      print('        KI spricht frei (Sprachmodell, hier nicht nachgespielt)');
    }
    if (next.type === 'branch') {
      if (!byValues(next, true)) throw new Error(`Vorführung: ${next.id} ohne Ausgang`);
    } else if (next.always_edge !== undefined) {
      follow(next.always_edge, 'immer');
    } else if (next.type === 'end') {
      print('        Gespräch beendet');
    } else if (next.type === 'transfer_call') {
      // Die Nummer selbst erscheint nie in der Ausgabe.
      if ((vars[RETELL_HANDOVER.numberVariable] ?? '') === '') {
        throw new Error('Vorführung: Durchstellen ohne zweite Nummer');
      }
      print(
        '        Retell stellt an die zweite Nummer des Restaurants durch, die KI ist aus dem Gespräch',
      );
    }
  }

  const guest = (text: string, edgeId: string): void => {
    const n = current();
    const edge = [...(n.edges ?? []), ...(n.else_edge === undefined ? [] : [n.else_edge])].find(
      (e) => e.id === edgeId,
    );
    if (edge === undefined) throw new Error(`Vorführung: ${n.id} ohne Kante ${edgeId}`);
    print(`        Gast (fest vorgegeben): „${text}“`);
    follow(edge, conditionText(edge));
  };

  const globalNode = (text: string): void => {
    const found = flow.nodes.filter((n) => n.global_node_setting !== undefined);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error('Vorführung: genau ein globaler Knoten erwartet');
    }
    print(`        Gast (fest vorgegeben): „${text}“`);
    print('        Globale Bedingung des Ablaufs trifft zu (in Worten)');
    enter(only.id);
  };

  const transferFails = (): void => {
    const n = current();
    if (n.type !== 'transfer_call' || n.edge === undefined) {
      throw new Error(`Vorführung: ${n.id} stellt nicht durch`);
    }
    print('        Das Durchstellen kommt nicht zustande (vorgegeben)');
    follow(n.edge, conditionText(n.edge));
  };

  // Feste Argumente der Vorlage (`const`), mit den Variablen gefüllt.
  const fixedArgs = (tool: RetellCustomTool): Record<string, string> => {
    const properties = fieldOf(tool.parameters, 'properties');
    const args: Record<string, string> = {};
    for (const [name, spec] of Object.entries(
      typeof properties === 'object' && properties !== null ? properties : {},
    )) {
      const fixed = fieldOf(spec, 'const');
      if (typeof fixed !== 'string') throw new Error(`Vorführung: ${name} ist nicht fest`);
      args[name] = filled(vars, fixed);
    }
    return args;
  };

  const call = async (
    deliver: (args: unknown) => Promise<Delivered>,
    given?: Readonly<Record<string, unknown>>,
  ): Promise<Delivered> => {
    const n = current();
    const tool = toolOf(n);
    const args = given ?? fixedArgs(tool);
    print(
      `        Werkzeug ${tool.name}${given === undefined ? ' (Argumente fest aus der Vorlage)' : ''}: ${shortJson(args)}`,
    );
    const delivered = await deliver(args);
    const status = tool.execution_status_variable;
    if (status === undefined) throw new Error(`Vorführung: ${tool.name} ohne Ausführungsstatus`);
    const stored: Record<string, string> = {
      [status]: delivered === NO_ANSWER ? 'failure' : 'success',
    };
    if (delivered !== NO_ANSWER) {
      for (const [name, path] of Object.entries(tool.response_variables ?? {})) {
        const value = fieldOf(delivered, path);
        if (value === undefined) continue;
        stored[name] = typeof value === 'object' ? JSON.stringify(value) : String(value);
      }
    }
    vars = { ...vars, ...stored };
    print(
      `        Retell legt ab: ${Object.entries(stored)
        .map(([name, value]) => `${name}=${shown(value)}`)
        .join(', ')}`,
    );
    // Im Funktionsknoten geht es nach dem Ergebnis weiter; in der Aufnahme nur, wenn eine Gleichung greift.
    if (n.type === 'function') {
      if (!byValues(n, true)) throw new Error(`Vorführung: ${n.id} ohne Ausgang`);
    } else if (!byValues(n, false)) {
      print('        Keine Gleichung greift, die KI bleibt im Knoten');
    }
    return delivered;
  };

  return { at: current, lastSaid: () => said, enter, guest, globalNode, transferFails, call };
}

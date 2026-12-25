import { z } from 'zod';
import type { Messages } from './cost.js';

// Der Verlauf einer Simulation, wie ihn der Anbieter liefert, als schlichte Folge von Ereignissen. Eine Rolle oder eine
// Art von Aufruf, die hier nicht steht, macht den Verlauf unlesbar: Übergangen könnte in ihr gerade das stecken, was
// einen Fall rot macht.

// Nur `custom` ist ein Werkzeug der Vorlage. Auch Schlusssatz, Durchstellen und das Merken einer Angabe schreibt der
// Anbieter als Aufruf, mit dem Namen des Knotens; dass das Gespräch dort ankam, steht schon im Wechsel des Knotens.
const TOOL = 'custom';
const NODE_STEPS = ['end_call', 'transfer_call', 'extract_dynamic_variable'] as const;

const EntrySchema = z.discriminatedUnion('role', [
  z.looseObject({ role: z.literal('agent'), content: z.string() }),
  z.looseObject({ role: z.literal('user'), content: z.string() }),
  z.looseObject({ role: z.literal('node_transition'), new_node_id: z.string().nullish() }),
  z.looseObject({
    role: z.literal('tool_call_invocation'),
    type: z.enum([TOOL, ...NODE_STEPS]),
    name: z.string(),
    arguments: z.string(),
    tool_call_id: z.string(),
  }),
  z.looseObject({
    role: z.literal('tool_call_result'),
    content: z.string(),
    tool_call_id: z.string(),
  }),
]);
const TranscriptSchema = z.looseObject({
  currentNodeId: z.string().nullish(),
  transcript: z.array(EntrySchema),
});

export interface ToolCall {
  readonly kind: 'call';
  readonly name: string;
  readonly args: unknown;
  // Die Antwort, wie die KI sie bekam; `undefined`, wenn keine lesbare kam.
  readonly answer: unknown;
}
export type TalkEvent = { readonly kind: 'agent' | 'guest'; readonly text: string } | ToolCall;

export interface Talk {
  readonly events: readonly TalkEvent[];
  readonly lastNodeId: string | undefined;
  readonly messages: Messages;
}

type Entry = z.infer<typeof EntrySchema>;

// Die KI bekommt vor jeder Nachricht alles bisher Gesagte samt Aufrufen und Antworten noch einmal; daran hängt der Preis.
function messagesOf(transcript: readonly Entry[]): Messages {
  let agent = 0;
  let caller = 0;
  let before = 0;
  let historyChars = 0;
  for (const entry of transcript) {
    if (entry.role === 'node_transition') continue;
    if (entry.role === 'agent') {
      agent += 1;
      historyChars += before;
    } else if (entry.role === 'user') caller += 1;
    before +=
      entry.role === 'tool_call_invocation'
        ? entry.name.length + entry.arguments.length
        : entry.content.length;
  }
  return { agent, caller, historyChars };
}

function parsedJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // Kein JSON heißt: keine Antwort des Servers, sondern etwa die Fehlermeldung des Anbieters. Der Aufrufer wertet
    // `undefined` als Befund.
    return undefined;
  }
}

export function readTalk(input: unknown): Talk | undefined {
  const parsed = TranscriptSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const { transcript, currentNodeId } = parsed.data;
  const results = new Map(
    transcript.flatMap((entry) =>
      entry.role === 'tool_call_result' ? [[entry.tool_call_id, entry.content] as const] : [],
    ),
  );
  let lastNodeId = currentNodeId ?? undefined;
  const events = transcript.flatMap((entry): TalkEvent[] => {
    switch (entry.role) {
      case 'agent':
        return [{ kind: 'agent', text: entry.content }];
      case 'user':
        return [{ kind: 'guest', text: entry.content }];
      case 'tool_call_invocation':
        if (entry.type !== TOOL) return [];
        return [
          {
            kind: 'call',
            name: entry.name,
            args: parsedJson(entry.arguments),
            answer: parsedJson(results.get(entry.tool_call_id)),
          },
        ];
      case 'node_transition':
        lastNodeId = entry.new_node_id ?? lastNodeId;
        return [];
      case 'tool_call_result':
        return [];
    }
  });
  return { events, lastNodeId, messages: messagesOf(transcript) };
}

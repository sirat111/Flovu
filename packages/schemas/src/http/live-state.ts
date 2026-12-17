import { z } from 'zod';

// Stand fuer die Live-Meldung am Annahme-Tablet (ADR 0076): ob sich etwas geaendert hat, was klingelt und welche
// Rueckruf-Zettel offen sind. Nur Kennungen und Zahlen, keine Personendaten (Regel 8); was sich geaendert hat, laedt die
// App ueber die Lesewege der Uebersicht nach.

// Wie die Zettel-Liste selbst gedeckelt; `open_callback_count` zaehlt ungedeckelt.
export const LIVE_STATE_CALLBACK_LIMIT = 200;

// Undurchsichtig: Die App vergleicht nur auf gleich oder anders. Eine engere Form braeche eine aeltere App-Fassung,
// sobald der Server anders rechnet.
const RevisionSchema = z.string().min(1).max(64);

// `GET /api/live/state`
export const LiveStateSchema = z.strictObject({
  // Aendert sich mit jeder neuen oder beendeten Bestellung und jedem Ereignis an einer offenen.
  orders_revision: RevisionSchema,
  // Aendert sich, wenn ein Zettel dazukommt oder wegfaellt, seine Nummer nachgetragen oder eine Bestellung angehaengt wird.
  callbacks_revision: RevisionSchema,
  // Offene Bestellungen, die niemand quittiert hat und fuer die kein Notdruck lief (ADR 0010).
  ringing_count: z.number().int().min(0),
  // Neueste zuerst.
  open_callback_ids: z.array(z.uuid()).max(LIVE_STATE_CALLBACK_LIMIT),
  open_callback_count: z.number().int().min(0),
  checked_at: z.iso.datetime(),
});
export type LiveState = z.infer<typeof LiveStateSchema>;

// `GET /api/live/stream`: benannte Ereignisse der offenen Leitung, ohne Inhalt. `ready` gleich nach dem Verbinden und
// `reload` nach jeder Aenderung heissen beide „frag den Stand ab“. `beat` kommt im Takt, damit die App eine tote Leitung
// bemerkt: Bleibt er laenger als `LIVE_STREAM_SILENCE_MS` aus, gilt sie als getrennt.
export const LIVE_STREAM_EVENTS = { ready: 'ready', reload: 'reload', beat: 'beat' } as const;
export const LIVE_STREAM_BEAT_MS = 25_000;
export const LIVE_STREAM_SILENCE_MS = 60_000;

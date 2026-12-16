import { randomBytes, randomUUID } from 'node:crypto';
import { injectCallbackTicket, injectDevice, injectVoiceOrder } from './demo-live-inject.js';

// Einmaliges Einspeisen einer KI-Bestellung oder eines Rückruf-Zettels in den laufenden Server, als ein Aufruf statt über
// die Tasten des Vorführ-Servers (demo-live-keys.ts): für die Ende-zu-Ende-Tests der Live-Meldung (ADR 0076), die den
// Server über Playwright starten und ihm darum keine Terminaleingaben geben können. Dieselben Kern-Befehle, dieselbe
// Sperre auf die Wegwerf-/Entwicklungsdatenbank (demo-live-inject.ts); in die Produktion schreibt es nie. Alles erfunden.
//
// Aufruf: node --import ./apps/api/demo/enable-ts.mjs apps/api/demo/demo-inject-once.ts <order|callback|device>
// Gibt das Ergebnis als eine JSON-Zeile aus und endet mit Code 0 nur, wenn etwas angelegt wurde. `device` legt ein
// zweites Annahme-Tablet an und gibt dessen Code heraus.

const kind = process.argv[2];
const deps = {
  now: () => new Date(),
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

const result =
  kind === 'order'
    ? await injectVoiceOrder(deps)
    : kind === 'callback'
      ? await injectCallbackTicket(deps)
      : kind === 'device'
        ? await injectDevice(deps)
        : ({ ok: false, error: `unknown_kind:${kind ?? ''}` } as const);

process.stdout.write(`${JSON.stringify(result)}\n`);
process.exit(result.ok ? 0 : 1);

import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  type CheckCall,
} from '@fluvo/module-voice';
import type { OrderCheckAnswer } from '@fluvo/schemas';
import type { BenchCase } from './case-schema.js';
import { createBenchPort, type BenchPort, type World } from './restaurant.js';

// Der Server des Prüfstands: der echte Handler des Moduls, dahinter das erfundene Restaurant. So kommen Sätze, nächste
// Schritte und Zusammenfassungen aus demselben Code wie im Betrieb.

const CALL_ID = 'pruefstand';
const CALLER_PHONE = '+493023125101';
// Eine feste Uhrzeit; kein Fall hängt an ihr.
const NOW = new Date('2026-01-01T18:00:00Z');

export function worldOf({ world, expect }: BenchCase): World {
  const withheld = world.withheld_phone === true;
  return {
    callerPhone: withheld ? null : CALLER_PHONE,
    ...(withheld && expect.order?.phone === undefined ? { phoneRefused: true } : {}),
    ...(world.menu_check_fails === true ? { menuCheckFails: true } : {}),
    ...(world.quote_fails === true ? { quoteFails: true } : {}),
    ...(world.ticket_fails === true ? { ticketFails: true } : {}),
    ...(world.price_rise_cents === undefined ? {} : { priceRiseCents: world.price_rise_cents }),
  };
}

export interface BenchServer {
  // Felder des letzten Aufrufs, die das Schema ablehnte, ohne ihre Werte.
  readonly invalidFields: () => readonly string[];
  // `undefined`: Der echte Server antwortet hier 503, ohne Felder.
  readonly answer: (call: CheckCall) => Promise<OrderCheckAnswer | undefined>;
  readonly restaurant: BenchPort;
}

export function createBenchServer(world: World): BenchServer {
  const restaurant = createBenchPort(world);
  const { confirmedZone } = createCallRepeats().of('bench', CALL_ID);
  let invalidFields: readonly string[] = [];
  return {
    restaurant,
    invalidFields: () => invalidFields,
    answer: async (call) => {
      invalidFields = [];
      // Je Aufruf ein neuer Zähler: Vorbereitete Antworten stehen vor dem Gespräch fest und können nicht mitzählen, wie
      // oft die KI schon gefragt hat. Die geprüfte Adresse gilt dagegen für das ganze Gespräch.
      const repeats = { ...createCallRepeats().of('bench', CALL_ID), confirmedZone };
      if (world.phoneRefused === true) repeats.count('phone_missing');
      const answer = await handleFunctionCall(
        call,
        { callId: CALL_ID, now: NOW, callerPhone: world.callerPhone },
        {
          checks: restaurant.port,
          report: (report) => {
            invalidFields = report.invalid_fields ?? [];
          },
          elapsedMs: () => 0,
          startedMs: 0,
          checkAnswer: checkAnswerBySchema,
          expired: () => false,
          repeats,
        },
      );
      return 'ok' in answer ? answer : undefined;
    },
  };
}

import { readTenantTransferPhone } from '@fluvo/core';
import { readAiIntakeState } from '@fluvo/module-voice';
import type { VoiceInboundOptions } from './routes/voice-retell-inbound.js';

// Die echten Nähte des Eingangs vor dem Abheben: Sie lesen unter dem Tenant des Agenten (`withTenant` übernimmt die
// Route), nur lesend. So entscheidet der Server mit dem echten KI-Schalter, den echten Öffnungszeiten und der echten
// zweiten Nummer, wer den Anruf annimmt.
export const voiceInboundPorts: VoiceInboundOptions = {
  // Die KI nimmt nur an, wenn sie eingeschaltet und gebucht ist und das Restaurant gerade offen hat (`active`). Eine
  // Ausnahme wird nicht gefangen: Die Route antwortet dann leer, und an der Nummer hängt der Notfall-Agent — im
  // Zweifel nimmt die KI nicht an.
  isAiIntakeActive: async (tx, ctx) => (await readAiIntakeState(tx, ctx.now)).decision === 'active',
  readTransferPhone: (tx) => readTenantTransferPhone(tx),
  // Der Server kennt noch kein Lebenszeichen des Annahme-Tablets; bis dahin gilt es als erreichbar.
  isIntakeDeviceReachable: () => Promise.resolve(true),
};

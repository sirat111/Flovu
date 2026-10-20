import { z } from '@fluvo/schemas/zod';

// Strenge CSP (ADR 0035, ohne 'unsafe-eval'): Zod v4 sondiert beim Schema-Aufbau `new Function` (JIT);
// der Wurf wird gefangen, aber eine strenge CSP meldet den Versuch als `securitypolicyviolation`.
// `jitless` überspringt die Probe. Das MUSS vor dem ersten Schema-Aufbau laufen — darum importiert
// `main.tsx` dieses Modul als allererstes, und es holt `z` aus dem reinen zod-Einstieg (ohne die
// Schemas zu bauen). `allowsEval` ist memoisiert, deshalb genügt das eine Mal.
z.config({ jitless: true });

export const JITLESS_CONFIGURED = true;

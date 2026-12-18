import { checkOpeningState } from '@fluvo/core';
import { sql, type Tx } from '@fluvo/db';
import { AiIntakeStateSchema, type AiIntakeDecision, type AiIntakeState } from '@fluvo/schemas';

// Ob die Telefon-KI eines Restaurants jetzt abnimmt (FA-13, Q15, Regel 5): Die Entscheidung trifft Code, nicht das
// Sprachmodell. Die Uhr wird hereingereicht, die Zeitzone und die Oeffnungszeiten kommen aus dem Kern, damit Telefon,
// Annahme und Inhaber-Bereich dieselbe Antwort sehen.

export interface AiIntakeFacts {
  readonly switched_on: boolean;
  readonly open: boolean;
}

// Ausgeschaltet zaehlt vor geschlossen: Der Inhaber soll „aus" sehen, nicht „geschlossen".
export function decideAiIntake(facts: AiIntakeFacts): AiIntakeDecision {
  if (!facts.switched_on) return 'switched_off';
  return facts.open ? 'active' : 'closed';
}

// Der gespeicherte Schalter; ohne Zeile ist die KI aus. `lock` sperrt die Zeile fuer Aufrufer, die gleich schreiben.
export async function readAiIntakeSwitch(tx: Tx, lock: boolean): Promise<boolean | undefined> {
  const res = await tx.execute<{ enabled: boolean }>(sql`
    select enabled from voice_intake_settings
     where tenant_id = current_setting('app.tenant_id')::uuid
     ${lock ? sql`for update` : sql.empty()}
  `);
  return res.rows[0]?.enabled;
}

// Liest nur; eine fehlende Zeile bleibt fehlend. Wer vor dem Abheben fragt, muss jeden Fehler (eine Ausnahme) als „KI
// nimmt nicht ab“ werten: im Zweifel aus.
export async function readAiIntakeState(tx: Tx, now: Date): Promise<AiIntakeState> {
  const switchedOn = (await readAiIntakeSwitch(tx, false)) ?? false;
  const opening = await checkOpeningState(tx, { now });
  return AiIntakeStateSchema.parse({
    decision: decideAiIntake({ switched_on: switchedOn, open: opening.outcome === 'open' }),
    switched_on: switchedOn,
    opening,
  });
}
